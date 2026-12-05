import { ImportBatchesSheet, ImportTxSheet } from './screens/ImportTx';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { AppContext, type Overlay, type Tab } from './context';
import { Icon, type IconName } from './components/Icon';
import { ToastProvider } from './components/ui';
import { Home } from './screens/Home';
import { Tasks } from './screens/Tasks';
import { Routine } from './screens/Routine';
import { Finance } from './screens/Finance';
import { SettingsSheet } from './screens/Settings';
import { Focus } from './screens/Focus';
import { FocusBar, FocusWatcher } from './components/FocusBar';
import { ReorganizeSheet } from './screens/Reorganize';
import { NowSheet } from './screens/Now';
import { Capture } from './screens/Capture';
import { installRipple, motionReduced } from './lib/fx';
import {
  BillSheet,
  BlockSheet,
  FocusPickerSheet,
  MoveSheet,
  OccurrenceSheet,
  PaySheet,
  QuickAddSheet,
  TaskSheet,
  TxSheet,
} from './screens/forms';

const TABS: { tab: Tab; label: string; icon: IconName; col: number }[] = [
  { tab: 'home', label: 'Hoje', icon: 'home', col: 0 },
  { tab: 'tasks', label: 'Tarefas', icon: 'tasks', col: 1 },
  { tab: 'routine', label: 'Rotina', icon: 'routine', col: 3 },
  { tab: 'finance', label: 'Finanças', icon: 'finance', col: 4 },
];

function OverlayView({ o }: { o: Overlay }) {
  switch (o.kind) {
    case 'quick': return <QuickAddSheet />;
    case 'task': return <TaskSheet task={o.task} />;
    case 'tx': return <TxSheet type={o.type} tx={o.tx} />;
    case 'bill': return <BillSheet bill={o.bill} />;
    case 'pay': return <PaySheet bill={o.bill} />;
    case 'block': return <BlockSheet block={o.block} date={o.date} />;
    case 'occurrence': return <OccurrenceSheet occ={o.occ} />;
    case 'move': return <MoveSheet occ={o.occ} />;
    case 'focusPicker': return <FocusPickerSheet />;
    case 'reorganize': return <ReorganizeSheet />;
    case 'settings': return <SettingsSheet />;
    case 'focus': return <Focus task={o.task} />;
    case 'now': return <NowSheet />;
    case 'importTx': return <ImportTxSheet />;
    case 'imports': return <ImportBatchesSheet />;
    case 'capture': return <Capture mode={o.mode ?? 'capture'} stage={o.stage} />;
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [dir, setDir] = useState<1 | -1>(1);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const settings = useLiveQuery(() => db.settings.get('main'), []);
  const crystalRef = useRef<HTMLButtonElement>(null);
  const theme = settings?.theme === 'dark' ? 'dark' : 'light'; // claro é a identidade; 'auto' antigo vale como claro

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', theme === 'dark' ? '#111614' : '#f2eee6');
  }, [theme]);

  useEffect(() => {
    const sys = matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const reduced = settings?.reducedMotion ?? sys.matches;
      if (reduced) document.documentElement.dataset.motion = 'reduced';
      else delete document.documentElement.dataset.motion;
    };
    apply();
    sys.addEventListener('change', apply);
    return () => sys.removeEventListener('change', apply);
  }, [settings?.reducedMotion]);

  useEffect(() => installRipple(), []);

  // botão "voltar" do Android fecha a folha aberta em vez de sair do app
  useEffect(() => {
    if (!overlay) return;
    history.pushState({ overlay: true }, '');
    const onPop = () => setOverlay(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [overlay !== null]); // eslint-disable-line react-hooks/exhaustive-deps

  const close = useCallback(() => {
    if (history.state?.overlay) history.back();
    else setOverlay(null);
  }, []);
  const go = useCallback(
    (t: Tab) => {
      const from = TABS.find((x) => x.tab === tab)!.col, to = TABS.find((x) => x.tab === t)!.col;
      setDir(to >= from ? 1 : -1);
      setTab(t);
      window.scrollTo(0, 0);
    },
    [tab],
  );

  const openFocus = useCallback(() => setOverlay({ kind: 'focus' }), []);

  function openNow() {
    const c = crystalRef.current;
    if (c && !motionReduced()) {
      c.classList.remove('sweep');
      void c.offsetWidth;
      c.classList.add('sweep');
      setTimeout(() => setOverlay({ kind: 'now' }), 140);
    } else setOverlay({ kind: 'now' });
  }

  const col = TABS.find((x) => x.tab === tab)!.col;
  const NavBtn = ({ t }: { t: (typeof TABS)[number] }) => (
    <button aria-current={tab === t.tab ? 'page' : undefined} onClick={() => go(t.tab)}>
      <span className={'pill' + (tab === t.tab ? ' pop-' + t.tab : '')} key={tab === t.tab ? 'on' : 'off'}>
        <Icon name={t.icon} />
      </span>
      {t.label}
    </button>
  );

  return (
    <AppContext.Provider value={{ tab, dir, go, open: setOverlay, close }}>
      <ToastProvider>
        <main className="app">
          <div key={tab} className={dir > 0 ? 'from-right' : 'from-left'}>
            {tab === 'home' && <Home />}
            {tab === 'tasks' && <Tasks />}
            {tab === 'routine' && <Routine />}
            {tab === 'finance' && <Finance />}
          </div>
        </main>

        <FocusWatcher session={settings?.focus} focusOpen={overlay?.kind === 'focus'} openFocus={openFocus} />
        {settings?.focus && overlay?.kind !== 'focus' && <FocusBar session={settings.focus} onOpen={openFocus} />}

        <button
          ref={crystalRef}
          id="crystal"
          className={'crystal' + (overlay || settings?.focus ? ' gone' : '')}
          onClick={openNow}
        >
          <i aria-hidden="true" />O que faço agora?
        </button>

        <nav className="nav" aria-label="Navegação principal">
          <div className="nav-inner">
            <span className="nav-ind" aria-hidden="true" style={{ transform: `translateX(${col * 100}%)` }} />
            {TABS.slice(0, 2).map((t) => <NavBtn key={t.tab} t={t} />)}
            <div>
              <button className="add" aria-label="Contar" onClick={() => setOverlay({ kind: 'capture' })}>
                <Icon name="pen" size={26} />
              </button>
            </div>
            {TABS.slice(2).map((t) => <NavBtn key={t.tab} t={t} />)}
          </div>
        </nav>

        {overlay && <OverlayView key={JSON.stringify(overlay.kind)} o={overlay} />}
      </ToastProvider>
    </AppContext.Provider>
  );
}
