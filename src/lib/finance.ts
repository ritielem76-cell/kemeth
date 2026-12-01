import type { Bill, ISODate, Transaction } from '../db/types';
import { addDays, monthBounds, addMonths, addMonthsOnDay } from './dates';

/**
 * Cálculos financeiros puros (sem acesso ao banco), para serem testáveis.
 * Nenhum valor é estimado ou inventado: tudo deriva do que a pessoa registrou.
 */

export interface MonthSummary {
  /** Entradas recebidas no mês. */
  receivedCents: number;
  /** Saídas pagas no mês (inclui contas pagas). */
  spentCents: number;
  /** Saldo acumulado até hoje: todas as entradas − todas as saídas já realizadas. */
  availableCents: number;
  /** Entradas previstas que ainda não chegaram neste mês. */
  expectedIncomeCents: number;
  /** Contas em aberto até o fim do mês (inclui atrasadas) + saídas previstas do mês. */
  toPayCents: number;
  /** Quanto sobra no fim do mês depois de pagar tudo que está registrado. */
  leftoverCents: number;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

export function monthSummary(txs: Transaction[], bills: Bill[], ref: ISODate): MonthSummary {
  const { start, end } = monthBounds(ref);
  const inMonth = (d: ISODate) => d >= start && d <= end;

  const done = txs.filter((t) => t.status === 'done' && t.date <= ref);
  const receivedCents = sum(done.filter((t) => t.type === 'income' && inMonth(t.date)).map((t) => t.amountCents));
  const spentCents = sum(done.filter((t) => t.type === 'expense' && inMonth(t.date)).map((t) => t.amountCents));
  const availableCents =
    sum(done.filter((t) => t.type === 'income').map((t) => t.amountCents)) -
    sum(done.filter((t) => t.type === 'expense').map((t) => t.amountCents));

  // Lançamentos "realizados" com data futura contam como previstos.
  const pending = txs.filter((t) => (t.status === 'planned' || t.date > ref) && t.date <= end);
  const expectedIncomeCents = sum(pending.filter((t) => t.type === 'income').map((t) => t.amountCents));
  const plannedExpenses = sum(pending.filter((t) => t.type === 'expense').map((t) => t.amountCents));

  // Uma conta conta como "em aberto" na data de referência se não estava paga até ela
  // (importa ao consultar meses passados: a conta paga depois ainda estava em aberto).
  const openBills = sum(
    bills.filter((b) => (!b.paidAt || b.paidAt > ref) && b.dueDate <= end).map((b) => b.amountCents),
  );
  const toPayCents = openBills + plannedExpenses;

  return {
    receivedCents,
    spentCents,
    availableCents,
    expectedIncomeCents,
    toPayCents,
    leftoverCents: availableCents + expectedIncomeCents - toPayCents,
  };
}

/** Contas em aberto que vencem em até `days` dias (ou já venceram), da mais urgente à menos. */
export function upcomingBills(bills: Bill[], ref: ISODate, days = 7): Bill[] {
  const limit = addDays(ref, days);
  return bills
    .filter((b) => !b.paidAt && b.dueDate <= limit)
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || b.amountCents - a.amountCents);
}

export interface CategoryRow {
  category: string;
  cents: number;
  previousCents: number;
  /** Gasto bem acima do mês anterior (+30% e ao menos R$ 50 a mais). */
  aboveUsual: boolean;
}

/** Gastos realizados por categoria no mês, comparados com o mês anterior. */
export function spendingByCategory(txs: Transaction[], ref: ISODate): CategoryRow[] {
  const cur = monthBounds(ref);
  const prev = monthBounds(addMonths(cur.start, -1));
  const totals = new Map<string, { cents: number; previousCents: number }>();
  for (const t of txs) {
    if (t.type !== 'expense' || t.status !== 'done') continue;
    const row = totals.get(t.category) ?? { cents: 0, previousCents: 0 };
    if (t.date >= cur.start && t.date <= cur.end) row.cents += t.amountCents;
    else if (t.date >= prev.start && t.date <= prev.end) row.previousCents += t.amountCents;
    else continue;
    totals.set(t.category, row);
  }
  return [...totals.entries()]
    .map(([category, r]) => ({
      category,
      ...r,
      aboveUsual: r.previousCents > 0 && r.cents > r.previousCents * 1.3 && r.cents - r.previousCents >= 5000,
    }))
    .filter((r) => r.cents > 0)
    .sort((a, b) => b.cents - a.cents);
}

/** Próxima ocorrência de uma conta mensal, mantendo o dia de vencimento original. */
export function nextMonthlyBill(bill: Bill): Omit<Bill, 'id'> {
  const dueDay = bill.dueDay ?? Number(bill.dueDate.slice(8, 10));
  return {
    name: bill.name,
    amountCents: bill.amountCents,
    category: bill.category,
    recurrence: 'monthly',
    dueDay,
    notes: bill.notes,
    dueDate: addMonthsOnDay(bill.dueDate, 1, dueDay),
    createdAt: Date.now(),
  };
}
