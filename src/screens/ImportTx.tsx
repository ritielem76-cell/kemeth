import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { useApp } from '../context';
import { Icon } from '../components/Icon';
import { Check, Sheet, useToast } from '../components/ui';
import { formatShortDate } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { applyImport, IMPORT_PROMPT, parseImport, reviewImport, type ImportRow } from '../lib/importTx';

/**
 * Importar a planilha de gastos que está numa conversa com o Claude.
 * 1) copiar o pedido  2) colar a resposta  3) conferir linha por linha  4) importar.
 */
export function ImportTxSheet() {
  const { close } = useApp();
  const toast = useToast();
  const existing = useLiveQuery(() => db.transactions.toArray(), []);
  const [paste, setPaste] = useState('');
  const [rows, setRows] = useState<ImportRow[] | null>(null);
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
    const r = parseImport(paste);
    if (!r.length) return setError('Não encontrei linhas de gastos. Confira se colou a resposta inteira, com o bloco KEMETH-FINANCAS.');
    setRows(reviewImport(r, existing ?? []));
  }

  async function confirmImport() {
    if (!rows) return;
    const ids = await applyImport(db, rows);
    close();
    toast({
      text: `${ids.length} ${ids.length === 1 ? 'lançamento importado' : 'lançamentos importados'}.`,
      undo: () => void db.transactions.bulkDelete(ids),
    });
  }

  const toggle = (k: number) => setRows((rs) => rs && rs.map((r) => (r.key === k && !r.problem ? { ...r, include: !r.include } : r)));
  const chosen = rows?.filter((r) => r.include) ?? [];
  const spent = chosen.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amountCents!, 0);
  const got = chosen.filter((r) => r.type === 'income').reduce((s, r) => s + r.amountCents!, 0);
  const skipped = rows?.filter((r) => !r.include) ?? [];

  return (
    <Sheet title="Importar planilha" onClose={close}>
      {!rows ? (
        <div className="form">
          <p className="muted" style={{ margin: 0 }}>
            O Kemeth não acessa as suas conversas. Em vez disso: copie o pedido abaixo, cole na conversa do Claude onde está a planilha e traga a resposta de volta.
          </p>
          <pre className="preview" aria-label="Pedido para o Claude">{IMPORT_PROMPT}</pre>
          <button className="btn primary block" onClick={copy}><Icon name="copy" size={20} /> Copiar pedido</button>
          <label className="field">
            <span>Depois, cole aqui a resposta do Claude</span>
            <textarea className="input" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Cole a resposta inteira" style={{ minHeight: 120 }} />
          </label>
          {error && <div className="error">{error}</div>}
          <button className="btn block" onClick={read} disabled={!paste.trim() || !existing}>Conferir as linhas</button>
        </div>
      ) : (
        <div className="form">
          <p className="muted" style={{ margin: 0 }}>
            Confira antes de importar. Nada foi gravado ainda.
          </p>
          <div className="list">
            {rows.map((r) => (
              <div key={r.key} className={'row' + (r.include ? '' : ' skip')}>
                {r.problem ? <span style={{ width: 44 }} /> : <Check on={r.include} label={`Importar ${r.description}`} onToggle={() => toggle(r.key)} />}
                <div className="grow">
                  <div className="title">{r.description}</div>
                  <div className="meta">
                    {r.problem
                      ? `Não dá para importar: ${r.problem} (“${r.line.slice(0, 40)}”)`
                      : `${formatShortDate(r.date!)} · ${r.category}${r.status === 'planned' ? ' · a pagar' : ''}${r.duplicate ? ' · já existe no Kemeth' : ''}${r.beforeStart ? ' · antes do seu saldo inicial' : ''}`}
                  </div>
                </div>
                {r.amountCents != null && <span className={'num' + (r.type === 'income' ? ' pos' : '')}>{r.type === 'income' ? '+' : ''}{formatBRL(r.amountCents)}</span>}
              </div>
            ))}
          </div>
          {skipped.some((r) => r.beforeStart) && (
            <div className="muted small">
              Linhas anteriores ao seu saldo inicial vêm desmarcadas: esse dinheiro já saiu antes de você registrar o saldo, e importá-las diminuiria o “Disponível” de novo. Marque só se quiser mesmo.
            </div>
          )}
          <div className="muted small">
            {chosen.length} {chosen.length === 1 ? 'linha marcada' : 'linhas marcadas'}: gastos {formatBRL(spent)}{got ? `, entradas ${formatBRL(got)}` : ''}.
          </div>
          <button className="btn primary block" onClick={confirmImport} disabled={!chosen.length}>
            Importar {chosen.length} {chosen.length === 1 ? 'lançamento' : 'lançamentos'}
          </button>
          <div className="links"><button className="lk" onClick={() => setRows(null)}>Voltar e colar de novo</button></div>
        </div>
      )}
    </Sheet>
  );
}
