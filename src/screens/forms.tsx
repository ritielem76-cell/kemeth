import { useState, type FormEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import {
  BLOCK_KIND_LABEL,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  type Bill,
  type BlockKind,
  type ISODate,
  type RoutineBlock,
  type Task,
  type Transaction,
  type TxType,
} from '../db/types';
import { Field, Segmented, Sheet, Switch, useToast } from '../components/ui';
import { Icon } from '../components/Icon';
import { useApp, useNow } from '../context';
import { centsToInput, formatBRL, parseBRL } from '../lib/money';
import { addDays, durationMinutes, formatShortDate, toMinutes, WEEKDAYS_SHORT } from '../lib/dates';
import { canAddFocus, makeStep, MAX_DAILY_FOCUS, sortTasks } from '../lib/tasks';
import { moveOccurrence, payBill, setBlockStatus } from '../lib/actions';
import type { Occurrence } from '../lib/routine';

/* =========================================================
   Registro rápido (botão "+")
   ========================================================= */

export function QuickAddSheet() {
  const { open, close } = useApp();
  const items = [
    { label: 'Tarefa', icon: 'tasks', go: () => open({ kind: 'task' }) },
    { label: 'Gasto', icon: 'arrowDown', go: () => open({ kind: 'tx', type: 'expense' }) },
    { label: 'Entrada', icon: 'arrowUp', go: () => open({ kind: 'tx', type: 'income' }) },
    { label: 'Conta a pagar', icon: 'bill', go: () => open({ kind: 'bill' }) },
    { label: 'Compromisso ou rotina', icon: 'routine', go: () => open({ kind: 'block' }) },
    { label: 'Começar por 5 minutos', icon: 'play', go: () => open({ kind: 'start5' }) },
  ] as const;
  return (
    <Sheet title="Registrar" onClose={close}>
      <div className="menu-grid">
        {items.map((i) => (
          <button key={i.label} onClick={i.go}>
            <Icon name={i.icon} />
            {i.label}
          </button>
        ))}
      </div>
    </Sheet>
  );
}

/* =========================================================
   Tarefa
   ========================================================= */

export function TaskSheet({ task }: { task?: Task }) {
  const { close, open } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const allTasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const [title, setTitle] = useState(task?.title ?? '');
  const [important, setImportant] = useState(task?.important ?? false);
  const [urgent, setUrgent] = useState(task?.urgent ?? false);
  const [dueDate, setDueDate] = useState(task?.dueDate ?? '');
  const [focus, setFocus] = useState(task?.focusDate === date);
  const [steps, setSteps] = useState(task?.steps ?? []);
  const [newStep, setNewStep] = useState('');

  const focusFull = !canAddFocus(allTasks.filter((t) => t.id !== task?.id), date);

  /** Grava a tarefa. Com `keepOpen`, não fecha a folha (usado ao seguir para outra tela). */
  async function save(e?: FormEvent, keepOpen = false) {
    e?.preventDefault();
    if (!title.trim()) return;
    const pendingStep = newStep.trim() ? [makeStep(newStep)] : [];
    const data = {
      title: title.trim(),
      important,
      urgent,
      dueDate: dueDate || undefined,
      focusDate: focus ? date : task?.focusDate === date ? undefined : task?.focusDate,
      steps: [...steps, ...pendingStep],
    };
    if (task?.id) await db.tasks.update(task.id, data);
    else await db.tasks.add({ ...data, done: false, createdAt: Date.now() });
    if (!keepOpen) close();
  }

  async function remove() {
    if (!task?.id) return;
    const copy = { ...task };
    await db.tasks.delete(task.id);
    close();
    toast({ text: 'Tarefa apagada.', undo: () => db.tasks.add(copy) });
  }

  return (
    <Sheet title={task ? 'Tarefa' : 'Nova tarefa'} onClose={close}>
      <form className="form" onSubmit={save}>
        <Field label="O que precisa ser feito?">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus={!task} required />
        </Field>

        <div>
          <div className="field"><span>Etapas pequenas (opcional)</span></div>
          <div className="steps" style={{ marginTop: 6 }}>
            {steps.map((s, i) => (
              <div className="step" key={s.id}>
                <input
                  className="input"
                  value={s.text}
                  aria-label={`Etapa ${i + 1}`}
                  onChange={(e) => setSteps(steps.map((x) => (x.id === s.id ? { ...x, text: e.target.value } : x)))}
                />
                <button type="button" className="icon-btn" aria-label="Remover etapa" onClick={() => setSteps(steps.filter((x) => x.id !== s.id))}>
                  <Icon name="close" size={20} />
                </button>
              </div>
            ))}
            <div className="step">
              <input
                className="input"
                placeholder="Ex.: abrir o documento"
                value={newStep}
                aria-label="Nova etapa"
                onChange={(e) => setNewStep(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    if (newStep.trim()) {
                      setSteps([...steps, makeStep(newStep)]);
                      setNewStep('');
                    }
                  }
                }}
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Adicionar etapa"
                onClick={() => {
                  if (newStep.trim()) {
                    setSteps([...steps, makeStep(newStep)]);
                    setNewStep('');
                  }
                }}
              >
                <Icon name="plus" size={20} />
              </button>
            </div>
          </div>
        </div>

        <div>
          <Switch label="Importante" hint="Tem consequência real se não for feita" checked={important} onChange={setImportant} />
          <Switch label="Urgente" hint="Tem prazo próximo" checked={urgent} onChange={setUrgent} />
          <Switch
            label="Prioridade de hoje"
            hint={focusFull && !focus ? `Hoje já tem ${MAX_DAILY_FOCUS} prioridades` : 'Aparece em “O que realmente importa hoje?”'}
            checked={focus}
            onChange={(v) => (!v || !focusFull ? setFocus(v) : undefined)}
          />
        </div>

        <Field label="Prazo (opcional)">
          <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
        </Field>

        <button className="btn primary block" type="submit">Salvar</button>
        {task && (
          <div className="btn-row">
            <button type="button" className="btn soft" onClick={async () => { await save(undefined, true); open({ kind: 'start5', task: await db.tasks.get(task.id!) }); }}>
              <Icon name="play" size={20} /> Começar por 5 min
            </button>
            <button type="button" className="btn danger" onClick={remove}>Apagar</button>
          </div>
        )}
      </form>
    </Sheet>
  );
}

