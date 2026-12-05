import { describe, expect, it } from 'vitest';
import { parseImport, reviewImport } from '../src/lib/importTx';
import type { Transaction } from '../src/db/types';

const reply = `Claro! Aqui está:

**KEMETH-FINANCAS**
data | descrição | valor | tipo | categoria | situação
2026-11-03 | Mercado | 45,90 | gasto | Alimentação | pago
05/11/2026 | Uber | R$ 18,50 | gasto | transporte | pago
2026-11-05 | Salário | 2.300,00 | entrada | Salário | pago
2026-12-10 | Luz | 130 | gasto | Contas da casa | a pagar
| Farmácia | 20,00 | gasto | Saúde | pago
2026-11-31 | Erro | 10 | gasto | Outros | pago
FIM`;

describe('importar planilha', () => {
  it('lê o bloco, datas em dois formatos, valores, tipos, categorias e situação', () => {
    const r = parseImport(reply);
    expect(r).toHaveLength(6);
    expect(r[0]).toMatchObject({ date: '2026-11-03', description: 'Mercado', amountCents: 4590, type: 'expense', category: 'Alimentação', status: 'done' });
    expect(r[1]).toMatchObject({ date: '2026-11-05', amountCents: 1850, category: 'Transporte' });
    expect(r[2]).toMatchObject({ type: 'income', amountCents: 230000, category: 'Salário' });
    expect(r[3]).toMatchObject({ status: 'planned', category: 'Contas da casa', amountCents: 13000 });
    expect(r[4].problem).toBe('sem data válida');
    expect(r[5].problem).toBe('sem data válida'); // 31 de novembro não existe
  });

  it('nada inventado: categoria desconhecida vira Outros', () => {
    const [x] = parseImport('KEMETH-FINANCAS\n2026-11-03 | Presente | 50 | gasto | Presentes | pago\nFIM');
    expect(x.category).toBe('Outros');
  });

  it('desmarca duplicatas e lançamentos anteriores ao saldo inicial', () => {
    const existing: Transaction[] = [
      { type: 'income', status: 'done', amountCents: 150000, date: '2026-11-04', description: 'Saldo', category: 'Saldo inicial', createdAt: 0 },
      { type: 'income', status: 'done', amountCents: 230000, date: '2026-11-05', description: 'salário', category: 'Salário', createdAt: 0 },
    ];
    const r = reviewImport(parseImport(reply), existing);
    expect(r[0]).toMatchObject({ beforeStart: true, include: false }); // 03/11, antes do saldo de 04/11
    expect(r[1].include).toBe(true);
    expect(r[2]).toMatchObject({ duplicate: true, include: false });
    expect(r[3].include).toBe(true); // a pagar, depois do saldo
    expect(r[4].include).toBe(false);
  });

  it('sem saldo inicial, tudo o que é válido vem marcado', () => {
    const r = reviewImport(parseImport(reply), []);
    expect(r.filter((x) => x.include)).toHaveLength(4);
  });
});

describe('formatos de tabela', () => {
  it('aceita tabela em markdown e linha com data vazia sem deslocar colunas', () => {
    const r = parseImport('| data | descrição | valor |\n|---|---|---|\n| 2026-11-03 | Mercado | 45,90 |\n\n | Pão | 8 | gasto');
    expect(r[0]).toMatchObject({ date: '2026-11-03', description: 'Mercado', amountCents: 4590 });
    expect(r[1]).toMatchObject({ description: 'Pão', amountCents: 800, problem: 'sem data válida' });
  });
});
