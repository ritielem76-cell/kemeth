import type { Bill, HHMM, ISODate, Purchase, Task } from '../db/types';
import type { Occurrence } from './routine';
import { durationMinutes, relativeDue, toMinutes } from './dates';
import { formatBRL } from './money';
import { nextStep } from './tasks';
import { readyTasks } from './claude';

/**
 * "O que faço agora?" — regras locais, sem internet.
 * Devolve sugestões em ordem; a tela mostra uma por vez.
 */

export type Energy = 'low' | 'mid' | 'high';

export interface Suggestion {
  key: string;
  title: string;
  minutes: number;
  why: string;
  /** Versão mínima, para quando a energia cair. */
  fallback?: string;
  task?: Task;
  bill?: Bill;
}

export interface NowInput {
  date: ISODate;
  time: HHMM;
  energy: Energy;
  /** Minutos livres que você informou. */
  available: number;
  tasks: Task[];
  purchases: Purchase[];
  occ: Occurrence[];
  bills: Bill[];
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

export function suggestNow(i: NowInput): { list: Suggestion[]; limit: number; nextFixed?: Occurrence } {
  const n = toMinutes(i.time);
  const out: Suggestion[] = [];

  // compromisso acontecendo agora ou que começa antes do tempo informado
  const live = i.occ.filter((o) => !o.status);
  const current = live.find((o) => {
    const s = toMinutes(o.block.start);
    return n >= s && n < s + durationMinutes(o.block.start, o.block.end) && !o.block.flexible;
  });
  const nextFixed = live.find((o) => !o.block.flexible && toMinutes(o.block.start) > n);
  const limit = Math.max(5, Math.min(i.available, nextFixed ? toMinutes(nextFixed.block.start) - n : i.available));
  const until = nextFixed ? ` Seu próximo compromisso é às ${nextFixed.block.start}.` : '';

  if (current) {
    const left = toMinutes(current.block.start) + durationMinutes(current.block.start, current.block.end) - n;
    out.push({ key: 'block', title: current.block.title, minutes: left, why: `Está na sua agenda agora, até ${current.block.end}.` });
  }

  // contas vencidas ou vencendo hoje
  for (const b of i.bills.filter((b) => !b.paidAt && b.dueDate <= i.date).sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    out.push({
      key: 'bill' + b.id,
      title: `Pagar ${b.name} (${formatBRL(b.amountCents)})`,
      minutes: 5,
      why: `A conta ${relativeDue(b.dueDate, i.date)}. É rápido e tira um prazo da cabeça.`,
      bill: b,
    });
  }

  const open = i.tasks.filter((t) => !t.done);
  const ready = readyTasks(i.tasks, i.purchases);
  const focus = open.filter((t) => t.focusDate === i.date && ready.has(t.id!));
  const asSuggestion = (t: Task, why: string): Suggestion => {
    const step = nextStep(t);
    const base = step ? step.text : t.title;
    const minutes = step ? 15 : (t.minutes ?? 25);
    const small = i.energy === 'low';
    return {
      key: 'task' + t.id,
      task: t,
      title: small ? (step ? step.text : `Só começar: ${lower(t.title)}`) : step ? `${t.title}: ${lower(step.text)}` : base,
      minutes: small ? Math.min(minutes, 10) : Math.min(minutes, limit),
      why,
      fallback: step ? `Só abrir o que precisa para “${lower(step.text)}”.` : 'Só separar o material e escrever o primeiro item.',
    };
  };

  const byDue = (a: Task, b: Task) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
  for (const t of [...focus].sort(byDue)) {
    out.push(asSuggestion(t, (t.dueDate ? `É prioridade de hoje, com prazo ${relativeDue(t.dueDate, i.date)}.` : 'É uma das prioridades que você escolheu para hoje.') + until));
  }

  // tarefas de planos (captura) prontas para começar, as mais curtas antes se a energia está baixa
  const planned = open
    .filter((t) => t.projectId && t.focusDate !== i.date && ready.has(t.id!) && t.state !== 'conf')
    .sort((a, b) => (i.energy === 'low' ? (a.minutes ?? 30) - (b.minutes ?? 30) : (a.state === 'and' ? -1 : 0) - (b.state === 'and' ? -1 : 0)));
  for (const t of planned.slice(0, 3)) {
    out.push(asSuggestion(t, (t.state === 'and' ? 'Já está em andamento e não depende de nada.' : 'Não depende de nada e cabe no tempo que você tem.') + until));
  }

  // dúvidas que travam o plano
  const doubts = open.filter((t) => t.state === 'conf');
  if (doubts.length) {
    out.push({
      key: 'doubt',
      title: `Confirmar o estado de “${doubts[0].title}”`,
      minutes: 2,
      why: 'É uma dúvida que destrava o resto do plano.',
      task: doubts[0],
    });
  }

  if (!focus.length && !open.some((t) => t.focusDate === i.date)) {
    out.push({ key: 'pick', title: 'Escolher até 3 prioridades para hoje', minutes: 5, why: 'Sem prioridades, tudo parece urgente ao mesmo tempo.' });
  }

  // energia baixa: ações curtas primeiro, mas um compromisso em curso continua no topo
  if (i.energy === 'low') {
    const head = out[0]?.key === 'block' ? [out.shift()!] : [];
    out.sort((a, b) => a.minutes - b.minutes);
    out.unshift(...head);
  }
  if (!out.length) out.push({ key: 'rest', title: 'Nada pendente agora', minutes: 10, why: 'Pode descansar ou anotar o que está na cabeça em “Contar”.' });
  return { list: out, limit, nextFixed };
}
