import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Check } from '../components/ui';
import { formatLongDate, formatShortDate, relativeDue } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { monthSummary, upcomingBills } from '../lib/finance';
import { dayLoad, nextOccurrence, occurrencesOn } from '../lib/routine';
import { focusTasks, MAX_DAILY_FOCUS, nextStep } from '../lib/tasks';
import { setBlockStatus } from '../lib/actions';

const LOAD_TEXT = { leve: 'Dia leve', moderado: 'Dia moderado', cheio: 'Dia cheio' } as const;
const BACKUP_REMINDER_DAYS = 14;

export function Home() {
  const { open, go } = useApp();
  const { date, time } = useNow();

  const tasks = useLiveQuery(() => db.tasks.toArray(), []);
  const blocks = useLiveQuery(() => db.blocks.toArray(), []);
  const logs = useLiveQuery(() => db.logs.where('date').equals(date).toArray(), [date]);
  const txs = useLiveQuery(() => db.transactions.toArray(), []);
  const bills = useLiveQuery(() => db.bills.toArray(), []);
  const settings = useLiveQuery(() => db.settings.get('main'), []);

  if (!tasks || !blocks || !logs || !txs || !bills) return null;

  const focus = focusTasks(tasks, date);
  const openFocus = focus.filter((t) => !t.done);
  const leftover = tasks.filter((t) => !t.done && t.focusDate && t.focusDate < date);
  const occ = occurrencesOn(blocks, logs, date);
  const next = nextOccurrence(occ, time);
  const load = dayLoad(occ, openFocus.length);
  const summary = monthSummary(txs, bills, date);
  const soon = upcomingBills(bills, date, 7);
  const urgentBills = soon.filter((b) => b.dueDate <= date);
  const hasFinance = txs.length > 0 || bills.length > 0;

  // Lembrete de backup: só depois de uma semana de uso, e no máximo a cada 14 dias.
  const firstUse = Math.min(...[...tasks, ...blocks, ...txs, ...bills].map((x) => x.createdAt));
  const usedForAWeek = Number.isFinite(firstUse) && Date.now() - firstUse > 7 * 86_400_000;
  const backupDue =
    usedForAWeek &&
    (!settings?.lastBackupAt || Date.now() - settings.lastBackupAt > BACKUP_REMINDER_DAYS * 86_400_000);
  const [weekdayName, dayAndMonth] = formatLongDate(date).split(', ');

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1 className="date-title">{weekdayName}</h1>
          <div className="sub" style={{ fontSize: 17, color: 'var(--text)' }}>{dayAndMonth}</div>
          <div className="sub">
            <span className="load-dots" aria-hidden="true">
              <i className="on" />
              <i className={load.load !== 'leve' ? 'on' : ''} />
              <i className={load.load === 'cheio' ? 'on' : ''} />
            </span>
            {LOAD_TEXT[load.load]}
            {settings?.sleepTime && <> · dormir às {settings.sleepTime}</>}
          </div>
        </div>
        <button className="icon-btn" aria-label="Ajustes e backup" onClick={() => open({ kind: 'settings' })}>
          <Icon name="gear" />
        </button>
      </header>

      {urgentBills.length > 0 && (
        <button className="notice" onClick={() => go('finance')}>
          <span className="dot" />
          <span style={{ flex: 1 }}>
            {urgentBills.length === 1
              ? `${urgentBills[0].name} ${relativeDue(urgentBills[0].dueDate, date)} · ${formatBRL(urgentBills[0].amountCents)}`
              : `${urgentBills.length} contas vencem hoje ou já venceram`}
          </span>
          <Icon name="right" size={20} />
        </button>
      )}

      {/* O que realmente importa hoje? */}
      <section className="card focus" aria-labelledby="focus-title">
        <div className="card-head">
          <div>
            <h2 id="focus-title">O que realmente importa hoje?</h2>
          </div>
          {focus.length > 0 && (
            <button className="btn ghost small" onClick={() => open({ kind: 'focusPicker' })}>Alterar</button>
          )}
        </div>
        {focus.length === 0 ? (
          <div className="empty">
            <p>Escolha até {MAX_DAILY_FOCUS} coisas. O restante pode esperar.</p>
            <button className="btn soft" onClick={() => open({ kind: 'focusPicker' })}>Escolher prioridades</button>
          </div>
        ) : (
          <div className="list">
            {focus.map((t) => {
              const step = nextStep(t);
              return (
                <div key={t.id} className={'row' + (t.done ? ' done' : '')}>
                  <Check
                    on={t.done}
                    label={`Concluir ${t.title}`}
                    onToggle={() => db.tasks.update(t.id!, { done: !t.done, doneAt: t.done ? undefined : Date.now() })}
                  />
                  <button className="row-btn" onClick={() => open({ kind: 'task', task: t })}>
                    <div className="grow">
                      <div className="title">{t.title}</div>
                      {!t.done && step && <div className="meta">Próximo passo: {step.text}</div>}
                    </div>
                  </button>
                  {!t.done && (
                    <button className="btn soft small" onClick={() => open({ kind: 'start5', task: t })} aria-label={`Começar ${t.title} por 5 minutos`}>
                      5 min
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
        {leftover.length > 0 && (
          <button className="notice calm" style={{ marginTop: 12 }} onClick={() => open({ kind: 'reorganize' })}>
            <span className="dot" />
            <span style={{ flex: 1 }}>
              {leftover.length === 1 ? '1 prioridade de outro dia ficou em aberto' : `${leftover.length} prioridades de outros dias ficaram em aberto`}. Decidir agora?
            </span>
          </button>
        )}
      </section>

      {/* Agora / próximo */}
      <section className="card">
        <div className="eyebrow">{next?.inProgress ? 'Agora' : 'Próximo'}</div>
        {next ? (
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{next.occ.block.title}</div>
            <div className="num muted">{next.occ.block.start}–{next.occ.block.end}</div>
          </div>
        ) : (
          <div className="muted">{occ.length ? 'Nada mais na agenda hoje.' : 'Agenda de hoje vazia.'}</div>
        )}

        {occ.length > 0 && (
          <details style={{ marginTop: 8 }}>
            <summary>Programação de hoje ({occ.length})</summary>
            <div className="list">
              {occ.map((o) => (
                <div key={o.block.id} className={'row' + (o.status ? ' done' : '')}>
                  <span className="time">{o.block.start}</span>
                  <button className="row-btn" onClick={() => open({ kind: 'occurrence', occ: o })}>
                    <div className="grow">
                      <div className="title">{o.block.title}</div>
                      {o.status === 'skipped' && <div className="meta">Não vai acontecer hoje</div>}
                    </div>
                  </button>
                  <Check
                    on={o.status === 'done'}
                    label={`Marcar ${o.block.title} como feito`}
                    onToggle={() => setBlockStatus(db, o.block.id!, date, o.status === 'done' ? null : 'done')}
                  />
                </div>
              ))}
            </div>
          </details>
        )}
        {occ.length === 0 && (
          <button className="btn ghost small" style={{ marginTop: 6, marginLeft: -10 }} onClick={() => go('routine')}>
            Montar minha rotina
          </button>
        )}
      </section>

      {/* Dinheiro */}
      <section aria-label="Resumo financeiro">
        {hasFinance ? (
          <div className="card">
            <button className="card-link" onClick={() => go('finance')} aria-label="Abrir finanças">
              <div className="stats" style={{ gap: 16 }}>
                <div>
                  <div className="eyebrow">Disponível agora</div>
                  <div className={'value' + (summary.availableCents < 0 ? ' neg' : '')} style={{ fontSize: 20, fontWeight: 700 }}>
                    {formatBRL(summary.availableCents)}
                  </div>
                </div>
                <div>
                  <div className="eyebrow">Sobra no fim do mês</div>
                  <div className={'value' + (summary.leftoverCents < 0 ? ' neg' : '')} style={{ fontSize: 20, fontWeight: 700 }}>
                    {formatBRL(summary.leftoverCents)}
                  </div>
                </div>
              </div>
            </button>
            {soon.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
                <div className="eyebrow">Contas nos próximos 7 dias</div>
                <div className="list">
                  {soon.slice(0, 3).map((b) => (
                    <div key={b.id} className="row" style={{ minHeight: 44 }}>
                      <div className="grow">
                        <span className="title">{b.name}</span>{' '}
                        <span className={'meta' + (b.dueDate <= date ? ' neg' : '')}>
                          · {relativeDue(b.dueDate, date)} ({formatShortDate(b.dueDate)})
                        </span>
                      </div>
                      <span className="num">{formatBRL(b.amountCents)}</span>
                    </div>
                  ))}
                  {soon.length > 3 && <div className="meta">e mais {soon.length - 3}</div>}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="card">
            <h2>Dinheiro</h2>
            <div className="empty">
              <p>Registre quanto você tem hoje para ver saldo e previsão do mês.</p>
              <button className="btn soft" onClick={() => go('finance')}>Começar</button>
            </div>
          </div>
        )}
      </section>

      <button className="btn block" onClick={() => open({ kind: 'reorganize' })}>
        <Icon name="refresh" size={20} /> Reorganizar meu dia
      </button>

      {backupDue && (
        <button className="notice calm" onClick={() => open({ kind: 'settings' })}>
          <span className="dot" />
          <span style={{ flex: 1 }}>
            {settings?.lastBackupAt ? `Último backup há mais de ${BACKUP_REMINDER_DAYS} dias.` : 'Você ainda não fez um backup.'} Salvar uma cópia?
          </span>
        </button>
      )}
    </div>
  );
}
