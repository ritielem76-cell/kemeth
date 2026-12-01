import { useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Task } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Check, Segmented, useToast } from '../components/ui';
import { canAddFocus, MAX_DAILY_FOCUS, quadrant, QUADRANT_LABEL, sortTasks, stepProgress, type Quadrant } from '../lib/tasks';
import { formatShortDate } from '../lib/dates';

export function Tasks() {
  const { open } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const tasks = useLiveQuery(() => db.tasks.toArray(), []);
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const [quick, setQuick] = useState('');

  if (!tasks) return null;
  const openTasks = sortTasks(tasks.filter((t) => !t.done));
  const done = tasks.filter((t) => t.done).sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));

  async function addQuick(e: FormEvent) {
    e.preventDefault();
    const title = quick.trim();
    if (!title) return;
    // limpa o campo antes de gravar, para não apagar o que for digitado em seguida
    setQuick('');
    await db.tasks.add({ title, steps: [], important: false, urgent: false, done: false, createdAt: Date.now() });
  }

  function toggleFocus(t: Task) {
    if (t.focusDate === date) return db.tasks.update(t.id!, { focusDate: undefined });
    if (!canAddFocus(tasks!, date)) return toast({ text: `Hoje já tem ${MAX_DAILY_FOCUS} prioridades. Tire uma para incluir outra.` });
    return db.tasks.update(t.id!, { focusDate: date });
  }

  const Row = ({ t }: { t: Task }) => {
    const p = stepProgress(t);
    const isFocus = t.focusDate === date;
    return (
      <div className={'row' + (t.done ? ' done' : '')}>
        <Check
          on={t.done}
          label={`Concluir ${t.title}`}
          onToggle={() => db.tasks.update(t.id!, { done: !t.done, doneAt: t.done ? undefined : Date.now() })}
        />
        <button className="row-btn" onClick={() => open({ kind: 'task', task: t })}>
          <div className="grow">
            <div className="title">{t.title}</div>
            {(p.total > 0 || t.dueDate || t.important || t.urgent) && (
              <div className="meta">
                {t.important && <span className="tag accent">Importante</span>}
                {t.urgent && <span className="tag attention">Urgente</span>}
                {t.dueDate && <span>prazo {formatShortDate(t.dueDate)} </span>}
                {p.total > 0 && <span>· {p.done}/{p.total} etapas</span>}
              </div>
            )}
          </div>
        </button>
        {!t.done && (
          <button
            className={'icon-btn' + (isFocus ? ' on' : '')}
            aria-pressed={isFocus}
            aria-label={isFocus ? 'Tirar das prioridades de hoje' : 'Marcar como prioridade de hoje'}
            onClick={() => toggleFocus(t)}
          >
            <Icon name="star" filled={isFocus} />
          </button>
        )}
      </div>
    );
  };

  const quadrants: Quadrant[] = ['do', 'plan', 'delegate', 'later'];

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Tarefas</h1>
          <div className="sub">A estrela marca as prioridades de hoje (até {MAX_DAILY_FOCUS}).</div>
        </div>
      </header>

      <form className="quick-add" onSubmit={addQuick}>
        <input className="input" placeholder="Anotar tarefa rápida…" value={quick} onChange={(e) => setQuick(e.target.value)} aria-label="Nova tarefa rápida" />
        <button className="btn primary" type="submit" aria-label="Adicionar"><Icon name="plus" /></button>
      </form>

      <Segmented
        label="Visualização"
        value={view}
        onChange={setView}
        options={[{ value: 'list', label: 'Lista' }, { value: 'matrix', label: 'Por urgência' }]}
      />

      {openTasks.length === 0 && (
        <div className="card empty">
          <p>Nenhuma tarefa aberta. Anote acima o que está na sua cabeça; organizar vem depois.</p>
        </div>
      )}

      {view === 'list' && openTasks.length > 0 && (
        <div className="card list">{openTasks.map((t) => <Row key={t.id} t={t} />)}</div>
      )}

      {view === 'matrix' &&
        quadrants.map((q) => {
          const items = openTasks.filter((t) => quadrant(t) === q);
          if (!items.length) return null;
          return (
            <section key={q} className="card">
              <div className="eyebrow">{QUADRANT_LABEL[q].hint}</div>
              <h2>{QUADRANT_LABEL[q].title}</h2>
              <div className="list">{items.map((t) => <Row key={t.id} t={t} />)}</div>
            </section>
          );
        })}

      {done.length > 0 && (
        <details className="card" style={{ paddingTop: 4, paddingBottom: 4 }}>
          <summary>Concluídas ({done.length})</summary>
          <div className="list">{done.slice(0, 30).map((t) => <Row key={t.id} t={t} />)}</div>
          {done.length > 0 && (
            <button
              className="btn ghost small"
              style={{ margin: '4px 0 8px -10px' }}
              onClick={async () => {
                const copy = [...done];
                await db.tasks.bulkDelete(copy.map((t) => t.id!));
                toast({ text: `${copy.length} concluídas removidas.`, undo: () => db.tasks.bulkAdd(copy) });
              }}
            >
              Limpar concluídas
            </button>
          )}
        </details>
      )}
    </div>
  );
}
