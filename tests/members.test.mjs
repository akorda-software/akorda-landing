import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'akorda-members-'));
Object.assign(process.env, {
  DATA_DIR: dir, SESSION_SECRET: 'test-secret-'.repeat(4), AWS_REGION: 'eu-west-1', AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '',
});
const { getDb } = await import('../src/lib/server/db.ts');
const members = await import('../src/lib/server/members.ts');
const posts = await import('../src/lib/server/posts.ts');
const { getCampaignForPost } = await import('../src/lib/server/campaigns.ts');
const issues = await import('../src/pages/api/members/issues.ts');
const subscribe = await import('../src/pages/api/members/subscribe.ts');
const preview = await import('../src/pages/api/members/preview.ts');
const feed = await import('../src/pages/api/members/feed.ts');
const { renderIssueEmail } = await import('../src/lib/server/email/templates.ts');
const db = getDb();
after(async () => { await new Promise((r) => setTimeout(r, 150)); db.close(); rmSync(dir, { recursive: true, force: true }); });

const albert = members.issueKey('albert', 'Albert', 'https://kukapu.dev/blog');
const oscar = members.issueKey('oscar', 'Óscar', 'https://oscar.akorda.es');

const call = (handler, key, { method = 'POST', body, query = '' } = {}) => {
  const url = new URL(`https://akorda.es/api/members/issues${query}`);
  const request = new Request(url, {
    method,
    headers: { 'content-type': 'application/json', ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return Promise.resolve(handler({ request, url })).then(async (r) => ({ status: r.status, data: await r.json() }));
};

// Future dates keep the background worker away from these campaigns: the tests drive their state.
const tomorrow = new Date(Date.now() + 86400_000).toISOString();
const issue = (over = {}) => ({
  published_at: tomorrow,
  ref: '42', title: 'Montar una cooperativa', body_md: 'Hola ![foto](/media/a.png) y [otro](/blog/otro).\n\n[ref]: /blog/ref',
  url: 'https://kukapu.dev/blog/montar-una-cooperativa', description: 'Lo que aprendimos', cover_url: '/media/cover.png', ...over,
});

test('member keys are stored hashed, can be rotated and revoked', async () => {
  const row = db.prepare('SELECT key_hash FROM members WHERE slug = ?').get('albert');
  assert.notEqual(row.key_hash, albert);
  assert.equal(row.key_hash, members.hashKey(albert));
  assert.equal(members.getMember('albert').site_url, 'https://kukapu.dev');
  assert.equal((await call(issues.GET, 'akm_albert_' + 'x'.repeat(32), { method: 'GET', query: '?ref=42' })).status, 401);
  assert.equal((await call(issues.GET, undefined, { method: 'GET', query: '?ref=42' })).status, 401);

  const temp = members.issueKey('temp', 'Temp', 'https://temp.example');
  assert.equal((await call(issues.GET, temp, { method: 'GET', query: '?ref=1' })).status, 200);
  const rotated = members.issueKey('temp', 'Temp', 'https://temp.example');
  assert.equal((await call(issues.GET, temp, { method: 'GET', query: '?ref=1' })).status, 401);
  members.revokeMember('temp');
  assert.equal((await call(issues.GET, rotated, { method: 'GET', query: '?ref=1' })).status, 401);
});

test('a member post is idempotent, absolutized against its site and sent at most once', async () => {
  const first = await call(issues.POST, albert, { body: issue({ send: true }) });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.post.url, 'https://kukapu.dev/blog/montar-una-cooperativa');
  assert.equal(first.data.campaign.status, 'scheduled');

  const again = await call(issues.POST, albert, { body: issue({ title: 'Montar una cooperativa (v2)', send: true }) });
  assert.equal(again.data.post.id, first.data.post.id);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM posts WHERE author_slug = 'albert'`).get().n, 1);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM campaigns WHERE post_id = ?`).get(first.data.post.id).n, 1);

  const post = posts.getPost(first.data.post.id);
  assert.equal(post.title, 'Montar una cooperativa (v2)');
  assert.equal(post.author_name, 'Albert');
  assert.match(post.body_md, /\(https:\/\/kukapu\.dev\/media\/a\.png\)/);
  assert.match(post.body_md, /\(https:\/\/kukapu\.dev\/blog\/otro\)/);
  assert.match(post.body_md, /\[ref\]: https:\/\/kukapu\.dev\/blog\/ref/);
  assert.equal(post.cover_url, 'https://kukapu.dev/media/cover.png');

  // Once it has gone out, asking again never re-sends it.
  db.prepare(`UPDATE campaigns SET status = 'sent', started_at = ? WHERE post_id = ?`).run(new Date().toISOString(), post.id);
  const late = await call(issues.POST, albert, { body: issue({ send: true }) });
  assert.match(late.data.warning, /no se repite/);
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM campaigns WHERE post_id = ?`).get(post.id).n, 1);

  const mail = await renderIssueEmail(post, { subject: post.title, preheader: '' });
  assert.match(mail.html, /href="https:\/\/kukapu\.dev\/blog\/montar-una-cooperativa"/);
  assert.match(mail.html, /Escribe Albert/);
  assert.match(mail.text, /— Albert\n/);
});

test('a member can only publish URLs of its own site and cannot touch other members posts', async () => {
  const foreign = await call(issues.POST, oscar, { body: issue({ ref: '7', url: 'https://kukapu.dev/blog/x' }) });
  assert.equal(foreign.status, 400);
  const own = await call(issues.POST, oscar, { body: issue({ ref: '42', url: 'https://oscar.akorda.es/blog/x', send: false }) });
  assert.equal(own.status, 200);
  assert.notEqual(own.data.post.id, posts.getByMemberRef('albert', '42').id);
  assert.match(posts.getPost(own.data.post.id).body_md, /https:\/\/oscar\.akorda\.es\/media\/a\.png/);
  assert.equal(own.data.campaign, null);
});

test('unpublishing cancels a scheduled send; while sending it is refused', async () => {
  const { data } = await call(issues.POST, oscar, { body: issue({ ref: 'later', url: 'https://oscar.akorda.es/blog/later', send: true }) });
  assert.equal(data.campaign.status, 'scheduled');
  assert.equal(posts.listPublished().some((p) => p.id === data.post.id), false, 'hidden until its date');

  const gone = await call(issues.DELETE, oscar, { method: 'DELETE', query: '?ref=later' });
  assert.equal(gone.data.post.status, 'draft');
  assert.equal(getCampaignForPost(data.post.id), undefined);

  await call(issues.POST, oscar, { body: issue({ ref: 'busy', url: 'https://oscar.akorda.es/blog/busy', send: true }) });
  const busy = posts.getByMemberRef('oscar', 'busy');
  db.prepare(`UPDATE campaigns SET status = 'sending', started_at = ? WHERE post_id = ?`).run(new Date().toISOString(), busy.id);
  assert.equal((await call(issues.DELETE, oscar, { method: 'DELETE', query: '?ref=busy' })).status, 409);
  assert.equal((await call(issues.POST, oscar, { body: issue({ ref: 'busy', url: 'https://oscar.akorda.es/blog/busy' }) })).status, 409);
});

test('members subscribe people into the single akorda list, tagged with their source', async () => {
  const res = await call(subscribe.POST, oscar, { body: { email: 'Reader@Example.org', source: '/newsletter' } });
  assert.equal(res.status, 200);
  const row = db.prepare('SELECT email, status, source FROM subscribers WHERE email = ?').get('reader@example.org');
  assert.equal(row.status, 'pending');
  assert.equal(row.source, 'oscar:/newsletter');
  assert.equal((await call(subscribe.POST, oscar, { body: { email: 'nope' } })).status, 400);
  assert.equal((await call(subscribe.POST, undefined, { body: { email: 'a@b.org' } })).status, 401);
});

test('editing without `send` keeps a scheduled send and moves it with the date; preview saves nothing', async () => {
  const at = new Date(Date.now() + 2 * 86400_000).toISOString();
  await call(issues.POST, oscar, { body: issue({ ref: 'edit', url: 'https://oscar.akorda.es/blog/edit', send: true }) });
  const { data } = await call(issues.POST, oscar, { body: issue({ ref: 'edit', url: 'https://oscar.akorda.es/blog/edit', title: 'Editado', published_at: at }) });
  assert.equal(data.campaign.status, 'scheduled');
  assert.equal(data.campaign.scheduled_at, at);

  const before = db.prepare('SELECT COUNT(*) AS n FROM posts').get().n;
  const url = new URL('https://akorda.es/api/members/preview');
  const res = await preview.POST({ url, request: new Request(url, { method: 'POST', headers: { authorization: `Bearer ${oscar}` }, body: JSON.stringify(issue({ ref: 'nuevo', url: 'https://oscar.akorda.es/blog/nuevo' })) }) });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Escribe Óscar/);
  assert.match(html, /https:\/\/oscar\.akorda\.es\/media\/a\.png/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM posts').get().n, before);
});

test('akorda texts carry their signers and show up only in the feed of who signs them', async () => {
  const past = new Date(Date.now() - 3600_000).toISOString();
  const write = async (title, signers) => {
    const p = await posts.createPost({ title, body_md: 'Texto.' });
    posts.setSigners(p.id, signers);
    posts.setPublished(p.id, past);
    return posts.getPost(p.id);
  };
  const both = await write('Escrito a cuatro manos', ['oscar', 'albert', 'temp', 'nadie']);
  assert.deepEqual(both.signers, ['albert', 'oscar']); // solo socios activos, en orden de alta
  assert.equal(both.author_name, 'Albert y Óscar');
  const solo = await write('Solo de Óscar', ['oscar']);
  const draft = await posts.createPost({ title: 'Borrador de Albert', body_md: 'x' });
  posts.setSigners(draft.id, ['albert']);
  const unsigned = await write('Sin firma', []);
  assert.equal(unsigned.author_name, null);

  const get = async (key) => {
    const url = new URL('https://akorda.es/api/members/feed');
    const res = await feed.GET({ url, request: new Request(url, { headers: key ? { authorization: `Bearer ${key}` } : {} }) });
    return { status: res.status, data: await res.json() };
  };
  assert.equal((await get()).status, 401);
  const mine = (await get(albert)).data.posts;
  assert.deepEqual(mine.map((p) => p.title), ['Escrito a cuatro manos']);
  assert.match(mine[0].url, new RegExp(`^https?://[^/]+/blog/${both.slug}$`));
  assert.deepEqual(mine[0].coauthors, ['Óscar']);
  const theirs = (await get(oscar)).data.posts.map((p) => p.title);
  assert.deepEqual(theirs.sort(), ['Escrito a cuatro manos', 'Solo de Óscar']);

  // Un texto de un socio no se puede firmar desde akorda: es suyo.
  const member = db.prepare('SELECT id FROM posts WHERE author_slug IS NOT NULL LIMIT 1').get();
  posts.setSigners(member.id, ['oscar']);
  assert.deepEqual(posts.getPost(member.id).signers, []);

  const { html } = await renderIssueEmail(both, { subject: 's', preheader: 'p' });
  assert.match(html, /Escriben Albert y Óscar/);
  assert.match(html, /— Albert y Óscar/);
  assert.match((await renderIssueEmail(solo, { subject: 's', preheader: 'p' })).html, /Escribe Óscar/);
  assert.match((await renderIssueEmail(unsigned, { subject: 's', preheader: 'p' })).html, /— akorda/);
});
