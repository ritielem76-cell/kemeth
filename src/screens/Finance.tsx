import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Segmented, useToast } from '../components/ui';
import { addMonths, formatMonth, formatShortDate, monthBounds, relativeDue } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { monthSummary, spendingByCategory, startingBalance } from '../lib/finance';
import { confirmPlanned, undoConfirmPlanned, unpayBill } from '../lib/actions';
import type { Bill, Transaction } from '../db/types';

type View = 'bills' | 'entries' | 'categories';

export function Finance() {
  const { open } = useApp();
  const toast = useToast();
  const { date: today } = useNow();
  const [monthRef, setMonthRef] = useState(today);
  const [view, setView] = useState<View>('bills');
  const txs = useLiveQuery(() => db.transactions.toArray(), []);
  const bills = useLiveQuery(() => db.bills.toArray(), []);
  const importCount = useLiveQuery(() => db.imports.count(), []);
  if (!txs || !bills) return null;

  const { start, end } = monthBounds(monthRef);
  const isCurrent = today >= start && today <= end;
  // mês atual: até hoje; mês passado: o mês inteiro; mês futuro: só previsões
  const ref = isCurrent ? today : today > end ? end : start;
  const s = monthSummary(txs, bills, ref);

  const monthBills = bills.filter((b) => (b.dueDate >= start && b.dueDate <= end) || (isCurrent && !b.paidAt && b.dueDate < start));
  const openBills = monthBills.filter((b) => !b.paidAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const paidBills = monthBills.filter((b) => b.paidAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  // lançamentos "a pagar" / "a receber" do mês (no mês atual, também os atrasados)
  const plannedIn = (t: Transaction) => t.status === 'planned' && ((t.date >= start && t.date <= end) || (isCurrent && t.date < start));
  const toPay: ({ k: 'bill'; b: Bill; due: string } | { k: 'tx'; t: Transaction; due: string })[] = [
    ...openBills.map((b) => ({ k: 'bill' as const, b, due: b.dueDate })),
    ...txs.filter((t) => t.type === 'expense' && plannedIn(t)).map((t) => ({ k: 'tx' as const, t, due: t.date })),
  ].sort((a, b) => a.due.localeCompare(b.due));
  const toReceive = txs.filter((t) => t.type === 'income' && plannedIn(t)).sort((a, b) => a.date.localeCompare(b.date));
  const confirmedTxs = txs.filter((t) => t.dueDate && t.dueDate >= start && t.dueDate <= end).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!));
  const anchor = startingBalance(txs, ref);

  async function confirm(t: Transaction) {
    await confirmPlanned(db, t, today);
    toast({
      text: t.type === 'income' ? `${t.description}: recebido.` : `${t.description}: marcado como pago.`,
      undo: () => void undoConfirmPlanned(db, t),
    });
  }
  const monthTxs = txs.filter((t) => t.date >= start && t.date <= end).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt - a.createdAt);
  const cats = spendingByCategory(txs, ref);
  const maxCat = Math.max(1, ...cats.map((c) => c.cents));
  const empty = txs.length === 0 && bills.length === 0;

  return (
    <div className="screen">
      <header className="screen-head">
        <div>
          <h1>Finanças</h1>
          <div className="sub">Só aparece aqui o que você registrar.</div>
        </div>
      </header>

      <div className="month-nav">
        <button className="icon-btn" aria-label="Mês anterior" onClick={() => setMonthRef(addMonths(monthRef, -1))}><Icon name="left" /></button>
        <strong>{formatMonth(monthRef)}</strong>
        <button className="icon-btn" aria-label="Próximo mês" onClick={() => setMonthRef(addMonths(monthRef, 1))}><Icon name="right" /></button>
      </div>

      {empty ? (
        <section className="card">
          <h2>Primeiro passo</h2>
          <div className="empty">
            <p>Registre quanto dinheiro você tem hoje como uma entrada na categoria “Saldo inicial”. Depois, cadastre as contas do mês.</p>
            <div className="btn-row">
              <button className="btn primary" onClick={() => open({ kind: 'tx', type: 'income' })}>Registrar saldo</button>
              <button className="btn" onClick={() => open({ kind: 'bill' })}>Cadastrar conta</button>
            </div>
            <div className="links">
              <button className="lk" onClick={() => open({ kind: 'importTx' })}>Importar planilha</button>
              {!!importCount && <button className="lk" onClick={() => open({ kind: 'imports' })}>Apagar planilha importada</button>}
            </div>
          </div>
        </section>
      ) : (
        <>
          <section className="money-head">
            <div className="eyebrow">{isCurrent ? 'Disponível agora' : `Saldo em ${formatShortDate(ref)}`}</div>
            <div className={'big-number' + (s.availableCents < 0 ? ' neg' : '')}>{formatBRL(s.availableCents)}</div>
            <div className="muted small" style={{ marginTop: 6 }}>
              Depois de pagar o que está registrado, sobra{' '}
              <strong className={s.leftoverCents < 0 ? 'neg' : 'pos'}>{formatBRL(s.leftoverCents)}</strong> no fim do mês.
            </div>
            <details className="month-details">
              <summary>Detalhes do mês</summary>
              <div className="figures">
                <div><div className="label">Recebi no mês</div><div className="value">{formatBRL(s.receivedCents)}</div></div>
                <div><div className="label">Gastei no mês</div><div className="value">{formatBRL(s.spentCents)}</div></div>
                <div><div className="label">Falta pagar</div><div className="value">{formatBRL(s.toPayCents)}</div></div>
                <div><div className="label">Ainda vou receber</div><div className="value">{formatBRL(s.expectedIncomeCents)}</div></div>
              </div>
              {anchor && (
                <div className="muted small">Saldo de partida: {formatBRL(anchor.amountCents)} em {formatShortDate(anchor.date)} (entrada “Saldo inicial”).</div>
              )}
            </details>
          </section>

          <div className="btn-row">
            <button className="btn soft" onClick={() => open({ kind: 'tx', type: 'expense' })}><Icon name="arrowDown" size={20} /> Gasto</button>
            <button className="btn soft" onClick={() => open({ kind: 'tx', type: 'income' })}><Icon name="arrowUp" size={20} /> Entrada</button>
            <button className="btn soft" onClick={() => open({ kind: 'bill' })}><Icon name="bill" size={20} /> Conta</button>
          </div>
          <div className="links" style={{ marginTop: -8 }}>
            <button className="lk" onClick={() => open({ kind: 'importTx' })}>Importar planilha</button>
            {!!importCount && <button className="lk" onClick={() => open({ kind: 'imports' })}>Apagar planilha importada</button>}
          </div>

          <Segmented
            label="Detalhes"
            value={view}
            onChange={setView}
            options={[{ value: 'bills', label: 'Contas' }, { value: 'entries', label: 'Lançamentos' }, { value: 'categories', label: 'Categorias' }]}
          />

          {view === 'bills' && (
            <section className="card">
              {toPay.length === 0 && toReceive.length === 0 && paidBills.length === 0 && confirmedTxs.length === 0 && (
                <div className="empty"><p>Nenhuma conta neste mês.</p></div>
              )}
              {toPay.length > 0 && (
                <div className="list">
                  {toPay.map((x) => {
                    const name = x.k === 'bill' ? x.b.name : x.t.description;
                    const cents = x.k === 'bill' ? x.b.amountCents : x.t.amountCents;
                    return (
                      <div key={x.k + (x.k === 'bill' ? x.b.id : x.t.id)} className="row bill-row">
                        <button className="row-btn" onClick={() => (x.k === 'bill' ? open({ kind: 'bill', bill: x.b }) : open({ kind: 'tx', type: 'expense', tx: x.t }))}>
                          <div className="grow">
                            <div className="title">{name}</div>
                            <div className="meta">
                              <span className={x.due <= today ? 'neg' : ''}>{relativeDue(x.due, today)}</span> · vence {formatShortDate(x.due)}
                              {x.k === 'bill' && x.b.recurrence === 'monthly' && ' · mensal'}
                            </div>
                          </div>
                          <span className="num" style={{ fontWeight: 700 }}>{formatBRL(cents)}</span>
                        </button>
                        <button className="btn soft small" onClick={() => (x.k === 'bill' ? open({ kind: 'pay', bill: x.b }) : confirm(x.t))} aria-label={`Marcar ${name} como pago`}>
                          Marcar como pago
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
              {toReceive.length > 0 && (
                <>
                  <div className="eyebrow" style={{ marginTop: toPay.length ? 16 : 0 }}>A receber</div>
                  <div className="list">
                    {toReceive.map((t) => (
                      <div key={t.id} className="row bill-row">
                        <button className="row-btn" onClick={() => open({ kind: 'tx', type: 'income', tx: t })}>
                          <div className="grow">
                            <div className="title">{t.description}</div>
                            <div className="meta">previsto para {formatShortDate(t.date)} · {t.category}</div>
                          </div>
                          <span className="num pos" style={{ fontWeight: 700 }}>+ {formatBRL(t.amountCents)}</span>
                        </button>
                        <button className="btn soft small" onClick={() => confirm(t)} aria-label={`Confirmar recebimento de ${t.description}`}>Recebi</button>
                      </div>
                    ))}
                  </div>
                </>
              )}
              {(paidBills.length > 0 || confirmedTxs.length > 0) && (
                <details>
                  <summary>Pagas e recebidas ({paidBills.length + confirmedTxs.length})</summary>
                  <div className="list">
                    {paidBills.map((b) => (
                      <div key={'b' + b.id} className="row done">
                        <div className="grow">
                          <div className="title">{b.name}</div>
                          <div className="meta">paga em {formatShortDate(b.paidAt!)}</div>
                        </div>
                        <span className="num">{formatBRL(b.amountCents)}</span>
                        <button
                          className="btn ghost small"
                          onClick={async () => {
                            await unpayBill(db, b);
                            toast({ text: `Pagamento de ${b.name} desfeito.` });
                          }}
                        >
                          Desfazer
                        </button>
                      </div>
                    ))}
                    {confirmedTxs.map((t) => (
                      <div key={'t' + t.id} className="row done">
                        <div className="grow">
                          <div className="title">{t.description}</div>
                          <div className="meta">{t.type === 'income' ? 'recebido' : 'pago'} em {formatShortDate(t.date)} · vencia {formatShortDate(t.dueDate!)}</div>
                        </div>
                        <span className="num">{formatBRL(t.amountCents)}</span>
                        <button
                          className="btn ghost small"
                          onClick={async () => {
                            await undoConfirmPlanned(db, t);
                            toast({ text: `${t.description}: voltou para ${t.type === 'income' ? 'a receber' : 'a pagar'}.` });
                          }}
                        >
                          Desfazer
                        </button>
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </section>
          )}

          {view === 'entries' && (
            <section className="card">
              {monthTxs.length === 0 ? (
                <div className="empty"><p>Nenhum lançamento neste mês.</p></div>
              ) : (
                <div className="list">
                  {monthTxs.map((t) => (
                    <div key={t.id} className="row">
                      <button className="row-btn" onClick={() => open({ kind: 'tx', type: t.type, tx: t })}>
                        <div className="grow">
                          <div className="title">{t.description}</div>
                          <div className="meta">
                            {formatShortDate(t.date)} · {t.category}
                            {t.status === 'planned' && <> · <span className="tag accent">{t.type === 'income' ? 'a receber' : 'a pagar'}</span></>}
                            {t.importId != null && ' · planilha'}
                          </div>
                        </div>
                        <span className={'num ' + (t.type === 'income' ? 'pos' : '')} style={{ fontWeight: 700 }}>
                          {t.type === 'income' ? '+' : '−'} {formatBRL(t.amountCents)}
                        </span>
                      </button>
                      {t.status === 'planned' && (
                        <button className="btn soft small" onClick={() => confirm(t)}>
                          {t.type === 'income' ? 'Recebi' : 'Paguei'}
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}

          {view === 'categories' && (
            <section className="card">
              {cats.length === 0 ? (
                <div className="empty"><p>Sem gastos registrados neste mês.</p></div>
              ) : (
                <div className="list">
                  {cats.map((c) => (
                    <div key={c.category} className="row" style={{ display: 'block' }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                        <span className="title">{c.category}</span>
                        <span className="num">{formatBRL(c.cents)}</span>
                      </div>
                      <div className={'bar' + (c.aboveUsual ? ' attention' : '')}><i style={{ width: `${(c.cents / maxCat) * 100}%` }} /></div>
                      {c.aboveUsual && (
                        <div className="meta" style={{ marginTop: 4 }}>
                          Acima do mês anterior ({formatBRL(c.previousCents)}). Vale olhar com calma.
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
