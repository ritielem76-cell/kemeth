import Dexie, { type EntityTable } from 'dexie';
import type { Bill, RoutineBlock, RoutineLog, Settings, Task, Transaction } from './types';

/**
 * Banco local (IndexedDB). Tudo fica apenas neste aparelho:
 * não há servidor, conta ou sincronização.
 */
export class KemethDB extends Dexie {
  transactions!: EntityTable<Transaction, 'id'>;
  bills!: EntityTable<Bill, 'id'>;
  tasks!: EntityTable<Task, 'id'>;
  blocks!: EntityTable<RoutineBlock, 'id'>;
  logs!: EntityTable<RoutineLog, 'id'>;
  settings!: EntityTable<Settings, 'id'>;

  constructor(name = 'kemeth') {
    super(name);
    // Apenas campos indexados aparecem aqui; os demais são guardados normalmente.
    this.version(1).stores({
      transactions: '++id, date, type, status, billId',
      bills: '++id, dueDate, paidAt',
      tasks: '++id, done, focusDate',
      blocks: '++id, date',
      logs: '++id, [blockId+date], date',
      settings: 'id',
    });
  }
}

export const db = new KemethDB();

/** Pede ao navegador que não apague os dados automaticamente quando faltar espaço. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    /* sem suporte: segue normalmente */
  }
  return false;
}
