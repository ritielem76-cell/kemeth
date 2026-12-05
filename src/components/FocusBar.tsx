import { useEffect, useRef, useState } from 'react';
import type { FocusSession } from '../db/types';
import { notifyEnd, primeAudio, startAlarm, startNotifyLoop, stopAlarm, stopNotifyLoop } from '../lib/focus';
import { focusLeft, focusState, settleFocus } from '../lib/focusSession';

/**
 * Vigia o foco guardado: avisa no fim (sino + vibração com o app na tela; notificação se não)
 * e mostra uma faixa com o tempo quando a tela de foco está fechada.
 */
export function FocusWatcher({ session, focusOpen, openFocus }: { session?: FocusSession; focusOpen: boolean; openFocus: () => void }) {
  const done = useRef(0);
  const running = !!session && session.phase === 'running' && session.pausedLeft === null;

  useEffect(() => {
    focusState.active = !!session && session.phase === 'running';
  }, [session]);

  useEffect(() => {
    if (!running) return;
    const check = async () => {
      if (done.current === session!.endsAt || Date.now() < session!.endsAt) return;
      done.current = session!.endsAt;
      if (!(await settleFocus(session))) return;
      const late = Date.now() - session!.endsAt > 90_000; // o Android congelou o app e o aviso passou da hora
      const visible = document.visibilityState === 'visible';
      // Fora do app: a notificação do sistema é o aviso (o som da página não toca em segundo plano).
      // De volta ao app muito depois: sem alarme atrasado; a tela mostra a que horas terminou.
      if (!visible) startNotifyLoop(session!.title);
      else if (!late && !(await startAlarm())) void notifyEnd(session!.title);
      if (!focusOpen) openFocus();
    };
    void check();
    const id = setInterval(check, 1000);
    // disparo exato no horário (o intervalo pode ser atrasado pelo Android em segundo plano)
    const exact = window.setTimeout(check, Math.max(0, session!.endsAt - Date.now()) + 20);
    document.addEventListener('visibilitychange', check);
    return () => {
      clearInterval(id);
      clearTimeout(exact);
      document.removeEventListener('visibilitychange', check);
    };
  }, [running, session, focusOpen, openFocus]);

  // qualquer toque na tela para o alarme; e, depois de reabrir o app, libera o som de novo
  useEffect(() => {
    if (!session) return;
    const onTap = () => {
      stopAlarm();
      primeAudio();
    };
    document.addEventListener('pointerdown', onTap, true);
    return () => document.removeEventListener('pointerdown', onTap, true);
  }, [!!session]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!session || session.phase !== 'end') {
      stopAlarm();
      stopNotifyLoop();
    }
  }, [session]);
  // voltou ao Kemeth: as repetições do aviso param e a notificação sai da tela
  useEffect(() => {
    const onVisible = () => document.visibilityState === 'visible' && stopNotifyLoop(true);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return null;
}

export function FocusBar({ session, onOpen }: { session: FocusSession; onOpen: () => void }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  const left = focusLeft(session);
  const time = `${Math.floor(left / 60000)}:${String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}`;
  return (
    <button className="focus-bar" onClick={onOpen} aria-label={`Voltar ao foco: ${session.title}`}>
      <i aria-hidden="true" className={session.pausedLeft !== null ? 'paused' : ''} />
      <span className="ttl">{session.title}</span>
      <span className="num">{session.phase === 'end' ? 'fim' : session.pausedLeft !== null ? `${time} · pausado` : time}</span>
    </button>
  );
}

