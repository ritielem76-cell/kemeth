import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { Sheet, useToast } from '../components/ui';
import { occurrencesOn, reorganizeCandidates } from '../lib/routine';
import { applyReorganize, type ReorgChoice } from '../lib/actions';
import { formatShortDate } from '../lib/dates';

/**
 * "Reorganizar meu dia": quando o planejado não aconteceu.
 * Mostra só o que ainda pode mudar (blocos flexíveis e prioridades em aberto)
 * e deixa a pessoa decidir item a item. Horários fixos ficam como estão.
 */
export function ReorganizeSheet() {
  const { close } = useApp();
  const toast = useToast();
  const { date, time } = useNow();
  const blocks = useLiveQuery(() => db.blocks.toArray(), []);
  const logs = useLiveQuery(() => db.logs.where('date').equals(date).toArray(), [date]);
  const tasks = useLiveQuery(() => db.tasks.filter((t) => !t.done).toArray(), []);

  const cand = useMemo(
    () => (blocks && logs && tasks ? reorganizeCandidates(occurrencesOn(blocks, logs, date), tasks, date, time) : null),
    [blocks, logs, tasks, date, time],
  );

  const [choices, setChoices] = useState<Record<string, ReorgChoice>>({});
  if (!cand) return null;

  const key = (kind: 'b' | 't', id?: number) => `${kind}${id}`;
  const choiceOf = (k: string, isOld = false): ReorgChoice => choices[k] ?? (isOld ? 'tomorrow' : 'keep');
  const set = (k: string, c: ReorgChoice) => setChoices({ ...choices, [k]: c });
  const total = cand.blocks.length + cand.tasks.length;

  async function apply() {
    const moved = await applyReorganize(
      db,
      date,
      cand!.blocks.map((o) => ({
        blockId: o.block.id!,
        start: o.block.start,
        end: o.block.end,
        choice: choiceOf(key('b', o.block.id)),
      })),
      cand!.tasks.map((t) => ({ taskId: t.id!, choice: choiceOf(key('t', t.id), t.focusDate! < date) })),
    );
    close();
    toast({ text: moved ? `Dia reorganizado. ${moved} ${moved === 1 ? 'item saiu' : 'itens saíram'} de hoje.` : 'Dia mantido como está.' });
  }

  const Options = ({ k, isOld, allowUnscheduled }: { k: string; isOld?: boolean; allowUnscheduled: string }) => (
    <div className="chips" style={{ marginTop: 8 }}>
      {(
        [
          ['keep', 'Manter hoje'],
          ['tomorrow', 'Amanhã'],
          ['unscheduled', allowUnscheduled],
        ] as [ReorgChoice, string][]
      ).map(([c, label]) => (
        <button key={c} type="button" className="chip" aria-pressed={choiceOf(k, isOld) === c} onClick={() => set(k, c)}>
          {label}
        </button>
      ))}
    </div>
  );

  return (
    <Sheet title="Reorganizar meu dia" onClose={close}>
      {total === 0 ? (
        <div className="empty">
          <p>Não há nada flexível pendente para reorganizar agora. Os horários fixos continuam como estão.</p>
          <button className="btn primary block" onClick={close}>Fechar</button>
        </div>
      ) : (
        <div className="form">
          <p className="muted" style={{ margin: 0 }}>
            O dia mudou; o plano pode mudar junto. Decida o que fica para hoje. Horários fixos não aparecem aqui.
          </p>

          {cand.tasks.length > 0 && (
            <div className="card">
              <h2>Prioridades</h2>
              {cand.tasks.map((t) => {
                const old = t.focusDate! < date;
                return (
                  <div key={t.id} className="row" style={{ display: 'block' }}>
                    <div className="title">{t.title}</div>
                    {old && <div className="meta">Era prioridade em {formatShortDate(t.focusDate!)}</div>}
                    <Options k={key('t', t.id)} isOld={old} allowUnscheduled="Sem data" />
                  </div>
                );
              })}
            </div>
          )}

          {cand.blocks.length > 0 && (
            <div className="card">
              <h2>Atividades flexíveis</h2>
              {cand.blocks.map((o) => (
                <div key={o.block.id} className="row" style={{ display: 'block' }}>
                  <div className="title">{o.block.title}</div>
                  <div className="meta">{o.block.start}–{o.block.end}</div>
                  <Options k={key('b', o.block.id)} allowUnscheduled="Hoje não" />
                </div>
              ))}
            </div>
          )}

          <button className="btn primary block" onClick={apply}>Aplicar</button>
        </div>
      )}
    </Sheet>
  );
}
