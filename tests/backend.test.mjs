import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import './resolve.mjs';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { sign } from 'node:crypto';
import { SESv2Client } from '@aws-sdk/client-sesv2';

const dir = mkdtempSync(join(tmpdir(), 'akorda-test-'));
Object.assign(process.env, {
  DATA_DIR: dir, SESSION_SECRET: 'test-secret-'.repeat(4), SES_EVENTS_TOPIC_ARN: 'arn:aws:sns:eu-west-1:123456789012:test',
  AWS_REGION: 'eu-west-1', NEWSLETTER_MAX_RATE: '500', AWS_ACCESS_KEY_ID: '', AWS_SECRET_ACCESS_KEY: '',
});
const subs = await import('../src/lib/server/subscribers.ts');
const { getDb, now } = await import('../src/lib/server/db.ts');
const { hashPassword, verifyPassword, createSession, isAuthenticated } = await import('../src/lib/server/auth.ts');
const campaigns = await import('../src/lib/server/campaigns.ts');
const { handleSns } = await import('../src/lib/server/sns.ts');
const { renderMarkdown } = await import('../src/lib/server/markdown.ts');
const db = getDb();
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

test('consent cannot be restored by a stale link or by unsubscribing a suppressed address', () => {
  const { sub } = subs.upsertPending('one@example.org', null, 'web');
  assert.equal(subs.upsertPending(sub.email, null, 'web').sendConfirm, false);
  assert.equal(subs.confirm(sub).status, 'active');
  assert.equal(subs.claimWelcome(sub.id), true);
  assert.equal(subs.claimWelcome(sub.id), false);
  subs.unsubscribe(sub);
  assert.equal(subs.confirm(sub).status, 'unsubscribed');
  const next = subs.upsertPending(sub.email, null, 'web').sub;
  assert.notEqual(next.token, sub.token);
  assert.equal(subs.confirm(sub).status, 'pending');
  subs.setStatus(sub.id, 'complained');
  subs.unsubscribe(next);
  assert.equal(subs.getSubscriber(sub.id).status, 'complained');
});

test('password and session validation fail closed on malformed inputs', () => {
  const hash = hashPassword('test-password');
  assert.ok(verifyPassword('test-password', hash));
  assert.equal(verifyPassword('other', hash), false);
  assert.equal(verifyPassword('x', 'scrypt$32768$8$1$x$!'), false);
  const cookies = { set(_, value) { this.value = value; }, get() { return this; } };
  createSession(cookies);
  assert.ok(isAuthenticated(cookies));
  cookies.value += '.';
  assert.equal(isAuthenticated(cookies), false);
});

test('signed SNS complaint is applied once and its personal data can be erased', async t => {
  const pem = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
  execFileSync('openssl', ['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=test','-keyout',key,'-out',pem], { stdio:'ignore' });
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(readFileSync(pem)));
  const { sub } = subs.upsertPending('sns@example.org', null, 'web');
  const m = {
    Type:'Notification', MessageId:'signed-1', TopicArn:process.env.SES_EVENTS_TOPIC_ARN, Timestamp:now(),
    SignatureVersion:'2', SigningCertURL:'https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-abcdef.pem',
    Message:JSON.stringify({ eventType:'Complaint', complaint:{ complainedRecipients:[{ emailAddress:sub.email }] } }),
  };
  const canonical = ['Message','MessageId','Timestamp','TopicArn','Type'].map(k => k+'\n'+m[k]+'\n').join('');
  m.Signature = sign('RSA-SHA256', Buffer.from(canonical), readFileSync(key)).toString('base64');
  assert.equal((await handleSns({ ...m, TopicArn:'other' })).status, 403);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal((await handleSns({ ...m, Message:'{}' })).status, 403);
  await handleSns(m);
  await handleSns(m);
  assert.equal(subs.getSubscriber(sub.id).status, 'complained');
  assert.equal(db.prepare('SELECT count(*) AS n FROM email_events').get().n, 1);
  subs.deleteSubscriber(sub.id);
  assert.equal(db.prepare('SELECT count(*) AS n FROM email_events').get().n, 0);
});

test('markdown escapes raw HTML, keeps footnotes and accepts ordinary URLs', async () => {
  const { html } = await renderMarkdown('<aside>texto</aside>\n\n[web](https://example.org) y nota[^1].\n\n[^1]: Nota');
  assert.ok(!html.includes('<aside>'));
  assert.ok(html.includes('https://example.org'));
  assert.ok(html.includes('nota-ref-1'));
});

