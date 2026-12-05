import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { KemethDB } from '../src/db/db';
import { applyImport, deleteImports, markDuplicates, parseImport, previewImport, rowsToImport } from '../src/lib/importTx';
import { monthSummary } from '../src/lib/finance';
import type { Transaction } from '../src/db/types';

const reply = `Claro! Aqui está a planilha (este texto fora do bloco é ignorado | 10 | gasto).

KEMETH-FINANCAS
data | descrição | valor | tipo | categoria | situação
2026-12-01 | Saldo do banco | 1.234,56 | entrada | Saldo inicial | pago
2026-12-02 |   Mercado   | 45,90 | gasto | Alimentação | pago
2026-12-10 | Aluguel | 4023,00 | gasto | Moradia | a pagar
2026-12-20 | Freela | 300,00 | entrada | Trabalho extra | a pagar
 | Farmácia | 20,00 | gasto | Saúde | pago
31/11/2026 | Data que não existe | 10,00 | gasto | Outros | pago
2027-01-05 | Luz | 130,00 | gasto | Contas da casa | a pagar
2026-12-03 | Sem valor |  | gasto | Outros | pago
FIM

2026-12-04 | Depois do FIM | 99,00 | gasto | Outros | pago`;

describe('leitura do bloco KEMETH-FINANCAS', () => {
  const { found, rows } = parseImport(reply);

  it('lê só o que está entre KEMETH-FINANCAS e FIM, sem o cabeçalho', () => {
    expect(found).toBe(true);
    expect(rows).toHaveLength(8);
    expect(rows.some((r) => r.description.includes('Depois do FIM'))).toBe(false);
  });

  it('valores com vírgula decimal e com milhar; espaços sobrando removidos', () => {
    expect(rows[0]).toMatchObject({ date: '2026-12-01', description: 'Saldo do banco', amountCents: 123456, type: 'income', category: 'Saldo inicial', status: 'done' });
    expect(rows[1]).toMatchObject({ description: 'Mercado', amountCents: 4590 });
    expect(rows[2]).toMatchObject({ amountCents: 402300, status: 'planned', category: 'Moradia' });
    expect(rows[3]).toMatchObject({ type: 'income', status: 'planned' });
  });

  it('data vazia ou inexistente não descarta a linha: vai para "Sem data"', () => {
    expect(rows[4]).toMatchObject({ description: 'Farmácia', date: undefined, amountCents: 2000 });
    expect(rows[4].problem).toBeUndefined();
    expect(rows[5]).toMatchObject({ date: undefined, rawDate: '31/11/2026' });
  });

  it('sem valor não dá para importar, com o motivo', () => {
    expect(rows[7].problem).toMatch(/valor/);
  });

  it('sem o bloco, nada é lido', () => {
    expect(parseImport('2026-12-01 | Mercado | 10 | gasto | Outros | pago')).toEqual({ found: false, rows: [] });
  });

  it('prévia por mês, com totais; linhas sem data ficam de fora até ganharem um dia', () => {
    const chosen = rowsToImport(markDuplicates(rows, []), true);
    expect(previewImport(chosen)).toEqual({
      months: [{ month: '2026-12', count: 4 }, { month: '2027-01', count: 1 }],
      incomeCents: 123456 + 30000,
      expenseCents: 4590 + 402300 + 13000,
      count: 5,
    });
    const comDia = rows.map((r) => (r.key === 4 ? { ...r, date: '2026-12-05' } : r));
    expect(rowsToImport(comDia, true)).toHaveLength(6);
  });
});

describe('duplicadas', () => {
  const existing: Transaction[] = [
    { type: 'expense', status: 'done', amountCents: 4590, date: '2026-12-02', description: 'mercado', category: 'Alimentação', createdAt: 0 },
  ];
  it('mesma data + descrição + valor de algo que já existe, ou repetida na própria colagem', () => {
    const twice = reply.replace('FIM\n', '2026-12-10 | Aluguel | 4023,00 | gasto | Moradia | a pagar\nFIM\n');
    const rows = markDuplicates(parseImport(twice).rows, existing);
    expect(rows.filter((r) => r.duplicate).map((r) => r.description)).toEqual(['Mercado', 'Aluguel']);
    expect(rowsToImport(rows, true)).toHaveLength(4);
    expect(rowsToImport(rows, false)).toHaveLength(6);
  });
});

describe('lotes de importação', () => {
  it('apagar um lote remove só o que veio dele; o que foi registrado à mão fica', async () => {
    const db = new KemethDB('imp-' + Math.random());
    await db.transactions.add({ type: 'expense', status: 'done', amountCents: 100, date: '2026-12-02', description: 'à mão', category: 'Outros', createdAt: 1 });
    const rows = rowsToImport(markDuplicates(parseImport(reply).rows, []), true);
    const a = (await applyImport(db, rows))!;
    const b = (await applyImport(db, rows))!; // importou duas vezes
    expect(await db.transactions.count()).toBe(11);
    expect((await db.imports.get(a))!.count).toBe(5);

    expect(await deleteImports(db, [b])).toBe(5);
    expect(await db.transactions.count()).toBe(6);
    expect(await db.imports.count()).toBe(1);

    expect(await deleteImports(db, [a])).toBe(5);
    const left = await db.transactions.toArray();
    expect(left.map((t) => t.description)).toEqual(['à mão']);
  });

  it('depois de importar, dezembro mostra saldo, contas e sobra pelas regras', async () => {
    const db = new KemethDB('imp2-' + Math.random());
    await applyImport(db, rowsToImport(markDuplicates(parseImport(reply).rows, []), true));
    const s = monthSummary(await db.transactions.toArray(), [], '2026-12-05');
    expect(s.availableCents).toBe(123456 - 4590);
    expect(s.toPayCents).toBe(402300);
    expect(s.expectedIncomeCents).toBe(30000);
    expect(s.leftoverCents).toBe(123456 - 4590 + 30000 - 402300);
  });
});
