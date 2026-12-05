import type { KemethDB } from '../db/db';
import type { Fact, Project, Purchase, RoutineBlock, Task, TaskState } from '../db/types';

/**
 * Captura livre + "Conversar com Claude", com custo adicional zero.
 *
 * O Kemeth NÃO se comunica com o Claude. Ele só:
 * 1. monta um texto que você lê inteiro e copia (buildCapturePrompt / buildContextPrompt);
 * 2. lê a resposta que você cola de volta (parseKemeth);
 * 3. compara com o que já existe para não duplicar (makeDraft);
 * 4. grava apenas o que você aprovar (applyDraft).
 */

/* ---------- Texto ---------- */

/** Normaliza nomes para comparar: sem acentos, minúsculas, sem artigo inicial nem pontuação final. */
export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[*_`"“”'‘’]/g, '')
    .replace(/^(o|a|os|as|um|uma|meu|minha|meus|minhas)\s+/, '')
    .replace(/[.;:!?]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export const STATE_LABEL: Record<TaskState | 'feito', string> = {
  nc: 'Não começou',
  and: 'Em andamento',
  conf: 'A confirmar',
  feito: 'Feito',
};

export const KEMETH_FORMAT = `Ao final da resposta, escreva exatamente um bloco neste formato (uma informação por linha, campos separados por " | "):

KEMETH
PROJETO: <nome>
TAREFA: <ação curta começando com verbo> | projeto: <nome> | ambiente: <nome, se houver> | estado: não começou / em andamento / feito / a confirmar | minutos: <estimativa> | depende de: <tarefa>; <tarefa>
COMPRA: <item> | projeto: <nome> | antes de: <tarefa>
COMPROMISSO: <título> | data: AAAA-MM-DD | início: HH:MM | fim: HH:MM
PERGUNTA: <pergunta curta que só eu posso responder>
PRIMEIRO PASSO: <uma das tarefas acima, a mais possível agora>
SOBRECARGA: sim ou não
FIM

Regras do bloco:
- Use "em andamento" ou "feito" só quando eu disser isso claramente. Se uma tarefa foi apenas mencionada, use "não começou". Na dúvida, use "a confirmar" e faça a PERGUNTA.
- Use exatamente os mesmos nomes dos projetos e tarefas que já existem, para não criar duplicatas.
- Tarefas de até 60 minutos; divida as maiores.
- Não invente informações que eu não dei.`;

const INSTRUCTIONS = `Você está me ajudando a organizar a vida pelo Kemeth, meu app pessoal. Tenho TDAH, dislexia e ansiedade. Seja direto, honesto e realista, sem frases motivacionais, sem infantilizar e sem culpa. Se eu parecer sobrecarregada, diga qual é o primeiro passo possível e deixe o resto para depois.`;

export interface KnownItems {
  projects: Pick<Project, 'id' | 'name'>[];
  tasks: Pick<Task, 'id' | 'title' | 'projectId' | 'area' | 'state' | 'done'>[];
  purchases: Pick<Purchase, 'id' | 'name' | 'projectId' | 'done'>[];
}

function knownText(k: KnownItems): string {
  if (!k.projects.length && !k.tasks.some((t) => t.projectId)) return '(nenhum ainda)';
  return k.projects
    .map((p) => {
      const ts = k.tasks.filter((t) => t.projectId === p.id);
      const lines = ts.map((t) => `  - ${t.title}${t.area ? ` (${t.area})` : ''}: ${t.done ? 'feito' : STATE_LABEL[t.state ?? 'nc'].toLowerCase()}`);
      const buys = k.purchases.filter((b) => b.projectId === p.id).map((b) => `  - comprar ${b.name}${b.done ? ' (comprado)' : ''}`);
      return [`${p.name}:`, ...lines, ...buys].join('\n');
    })
    .join('\n');
}

export function buildCapturePrompt(o: {
  relato: string;
  facts: Pick<Fact, 'text'>[];
  known: KnownItems;
  includeFacts: boolean;
  includeKnown: boolean;
}): string {
  const parts = [INSTRUCTIONS, 'Organize o relato abaixo em projetos, ambientes, tarefas, dependências, compras e compromissos. Diferencie o que já foi feito, o que está em andamento e o que nem começou.'];
  if (o.includeFacts && o.facts.length) parts.push('[O que eu já confirmei]\n' + o.facts.map((f) => '- ' + f.text).join('\n'));
  if (o.includeKnown) parts.push('[Projetos e tarefas que já existem no Kemeth]\n' + knownText(o.known));
  parts.push('[Meu relato]\n' + o.relato.trim());
  parts.push(KEMETH_FORMAT);
  return parts.join('\n\n');
}

export function buildFollowUpPrompt(answers: { q: string; a: string }[]): string {
  return [
    'Respondi às suas perguntas. Atualize o plano com estas respostas e devolva o bloco KEMETH completo de novo, com os mesmos nomes.',
    answers.map((x) => `- ${x.q}\n  ${x.a}`).join('\n'),
    KEMETH_FORMAT,
  ].join('\n\n');
}

export function buildContextPrompt(o: { sections: string[]; wish: string; facts: Pick<Fact, 'text'>[]; includeFacts: boolean }): string {
  const parts = [INSTRUCTIONS, 'Abaixo está um resumo da minha situação, gerado pelo Kemeth com o que eu autorizei.'];
  parts.push(...o.sections);
  if (o.includeFacts && o.facts.length) parts.push('[O que eu já confirmei]\n' + o.facts.map((f) => '- ' + f.text).join('\n'));
  parts.push('[O que eu quero agora]\n' + (o.wish.trim() || 'Me ajude a decidir o que fazer agora, com no máximo 3 ações.'));
  parts.push(KEMETH_FORMAT);
  return parts.join('\n\n');
}

/* ---------- Leitura da resposta ---------- */

export interface ParsedTask {
  title: string;
  project?: string;
  area?: string;
  state: TaskState | 'feito';
  /** O Claude disse "em andamento" ou "feito": precisa da sua confirmação. */
  claimed?: 'and' | 'feito';
  minutes?: number;
  deps: string[];
}
export interface ParsedPurchase {
  name: string;
  project?: string;
  before: string[];
}
export interface ParsedEvent {
  title: string;
  date?: string;
  start?: string;
  end?: string;
}
export interface Parsed {
  found: boolean;
  projects: string[];
  tasks: ParsedTask[];
  purchases: ParsedPurchase[];
  events: ParsedEvent[];
  questions: string[];
  firstStep?: string;
  overload?: boolean;
}

function parseState(v: string | undefined): TaskState | 'feito' {
  const s = norm(v ?? '');
  if (!s) return 'nc';
  if (/confirmar|duvida|nao sei/.test(s)) return 'conf';
  if (/andamento|comecad|iniciad|fazendo|em curso/.test(s) && !/nao (comec|inici)/.test(s)) return 'and';
  if (/^(feito|feita|concluid|pront|terminad)/.test(s)) return 'feito';
  return 'nc';
}

/**
 * Lê o bloco KEMETH. Tolerante a negrito, crases, listas e acentos.
 * Regra de segurança: tarefas que o Claude marcou como "em andamento" ou "feito"
 * entram como "a confirmar", com `claimed` preenchido, até você confirmar.
 */
export function parseKemeth(text: string): Parsed {
  const out: Parsed = { found: false, projects: [], tasks: [], purchases: [], events: [], questions: [] };
  const lines = text.split(/\r?\n/).map((l) => l.replace(/[*`#>]/g, '').replace(/^\s*[-•]\s*/, '').trim());
  let i = lines.findIndex((l) => /^kemeth:?$/i.test(l));
  if (i < 0) return out;
  out.found = true;
  for (i = i + 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    if (/^fim\.?$/i.test(line)) break;
    const m = line.match(/^([^:|]{2,20}):\s*(.*)$/);
    if (!m) continue;
    const key = norm(m[1]);
    const [head, ...rest] = m[2].split('|').map((x) => x.trim());
    const f: Record<string, string> = {};
    const loose: string[] = [];
    for (const r of rest) {
      const mm = r.match(/^([^:]{2,20}):\s*(.*)$/);
      if (mm) f[norm(mm[1])] = mm[2].trim();
      else if (r) loose.push(r);
    }
    // campos sem rótulo (o Claude às vezes os omite): reconhece pelo conteúdo, na ordem do formato
    for (const v of loose) {
      const n = norm(v);
      if (/^\d+\s*(min|minutos?)?$/.test(n)) f['minutos'] ??= v;
      else if (/andamento|comec|inici|feit|conclu|confirmar|duvida|nao sei|fazendo|pront|terminad/.test(n)) f['estado'] ??= v;
      else if (f['projeto'] == null) f['projeto'] = v;
      else f['ambiente'] ??= v;
    }
    const list = (v?: string) => (v ?? '').split(/;|,(?![^(]*\))/).map((x) => x.trim()).filter((x) => x && !/^(nada|nenhum|nenhuma|-|—)$/i.test(x));
    if (!head) continue;
    if (key === 'projeto') {
      if (!out.projects.some((p) => norm(p) === norm(head))) out.projects.push(head);
    } else if (key === 'tarefa') {
      const st = parseState(f['estado']);
      const minutes = parseInt(f['minutos'] ?? '', 10);
      out.tasks.push({
        title: head,
        project: f['projeto'] || undefined,
        area: f['ambiente'] || f['area'] || undefined,
        state: st === 'and' || st === 'feito' ? 'conf' : st,
        claimed: st === 'and' || st === 'feito' ? st : undefined,
        minutes: Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 600) : undefined,
        deps: list(f['depende de'] ?? f['depois de']),
      });
    } else if (key === 'compra') {
      out.purchases.push({ name: head, project: f['projeto'] || undefined, before: list(f['antes de'] ?? f['para']) });
    } else if (key === 'compromisso') {
      const date = (f['data'] ?? '').match(/\d{4}-\d{2}-\d{2}/)?.[0];
      const hhmm = (v?: string) => v?.match(/^(\d{1,2})[:h](\d{2})/)?.slice(1, 3).map((x) => x.padStart(2, '0')).join(':');
      out.events.push({ title: head, date, start: hhmm(f['inicio']), end: hhmm(f['fim']) });
    } else if (key === 'pergunta') {
      out.questions.push(head);
    } else if (key === 'primeiro passo') {
      out.firstStep = head;
    } else if (key === 'sobrecarga') {
      out.overload = /^sim/i.test(head);
    }
  }
  for (const t of out.tasks) if (t.project && !out.projects.some((p) => norm(p) === norm(t.project!))) out.projects.push(t.project);
  return out;
}