test('worker quarantines unknown outcomes, retries explicit throttling and sends only to confirmed recipients', async t => {
  const counted = new Map();
  const messages = [];
  t.mock.method(SESv2Client.prototype, 'send', async command => {
    if (command.constructor.name === 'GetAccountCommand') return { SendQuota:{ MaxSendRate:500 } };
    const to = command.input.Destination.ToAddresses[0];
    const n = (counted.get(to) ?? 0) + 1;
    counted.set(to, n);
    messages.push(command.input.Content.Simple);
    if (to === 'uncertain@example.org') throw new Error('transport disconnected');
    if (to === 'limited@example.org' && n === 1) throw Object.assign(new Error('quota'), {name:'TooManyRequestsException', $metadata:{httpStatusCode:429}});
    return { MessageId:'local' };
  });
  // Only after installing the local SDK stub.
  process.env.AWS_ACCESS_KEY_ID = process.env.AWS_SECRET_ACCESS_KEY = 'test';
  try {
    const { lastInsertRowid: post } = db.prepare("INSERT INTO posts(slug,title,status,published_at,updated_at,created_at) VALUES('test','Test','published',?,?,?)").run(now(), now(), now());
    subs.importActive(['uncertain@example.org','limited@example.org'], 'fixture');
    const pending = subs.upsertPending('unconfirmed@example.org', null, 'web').sub;
    db.prepare("UPDATE subscribers SET status='active' WHERE id=?").run(pending.id);
    const c = campaigns.scheduleCampaign(Number(post), { subject:'Test', preheader:'Resumen' });
    const deadline = Date.now()+15000;
    while (campaigns.getCampaign(c.id).status !== 'failed' && Date.now()<deadline) await new Promise(r=>setTimeout(r,50));
    assert.deepEqual(Object.fromEntries(counted), {'uncertain@example.org':1, 'limited@example.org':2});
    const result = campaigns.getCampaign(c.id);
    assert.deepEqual([result.total,result.sent_count,result.failed_count], [2,1,1]);
    campaigns.retryCampaign(c.id);
    await new Promise(r=>setTimeout(r,100));
    assert.equal(counted.get('uncertain@example.org'),1);
    assert.deepEqual(messages[0].Headers.map(h=>h.Name), ['List-Unsubscribe','List-Unsubscribe-Post']);
    assert.ok(messages[0].Body.Text.Data.length);
    assert.ok(messages[0].Body.Html.Data.includes('Resumen'));
  } finally {
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
  }
});

test('repeating the initial save preserves the post identity and latest draft', async () => {
  const { createPost } = await import('../src/lib/server/posts.ts');
  const key = 'example-editor-session';
  const original = await createPost({title:'Draft', body_md:'First save'}, key);
  const retry = await createPost({title:'Edited draft', body_md:'Latest save'}, key);
  assert.equal(original.id, retry.id);
  assert.equal(retry.body_md, 'Latest save');
});

test('cancellation during transport prevents further claims and a second campaign', async t => {
  const { createPost, setPublished } = await import('../src/lib/server/posts.ts');
  const post = await createPost({title:'Cancel test', body_md:'Test'});
  setPublished(post.id, now());
  const c = campaigns.scheduleCampaign(post.id, {subject:'Cancel',preheader:''});
  let accepted = 0;
  t.mock.method(SESv2Client.prototype, 'send', async command => {
    if (command.constructor.name === 'GetAccountCommand') return { SendQuota:{ MaxSendRate:500 } };
    accepted++;
    campaigns.cancelCampaign(c.id);
    return { MessageId:'local' };
  });
  process.env.AWS_ACCESS_KEY_ID = process.env.AWS_SECRET_ACCESS_KEY = 'test';
  try {
    const deadline = Date.now()+3000;
    while (campaigns.getCampaign(c.id).status !== 'cancelled' && Date.now()<deadline) await new Promise(r=>setTimeout(r,25));
    assert.equal(campaigns.getCampaign(c.id).status, 'cancelled');
    assert.equal(accepted,1);
    assert.throws(() => campaigns.scheduleCampaign(post.id, {subject:'Repeat',preheader:''}));
    assert.equal(campaigns.getCampaign(c.id).sent_count, 1);
  } finally {
    delete process.env.AWS_ACCESS_KEY_ID;
    delete process.env.AWS_SECRET_ACCESS_KEY;
  }
});

