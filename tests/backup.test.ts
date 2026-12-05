import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { KemethDB } from '../src/db/db';
import { describeBackup, exportData, importData, validateBackup } from '../src/lib/backup';
import { payBill, moveOccurrence } from '../src/lib/actions';

/** Banco com pelo menos um registro em CADA tabela. */
async function populated() {
  const db = new KemethDB('bk-' + Math.random());
  await db.transactions.add({ type: 'income', status: 'done', amountCents: 150000, date: '2026-12-01', description: 'Saldo', category: 'Saldo inicial', createdAt: 1 });
  const importId = (await db.imports.add({ createdAt: 2, count: 1 })) as number;
  await db.transactions.add({ type: 'expense', status: 'planned', amountCents: 4590, date: '2026-12-20', description: 'Farmácia', category: 'Saúde', importId, createdAt: 2 });
  const billId = (await db.bills.add({ name: 'Aluguel', amountCents: 80000, dueDate: '2026-12-31', dueDay: 31, category: 'Moradia', recurrence: 'monthly', notes: 'pix', createdAt: 3 })) as number;
  await payBill(db, (await db.bills.get(billId))!, '2026-12-30');
  await db.tasks.add({ title: 'Relatório', steps: [{ id: 's1', text: 'Abrir', done: true }], important: true, urgent: false, focusDate: '2026-12-01', done: false, minutesStarted: 10, createdAt: 4 });
  const blockId = (await db.blocks.add({ title: 'Estudo', kind: 'study', start: '19:00', end: '20:00', flexible: true, weekdays: [2, 4], createdAt: 5 })) as number;
  await moveOccurrence(db, blockId, '2026-12-01', '2026-12-02', '18:00', '19:00');
  await db.settings.put({ id: 'main', theme: 'dark', wakeTime: '07:00', sleepTime: '23:30', lastBackupAt: 123, reducedMotion: true });
  const projectId = (await db.projects.add({ name: 'Casa', createdAt: 6 })) as number;
  const relatoId = (await db.relatos.add({ text: 'Os móveis estão nas caixas.', status: 'organized', reply: 'KEMETH\nFIM', organizedAt: 8, itemCount: 2, createdAt: 7, updatedAt: 8 })) as number;
  const montar = (await db.tasks.add({ title: 'Montar estante', steps: [], important: false, urgent: false, done: false, projectId, area: 'Sala', state: 'nc', minutes: 60, relatoId, createdAt: 9 })) as number;
  await db.tasks.update(montar, { dependsOn: [montar - 1] });
  await db.purchases.add({ name: 'Parafusos', projectId, forTaskIds: [montar], done: false, relatoId, createdAt: 10 });
  await db.facts.add({ key: 'state:montar estante', text: 'Montar estante: não começou.', source: 'confirmado por você', createdAt: 11 });
  return db;
}

async function snapshot(db: KemethDB) {
  const out: Record<string, unknown[]> = {};
  for (const t of db.tables) out[t.name] = await t.toArray();
  return out;
}

describe('backup', () => {
  it('inclui TODAS as tabelas do banco (protege tabelas futuras: dívidas, parcelas…)', async () => {
    const db = await populated();
    const file = await exportData(db);
    const names = db.tables.map((t) => t.name).sort();
    expect(Object.keys(file.data).sort()).toEqual(names);
    for (const n of names) expect(file.data[n].length, `tabela ${n} vazia no teste`).toBeGreaterThan(0);
  });

  it('restaura tudo idêntico, campo por campo, inclusive configurações e ids', async () => {
    const original = await populated();
    const before = await snapshot(original);
    const file = JSON.parse(JSON.stringify(await exportData(original))); // como se fosse lido do arquivo

    const other = new KemethDB('bk-dest-' + Math.random());
    await other.tasks.add({ title: 'dado antigo que deve sumir', steps: [], important: false, urgent: false, done: false, createdAt: 0 });
    await importData(other, file);
    expect(await snapshot(other)).toEqual(before);
  });

  it('depois de restaurar, novos registros continuam recebendo ids sem conflito', async () => {
    const db = new KemethDB('bk-' + Math.random());
    await importData(db, JSON.parse(JSON.stringify(await exportData(await populated()))));
    const id = await db.bills.add({ name: 'Nova', amountCents: 1, dueDate: '2027-01-01', category: 'Outros', recurrence: 'none', createdAt: 9 });
    expect(await db.bills.count()).toBe(3);
    expect(id).toBeGreaterThan(2);
  });

  it('se a restauração falhar no meio, os dados atuais ficam intactos', async () => {
    const db = await populated();
    const before = await snapshot(db);
    const file = JSON.parse(JSON.stringify(await exportData(db)));
    file.data.tasks = [{ title: 'x', id: 1 }, { title: 'duplicada', id: 1 }]; // id repetido → erro no meio
    await expect(importData(db, file)).rejects.toThrow();
    expect(await snapshot(db)).toEqual(before);
  });

  it('recusa arquivos que não são backup do Kemeth', async () => {
    const db = new KemethDB('bk-' + Math.random());
    for (const bad of [null, 42, 'texto', {}, { app: 'outro', version: 1, data: {} }, { app: 'kemeth', version: 1, data: {} }]) {
      expect(() => validateBackup(bad, db)).toThrow();
    }
    expect(() => validateBackup({ app: 'kemeth', version: 1, data: { tasks: [5] } }, db)).toThrow('danificado');
    expect(() => validateBackup({ app: 'kemeth', version: 2, data: { tasks: [] } }, db)).toThrow('mais nova');
    expect(() => validateBackup({ app: 'kemeth', version: 1, schema: 99, data: { tasks: [] } }, db)).toThrow('mais nova');
  });

  it('aceita backup antigo sem algumas tabelas (ficam vazias) e ignora tabelas desconhecidas', async () => {
    const db = await populated();
    await importData(db, { app: 'kemeth', version: 1, exportedAt: '', data: { tasks: [], futura: [{ a: 1 }] } });
    expect(await db.bills.count()).toBe(0);
  });

  it('descreve o conteúdo antes de restaurar', async () => {
    const file = await exportData(await populated());
    expect(describeBackup(file)).toMatch(/^3 lançamentos, 2 contas a pagar, 2 tarefas, 2 blocos de rotina, 1 configuração, 1 projeto, 1 compra, 1 relato, 1 fato confirmado, 1 importação de planilha \(feito em/);
  });
});
