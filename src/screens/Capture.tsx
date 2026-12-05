import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import type { Relato, TaskState } from '../db/types';
import { useApp, useNow } from '../context';
import { Icon } from '../components/Icon';
import { Switch, useToast } from '../components/ui';
import {
  applyDraft,
  buildCapturePrompt,
  buildContextPrompt,
  buildFollowUpPrompt,
  draftReady,
  makeDraft,
  norm,
  parseKemeth,
  parseOffline,
  saveFact,
  soundsOverloaded,
  STATE_LABEL,
  type Draft,
  type DraftTask,
  type KnownItems,
} from '../lib/claude';
import { addDays, formatShortDate, relativeDue } from '../lib/dates';
import { formatBRL } from '../lib/money';
import { monthSummary, upcomingBills } from '../lib/finance';
import { occurrencesOn } from '../lib/routine';
import { focusTasks, nextStep } from '../lib/tasks';
import { goldBurst } from '../lib/fx';
import { lastCheckin } from './Now';

type Stage = 'write' | 'share' | 'confirm' | 'plan' | 'list';

/** Suas próprias frases sobre a casa, usadas só como texto inicial do primeiro relato. */
const SEED =
  'Minha casa está desorganizada. Nada está em andamento. Os móveis que comprei ainda estão nas caixas. Os ambientes ainda precisam ser preparados e organizados.';

const ENERGY_LABEL = { low: 'baixa', mid: 'média', high: 'alta' } as const;
const CYCLE: (TaskState | 'feito')[] = ['nc', 'and', 'feito', 'conf'];

interface Ask {
  kind: 'claim' | 'question';
  text: string;
  task?: DraftTask;
}

/**
 * Contar (captura livre) e Conversar com Claude.
 * Nada sai do aparelho sem você tocar em "Copiar". Nada entra sem você aprovar.
 */
