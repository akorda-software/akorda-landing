import GithubSlugger from 'github-slugger';
import { getDb, now, tx } from './db';
import { renderMarkdown, type TocItem } from './markdown';
import { absoluteUrl } from './config';
import { listMembers } from './members';

export type PostRow = {
  id: number;
  slug: string;
  title: string;
  description: string;
  body_md: string;
  body_html: string;
  toc_json: string;
  cover_url: string | null;
  cover_alt: string | null;
  category: string;
  issue_number: number | null;
  tags_json: string;
  status: 'draft' | 'published';
  published_at: string | null;
  updated_at: string;
  created_at: string;
  reading_minutes: number;
  word_count: number;
  /** Socio que lo escribió en su web; null = texto propio de akorda. */
  author_slug: string | null;
  author_name: string | null;
  /** Original en la web del socio. Los textos propios viven en /blog/<slug>. */
  canonical_url: string | null;
  member_ref: string | null;
  /** Textos propios de akorda: socios que los firman (slugs, en orden de alta). `author_name` guarda sus nombres ya unidos. */
  signers_json: string | null;
};

export type Post = Omit<PostRow, 'toc_json' | 'tags_json' | 'signers_json'> & { toc: TocItem[]; tags: string[]; signers: string[] };

function hydrate(row: PostRow | undefined): Post | undefined {
  if (!row) return undefined;
  const { toc_json, tags_json, signers_json, ...rest } = row;
  return { ...rest, toc: JSON.parse(toc_json || '[]'), tags: JSON.parse(tags_json || '[]'), signers: JSON.parse(signers_json || '[]') };
}

const LIST_COLUMNS = `p.id, p.slug, p.title, p.description, substr(p.body_md, 1, 800) AS body_md, '' AS body_html, '[]' AS toc_json, p.cover_url, p.cover_alt,
  p.category, p.issue_number, p.tags_json, p.status, p.published_at, p.updated_at, p.created_at, p.reading_minutes, p.word_count,
  p.author_slug, p.author_name, p.canonical_url, p.member_ref, p.signers_json`;

/** Published and visible now (scheduled posts stay hidden until their date). */
const VISIBLE = `p.status = 'published' AND p.published_at IS NOT NULL AND p.published_at <= ?`;

export function listPublished(opts: { limit?: number; category?: string } = {}): Post[] {
  const db = getDb();
  const params: (string | number)[] = [now()];
  let sql = `SELECT ${LIST_COLUMNS} FROM posts p WHERE ${VISIBLE}`;
  if (opts.category) {
    sql += ' AND p.category = ?';
    params.push(opts.category);
  }
  sql += ' ORDER BY p.published_at DESC';
  if (opts.limit) {
    sql += ' LIMIT ?';
    params.push(opts.limit);
  }
  return (db.prepare(sql).all(...params) as PostRow[]).map((r) => hydrate(r)!);
}

/** Full rows for feeds. */
export function listPublishedFull(limit = 30): Post[] {
  return (getDb().prepare(`SELECT * FROM posts p WHERE ${VISIBLE} ORDER BY published_at DESC LIMIT ?`).all(now(), limit) as PostRow[]).map(
    (r) => hydrate(r)!,
  );
}

export function getPublishedBySlug(slug: string): Post | undefined {
  return hydrate(getDb().prepare(`SELECT * FROM posts p WHERE p.slug = ? AND ${VISIBLE}`).get(slug, now()) as PostRow | undefined);
}

export function getAdjacent(post: Post): { newer?: Post; older?: Post } {
  const db = getDb();
  const t = now();
  const newer = db
    .prepare(`SELECT ${LIST_COLUMNS} FROM posts p WHERE ${VISIBLE} AND p.published_at > ? ORDER BY p.published_at ASC LIMIT 1`)
    .get(t, post.published_at) as PostRow | undefined;
  const older = db
    .prepare(`SELECT ${LIST_COLUMNS} FROM posts p WHERE ${VISIBLE} AND p.published_at < ? ORDER BY p.published_at DESC LIMIT 1`)
    .get(t, post.published_at) as PostRow | undefined;
  return { newer: hydrate(newer), older: hydrate(older) };
}

export function getPost(id: number): Post | undefined {
  return hydrate(getDb().prepare('SELECT * FROM posts WHERE id = ?').get(id) as PostRow | undefined);
}

