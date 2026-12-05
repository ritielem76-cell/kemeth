import 'fake-indexeddb/auto';
import { describe, expect, it, beforeEach } from 'vitest';
import { KemethDB } from '../src/db/db';
import type { Bill, RoutineBlock, Task, Transaction } from '../src/db/types';
import { addMonths, relativeDue, durationMinutes } from '../src/lib/dates';
import { parseBRL, formatBRL } from '../src/lib/money';
import { monthSummary, upcomingBills, spendingByCategory } from '../src/lib/finance';
import { occurrencesOn, nextOccurrence, dayLoad, reorganizeCandidates } from '../src/lib/routine';
import { payBill, unpayBill, moveOccurrence, applyReorganize } from '../src/lib/actions';
import { exportData, importData } from '../src/lib/backup';
import { canAddFocus, sortTasks } from '../src/lib/tasks';

const tx = (p: Partial<Transaction>): Transaction => ({
  type: 'expense', status: 'done', amountCents: 0, date: '2026-12-01',
  description: '', category: 'Outros', createdAt: 0, ...p,
});
const bill = (p: Partial<Bill>): Bill => ({
  name: 'Conta', amountCents: 0, dueDate: '2026-12-10', category: 'Moradia',
  recurrence: 'none', createdAt: 0, ...p,
});
const block = (p: Partial<RoutineBlock>): RoutineBlock => ({
  title: 'B', kind: 'work', start: '09:00', end: '10:00', flexible: false,
  weekdays: [], createdAt: 0, ...p,
});
const task = (p: Partial<Task>): Task => ({
  title: 'T', steps: [], important: false, urgent: false, done: false, createdAt: 0, ...p,
});

describe('datas', () => {
  it('soma meses respeitando o fim do mês', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
  });
  it('descreve prazos de forma neutra', () => {
    expect(relativeDue('2026-12-01', '2026-12-01')).toBe('hoje');
    expect(relativeDue('2026-12-04', '2026-12-01')).toBe('em 3 dias');
    expect(relativeDue('2026-11-29', '2026-12-01')).toBe('venceu há 2 dias');
  });
  it('duração atravessando a meia-noite', () => {
    expect(durationMinutes('23:00', '01:00')).toBe(120);
  });
});

describe('dinheiro', () => {
  it('entende formatos brasileiros', () => {
    expect(parseBRL('1.234,56')).toBe(123456);
    expect(parseBRL('R$ 50')).toBe(5000);
    expect(parseBRL('12.5')).toBe(1250);
    expect(parseBRL('1.234')).toBe(123400);
    expect(parseBRL('abc')).toBeNull();
    expect(parseBRL('0')).toBeNull();
  });
  it('formata em reais', () => {
    expect(formatBRL(123456).replace(/\s/g, ' ')).toBe('R$ 1.234,56');
  });
});

describe('resumo financeiro', () => {
  const ref = '2026-12-15';
  const txs = [
    tx({ type: 'income', amountCents: 300000, date: '2026-12-05' }),        // salário recebido
    tx({ type: 'income', amountCents: 50000, date: '2026-11-20' }),         // mês passado (só no saldo)
    tx({ type: 'expense', amountCents: 80000, date: '2026-12-06' }),
    tx({ type: 'income', status: 'planned', amountCents: 20000, date: '2026-12-20' }),
    tx({ type: 'expense', status: 'planned', amountCents: 10000, date: '2026-12-22' }),
    tx({ type: 'expense', status: 'planned', amountCents: 99900, date: '2027-01-05' }), // fora do mês
  ];
  const bills = [
    bill({ amountCents: 100000, dueDate: '2026-12-10' }),                  // atrasada
    bill({ amountCents: 30000, dueDate: '2026-12-28' }),
    bill({ amountCents: 70000, dueDate: '2026-12-01', paidAt: '2026-12-01' }), // paga
    bill({ amountCents: 55500, dueDate: '2027-01-10' }),                   // mês que vem
  ];
  const s = monthSummary(txs, bills, ref);
  it('separa recebido, gasto e disponível', () => {
    expect(s.receivedCents).toBe(300000);
    expect(s.spentCents).toBe(80000);
    expect(s.availableCents).toBe(270000);
  });
  it('calcula o que falta pagar e o que sobra', () => {
    expect(s.expectedIncomeCents).toBe(20000);
    expect(s.toPayCents).toBe(100000 + 30000 + 10000);
    expect(s.leftoverCents).toBe(270000 + 20000 - 140000);
  });
  it('lista contas próximas, atrasadas primeiro', () => {
    const up = upcomingBills(bills, ref, 7);
    expect(up.map((b) => b.dueDate)).toEqual(['2026-12-10']);
    expect(upcomingBills(bills, ref, 14).length).toBe(2);
  });
  it('sinaliza categoria acima do habitual', () => {
    const rows = spendingByCategory([
      tx({ category: 'Lazer', amountCents: 10000, date: '2026-11-10' }),
      tx({ category: 'Lazer', amountCents: 30000, date: '2026-12-10' }),
      tx({ category: 'Saúde', amountCents: 10000, date: '2026-12-10' }),
    ], ref);
    expect(rows.find((r) => r.category === 'Lazer')?.aboveUsual).toBe(true);
    expect(rows.find((r) => r.category === 'Saúde')?.aboveUsual).toBe(false);
  });
});

