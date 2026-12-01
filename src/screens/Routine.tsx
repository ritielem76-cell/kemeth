import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { BLOCK_KIND_LABEL, type ISODate } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Check, Segmented } from '../components/ui';
import { addDays, durationMinutes, formatLongDate, parseISODate, weekday, WEEKDAYS_SHORT } from '../lib/dates';
import { occurrencesOn, type Occurrence } from '../lib/routine';
import { setBlockStatus } from '../lib/actions';

/** Segunda-feira da semana de uma data. */
function weekStart(d: ISODate): ISODate {
  const dow = weekday(d);
  return addDays(d, dow === 0 ? -6 : 1 - dow);
}

export function Routine() {
  const { open } = useApp();
  const { date: today } = useNow();
  const [selected, setSelected] = useState(today);
  const [view, setView] = useState<'day' | 'week'>('day');
  const blocks = useLiveQuery(() => db.blocks.toArray(), []);
  const monday = weekStart(selected);
  const days = Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  const logs = useLiveQuery(() => db.logs.where('date').between(days[0], days[6], true, true).toArray(), [monday]);
  const settings = useLiveQuery(() => db.settings.get('main'), []);

  if (!blocks || !logs) return null;

  const OccRow = ({ o }: { o: Occurrence }) => (
    <div className={'row' + (o.status ? ' done' : '')}>
      <span className={'kind-bar ' + (o.block.flexible ? 'flex' : 'fixed')} aria-hidden="true" />
      <span className="time">{o.block.start}</span>
      <button className="row-btn" onClick={() => open({ kind: 'occurrence', occ: o })}>
        <div className="grow">
          <div className="title">{o.block.title}</div>
          <div className="meta">
            até {o.block.end} · {BLOCK_KIND_LABEL[o.block.kind]}
            {o.block.flexible && ' · flexível'}
            {o.status === 'skipped' && ' · não vai acontecer'}
          </div>
        </div>
      </button>
      <Check
        on={o.status === 'done'}
        label={`Marcar ${o.block.title} como feito`}
        onToggle={() => setBlockStatus(db, o.block.id!, o.date, o.status === 'done' ? null : 'done')}
      />
    </div>
  );

  const dayOcc = occurrencesOn(blocks, logs, selected);
  const sleepHours =
    settings?.sleepTime && settings?.wakeTime ? durationMinutes(settings.sleepTime, settings.wakeTime) / 60 : null;

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Rotina</h1>
          <div className="sub">
            <span className="kind-bar fixed" style={{ display: 'inline-block', height: 12, verticalAlign: 'middle', marginRight: 6 }} />fixo
            <span className="kind-bar flex" style={{ display: 'inline-block', height: 12, verticalAlign: 'middle', margin: '0 6px 0 14px' }} />flexível
          </div>
        </div>
        <button className="btn primary small" onClick={() => open({ kind: 'block', date: selected })}>
          <Icon name="plus" size={20} /> Bloco
        </button>
      </header>

      <button className="card" style={{ textAlign: 'left', display: 'flex', alignItems: 'center', gap: 14 }} onClick={() => open({ kind: 'settings' })}>
        <Icon name="moon" />
        <div className="grow" style={{ flex: 1 }}>
          {settings?.wakeTime || settings?.sleepTime ? (
            <>
              <div style={{ fontWeight: 700 }}>
                Acordar {settings.wakeTime ?? '—'} · Dormir {settings.sleepTime ?? '—'}
              </div>
              {sleepHours !== null && <div className="meta muted small">{sleepHours.toLocaleString('pt-BR')} h de sono planejadas</div>}
            </>
          ) : (
            <div className="muted">Definir horários de acordar e dormir</div>
          )}
        </div>
        <Icon name="right" size={20} />
      </button>

      <Segmented label="Visualização" value={view} onChange={setView} options={[{ value: 'day', label: 'Dia' }, { value: 'week', label: 'Semana' }]} />

      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
        <button className="icon-btn" aria-label="Semana anterior" onClick={() => setSelected(addDays(selected, -7))}><Icon name="left" /></button>
        <div className="week-strip" style={{ flex: 1 }}>
          {days.map((d) => (
            <button
              key={d}
              aria-pressed={view === 'day' && d === selected}
              className={d === today ? 'is-today' : ''}
              onClick={() => { setSelected(d); setView('day'); }}
              aria-label={formatLongDate(d)}
            >
              {WEEKDAYS_SHORT[weekday(d)]}
              <span className="d">{parseISODate(d).getDate()}</span>
            </button>
          ))}
        </div>
        <button className="icon-btn" aria-label="Próxima semana" onClick={() => setSelected(addDays(selected, 7))}><Icon name="right" /></button>
      </div>
      {selected !== today && (
        <button className="btn ghost small" style={{ alignSelf: 'flex-start' }} onClick={() => setSelected(today)}>Voltar para hoje</button>
      )}

      {view === 'day' ? (
        <section className="card">
          <h2 className="date-title">{formatLongDate(selected)}</h2>
          {dayOcc.length ? (
            <div className="list">{dayOcc.map((o) => <OccRow key={o.block.id} o={o} />)}</div>
          ) : (
            <div className="empty">
              <p>Nada planejado para este dia.</p>
              {blocks.length === 0 && (
                <p className="small">
                  Comece pelo que é fixo, como trabalho e faculdade. Depois acrescente o flexível: estudo, exercício, descanso.
                </p>
              )}
              <button className="btn soft" onClick={() => open({ kind: 'block', date: selected })}>Adicionar bloco</button>
            </div>
          )}
        </section>
      ) : (
        days.map((d) => {
          const occ = occurrencesOn(blocks, logs, d);
          return (
            <section key={d} className="card" style={{ padding: '12px 18px' }}>
              <button className="row-btn" style={{ minHeight: 36 }} onClick={() => { setSelected(d); setView('day'); }}>
                <h2 className="date-title" style={{ margin: 0, fontSize: 16, color: d === today ? 'var(--gold)' : undefined }}>
                  {formatLongDate(d)}
                </h2>
              </button>
              {occ.length ? (
                <div className="list">{occ.map((o) => <OccRow key={o.block.id} o={o} />)}</div>
              ) : (
                <div className="muted small">Livre</div>
              )}
            </section>
          );
        })
      )}
    </div>
  );
}