export function getPostBySlug(slug: string): Post | undefined {
  return hydrate(getDb().prepare('SELECT * FROM posts WHERE slug = ?').get(slug) as PostRow | undefined);
}

export type AdminPostListItem = Post & { campaign_status: string | null; campaign_sent: number | null; campaign_total: number | null };

export function listAllForAdmin(): AdminPostListItem[] {
  const rows = getDb()
    .prepare(
      `SELECT ${LIST_COLUMNS},
              c.status AS campaign_status, c.sent_count AS campaign_sent, c.total AS campaign_total
       FROM posts p LEFT JOIN campaigns c ON c.post_id = p.id AND c.status <> 'cancelled'
       ORDER BY COALESCE(p.published_at, p.updated_at) DESC`,
    )
    .all() as (PostRow & { campaign_status: string | null; campaign_sent: number | null; campaign_total: number | null })[];
  return rows.map((r) => ({ ...hydrate(r)!, campaign_status: r.campaign_status, campaign_sent: r.campaign_sent, campaign_total: r.campaign_total }));
}

export function slugify(text: string): string {
  return new GithubSlugger().slug(text.normalize('NFD').replace(/[̀-ͯ]/g, '')).slice(0, 90).replace(/-+$/, '') || 'articulo';
}

export function uniqueSlug(base: string, excludeId?: number): string {
  const db = getDb();
  let slug = slugify(base);
  let n = 2;
  const exists = (s: string) =>
    !!db.prepare('SELECT 1 FROM posts WHERE slug = ? AND id IS NOT ?').get(s, excludeId ?? null);
  const root = slug;
  while (exists(slug)) slug = `${root}-${n++}`;
  return slug;
}

export type PostInput = {
  title: string;
  slug?: string;
  description?: string;
  body_md: string;
  cover_url?: string | null;
  cover_alt?: string | null;
  category?: string;
  tags?: string[];
};

