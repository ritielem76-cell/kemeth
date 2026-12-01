import type { HHMM, ISODate } from '../db/types';

/** Utilitários de data que trabalham sempre no fuso LOCAL do aparelho. */

const pad = (n: number) => String(n).padStart(2, '0');

export function toISODate(d: Date): ISODate {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISODate(s: ISODate): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function today(now = new Date()): ISODate {
  return toISODate(now);
}

export function addDays(s: ISODate, days: number): ISODate {
  const d = parseISODate(s);
  d.setDate(d.getDate() + days);
  return toISODate(d);
}

/** Soma meses mantendo o dia; se o mês for mais curto, usa o último dia (31/01 → 28/02). */
export function addMonths(s: ISODate, months: number): ISODate {
  return addMonthsOnDay(s, months, Number(s.slice(8, 10)));
}

/** Mesma data no mês seguinte (ou `months` depois), usando `day` como dia desejado e limitando ao fim do mês. */
export function addMonthsOnDay(s: ISODate, months: number, day: number): ISODate {
  const [y, m] = s.split('-').map(Number);
  const target = new Date(y, m - 1 + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(day, lastDay));
  return toISODate(target);
}

/** 'AAAA-MM' de uma data. */
export function monthKey(s: ISODate): string {
  return s.slice(0, 7);
}

export function monthBounds(s: ISODate): { start: ISODate; end: ISODate } {
  const d = parseISODate(s);
  return {
    start: toISODate(new Date(d.getFullYear(), d.getMonth(), 1)),
    end: toISODate(new Date(d.getFullYear(), d.getMonth() + 1, 0)),
  };
}

export function diffDays(from: ISODate, to: ISODate): number {
  return Math.round((parseISODate(to).getTime() - parseISODate(from).getTime()) / 86_400_000);
}

export function weekday(s: ISODate): number {
  return parseISODate(s).getDay();
}

export function toMinutes(t: HHMM): number {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
}

export function nowHHMM(now = new Date()): HHMM {
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

/** Duração em minutos; se o fim for antes do início, considera que atravessa a meia-noite. */
export function durationMinutes(start: HHMM, end: HHMM): number {
  const d = toMinutes(end) - toMinutes(start);
  return d >= 0 ? d : d + 24 * 60;
}

const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** "segunda-feira, 1 de dezembro" */
export function formatLongDate(s: ISODate): string {
  const d = parseISODate(s);
  return `${WEEKDAYS[d.getDay()]}, ${d.getDate()} de ${MONTHS[d.getMonth()]}`;
}

/** "01/12" */
export function formatShortDate(s: ISODate): string {
  return `${s.slice(8, 10)}/${s.slice(5, 7)}`;
}

export function formatMonth(s: ISODate): string {
  const d = parseISODate(s);
  return `${MONTHS[d.getMonth()]} de ${d.getFullYear()}`;
}

/** Descrição relativa e neutra de um prazo: "hoje", "amanhã", "em 3 dias", "venceu há 2 dias". */
export function relativeDue(due: ISODate, ref: ISODate): string {
  const n = diffDays(ref, due);
  if (n === 0) return 'hoje';
  if (n === 1) return 'amanhã';
  if (n > 1) return `em ${n} dias`;
  if (n === -1) return 'venceu ontem';
  return `venceu há ${-n} dias`;
}
