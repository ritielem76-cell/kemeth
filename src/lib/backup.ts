import type { KemethDB } from '../db/db';

/**
 * Backup completo em um arquivo JSON legível.
 * O arquivo fica com a pessoa (Downloads, Drive, e-mail para si mesma…).
 */

const TABLES = ['transactions', 'bills', 'tasks', 'blocks', 'logs', 'settings'] as const;
type TableName = (typeof TABLES)[number];

export interface BackupFile {
  app: 'kemeth';
  version: 1;
  exportedAt: string;
  data: Record<TableName, unknown[]>;
}

export async function exportData(db: KemethDB): Promise<BackupFile> {
  const data = {} as Record<TableName, unknown[]>;
  for (const t of TABLES) data[t] = await db.table(t).toArray();
  return { app: 'kemeth', version: 1, exportedAt: new Date().toISOString(), data };
}

export function validateBackup(raw: unknown): BackupFile {
  const b = raw as BackupFile;
  if (!b || b.app !== 'kemeth' || b.version !== 1 || typeof b.data !== 'object') {
    throw new Error('Este arquivo não é um backup do Kemeth.');
  }
  for (const t of TABLES) {
    if (!Array.isArray(b.data[t])) throw new Error(`Backup incompleto: falta "${t}".`);
  }
  return b;
}

/** Substitui TODOS os dados atuais pelos do backup (numa única transação). */
export async function importData(db: KemethDB, raw: unknown): Promise<void> {
  const b = validateBackup(raw);
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    for (const t of TABLES) {
      await db.table(t).clear();
      await db.table(t).bulkPut(b.data[t]);
    }
  });
}

export function downloadJSON(obj: unknown, filename: string) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