/**
 * Leitura simples, sem internet: separa frases e reconhece compras ("comprar …")
 * e tarefas ("preciso …", "tenho que …", verbos no infinitivo). Bem mais limitada.
 */
export function parseOffline(relato: string): Parsed {
  const out: Parsed = { found: true, projects: [], tasks: [], purchases: [], events: [], questions: [] };
  const sentences = relato.split(/[.!?\n]+/).map((s) => s.trim()).filter(Boolean);
  for (const s of sentences) {
    const buy = s.match(/\bcomprar\s+(.+)/i);
    if (buy) {
      for (const item of buy[1].split(/,|\se\s/)) if (item.trim()) out.purchases.push({ name: item.trim(), before: [] });
      continue;
    }
    const task = s.match(/^(?:eu\s+)?(?:preciso|tenho que|devo|vou|quero)\s+(?:de\s+)?(.+)/i) ?? s.match(/^([a-zçãéê]+(?:ar|er|ir)\b.*)/i);
    if (task) out.tasks.push({ title: task[1].charAt(0).toUpperCase() + task[1].slice(1), state: 'nc', deps: [] });
  }
  return out;
}

/* ---------- Rascunho para revisão ---------- */

export interface DraftTask extends ParsedTask {
  key: string;
  include: boolean;
  existingId?: number;
  /** Você confirmou ou corrigiu o estado nesta revisão. */
  corrected?: boolean;
}
export interface DraftPurchase extends ParsedPurchase {
  key: string;
  include: boolean;
  existingId?: number;
}
export interface DraftEvent extends ParsedEvent {
  key: string;
  include: boolean;
  duplicate?: boolean;
}
export interface Draft {
  tasks: DraftTask[];
  purchases: DraftPurchase[];
  events: DraftEvent[];
  questions: string[];
  firstStep?: string;
  overload?: boolean;
  projects: string[];
}