describe('rotina', () => {
  // 2026-12-01 é uma terça-feira (2)
  const blocks = [
    block({ id: 1, title: 'Trabalho', weekdays: [1, 2, 3, 4, 5], start: '09:00', end: '17:00' }),
    block({ id: 2, title: 'Estudo', kind: 'study', flexible: true, weekdays: [2], start: '19:00', end: '20:00' }),
    block({ id: 3, title: 'Consulta', kind: 'appointment', date: '2026-12-01', start: '08:00', end: '08:30' }),
    block({ id: 4, title: 'Sábado', weekdays: [6] }),
  ];
  it('monta o dia em ordem', () => {
    const occ = occurrencesOn(blocks, [], '2026-12-01');
    expect(occ.map((o) => o.block.title)).toEqual(['Consulta', 'Trabalho', 'Estudo']);
  });
  it('esconde ocorrências reagendadas', () => {
    const occ = occurrencesOn(blocks, [{ blockId: 2, date: '2026-12-01', status: 'moved' }], '2026-12-01');
    expect(occ.map((o) => o.block.title)).toEqual(['Consulta', 'Trabalho']);
  });
  it('encontra o próximo compromisso', () => {
    const occ = occurrencesOn(blocks, [], '2026-12-01');
    expect(nextOccurrence(occ, '10:00')).toMatchObject({ inProgress: true, occ: { block: { title: 'Trabalho' } } });
    expect(nextOccurrence(occ, '17:30')?.occ.block.title).toBe('Estudo');
    expect(nextOccurrence(occ, '21:00')).toBeNull();
  });
  it('calcula a carga do dia', () => {
    const occ = occurrencesOn(blocks, [], '2026-12-01');
    expect(dayLoad(occ, 0).minutes).toBe(30 + 480 + 60);
    expect(dayLoad(occ, 0).load).toBe('cheio'); // 9h30 > 9h
    expect(dayLoad(occ.slice(0, 2), 0).load).toBe('moderado'); // 8h30
  });
  it('só oferece para reorganizar o que é flexível e pendente', () => {
    const occ = occurrencesOn(blocks, [], '2026-12-01');
    const c = reorganizeCandidates(occ, [
      task({ id: 1, focusDate: '2026-12-01' }),
      task({ id: 2, focusDate: '2026-11-28' }),
      task({ id: 3, focusDate: '2026-12-02' }),
      task({ id: 4, focusDate: '2026-12-01', done: true }),
    ], '2026-12-01', '18:00');
    expect(c.blocks.map((o) => o.block.id)).toEqual([2]);
    expect(c.tasks.map((t) => t.id)).toEqual([1, 2]);
  });
});

describe('tarefas', () => {
  it('limita a 3 prioridades por dia', () => {
    const ts = [1, 2, 3].map((i) => task({ id: i, focusDate: '2026-12-01' }));
    expect(canAddFocus(ts, '2026-12-01')).toBe(false);
    expect(canAddFocus(ts.slice(0, 2), '2026-12-01')).toBe(true);
  });
  it('ordena por importância e urgência', () => {
    const s = sortTasks([
      task({ id: 1 }), task({ id: 2, important: true }), task({ id: 3, important: true, urgent: true }),
    ]);
    expect(s.map((t) => t.id)).toEqual([3, 2, 1]);
  });
});

