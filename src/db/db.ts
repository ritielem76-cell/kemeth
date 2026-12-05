import Dexie, { type EntityTable } from 'dexie';
import type { Bill, Fact, ImportBatch, Project, Purchase, Relato, RoutineBlock, RoutineLog, Settings, Task, Transaction } from './types';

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
  imports!: EntityTable<ImportBatch, 'id'>;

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
    // Versão 3: lotes de importação. Importações antigas (sem lote) são reconhecidas porque
    // todas as linhas de uma importação foram gravadas no mesmo milissegundo; lançamentos
    // feitos à mão nunca compartilham esse horário. Nada é apagado aqui.
    this.version(3)
      .stores({ transactions: '++id, date, type, status, billId, importId', imports: '++id, createdAt' })
      .upgrade((tx) => adoptLegacyImports(tx.table('transactions'), tx.table('imports')));
  }
}

/**
 * Reconhece importações feitas antes dos lotes existirem: todas as linhas de uma importação
 * foram gravadas no mesmo milissegundo, e lançamentos feitos à mão nunca compartilham esse
 * horário. Cria um lote para cada grupo (marcado como "reconhecido pelo horário"). Não apaga nada.
 */
export async function adoptLegacyImports(transactions: Dexie.Table, imports: Dexie.Table) {
  const all: Transaction[] = await transactions.toArray();
  const groups = new Map<number, Transaction[]>();
  for (const t of all) if (t.billId == null && t.importId == null) groups.set(t.createdAt, [...(groups.get(t.createdAt) ?? []), t]);
  for (const [createdAt, list] of groups) {
    if (list.length < 2) continue;
    const importId = (await imports.add({ createdAt, count: list.length, legacy: true } satisfies ImportBatch)) as number;
    for (const t of list) await transactions.update(t.id!, { importId });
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
