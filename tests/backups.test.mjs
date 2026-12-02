import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import './resolve.mjs';

test('daily snapshot includes committed WAL data, survives retries and retains fourteen dates', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'akorda-backup-'));
  process.env.DATA_DIR = dir;
  t.after(() => rm(dir, { recursive: true, force: true }));
  const db = new DatabaseSync(path.join(dir, 'akorda.db'));
  const { dailyBackup, latestBackup } = await import('../src/lib/server/backups.ts');
  assert.equal(await latestBackup(), null);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE example (value); INSERT INTO example VALUES (1)');
  const day = new Date('2026-03-16T23:59:59Z');
  try {
    await dailyBackup(day);
    db.exec('INSERT INTO example VALUES (2)');
    const folder = path.join(dir, 'backups');
    for (let i = 1; i <= 15; i++) {
      await writeFile(path.join(folder, 'akorda-2026-03-' + String(i).padStart(2, '0') + '.db'), '');
    }
    await writeFile(path.join(folder, 'notes'), '');
    await dailyBackup(day);
    const files = await readdir(folder);
    assert.ok(files.includes('notes'));
    assert.equal(files.filter(name => name.endsWith('.db')).length, 14);
    assert.ok(files.includes('akorda-2026-03-03.db'));
    assert.ok(!files.includes('akorda-2026-03-02.db'));
    const file = await latestBackup();
    assert.equal(path.basename(file), 'akorda-2026-03-16.db');
    const copy = new DatabaseSync(file, { readOnly: true });
    try {
      assert.equal(copy.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
      assert.deepEqual(copy.prepare('SELECT value FROM example').all().map(row => row.value), [1]);
    } finally {
      copy.close();
    }
  } finally {
    db.close();
  }
});