/** Junta a resposta lida com o que já existe: o que já existe vira atualização, nunca cópia. */
export function makeDraft(p: Parsed, known: KnownItems, blocks: Pick<RoutineBlock, 'title' | 'date' | 'start'>[] = []): Draft {
  const seenT = new Set<string>();
  const tasks: DraftTask[] = [];
  for (const t of p.tasks) {
    const k = norm(t.title);
    if (!k || seenT.has(k)) continue;
    seenT.add(k);
    const ex = known.tasks.find((x) => norm(x.title) === k);
    tasks.push({ ...t, key: 't:' + k, include: true, existingId: ex?.id });
  }
  const seenP = new Set<string>();
  const purchases: DraftPurchase[] = [];
  for (const b of p.purchases) {
    const k = norm(b.name);
    if (!k || seenP.has(k)) continue;
    seenP.add(k);
    const ex = known.purchases.find((x) => norm(x.name) === k && !x.done);
    purchases.push({ ...b, key: 'p:' + k, include: true, existingId: ex?.id });
  }
  const events: DraftEvent[] = p.events.map((e, i) => {
    const duplicate = blocks.some((b) => norm(b.title) === norm(e.title) && b.date === e.date && b.start === e.start);
    return { ...e, key: 'e:' + i, include: !duplicate && !!e.date && !!e.start, duplicate };
  });
  return { tasks, purchases, events, questions: p.questions, firstStep: p.firstStep, overload: p.overload, projects: p.projects };
}

