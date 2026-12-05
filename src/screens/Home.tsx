import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Task } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Check } from '../components/ui';
import { formatLongDate, formatShortDate, relativeDue } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { monthSummary, upcomingBills } from '../lib/finance';
import { dayLoad, nextOccurrence, occurrencesOn } from '../lib/routine';
import { focusTasks, MAX_DAILY_FOCUS, nextStep } from '../lib/tasks';
import { setBlockStatus } from '../lib/actions';
import { goldBurst, goldDissolve, tick10 } from '../lib/fx';

const LOAD_TEXT = { leve: 'Dia leve', moderado: 'Dia moderado', cheio: 'Dia cheio' } as const;
const BACKUP_REMINDER_DAYS = 14;

/**
 * Hoje: uma única caixa (as prioridades). O resto são linhas que se abrem quando você toca.
 */
export function Home() {
  const { open, go } = useApp();
  const { date, time } = useNow();
  const lintel = useRef<HTMLElement>(null);
  const [openLine, setOpenLine] = useState<'' | 'agenda' | 'money'>('');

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
    usedForAWeek && (!settings?.lastBackupAt || Date.now() - settings.lastBackupAt > BACKUP_REMINDER_DAYS * 86_400_000);
  const [weekdayName, dayAndMonth] = formatLongDate(date).split(', ');

  async function toggleFocus(t: Task, el: Element | null) {
    const done = !t.done;
    await db.tasks.update(t.id!, { done, doneAt: done ? Date.now() : undefined });
    if (!done) return;
    goldBurst(el, 12);
    tick10();
    // a última prioridade do dia: o fio de ouro se desfaz e se recompõe. Sem mensagem.
    if (focus.every((x) => x.id === t.id || x.done)) setTimeout(() => goldDissolve(lintel.current), 420);
  }

  const toggleLine = (k: 'agenda' | 'money') => setOpenLine((v) => (v === k ? '' : k));

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1 className="date-title">{weekdayName}</h1>
          <div style={{ fontSize: 17 }}>{dayAndMonth}</div>
          <div className="sub">
            {LOAD_TEXT[load.load]}
            {settings?.sleepTime && <> · dormir às {settings.sleepTime}</>}
          </div>
          <button className="lintel" aria-hidden="true" tabIndex={-1} onClick={() => goldDissolve(lintel.current)}>
            <i ref={lintel} />
          </button>
        </div>
        <button className="icon-btn" aria-label="Ajustes e backup" onClick={() => open({ kind: 'settings' })}>
          <Icon name="sliders" />
        </button>
      </header>

      {/* A única caixa: o que realmente importa hoje */}
      <section className="card focus" aria-labelledby="focus-title">
        <div className="card-head">
          <h2 id="focus-title">O que realmente importa hoje</h2>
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
                  <Check on={t.done} label={`Concluir ${t.title}`} onToggle={(e) => toggleFocus(t, e.currentTarget)} />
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
      </section>

      {/* Linhas que se abrem */}
      <div>
        {leftover.length > 0 && (
          <button className="notice calm" onClick={() => open({ kind: 'reorganize' })}>
            <span className="dot" />
            <span style={{ flex: 1 }}>
              {leftover.length === 1 ? '1 prioridade de outro dia ficou em aberto' : `${leftover.length} prioridades de outros dias ficaram em aberto`}. Decidir agora?
            </span>
          </button>
        )}

        <div className={'xp' + (openLine === 'agenda' ? ' open' : '')}>
          <button className="xph" aria-expanded={openLine === 'agenda'} onClick={() => (occ.length ? toggleLine('agenda') : go('routine'))}>
            <span className="line-label">{next?.inProgress ? 'Agora' : 'Próximo'}</span>
            {next ? (
              <>
                <span className="grow" style={{ flex: 1, fontWeight: 700 }}>{next.occ.block.title}</span>
                <span className="num muted">{next.occ.block.start}–{next.occ.block.end}</span>
              </>
            ) : (
              <span className="muted" style={{ flex: 1 }}>{occ.length ? 'Nada mais na agenda hoje' : 'Montar minha rotina'}</span>
            )}
            <Icon name="chev" size={16} />
          </button>
          {occ.length > 0 && (
            <div className="xpb">
              <div>
                <div className="list it" style={{ paddingLeft: 2 }}>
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
              </div>
            </div>
          )}
        </div>

        <div className={'xp' + (openLine === 'money' ? ' open' : '')}>
          {hasFinance ? (
            <>
              <button className="xph" aria-expanded={openLine === 'money'} aria-label="Resumo financeiro" onClick={() => toggleLine('money')}>
                <div className="pair">
                  <div>
                    <div className="label">Disponível</div>
                    <div className={'value' + (summary.availableCents < 0 ? ' neg' : '')}>{formatBRL(summary.availableCents)}</div>
                  </div>
                  <div>
                    <div className="label">Sobra no mês</div>
                    <div className={'value' + (summary.leftoverCents < 0 ? ' neg' : '')}>{formatBRL(summary.leftoverCents)}</div>
                  </div>
                </div>
                <Icon name="chev" size={16} />
              </button>
              <div className="xpb">
                <div>
                  <div className="it" style={{ paddingBottom: 12 }}>
                    <div className="figures" style={{ marginTop: 0, paddingTop: 4, borderTop: 0 }}>
                      <div><div className="label">Recebi no mês</div><div className="value">{formatBRL(summary.receivedCents)}</div></div>
                      <div><div className="label">Gastei no mês</div><div className="value">{formatBRL(summary.spentCents)}</div></div>
                      <div><div className="label">Falta pagar</div><div className="value">{formatBRL(summary.toPayCents)}</div></div>
                      <div><div className="label">Ainda vou receber</div><div className="value">{formatBRL(summary.expectedIncomeCents)}</div></div>
                    </div>
                    {soon.length > 0 && (
                      <div className="list" style={{ marginTop: 8 }}>
                        {soon.slice(0, 3).map((b) => (
                          <div key={b.id} className="row" style={{ minHeight: 44 }}>
                            <div className="grow">
                              <span className="title">{b.name}</span>{' '}
                              <span className={'meta' + (b.dueDate <= date ? ' neg' : '')}>· {relativeDue(b.dueDate, date)} ({formatShortDate(b.dueDate)})</span>
                            </div>
                            <span className="num">{formatBRL(b.amountCents)}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    <button className="lk" style={{ marginLeft: -8 }} onClick={() => go('finance')}>Abrir finanças</button>
                  </div>
                </div>
              </div>
            </>
          ) : (
            <button className="xph" onClick={() => go('finance')}>
              <span className="line-label">Dinheiro</span>
              <span className="muted" style={{ flex: 1 }}>Registrar quanto você tem hoje</span>
              <Icon name="chev" size={16} />
            </button>
          )}
        </div>

        {urgentBills.length > 0 && (
          <button className="notice" onClick={() => go('finance')}>
            <span className="dot" />
            <span style={{ flex: 1 }}>
              {urgentBills.length === 1 ? (
                <><strong>{urgentBills[0].name} {relativeDue(urgentBills[0].dueDate, date)}</strong> · {formatBRL(urgentBills[0].amountCents)}</>
              ) : (
                <strong>{urgentBills.length} contas vencem hoje ou já venceram</strong>
              )}
            </span>
          </button>
        )}

        {backupDue && (
          <button className="notice calm" onClick={() => open({ kind: 'settings' })}>
            <span className="dot" />
            <span style={{ flex: 1 }}>
              {settings?.lastBackupAt ? `Último backup há mais de ${BACKUP_REMINDER_DAYS} dias.` : 'Você ainda não fez um backup.'} Salvar uma cópia?
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
