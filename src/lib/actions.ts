import type { KemethDB } from '../db/db';
import type { Bill, HHMM, ISODate, Transaction } from '../db/types';
import { nextMonthlyBill } from './finance';
import { addDays } from './dates';

/**
 * Operações que gravam no banco e envolvem mais de uma tabela.
 * Cada uma roda numa transação: ou tudo é gravado, ou nada.
 */

/** Marca a conta como paga, registra a saída e, se for mensal, cria a do próximo mês. */
export async function payBill(db: KemethDB, bill: Bill, paidOn: ISODate, amountCents = bill.amountCents) {
  await db.transaction('rw', db.bills, db.transactions, async () => {
    await db.transactions.add({
      type: 'expense',
      status: 'done',
      amountCents,
      date: paidOn,
      description: bill.name,
      category: bill.category,
      billId: bill.id,
      createdAt: Date.now(),
    });
    let nextBillId: number | undefined;
    if (bill.recurrence === 'monthly') {
      nextBillId = (await db.bills.add(nextMonthlyBill(bill))) as number;
    }
    await db.bills.update(bill.id!, { paidAt: paidOn, nextBillId });
  });
}

/** Desfaz um pagamento: apaga a saída e a conta seguinte gerada (se ainda não foi paga). */
export async function unpayBill(db: KemethDB, bill: Bill) {
  await db.transaction('rw', db.bills, db.transactions, async () => {
    await db.transactions.where('billId').equals(bill.id!).delete();
    if (bill.nextBillId) {
      const next = await db.bills.get(bill.nextBillId);
      if (next && !next.paidAt) await db.bills.delete(next.id!);
    }
    await db.bills.update(bill.id!, { paidAt: undefined, nextBillId: undefined });
  });
}

/** Registra o status de uma ocorrência de bloco num dia (substitui o anterior). */
export async function setBlockStatus(
  db: KemethDB,
  blockId: number,
  date: ISODate,
  status: 'done' | 'skipped' | null,
) {
  await db.transaction('rw', db.logs, async () => {
    await db.logs.where('[blockId+date]').equals([blockId, date]).delete();
    if (status) await db.logs.add({ blockId, date, status });
  });
}

/**
 * Move uma ocorrência para outra data/horário. O bloco original continua
 * existindo nos outros dias; nesta data ele é substituído por um bloco avulso.
 */
export async function moveOccurrence(
  db: KemethDB,
  blockId: number,
  fromDate: ISODate,
  toDate: ISODate,
  start: HHMM,
  end: HHMM,
) {
  await db.transaction('rw', db.blocks, db.logs, async () => {
    const block = await db.blocks.get(blockId);
    if (!block) return;
    if (block.date) {
      // bloco avulso: basta alterar data e horário
      await db.blocks.update(blockId, { date: toDate, start, end });
      await db.logs.where('[blockId+date]').equals([blockId, fromDate]).delete();
      return;
    }
    await db.blocks.add({
      title: block.title,
      kind: block.kind,
      flexible: block.flexible,
      weekdays: [],
      date: toDate,
      start,
      end,
      movedFrom: blockId,
      createdAt: Date.now(),
    });
    await db.logs.where('[blockId+date]').equals([blockId, fromDate]).delete();
    await db.logs.add({ blockId, date: fromDate, status: 'moved' });
  });
}

export type ReorgChoice = 'keep' | 'tomorrow' | 'unscheduled';

/** Aplica as escolhas do "Reorganizar meu dia". Retorna quantos itens saíram de hoje. */
export async function applyReorganize(
  db: KemethDB,
  date: ISODate,
  blockChoices: { blockId: number; start: HHMM; end: HHMM; choice: ReorgChoice }[],
  taskChoices: { taskId: number; choice: ReorgChoice }[],
): Promise<number> {
  const tomorrow = addDays(date, 1);
  let moved = 0;
  for (const b of blockChoices) {
    if (b.choice === 'tomorrow') {
      await moveOccurrence(db, b.blockId, date, tomorrow, b.start, b.end);
      moved++;
    } else if (b.choice === 'unscheduled') {
      await setBlockStatus(db, b.blockId, date, 'skipped');
      moved++;
    }
  }
  for (const t of taskChoices) {
    if (t.choice === 'keep') {
      // traz para hoje as que ficaram de dias anteriores
      await db.tasks.update(t.taskId, { focusDate: date });
    } else if (t.choice === 'tomorrow') {
      await db.tasks.update(t.taskId, { focusDate: tomorrow });
      moved++;
    } else {
      await db.tasks.update(t.taskId, { focusDate: undefined });
      moved++;
    }
  }
  return moved;
}

/**
 * Confirma um lançamento "a pagar" (ou "a receber"): passa a contar no saldo a partir de hoje.
 * O vencimento original fica guardado em `dueDate`, para mostrar e para desfazer.
 */
export async function confirmPlanned(db: KemethDB, t: Transaction, today: ISODate) {
  await db.transactions.update(t.id!, { status: 'done', date: today, dueDate: t.dueDate ?? t.date });
}
export async function undoConfirmPlanned(db: KemethDB, t: Transaction) {
  await db.transactions.update(t.id!, { status: 'planned', date: t.dueDate ?? t.date, dueDate: undefined });
}