export function Capture({ mode, stage: initialStage }: { mode: 'capture' | 'context'; stage?: 'write' | 'list' }) {
  const { open, close } = useApp();
  const toast = useToast();
  const { date, time } = useNow();
  const [stage, setStage] = useState<Stage>(mode === 'context' ? 'share' : (initialStage ?? 'write'));
  const [relato, setRelato] = useState<Relato | null>(null);
  const [text, setText] = useState('');
  const [savedFlash, setSavedFlash] = useState(true);
  const [inc, setInc] = useState({ facts: true, known: true, tasks: true, routine: true, finance: false, energy: true });
  const [wish, setWish] = useState('');
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [paste, setPaste] = useState('');
  const [error, setError] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [asks, setAsks] = useState<Ask[]>([]);
  const [askIdx, setAskIdx] = useState(0);
  const [answers, setAnswers] = useState<{ q: string; a: string }[]>([]);
  const [answer, setAnswer] = useState('');
  const [swap, setSwap] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [openRel, setOpenRel] = useState<number | null>(null);
  const saveTimer = useRef<number>(0);
  const approveBtn = useRef<HTMLButtonElement>(null);

  const facts = useLiveQuery(() => db.facts.orderBy('id').toArray(), []) ?? [];
  const relatos = useLiveQuery(() => db.relatos.orderBy('createdAt').reverse().toArray(), []);
  const projects = useLiveQuery(() => db.projects.toArray(), []) ?? [];
  const tasks = useLiveQuery(() => db.tasks.toArray(), []) ?? [];
  const purchases = useLiveQuery(() => db.purchases.toArray(), []) ?? [];
  const blocks = useLiveQuery(() => db.blocks.toArray(), []) ?? [];
  const logs = useLiveQuery(() => db.logs.toArray(), []) ?? [];
  const txs = useLiveQuery(() => db.transactions.toArray(), []) ?? [];
  const bills = useLiveQuery(() => db.bills.toArray(), []) ?? [];

  // carrega o rascunho em aberto (ou o texto inicial, se for o primeiro relato)
  useEffect(() => {
    if (mode !== 'capture' || relatos === undefined || relato) return;
    const draftRel = relatos.find((r) => r.status === 'draft');
    if (draftRel) {
      setRelato(draftRel);
      setText(draftRel.text);
    } else if (!relatos.length) setText(SEED);
  }, [relatos, mode, relato]);

  const known: KnownItems = useMemo(() => ({ projects, tasks, purchases }), [projects, tasks, purchases]);

  async function persist(value: string): Promise<number | undefined> {
    const now = Date.now();
    if (relato?.id != null) {
      await db.relatos.update(relato.id, { text: value, updatedAt: now });
      return relato.id;
    }
    if (!value.trim()) return undefined;
    const id = (await db.relatos.add({ text: value, status: 'draft', createdAt: now, updatedAt: now })) as number;
    setRelato({ id, text: value, status: 'draft', createdAt: now, updatedAt: now });
    return id;
  }

  function onType(v: string) {
    setText(v);
    setSavedFlash(false);
    clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(async () => {
      await persist(v);
      setSavedFlash(true);
    }, 400);
  }
  useEffect(() => () => clearTimeout(saveTimer.current), []);

  /* ---------- o texto que vai para o Claude ---------- */

  const contextSections = (): string[] => {
    const out: string[] = [];
    if (inc.tasks) {
      const open = tasks.filter((t) => !t.done);
      const focus = focusTasks(open, date);
      const rest = open.filter((t) => t.focusDate !== date).slice(0, 12);
      const line = (t: (typeof tasks)[number]) => {
        const step = nextStep(t);
        return `- ${t.title}${t.dueDate ? ` (prazo ${formatShortDate(t.dueDate)})` : ''}${t.state && t.state !== 'nc' ? ` [${STATE_LABEL[t.state].toLowerCase()}]` : ''}${step ? ` — próximo passo: ${step.text}` : ''}`;
      };
      out.push(`[Tarefas]\nPrioridades de hoje:\n${focus.map(line).join('\n') || '- nenhuma escolhida'}\nOutras em aberto:\n${rest.map(line).join('\n') || '- nenhuma'}`);
    }
    if (inc.routine) {
      const day = (d: string) => occurrencesOn(blocks, logs, d).map((o) => `- ${o.block.start}–${o.block.end} ${o.block.title}${o.block.flexible ? ' (flexível)' : ''}${o.status === 'done' ? ' [feito]' : ''}`).join('\n') || '- nada agendado';
      out.push(`[Rotina]\nHoje (${formatShortDate(date)}, agora ${time}):\n${day(date)}\nAmanhã:\n${day(addDays(date, 1))}`);
    }
    if (inc.finance) {
      const s = monthSummary(txs, bills, date);
      const due = upcomingBills(bills, date, 10).map((b) => `- ${b.name}: ${formatBRL(b.amountCents)}, ${relativeDue(b.dueDate, date)}`).join('\n') || '- nenhum';
      out.push(`[Finanças, só totais e vencimentos]\nDisponível agora: ${formatBRL(s.availableCents)}\nSobra prevista no fim do mês: ${formatBRL(s.leftoverCents)}\nVencimentos nos próximos 10 dias:\n${due}`);
    }
    if (inc.energy) out.push(`[Energia e tempo]\nEnergia agora: ${ENERGY_LABEL[lastCheckin.energy]}. Tempo livre: cerca de ${lastCheckin.minutes} minutos.`);
    return out;
  };

  const prompt =
    followUp ??
    (mode === 'context'
      ? buildContextPrompt({ sections: contextSections(), wish, facts, includeFacts: inc.facts })
      : buildCapturePrompt({ relato: text, facts, known, includeFacts: inc.facts, includeKnown: inc.known }));

  async function copyAndOpen() {
    let ok = false;
    try {
      await navigator.clipboard.writeText(prompt);
      ok = true;
    } catch {
      const ta = document.createElement('textarea');
      ta.value = prompt;
      document.body.appendChild(ta);
      ta.select();
      ok = document.execCommand('copy');
      ta.remove();
    }
    if (!ok) return toast({ text: 'Não consegui copiar. Toque e segure no texto para copiar.' });
    toast({ text: 'Copiado. Cole no Claude e, depois, traga a resposta.' });
    window.open('https://claude.ai/new', '_blank', 'noopener');
  }

  async function goShare() {
    if (!text.trim()) return toast({ text: 'Escreva ou fale alguma coisa primeiro.' });
    clearTimeout(saveTimer.current);
    await persist(text);
    setFollowUp(null);
    setStage('share');
  }

  /* ---------- leitura da resposta ---------- */

  function startReview(d: Draft) {
    const claims: Ask[] = d.tasks
      .filter((t) => t.claimed)
      .map((t) => ({
        kind: 'claim',
        task: t,
        text: t.claimed === 'feito' ? `O Claude entendeu que “${t.title}” já foi feito. Está certo?` : `O Claude entendeu que “${t.title}” está em andamento. Está certo?`,
      }));
    const qs: Ask[] = d.questions.map((q) => ({ kind: 'question', text: q }));
    setDraft(d);
    setAsks([...claims, ...qs]);
    setAskIdx(0);
    setAnswers([]);
    setAnswer('');
    setShowAll(false);
    setStage(claims.length + qs.length ? 'confirm' : 'plan');
  }

  async function readReply() {
    setError('');
    const p = parseKemeth(paste);
    if (!p.found) {
      setError('Não encontrei o bloco KEMETH na resposta. Peça ao Claude: “responda de novo terminando com o bloco KEMETH”.');
      return;
    }
    if (relato?.id != null) await db.relatos.update(relato.id, { reply: paste, updatedAt: Date.now() });
    startReview(makeDraft(p, known, blocks));
  }

  function readOffline() {
    setError('');
    const p = parseOffline(text);
    if (!p.tasks.length && !p.purchases.length) {
      setError('A leitura sem internet não encontrou tarefas nem compras. Ela só reconhece frases como “preciso…”, “tenho que…” e “comprar…”.');
      return;
    }
    startReview(makeDraft(p, known, blocks));
  }

  /* ---------- confirmação ---------- */

  const ask = asks[askIdx];
  function nextAsk(after?: () => void) {
    const go = () => {
      after?.();
      setAnswer('');
      if (askIdx + 1 < asks.length) setAskIdx(askIdx + 1);
      else setStage('plan');
    };
    setSwap(true);
    setTimeout(() => {
      go();
      setSwap(false);
    }, 190);
  }
  function answerClaim(v: 'yes' | 'no' | 'unsure') {
    const t = ask.task!;
    nextAsk(() =>
      setDraft((d) =>
        d && {
          ...d,
          tasks: d.tasks.map((x) =>
            x.key === t.key ? { ...x, state: v === 'yes' ? (t.claimed === 'feito' ? 'feito' : 'and') : v === 'no' ? 'nc' : 'conf', corrected: v !== 'unsure' } : x,
          ),
        },
      ),
    );
  }
  async function answerQuestion() {
    const a = answer.trim();
    if (!a) return;
    const q = ask.text;
    await saveFact(db, 'q:' + norm(q), `${q} ${a}`, 'resposta sua');
    nextAsk(() => setAnswers((list) => [...list, { q, a }]));
  }

  /* ---------- plano ---------- */

  const ready = draft ? draftReady(draft) : [];
  const first = draft && (ready.find((t) => draft.firstStep && norm(t.title) === norm(draft.firstStep)) ?? ready[0]);
  const after = ready.find((t) => t !== first);
  const included = draft ? draft.tasks.filter((t) => t.include) : [];
  const openCount = included.filter((t) => t.state !== 'feito').length;
  const overloaded = !!draft && (draft.overload || soundsOverloaded(text) || openCount > 5);

  function cycleState(t: DraftTask) {
    const next = CYCLE[(CYCLE.indexOf(t.state) + 1) % CYCLE.length];
    setDraft((d) => d && { ...d, tasks: d.tasks.map((x) => (x.key === t.key ? { ...x, state: next, corrected: true } : x)) });
  }
  function toggleInclude(kind: 'tasks' | 'purchases' | 'events', key: string) {
    setDraft((d) => d && { ...d, [kind]: (d[kind] as { key: string; include: boolean }[]).map((x) => (x.key === key ? { ...x, include: !x.include } : x)) });
  }

  async function approve() {
    if (!draft) return;
    const res = await applyDraft(db, draft, mode === 'capture' ? relato?.id : undefined);
    goldBurst(approveBtn.current, 16);
    toast({ text: `Plano aprovado: ${res.created} novo${res.created === 1 ? '' : 's'}, ${res.updated} atualizado${res.updated === 1 ? '' : 's'}.` });
    setRelato(null);
    setText('');
    setDraft(null);
    setPaste('');
    setStage(mode === 'capture' ? 'list' : 'write');
    if (mode === 'context') close();
  }

  const groups = useMemo(() => {
    if (!draft) return [] as [string, DraftTask[]][];
    const m = new Map<string, DraftTask[]>();
    for (const t of draft.tasks) {
      const g = [t.project ?? (draft.projects.length === 1 ? draft.projects[0] : ''), t.area].filter(Boolean).join(' · ') || 'Tarefas';
      m.set(g, [...(m.get(g) ?? []), t]);
    }
    return [...m.entries()];
  }, [draft]);

  /* ---------- tela ---------- */

  const step = { write: 1, share: 2, confirm: 3, plan: 4, list: 0 }[stage];
  const Dots = () =>
    step ? (
      <span className="dots" aria-label={`Etapa ${step} de 4`}>
        {[1, 2, 3, 4].map((i) => <i key={i} className={i === step ? 'on' : i < step ? 'past' : ''} />)}
      </span>
    ) : null;
  const back = (to: Stage | 'close') => (
    <button className="icon-btn" aria-label={to === 'close' ? 'Fechar' : 'Voltar'} onClick={() => (to === 'close' ? close() : setStage(to))}>
      <Icon name={to === 'close' ? 'close' : 'left'} />
    </button>
  );
  const title = mode === 'context' && stage === 'share' ? 'Conversar com Claude' : { write: 'Contar', share: 'Organizar', confirm: 'Confirmar', plan: 'Plano', list: 'Relatos' }[stage];

  return (
    <div className="full" role="dialog" aria-modal="true" aria-label={title}>
      <div className="inner" key={stage}>
        <div className="topbar">
          {back(stage === 'write' || (mode === 'context' && stage === 'share') ? 'close' : stage === 'share' ? 'write' : stage === 'confirm' ? 'share' : stage === 'plan' ? (asks.length ? 'confirm' : 'share') : 'write')}
          <h1>{title}</h1>
          <Dots />
        </div>

        {stage === 'write' && (
          <>
            <p className="muted" style={{ margin: 0 }}>Escreva ou fale do jeito que vier, sem organizar. Isso vem depois.</p>
            {text === SEED && !relato && <div className="kind">Texto inicial: as suas palavras sobre a casa. Pode apagar ou continuar.</div>}
            <textarea className="big-input" value={text} onChange={(e) => onType(e.target.value)} aria-label="Seu relato" placeholder="O que está acontecendo?" />
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
              <span className="muted small mini"><Icon name="mic" size={18} />Para falar, use o microfone do teclado</span>
              {relato && <span className="saved" style={{ opacity: savedFlash ? 1 : 0.35 }}><i />Salvo</span>}
            </div>
            <button className="btn primary block" onClick={goShare}>Organizar este relato</button>
            <div className="links">
              <button className="lk" onClick={() => setStage('list')}>Relatos e o que o Kemeth já sabe</button>
            </div>
            <div className="xp">
              <div className="muted small" style={{ fontWeight: 700, paddingTop: 12 }}>Ou registrar direto</div>
              <div className="links" style={{ justifyContent: 'flex-start', marginLeft: -8 }}>
                <button className="lk" onClick={() => open({ kind: 'task' })}>Tarefa</button>
                <button className="lk" onClick={() => open({ kind: 'block' })}>Compromisso</button>
                <button className="lk" onClick={() => open({ kind: 'tx', type: 'expense' })}>Gasto</button>
                <button className="lk" onClick={() => open({ kind: 'tx', type: 'income' })}>Entrada</button>
                <button className="lk" onClick={() => open({ kind: 'bill' })}>Conta a pagar</button>
              </div>
            </div>
          </>
        )}

        {stage === 'share' && (
          <>
            {followUp ? (
              <p className="muted" style={{ margin: 0 }}>Este texto leva as suas respostas de volta ao Claude, na mesma conversa.</p>
            ) : (
              <div>
                <div className="eyebrow">O que vai para o Claude</div>
                {mode === 'capture' ? (
                  <>
                    <Switch label="O que o Kemeth já sabe" hint={facts.length ? `${facts.length} ${facts.length === 1 ? 'fato confirmado' : 'fatos confirmados'} por você` : 'Nada ainda'} checked={inc.facts} onChange={(v) => setInc({ ...inc, facts: v })} />
                    <Switch label="Projetos e tarefas que já existem" hint="Para o Claude usar os mesmos nomes e não duplicar" checked={inc.known} onChange={(v) => setInc({ ...inc, known: v })} />
                  </>
                ) : (
                  <>
                    <Switch label="Tarefas e prioridades" checked={inc.tasks} onChange={(v) => setInc({ ...inc, tasks: v })} />
                    <Switch label="Rotina de hoje e amanhã" checked={inc.routine} onChange={(v) => setInc({ ...inc, routine: v })} />
                    <Switch label="Finanças" hint="Só totais e vencimentos" checked={inc.finance} onChange={(v) => setInc({ ...inc, finance: v })} />
                    <Switch label="Energia e tempo agora" checked={inc.energy} onChange={(v) => setInc({ ...inc, energy: v })} />
                    <Switch label="O que o Kemeth já sabe" checked={inc.facts} onChange={(v) => setInc({ ...inc, facts: v })} />
                    <label className="field" style={{ marginTop: 8 }}>
                      <span>O que você quer do Claude agora?</span>
                      <textarea className="input" value={wish} onChange={(e) => setWish(e.target.value)} placeholder="Ex.: me ajude a decidir o que fazer agora" />
                    </label>
                  </>
                )}
              </div>
            )}
            <div>
              <pre className="preview" aria-label="Texto que será copiado">{prompt}</pre>
              <div className="muted small" style={{ marginTop: 6 }}>Este é o texto inteiro, exatamente como será copiado. Nada é enviado pelo Kemeth.</div>
            </div>
            <button className="btn primary block" onClick={copyAndOpen}><Icon name="copy" size={20} /> Copiar e abrir o Claude</button>
            <label className="field">
              <span>Depois, cole aqui a resposta do Claude</span>
              <textarea className="input" value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="Cole a resposta inteira" style={{ minHeight: 120 }} />
            </label>
            {error && <div className="error">{error}</div>}
            <button className="btn block" onClick={readReply} disabled={!paste.trim()}>Ler a resposta</button>
            {mode === 'capture' && !followUp && (
              <div className="links"><button className="lk" onClick={readOffline}>Organizar sem internet (leitura simples)</button></div>
            )}
          </>
        )}

        {stage === 'confirm' && draft && ask && (
          <>
            <p className="muted" style={{ margin: 0 }}>
              Encontrei {included.length} {included.length === 1 ? 'tarefa' : 'tarefas'}
              {draft.purchases.length ? `, ${draft.purchases.length} ${draft.purchases.length === 1 ? 'compra' : 'compras'}` : ''}
              {draft.events.length ? ` e ${draft.events.length} ${draft.events.length === 1 ? 'compromisso' : 'compromissos'}` : ''}. Antes, {asks.length === 1 ? 'uma pergunta' : `${asks.length} perguntas`}.
            </p>
            {facts.length > 0 && (
              <div className="known"><Icon name="check" size={16} /><span>Já confirmado por você, não pergunto de novo: {facts.slice(0, 2).map((f) => f.text).join(' ')}{facts.length > 2 ? ' …' : ''}</span></div>
            )}
            <div className={'question' + (swap ? ' out' : '')}>
              <div className="eyebrow">Pergunta {askIdx + 1} de {asks.length}</div>
              <div className="big">{ask.text}</div>
              {ask.kind === 'claim' ? (
                <div className="chips">
                  <button className="chip" onClick={() => answerClaim('yes')}>{ask.task!.claimed === 'feito' ? 'Sim, já fiz' : 'Sim, já comecei'}</button>
                  <button className="chip" onClick={() => answerClaim('no')}>Não, ainda não</button>
                  <button className="chip" onClick={() => answerClaim('unsure')}>Não sei</button>
                </div>
              ) : (
                <>
                  <input className="input" value={answer} onChange={(e) => setAnswer(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && answerQuestion()} placeholder="Sua resposta" aria-label="Sua resposta" />
                  <button className="btn primary block" onClick={answerQuestion} disabled={!answer.trim()}>Continuar</button>
                </>
              )}
              <div className="links"><button className="lk" onClick={() => nextAsk()}>Responder depois</button></div>
            </div>
          </>
        )}

        {stage === 'plan' && draft && (
          <>
            {answers.length > 0 && (
              <div className="card">
                <div className="eyebrow">Suas respostas mudam o plano</div>
                <p className="muted small" style={{ marginTop: 0 }}>Para o Claude refazer o plano com elas, leve as respostas de volta. Ou siga com o plano como está.</p>
                <button
                  className="btn soft block"
                  onClick={() => {
                    setFollowUp(buildFollowUpPrompt(answers));
                    setPaste('');
                    setStage('share');
                  }}
                >
                  Levar respostas ao Claude
                </button>
              </div>
            )}
            <div className="banner">
              <i />
              <span>
                {overloaded
                  ? `${openCount > 5 ? `São ${openCount} tarefas. ` : ''}${draft.overload || soundsOverloaded(text) ? 'Você parece sobrecarregada. ' : ''}Por isso, primeiro só o próximo passo.`
                  : 'O plano completo está recolhido. Abra quando quiser.'}
              </span>
            </div>
            <section className="card next-card">
              <div className="eyebrow">Próximo passo</div>
              {first ? (
                <>
                  <div className="big">{first.title}</div>
                  <div className="muted small" style={{ marginTop: 6 }}>
                    {first.minutes ? `Cerca de ${first.minutes} min · ` : ''}não depende de nada
                  </div>
                  {after && !overloaded && <div className="after">Depois: {after.title}</div>}
                </>
              ) : (
                <div className="muted">Nenhuma tarefa pronta para começar. Veja as dúvidas no plano completo.</div>
              )}
            </section>

            <div className={'xp' + (showAll ? ' open' : '')}>
              <button className="xph" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
                <span style={{ flex: 1, fontWeight: 700 }}>
                  Ver o plano completo ({included.length} {included.length === 1 ? 'tarefa' : 'tarefas'}
                  {draft.purchases.length ? `, ${draft.purchases.length} ${draft.purchases.length === 1 ? 'compra' : 'compras'}` : ''}
                  {draft.events.length ? `, ${draft.events.length} ${draft.events.length === 1 ? 'compromisso' : 'compromissos'}` : ''})
                </span>
                <Icon name="chev" size={16} />
              </button>
              <div className="xpb">
                <div>
                  <div className="it" style={{ paddingBottom: 12 }}>
                    <div className="muted small">Toque no estado para corrigir. Desmarque o que não quiser.</div>
                    {groups.map(([g, list]) => (
                      <div className="grp" key={g}>
                        <h3>{g}</h3>
                        {list.map((t) => (
                          <div key={t.key} className={'trow' + (t.include ? '' : ' off')}>
                            <input type="checkbox" checked={t.include} onChange={() => toggleInclude('tasks', t.key)} aria-label={`Incluir ${t.title}`} style={{ width: 22, height: 22, marginTop: 6, accentColor: 'var(--accent)' }} />
                            <div className="grow">
                              <div style={{ fontWeight: 700 }}>{t.title}</div>
                              {t.deps.length > 0 && <div className="dep">depois de: {t.deps.join('; ')}</div>}
                              {t.existingId != null && <div className="muted small">já existe: será atualizada, sem duplicar</div>}
                            </div>
                            <button className={'state ' + t.state} onClick={() => cycleState(t)} aria-label={`Estado de ${t.title}: ${STATE_LABEL[t.state]}. Tocar para mudar.`}>
                              {STATE_LABEL[t.state]}
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}
                    {draft.purchases.length > 0 && (
                      <div className="grp">
                        <h3>Compras</h3>
                        {draft.purchases.map((b) => (
                          <div key={b.key} className={'trow' + (b.include ? '' : ' off')}>
                            <input type="checkbox" checked={b.include} onChange={() => toggleInclude('purchases', b.key)} aria-label={`Incluir ${b.name}`} style={{ width: 22, height: 22, marginTop: 4, accentColor: 'var(--accent)' }} />
                            <div className="grow">
                              <div style={{ fontWeight: 700 }}>{b.name}</div>
                              {b.before.length > 0 && <div className="dep">antes de: {b.before.join('; ')}</div>}
                              {b.existingId != null && <div className="muted small">já está na lista de compras</div>}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                    {draft.events.length > 0 && (
                      <div className="grp">
                        <h3>Compromissos</h3>
                        {draft.events.map((e) => (
                          <div key={e.key} className={'trow' + (e.include ? '' : ' off')}>
                            <input type="checkbox" checked={e.include} disabled={!e.date || !e.start || e.duplicate} onChange={() => toggleInclude('events', e.key)} aria-label={`Incluir ${e.title}`} style={{ width: 22, height: 22, marginTop: 4, accentColor: 'var(--accent)' }} />
                            <div className="grow">
                              <div style={{ fontWeight: 700 }}>{e.title}</div>
                              <div className="muted small">
                                {e.date ? formatShortDate(e.date) : 'sem data'} {e.start ? `· ${e.start}${e.end ? '–' + e.end : ''}` : ''}
                                {e.duplicate ? ' · já está na agenda' : !e.date || !e.start ? ' · falta data ou horário' : ''}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
            <button className="btn primary block" ref={approveBtn} onClick={approve}>Aprovar plano</button>
            <p className="muted small" style={{ margin: 0, textAlign: 'center' }}>
              Tarefas vão para Tarefas, compras para a lista de compras e compromissos para a Rotina. O relato original continua salvo.
            </p>
          </>
        )}

        {stage === 'list' && (
          <>
            <div>
              <div className="eyebrow">Relatos salvos</div>
              {!relatos?.length && <div className="empty">Nenhum relato ainda.</div>}
              {relatos?.map((r) => (
                <div key={r.id} className={'xp' + (openRel === r.id ? ' open' : '')}>
                  <button className="xph" aria-expanded={openRel === r.id} onClick={() => setOpenRel(openRel === r.id ? null : r.id!)}>
                    <span style={{ flex: 1 }}>
                      <span style={{ display: 'block', fontWeight: 700 }}>{new Date(r.createdAt).toLocaleDateString('pt-BR')} · {r.text.slice(0, 40)}{r.text.length > 40 ? '…' : ''}</span>
                      <span className="muted small">{r.status === 'organized' ? `Organizado${r.itemCount ? ` · ${r.itemCount} itens` : ''}` : 'Rascunho'}</span>
                    </span>
                    <Icon name="chev" size={16} />
                  </button>
                  <div className="xpb">
                    <div>
                      <div className="it" style={{ paddingBottom: 10 }}>
                        <p style={{ whiteSpace: 'pre-wrap', margin: '0 0 6px' }}>{r.text}</p>
                        <button
                          className="lk"
                          style={{ marginLeft: -8 }}
                          onClick={async () => {
                            const now = Date.now();
                            const id = (await db.relatos.add({ text: r.text, status: 'draft', createdAt: now, updatedAt: now })) as number;
                            setRelato({ id, text: r.text, status: 'draft', createdAt: now, updatedAt: now });
                            setText(r.text);
                            setStage('write');
                            toast({ text: 'Você edita uma cópia. O original continua salvo.' });
                          }}
                        >
                          Corrigir ou reutilizar
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
            <div>
              <div className="eyebrow">O que o Kemeth já sabe</div>
              <p className="muted small" style={{ margin: '0 0 4px' }}>Vai junto nos resumos para o Claude, para ele não contradizer você.</p>
              {!facts.length && <div className="empty">Nada ainda. As suas confirmações e correções aparecem aqui.</div>}
              {facts.map((f) => (
                <div key={f.id} className="row">
                  <div className="grow">
                    <div>{f.text}</div>
                    <div className="meta">{f.source}</div>
                  </div>
                  <button className="lk" onClick={() => db.facts.delete(f.id!)}>Esquecer</button>
                </div>
              ))}
            </div>
            {relato === null && (
              <button className="btn primary block" onClick={() => setStage('write')}>Contar algo novo</button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