describe('banco de dados', () => {
  let db: KemethDB;
  beforeEach(async () => {
    db = new KemethDB('test-' + Math.random());
    await db.open();
  });

  it('pagar conta mensal registra a saída e cria a próxima; desfazer reverte tudo', async () => {
    const id = (await db.bills.add(bill({ name: 'Aluguel', amountCents: 120000, dueDate: '2026-12-05', recurrence: 'monthly' }))) as number;
    await payBill(db, (await db.bills.get(id))!, '2026-12-04');
    const paid = (await db.bills.get(id))!;
    expect(paid.paidAt).toBe('2026-12-04');
    expect(await db.transactions.count()).toBe(1);
    const next = await db.bills.get(paid.nextBillId!);
    expect(next?.dueDate).toBe('2027-01-05');

    await unpayBill(db, paid);
    expect((await db.bills.get(id))!.paidAt).toBeUndefined();
    expect(await db.transactions.count()).toBe(0);
    expect(await db.bills.count()).toBe(1);
  });

  it('reagendar cria um bloco avulso e esconde o original só naquele dia', async () => {
    const id = (await db.blocks.add(block({ title: 'Estudo', weekdays: [2], flexible: true }))) as number;
    await moveOccurrence(db, id, '2026-12-01', '2026-12-02', '15:00', '16:00');
    const blocks = await db.blocks.toArray();
    const logs = await db.logs.toArray();
    expect(occurrencesOn(blocks, logs, '2026-12-01')).toHaveLength(0);
    expect(occurrencesOn(blocks, logs, '2026-12-02').map((o) => o.block.start)).toEqual(['15:00']);
    expect(occurrencesOn(blocks, logs, '2026-12-08')).toHaveLength(1); // próxima terça segue normal
  });

  it('reorganizar o dia move tarefas e blocos', async () => {
    const t1 = (await db.tasks.add(task({ focusDate: '2026-12-01' }))) as number;
    const t2 = (await db.tasks.add(task({ focusDate: '2026-11-30' }))) as number;
    const b = (await db.blocks.add(block({ weekdays: [2], flexible: true }))) as number;
    const moved = await applyReorganize(db, '2026-12-01',
      [{ blockId: b, start: '09:00', end: '10:00', choice: 'tomorrow' }],
      [{ taskId: t1, choice: 'unscheduled' }, { taskId: t2, choice: 'keep' }]);
    expect(moved).toBe(2);
    expect((await db.tasks.get(t1))!.focusDate).toBeUndefined();
    expect((await db.tasks.get(t2))!.focusDate).toBe('2026-12-01');
  });

  it('backup exporta e restaura tudo', async () => {
    await db.tasks.add(task({ title: 'Ler capítulo' }));
    await db.transactions.add(tx({ amountCents: 999 }));
    const file = JSON.parse(JSON.stringify(await exportData(db)));
    await db.tasks.clear();
    await db.transactions.clear();
    await importData(db, file);
    expect((await db.tasks.toArray())[0].title).toBe('Ler capítulo');
    expect(await db.transactions.count()).toBe(1);
    await expect(importData(db, { app: 'outro' })).rejects.toThrow('não é um backup');
  });
});

import { nextFocusTask } from '../src/lib/focus';

describe('modo de foco: próxima tarefa possível', () => {
  const t = (id: number, p: Partial<import('../src/db/types').Task> = {}) => ({ id, title: 'T' + id, steps: [], important: false, urgent: false, done: false, createdAt: id, ...p });
  const cur = t(1, { projectId: 9, area: 'Cozinha' });
  it('prefere o mesmo projeto e ambiente, depois o mesmo projeto, depois as prioridades de hoje', () => {
    const tasks = [cur, t(2, { focusDate: '2026-12-05' }), t(3, { projectId: 9, area: 'Sala' }), t(4, { projectId: 9, area: 'Cozinha' })];
    expect(nextFocusTask(tasks, [], cur, '2026-12-05')?.id).toBe(4);
    expect(nextFocusTask(tasks.filter((x) => x.id !== 4), [], cur, '2026-12-05')?.id).toBe(3);
    expect(nextFocusTask([cur, t(5), t(2, { focusDate: '2026-12-05' })], [], cur, '2026-12-05')?.id).toBe(2);
  });
  it('pula tarefas com dependência ou compra pendente, a confirmar ou concluídas', () => {
    const tasks = [cur, t(2, { projectId: 9, dependsOn: [6] }), t(6), t(3, { projectId: 9, state: 'conf' }), t(4, { projectId: 9, done: true }), t(7, { projectId: 9 })];
    const buys = [{ name: 'x', done: false, forTaskIds: [7], createdAt: 0 }];
    expect(nextFocusTask(tasks, buys, cur, '2026-12-05')?.id).toBe(6);
    expect(nextFocusTask([cur], [], cur, '2026-12-05')).toBeUndefined();
  });
});

import { alarmSamples } from '../src/lib/focus';

describe('alarme do foco', () => {
  it('um ciclo tem 4 bipes e silêncio entre eles, sem passar do volume máximo', () => {
    const x = alarmSamples();
    expect(x.length).toBe(Math.round(1.4 * 22050));
    let beeps = 0, on = false;
    for (let i = 0; i + 220 <= x.length; i += 220) {
      let e = 0;
      for (let j = i; j < i + 220; j++) e += x[j] * x[j];
      const loud = Math.sqrt(e / 220) > 0.1; // energia em janelas de 10 ms
      if (loud && !on) beeps++;
      on = loud;
    }
    expect(beeps).toBe(4);
    expect(Math.max(...x.map(Math.abs))).toBeLessThanOrEqual(1);
  });
});
