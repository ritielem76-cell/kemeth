import Dexie, { type EntityTable } from 'dexie';
import type { Bill, Fact, Project, Purchase, Relato, RoutineBlock, RoutineLog, Settings, Task, Transaction } from './types';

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
  projects!: EntityTable<Project, 'id'>;
  purchases!: EntityTable<Purchase, 'id'>;
  relatos!: EntityTable<Relato, 'id'>;
  facts!: EntityTable<Fact, 'id'>;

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
    // Versão 2: captura livre. Só acrescenta tabelas e um índice; nenhum dado existente muda.
    this.version(2).stores({
      tasks: '++id, done, focusDate, projectId',
      projects: '++id, name',
      purchases: '++id, projectId, done',
      relatos: '++id, status, createdAt',
      facts: '++id, &key',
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
