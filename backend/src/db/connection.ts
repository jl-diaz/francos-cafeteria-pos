import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';
import { initializeSchema } from './schema.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_DB_PATH = path.resolve(
  __dirname,
  '../../data/francos-pos.sqlite'
);

export const DEFAULT_BACKUP_DIR = path.resolve(
  __dirname,
  '../../backups'
);

/**
 * Opens a SQLite connection, ensures the parent directory exists, and initializes schema/pragmas.
 */
export function openDatabase(dbPath: string = process.env.DB_PATH || DEFAULT_DB_PATH): Database.Database {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new Database(dbPath);
  initializeSchema(db);
  return db;
}

/**
 * Creates a consistent hot backup copy of the SQLite database using SQLite's online backup API.
 */
export async function backupDatabase(
  db: Database.Database,
  backupDir: string = process.env.BACKUP_DIR || DEFAULT_BACKUP_DIR
): Promise<string> {
  fs.mkdirSync(backupDir, { recursive: true });

  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
  const destination = path.join(backupDir, `francos-pos-${stamp}.sqlite`);

  await db.backup(destination);
  return destination;
}
