import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { FocusSession, Task } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { nextStep, sortTasks, STARTER_ACTIONS } from '../lib/tasks';
import { askNotify, nextFocusTask, notifyPermission, primeAudio } from '../lib/focus';
import { focusLeft, logFocusTime, saveFocus } from '../lib/focusSession';

/**
 * Modo de foco por tarefa.
 * escolher (se não veio tarefa) → preparar (menor ação, 5 ou 10 min) → contador → fim (+5 / Concluí / Parar)
 * → próxima tarefa possível. Sem mensagens de cobrança: só informação.
 *
 * O contador mora no banco (settings.focus), com o horário exato do fim: fechar esta tela, trocar
 * de app ou recarregar não o apaga. O aviso de fim é dado pelo FocusWatcher (App.tsx).
 */

type View = 'pick' | 'setup' | 'timer' | 'next';
const MIN = 60_000;
const SHORTCUTS = [15, 20, 30, 45, 60];
const MAX_MIN = 240;

export function Focus({ task: initial }: { task?: Task }) {
  const { close } = useApp();
  const { date: today } = useNow();
  const settings = useLiveQuery(() => db.settings.get('main'), []);
  const session = settings?.focus;
  const [taskId, setTaskId] = useState<number | undefined>(initial?.id);
  const task = useLiveQuery(() => (taskId != null ? db.tasks.get(taskId) : undefined), [taskId]);
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const purchases = useLiveQuery(() => db.purchases.toArray(), []) ?? [];
  const projects = useLiveQuery(() => db.projects.toArray(), []) ?? [];

  const [view, setView] = useState<View | null>(null);
  const [action, setAction] = useState('');
  const [custom, setCustom] = useState('');
  const [quick, setQuick] = useState<string | null>(null);
  const [next, setNext] = useState<Task | undefined>();
  const [other, setOther] = useState(false);
  const [mins, setMins] = useState('');
  const [, tick] = useState(0);

  // ao abrir: um foco em andamento é retomado; pedir outra tarefa encerra o anterior (o tempo fica registrado)
  useEffect(() => {
    if (view !== null || settings === undefined) return;
    if (session && (!initial || initial.id === session.taskId)) {
      setTaskId(session.taskId);
      setAction(session.action);
      setView('timer');
    } else {
      if (session) void logFocusTime(session, session.total - focusLeft(session)).then(() => saveFocus(undefined));
      setView(initial ? 'setup' : 'pick');
    }
  }, [settings, session, initial, view]);

  const step = task ? nextStep(task) : undefined;
  useEffect(() => {
    if (view === 'setup') setAction(step?.text ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, taskId, step?.id]);

  // só redesenha o contador; o fim é tratado pelo FocusWatcher
  useEffect(() => {
    if (view !== 'timer') return;
    const id = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(id);
  }, [view]);

  async function start(minutes: number, id = taskId, act = action) {
    primeAudio(); // o toque libera o alarme para o fim
    void askNotify();
    const t = id != null ? await db.tasks.get(id) : undefined;
    if (t && !t.done && t.state !== 'and') await db.tasks.update(id!, { state: 'and' });
    await saveFocus({ taskId: id, title: t?.title ?? 'Foco', action: act, total: minutes * MIN, endsAt: Date.now() + minutes * MIN, pausedLeft: null, phase: 'running', logged: 0 });
    setQuick(null);
    setOther(false);
    setView('timer');
  }

  const s = session;
  const left = s ? focusLeft(s) : 0;
  const patch = (p: Partial<FocusSession>) => s && saveFocus({ ...s, ...p });

  async function finishEarly() {
    if (!s) return;
    const logged = await logFocusTime(s, s.total - left);
    await patch({ phase: 'end', pausedLeft: 0, logged, alerted: true });
  }

  async function stopForNow() {
    if (s?.phase === 'running') await logFocusTime(s, s.total - left);
    await saveFocus(undefined);
    close();
  }

  async function concluded() {
    await saveFocus(undefined);
    if (taskId == null) return close();
    await db.tasks.update(taskId, { done: true, doneAt: Date.now() });
    const all = await db.tasks.toArray();
    setNext(nextFocusTask(all, purchases, all.find((t) => t.id === taskId), today));
    setView('next');
  }

  async function stepDone() {
    if (taskId == null || !task || !step) return;
    await db.tasks.update(taskId, { steps: task.steps.map((x) => (x.id === step.id ? { ...x, done: true } : x)) });
    await saveFocus(undefined);
    setView('setup');
  }

  /** Tarefa rápida no mesmo projeto e ambiente da atual; o contador começa nela. */
  async function quickStart(minutes: number) {
    const title = (quick ?? '').trim();
    if (!title) return;
    if (s?.phase === 'running') await logFocusTime(s, s.total - left);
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
    await start(minutes, id, '');
  }

  // fechar no meio do contador não para o tempo (a faixa de foco mostra); fechar no fim = parar por agora
  const onClose = () => (s?.phase === 'end' ? stopForNow() : close());

  const validMins = /^\d+$/.test(mins) && Number(mins) >= 1 && Number(mins) <= MAX_MIN;
  const blocked = notifyPermission() === 'bloqueada';

  const where = (t?: Task) => [projects.find((p) => p.id === t?.projectId)?.name, t?.area].filter(Boolean).join(' · ');

  const mm = Math.floor(left / MIN);
  const ss = Math.floor((left % MIN) / 1000);
  const R = 116;
  const C = 2 * Math.PI * R;
  const shown = view === 'timer' && !s ? 'setup' : view; // o foco pode ter sido parado por fora

  const quickBox = (
    <div className="quick-focus">
      {quick === null ? (
        <button className="lk" onClick={() => setQuick('')}><Icon name="plus" size={18} /> Nova tarefa</button>
      ) : (
        <>
          <input className="input" autoFocus value={quick} onChange={(e) => setQuick(e.target.value)} placeholder="Ex.: Limpar o fogão" aria-label="Nova tarefa rápida" />
          {where(task) && <div className="muted small">em {where(task)}</div>}
          <div className="dur">
            <button className="btn soft" disabled={!quick.trim()} onClick={() => quickStart(5)}>Começar 5 min</button>
            <button className="btn soft" disabled={!quick.trim()} onClick={() => quickStart(10)}>Começar 10 min</button>
          </div>
        </>
      )}
    </div>
  );

  if (shown === null) return null;

  return (
    <div className="focus-screen focus2" role="dialog" aria-modal="true" aria-label="Foco">
      <div className="inner">
        <div className="topbar">
          <span className="eyebrow">{shown === 'timer' && s?.phase === 'end' ? 'Tempo encerrado' : shown === 'next' ? 'Próxima tarefa' : 'Foco'}</span>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar"><Icon name="close" /></button>
        </div>

        {shown === 'pick' && (
          <>
            <h2 className="f-title">Qual tarefa?</h2>
            <div className="option-list">
              {sortTasks(tasks.filter((t) => !t.done)).map((t) => (
                <button key={t.id} onClick={() => { setTaskId(t.id); setView('setup'); }}>{t.title}</button>
              ))}
            </div>
            {tasks.every((t) => t.done) && <p className="muted">Nenhuma tarefa aberta.</p>}
            {quickBox}
          </>
        )}

        {shown === 'setup' && task && (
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
            {other ? (
              <div className="other-time" role="group" aria-label="Outro tempo">
                <div className="eyebrow">Outro tempo</div>
                <div className="grid">
                  {SHORTCUTS.map((m) => (
                    <button key={m} className="btn primary" onClick={() => start(m)}>{m} min</button>
                  ))}
                  <button className="btn" onClick={() => setOther(false)}>Voltar</button>
                </div>
                <div className="row">
                  <input
                    className="input"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={MAX_MIN}
                    placeholder="min"
                    aria-label="Minutos"
                    value={mins}
                    onChange={(e) => setMins(e.target.value.replace(/\D/g, '').slice(0, 3))}
                  />
                  <button className="btn primary" disabled={!validMins} onClick={() => start(Number(mins))}>
                    {validMins ? `Começar ${Number(mins)} min` : 'Começar'}
                  </button>
                </div>
                {mins !== '' && !validMins && <div className="muted small">De 1 a {MAX_MIN} minutos.</div>}
              </div>
            ) : (
              <div className="dur big">
                <button className="btn primary" onClick={() => start(5)}>5 min</button>
                <button className="btn primary" onClick={() => start(10)}>10 min</button>
                <button className="btn soft wide" onClick={() => setOther(true)}>Outro tempo</button>
              </div>
            )}
            {blocked && <p className="notice-block small">Notificações bloqueadas: fora do app não haverá aviso. Veja Ajustes → Aviso do foco.</p>}
            {quickBox}
          </>
        )}

        {shown === 'timer' && s && (
          <>
            <div style={{ textAlign: 'center' }}>
              <h2 className="f-title">{task?.title ?? s.title}</h2>
              {s.action && s.action !== (task?.title ?? s.title) && <div className="f-action">{s.action}</div>}
            </div>
            <div className={'timer big' + (s.pausedLeft !== null && s.phase === 'running' ? ' paused' : '')} aria-live="off">
              <svg width="260" height="260" viewBox="0 0 260 260" aria-hidden="true">
                <circle cx="130" cy="130" r={R} fill="none" stroke="var(--line)" strokeWidth="8" />
                <circle cx="130" cy="130" r={R} fill="none" stroke="var(--gold)" strokeWidth="8" strokeLinecap="round" strokeDasharray={C} strokeDashoffset={C * (left / s.total)} />
              </svg>
              <div className="t" role="timer" aria-label={`${mm} minutos e ${ss} segundos`}>{mm}:{String(ss).padStart(2, '0')}</div>
            </div>

            {s.phase === 'running' ? (
              <>
                {s.pausedLeft === null ? (
                  <button className="btn primary block xl" onClick={() => patch({ pausedLeft: left })}><Icon name="pause" size={22} /> Pausar</button>
                ) : (
                  <button className="btn primary block xl" onClick={() => { primeAudio(); patch({ endsAt: Date.now() + s.pausedLeft!, pausedLeft: null }); }}>
                    <Icon name="play" size={22} /> Continuar
                  </button>
                )}
                <div className="links">
                  <button className="lk" onClick={finishEarly}>Encerrar agora</button>
                </div>
                {quickBox}
              </>
            ) : (
              <>
                {s.endedAt && Date.now() - s.endedAt > 90_000 && (
                  <div className="f-action" style={{ textAlign: 'center', marginTop: -8 }}>
                    Terminou às {new Date(s.endedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </div>
                )}
                <div className="end-btns">
                  <button className="btn primary xl" onClick={() => start(5, taskId, s.action)}>+5 min</button>
                  <button className="btn soft xl" onClick={concluded}><Icon name="check" size={22} /> Concluí</button>
                  <button className="btn xl" onClick={stopForNow}>Parar por agora</button>
                </div>
                {step && s.action === step.text && (
                  <div className="links"><button className="lk" onClick={stepDone}>Só a etapa “{step.text}” está feita</button></div>
                )}
                {quickBox}
              </>
            )}
          </>
        )}

        {shown === 'next' && (
          <>
            {next ? (
              <>
                <div>
                  <h2 className="f-title">{next.title}</h2>
                  {where(next) && <div className="muted">{where(next)}</div>}
                </div>
                <button className="btn primary block xl" onClick={() => { setTaskId(next.id); setView('setup'); }}>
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
