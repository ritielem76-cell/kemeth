import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Check, Sheet, Switch, useToast } from '../components/ui';
import { formatMonth, formatShortDate } from '../lib/dates';
import { formatBRL } from '../lib/money';
import {
  applyImport,
  canCreate,
  countActions,
  deleteImports,
  IMPORT_PROMPT,
  notFound,
  parseImport,
  prepareImport,
  previewImport,
  rowsToChange,
  rowsToImport,
  undoImport,
  type ImportAction,
  type ImportRow,
} from '../lib/importTx';

/**
 * Importar a planilha de gastos que está numa conversa com o Claude.
 * 1) copiar o pedido  2) colar a resposta  3) ver a prévia  4) importar (vira um lote).
 */
export function ImportTxSheet() {
  const { close } = useApp();
  const toast = useToast();
  const { date: today } = useNow();
  const existing = useLiveQuery(() => db.transactions.toArray(), []);
  const [paste, setPaste] = useState('');
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [skipDup, setSkipDup] = useState(true);
  const [replaceAll, setReplaceAll] = useState(false);
  // substituir tudo: o que está no Kemeth vai sair, então nada é "repetido" nem "encontrado"
  const base = () => (replaceAll ? [] : (existing ?? []));
  const [error, setError] = useState('');

  async function copy() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(IMPORT_PROMPT);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = IMPORT_PROMPT;
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    }
    toast({ text: ok ? 'Copiado. Cole na conversa onde está a planilha.' : 'Não consegui copiar. Toque e segure no texto para copiar.' });
  }

  function read() {
    setError('');
    const p = parseImport(paste);
    if (!p.found) return setError('Não encontrei a linha “KEMETH-FINANCAS”. Cole a resposta inteira do Claude, com o bloco até “FIM”.');
    if (!p.rows.length) return setError('O bloco está vazio: não há linhas entre “KEMETH-FINANCAS” e “FIM”.');
    setRows(prepareImport(p.rows, base()));
  }

  const set = (k: number, patch: Partial<ImportRow>) => setRows((rs) => rs && rs.map((r) => (r.key === k ? { ...r, ...patch } : r)));
  // ao ganhar um dia, a linha pode virar duplicada: recalcula
  const setDate = (k: number, date: string) =>
    setRows((rs) => rs && prepareImport(rs.map((r) => (r.key === k ? { ...r, date: date || undefined } : r)), base()));

  async function doImport() {
    if (!rows) return;
    const n = existing?.length ?? 0;
    if (replaceAll && n && !window.confirm(`Apagar os ${n} lançamentos que estão no Kemeth hoje (inclusive os registrados à mão) e gravar só os da planilha?\n\nDá para desfazer logo depois, no aviso que aparece.`)) return;
    const res = await applyImport(db, rows, skipDup, today, replaceAll);
    close();
    const text = summary(res.counts);
    if (text) toast({ text: text + '.', undo: () => void undoImport(db, res) });
  }

  if (!rows) {
    return (
      <Sheet title="Importar planilha" onClose={close}>
        <div className="form">
          <p className="muted" style={{ margin: 0 }}>
            O Kemeth não acessa as suas conversas. Copie o pedido abaixo, cole na conversa do Claude onde está a planilha e traga a resposta de volta.
          </p>
          <pre className="preview" aria-label="Pedido para o Claude">{IMPORT_PROMPT}</pre>
          <button className="btn primary block" onClick={copy}><Icon name="copy" size={20} /> Copiar pedido</button>
          <label className="field">
            <span>Depois, cole aqui a resposta do Claude</span>
            <textarea className="input" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Cole a resposta inteira" style={{ minHeight: 120 }} />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn block" onClick={read} disabled={!paste.trim() || !existing}>Ver a prévia</button>
        </div>
      </Sheet>
    );
  }

  const chosen = rowsToImport(rows, skipDup);
  const pv = previewImport(chosen);
  const counts = countActions(rows, skipDup);
  const changes = rowsToChange(rows);
  const missing = notFound(rows);
  const total = counts.novo + counts.pagar + counts.editar + counts.apagar;
  const target = (id?: number) => existing?.find((t) => t.id === id);
  const dups = rows.filter((r) => r.duplicate && !r.off);
  const undated = rows.filter((r) => r.action === 'novo' && !r.problem && r.wasUndated);
  const broken = rows.filter((r) => r.problem);

  return (
    <Sheet title="Importar planilha" onClose={close}>
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>Prévia. Nada foi gravado ainda.</p>

        {!!existing?.length && (
          <section className={replaceAll ? 'notice-block' : ''}>
            <Switch
              label="Apagar todos os lançamentos antes"
              hint={replaceAll ? `Os ${existing.length} lançamentos de hoje saem, inclusive os registrados à mão. Ficam só os da planilha.` : 'Desligado: a planilha se soma ao que já está no Kemeth.'}
              checked={replaceAll}
              onChange={(on) => {
                setReplaceAll(on);
                setRows((rs) => rs && prepareImport(rs, on ? [] : existing));
              }}
            />
          </section>
        )}

        <section aria-label="Resumo das ações" className="figures action-counts">
          <div><div className="label">Novos</div><div className="value">{counts.novo}</div></div>
          <div><div className="label">Pagos</div><div className="value">{counts.pagar}</div></div>
          <div><div className="label">Editados</div><div className="value">{counts.editar}</div></div>
          <div><div className="label">Apagados</div><div className="value">{counts.apagar}</div></div>
        </section>

        {missing.length > 0 && (
          <section className="notice-block" aria-label="Não encontrados">
            <div className="eyebrow">Não encontrados</div>
            <p className="small" style={{ margin: '4px 0 8px' }}>
              {missing.length === 1 ? 'Esta linha não achou' : 'Estas linhas não acharam'} um lançamento com a mesma data e descrição. Escolha o que fazer.
            </p>
            <div className="list">
              {missing.map((r) => (
                <div key={r.key} className="row bill-row">
                  <div className="grow">
                    <div className="title">{ACTION_LABEL[r.action]}: {r.description}</div>
                    <div className="meta">{formatShortDate(r.date!)}{r.amountCents ? ` · ${formatBRL(r.amountCents)}` : ''}</div>
                  </div>
                  {canCreate(r) ? (
                    <div className="seg-mini" role="group" aria-label={`O que fazer com ${r.description}`}>
                      <button className="btn small" aria-pressed={!r.createIfMissing} onClick={() => set(r.key, { createIfMissing: false })}>Ignorar</button>
                      <button className="btn small" aria-pressed={!!r.createIfMissing} onClick={() => set(r.key, { createIfMissing: true })}>Criar como novo</button>
                    </div>
                  ) : (
                    <span className="muted small">{r.action === 'apagar' ? 'nada a apagar' : 'sem valor: fica de fora'}</span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {changes.length > 0 && (
          <section aria-label="Mudanças em lançamentos existentes">
            <div className="eyebrow">Mudanças no que já está no Kemeth</div>
            <div className="list">
              {changes.map((r) => {
                const t = target(r.target);
                return (
                  <div key={r.key} className={'row' + (r.off ? ' skip' : '')}>
                    <Check on={!r.off} label={`${ACTION_LABEL[r.action]} ${r.description}`} onToggle={() => set(r.key, { off: !r.off })} />
                    <div className="grow">
                      <div className="title">{ACTION_LABEL[r.action]}: {t?.description ?? r.description}</div>
                      <div className="meta">
                        {formatShortDate(r.date!)}
                        {t && ` · ${formatBRL(t.amountCents)}`}
                        {changeText(r, t)}
                        {(r.matches ?? 0) > 1 && ` · há ${r.matches} iguais, só 1 muda`}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {pv.count > 0 && <section aria-label="Prévia por mês">
          <div className="list">
            {pv.months.map((m) => (
              <div key={m.month} className="row" style={{ minHeight: 44 }}>
                <div className="grow title">{cap(formatMonth(m.month + '-01'))}</div>
                <span className="num">{m.count} {m.count === 1 ? 'linha' : 'linhas'}</span>
              </div>
            ))}
          </div>
          <div className="figures" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div><div className="label">Total de entradas</div><div className="value pos">{formatBRL(pv.incomeCents)}</div></div>
            <div><div className="label">Total de gastos</div><div className="value">{formatBRL(pv.expenseCents)}</div></div>
          </div>
        </section>}

        {dups.length > 0 && (
          <section className="notice-block">
            <div className="eyebrow">Repetidas</div>
            <p className="small" style={{ margin: '4px 0 0' }}>
              {dups.length === 1 ? '1 linha tem' : `${dups.length} linhas têm`} a mesma data, descrição e valor de algo que já está no Kemeth (ou de outra linha desta planilha).
            </p>
            <Switch label="Pular as repetidas" hint={skipDup ? 'Elas não serão importadas.' : 'Elas serão importadas de novo.'} checked={skipDup} onChange={setSkipDup} />
            <details>
              <summary>Ver as repetidas</summary>
              <div className="list">
                {dups.map((r) => (
                  <div key={r.key} className="row" style={{ minHeight: 44 }}>
                    <div className="grow"><div className="title">{r.description}</div><div className="meta">{formatShortDate(r.date!)}</div></div>
                    <span className="num">{formatBRL(r.amountCents!)}</span>
                  </div>
                ))}
              </div>
            </details>
          </section>
        )}

        {undated.length > 0 && (
          <section>
            <div className="eyebrow">Sem data</div>
            <p className="muted small" style={{ margin: '4px 0 8px' }}>Escolha o dia. Sem dia, a linha fica de fora.</p>
            <div className="list">
              {undated.map((r) => (
                <div key={r.key} className="row">
                  <div className="grow">
                    <div className="title">{r.description}</div>
                    <div className="meta">{r.type === 'income' ? 'entrada' : 'gasto'} · {formatBRL(r.amountCents!)}{r.rawDate ? ` · “${r.rawDate}” não é uma data válida` : ''}</div>
                  </div>
                  <input className="input" type="date" style={{ width: 150 }} value={r.date ?? ''} onChange={(e) => setDate(r.key, e.target.value)} aria-label={`Dia de ${r.description}`} />
                </div>
              ))}
            </div>
          </section>
        )}

        {broken.length > 0 && (
          <div className="muted small">
            Fora da importação: {broken.map((r) => `${r.action === 'novo' ? '' : ACTION_LABEL[r.action].toLowerCase() + ' '}“${r.description}” (${r.problem})`).join('; ')}.
          </div>
        )}

        <details>
          <summary>Ver os lançamentos novos ({rows.filter((r) => r.action === 'novo' && !r.problem).length})</summary>
          <div className="list">
            {rows.filter((r) => r.action === 'novo' && !r.problem).map((r) => {
              const inn = chosen.includes(r);
              return (
                <div key={r.key} className={'row' + (inn ? '' : ' skip')}>
                  <Check on={!r.off} label={`Importar ${r.description}`} onToggle={() => set(r.key, { off: !r.off })} />
                  <div className="grow">
                    <div className="title">{r.description}</div>
                    <div className="meta">
                      {r.date ? formatShortDate(r.date) : 'sem data'} · {r.category}
                      {r.status === 'planned' ? (r.type === 'income' ? ' · a receber' : ' · a pagar') : ''}
                      {r.duplicate ? ' · repetida' : ''}
                    </div>
                  </div>
                  <span className={'num' + (r.type === 'income' ? ' pos' : '')}>{r.type === 'income' ? '+' : ''}{formatBRL(r.amountCents!)}</span>
                </div>
              );
            })}
          </div>
        </details>

        <button className="btn primary block" onClick={doImport} disabled={!total}>
          {total === pv.count ? `Importar ${pv.count} ${pv.count === 1 ? 'lançamento' : 'lançamentos'}` : `Aplicar ${total} ${total === 1 ? 'mudança' : 'mudanças'}`}
        </button>
        <div className="links"><button className="lk" onClick={() => setRows(null)}>Voltar e colar de novo</button></div>
      </div>
    </Sheet>
  );
}

const ACTION_LABEL: Record<ImportAction, string> = { novo: 'Novo', pagar: 'Pagar', editar: 'Editar', apagar: 'Apagar' };

const STATUS = (type: string, st?: string) => (st === 'planned' ? (type === 'income' ? 'a receber' : 'a pagar') : type === 'income' ? 'recebido' : 'pago');

/** O que muda, em palavras: "→ pago", "valor R$ 10,00 → R$ 12,00". */
function changeText(r: ImportRow, t?: { amountCents: number; type: string; category: string; status: string }): string {
  if (!t || r.action === 'apagar') return '';
  const c = r.change ?? {};
  const out: string[] = [];
  if (c.amountCents && c.amountCents !== t.amountCents) out.push(`valor → ${formatBRL(c.amountCents)}`);
  if (c.type && c.type !== t.type) out.push(c.type === 'income' ? '→ entrada' : '→ gasto');
  if (c.category && c.category !== t.category) out.push(`→ ${c.category}`);
  if (c.status && c.status !== t.status) out.push(`→ ${STATUS(c.type ?? t.type, c.status)}`);
  if (!out.length) out.push(c.status === 'done' ? 'já está pago' : 'nada muda');
  return ' · ' + out.join(' · ');
}

function summary(c: { novo: number; pagar: number; editar: number; apagar: number }): string {
  if (!c.pagar && !c.editar && !c.apagar) return c.novo ? `${c.novo} ${c.novo === 1 ? 'lançamento importado' : 'lançamentos importados'}` : '';
  const parts = [
    c.novo && `${c.novo} ${c.novo === 1 ? 'novo' : 'novos'}`,
    c.pagar && `${c.pagar} ${c.pagar === 1 ? 'pago' : 'pagos'}`,
    c.editar && `${c.editar} ${c.editar === 1 ? 'editado' : 'editados'}`,
    c.apagar && `${c.apagar} ${c.apagar === 1 ? 'apagado' : 'apagados'}`,
  ].filter(Boolean);
  return parts.join(', ');
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Lista de importações (lotes), para apagar uma ou todas. */
export function ImportBatchesSheet() {
  const { close } = useApp();
  const toast = useToast();
  const batches = useLiveQuery(() => db.imports.orderBy('createdAt').reverse().toArray(), []);
  const txs = useLiveQuery(() => db.transactions.where('importId').above(0).toArray(), []);
  if (!batches || !txs) return null;

  const countOf = (id: number) => txs.filter((t) => t.importId === id).length;
  const when = (ms: number) => {
    const d = new Date(ms);
    return `${d.toLocaleDateString('pt-BR')} às ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  };

  async function remove(ids: number[], what: string) {
    const n = ids.reduce((s, id) => s + countOf(id), 0);
    const ok = window.confirm(`Apagar ${n} ${n === 1 ? 'lançamento' : 'lançamentos'} ${what}?\n\nSó saem os lançamentos que vieram da planilha. O que você registrou à mão continua.`);
    if (!ok) return;
    const removed = await deleteImports(db, ids);
    toast({ text: `${removed} ${removed === 1 ? 'lançamento apagado' : 'lançamentos apagados'}.` });
    if (ids.length === batches!.length) close();
  }

  return (
    <Sheet title="Planilhas importadas" onClose={close}>
      <div className="form">
        <p className="muted" style={{ margin: 0 }}>Cada importação fica guardada separada. Apagar uma importação tira só os lançamentos que vieram dela.</p>
        {batches.length === 0 ? (
          <div className="empty"><p>Nenhuma planilha importada.</p></div>
        ) : (
          <div className="list">
            {batches.map((b) => {
              const n = countOf(b.id!);
              return (
                <div key={b.id} className="row">
                  <div className="grow">
                    <div className="title">{when(b.createdAt)}</div>
                    <div className="meta">
                      {n} {n === 1 ? 'lançamento' : 'lançamentos'}
                      {b.legacy && ' · importação antiga, reconhecida pelo horário'}
                    </div>
                  </div>
                  <button className="btn soft small" onClick={() => remove([b.id!], `da importação de ${when(b.createdAt)}`)}>Apagar</button>
                </div>
              );
            })}
          </div>
        )}
        {batches.length > 1 && (
          <button className="btn block" onClick={() => remove(batches.map((b) => b.id!), `de todas as ${batches.length} importações`)}>
            Apagar todas as importações
          </button>
        )}
      </div>
    </Sheet>
  );
}
