import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Task } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { nextStep, sortTasks, STARTER_ACTIONS } from '../lib/tasks';
import { askNotify, buzz, chime, keepAwake, nextFocusTask, notifyEnd, primeAudio } from '../lib/focus';

/**
 * Modo de foco por tarefa.
 * escolher (se não veio tarefa) → preparar (menor ação, 5 ou 10 min) → contador → fim (+5 / Concluí / Parar)
 * → próxima tarefa possível. Sem mensagens de cobrança: só informação.
 */

type Phase = 'pick' | 'setup' | 'running' | 'end' | 'next';
const MIN = 60_000;

export function Focus({ task: initial }: { task?: Task }) {
  const { close } = useApp();
  const { date: today } = useNow();
  const [taskId, setTaskId] = useState<number | undefined>(initial?.id);
  const task = useLiveQuery(() => (taskId != null ? db.tasks.get(taskId) : undefined), [taskId]);
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const purchases = useLiveQuery(() => db.purchases.toArray(), []) ?? [];
  const projects = useLiveQuery(() => db.projects.toArray(), []) ?? [];

  const [phase, setPhase] = useState<Phase>(initial ? 'setup' : 'pick');
  const [action, setAction] = useState('');
  const [custom, setCustom] = useState('');
  const [total, setTotal] = useState(5 * MIN);
  const [endsAt, setEndsAt] = useState(0);
  const [pausedLeft, setPausedLeft] = useState<number | null>(null);
  const [, tick] = useState(0);
  const [quick, setQuick] = useState<string | null>(null);
  const [next, setNext] = useState<Task | undefined>();
  const logged = useRef(0); // ms desta rodada já somados à tarefa
  const live = useRef({ phase, taskId, total, endsAt, pausedLeft });
  live.current = { phase, taskId, total, endsAt, pausedLeft };

  const step = task ? nextStep(task) : undefined;
  const left = pausedLeft ?? Math.max(0, endsAt - Date.now());

  // a próxima etapa da tarefa já vem escolhida como menor ação
  useEffect(() => {
    if (phase === 'setup') setAction(step?.text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, taskId, step?.id]);

  // contador; ao fim: sino + vibração (tela acesa) ou notificação (tela apagada)
  useEffect(() => {
    if (phase !== 'running' || pausedLeft !== null) return;
    const id = setInterval(() => {
      tick((n) => n + 1);
      if (Date.now() < endsAt) return;
      clearInterval(id);
      void logTime(total);
      setPhase('end');
      if (document.visibilityState === 'visible') {
        chime();
        buzz();
      } else void notifyEnd(task?.title ?? 'Foco');
    }, 250);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, endsAt, pausedLeft]);

  // tela acesa durante o contador (volta a pedir quando o app volta para a frente)
  useEffect(() => {
    if (phase !== 'running') return;
    let lock: Awaited<ReturnType<typeof keepAwake>>;
    const get = () => document.visibilityState === 'visible' && keepAwake().then((l) => (lock = l));
    get();
    document.addEventListener('visibilitychange', get);
    return () => {
      document.removeEventListener('visibilitychange', get);
      void lock?.release().catch(() => {});
    };
  }, [phase]);

  // fechar no meio do contador: o tempo feito fica registrado e a tarefa, em andamento
  useEffect(
    () => () => {
      const c = live.current;
      if (c.phase === 'running' && c.taskId != null) void logTime(c.total - (c.pausedLeft ?? Math.max(0, c.endsAt - Date.now())), c.taskId);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  /** Soma à tarefa o tempo desta rodada que ainda não foi somado. */
  async function logTime(elapsedMs: number, id = taskId) {
    const add = Math.max(0, elapsedMs - logged.current);
    logged.current = Math.max(logged.current, elapsedMs);
    if (id == null || add < 30_000) return;
    const t = await db.tasks.get(id);
    if (t) await db.tasks.update(id, { minutesStarted: (t.minutesStarted ?? 0) + Math.round(add / MIN) });
  }

  async function start(minutes: number, id = taskId) {
    primeAudio(); // precisa do toque para poder tocar o sino depois
    void askNotify();
    const t = id != null ? await db.tasks.get(id) : undefined;
    if (t && !t.done && t.state !== 'and') await db.tasks.update(id!, { state: 'and' });
    logged.current = 0;
    setTotal(minutes * MIN);
    setEndsAt(Date.now() + minutes * MIN);
    setPausedLeft(null);
    setQuick(null);
    setPhase('running');
  }

  async function finishEarly() {
    await logTime(total - left);
    setPausedLeft(0);
    setPhase('end');
  }

  async function concluded() {
    if (taskId == null) return close();
    await db.tasks.update(taskId, { done: true, doneAt: Date.now() });
    const all = await db.tasks.toArray();
    setNext(nextFocusTask(all, purchases, all.find((t) => t.id === taskId), today));
    setPhase('next');
  }

  async function stepDone() {
    if (taskId == null || !task || !step) return;
    await db.tasks.update(taskId, { steps: task.steps.map((s) => (s.id === step.id ? { ...s, done: true } : s)) });
    setPhase('setup');
  }

  /** Tarefa rápida no mesmo projeto e ambiente da atual; o contador começa nela. */
  async function quickStart(minutes: number) {
    const title = (quick ?? '').trim();
    if (!title) return;
    if (phase === 'running') await logTime(total - left);
    const id = (await db.tasks.add({
      title,
      steps: [],
      important: false,
      urgent: false,
      done: false,
      projectId: task?.projectId,
      area: task?.area,
      state: 'and',
      createdAt: Date.now(),
    })) as number;
    setTaskId(id);
    setAction('');
    await start(minutes, id);
  }

  const where = (t?: Task) => [projects.find((p) => p.id === t?.projectId)?.name, t?.area].filter(Boolean).join(' · ');

  const mm = Math.floor(left / MIN);
  const ss = Math.floor((left % MIN) / 1000);
  const R = 116;
  const C = 2 * Math.PI * R;

  const quickBox = (
    <div className="quick-focus">
      {quick === null ? (
        <button className="lk" onClick={() => setQuick('')}><Icon name="plus" size={18} /> Nova tarefa</button>
      ) : (
        <>
          <input
            className="input"
            autoFocus
            value={quick}
            onChange={(e) => setQuick(e.target.value)}
            placeholder="Ex.: Limpar o fogão"
            aria-label="Nova tarefa rápida"
          />
          {where(task) && <div className="muted small">em {where(task)}</div>}
          <div className="dur">
            <button className="btn soft" disabled={!quick.trim()} onClick={() => quickStart(5)}>Começar 5 min</button>
            <button className="btn soft" disabled={!quick.trim()} onClick={() => quickStart(10)}>Começar 10 min</button>
          </div>
        </>
      )}
    </div>
  );

  return (
    <div className="focus-screen focus2" role="dialog" aria-modal="true" aria-label="Foco">
      <div className="inner">
        <div className="topbar">
          <span className="eyebrow">{phase === 'end' ? 'Tempo encerrado' : phase === 'next' ? 'Próxima tarefa' : 'Foco'}</span>
          <button className="icon-btn" onClick={close} aria-label="Fechar"><Icon name="close" /></button>
        </div>

        {phase === 'pick' && (
          <>
            <h2 className="f-title">Qual tarefa?</h2>
            <div className="option-list">
              {sortTasks(tasks.filter((t) => !t.done)).map((t) => (
                <button key={t.id} onClick={() => { setTaskId(t.id); setPhase('setup'); }}>{t.title}</button>
              ))}
            </div>
            {tasks.every((t) => t.done) && <p className="muted">Nenhuma tarefa aberta.</p>}
            {quickBox}
          </>
        )}

        {phase === 'setup' && task && (
          <>
            <div>
              <h2 className="f-title">{task.title}</h2>
              {where(task) && <div className="muted">{where(task)}</div>}
            </div>
            <div>
              <div className="eyebrow">Menor ação</div>
              <div className="chips wrap">
                {step && (
                  <button className="chip" aria-pressed={action === step.text} onClick={() => setAction(action === step.text ? '' : step.text)}>
                    Etapa: {step.text}
                  </button>
                )}
                {STARTER_ACTIONS.slice(0, 3).map((a) => (
                  <button key={a} className="chip" aria-pressed={action === a} onClick={() => setAction(action === a ? '' : a)}>{a}</button>
                ))}
              </div>
              <input
                className="input"
                style={{ marginTop: 8 }}
                placeholder="Ou escreva a sua (opcional)"
                value={custom}
                aria-label="Menor ação"
                onChange={(e) => { setCustom(e.target.value); setAction(e.target.value); }}
              />
            </div>
            <div className="dur big">
              <button className="btn primary" onClick={() => start(5)}>5 min</button>
              <button className="btn primary" onClick={() => start(10)}>10 min</button>
            </div>
            {quickBox}
          </>
        )}

        {(phase === 'running' || phase === 'end') && (
          <>
            <div style={{ textAlign: 'center' }}>
              <h2 className="f-title">{task?.title}</h2>
              {action && action !== task?.title && <div className="f-action">{action}</div>}
            </div>
            <div className={'timer big' + (pausedLeft !== null && phase === 'running' ? ' paused' : '')} aria-live="off">
              <svg width="260" height="260" viewBox="0 0 260 260" aria-hidden="true">
                <circle cx="130" cy="130" r={R} fill="none" stroke="var(--line)" strokeWidth="8" />
                <circle cx="130" cy="130" r={R} fill="none" stroke="var(--gold)" strokeWidth="8" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (left / total)} />
              </svg>
              <div className="t" role="timer" aria-label={`${mm} minutos e ${ss} segundos`}>{mm}:{String(ss).padStart(2, '0')}</div>
            </div>

            {phase === 'running' ? (
              <>
                {pausedLeft === null ? (
                  <button className="btn primary block xl" onClick={() => setPausedLeft(left)}><Icon name="pause" size={22} /> Pausar</button>
                ) : (
                  <button className="btn primary block xl" onClick={() => { setEndsAt(Date.now() + pausedLeft); setPausedLeft(null); }}><Icon name="play" size={22} /> Continuar</button>
                )}
                <div className="links">
                  <button className="lk" onClick={finishEarly}>Encerrar agora</button>
                </div>
                {quickBox}
              </>
            ) : (
              <>
                <div className="end-btns">
                  <button className="btn primary xl" onClick={() => start(5)}>+5 min</button>
                  <button className="btn soft xl" onClick={concluded}><Icon name="check" size={22} /> Concluí</button>
                  <button className="btn xl" onClick={close}>Parar por agora</button>
                </div>
                {step && action === step.text && (
                  <div className="links"><button className="lk" onClick={stepDone}>Só a etapa “{step.text}” está feita</button></div>
                )}
                {quickBox}
              </>
            )}
          </>
        )}

        {phase === 'next' && (
          <>
            {next ? (
              <>
                <div>
                  <h2 className="f-title">{next.title}</h2>
                  {where(next) && <div className="muted">{where(next)}</div>}
                </div>
                <button className="btn primary block xl" onClick={() => { setTaskId(next.id); setPhase('setup'); }}>
                  <Icon name="play" size={22} /> Começar
                </button>
              </>
            ) : (
              <p className="f-action" style={{ margin: 0 }}>Nenhuma outra tarefa pronta agora.</p>
            )}
            <button className="btn block xl" onClick={close}>Voltar para a lista</button>
            {quickBox}
          </>
        )}
      </div>
    </div>
  );
}