/** Uma tarefa está pronta para começar quando tudo de que depende está feito. */
export function readyTasks(
  tasks: Pick<Task, 'id' | 'done' | 'dependsOn' | 'state'>[],
  purchases: Pick<Purchase, 'done' | 'forTaskIds'>[],
): Set<number> {
  const done = new Set(tasks.filter((t) => t.done).map((t) => t.id!));
  const ready = new Set<number>();
  for (const t of tasks) {
    if (t.done || t.id == null) continue;
    const depsOk = (t.dependsOn ?? []).every((d) => done.has(d) || !tasks.some((x) => x.id === d));
    const buysOk = purchases.every((b) => b.done || !(b.forTaskIds ?? []).includes(t.id!));
    if (depsOk && buysOk) ready.add(t.id);
  }
  return ready;
}

/** Ordem do plano no rascunho: quem não depende de nada vem antes. */
export function draftReady(d: Draft): DraftTask[] {
  const inc = d.tasks.filter((t) => t.include && t.state !== 'feito');
  const names = new Set(d.tasks.filter((t) => t.include && t.state !== 'feito').map((t) => norm(t.title)));
  const buys = d.purchases.filter((b) => b.include);
  return inc.filter(
    (t) => t.deps.every((x) => !names.has(norm(x))) && !buys.some((b) => b.before.some((x) => norm(x) === norm(t.title))),
  );
}

/* ---------- Gravação ---------- */

export interface ApplyResult {
  created: number;
  updated: number;
  taskIds: number[];
}

/**
 * Grava o rascunho aprovado numa única transação.
 * Tarefas e compras já existentes são atualizadas pelo nome (sem duplicar).
 * Estados corrigidos por você viram fatos confirmados.
 */
