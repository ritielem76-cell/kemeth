import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { KemethDB } from '../src/db/db';
import {
  applyDraft,
  buildCapturePrompt,
  draftReady,
  makeDraft,
  norm,
  parseKemeth,
  parseOffline,
  readyTasks,
  soundsOverloaded,
  type KnownItems,
} from '../src/lib/claude';
import { suggestNow } from '../src/lib/now';
import type { Task } from '../src/db/types';

const REPLY = `Entendi. Nada está em andamento ainda.

**KEMETH**
PROJETO: Casa
TAREFA: Liberar o chão do quarto | projeto: Casa | ambiente: Quarto | estado: não começou | minutos: 20
TAREFA: Abrir a caixa do guarda-roupa e conferir as peças | projeto: Casa | ambiente: Quarto | estado: não começou | minutos: 15
TAREFA: Montar o guarda-roupa | projeto: Casa | ambiente: Quarto | estado: em andamento | minutos: 60 | depende de: Liberar o chão do quarto; Abrir a caixa do guarda-roupa e conferir as peças
COMPRA: Chave Allen | projeto: Casa | antes de: Montar o guarda-roupa
COMPROMISSO: Entrega do colchão | data: 2026-12-10 | início: 14h00 | fim: 16:00
PERGUNTA: Quais móveis estão nas caixas?
PRIMEIRO PASSO: Liberar o chão do quarto
SOBRECARGA: sim
FIM`;

const empty: KnownItems = { projects: [], tasks: [], purchases: [] };

describe('leitura da resposta do Claude', () => {
  it('lê projetos, tarefas, dependências, compras, compromissos e perguntas', () => {
    const p = parseKemeth(REPLY);
    expect(p.found).toBe(true);
    expect(p.projects).toEqual(['Casa']);
    expect(p.tasks).toHaveLength(3);
    expect(p.tasks[2].deps).toEqual(['Liberar o chão do quarto', 'Abrir a caixa do guarda-roupa e conferir as peças']);
    expect(p.tasks[0].area).toBe('Quarto');
    expect(p.tasks[0].minutes).toBe(20);
    expect(p.purchases[0]).toMatchObject({ name: 'Chave Allen', before: ['Montar o guarda-roupa'] });
    expect(p.events[0]).toMatchObject({ title: 'Entrega do colchão', date: '2026-12-10', start: '14:00', end: '16:00' });
    expect(p.questions).toEqual(['Quais móveis estão nas caixas?']);
    expect(p.firstStep).toBe('Liberar o chão do quarto');
    expect(p.overload).toBe(true);
  });

  it('não presume que algo começou: "em andamento" ou "feito" vira "a confirmar"', () => {
    const p = parseKemeth(REPLY);
    expect(p.tasks[2].state).toBe('conf');
    expect(p.tasks[2].claimed).toBe('and');
    const q = parseKemeth('KEMETH\nTAREFA: Lavar a louça | estado: feito\nTAREFA: Varrer | estado: não começou\nTAREFA: Pintar | estado: não iniciado\nFIM');
    expect(q.tasks.map((t) => t.state)).toEqual(['conf', 'nc', 'nc']);
    expect(q.tasks[0].claimed).toBe('feito');
  });

  it('sem bloco KEMETH, avisa em vez de inventar', () => {
    expect(parseKemeth('Aqui vai uma lista: 1. arrumar a casa').found).toBe(false);
  });

  it('leitura sem internet encontra compras e tarefas simples', () => {
    const p = parseOffline('Preciso montar a estante. Tenho que comprar parafusos e uma furadeira. Hoje choveu.');
    expect(p.tasks.map((t) => t.title)).toEqual(['Montar a estante']);
    expect(p.purchases.map((b) => b.name)).toEqual(['parafusos', 'uma furadeira']);
  });

  it('percebe sinais de sobrecarga', () => {
    expect(soundsOverloaded('estou exausta e não dou conta')).toBe(true);
    expect(soundsOverloaded('dia tranquilo')).toBe(false);
  });
});

describe('resumo para o Claude', () => {
  it('inclui só o que foi autorizado, e o relato inteiro', () => {
    const facts = [{ text: 'Nada está em andamento.' }];
    const known: KnownItems = { projects: [{ id: 1, name: 'Casa' }], tasks: [{ id: 1, title: 'Montar estante', projectId: 1, done: false, state: 'nc' }], purchases: [] };
    const all = buildCapturePrompt({ relato: 'Os móveis estão nas caixas.', facts, known, includeFacts: true, includeKnown: true });
    expect(all).toContain('Nada está em andamento.');
    expect(all).toContain('Montar estante: não começou');
    expect(all).toContain('Os móveis estão nas caixas.');
    expect(all).toContain('KEMETH');
    const none = buildCapturePrompt({ relato: 'X', facts, known, includeFacts: false, includeKnown: false });
    expect(none).not.toContain('Nada está em andamento');
    expect(none).not.toContain('Montar estante');
  });
});