/** Escolher até 3 prioridades do dia a partir das tarefas abertas. */
export function FocusPickerSheet() {
  const { close, open } = useApp();
  const { date } = useNow();
  const tasks = useLiveQuery(() => db.tasks.filter((t) => !t.done).toArray(), []) ?? [];
  const chosen = tasks.filter((t) => t.focusDate === date).length;
  return (
    <Sheet title="Prioridades de hoje" onClose={close}>
      <p className="muted" style={{ marginTop: 0 }}>
        Escolha até {MAX_DAILY_FOCUS}. O resto continua na lista, sem prazo de hoje. Escolhidas: {chosen} de {MAX_DAILY_FOCUS}.
      </p>
      {tasks.length === 0 && (
        <div className="empty">
          <p>Ainda não há tarefas abertas.</p>
          <button className="btn soft" onClick={() => open({ kind: 'task' })}>Criar uma tarefa</button>
        </div>
      )}
      <div className="option-list">
        {sortTasks(tasks).map((t) => {
          const on = t.focusDate === date;
          return (
            <button
              key={t.id}
              aria-pressed={on}
              disabled={!on && chosen >= MAX_DAILY_FOCUS}
              onClick={() => db.tasks.update(t.id!, { focusDate: on ? undefined : date })}
            >
              {t.title}
              {t.dueDate && <span className="muted small"> · prazo {formatShortDate(t.dueDate)}</span>}
            </button>
          );
        })}
      </div>
      <button className="btn primary block" style={{ marginTop: 16 }} onClick={close}>Pronto</button>
    </Sheet>
  );
}

/* =========================================================
   Entrada / gasto
   ========================================================= */

