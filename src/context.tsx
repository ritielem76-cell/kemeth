import { createContext, useContext, useEffect, useState } from 'react';
import type { Bill, ISODate, RoutineBlock, Task, Transaction, TxType } from './db/types';
import type { Occurrence } from './lib/routine';
import { nowHHMM, today } from './lib/dates';

/** Abas principais (navegação inferior). */
export type Tab = 'home' | 'tasks' | 'routine' | 'finance';

/** Folhas/telas que podem ser abertas de qualquer lugar do app. */
export type Overlay =
  | { kind: 'quick' }
  | { kind: 'task'; task?: Task }
  | { kind: 'tx'; type: TxType; tx?: Transaction }
  | { kind: 'bill'; bill?: Bill }
  | { kind: 'pay'; bill: Bill }
  | { kind: 'block'; block?: RoutineBlock; date?: ISODate }
  | { kind: 'occurrence'; occ: Occurrence }
  | { kind: 'move'; occ: Occurrence }
  | { kind: 'focusPicker' }
  | { kind: 'reorganize' }
  | { kind: 'settings' }
  | { kind: 'start5'; task?: Task }
  | { kind: 'now' }
  | { kind: 'importTx' }
  | { kind: 'imports' }
  | { kind: 'capture'; mode?: 'capture' | 'context'; stage?: 'write' | 'list' };

interface AppCtx {
  tab: Tab;
  /** Direção da última troca de aba, para a tela entrar pelo lado do toque. */
  dir: 1 | -1;
  go: (t: Tab) => void;
  open: (o: Overlay) => void;
  close: () => void;
}

export const AppContext = createContext<AppCtx>(null!);
export const useApp = () => useContext(AppContext);

/** Data e hora atuais, atualizadas a cada 30 s (vira o dia sozinho à meia-noite). */
export function useNow(): { date: ISODate; time: string } {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30_000);
    const onVis = () => document.visibilityState === 'visible' && setNow(new Date());
    document.addEventListener('visibilitychange', onVis);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);
  return { date: today(now), time: nowHHMM(now) };
}
