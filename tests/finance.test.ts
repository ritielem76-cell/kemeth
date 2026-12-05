/**
 * Testes dos cálculos financeiros em situações variadas.
 * Rodam no fuso de Jaguarão (America/Sao_Paulo) — ver script "test" no package.json.
 */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { KemethDB } from '../src/db/db';
import type { Bill, Transaction } from '../src/db/types';
import { monthSummary, spendingByCategory, upcomingBills, nextMonthlyBill } from '../src/lib/finance';
import { parseBRL, formatBRL, centsToInput } from '../src/lib/money';
import { payBill, unpayBill } from '../src/lib/actions';

let seq = 0;
const tx = (p: Partial<Transaction>): Transaction => ({
  id: ++seq, type: 'expense', status: 'done', amountCents: 0, date: '2026-12-01',
  description: '', category: 'Outros', createdAt: 0, ...p,
});
const bill = (p: Partial<Bill>): Bill => ({
  id: ++seq, name: 'Conta', amountCents: 0, dueDate: '2026-12-10', category: 'Moradia',
  recurrence: 'none', createdAt: 0, ...p,
});
const brl = (c: number) => formatBRL(c).replace(/\s/g, ' ');

describe('fuso horário', () => {
  it('os testes rodam no horário de Brasília', () => {
    expect(new Date('2026-12-01T12:00:00Z').getTimezoneOffset()).toBe(180);
  });
});

describe('leitura de valores digitados', () => {
  const cases: [string, number | null][] = [
    ['150', 15000], ['150,5', 15050], ['150,50', 15050], ['0,01', 1], ['0,10', 10],
    ['1.000', 100000], ['1.000,00', 100000], ['1.234.567,89', 123456789],
    ['R$ 2.500,00', 250000], ['  89,90 ', 8990], ['89.90', 8990], ['12.5', 1250],
    ['0', null], ['0,00', null], ['-50', null], ['1,005', null], ['abc', null], ['', null], ['1,2,3', null],
  ];
  for (const [input, expected] of cases) {
    it(`"${input}" → ${expected}`, () => expect(parseBRL(input)).toBe(expected));
  }
  it('ida e volta sem perder centavos', () => {
    for (let c = 1; c < 100_000; c += 37) expect(parseBRL(centsToInput(c))).toBe(c);
  });
  it('formata negativos e grandes valores', () => {
    expect(brl(-12345)).toBe('-R$ 123,45');
    expect(brl(123456789)).toBe('R$ 1.234.567,89');
  });
});

