import { adoptLegacyImports, type KemethDB } from '../db/db';

/**
 * Backup completo em um arquivo JSON legível.
 *
 * Exporta TODAS as tabelas do banco, descobertas automaticamente: quando novas
 * tabelas forem criadas (dívidas, parcelas, cartões, hábitos…), elas entram no
 * backup sem nenhuma mudança aqui. Um teste garante isso.
 */

export interface BackupFile {
  app: 'kemeth';
  /** Versão do formato do arquivo. */
  version: 1;
  /** Versão do esquema do banco no momento da exportação. */
  schema: number;
  exportedAt: string;
  data: Record<string, unknown[]>;
}

/** Nomes legíveis (singular, plural) para o resumo exibido antes de restaurar. */
const TABLE_LABEL: Record<string, [string, string]> = {
  transactions: ['lançamento', 'lançamentos'],
  bills: ['conta a pagar', 'contas a pagar'],
  tasks: ['tarefa', 'tarefas'],
  blocks: ['bloco de rotina', 'blocos de rotina'],
  logs: ['registro da rotina', 'registros da rotina'],
  settings: ['configuração', 'configurações'],
  projects: ['projeto', 'projetos'],
  purchases: ['compra', 'compras'],
  relatos: ['relato', 'relatos'],
  facts: ['fato confirmado', 'fatos confirmados'],
  imports: ['importação de planilha', 'importações de planilha'],
};
const label = (name: string, n: number) => TABLE_LABEL[name]?.[n === 1 ? 0 : 1] ?? name;

export async function exportData(db: KemethDB): Promise<BackupFile> {
  const data: Record<string, unknown[]> = {};
  for (const table of db.tables) data[table.name] = await table.toArray();
  return { app: 'kemeth', version: 1, schema: db.verno, exportedAt: new Date().toISOString(), data };
}

export function validateBackup(raw: unknown, db: KemethDB): BackupFile {
  const b = raw as BackupFile;
  if (!b || typeof b !== 'object' || b.app !== 'kemeth' || typeof b.data !== 'object' || !b.data) {
    throw new Error('Este arquivo não é um backup do Kemeth.');
  }
  if (b.version !== 1) throw new Error('Este backup foi feito por uma versão mais nova do Kemeth. Atualize o app.');
  if (typeof b.schema === 'number' && b.schema > db.verno) {
    throw new Error('Este backup foi feito por uma versão mais nova do Kemeth. Atualize o app.');
  }
  const known = new Set(db.tables.map((t) => t.name));
  for (const [name, rows] of Object.entries(b.data)) {
    if (!known.has(name)) continue; // tabela desconhecida: ignorada
    if (!Array.isArray(rows) || rows.some((r) => !r || typeof r !== 'object')) {
      throw new Error(`O backup está danificado (parte "${label(name, 2)}").`);
    }
  }
  if (!db.tables.some((t) => Array.isArray(b.data[t.name]))) {
    throw new Error('O backup está vazio ou danificado.');
  }
  return b;
}

/** Resumo legível: "12 tarefas, 4 contas a pagar, …". */
export function describeBackup(b: BackupFile): string {
  const parts = Object.entries(b.data)
    .filter(([name, rows]) => name !== 'logs' && Array.isArray(rows) && rows.length > 0)
    .map(([name, rows]) => `${rows.length} ${label(name, rows.length)}`);
  const when = new Date(b.exportedAt);
  const date = isNaN(when.getTime()) ? '' : ` (feito em ${when.toLocaleDateString('pt-BR')})`;
  return (parts.length ? parts.join(', ') : 'nenhum dado') + date;
}

/**
 * Substitui TODOS os dados atuais pelos do backup, numa única transação:
 * se qualquer parte falhar, nada é alterado.
 * Tabelas que não existiam quando o backup foi feito ficam vazias.
 */
export async function importData(db: KemethDB, raw: unknown): Promise<void> {
  const b = validateBackup(raw, db);
  await db.transaction('rw', db.tables, async () => {
    for (const table of db.tables) {
      await table.clear();
      const rows = b.data[table.name];
      if (Array.isArray(rows) && rows.length) await table.bulkAdd(rows);
    }
    // backup anterior aos lotes de importação: reconhece as importações antigas
    if (!Array.isArray(b.data.imports)) await adoptLegacyImports(db.transactions, db.imports);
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
