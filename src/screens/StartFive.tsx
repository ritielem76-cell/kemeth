import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Task } from '../db/types';
import { useApp } from '../context';
import { Icon } from '../components/Icon';
import { nextStep, sortTasks, STARTER_ACTIONS } from '../lib/tasks';

/**
 * "Começar por 5 minutos"
 * 1. Escolher a tarefa (se não veio escolhida).
 * 2. Reduzir a uma ação física mínima.
 * 3. Cronômetro de 5 minutos, sem compromisso de continuar.
 * 4. Ao fim: continuar, marcar a etapa ou parar — todas são respostas válidas.
 */

const FIVE_MIN = 5 * 60 * 1000;
type Phase = 'pick' | 'action' | 'running' | 'end';

export function StartFive({ task: initial }: { task?: Task }) {
  const { close } = useApp();
  const tasks = useLiveQuery(() => db.tasks.filter((t) => !t.done).toArray(), []) ?? [];
  const [task, setTask] = useState<Task | undefined>(initial);
  const [phase, setPhase] = useState<Phase>(initial ? 'action' : 'pick');
  const [action, setAction] = useState<string>('');
  const [custom, setCustom] = useState('');
  const [endsAt, setEndsAt] = useState(0);
  const [pausedLeft, setPausedLeft] = useState<number | null>(null);
  const [, tick] = useState(0);
  const [rounds, setRounds] = useState(0);

  // sugestão inicial: a próxima etapa da tarefa, se houver
  const step = task ? nextStep(task) : undefined;
  useEffect(() => {
    if (step && !action) setAction(step.text);
  }, [step, action]);

  const left = pausedLeft ?? Math.max(0, endsAt - Date.now());

  useEffect(() => {
    if (phase !== 'running' || pausedLeft !== null) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
      if (Date.now() >= endsAt) {
        setPhase('end');
        navigator.vibrate?.([200, 100, 200]);
      }
    }, 250);
    return () => clearInterval(id);
  }, [phase, endsAt, pausedLeft]);

  // mantém a tela acesa durante o cronômetro, quando o aparelho permite
  useEffect(() => {
    if (phase !== 'running') return;
    let lock: { release: () => Promise<void> } | undefined;
    (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<typeof lock> } }).wakeLock
      ?.request('screen')
      .then((l) => (lock = l))
      .catch(() => {});
    return () => void lock?.release().catch(() => {});
  }, [phase]);

  function start() {
    setEndsAt(Date.now() + FIVE_MIN);
    setPausedLeft(null);
    setPhase('running');
  }

  async function recordMinutes() {
    if (!task?.id) return;
    const t = await db.tasks.get(task.id);
    await db.tasks.update(task.id, { minutesStarted: (t?.minutesStarted ?? 0) + 5 });
  }

  async function finishRound(next: 'again' | 'stepDone' | 'stop') {
    setRounds((r) => r + 1);
    await recordMinutes();
    if (next === 'stepDone' && task?.id && step) {
      const t = await db.tasks.get(task.id);
      if (t) {
        const steps = t.steps.map((s) => (s.id === step.id ? { ...s, done: true } : s));
        await db.tasks.update(task.id, { steps });
        const updated = { ...t, steps };
        setTask(updated);
        const ns = nextStep(updated);
        setAction(ns?.text ?? '');
        setPhase('action');
        return;
      }
    }
    if (next === 'again') return start();
    close();
  }

  const mm = Math.floor(left / 60000);
  const ss = Math.floor((left % 60000) / 1000);
  const progress = 1 - left / FIVE_MIN;
  const R = 108;
  const C = 2 * Math.PI * R;

  return (
    <div className="focus-screen" role="dialog" aria-modal="true" aria-label="Começar por 5 minutos">
      <div className="inner">
        <div className="screen-head" style={{ padding: 0 }}>
          <div>
            <div className="eyebrow">Começar por 5 minutos</div>
            {task && <div className="small muted">{task.title}</div>}
          </div>
          <button className="icon-btn" onClick={close} aria-label="Fechar"><Icon name="close" /></button>
        </div>

        {phase === 'pick' && (
          <>
            <h2>Em qual tarefa você quer dar o primeiro passo?</h2>
            {tasks.length === 0 && <p className="muted">Não há tarefas abertas. Crie uma pelo botão “+”.</p>}
            <div className="option-list">
              {sortTasks(tasks).map((t) => (
                <button key={t.id} onClick={() => { setTask(t); setAction(''); setPhase('action'); }}>{t.title}</button>
              ))}
            </div>
          </>
        )}

        {phase === 'action' && task && (
          <>
            <h2>Qual é a menor ação possível para começar?</h2>
            <p className="muted" style={{ margin: 0 }}>Só isso. Depois de 5 minutos você decide se continua.</p>
            <div className="option-list">
              {step && (
                <button aria-pressed={action === step.text} onClick={() => setAction(step.text)}>
                  Próxima etapa: {step.text}
                </button>
              )}
              {STARTER_ACTIONS.map((a) => (
                <button key={a} aria-pressed={action === a} onClick={() => setAction(a)}>{a}</button>
              ))}
            </div>
            <input
              className="input"
              placeholder="Ou escreva a sua"
              value={custom}
              aria-label="Ação personalizada"
              onChange={(e) => { setCustom(e.target.value); setAction(e.target.value); }}
            />
            <div className="spacer" />
            <button className="btn primary block" disabled={!action.trim()} onClick={start}>
              <Icon name="play" size={20} /> Começar 5 minutos
            </button>
          </>
        )}

        {(phase === 'running' || phase === 'end') && (
          <>
            <h2>{phase === 'running' ? 'Agora, só isto:' : 'Cinco minutos feitos.'}</h2>
            <div className="card" style={{ fontWeight: 700 }}>{action}</div>
            <div className="timer" aria-live="off">
              <svg width="240" height="240" viewBox="0 0 240 240" aria-hidden="true">
                <circle cx="120" cy="120" r={R} fill="none" stroke="var(--line)" strokeWidth="10" />
                <circle cx="120" cy="120" r={R} fill="none" stroke="var(--gold)" strokeWidth="10" strokeLinecap="round"
                  strokeDasharray={C} strokeDashoffset={C * (1 - progress)} />
              </svg>
              <div className="t" role="timer">{mm}:{String(ss).padStart(2, '0')}</div>
            </div>
            {phase === 'running' ? (
              <div className="btn-row">
                {pausedLeft === null ? (
                  <button className="btn" onClick={() => setPausedLeft(left)}><Icon name="pause" size={20} /> Pausar</button>
                ) : (
                  <button className="btn primary" onClick={() => { setEndsAt(Date.now() + pausedLeft); setPausedLeft(null); }}>
                    <Icon name="play" size={20} /> Retomar
                  </button>
                )}
                <button className="btn" onClick={() => { setPhase('end'); setPausedLeft(0); }}>Encerrar agora</button>
              </div>
            ) : (
              <>
                <p className="muted" style={{ margin: 0 }}>
                  {rounds > 0 ? `Rodadas anteriores: ${rounds}. ` : ''}Parar aqui também é um resultado: a tarefa já começou.
                </p>
                <div className="option-list">
                  <button onClick={() => finishRound('again')}>Continuar mais 5 minutos</button>
                  {step && action === step.text && <button onClick={() => finishRound('stepDone')}>Concluí esta etapa</button>}
                  <button onClick={() => finishRound('stop')}>Parar por agora</button>
                </div>
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
