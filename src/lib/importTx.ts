import type { ImportBatch, ISODate, Transaction, TxStatus, TxType } from '../db/types';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../db/types';
import type { KemethDB } from '../db/db';
import { parseBRL } from './money';
import { norm } from './claude';

/**
 * Importar a planilha de gastos que está numa conversa com o Claude.
 * O Kemeth não acessa conversas: a usuária copia um pedido, cola na conversa onde a
 * planilha está e cola de volta a resposta. Tudo é lido aqui, no aparelho.
 * Cada importação vira um lote, que pode ser apagado inteiro depois.
 */

export const IMPORT_PROMPT = `Pegue a planilha de gastos que está nesta conversa e reescreva as linhas neste formato, para eu importar no meu app. Não invente linhas nem valores; se uma informação não está na planilha, deixe o campo vazio. Se a planilha não tem o ano, pergunte antes qual é.

KEMETH-FINANCAS
ação | data | descrição | valor | tipo | categoria | situação
novo | AAAA-MM-DD | <descrição> | <valor com vírgula, ex.: 4023,00> | gasto ou entrada | <categoria> | pago ou a pagar
FIM

Ações:
- novo: lançamento que ainda não está no app (na primeira importação, todas as linhas são "novo").
- pagar: marca como pago um lançamento que já está no app. Use a mesma data e a mesma descrição dele; o valor só se mudou.
- editar: muda um lançamento que já está no app. Mesma data e descrição; preencha só os campos que mudam.
- apagar: tira um lançamento do app. Mesma data e descrição; o resto pode ficar vazio.

Categorias de gasto: ${EXPENSE_CATEGORIES.join(', ')}.
Categorias de entrada: ${INCOME_CATEGORIES.join(', ')}.
O dinheiro que eu tinha no começo entra como: novo, entrada, categoria Saldo inicial, situação pago.
Use "Outros" quando nenhuma categoria servir.`;

export type ImportAction = 'novo' | 'pagar' | 'editar' | 'apagar';

/** Campos que vieram preenchidos numa linha de pagar/editar (o que vier vazio não muda). */
export interface ImportChange {
  amountCents?: number;
  type?: TxType;
  category?: string;
  status?: TxStatus;
}

export interface ImportRow {
  key: number;
  line: string;
  action: ImportAction;
  /** pagar/editar: o que muda no lançamento encontrado. */
  change?: ImportChange;
  /** pagar/editar/apagar: id do lançamento encontrado (mesma data + descrição). */
  target?: number;
  /** pagar/editar/apagar: quantos lançamentos iguais existem (só um é alterado). */
  matches?: number;
  /** pagar/editar sem lançamento encontrado: a usuária pode criar como novo. */
  createIfMissing?: boolean;
  /** Vazia (ou inválida): a linha vai para "Sem data", para a usuária escolher o dia. */
  date?: ISODate;
  /** Chegou sem data válida (continua na seção "Sem data" mesmo depois de ganhar um dia). */
  wasUndated?: boolean;
  /** Texto original da data, quando não deu para ler. */
  rawDate?: string;
  description: string;
  amountCents?: number;
  type: TxType;
  category: string;
  status: TxStatus;
  /** Motivo para não poder importar (ex.: sem valor). */
  problem?: string;
  /** Mesma data + descrição + valor de algo que já existe (ou de uma linha anterior desta colagem). */
  duplicate?: boolean;
  /** A usuária desmarcou esta linha. */
  off?: boolean;
}

export interface ParsedImport {
  found: boolean;
  rows: ImportRow[];
}

