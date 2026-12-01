import type { HHMM, ISODate, RoutineBlock, RoutineLog, Task } from '../db/types';
import { durationMinutes, toMinutes, weekday } from './dates';

/** Uma ocorrência concreta de um bloco de rotina num dia. */
export interface Occurrence {
  block: RoutineBlock;
  date: ISODate;
  status?: RoutineLog['status'];
}

/**
 * Blocos que acontecem numa data, em ordem de horário.
 * Ocorrências reagendadas ('moved') saem da lista: a nova ocorrência aparece no lugar novo.
 */
export function occurrencesOn(blocks: RoutineBlock[], logs: RoutineLog[], date: ISODate): Occurrence[] {
  const dow = weekday(date);
  const logFor = new Map(logs.filter((l) => l.date === date).map((l) => [l.blockId, l.status]));
  return blocks
    .filter((b) => (b.date ? b.date === date : b.weekdays.includes(dow)))
    .map((block) => ({ block, date, status: logFor.get(block.id!) }))
    .filter((o) => o.status !== 'moved')
    .sort((a, b) => toMinutes(a.block.start) - toMinutes(b.block.start));
}

/** O bloco em andamento agora, ou o próximo do dia. */
export function nextOccurrence(occ: Occurrence[], now: HHMM): { occ: Occurrence; inProgress: boolean } | null {
  const n = toMinutes(now);
  for (const o of occ) {
    if (o.status === 'done' || o.status === 'skipped') continue;
    const s = toMinutes(o.block.start);
    const e = s + durationMinutes(o.block.start, o.block.end);
    if (n >= s && n < e) return { occ: o, inProgress: true };
    if (s > n) return { occ: o, inProgress: false };
  }
  return null;
}

export type DayLoad = 'leve' | 'moderado' | 'cheio';

/**
 * Carga do dia: tempo comprometido em blocos (exceto descanso e refeições)
 * mais ~45 min por prioridade em aberto. É uma leitura, não uma meta.
 */
export function dayLoad(occ: Occurrence[], openFocusTasks: number): { load: DayLoad; minutes: number } {
  const committed = occ
    .filter((o) => o.block.kind !== 'rest' && o.block.kind !== 'meal' && o.status !== 'skipped')
    .reduce((acc, o) => acc + durationMinutes(o.block.start, o.block.end), 0);
  const minutes = committed + openFocusTasks * 45;
  const load: DayLoad = minutes < 6 * 60 ? 'leve' : minutes < 9 * 60 ? 'moderado' : 'cheio';
  return { load, minutes };
}

/** Itens que podem ser reorganizados quando o dia sai do planejado. */
export interface ReorgCandidates {
  blocks: Occurrence[];
  tasks: Task[];
}

export function reorganizeCandidates(
  occ: Occurrence[],
  tasks: Task[],
  date: ISODate,
  now: HHMM,
): ReorgCandidates {
  const n = toMinutes(now);
  return {
    // só blocos flexíveis, ainda não feitos e que ainda não terminaram
    blocks: occ.filter(
      (o) =>
        o.block.flexible &&
        !o.status &&
        toMinutes(o.block.start) + durationMinutes(o.block.start, o.block.end) > n,
    ),
    // prioridades de hoje e as que ficaram de dias anteriores
    tasks: tasks.filter((t) => !t.done && t.focusDate && t.focusDate <= date),
  };
}