test('process exit after provider acceptance leaves a durable non-retryable attempt', async () => {
  const { createPost, setPublished } = await import('../src/lib/server/posts.ts');
  const post = await createPost({title:'Restart test', body_md:'Test'});
  setPublished(post.id, now());
  const c = campaigns.scheduleCampaign(post.id, {subject:'Restart', preheader:''});
  // spawnSync keeps this test process's worker from running until the child exits.
  execFileSync(process.execPath, ['--experimental-strip-types', 'tests/crash-worker.mjs'], {
    env: { ...process.env, AWS_ACCESS_KEY_ID:'fixture', AWS_SECRET_ACCESS_KEY:'fixture' },
  });
  const claimed = db.prepare("SELECT * FROM deliveries WHERE campaign_id=? AND dispatch_key IS NOT NULL").get(c.id);
  assert.ok(claimed);
  db.prepare('UPDATE deliveries SET wait_until=0 WHERE id=?').run(claimed.id);
  const deadline = Date.now()+3000;
  while (campaigns.getCampaign(c.id).status !== 'failed' && Date.now()<deadline) await new Promise(r=>setTimeout(r,25));
  campaigns.retryCampaign(c.id);
  await new Promise(r=>setTimeout(r,100));
  const result = db.prepare('SELECT status,attempts FROM deliveries WHERE id=?').get(claimed.id);
  assert.deepEqual([result.status,result.attempts], ['failed',1]);
  assert.equal(campaigns.getCampaign(c.id).status, 'failed');
});

test('SES From encodes only the Unicode display name as complete RFC 2047 words', async () => {
  const { formatFromAddress } = await import('../src/lib/server/email/ses.ts');
  const address = 'newsletter@kukapu.dev';
  for (const name of ['Albert Álvarez · kukapu', 'É🙂'.repeat(30)]) {
    const formatted = formatFromAddress(name + ' <' + address + '>');
    assert.ok(formatted.endsWith(' <' + address + '>'));
    const words = formatted.slice(0, formatted.lastIndexOf(' <')).split(' ');
    const decoded = words.map(word => {
      assert.ok(word.length <= 75);
      const [, encoded] = /^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/.exec(word);
      return Buffer.from(encoded, 'base64').toString('utf8');
    }).join('');
    assert.equal(decoded, name);
  }
  for (const value of [address, 'Albert <' + address + '>']) assert.equal(formatFromAddress(value), value);
  assert.throws(() => formatFromAddress('Á <álvarez@kukapu.dev>'));
});

test('long issues stay under the Gmail clipping budget and link to the rest', async () => {
  const { renderIssueEmail, EMAIL_HTML_BUDGET, UNSUB_PLACEHOLDER } = await import('../src/lib/server/email/templates.ts');
  const para = i => `Párrafo ${i} con **negrita**, un [enlace](/blog) y una nota[^n${i % 3}]. ` + 'Texto de relleno bastante largo para simular un tocho. '.repeat(8);
  const code = '```elixir\ndefmodule Demo do\n  def run(x), do: {:ok, x}\nend\n\n\nIO.puts("hola")\n```';
  const long = Array.from({ length: 220 }, (_, i) => (i % 15 === 7 ? code : para(i))).join('\n\n') + '\n\n[^n0]: Cero.\n[^n1]: Uno.\n[^n2]: Dos.';
  const base = { slug: 'tocho', title: 'Un tocho', description: 'Muy largo', category: 'desarrollo', reading_minutes: 60, issue_number: 7, published_at: '2026-12-01T10:00:00.000Z', cover_url: null };
  const big = await renderIssueEmail({ ...base, body_md: long }, { subject: 'Un tocho', preheader: 'x' });
  assert.ok(Buffer.byteLength(big.html) <= EMAIL_HTML_BUDGET, `html is ${Buffer.byteLength(big.html)} bytes`);
  assert.ok(big.html.includes('Seguir leyendo'));
  assert.ok(big.html.includes(UNSUB_PLACEHOLDER), 'footer with unsubscribe link survives');
  assert.ok(big.html.includes('Párrafo 50'), 'cuts late, not early');
  assert.ok(!big.html.includes('[^n'), 'no dangling footnote references');
  assert.ok(big.text.includes('Párrafo 219'), 'plain text keeps everything');
  const short = await renderIssueEmail({ ...base, body_md: long.split('\n\n').slice(0, 10).join('\n\n') + '\n\n[^n0]: Cero.\n[^n1]: Uno.\n[^n2]: Dos.' }, { subject: 'Corto', preheader: 'x' });
  assert.ok(!short.html.includes('Seguir leyendo'));
});