describe('cenários do mês', () => {
  it('nada registrado: tudo zero', () => {
    expect(monthSummary([], [], '2026-12-15')).toEqual({
      receivedCents: 0, spentCents: 0, availableCents: 0, expectedIncomeCents: 0, toPayCents: 0, leftoverCents: 0,
    });
  });

  it('salário ainda não caiu: disponível baixo, sobra considera o previsto', () => {
    const s = monthSummary(
      [
        tx({ type: 'income', amountCents: 20000, date: '2026-12-01', category: 'Saldo inicial' }),
        tx({ type: 'income', status: 'planned', amountCents: 350000, date: '2026-12-05' }),
      ],
      [bill({ amountCents: 120000, dueDate: '2026-12-10' })],
      '2026-12-03',
    );
    expect(s.availableCents).toBe(20000);
    expect(s.expectedIncomeCents).toBe(350000);
    expect(s.toPayCents).toBe(120000);
    expect(s.leftoverCents).toBe(250000);
  });

  it('gastou mais do que tinha: saldo e sobra negativos, sem esconder', () => {
    const s = monthSummary(
      [tx({ type: 'income', amountCents: 100000 }), tx({ amountCents: 130000 })],
      [bill({ amountCents: 50000 })],
      '2026-12-15',
    );
    expect(s.availableCents).toBe(-30000);
    expect(s.leftoverCents).toBe(-80000);
  });

  it('conta atrasada de meses anteriores continua contando como a pagar', () => {
    const s = monthSummary([], [bill({ amountCents: 9990, dueDate: '2026-10-10' })], '2026-12-15');
    expect(s.toPayCents).toBe(9990);
  });

  it('conta do mês que vem não entra no mês atual', () => {
    const s = monthSummary([], [bill({ amountCents: 9990, dueDate: '2027-01-02' })], '2026-12-31');
    expect(s.toPayCents).toBe(0);
  });

  it('conta paga não conta duas vezes (vira gasto, sai do "a pagar")', () => {
    const b = bill({ amountCents: 80000, paidAt: '2026-12-05' });
    const s = monthSummary(
      [tx({ type: 'income', amountCents: 300000 }), tx({ amountCents: 80000, date: '2026-12-05', billId: b.id })],
      [b],
      '2026-12-15',
    );
    expect(s.spentCents).toBe(80000);
    expect(s.toPayCents).toBe(0);
    expect(s.leftoverCents).toBe(220000);
  });

  it('conta paga adiantada no mês anterior não aparece como pendente', () => {
    const s = monthSummary(
      [tx({ amountCents: 5000, date: '2026-11-28' })],
      [bill({ amountCents: 5000, dueDate: '2026-12-05', paidAt: '2026-11-28' })],
      '2026-12-01',
    );
    expect(s.toPayCents).toBe(0);
    expect(s.spentCents).toBe(0); // o gasto foi em novembro
    expect(s.availableCents).toBe(-5000);
  });

  it('histórico: conta de novembro paga em dezembro aparecia em aberto em 30/11', () => {
    const b = bill({ amountCents: 7000, dueDate: '2026-11-20', paidAt: '2026-12-02' });
    expect(monthSummary([], [b], '2026-11-30').toPayCents).toBe(7000);
    expect(monthSummary([], [b], '2026-12-15').toPayCents).toBe(0);
  });

  it('lançamento marcado como feito mas com data futura entra só como previsto', () => {
    const s = monthSummary([tx({ amountCents: 4000, date: '2026-12-20' })], [], '2026-12-10');
    expect(s.spentCents).toBe(0);
    expect(s.availableCents).toBe(0);
    expect(s.toPayCents).toBe(4000);
  });

  it('saldo acumula meses anteriores; "recebi/gastei" são só do mês', () => {
    const s = monthSummary(
      [
        tx({ type: 'income', amountCents: 300000, date: '2026-10-05' }),
        tx({ amountCents: 250000, date: '2026-10-20' }),
        tx({ type: 'income', amountCents: 300000, date: '2026-11-05' }),
        tx({ amountCents: 280000, date: '2026-11-20' }),
        tx({ type: 'income', amountCents: 300000, date: '2026-12-05' }),
      ],
      [],
      '2026-12-06',
    );
    expect(s.receivedCents).toBe(300000);
    expect(s.spentCents).toBe(0);
    expect(s.availableCents).toBe(370000);
  });

  it('virada de ano: dezembro não mistura com janeiro', () => {
    const txs = [tx({ amountCents: 1000, date: '2026-12-31' }), tx({ amountCents: 2000, date: '2027-01-01' })];
    expect(monthSummary(txs, [], '2026-12-31').spentCents).toBe(1000);
    expect(monthSummary(txs, [], '2027-01-01').spentCents).toBe(2000);
  });

  it('muitos valores pequenos somam exatamente (sem erro de arredondamento)', () => {
    const txs = Array.from({ length: 1000 }, () => tx({ amountCents: 10 })); // 1000 × R$ 0,10
    expect(monthSummary(txs, [], '2026-12-15').spentCents).toBe(10000);
  });
});

describe('contas próximas do vencimento', () => {
  const bills = [
    bill({ name: 'A', dueDate: '2026-12-22', amountCents: 1 }),
    bill({ name: 'B', dueDate: '2026-12-10', amountCents: 1 }),
    bill({ name: 'C', dueDate: '2026-12-15', amountCents: 2 }),
    bill({ name: 'D', dueDate: '2026-12-15', amountCents: 5 }),
    bill({ name: 'E', dueDate: '2026-12-16', paidAt: '2026-12-14', amountCents: 1 }),
  ];
  it('inclui atrasadas e vencendo hoje, exclui pagas e as além do limite', () => {
    expect(upcomingBills(bills, '2026-12-15', 7).map((b) => b.name)).toEqual(['B', 'D', 'C', 'A']);
    expect(upcomingBills(bills, '2026-12-15', 6).map((b) => b.name)).toEqual(['B', 'D', 'C']);
  });
});

