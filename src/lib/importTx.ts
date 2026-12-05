import type { ISODate, Transaction, TxStatus, TxType } from '../db/types';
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

export const IMPORT_PROMPT = `Pegue a planilha de gastos que está nesta conversa e reescreva TODAS as linhas neste formato, para eu importar no meu app. Não invente linhas nem valores; se uma informação não está na planilha, deixe o campo vazio. Se a planilha não tem o ano, pergunte antes qual é.

KEMETH-FINANCAS
data | descrição | valor | tipo | categoria | situação
AAAA-MM-DD | <descrição> | <valor com vírgula, ex.: 4023,00> | gasto ou entrada | <categoria> | pago ou a pagar
FIM

Categorias de gasto: ${EXPENSE_CATEGORIES.join(', ')}.
Categorias de entrada: ${INCOME_CATEGORIES.join(', ')}.
O dinheiro que eu tinha no começo entra como: entrada, categoria Saldo inicial, situação pago.
Use "Outros" quando nenhuma categoria servir.`;

export interface ImportRow {
  key: number;
  line: string;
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

/**
 * Lê SÓ o que está entre a linha "KEMETH-FINANCAS" e a linha "FIM".
 * Campos separados por "|"; a linha de cabeçalho é pulada.
 */
export function parseImport(text: string): ParsedImport {
  const all = text.split(/\r?\n/).map((l) => l.replace(/[*`]/g, '').trim());
  const start = all.findIndex((l) => /^kemeth[\s-]*finan[cç]as:?$/i.test(l));
  if (start < 0) return { found: false, rows: [] };
  const rest = all.slice(start + 1);
  const end = rest.findIndex((l) => /^fim\.?$/i.test(l));
  const lines = end >= 0 ? rest.slice(0, end) : rest;

  const rows: ImportRow[] = [];
  for (const line of lines) {
    if (!line || /^[-|:\s]+$/.test(line)) continue; // linhas vazias e separadores de tabela
    const body = /^\|.*\|$/.test(line) ? line.slice(1, -1) : line; // tabela em markdown: | a | b |
    const cells = body.split('|').map((c) => c.trim());
    if (cells.length < 3) continue;
    if (plain(cells[0]) === 'data' || plain(cells[1]).startsWith('descri')) continue; // cabeçalho
    const [d, desc = '', val = '', tipo = '', cat = '', sit = ''] = cells;
    const type: TxType = /entrada|receita|recebi|ganho/.test(plain(tipo)) ? 'income' : 'expense';
    const amountCents = parseBRL(val.replace(/^-/, '')) ?? undefined;
    const date = d ? parseDate(d) : undefined;
    const s = plain(sit);
    rows.push({
      key: rows.length,
      line,
      date,
      rawDate: d && !date ? d : undefined,
      wasUndated: !date || undefined,
      description: desc || (type === 'income' ? 'Entrada' : 'Gasto'),
      amountCents,
      type,
      category: pickCategory(cat, type),
      status: /^a (pagar|receber)|pendente|previst|em aberto/.test(s) ? 'planned' : 'done',
      problem: !amountCents ? `valor “${val || 'vazio'}” não é um número` : undefined,
    });
  }
  return { found: true, rows };
}

const sig = (t: { date?: string; amountCents?: number; description: string }) => `${t.date}|${t.amountCents}|${norm(t.description)}`;

/** Marca duplicadas: mesma data + descrição + valor de algo já registrado, ou de uma linha anterior desta colagem. */
export function markDuplicates(rows: ImportRow[], existing: Transaction[]): ImportRow[] {
  const seen = new Set(existing.map(sig));
  return rows.map((r) => {
    if (!r.date || r.problem) return { ...r, duplicate: false };
    const k = sig(r);
    const duplicate = seen.has(k);
    seen.add(k);
    return { ...r, duplicate };
  });
}

/** O que será gravado, dadas as escolhas da usuária. Linhas sem data ficam de fora até ganharem um dia. */
export function rowsToImport(rows: ImportRow[], skipDuplicates: boolean): ImportRow[] {
  return rows.filter((r) => !r.problem && !r.off && r.date && !(skipDuplicates && r.duplicate));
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

/** Grava as linhas como um lote novo, numa transação só. Devolve o id do lote. */
export async function applyImport(db: KemethDB, chosen: ImportRow[]): Promise<number | undefined> {
  if (!chosen.length) return undefined;
  return db.transaction('rw', db.transactions, db.imports, async () => {
    const now = Date.now();
    const importId = (await db.imports.add({ createdAt: now, count: chosen.length })) as number;
    await db.transactions.bulkAdd(
      chosen.map((r) => ({ type: r.type, status: r.status, amountCents: r.amountCents!, date: r.date!, description: r.description, category: r.category, importId, createdAt: now })),
    );
    return importId;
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