test('rescheduling cannot hide a post while its newsletter is sending', async () => {
  const { POST } = await import('../src/pages/admin/api/[action].ts');
  const { createPost, setPublished, getPost } = await import('../src/lib/server/posts.ts');
  const post = await createPost({ title: 'Visible article', body_md: 'Published' });
  const published = now();
  setPublished(post.id, published);
  db.prepare("INSERT INTO campaigns (post_id, subject, status, scheduled_at, started_at, created_at) VALUES (?, ?, 'sending', ?, ?, ?)")
    .run(post.id, post.title, published, published, published);
  try {
    const response = await POST({
      params: { action: 'publish' },
      request: new Request('https://akorda.es/admin/api/publish', {
        method: 'POST',
        body: JSON.stringify({ id: post.id, mode: 'schedule', at: new Date(Date.now() + 86400000).toISOString() }),
      }),
    });
    assert.equal(response.status, 400);
    assert.equal(getPost(post.id).published_at, published);
  } finally {
    db.prepare('DELETE FROM posts WHERE id=?').run(post.id);
  }
});

test('rate limits key on the visitor behind Cloudflare, not on the proxy', async () => {
  const { clientIp } = await import('../src/lib/server/auth.ts');
  const req = (h) => new Request('https://akorda.es/api/subscribe', { method: 'POST', headers: h });
  assert.equal(clientIp(req({ 'cf-connecting-ip': '203.0.113.7' }), '10.0.0.2'), '203.0.113.7');
  assert.equal(clientIp(req({ 'cf-connecting-ip': '2001:db8::1' }), '10.0.0.2'), '2001:db8::1');
  assert.equal(clientIp(req({}), '10.0.0.2'), '10.0.0.2');
  assert.equal(clientIp(req({ 'cf-connecting-ip': 'x; drop' }), '10.0.0.2'), '10.0.0.2');
});

test('an issue whose first block alone exceeds the budget still fits', async () => {
  const { renderIssueEmail, EMAIL_HTML_BUDGET, UNSUB_PLACEHOLDER } = await import('../src/lib/server/email/templates.ts');
  const huge = 'Una sola frase enorme sin saltos de párrafo. '.repeat(3000);
  const mail = await renderIssueEmail({ slug: 'muro', title: 'Muro', description: '', category: 'desarrollo', reading_minutes: 90, issue_number: 8, published_at: '2026-12-01T10:00:00.000Z', cover_url: null, body_md: huge }, { subject: 'Muro', preheader: '' });
  const sent = mail.html.replaceAll(UNSUB_PLACEHOLDER, 'https://akorda.es/newsletter/baja?t=' + 'x'.repeat(43));
  assert.ok(Buffer.byteLength(sent) <= EMAIL_HTML_BUDGET, `html is ${Buffer.byteLength(sent)} bytes`);
  assert.ok(mail.html.includes('Seguir leyendo'));
  assert.ok(mail.html.includes(UNSUB_PLACEHOLDER));
});

test('the admin subscriber list pages in stable order without loading everyone', () => {
  const db = getDb();
  const insert = db.prepare(`INSERT INTO subscribers (email, status, token, source, created_at) VALUES (?, 'active', ?, 'paging-test', ?)`);
  for (let i = 0; i < 45; i++) insert.run(`paging-${i}@example.org`, `paging-token-${i}`, '2026-01-01T00:00:00.000Z');
  const seen = new Set();
  for (let page = 0; page < 3; page++) {
    const { total, rows } = subs.listSubscribers({ q: 'paging-', limit: 20, offset: page * 20 });
    assert.equal(total, 45);
    assert.equal(rows.length, page < 2 ? 20 : 5);
    for (const r of rows) seen.add(r.id);
  }
  assert.equal(seen.size, 45, 'same created_at must not repeat or skip rows across pages');
  db.prepare(`DELETE FROM subscribers WHERE source = 'paging-test'`).run();
});