describe('contas mensais', () => {
  it('vencimento no dia 31 não escorrega para 28', () => {
    let b = bill({ dueDate: '2027-01-31', recurrence: 'monthly', dueDay: 31 });
    const dates: string[] = [];
    for (let i = 0; i < 4; i++) {
      b = { ...b, ...nextMonthlyBill(b) };
      dates.push(b.dueDate);
    }
    expect(dates).toEqual(['2027-02-28', '2027-03-31', '2027-04-30', '2027-05-31']);
  });
  it('ano bissexto: 29 de fevereiro de 2028', () => {
    expect(nextMonthlyBill(bill({ dueDate: '2028-01-30', recurrence: 'monthly' })).dueDate).toBe('2028-02-29');
  });
  it('dezembro → janeiro do ano seguinte', () => {
    expect(nextMonthlyBill(bill({ dueDate: '2026-12-10', recurrence: 'monthly' })).dueDate).toBe('2027-01-10');
  });

  it('pagar com valor diferente registra o valor realmente pago', async () => {
    const db = new KemethDB('fin-' + Math.random());
    const id = (await db.bills.add({ ...bill({ amountCents: 15000, recurrence: 'monthly' }), id: undefined })) as number;
    await payBill(db, (await db.bills.get(id))!, '2026-12-10', 17250); // veio com juros
    const [t] = await db.transactions.toArray();
    expect(t.amountCents).toBe(17250);
    const next = (await db.bills.get((await db.bills.get(id))!.nextBillId!))!;
    expect(next.amountCents).toBe(15000); // o próximo mês mantém o valor previsto
  });

  it('desfazer não apaga a conta seguinte se ela já foi paga', async () => {
    const db = new KemethDB('fin-' + Math.random());
    const id = (await db.bills.add({ ...bill({ amountCents: 100, recurrence: 'monthly' }), id: undefined })) as number;
    await payBill(db, (await db.bills.get(id))!, '2026-12-10');
    const nextId = (await db.bills.get(id))!.nextBillId!;
    await payBill(db, (await db.bills.get(nextId))!, '2027-01-10');
    await unpayBill(db, (await db.bills.get(id))!);
    expect(await db.bills.get(nextId)).toBeDefined();
    expect(await db.transactions.count()).toBe(1); // só o pagamento de janeiro ficou
  });
});

describe('gastos acima do habitual', () => {
  const at = (category: string, cents: number, date: string) => tx({ category, amountCents: cents, date });
  it('limites: precisa passar de 30% E ter ao menos R$ 50 a mais', () => {
    const rows = spendingByCategory(
      [
        at('Exatos30', 10000, '2026-11-05'), at('Exatos30', 13000, '2026-12-05'), // +30% exato: não
        at('PoucoDinheiro', 1000, '2026-11-05'), at('PoucoDinheiro', 3000, '2026-12-05'), // +200% mas R$ 20: não
        at('Sim', 20000, '2026-11-05'), at('Sim', 27000, '2026-12-05'), // +35% e R$ 70: sim
        at('Novo', 50000, '2026-12-05'), // sem mês anterior: não compara
      ],
      '2026-12-20',
    );
    const flag = Object.fromEntries(rows.map((r) => [r.category, r.aboveUsual]));
    expect(flag).toEqual({ Exatos30: false, PoucoDinheiro: false, Sim: true, Novo: false });
  });
  it('ignora previstos e entradas', () => {
    const rows = spendingByCategory(
      [tx({ status: 'planned', amountCents: 999, category: 'X' }), tx({ type: 'income', amountCents: 999, category: 'Y' })],
      '2026-12-20',
    );
    expect(rows).toEqual([]);
  });
});

/* ---------------------------------------------------------------------------
 * Teste com cenários aleatórios: compara monthSummary com uma implementação de
 * referência escrita de outro jeito (laço simples, dia a dia), em 2.000 casos.
 * ------------------------------------------------------------------------- */
