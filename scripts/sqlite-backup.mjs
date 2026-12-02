// Runs outside the HTTP event loop. This thread owns its SQLite connection.
import { DatabaseSync } from 'node:sqlite';
import { workerData } from 'node:worker_threads';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';

const { source, destination } = workerData;
const folder = path.dirname(destination);
// A killed process may leave a partial file. Only reap old backup temporaries.
for (const name of readdirSync(folder)) {
  if (!/^\.vacuum-[a-f0-9-]{36}\.tmp$/.test(name)) continue;
  const file = path.join(folder, name);
  const stat = statSync(file, { throwIfNoEntry: false });
  if (stat && Date.now() - stat.mtimeMs > 86400_000) rmSync(file, { force: true });
}
const temporary = path.join(folder, '.vacuum-' + randomUUID() + '.tmp');
const db = new DatabaseSync(source, { readOnly: true });
try {
  closeSync(openSync(temporary, 'wx', 0o600));
  db.exec('PRAGMA busy_timeout = 5000');
  db.prepare('VACUUM INTO ?').run(temporary);
  renameSync(temporary, destination);
} finally {
  db.close();
  rmSync(temporary, { force: true });
}
