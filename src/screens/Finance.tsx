import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Segmented, useToast } from '../components/ui';
import { addMonths, formatMonth, formatShortDate, monthBounds, relativeDue } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { monthSummary, spendingByCategory } from '../lib/finance';
import { unpayBill } from '../lib/actions';

type View = 'bills' | 'entries' | 'categories';

export function Finance() {
  const { open } = useApp();
  const toast = useToast();
  const { date: today } = useNow();
  const [monthRef, setMonthRef] = useState(today);
  const [view, setView] = useState<View>('bills');
  const txs = useLiveQuery(() => db.transactions.toArray(), []);
  const bills = useLiveQuery(() => db.bills.toArray(), []);
  if (!txs || !bills) return null;

  const { start, end } = monthBounds(monthRef);
  const isCurrent = today >= start && today <= end;
  // mês atual: até hoje; mês passado: o mês inteiro; mês futuro: só previsões
  const ref = isCurrent ? today : today > end ? end : start;
  const s = monthSummary(txs, bills, ref);

  const monthBills = bills.filter((b) => (b.dueDate >= start && b.dueDate <= end) || (isCurrent && !b.paidAt && b.dueDate < start));
  const openBills = monthBills.filter((b) => !b.paidAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const paidBills = monthBills.filter((b) => b.paidAt).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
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
            <div className="links"><button className="lk" onClick={() => open({ kind: 'importTx' })}>Importar planilha</button></div>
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
            </details>
          </section>

          <div className="btn-row">
            <button className="btn soft" onClick={() => open({ kind: 'tx', type: 'expense' })}><Icon name="arrowDown" size={20} /> Gasto</button>
            <button className="btn soft" onClick={() => open({ kind: 'tx', type: 'income' })}><Icon name="arrowUp" size={20} /> Entrada</button>
            <button className="btn soft" onClick={() => open({ kind: 'bill' })}><Icon name="bill" size={20} /> Conta</button>
          </div>
          <div className="links" style={{ marginTop: -8 }}>
            <button className="lk" onClick={() => open({ kind: 'importTx' })}>Importar planilha</button>
          </div>

          <Segmented
            label="Detalhes"
            value={view}
            onChange={setView}
            options={[{ value: 'bills', label: 'Contas' }, { value: 'entries', label: 'Lançamentos' }, { value: 'categories', label: 'Categorias' }]}
          />

          {view === 'bills' && (
            <section className="card">
              {openBills.length === 0 && paidBills.length === 0 && <div className="empty"><p>Nenhuma conta neste mês.</p></div>}
              {openBills.length > 0 && (
                <div className="list">
                  {openBills.map((b) => (
                    <div key={b.id} className="row">
                      <button className="row-btn" onClick={() => open({ kind: 'bill', bill: b })}>
                        <div className="grow">
                          <div className="title">{b.name}</div>
                          <div className="meta">
                            <span className={b.dueDate <= today ? 'neg' : ''}>{relativeDue(b.dueDate, today)}</span> · {formatShortDate(b.dueDate)}
                            {b.recurrence === 'monthly' && ' · mensal'}
                          </div>
                        </div>
                        <span className="num" style={{ fontWeight: 700 }}>{formatBRL(b.amountCents)}</span>
                      </button>
                      <button className="btn soft small" onClick={() => open({ kind: 'pay', bill: b })}>Pagar</button>
                    </div>
                  ))}
                </div>
              )}
              {paidBills.length > 0 && (
                <details>
                  <summary>Pagas ({paidBills.length})</summary>
                  <div className="list">
                    {paidBills.map((b) => (
                      <div key={b.id} className="row done">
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
                            {t.status === 'planned' && <> · <span className="tag accent">previsto</span></>}
                          </div>
                        </div>
                        <span className={'num ' + (t.type === 'income' ? 'pos' : '')} style={{ fontWeight: 700 }}>
                          {t.type === 'income' ? '+' : '−'} {formatBRL(t.amountCents)}
                        </span>
                      </button>
                      {t.status === 'planned' && (
                        <button className="btn soft small" onClick={() => db.transactions.update(t.id!, { status: 'done' })}>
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
