import type { FocusSession } from '../db/types';
import { db } from '../db/db';

/**
 * O foco em andamento fica guardado no banco (em Ajustes), com o horário exato do fim.
 * Assim ele sobrevive a fechar a tela de foco, trocar de app, o Android descartar a página
 * ou o app recarregar para se atualizar.
 */

export async function saveFocus(f: FocusSession | undefined) {
  const cur = (await db.settings.get('main')) ?? { id: 'main' as const, theme: 'light' as const };
  await db.settings.put({ ...cur, focus: f });
}

export const focusLeft = (f: FocusSession, now = Date.now()) => (f.phase === 'end' ? 0 : (f.pausedLeft ?? Math.max(0, f.endsAt - now)));

/** Soma à tarefa o tempo desta rodada que ainda não foi somado. Devolve o novo `logged`. */
export async function logFocusTime(f: FocusSession, elapsedMs: number): Promise<number> {
  const add = Math.max(0, elapsedMs - f.logged);
  const logged = Math.max(f.logged, elapsedMs);
  if (f.taskId != null && add >= 30_000) {
    const t = await db.tasks.get(f.taskId);
    if (t) await db.tasks.update(f.taskId, { minutesStarted: (t.minutesStarted ?? 0) + Math.round(add / 60_000) });
  }
  return logged;
}

/**
 * Se o tempo acabou e ainda não foi avisado: registra o tempo, marca o fim e devolve true.
 * Numa transação que relê o foco: com o Kemeth aberto em dois lugares, só um registra e avisa.
 */
export async function settleFocus(f: FocusSession | undefined, now = Date.now()): Promise<boolean> {
  if (!f || f.phase !== 'running' || f.pausedLeft !== null || now < f.endsAt) return false;
  return db.transaction('rw', db.settings, db.tasks, async () => {
    const cur = (await db.settings.get('main'))?.focus;
    if (!cur || cur.phase !== 'running' || cur.pausedLeft !== null || cur.endsAt !== f.endsAt || now < cur.endsAt) return false;
    const logged = await logFocusTime(cur, cur.total);
    await saveFocus({ ...cur, phase: 'end', logged, alerted: true, endedAt: cur.endsAt });
    return true;
  });
}

/** O app não deve recarregar sozinho (atualização) enquanto houver foco correndo. */
export const focusState = { active: false };