export function TxSheet({ type: initialType, tx }: { type: TxType; tx?: Transaction }) {
  const { close } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const [type, setType] = useState<TxType>(tx?.type ?? initialType);
  const [amount, setAmount] = useState(tx ? centsToInput(tx.amountCents) : '');
  const [description, setDescription] = useState(tx?.description ?? '');
  const [category, setCategory] = useState(tx?.category ?? '');
  const [txDate, setTxDate] = useState(tx?.date ?? date);
  const [planned, setPlanned] = useState(tx?.status === 'planned');
  const [error, setError] = useState('');
  const cats = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;

  async function save(e: FormEvent) {
    e.preventDefault();
    const cents = parseBRL(amount);
    if (!cents) return setError('Digite um valor válido, por exemplo 150,00.');
    const data = {
      type,
      amountCents: cents,
      description: description.trim() || category || (type === 'income' ? 'Entrada' : 'Gasto'),
      category: category || 'Outros',
      date: txDate,
      status: planned ? ('planned' as const) : ('done' as const),
    };
    if (tx?.id) await db.transactions.update(tx.id, data);
    else await db.transactions.add({ ...data, createdAt: Date.now() });
    close();
    toast({ text: `${type === 'income' ? 'Entrada' : 'Gasto'} de ${formatBRL(cents)} registrado.` });
  }

  async function remove() {
    if (!tx?.id) return;
    const copy = { ...tx };
    await db.transactions.delete(tx.id);
    close();
    toast({ text: 'Lançamento apagado.', undo: () => db.transactions.add(copy) });
  }

  return (
    <Sheet title={tx ? 'Lançamento' : type === 'income' ? 'Nova entrada' : 'Novo gasto'} onClose={close}>
      <form className="form" onSubmit={save}>
        {!tx && (
          <Segmented
            label="Tipo"
            value={type}
            onChange={(v) => { setType(v); setCategory(''); }}
            options={[{ value: 'expense', label: 'Gasto' }, { value: 'income', label: 'Entrada' }]}
          />
        )}
        <Field label="Valor (R$)">
          <input className="input" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} autoFocus={!tx} />
        </Field>
        {error && <div className="error">{error}</div>}
        <div className="field">
          <span>Categoria</span>
          <div className="chips">
            {cats.map((c) => (
              <button type="button" key={c} className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        </div>
        <Field label="Descrição (opcional)">
          <input className="input" value={description} onChange={(e) => setDescription(e.target.value)} />
        </Field>
        <Field label="Data">
          <input className="input" type="date" value={txDate} onChange={(e) => setTxDate(e.target.value)} required />
        </Field>
        <Switch
          label={type === 'income' ? 'Ainda vou receber' : 'Ainda vou pagar'}
          hint="Entra só na previsão do mês até ser confirmado"
          checked={planned}
          onChange={setPlanned}
        />
        <button className="btn primary block" type="submit">Salvar</button>
        {tx && <button type="button" className="btn danger block" onClick={remove}>Apagar lançamento</button>}
      </form>
    </Sheet>
  );
}

/* =========================================================
   Conta a pagar
   ========================================================= */

export function BillSheet({ bill }: { bill?: Bill }) {
  const { close } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const [name, setName] = useState(bill?.name ?? '');
  const [amount, setAmount] = useState(bill ? centsToInput(bill.amountCents) : '');
  const [dueDate, setDueDate] = useState(bill?.dueDate ?? date);
  const [category, setCategory] = useState(bill?.category ?? 'Contas da casa');
  const [monthly, setMonthly] = useState(bill?.recurrence === 'monthly');
  const [error, setError] = useState('');

  async function save(e: FormEvent) {
    e.preventDefault();
    const cents = parseBRL(amount);
    if (!name.trim()) return setError('Dê um nome para a conta.');
    if (!cents) return setError('Digite um valor válido, por exemplo 89,90.');
    const data = {
      name: name.trim(),
      amountCents: cents,
      dueDate,
      category,
      recurrence: monthly ? ('monthly' as const) : ('none' as const),
      dueDay: monthly ? Number(dueDate.slice(8, 10)) : undefined,
    };
    if (bill?.id) await db.bills.update(bill.id, data);
    else await db.bills.add({ ...data, createdAt: Date.now() });
    close();
    toast({ text: 'Conta salva.' });
  }

  async function remove() {
    if (!bill?.id) return;
    const copy = { ...bill };
    await db.bills.delete(bill.id);
    close();
    toast({ text: 'Conta apagada.', undo: () => db.bills.add(copy) });
  }

  return (
    <Sheet title={bill ? 'Conta' : 'Nova conta a pagar'} onClose={close}>
      <form className="form" onSubmit={save}>
        <Field label="Nome">
          <input className="input" placeholder="Ex.: Aluguel, luz, internet" value={name} onChange={(e) => { setName(e.target.value); setError(''); }} autoFocus={!bill} />
        </Field>
        <div className="field-row">
          <Field label="Valor (R$)">
            <input className="input" inputMode="decimal" placeholder="0,00" value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} />
          </Field>
          <Field label="Vencimento">
            <input className="input" type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
          </Field>
        </div>
        {error && <div className="error">{error}</div>}
        <div className="field">
          <span>Categoria</span>
          <div className="chips">
            {EXPENSE_CATEGORIES.map((c) => (
              <button type="button" key={c} className="chip" aria-pressed={category === c} onClick={() => setCategory(c)}>{c}</button>
            ))}
          </div>
        </div>
        <Switch label="Repete todo mês" hint="Ao pagar, a do próximo mês é criada sozinha" checked={monthly} onChange={setMonthly} />
        <button className="btn primary block" type="submit">Salvar</button>
        {bill && <button type="button" className="btn danger block" onClick={remove}>Apagar conta</button>}
      </form>
    </Sheet>
  );
}

export function PaySheet({ bill }: { bill: Bill }) {
  const { close } = useApp();
  const toast = useToast();
  const { date } = useNow();
  const [amount, setAmount] = useState(centsToInput(bill.amountCents));
  const [paidOn, setPaidOn] = useState(date);
  const [error, setError] = useState('');

  async function confirm(e: FormEvent) {
    e.preventDefault();
    const cents = parseBRL(amount);
    if (!cents) return setError('Digite um valor válido.');
    await payBill(db, bill, paidOn, cents);
    close();
    toast({ text: `${bill.name} marcada como paga.` });
  }

  return (
    <Sheet title={`Pagar ${bill.name}`} onClose={close}>
      <form className="form" onSubmit={confirm}>
        <p className="muted" style={{ margin: 0 }}>
          O valor sai do seu saldo como um gasto.{bill.recurrence === 'monthly' && ' A conta do próximo mês será criada.'}
        </p>
        <div className="field-row">
          <Field label="Valor pago (R$)">
            <input className="input" inputMode="decimal" value={amount} onChange={(e) => { setAmount(e.target.value); setError(''); }} />
          </Field>
          <Field label="Data do pagamento">
            <input className="input" type="date" value={paidOn} onChange={(e) => setPaidOn(e.target.value)} />
          </Field>
        </div>
        {error && <div className="error">{error}</div>}
        <button className="btn primary block" type="submit">Confirmar pagamento</button>
      </form>
    </Sheet>
  );
}

/* =========================================================
   Rotina
   ========================================================= */

const KINDS = Object.keys(BLOCK_KIND_LABEL) as BlockKind[];

export function BlockSheet({ block, date: initialDate }: { block?: RoutineBlock; date?: ISODate }) {
  const { close } = useApp();
  const toast = useToast();
  const { date: todayDate } = useNow();
  const [title, setTitle] = useState(block?.title ?? '');
  const [kind, setKind] = useState<BlockKind>(block?.kind ?? 'appointment');
  const [start, setStart] = useState(block?.start ?? '09:00');
  const [end, setEnd] = useState(block?.end ?? '10:00');
  const [mode, setMode] = useState<'repeat' | 'once'>(block ? (block.date ? 'once' : 'repeat') : 'once');
  const [weekdays, setWeekdays] = useState<number[]>(block?.weekdays ?? [1, 2, 3, 4, 5]);
  const [date, setDate] = useState(block?.date ?? initialDate ?? todayDate);
  const [flexible, setFlexible] = useState(block?.flexible ?? false);
  const [error, setError] = useState('');

  async function save(e: FormEvent) {
    e.preventDefault();
    if (mode === 'repeat' && weekdays.length === 0) return setError('Escolha ao menos um dia da semana.');
    if (start === end) return setError('O fim precisa ser diferente do início.');
    const data = {
      title: title.trim() || BLOCK_KIND_LABEL[kind],
      kind,
      start,
      end,
      flexible,
      weekdays: mode === 'repeat' ? [...weekdays].sort() : [],
      date: mode === 'once' ? date : undefined,
    };
    if (block?.id) await db.blocks.update(block.id, data);
    else await db.blocks.add({ ...data, createdAt: Date.now() });
    close();
    toast({ text: 'Rotina atualizada.' });
  }

  async function remove() {
    if (!block?.id) return;
    const copy = { ...block };
    await db.blocks.delete(block.id);
    close();
    toast({ text: 'Bloco apagado.', undo: () => db.blocks.add(copy) });
  }

  const crossesMidnight = toMinutes(end) < toMinutes(start);

  return (
    <Sheet title={block ? 'Editar bloco' : 'Novo bloco na rotina'} onClose={close}>
      <form className="form" onSubmit={save}>
        <div className="field">
          <span>Tipo</span>
          <div className="chips">
            {KINDS.map((k) => (
              <button type="button" key={k} className="chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{BLOCK_KIND_LABEL[k]}</button>
            ))}
          </div>
        </div>
        <Field label="Nome (opcional)">
          <input className="input" placeholder={BLOCK_KIND_LABEL[kind]} value={title} onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="field-row">
          <Field label="Início">
            <input className="input" type="time" value={start} onChange={(e) => { setStart(e.target.value); setError(''); }} required />
          </Field>
          <Field label="Fim">
            <input className="input" type="time" value={end} onChange={(e) => { setEnd(e.target.value); setError(''); }} required />
          </Field>
        </div>
        {crossesMidnight && <div className="muted small">Termina no dia seguinte ({Math.round(durationMinutes(start, end) / 6) / 10} h).</div>}
        <Segmented
          label="Frequência"
          value={mode}
          onChange={setMode}
          options={[{ value: 'once', label: 'Só uma data' }, { value: 'repeat', label: 'Repete na semana' }]}
        />
        {mode === 'repeat' ? (
          <div className="chips" role="group" aria-label="Dias da semana">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button
                type="button"
                key={d}
                className="chip"
                aria-pressed={weekdays.includes(d)}
                onClick={() => { setWeekdays(weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d]); setError(''); }}
              >
                {WEEKDAYS_SHORT[d]}
              </button>
            ))}
          </div>
        ) : (
          <Field label="Data">
            <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          </Field>
        )}
        <Switch label="Horário flexível" hint="Pode ser movido quando o dia mudar" checked={flexible} onChange={setFlexible} />
        {error && <div className="error">{error}</div>}
        <button className="btn primary block" type="submit">Salvar</button>
        {block && (
          <button type="button" className="btn danger block" onClick={remove}>
            {block.date ? 'Apagar' : 'Apagar de todas as semanas'}
          </button>
        )}
      </form>
    </Sheet>
  );
}