function parseDate(v: string): ISODate | undefined {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (m) return valid(+m[3], +m[2], +m[1]);
  return undefined;
}
function valid(y: number, mo: number, d: number): ISODate | undefined {
  const dt = new Date(y, mo - 1, d);
  if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return undefined;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function pickCategory(v: string, type: TxType): string {
  const list: readonly string[] = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const n = norm(v);
  if (!n) return 'Outros';
  return list.find((c) => norm(c) === n) ?? list.find((c) => norm(c).startsWith(n) || n.startsWith(norm(c))) ?? 'Outros';
}

const plain = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const ACTIONS: [RegExp, ImportAction][] = [
  [/^(novo|nova|criar|incluir|adicionar)$/, 'novo'],
  [/^(pagar|pago|paga|quitar|receber|recebido|recebi)$/, 'pagar'],
  [/^(editar|alterar|mudar|corrigir|atualizar)$/, 'editar'],
  [/^(apagar|excluir|remover|deletar)$/, 'apagar'],
];
const actionOf = (v: string): ImportAction | undefined => ACTIONS.find(([re]) => re.test(plain(v)))?.[1];

/**
 * Lê SÓ o que está entre a linha "KEMETH-FINANCAS" e a linha "FIM".
 * Campos separados por "|"; a linha de cabeçalho é pulada.
 * 7 colunas: ação | data | descrição | valor | tipo | categoria | situação.
 * 6 colunas (sem "ação", formato antigo): todas as linhas são "novo".
 */
export function parseImport(text: string): ParsedImport {
  const all = text.split(/\r?\n/).map((l) => l.replace(/[*`]/g, '').trim());
  const start = all.findIndex((l) => /^kemeth[\s-]*finan[cç]as:?$/i.test(l));
  if (start < 0) return { found: false, rows: [] };
  const rest = all.slice(start + 1);
  const end = rest.findIndex((l) => /^fim\.?$/i.test(l));
  const lines = end >= 0 ? rest.slice(0, end) : rest;

  const rows: ImportRow[] = [];
  let withAction: boolean | undefined; // decidido pelo cabeçalho, se houver
  for (const line of lines) {
    if (!line || /^[-|:\s]+$/.test(line)) continue; // linhas vazias e separadores de tabela
    const body = /^\|.*\|$/.test(line) ? line.slice(1, -1) : line; // tabela em markdown: | a | b |
    let cells = body.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    if (/^a[cç][aã]o$/.test(plain(cells[0]))) {
      withAction = true; // cabeçalho de 7 colunas
      continue;
    }
    if (plain(cells[0]) === 'data' || plain(cells[1]).startsWith('descri')) {
      withAction = false; // cabeçalho de 6 colunas
      continue;
    }
    const act = actionOf(cells[0]);
    // tem a coluna "ação"? pelo cabeçalho; sem cabeçalho, pela palavra ou por 7 colunas (que não comecem por data)
    const hasAction = !!act || (withAction ?? (cells.length >= 7 && !parseDate(cells[0])));
    if (hasAction && !act && cells[0]) {
      rows.push(broken(rows.length, line, cells[2] || cells[1] || cells[0], `ação “${cells[0]}” desconhecida`));
      continue;
    }
    const action: ImportAction = act ?? 'novo'; // ação vazia = novo
    if (hasAction) cells = cells.slice(1);
    rows.push(readRow(rows.length, line, action, cells));
  }
  return { found: true, rows };
}

function broken(key: number, line: string, description: string, problem: string): ImportRow {
  return { key, line, action: 'novo', description, type: 'expense', category: 'Outros', status: 'done', problem };
}

function readRow(key: number, line: string, action: ImportAction, cells: string[]): ImportRow {
  const [d, desc = '', val = '', tipo = '', cat = '', sit = ''] = cells;
  const t = plain(tipo);
  const givenType: TxType | undefined = /entrada|receita|recebi|ganho/.test(t) ? 'income' : /gasto|despesa|saida|paguei/.test(t) ? 'expense' : undefined;
  const type: TxType = givenType ?? 'expense';
  const amountCents = parseBRL(val.replace(/^-/, '')) ?? undefined;
  const date = d ? parseDate(d) : undefined;
  const s = plain(sit);
  const givenStatus: TxStatus | undefined = /^a (pagar|receber)|pendente|previst|em aberto/.test(s) ? 'planned' : /pago|paga|recebid|quitad|feito/.test(s) ? 'done' : undefined;
  const row: ImportRow = {
    key,
    line,
    action,
    date,
    rawDate: d && !date ? d : undefined,
    wasUndated: !date || undefined,
    description: desc || (type === 'income' ? 'Entrada' : 'Gasto'),
    amountCents,
    type,
    category: pickCategory(cat, type),
    status: givenStatus ?? 'done',
  };
  if (action === 'novo') {
    row.problem = !amountCents ? `valor “${val || 'vazio'}” não é um número` : undefined;
    return row;
  }
  // pagar / editar / apagar: acham o lançamento pela data + descrição
  row.wasUndated = undefined;
  if (!desc) row.problem = 'falta a descrição para achar o lançamento';
  else if (!date) row.problem = `falta a data${d ? ` (“${d}” não é uma data válida)` : ''} para achar o lançamento`;
  else if (val && !amountCents) row.problem = `valor “${val}” não é um número`;
  if (action === 'pagar') row.change = { status: 'done', amountCents };
  if (action === 'editar') {
    row.change = { amountCents, type: givenType, category: cat ? pickCategory(cat, type) : undefined, status: givenStatus };
    if (!row.problem && !Object.values(row.change).some((v) => v !== undefined)) row.problem = 'nenhum campo para mudar';
  }
  return row;
}

/** Descrição para achar um lançamento: sem diferença de maiúsculas, acentos e espaços sobrando. */
export const sameText = (a: string, b: string) => {
  const k = (s: string) => plain(s).replace(/\s+/g, ' ');
  return k(a) === k(b);
};

/**
 * Para cada linha pagar/editar/apagar, acha o lançamento com a mesma data (ou vencimento) e descrição.
 * Com vários iguais, escolhe um (para pagar, de preferência um "a pagar"); dois "apagar" iguais pegam dois diferentes.
 */
export function matchTargets(rows: ImportRow[], existing: Transaction[]): ImportRow[] {
  const taken = new Set<number>();
  return rows.map((r) => {
    if (r.action === 'novo' || r.problem || !r.date) return { ...r, target: undefined, matches: undefined };
    const all = existing.filter((t) => (t.date === r.date || t.dueDate === r.date) && sameText(t.description, r.description));
    const free = all.filter((t) => !taken.has(t.id!));
    const pick = (r.action === 'pagar' ? free.find((t) => t.status === 'planned') : undefined) ?? free[0];
    if (pick && r.action === 'apagar') taken.add(pick.id!);
    return { ...r, target: pick?.id, matches: all.length };
  });
}

/** Duplicadas + lançamentos encontrados: tudo o que a prévia precisa saber. */
export const prepareImport = (rows: ImportRow[], existing: Transaction[]) => matchTargets(markDuplicates(rows, existing), existing);

/** Linhas pagar/editar/apagar que não acharam o lançamento. */
export const notFound = (rows: ImportRow[]) => rows.filter((r) => r.action !== 'novo' && !r.problem && r.target == null);
/** Pode virar um lançamento novo quando não acha o original (precisa de valor). */
export const canCreate = (r: ImportRow) => r.action !== 'apagar' && !!r.amountCents;

const sig = (t: { date?: string; amountCents?: number; description: string }) => `${t.date}|${t.amountCents}|${norm(t.description)}`;

/** Marca duplicadas: mesma data + descrição + valor de algo já registrado, ou de uma linha anterior desta colagem. */
export function markDuplicates(rows: ImportRow[], existing: Transaction[]): ImportRow[] {
  const seen = new Set(existing.map(sig));
  return rows.map((r) => {
    if (r.action !== 'novo' || !r.date || r.problem) return { ...r, duplicate: false };
    const k = sig(r);
    const duplicate = seen.has(k);
    seen.add(k);
    return { ...r, duplicate };
  });
}

/**
 * Lançamentos novos que serão gravados, dadas as escolhas da usuária: linhas "novo" e as
 * pagar/editar não encontradas que ela mandou criar. Linhas sem data ficam de fora até ganharem um dia.
 */
export function rowsToImport(rows: ImportRow[], skipDuplicates: boolean): ImportRow[] {
  return rows.filter((r) => {
    if (r.problem || r.off || !r.date) return false;
    if (r.action === 'novo') return !(skipDuplicates && r.duplicate);
    return r.target == null && !!r.createIfMissing && canCreate(r);
  });
}

/** Linhas pagar/editar/apagar que vão mudar um lançamento existente. */
export const rowsToChange = (rows: ImportRow[]) => rows.filter((r) => r.action !== 'novo' && !r.problem && !r.off && r.target != null);

export interface ActionCounts {
  novo: number;
  pagar: number;
  editar: number;
  apagar: number;
  naoEncontrado: number;
}
export function countActions(rows: ImportRow[], skipDuplicates: boolean): ActionCounts {
  const changes = rowsToChange(rows);
  const by = (a: ImportAction) => changes.filter((r) => r.action === a).length;
  return { novo: rowsToImport(rows, skipDuplicates).length, pagar: by('pagar'), editar: by('editar'), apagar: by('apagar'), naoEncontrado: notFound(rows).length };
}

export interface ImportPreview {
  months: { month: string; count: number }[];
  incomeCents: number;
  expenseCents: number;
  count: number;
}
export function previewImport(chosen: ImportRow[]): ImportPreview {
  const byMonth = new Map<string, number>();
  for (const r of chosen) byMonth.set(r.date!.slice(0, 7), (byMonth.get(r.date!.slice(0, 7)) ?? 0) + 1);
  return {
    months: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, count]) => ({ month, count })),
    incomeCents: chosen.filter((r) => r.type === 'income').reduce((s, r) => s + r.amountCents!, 0),
    expenseCents: chosen.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amountCents!, 0),
    count: chosen.length,
  };
}

/** Status "pago" num lançamento com data futura: conta a partir de hoje e guarda o vencimento. */
function paidFields(t: Transaction, today: ISODate): Partial<Transaction> {
  if (t.status === 'done') return {};
  return t.date > today ? { status: 'done', date: today, dueDate: t.dueDate ?? t.date } : { status: 'done' };
}

export interface ApplyResult {
  importId?: number;
  /** Como estavam os lançamentos alterados ou apagados (para desfazer). */
  before: Transaction[];
  /** Lotes apagados por "substituir tudo" (para desfazer). */
  beforeImports?: ImportBatch[];
  counts: ActionCounts;
}

/**
 * Aplica tudo numa transação só: cria os novos como um lote e muda/apaga os encontrados.
 * Devolve o necessário para desfazer.
 */
export async function applyImport(db: KemethDB, rows: ImportRow[], skipDuplicates: boolean, today: ISODate, replaceAll = false): Promise<ApplyResult> {
  const create = rowsToImport(rows, skipDuplicates);
  const changes = replaceAll ? [] : rowsToChange(rows);
  const counts = countActions(rows, skipDuplicates);
  return db.transaction('rw', db.transactions, db.imports, async () => {
    const now = Date.now();
    const before = new Map<number, Transaction>();
    let beforeImports: ImportBatch[] | undefined;
    if (replaceAll) {
      // substituir tudo: apaga todos os lançamentos (importados e à mão) e os lotes; guarda para desfazer
      for (const t of await db.transactions.toArray()) before.set(t.id!, t);
      beforeImports = await db.imports.toArray();
      await db.transactions.clear();
      await db.imports.clear();
    }
    for (const r of changes) {
      const t = await db.transactions.get(r.target!);
      if (!t) continue;
      if (!before.has(t.id!)) before.set(t.id!, t);
      if (r.action === 'apagar') {
        await db.transactions.delete(t.id!);
        continue;
      }
      const c = r.change ?? {};
      let patch: Partial<Transaction> = {};
      if (c.amountCents && c.amountCents !== t.amountCents) patch.amountCents = c.amountCents;
      if (c.type && c.type !== t.type) {
        patch.type = c.type;
        if (!c.category) patch.category = pickCategory(t.category, c.type); // a categoria precisa existir no novo tipo
      }
      if (c.category) patch.category = c.category;
      if (c.status === 'done') patch = { ...patch, ...paidFields(t, today) };
      if (c.status === 'planned' && t.status === 'done') patch = { ...patch, status: 'planned', date: t.dueDate ?? t.date, dueDate: undefined };
      if (Object.keys(patch).length) await db.transactions.update(t.id!, patch);
    }
    let importId: number | undefined;
    if (create.length) {
      importId = (await db.imports.add({ createdAt: now, count: create.length })) as number;
      await db.transactions.bulkAdd(
        create.map((r) => {
          const status = r.action === 'pagar' ? 'done' : r.status;
          const t: Transaction = { type: r.type, status, amountCents: r.amountCents!, date: r.date!, description: r.description, category: r.category, importId, createdAt: now };
          return status === 'done' && r.date! > today && r.action === 'pagar' ? { ...t, date: today, dueDate: r.date } : t;
        }),
      );
    }
    return { importId, before: [...before.values()], beforeImports, counts };
  });
}

/** Desfaz uma importação: tira os novos e devolve os lançamentos alterados ou apagados como estavam. */
export async function undoImport(db: KemethDB, res: ApplyResult) {
  await db.transaction('rw', db.transactions, db.imports, async () => {
    if (res.importId != null) await deleteImports(db, [res.importId]);
    if (res.before.length) await db.transactions.bulkPut(res.before);
    if (res.beforeImports?.length) await db.imports.bulkPut(res.beforeImports);
  });
}

/** Apaga um lote (ou todos): só lançamentos que vieram de importação. O que foi registrado à mão fica. */
export async function deleteImports(db: KemethDB, ids: number[]): Promise<number> {
  return db.transaction('rw', db.transactions, db.imports, async () => {
    const n = await db.transactions.where('importId').anyOf(ids).delete();
    await db.imports.bulkDelete(ids);
    return n;
  });
}