describe('importação sem duplicatas', () => {
  it('grava tudo, resolve dependências e compras, e marca o relato como organizado', async () => {
    const db = new KemethDB('cap-' + Math.random());
    const relatoId = (await db.relatos.add({ text: 'casa', status: 'draft', createdAt: 1, updatedAt: 1 })) as number;
    const d = makeDraft(parseKemeth(REPLY), empty);
    await applyDraft(db, d, relatoId);
    const tasks = await db.tasks.toArray();
    expect(tasks).toHaveLength(3);
    const montar = tasks.find((t) => t.title === 'Montar o guarda-roupa')!;
    expect(montar.state).toBe('conf'); // ainda não confirmado
    expect(montar.dependsOn).toHaveLength(2);
    expect((await db.projects.toArray()).map((p) => p.name)).toEqual(['Casa']);
    const buy = (await db.purchases.toArray())[0];
    expect(buy.forTaskIds).toEqual([montar.id]);
    expect((await db.blocks.toArray())[0]).toMatchObject({ title: 'Entrega do colchão', date: '2026-12-10', start: '14:00' });
    const r = await db.relatos.get(relatoId);
    expect(r?.status).toBe('organized');
    expect(r?.text).toBe('casa'); // o relato original continua salvo

    // segunda rodada com nomes levemente diferentes: atualiza, não duplica
    const known: KnownItems = {
      projects: await db.projects.toArray(),
      tasks: await db.tasks.toArray(),
      purchases: await db.purchases.toArray(),
    };
    const again = makeDraft(parseKemeth(REPLY.replace('Montar o guarda-roupa |', 'montar  o Guarda-Roupa. |').replace('PROJETO: Casa', 'PROJETO: casa')), known);
    expect(again.tasks.every((t) => t.existingId != null)).toBe(true);
    again.events.forEach((e) => (e.include = false));
    await applyDraft(db, again);
    expect(await db.tasks.count()).toBe(3);
    expect(await db.projects.count()).toBe(1);
    expect(await db.purchases.count()).toBe(1);
  });

  it('a sua correção vira fato e não é desfeita por um "a confirmar" depois', async () => {
    const db = new KemethDB('cap2-' + Math.random());
    const d = makeDraft(parseKemeth(REPLY), empty);
    const m = d.tasks.find((t) => t.title === 'Montar o guarda-roupa')!;
    m.state = 'nc';
    m.corrected = true;
    await applyDraft(db, d);
    expect((await db.facts.toArray()).map((f) => f.text)).toEqual(['Montar o guarda-roupa: não começou.']);
    await db.tasks.filter((t) => t.title === 'Montar o guarda-roupa').modify({ state: 'and' });
    const known: KnownItems = { projects: await db.projects.toArray(), tasks: await db.tasks.toArray(), purchases: await db.purchases.toArray() };
    const d2 = makeDraft(parseKemeth(REPLY), known);
    d2.events.forEach((e) => (e.include = false));
    await applyDraft(db, d2);
    expect((await db.tasks.toArray()).find((t) => t.title === 'Montar o guarda-roupa')!.state).toBe('and');
  });

  it('não agenda de novo um compromisso que já existe', async () => {
    const d = makeDraft(parseKemeth(REPLY), empty, [{ title: 'entrega do colchão', date: '2026-12-10', start: '14:00' }]);
    expect(d.events[0].duplicate).toBe(true);
    expect(d.events[0].include).toBe(false);
  });

  it('próximo passo: só o que não depende de nada', () => {
    const d = makeDraft(parseKemeth(REPLY), empty);
    expect(draftReady(d).map((t) => t.title)).toEqual(['Liberar o chão do quarto', 'Abrir a caixa do guarda-roupa e conferir as peças']);
  });

  it('tarefas ficam prontas quando dependências e compras estão resolvidas', () => {
    const tasks = [
      { id: 1, done: true },
      { id: 2, done: false, dependsOn: [1] },
      { id: 3, done: false, dependsOn: [2] },
      { id: 4, done: false },
    ];
    expect([...readyTasks(tasks, [])]).toEqual([2, 4]);
    expect([...readyTasks(tasks, [{ done: false, forTaskIds: [4] }])]).toEqual([2]);
  });

  it('norm compara nomes ignorando acento, caixa, artigo e pontuação', () => {
    expect(norm('O Guarda-Roupa.')).toBe(norm('guarda-roupa'));
    expect(norm('Cômoda')).toBe('comoda');
  });
});

