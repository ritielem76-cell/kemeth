import type { ISODate, Task, TaskStep } from '../db/types';

export const MAX_DAILY_FOCUS = 3;

export function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2) + Date.now().toString(36);
}

export function makeStep(text: string): TaskStep {
  return { id: newId(), text: text.trim(), done: false };
}

/** Quadrante de urgência × importância. */
export type Quadrant = 'do' | 'plan' | 'delegate' | 'later';

export function quadrant(t: Pick<Task, 'urgent' | 'important'>): Quadrant {
  if (t.important && t.urgent) return 'do';
  if (t.important) return 'plan';
  if (t.urgent) return 'delegate';
  return 'later';
}

export const QUADRANT_LABEL: Record<Quadrant, { title: string; hint: string }> = {
  do: { title: 'Importante e urgente', hint: 'Resolver primeiro' },
  plan: { title: 'Importante, sem pressa', hint: 'Reservar um horário' },
  delegate: { title: 'Urgente, pouco importante', hint: 'Fazer rápido ou pedir ajuda' },
  later: { title: 'Nem urgente nem importante', hint: 'Pode esperar' },
};

const QUADRANT_ORDER: Quadrant[] = ['do', 'plan', 'delegate', 'later'];

/** Ordena tarefas abertas: prazo mais próximo e quadrante mais relevante primeiro. */
export function sortTasks(tasks: Task[]): Task[] {
  return [...tasks].sort((a, b) => {
    const q = QUADRANT_ORDER.indexOf(quadrant(a)) - QUADRANT_ORDER.indexOf(quadrant(b));
    if (q) return q;
    if (a.dueDate && b.dueDate) return a.dueDate.localeCompare(b.dueDate);
    if (a.dueDate) return -1;
    if (b.dueDate) return 1;
    return a.createdAt - b.createdAt;
  });
}

export function focusTasks(tasks: Task[], date: ISODate): Task[] {
  return tasks.filter((t) => t.focusDate === date);
}

/** Pode marcar mais uma prioridade para esse dia? (máx. 3 em aberto ou feitas) */
export function canAddFocus(tasks: Task[], date: ISODate): boolean {
  return focusTasks(tasks, date).length < MAX_DAILY_FOCUS;
}

/** Próxima etapa em aberto, se a tarefa estiver dividida em etapas. */
export function nextStep(t: Task): TaskStep | undefined {
  return t.steps.find((s) => !s.done);
}

/**
 * Sugestões de primeira ação mínima para "Começar por 5 minutos".
 * São ações físicas e concretas, que reduzem o atrito de começar.
 */
export const STARTER_ACTIONS = [
  'Abrir o arquivo, caderno ou site necessário',
  'Escrever só o título ou a primeira frase',
  'Separar o material sobre a mesa',
  'Listar em rascunho o que precisa ser feito',
  'Fazer a parte mais fácil primeiro',
];

export function stepProgress(t: Task): { done: number; total: number } {
  return { done: t.steps.filter((s) => s.done).length, total: t.steps.length };
}