export async function createPost(input: PostInput, creationKey: string | null = null): Promise<Post> {
  const rendered = await renderMarkdown(input.body_md);
  const saved = tx((db) => {
    const existing = creationKey && db.prepare('SELECT id FROM posts WHERE creation_key=?').get(creationKey);
    if (existing) return { id: Number(existing.id), created: false };
    const t = now();
    const slug = uniqueSlug(input.slug || input.title);
    const res = getDb()
      .prepare(
        `INSERT INTO posts (creation_key, slug, title, description, body_md, body_html, toc_json, cover_url, cover_alt, category, tags_json,
                            status, updated_at, created_at, reading_minutes, word_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
      )
      .run(
        creationKey,
        slug,
        input.title,
        input.description ?? '',
        input.body_md,
        rendered.html,
        JSON.stringify(rendered.toc),
        input.cover_url || null,
        input.cover_alt || null,
        input.category || 'emprender',
        JSON.stringify(input.tags ?? []),
        t,
        t,
        rendered.readingMinutes,
        rendered.wordCount,
      );
    return { id: Number(res.lastInsertRowid), created: true };
  });
  // A retry after a lost response may contain edits made since the original insert.
  return saved.created ? getPost(saved.id)! : updatePost(saved.id, input);
}

export async function updatePost(id: number, input: PostInput): Promise<Post> {
  const current = getPost(id);
  if (!current) throw new Error('Artículo no encontrado');
  const rendered = await renderMarkdown(input.body_md);
  const slug = input.slug ? uniqueSlug(input.slug, id) : current.slug;
  getDb()
    .prepare(
      `UPDATE posts SET slug = ?, title = ?, description = ?, body_md = ?, body_html = ?, toc_json = ?, cover_url = ?, cover_alt = ?,
         category = ?, tags_json = ?, updated_at = ?, reading_minutes = ?, word_count = ? WHERE id = ?`,
    )
    .run(
      slug,
      input.title,
      input.description ?? '',
      input.body_md,
      rendered.html,
      JSON.stringify(rendered.toc),
      input.cover_url || null,
      input.cover_alt || null,
      input.category || current.category,
      JSON.stringify(input.tags ?? []),
      now(),
      rendered.readingMinutes,
      rendered.wordCount,
      id,
    );
  return getPost(id)!;
}

export function setPublished(id: number, publishedAt: string | null) {
  if (publishedAt) {
    // The issue number is assigned on first publication and never changes.
    getDb()
      .prepare(
        `UPDATE posts SET status = 'published', published_at = ?, updated_at = ?,
           issue_number = COALESCE(issue_number, (SELECT COALESCE(MAX(issue_number), 0) + 1 FROM posts))
         WHERE id = ?`,
      )
      .run(publishedAt, now(), id);
  } else {
    getDb().prepare(`UPDATE posts SET status = 'draft', updated_at = ? WHERE id = ?`).run(now(), id);
  }
}

export function deletePost(id: number) {
  getDb().prepare('DELETE FROM posts WHERE id = ?').run(id);
}

export function countPosts() {
  return getDb()
    .prepare(`SELECT SUM(status = 'published') AS published, SUM(status = 'draft') AS drafts FROM posts`)
    .get() as { published: number | null; drafts: number | null };
}

/** Re-render every post (after markdown pipeline changes). */
export async function rerenderAll() {
  const rows = getDb().prepare('SELECT id, body_md FROM posts').all() as { id: number; body_md: string }[];
  for (const r of rows) {
    const out = await renderMarkdown(r.body_md);
    getDb()
      .prepare('UPDATE posts SET body_html = ?, toc_json = ?, reading_minutes = ?, word_count = ? WHERE id = ?')
      .run(out.html, JSON.stringify(out.toc), out.readingMinutes, out.wordCount, r.id);
  }
  return rows.length;
}

/** Dirección pública de un texto: el original del socio o la página de akorda. */
export function postUrl(post: Pick<Post, 'slug' | 'canonical_url'>): string {
  return post.canonical_url || absoluteUrl(`/blog/${post.slug}`);
}

export function getByMemberRef(authorSlug: string, ref: string): Post | undefined {
  return hydrate(
    getDb().prepare('SELECT * FROM posts WHERE author_slug = ? AND member_ref = ?').get(authorSlug, ref) as PostRow | undefined,
  );
}

/** Crea o actualiza el texto de un socio (idempotente por su referencia). Queda en borrador hasta publicarlo. */
export async function upsertMemberPost(
  member: { slug: string; name: string },
  ref: string,
  canonicalUrl: string,
  input: PostInput,
): Promise<Post> {
  const existing = getByMemberRef(member.slug, ref);
  const post = existing
    ? await updatePost(existing.id, { ...input, slug: undefined })
    : await createPost({ ...input, slug: input.slug || input.title }, `member:${member.slug}:${ref}`);
  getDb()
    .prepare('UPDATE posts SET author_slug = ?, author_name = ?, canonical_url = ?, member_ref = ? WHERE id = ?')
    .run(member.slug, member.name, canonicalUrl, ref, post.id);
  return getPost(post.id)!;
}

/** «Albert», «Albert y Óscar», «Albert, Óscar y Ana». */
export function joinNames(names: string[]): string {
  return names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} y ${names.at(-1)}`;
}

/**
 * Quién firma un texto escrito en akorda: uno o varios socios activos (sin
 * ninguno, firma akorda). Se guardan sus slugs y sus nombres ya unidos en
 * `author_name`, que es lo que enseñan el blog, el RSS y el correo.
 */
export function setSigners(id: number, slugs: string[]): Post {
  const chosen = listMembers().filter((m) => !m.revoked_at && slugs.includes(m.slug));
  getDb()
    .prepare('UPDATE posts SET signers_json = ?, author_name = ? WHERE id = ? AND author_slug IS NULL')
    .run(JSON.stringify(chosen.map((m) => m.slug)), joinNames(chosen.map((m) => m.name)) || null, id);
  return getPost(id)!;
}

/** Textos propios de akorda, visibles ya, que firma este socio (para listarlos en su web). */
export function listSignedBy(slug: string, limit = 50): Post[] {
  return (
    getDb()
      .prepare(
        `SELECT ${LIST_COLUMNS} FROM posts p WHERE ${VISIBLE} AND p.author_slug IS NULL
           AND EXISTS (SELECT 1 FROM json_each(p.signers_json) WHERE value = ?)
         ORDER BY p.published_at DESC LIMIT ?`,
      )
      .all(now(), slug, limit) as PostRow[]
  ).map((r) => hydrate(r)!);
}