describe('2.000 cenários aleatórios contra implementação de referência', () => {
  // gerador pseudoaleatório com semente fixa: o teste é reprodutível
  let seed = 20261201;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
  const randDate = () => {
    const y = pick([2026, 2027]);
    const m = 1 + Math.floor(rnd() * 12);
    const d = 1 + Math.floor(rnd() * 28);
    return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  };

  function reference(txs: Transaction[], bills: Bill[], ref: string) {
    const ym = ref.slice(0, 7);
    let received = 0, spent = 0, available = 0, expected = 0, toPay = 0;
    const isStart = (t: Transaction) => t.type === 'income' && t.category === 'Saldo inicial';
    let anchor: Transaction | undefined;
    for (const t of txs) {
      if (!isStart(t) || t.status !== 'done' || t.date > ref) continue;
      const later = !anchor || t.date > anchor.date || (t.date === anchor.date && (t.createdAt > anchor.createdAt || (t.createdAt === anchor.createdAt && t.id! > anchor.id!)));
      if (later) anchor = t;
    }
    if (anchor) available = anchor.amountCents;
    for (const t of txs) {
      const sameMonth = t.date.slice(0, 7) === ym;
      const happened = t.status === 'done' && t.date <= ref;
      if (happened) {
        if (!isStart(t) && (!anchor || t.date >= anchor.date)) available += t.type === 'income' ? t.amountCents : -t.amountCents;
        if (sameMonth && t.type === 'income' && !isStart(t)) received += t.amountCents;
        if (sameMonth && t.type === 'expense') spent += t.amountCents;
      } else if (t.date.slice(0, 7) <= ym) {
        if (t.type === 'income') expected += t.amountCents;
        else toPay += t.amountCents;
      }
    }
    for (const b of bills) {
      const openAtRef = !b.paidAt || b.paidAt > ref;
      if (openAtRef && b.dueDate.slice(0, 7) <= ym) toPay += b.amountCents;
    }
    return { received, spent, available, expected, toPay, leftover: available + expected - toPay };
  }

  it('concordam em todos os casos, centavo por centavo', () => {
    for (let i = 0; i < 2000; i++) {
      const txs = Array.from({ length: Math.floor(rnd() * 25) }, () =>
        tx({
          type: pick(['income', 'expense'] as const),
          status: pick(['done', 'done', 'planned'] as const),
          amountCents: 1 + Math.floor(rnd() * 500000),
          date: randDate(),
          category: pick(['Outros', 'Outros', 'Outros', 'Saldo inicial']),
          createdAt: Math.floor(rnd() * 3),
        }),
      );
      const bills = Array.from({ length: Math.floor(rnd() * 10) }, () => {
        const dueDate = randDate();
        return bill({ amountCents: 1 + Math.floor(rnd() * 300000), dueDate, paidAt: rnd() < 0.4 ? randDate() : undefined });
      });
      const ref = randDate();
      const s = monthSummary(txs, bills, ref);
      const r = reference(txs, bills, ref);
      expect([s.receivedCents, s.spentCents, s.availableCents, s.expectedIncomeCents, s.toPayCents, s.leftoverCents], `caso ${i}`)
        .toEqual([r.received, r.spent, r.available, r.expected, r.toPay, r.leftover]);
    }
  });
});

describe('saldo de partida (Saldo inicial)', () => {
  const base = [
    tx({ type: 'expense', amountCents: 9999, date: '2026-11-20', description: 'antes do saldo' }),
    tx({ type: 'income', amountCents: 100000, date: '2026-12-01', category: 'Saldo inicial' }),
    tx({ type: 'expense', amountCents: 2000, date: '2026-12-01' }),
    tx({ type: 'income', amountCents: 5000, date: '2026-12-03' }),
    tx({ type: 'expense', amountCents: 700, date: '2026-12-10' }), // depois de hoje: não conta
    tx({ type: 'expense', status: 'planned', amountCents: 30000, date: '2026-12-15' }),
    tx({ type: 'income', status: 'planned', amountCents: 1000, date: '2026-12-20' }),
    tx({ type: 'expense', status: 'planned', amountCents: 50000, date: '2027-01-05' }), // outro mês
  ];
  it('disponível = saldo inicial + entradas pagas − gastos pagos, do dia do saldo até hoje', () => {
    const s = monthSummary(base, [], '2026-12-05');
    expect(s.availableCents).toBe(100000 - 2000 + 5000);
    expect(s.receivedCents).toBe(5000); // o saldo inicial não é "recebido no mês"
    expect(s.toPayCents).toBe(30000 + 700);
    expect(s.expectedIncomeCents).toBe(1000);
    expect(s.leftoverCents).toBe(103000 + 1000 - 30700);
  });
  it('saldo inicial repetido (importado duas vezes) não dobra o saldo', () => {
    const dup = [...base, tx({ type: 'income', amountCents: 100000, date: '2026-12-01', category: 'Saldo inicial', createdAt: 5 })];
    expect(monthSummary(dup, [], '2026-12-05').availableCents).toBe(103000);
  });
  it('um saldo inicial mais novo recomeça a conta a partir dele', () => {
    const novo = [...base, tx({ type: 'income', amountCents: 40000, date: '2026-12-04', category: 'Saldo inicial' })];
    expect(monthSummary(novo, [], '2026-12-05').availableCents).toBe(40000);
  });
});