export async function applyDraft(db: KemethDB, d: Draft, relatoId?: number): Promise<ApplyResult> {
  const res: ApplyResult = { created: 0, updated: 0, taskIds: [] };
  const now = Date.now();
  await db.transaction('rw', [db.projects, db.tasks, db.purchases, db.blocks, db.facts, db.relatos], async () => {
    const projects = await db.projects.toArray();
    const projectId = async (name?: string) => {
      if (!name) return undefined;
      const ex = projects.find((p) => norm(p.name) === norm(name));
      if (ex) return ex.id;
      const id = await db.projects.add({ name: name.trim(), createdAt: now });
      projects.push({ id, name: name.trim(), createdAt: now });
      return id;
    };
    for (const p of d.projects) await projectId(p);

    const all = await db.tasks.toArray();
    const byName = new Map(all.map((t) => [norm(t.title), t.id!]));
    const included = d.tasks.filter((t) => t.include);
    for (const t of included) {
      const pid = await projectId(t.project ?? (d.projects.length === 1 ? d.projects[0] : undefined));
      const isDone = t.state === 'feito';
      const patch: Partial<Task> = {
        projectId: pid,
        area: t.area,
        state: t.state === 'feito' ? undefined : t.state,
        minutes: t.minutes,
      };
      const exId = t.existingId ?? byName.get(norm(t.title));
      if (exId != null) {
        const ex = await db.tasks.get(exId);
        if (ex) {
          await db.tasks.update(exId, {
            ...patch,
            // "a confirmar" sem correção sua não apaga um estado que você já confirmou
            state: isDone ? undefined : t.state === 'conf' && !t.corrected && ex.state ? ex.state : patch.state,
            projectId: patch.projectId ?? ex.projectId,
            area: patch.area ?? ex.area,
            minutes: patch.minutes ?? ex.minutes,
            done: isDone ? true : ex.done,
            doneAt: isDone ? (ex.doneAt ?? now) : ex.doneAt,
          });
          res.updated++;
          res.taskIds.push(exId);
          continue;
        }
      }
      const id = await db.tasks.add({
        title: t.title.trim(),
        steps: [],
        important: false,
        urgent: false,
        done: isDone,
        doneAt: isDone ? now : undefined,
        relatoId,
        createdAt: now,
        ...patch,
      });
      byName.set(norm(t.title), id as number);
      res.created++;
      res.taskIds.push(id as number);
    }
    // dependências, resolvidas pelo nome depois que todas as tarefas têm id
    for (const t of included) {
      const id = byName.get(norm(t.title));
      if (id == null) continue;
      const deps = t.deps.map((x) => byName.get(norm(x))).filter((x): x is number => x != null && x !== id);
      if (deps.length) {
        const ex = await db.tasks.get(id);
        await db.tasks.update(id, { dependsOn: [...new Set([...(ex?.dependsOn ?? []), ...deps])] });
      }
      if (t.corrected) {
        const key = 'state:' + norm(t.title);
        const text = `${t.title.trim()}: ${STATE_LABEL[t.state].toLowerCase()}.`;
        const ex = await db.facts.where('key').equals(key).first();
        if (ex) await db.facts.update(ex.id!, { text, source: 'confirmado por você', createdAt: now });
        else await db.facts.add({ key, text, source: 'confirmado por você', createdAt: now });
      }
    }
    const allBuys = await db.purchases.toArray();
    for (const b of d.purchases.filter((x) => x.include)) {
      const forIds = b.before.map((x) => byName.get(norm(x))).filter((x): x is number => x != null);
      const ex = b.existingId != null ? allBuys.find((x) => x.id === b.existingId) : allBuys.find((x) => !x.done && norm(x.name) === norm(b.name));
      if (ex) {
        await db.purchases.update(ex.id!, { forTaskIds: [...new Set([...(ex.forTaskIds ?? []), ...forIds])] });
        res.updated++;
      } else {
        await db.purchases.add({ name: b.name.trim(), projectId: await projectId(b.project), forTaskIds: forIds, done: false, relatoId, createdAt: now });
        res.created++;
      }
    }
    for (const e of d.events.filter((x) => x.include && x.date && x.start)) {
      await db.blocks.add({
        title: e.title.trim(),
        kind: 'appointment',
        start: e.start!,
        end: e.end ?? e.start!,
        flexible: false,
        weekdays: [],
        date: e.date,
        createdAt: now,
      });
      res.created++;
    }
    if (relatoId != null) {
      await db.relatos.update(relatoId, { status: 'organized', organizedAt: now, itemCount: res.created + res.updated, updatedAt: now });
    }
  });
  return res;
}

/** Guarda (ou atualiza) um fato confirmado por você, sem repetir. */
export async function saveFact(db: KemethDB, key: string, text: string, source: string) {
  const ex = await db.facts.where('key').equals(key).first();
  if (ex) await db.facts.update(ex.id!, { text, source, createdAt: Date.now() });
  else await db.facts.add({ key, text, source, createdAt: Date.now() });
}

/** Sinais simples de sobrecarga no texto (só para mostrar menos, nunca para julgar). */
export function soundsOverloaded(text: string): boolean {
  return /n[aã]o (dou|to dando|estou dando) conta|sobrecarregad|exaust|esgotad|cansad|sem energia|pouca energia|n[aã]o aguento|travad/i.test(text);
}
