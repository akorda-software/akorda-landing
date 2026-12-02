import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { config, dbPath, mediaDir } from './config';

/**
 * SQLite (node:sqlite) single-file database living on the /data volume.
 * One process, low write volume: WAL + a busy timeout is all we need.
 */

const MIGRATIONS: string[] = [
  // 1 — initial schema
  `
  CREATE TABLE posts (
    id            INTEGER PRIMARY KEY,
    slug          TEXT NOT NULL UNIQUE,
    title         TEXT NOT NULL,
    description   TEXT NOT NULL DEFAULT '',
    body_md       TEXT NOT NULL DEFAULT '',
    body_html     TEXT NOT NULL DEFAULT '',
    toc_json      TEXT NOT NULL DEFAULT '[]',
    cover_url     TEXT,
    cover_alt     TEXT,
    category      TEXT NOT NULL DEFAULT 'emprender',
    issue_number  INTEGER UNIQUE,
    tags_json     TEXT NOT NULL DEFAULT '[]',
    status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    published_at  TEXT,
    updated_at    TEXT NOT NULL,
    created_at    TEXT NOT NULL,
    reading_minutes INTEGER NOT NULL DEFAULT 1,
    word_count    INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX posts_published_idx ON posts(status, published_at);

  CREATE TABLE subscribers (
    id              INTEGER PRIMARY KEY,
    email           TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name            TEXT,
    status          TEXT NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','active','unsubscribed','bounced','complained')),
    token           TEXT NOT NULL UNIQUE,
    source          TEXT,
    created_at      TEXT NOT NULL,
    confirm_sent_at TEXT,
    confirmed_at    TEXT,
    unsubscribed_at TEXT,
    welcome_sent_at TEXT,
    note            TEXT
  );
  CREATE INDEX subscribers_status_idx ON subscribers(status);

  CREATE TABLE campaigns (
    id            INTEGER PRIMARY KEY,
    post_id       INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
    subject       TEXT NOT NULL,
    preheader     TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL DEFAULT 'scheduled'
                  CHECK (status IN ('scheduled','sending','sent','cancelled','failed')),
    scheduled_at  TEXT NOT NULL,
    started_at    TEXT,
    finished_at   TEXT,
    total         INTEGER NOT NULL DEFAULT 0,
    sent_count    INTEGER NOT NULL DEFAULT 0,
    failed_count  INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT NOT NULL,
    last_error    TEXT
  );
  CREATE UNIQUE INDEX campaigns_one_per_post ON campaigns(post_id) WHERE status <> 'cancelled';

  CREATE TABLE deliveries (
    id            INTEGER PRIMARY KEY,
    campaign_id   INTEGER NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
    subscriber_id INTEGER NOT NULL REFERENCES subscribers(id) ON DELETE CASCADE,
    status        TEXT NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending','sent','failed','skipped')),
    attempts      INTEGER NOT NULL DEFAULT 0,
    message_id    TEXT,
    error         TEXT,
    sent_at       TEXT,
    UNIQUE (campaign_id, subscriber_id)
  );
  CREATE INDEX deliveries_pending_idx ON deliveries(campaign_id, status);
  CREATE INDEX deliveries_message_idx ON deliveries(message_id);

  CREATE TABLE email_events (
    id          INTEGER PRIMARY KEY,
    type        TEXT NOT NULL,
    email       TEXT,
    message_id  TEXT,
    detail      TEXT,
    payload     TEXT,
    created_at  TEXT NOT NULL
  );
  CREATE INDEX email_events_email_idx ON email_events(email);
  `,
  `
  ALTER TABLE deliveries ADD COLUMN consent_token TEXT;
  ALTER TABLE deliveries ADD COLUMN dispatch_key TEXT;
  ALTER TABLE deliveries ADD COLUMN retryable INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE deliveries ADD COLUMN wait_until INTEGER NOT NULL DEFAULT 0;
  CREATE UNIQUE INDEX deliveries_dispatch_key ON deliveries(dispatch_key) WHERE dispatch_key IS NOT NULL;
  CREATE TABLE send_clock (id INTEGER PRIMARY KEY, next_ms INTEGER NOT NULL);
  INSERT INTO send_clock VALUES (1, 0);
  -- The old worker had no durable marker before SES. Its outstanding rows cannot be replayed safely.
  UPDATE deliveries SET status='failed', error='Resultado anterior sin verificar'
    WHERE status='pending' AND campaign_id IN (SELECT id FROM campaigns WHERE started_at IS NOT NULL);
  UPDATE campaigns SET failed_count=(SELECT count(*) FROM deliveries WHERE campaign_id=campaigns.id AND status='failed'),
    last_error='Hay entregas anteriores sin verificar'
    WHERE EXISTS (SELECT 1 FROM deliveries WHERE campaign_id=campaigns.id AND status='failed');
  CREATE UNIQUE INDEX campaigns_started_post ON campaigns(post_id) WHERE started_at IS NOT NULL;
  CREATE TABLE sns_receipts (message_id TEXT PRIMARY KEY);
  UPDATE email_events SET payload=NULL;
  `,
  `
  ALTER TABLE posts ADD COLUMN creation_key TEXT;
  CREATE UNIQUE INDEX posts_creation_key ON posts(creation_key) WHERE creation_key IS NOT NULL;
  `,
  // 4 — socios: textos que llegan desde sus webs, con autor y enlace al original
  `
  CREATE TABLE members (
    id          INTEGER PRIMARY KEY,
    slug        TEXT NOT NULL UNIQUE,
    name        TEXT NOT NULL,
    site_url    TEXT NOT NULL,
    key_hash    TEXT NOT NULL UNIQUE,
    created_at  TEXT NOT NULL,
    revoked_at  TEXT
  );
  ALTER TABLE posts ADD COLUMN author_slug TEXT;
  ALTER TABLE posts ADD COLUMN author_name TEXT;
  ALTER TABLE posts ADD COLUMN canonical_url TEXT;
  ALTER TABLE posts ADD COLUMN member_ref TEXT;
  CREATE UNIQUE INDEX posts_member_ref ON posts(author_slug, member_ref) WHERE member_ref IS NOT NULL;
  `,
  // 5 — la lista de suscriptores del panel se pagina por fecha de alta (también filtrada por estado)
  `
  CREATE INDEX subscribers_created_idx ON subscribers(created_at, id);
  CREATE INDEX subscribers_status_created_idx ON subscribers(status, created_at, id);
  `,
  // 6 — los textos escritos en akorda llevan firma: uno o varios socios. Los que ya había los firmaban los dos.
  `
  ALTER TABLE posts ADD COLUMN signers_json TEXT;
  UPDATE posts SET
    signers_json = (SELECT json_group_array(slug) FROM (SELECT slug FROM members WHERE revoked_at IS NULL ORDER BY id)),
    author_name = (SELECT group_concat(name, ' y ') FROM (SELECT name FROM members WHERE revoked_at IS NULL ORDER BY id))
  WHERE author_slug IS NULL;
  `,
];

type Globals = { __akordaDb?: DatabaseSync; __akordaSchema?: number };
const g = globalThis as Globals;

function migrate(db: DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`);
  db.exec('BEGIN IMMEDIATE');
  try {
    const { v } = db.prepare('SELECT COALESCE(MAX(version),0) AS v FROM schema_migrations').get()!;
    for (let i = Number(v); i < MIGRATIONS.length; i++) {
      db.exec(MIGRATIONS[i]);
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(i + 1, now());
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function getDb(): DatabaseSync {
  if (g.__akordaDb) {
    if (g.__akordaSchema !== MIGRATIONS.length) {
      migrate(g.__akordaDb);
      g.__akordaDb.exec('PRAGMA synchronous=FULL');
      g.__akordaSchema = MIGRATIONS.length;
    }
    return g.__akordaDb;
  }
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(mediaDir(), { recursive: true });
  const db = new DatabaseSync(dbPath());
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
  `);
  try {
    migrate(db);
  } catch (error) {
    db.close();
    throw error;
  }
  g.__akordaSchema = MIGRATIONS.length;
  g.__akordaDb = db;
  return db;
}

export function now(): string {
  return new Date().toISOString();
}

/** Run fn inside a transaction (sync). */
export function tx<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn(db);
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
