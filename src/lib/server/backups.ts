import { mkdir, readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { config, dbPath } from './config';

const directory = path.join(config.dataDir, 'backups');
const snapshotName = /^akorda-\d{4}-\d{2}-\d{2}\.db$/;

async function snapshots() {
  const entries = await readdir(directory, { withFileTypes: true });
  return entries.filter(entry => entry.isFile() && snapshotName.test(entry.name))
    .map(entry => entry.name).sort().reverse();
}

export async function latestBackup() {
  try {
    const [latest] = await snapshots();
    return latest ? path.join(directory, latest) : null;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

// Called under the campaign worker's single-flight guard after draining due sends.
export async function dailyBackup(date = new Date()) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const name = `akorda-${date.toISOString().slice(0, 10)}.db`;
  let files = await snapshots();
  if (!files.includes(name)) {
    await new Promise<void>((resolve, reject) => {
      const worker = new Worker(path.resolve('scripts/sqlite-backup.mjs'), {
        workerData: { source: dbPath(), destination: path.join(directory, name) },
      });
      worker.once('error', reject);
      worker.once('exit', code => code === 0 ? resolve() : reject(new Error(`SQLite backup worker exited with code ${code}`)));
    });
    files = await snapshots();
  }
  for (const expired of files.slice(14)) await rm(path.join(directory, expired), { force: true });
}