describe('O que faço agora?', () => {
  const task = (o: Partial<Task>): Task => ({ title: 'x', steps: [], important: false, urgent: false, done: false, createdAt: 1, ...o });
  const base = { date: '2026-12-02', time: '10:00', available: 30, purchases: [], occ: [], bills: [] };

  it('prioridade de hoje com etapa vira uma ação concreta', () => {
    const t = task({ id: 1, title: 'Relatório', focusDate: '2026-12-02', steps: [{ id: 's', text: 'Abrir o modelo', done: false }] });
    const s = suggestNow({ ...base, energy: 'mid', tasks: [t] });
    expect(s.list[0].title).toBe('Relatório: abrir o modelo');
    const low = suggestNow({ ...base, energy: 'low', tasks: [t] });
    expect(low.list[0].title).toBe('Abrir o modelo');
    expect(low.list[0].minutes).toBeLessThanOrEqual(10);
  });

  it('conta vencida aparece, e tarefa bloqueada por dependência não', () => {
    const s = suggestNow({
      ...base,
      energy: 'mid',
      tasks: [task({ id: 1, title: 'Liberar', projectId: 1 }), task({ id: 2, title: 'Montar', projectId: 1, dependsOn: [1] })],
      bills: [{ id: 9, name: 'Luz', amountCents: 10000, dueDate: '2026-12-01', category: 'x', recurrence: 'none', createdAt: 1 }],
    });
    const titles = s.list.map((x) => x.title);
    expect(titles[0]).toContain('Pagar Luz');
    expect(titles).toContain('Liberar');
    expect(titles).not.toContain('Montar');
  });

  it('respeita o próximo compromisso fixo', () => {
    const occ = [{ date: '2026-12-02', block: { id: 1, title: 'Aula', kind: 'college' as const, start: '10:20', end: '12:00', flexible: false, weekdays: [3], createdAt: 1 } }];
    const s = suggestNow({ ...base, energy: 'high', available: 60, occ, tasks: [task({ id: 1, title: 'Ler', focusDate: '2026-12-02', minutes: 50 })] });
    expect(s.limit).toBe(20);
    expect(s.list[0].minutes).toBe(20);
    expect(s.list[0].why).toContain('10:20');
  });
});

describe('migração do banco', () => {
  it('versão 1 → 2 preserva todos os dados existentes', async () => {
    const name = 'mig-' + Math.random();
    const v1 = new Dexie(name);
    v1.version(1).stores({ transactions: '++id, date, type, status, billId', bills: '++id, dueDate, paidAt', tasks: '++id, done, focusDate', blocks: '++id, date', logs: '++id, [blockId+date], date', settings: 'id' });
    await v1.table('tasks').add({ title: 'Antiga', steps: [], important: true, urgent: false, done: false, createdAt: 1 });
    await v1.table('transactions').add({ type: 'income', status: 'done', amountCents: 123, date: '2026-12-01', description: 'a', category: 'b', createdAt: 1 });
    await v1.table('settings').put({ id: 'main', theme: 'auto' });
    v1.close();
    const db = new KemethDB(name);
    expect(db.verno).toBe(3);
    expect((await db.tasks.toArray())[0]).toMatchObject({ title: 'Antiga', important: true });
    expect(await db.transactions.count()).toBe(1);
    expect((await db.settings.get('main'))?.theme).toBe('auto');
    expect(await db.relatos.count()).toBe(0);
  });
});

describe('campos sem rótulo', () => {
  it('reconhece projeto, ambiente, estado e minutos pela posição e pelo conteúdo', () => {
    const p = parseKemeth('KEMETH\nTAREFA: Montar a cama | Casa nova | Quarto | em andamento | 60 | depende de: Abrir as caixas\nCOMPRA: Parafusadeira | Casa nova | antes de: Montar a cama\nFIM');
    expect(p.tasks[0]).toMatchObject({ title: 'Montar a cama', project: 'Casa nova', area: 'Quarto', state: 'conf', claimed: 'and', minutes: 60, deps: ['Abrir as caixas'] });
    expect(p.purchases[0]).toMatchObject({ name: 'Parafusadeira', project: 'Casa nova', before: ['Montar a cama'] });
  });
});

describe('migração para lotes de importação (versão 3)', () => {
  it('reconhece importações antigas pelo horário e deixa o que foi feito à mão sem lote', async () => {
    const name = 'mig3-' + Math.random();
    const v2 = new Dexie(name);
    v2.version(1).stores({ transactions: '++id, date, type, status, billId', bills: '++id, dueDate, paidAt', tasks: '++id, done, focusDate', blocks: '++id, date', logs: '++id, [blockId+date], date', settings: 'id' });
    const t = (createdAt: number, description: string, billId?: number) => ({ type: 'expense', status: 'done', amountCents: 100, date: '2026-12-01', description, category: 'Outros', createdAt, billId });
    await v2.table('transactions').bulkAdd([t(1000, 'imp A'), t(1000, 'imp B'), t(2000, 'imp C'), t(2000, 'imp D'), t(2000, 'imp E'), t(3000, 'à mão'), t(4000, 'conta', 7)]);
    v2.close();
    const db = new KemethDB(name);
    const batches = await db.imports.toArray();
    expect(batches.map((b) => [b.count, b.legacy])).toEqual([[2, true], [3, true]]);
    const all = await db.transactions.toArray();
    expect(all.filter((x) => x.importId).map((x) => x.description).sort()).toEqual(['imp A', 'imp B', 'imp C', 'imp D', 'imp E']);
    expect(all.find((x) => x.description === 'à mão')!.importId).toBeUndefined();
    expect(await db.transactions.count()).toBe(7); // nada apagado
  });
});
