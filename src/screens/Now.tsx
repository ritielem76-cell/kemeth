import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { occurrencesOn } from '../lib/routine';
import { suggestNow, type Energy } from '../lib/now';
import { motionReduced } from '../lib/fx';

/** Último check-in (energia e tempo), para o resumo de "Conversar com Claude". */
export const lastCheckin: { energy: Energy; minutes: number } = { energy: 'mid', minutes: 30 };

const ENERGY: [Energy, string][] = [['low', 'Baixa'], ['mid', 'Média'], ['high', 'Alta']];
const TIMES: [number, string][] = [[15, '15 min'], [30, '30 min'], [60, '1 h'], [120, '2 h+']];

/**
 * "O que faço agora?" — uma única ação, com duração e motivo.
 * Funciona offline, pelas regras de lib/now.ts. O painel nasce do botão de cristal.
 */
export function NowSheet() {
  const { open, close } = useApp();
  const { date, time } = useNow();
  const [energy, setEnergy] = useState<Energy>(lastCheckin.energy);
  const [minutes, setMinutes] = useState(lastCheckin.minutes);
  const [idx, setIdx] = useState(0);
  const [swapping, setSwapping] = useState(false);
  const sheet = useRef<HTMLDivElement>(null);
  const scrim = useRef<HTMLDivElement>(null);

  const tasks = useLiveQuery(() => db.tasks.toArray(), []);
  const purchases = useLiveQuery(() => db.purchases.toArray(), []);
  const blocks = useLiveQuery(() => db.blocks.toArray(), []);
  const logs = useLiveQuery(() => db.logs.where('date').equals(date).toArray(), [date]);
  const bills = useLiveQuery(() => db.bills.toArray(), []);

  // o painel se forma a partir do botão de cristal
  const clipFromCrystal = () => {
    const c = document.getElementById('crystal')?.getBoundingClientRect();
    const s = sheet.current?.getBoundingClientRect();
    if (!c || !s) return null;
    return `inset(${c.top - s.top}px ${s.right - c.right}px ${s.bottom - c.bottom}px ${c.left - s.left}px round 24px)`;
  };
  useLayoutEffect(() => {
    if (motionReduced()) return;
    const from = clipFromCrystal();
    if (!from) return;
    sheet.current!.animate([{ clipPath: from }, { clipPath: 'inset(0px 0px 0px 0px round 24px 24px 0px 0px)' }], { duration: 480, easing: 'cubic-bezier(.2,.8,.2,1)' });
    scrim.current!.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
  }, []);

  function dismiss(then?: () => void) {
    const done = () => (then ? then() : close());
    const from = clipFromCrystal();
    if (motionReduced() || !from || then) return done();
    scrim.current!.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
    sheet.current!.animate([{ clipPath: 'inset(0px 0px 0px 0px round 24px 24px 0px 0px)' }, { clipPath: from }], { duration: 380, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }).onfinish = done;
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && dismiss();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  useEffect(() => {
    lastCheckin.energy = energy;
    lastCheckin.minutes = minutes;
  }, [energy, minutes]);

  const ready = tasks && purchases && blocks && logs && bills;
  const res = ready
    ? suggestNow({ date, time, energy, available: minutes, tasks, purchases, occ: occurrencesOn(blocks, logs, date), bills })
    : null;
  const list = res?.list ?? [];
  const s = list.length ? list[idx % list.length] : undefined;

  // a sugestão se desfaz e outra se forma no mesmo lugar
  function change(fn: () => void) {
    if (motionReduced()) return fn();
    setSwapping(true);
    setTimeout(() => {
      fn();
      setSwapping(false);
    }, 190);
  }

  function act() {
    if (!s) return;
    if (s.bill) return dismiss(() => open({ kind: 'pay', bill: s.bill! }));
    if (s.key === 'pick') return dismiss(() => open({ kind: 'focusPicker' }));
    if (s.key === 'doubt' && s.task) return dismiss(() => open({ kind: 'task', task: s.task }));
    if (s.key === 'rest') return dismiss(() => open({ kind: 'capture' }));
    if (s.task) return dismiss(() => open({ kind: 'start5', task: s.task }));
    dismiss();
  }
  const actLabel = !s
    ? ''
    : s.bill
      ? 'Pagar agora'
      : s.key === 'pick'
        ? 'Escolher prioridades'
        : s.key === 'doubt'
          ? 'Confirmar agora'
          : s.key === 'rest'
            ? 'Contar o que está na cabeça'
            : s.task
              ? 'Começar por 5 minutos'
              : 'Entendi';

  return (
    <div className="overlay" ref={scrim} onClick={(e) => e.target === e.currentTarget && dismiss()}>
      <div className="sheet morph now" role="dialog" aria-modal="true" aria-label="O que faço agora?" ref={sheet}>
        <div className="sheet-grip" />
        <div className="sheet-head">
          <h2>O que faço agora?</h2>
          <button className="icon-btn" onClick={() => dismiss()} aria-label="Fechar">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="form" style={{ gap: 14 }}>
          <div className="opts" role="group" aria-label="Energia">
            <span>Energia</span>
            {ENERGY.map(([v, l]) => (
              <button key={v} type="button" className="chip" aria-pressed={energy === v} onClick={() => change(() => { setEnergy(v); setIdx(0); })}>{l}</button>
            ))}
          </div>
          <div className="opts" role="group" aria-label="Tempo livre">
            <span>Tempo</span>
            {TIMES.map(([v, l]) => (
              <button key={v} type="button" className="chip" aria-pressed={minutes === v} onClick={() => change(() => { setMinutes(v); setIdx(0); })}>{l}</button>
            ))}
          </div>

          <div className={'suggestion' + (swapping ? ' out' : '')} aria-live="polite">
            {s && (
              <>
                <div className="big">{s.title}</div>
                <div className="muted small" style={{ marginTop: 8 }}>Cerca de {s.minutes} min</div>
                <div className="muted small" style={{ marginTop: 4 }}>Por quê: {lower(s.why)}</div>
                {energy !== 'high' && s.fallback && <div className="muted small" style={{ marginTop: 10 }}>Se a energia cair: {lower(s.fallback)}</div>}
              </>
            )}
          </div>

          {s && <button className="btn primary block" onClick={act}>{actLabel}</button>}
          <div className="links">
            {list.length > 1 && <button className="lk" onClick={() => change(() => setIdx((i) => i + 1))}>Outra sugestão</button>}
            <button className="lk" onClick={() => dismiss(() => open({ kind: 'reorganize' }))}>Reorganizar meu dia</button>
            <button className="lk" onClick={() => dismiss(() => open({ kind: 'capture', mode: 'context' }))}>Conversar com Claude</button>
          </div>
        </div>
      </div>
    </div>
  );
}

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