/** Ações sobre uma ocorrência específica (um bloco num dia). */
export function OccurrenceSheet({ occ }: { occ: Occurrence }) {
  const { close, open } = useApp();
  const { block, date, status } = occ;
  const set = async (s: 'done' | 'skipped' | null) => {
    await setBlockStatus(db, block.id!, date, s);
    close();
  };
  return (
    <Sheet title={block.title} onClose={close}>
      <p className="muted" style={{ marginTop: 0 }}>
        {formatShortDate(date)} · {block.start}–{block.end} · {BLOCK_KIND_LABEL[block.kind]} · {block.flexible ? 'flexível' : 'horário fixo'}
      </p>
      <div className="option-list">
        {status !== 'done' && <button onClick={() => set('done')}>Feito</button>}
        <button onClick={() => open({ kind: 'move', occ })}>Mover para outro horário ou dia</button>
        {status !== 'skipped' && <button onClick={() => set('skipped')}>Hoje não vai acontecer</button>}
        {status && <button onClick={() => set(null)}>Voltar ao estado original</button>}
        <button onClick={() => open({ kind: 'block', block })}>{block.date ? 'Editar' : 'Editar bloco (todas as semanas)'}</button>
      </div>
    </Sheet>
  );
}

export function MoveSheet({ occ }: { occ: Occurrence }) {
  const { close } = useApp();
  const toast = useToast();
  const [date, setDate] = useState(addDays(occ.date, 1));
  const [start, setStart] = useState(occ.block.start);
  const [end, setEnd] = useState(occ.block.end);
  async function save(e: FormEvent) {
    e.preventDefault();
    await moveOccurrence(db, occ.block.id!, occ.date, date, start, end);
    close();
    toast({ text: `${occ.block.title} movido para ${formatShortDate(date)}, ${start}.` });
  }
  return (
    <Sheet title="Mover" onClose={close}>
      <form className="form" onSubmit={save}>
        <p className="muted" style={{ margin: 0 }}>
          Só esta ocorrência muda. {occ.block.date ? '' : 'As outras semanas continuam iguais.'}
        </p>
        <Field label="Novo dia">
          <input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
        </Field>
        <div className="field-row">
          <Field label="Início"><input className="input" type="time" value={start} onChange={(e) => setStart(e.target.value)} required /></Field>
          <Field label="Fim"><input className="input" type="time" value={end} onChange={(e) => setEnd(e.target.value)} required /></Field>
        </div>
        <button className="btn primary block" type="submit">Mover</button>
      </form>
    </Sheet>
  );
}
