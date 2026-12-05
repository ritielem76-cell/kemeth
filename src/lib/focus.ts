import type { ISODate, Purchase, Task } from '../db/types';
import { readyTasks } from './claude';
import { sortTasks } from './tasks';

/**
 * Modo de foco: regras puras (próxima tarefa) e avisos de fim de tempo (sino, vibração, notificação).
 */

/**
 * A próxima tarefa possível depois de concluir `current`: aberta, sem dependências nem compras
 * pendentes, e sem estado "a confirmar". Ordem: mesmo projeto e ambiente → mesmo projeto →
 * prioridades de hoje → em andamento → as demais (pela ordem da lista de tarefas).
 */
export function nextFocusTask(tasks: Task[], purchases: Purchase[], current: Task | undefined, today: ISODate): Task | undefined {
  const ready = readyTasks(tasks, purchases);
  const open = tasks.filter((t) => !t.done && t.id !== current?.id && ready.has(t.id!) && t.state !== 'conf');
  const rank = (t: Task) => {
    if (current?.projectId != null && t.projectId === current.projectId) return t.area && t.area === current.area ? 0 : 1;
    if (t.focusDate === today) return 2;
    if (t.state === 'and') return 3;
    return 4;
  };
  const order = new Map(sortTasks(open).map((t, i) => [t.id, i]));
  return [...open].sort((a, b) => rank(a) - rank(b) || order.get(a.id)! - order.get(b.id)!)[0];
}

/* ---------- Sino ---------- */

let ctx: AudioContext | null = null;

/** Prepara o áudio. Precisa ser chamado num toque (regra dos navegadores). */
export function primeAudio() {
  try {
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch {
    /* sem áudio */
  }
}

/** O áudio só toca se foi liberado por um toque nesta abertura do app. */
export const audioReady = () => ctx?.state === 'running';

/**
 * Tenta deixar o áudio pronto sem um toque novo (funciona se houve algum toque desde que o app abriu;
 * o Android pode ter suspendido o áudio enquanto o app estava em segundo plano).
 */
export async function ensureAudio(): Promise<boolean> {
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
    return ctx.state === 'running';
  } catch {
    return false;
  }
}

/** Sino suave de 3 notas, tocado 2 vezes. Volume moderado, sem estridência. */
export function chime() {
  if (!ctx) return;
  void ctx.resume();
  const notes = [659.25, 783.99, 1046.5]; // mi, sol, dó
  const t0 = ctx.currentTime + 0.05;
  for (const rep of [0, 1.9]) {
    notes.forEach((f, i) => {
      const at = t0 + rep + i * 0.22;
      for (const [mult, vol] of [[1, 0.32], [2.76, 0.05]] as const) {
        // fundamental + um parcial agudo fraco: timbre de sino
        const o = ctx!.createOscillator();
        const g = ctx!.createGain();
        o.type = 'sine';
        o.frequency.value = f * mult;
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(vol, at + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, at + 1.4);
        o.connect(g).connect(ctx!.destination);
        o.start(at);
        o.stop(at + 1.5);
      }
    });
  }
}

/** Duas vibrações curtas, acompanhando os dois toques. */
export function buzz() {
  try {
    navigator.vibrate?.([90, 70, 90, 1600, 90, 70, 90]);
  } catch {
    /* sem vibração */
  }
}

/* ---------- Notificação (quando a tela foi apagada) ---------- */

export async function askNotify() {
  try {
    if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  } catch {
    /* sem notificações */
  }
}

/** Mostra uma notificação do sistema (som e vibração do próprio Android). Não para a música. */
export async function notifyEnd(title: string) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = { body: `${title} · tempo encerrado`, tag: 'kemeth-foco', renotify: true, vibrate: [90, 70, 90, 1600, 90, 70, 90], icon: 'icon-192.png' };
    if (reg) await reg.showNotification('Kemeth', opts as NotificationOptions);
    else new Notification('Kemeth', opts);
  } catch {
    /* sem notificações */
  }
}

/* ---------- Tela acesa ---------- */

type Lock = { release: () => Promise<void> };
export async function keepAwake(): Promise<Lock | undefined> {
  try {
    return await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock?.request('screen');
  } catch {
    return undefined;
  }
}
