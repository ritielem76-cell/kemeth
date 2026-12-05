import type { ISODate, Transaction, TxStatus, TxType } from '../db/types';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../db/types';
import { parseBRL } from './money';
import { norm } from './claude';

/**
 * Importar gastos de uma planilha que está numa conversa com o Claude.
 * O Kemeth não acessa conversas: a usuária copia um pedido, cola na conversa onde a
 * planilha está, e cola de volta a resposta. Tudo é lido aqui, no aparelho.
 */

export const IMPORT_PROMPT = `Pegue a planilha de gastos que está nesta conversa e reescreva TODAS as linhas neste formato, para eu importar no meu app. Não invente linhas nem valores; se uma informação não está na planilha, deixe o campo vazio. Se a planilha não tem o ano, pergunte antes qual é.

KEMETH-FINANCAS
data | descrição | valor | tipo | categoria | situação
AAAA-MM-DD | <descrição> | <valor, ex.: 45,90> | gasto ou entrada | <categoria> | pago ou a pagar
FIM

Categorias de gasto: ${EXPENSE_CATEGORIES.join(', ')}.
Categorias de entrada: ${INCOME_CATEGORIES.join(', ')}.
Use "Outros" quando nenhuma servir.`;

export interface ImportRow {
  key: number;
  line: string;
  date?: ISODate;
  description: string;
  amountCents?: number;
  type: TxType;
  category: string;
  status: TxStatus;
  /** Motivo para não importar, se houver. */
  problem?: string;
  /** Já existe um lançamento igual no Kemeth. */
  duplicate?: boolean;
  /** Anterior ao saldo inicial registrado: importar mudaria o "Disponível". */
  beforeStart?: boolean;
  include: boolean;
}

function parseDate(v: string): ISODate | undefined {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return valid(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) return valid(m[3].length === 2 ? 2000 + +m[3] : +m[3], +m[2], +m[1]);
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

/** Lê o bloco KEMETH-FINANCAS (ou, sem ele, linhas soltas no mesmo formato). */
export function parseImport(text: string): ImportRow[] {
  const all = text.split(/\r?\n/).map((l) => l.replace(/[*`]/g, '').trim());
  const start = all.findIndex((l) => /^kemeth[\s-]*finan[cç]as:?$/i.test(l));
  let lines = start >= 0 ? all.slice(start + 1) : all;
  const end = lines.findIndex((l) => /^fim\.?$/i.test(l));
  if (end >= 0) lines = lines.slice(0, end);

  const rows: ImportRow[] = [];
  for (const line of lines) {
    if (!line || /^[-|:\s]+$/.test(line)) continue; // vazias e separadores de tabela
    const table = /^\|.*\|$/.test(line); // tabela em markdown: | a | b |
    const cells = (table ? line.slice(1, -1) : line).split(/\s*[|;\t]\s*/).map((c) => c.trim());
    if (cells.length < 3) continue;
    if (/^data$/i.test(norm(cells[0])) || /descri/.test(norm(cells[1] ?? ''))) continue; // cabeçalho
    const [d, desc = '', val = '', tipo = '', cat = '', sit = ''] = cells;
    const tn = norm(tipo);
    const type: TxType = /entrada|receita|recebi|ganho|salario/.test(tn) ? 'income' : 'expense';
    const amountCents = parseBRL(val.replace(/^-|[()]/g, '')) ?? undefined;
    const date = parseDate(d);
    rows.push({
      key: rows.length,
      line,
      date,
      description: desc || (type === 'income' ? 'Entrada' : 'Gasto'),
      amountCents,
      type,
      category: pickCategory(cat, type),
      status: /pagar|previst|pendente|aberto|receber/.test(sit.toLowerCase()) && !/^pag[oa]$/.test(norm(sit)) ? 'planned' : 'done',
      problem: !date ? 'sem data válida' : !amountCents ? 'sem valor válido' : undefined,
      include: false,
    });
  }
  return rows;
}

/**
 * Marca duplicatas e lançamentos anteriores ao saldo inicial, e decide o que vem marcado.
 * Regra: só vem marcado o que é seguro importar; o resto aparece desmarcado, com o motivo.
 */
export function reviewImport(rows: ImportRow[], existing: Transaction[]): ImportRow[] {
  const sig = (t: { date?: string; amountCents?: number; type: TxType; description: string }) =>
    `${t.date}|${t.amountCents}|${t.type}|${norm(t.description)}`;
  const have = new Set(existing.map(sig));
  const starts = existing.filter((t) => t.category === 'Saldo inicial').map((t) => t.date).sort();
  const startDate = starts[0];
  return rows.map((r) => {
    const duplicate = !r.problem && have.has(sig(r));
    const beforeStart = !!startDate && !!r.date && r.date < startDate && r.status === 'done';
    return { ...r, duplicate, beforeStart, include: !r.problem && !duplicate && !beforeStart };
  });
}

/** Grava as linhas marcadas de uma vez. Devolve os ids, para "Desfazer". */
export async function applyImport(
  db: { transactions: { bulkAdd: (x: Transaction[], o: { allKeys: true }) => Promise<unknown> } },
  rows: ImportRow[],
): Promise<number[]> {
  const now = Date.now();
  const txs: Transaction[] = rows
    .filter((r) => r.include && !r.problem)
    .map((r) => ({ type: r.type, status: r.status, amountCents: r.amountCents!, date: r.date!, description: r.description, category: r.category, createdAt: now }));
  if (!txs.length) return [];
  return (await db.transactions.bulkAdd(txs, { allKeys: true })) as number[];
}
