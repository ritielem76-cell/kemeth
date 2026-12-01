import { useCallback, useEffect, useState } from 'react';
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
import { StartFive } from './screens/StartFive';
import { ReorganizeSheet } from './screens/Reorganize';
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

const TABS: { tab: Tab; label: string; icon: IconName }[] = [
  { tab: 'home', label: 'Hoje', icon: 'home' },
  { tab: 'tasks', label: 'Tarefas', icon: 'tasks' },
  { tab: 'routine', label: 'Rotina', icon: 'routine' },
  { tab: 'finance', label: 'Finanças', icon: 'finance' },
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
    case 'start5': return <StartFive task={o.task} />;
  }
}

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const theme = useLiveQuery(() => db.settings.get('main').then((s) => s?.theme ?? 'auto'), []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'light' || theme === 'dark') root.dataset.theme = theme;
    else delete root.dataset.theme;
    const dark = theme === 'dark' || (theme !== 'light' && matchMedia('(prefers-color-scheme: dark)').matches);
    document.querySelector('meta[name=theme-color]')?.setAttribute('content', dark ? '#10151d' : '#f6f1e7');
  }, [theme]);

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
  const go = useCallback((t: Tab) => {
    setTab(t);
    window.scrollTo(0, 0);
  }, []);

  return (
    <AppContext.Provider value={{ tab, go, open: setOverlay, close }}>
      <ToastProvider>
        <main className="app">
          {tab === 'home' && <Home />}
          {tab === 'tasks' && <Tasks />}
          {tab === 'routine' && <Routine />}
          {tab === 'finance' && <Finance />}
        </main>

        <nav className="nav" aria-label="Navegação principal">
          <div className="nav-inner">
            {TABS.slice(0, 2).map((t) => (
              <button key={t.tab} aria-current={tab === t.tab ? 'page' : undefined} onClick={() => go(t.tab)}>
                <span className="pill"><Icon name={t.icon} /></span>
                {t.label}
              </button>
            ))}
            <div>
              <button className="add" aria-label="Registrar" onClick={() => setOverlay({ kind: 'quick' })}>
                <Icon name="plus" size={28} />
              </button>
            </div>
            {TABS.slice(2).map((t) => (
              <button key={t.tab} aria-current={tab === t.tab ? 'page' : undefined} onClick={() => go(t.tab)}>
                <span className="pill"><Icon name={t.icon} /></span>
                {t.label}
              </button>
            ))}
          </div>
        </nav>

        {overlay && <OverlayView key={JSON.stringify(overlay.kind)} o={overlay} />}
      </ToastProvider>
    </AppContext.Provider>
  );
}
