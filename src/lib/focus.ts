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

/* ---------- Alarme ---------- */

/**
 * Alarme de timer: grupos de 4 bipes (bip-bip-bip-bip … pausa), gerados aqui mesmo como um
 * arquivo de áudio (WAV), sem baixar nada. Toca em repetição até um toque na tela ou 60 s.
 * Usa um elemento <audio> (funciona em mais celulares que o sintetizador do navegador);
 * se ele falhar, toca pelo sintetizador.
 */

const RATE = 22050;
const BEEP_HZ = 1568; // sol agudo: atravessa música e ruído sem ser um apito fino
const PATTERN = [0, 0.16, 0.32, 0.48]; // início de cada bipe no grupo (s)
const BEEP = 0.1; // duração de cada bipe (s)
const CYCLE = 1.4; // um grupo + pausa (s)

/** Amostras de um ciclo do alarme (−1 … 1). Exportado para teste. */
export function alarmSamples(): Float32Array {
  const out = new Float32Array(Math.round(CYCLE * RATE));
  for (const start of PATTERN) {
    const i0 = Math.round(start * RATE), n = Math.round(BEEP * RATE);
    for (let i = 0; i < n; i++) {
      const t = i / RATE;
      const env = Math.min(1, i / 60, (n - i) / 60); // bordas suaves: sem estalos
      // seno + 3º harmônico fraco: timbre de relógio digital, mais presente que um seno puro
      out[i0 + i] = env * 0.8 * (Math.sin(2 * Math.PI * BEEP_HZ * t) + 0.25 * Math.sin(2 * Math.PI * BEEP_HZ * 3 * t));
    }
  }
  return out;
}

function wavUrl(): string {
  const x = alarmSamples();
  const buf = new ArrayBuffer(44 + x.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); v.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, RATE, true);
  v.setUint32(28, RATE * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); str(36, 'data');
  v.setUint32(40, x.length * 2, true);
  x.forEach((s, i) => v.setInt16(44 + i * 2, Math.max(-1, Math.min(1, s)) * 0x7fff, true));
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

let audio: HTMLAudioElement | null = null;
let ctx: AudioContext | null = null;
let stopTimer = 0;
let synthTimer = 0;
let ringing = false;

/** Prepara o som. Precisa ser chamado num toque (regra dos navegadores). */
export function primeAudio() {
  try {
    if (!audio) {
      audio = new Audio(wavUrl());
      audio.loop = true;
      audio.preload = 'auto';
    }
    if (!ringing) {
      // tocar e parar em silêncio, dentro do toque, libera o som para depois
      audio.muted = true;
      void audio.play().then(() => { if (!ringing) { audio!.pause(); audio!.currentTime = 0; } }).catch(() => {});
    }
    ctx ??= new AudioContext();
    void ctx.resume();
  } catch {
    /* sem áudio */
  }
}

function synthCycle() {
  if (!ctx) return;
  const t0 = ctx.currentTime + 0.03;
  for (const start of PATTERN) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'square';
    o.frequency.value = BEEP_HZ;
    g.gain.setValueAtTime(0.0001, t0 + start);
    g.gain.exponentialRampToValueAtTime(0.18, t0 + start + 0.005);
    g.gain.setValueAtTime(0.18, t0 + start + BEEP - 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + start + BEEP);
    o.connect(g).connect(ctx.destination);
    o.start(t0 + start);
    o.stop(t0 + start + BEEP + 0.02);
  }
}

/**
 * Toca o alarme em repetição, com vibração, até `stopAlarm()` (um toque na tela) ou `maxMs`.
 * Devolve false se o celular não deixou tocar nenhum som.
 */
export async function startAlarm(maxMs = 60_000): Promise<boolean> {
  stopAlarm();
  ringing = true;
  vibrateLoop();
  stopTimer = window.setTimeout(stopAlarm, maxMs);
  try {
    if (!audio) primeAudio();
    audio!.muted = false;
    audio!.currentTime = 0;
    await audio!.play();
    return true;
  } catch {
    // plano B: sintetizador
    try {
      ctx ??= new AudioContext();
      await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 400))]);
      if (ctx.state !== 'running') return false;
      synthCycle();
      synthTimer = window.setInterval(synthCycle, CYCLE * 1000);
      return true;
    } catch {
      return false;
    }
  }
}

let vibTimer = 0;
function vibrateLoop() {
  const once = () => {
    try {
      if (canVibrate()) navigator.vibrate([100, 60, 100, 60, 100, 60, 100]);
    } catch {
      /* sem vibração */
    }
  };
  once();
  vibTimer = window.setInterval(once, CYCLE * 1000);
}

const canVibrate = () => !!navigator.vibrate && (navigator.userActivation?.hasBeenActive ?? true);

export function stopAlarm() {
  const was = ringing;
  ringing = false;
  clearTimeout(stopTimer);
  clearInterval(synthTimer);
  clearInterval(vibTimer);
  try {
    if (was && canVibrate()) navigator.vibrate(0);
  } catch {
    /* ok */
  }
  if (audio) {
    audio.pause();
    audio.currentTime = 0;
  }
}

export const isRinging = () => ringing;
// para o teste automático conferir se o alarme parou
(globalThis as { __kemethRinging?: () => boolean }).__kemethRinging = isRinging;

/** Um ciclo só (para o botão de teste em Ajustes). */
export async function testAlarm() {
  primeAudio();
  await startAlarm(CYCLE * 2 * 1000);
}

/* ---------- Notificação (quando a tela foi apagada) ---------- */

export async function askNotify() {
  try {
    if ('Notification' in window && Notification.permission === 'default') await Notification.requestPermission();
  } catch {
    /* sem notificações */
  }
}

/** Estado da permissão de notificação, em palavras. */
export function notifyPermission(): 'permitida' | 'bloqueada' | 'não perguntada' | 'sem suporte' {
  if (!('Notification' in window)) return 'sem suporte';
  return Notification.permission === 'granted' ? 'permitida' : Notification.permission === 'denied' ? 'bloqueada' : 'não perguntada';
}

/**
 * Mostra uma notificação do sistema (som e vibração do próprio Android). Não para a música.
 * Devolve o que aconteceu (para o diagnóstico em Ajustes).
 */
export async function notifyEnd(title: string, extra = ''): Promise<string> {
  try {
    const perm = notifyPermission();
    if (perm !== 'permitida') return `não enviada (permissão ${perm})`;
    const reg = await navigator.serviceWorker?.getRegistration();
    const opts = {
      body: `${title} · tempo encerrado${extra ? ` · ${extra}` : ''}`,
      tag: 'kemeth-foco',
      renotify: true, // toca de novo mesmo se já houver uma notificação do foco
      requireInteraction: true, // fica na tela até você tocar
      silent: false, // nunca silenciosa (o som e a vibração vêm das configurações do Android)
      vibrate: [400, 200, 400, 200, 400, 200, 800],
      icon: 'icon-192.png',
      badge: 'icon-192.png',
      timestamp: Date.now(),
    };
    if (reg) await reg.showNotification('Kemeth · tempo encerrado', opts as NotificationOptions);
    else new Notification('Kemeth · tempo encerrado', opts);
    return 'enviada';
  } catch (e) {
    return `erro: ${(e as Error)?.message ?? e}`;
  }
}

/* ---------- Diagnóstico do aviso (fica só neste celular) ---------- */

export interface AlertLog {
  endsAt: number;
  /** Quando o Kemeth conseguiu rodar e perceber o fim. */
  firedAt: number;
  visible: boolean;
  /** Última vez que o Kemeth rodou antes do fim (mostra se o Android o congelou). */
  lastTick: number;
  notify: string;
  sound?: string;
}
const LOG_KEY = 'kemeth-aviso-log';
let lastTick = Date.now();
export const markTick = () => (lastTick = Date.now());
export const getLastTick = () => lastTick;
export function saveAlertLog(l: AlertLog) {
  try {
    localStorage.setItem(LOG_KEY, JSON.stringify(l));
  } catch {
    /* sem armazenamento */
  }
}
export function readAlertLog(): AlertLog | undefined {
  try {
    const v = localStorage.getItem(LOG_KEY);
    return v ? (JSON.parse(v) as AlertLog) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Aviso fora do app, no estilo despertador: a notificação toca e vibra de novo a cada
 * `everyMs`, até você tocar nela, voltar ao Kemeth, ou passar `maxMs`.
 * (Cada repetição usa o som escolhido nas configurações de notificação do Kemeth no Android.)
 */
let loopTimer = 0;
let loopUntil = 0;
export function startNotifyLoop(title: string, everyMs = 6000, maxMs = 60_000): Promise<string> {
  stopNotifyLoop();
  loopUntil = Date.now() + maxMs;
  let n = 0;
  const ring = () => {
    if (Date.now() > loopUntil) {
      stopNotifyLoop(false);
      return Promise.resolve('');
    }
    n++;
    loopTimer = window.setTimeout(ring, everyMs);
    return notifyEnd(title, n > 1 ? `${n}º aviso · toque para parar` : 'toque para parar');
  };
  return ring(); // o resultado do 1º aviso
}
/** Para as repetições. `clear` também tira a notificação da tela (ao voltar ao app). */
export function stopNotifyLoop(clear = false) {
  clearTimeout(loopTimer);
  loopTimer = 0;
  loopUntil = 0;
  if (clear)
    void navigator.serviceWorker
      ?.getRegistration()
      .then((r) => r?.getNotifications({ tag: 'kemeth-foco' }))
      .then((list) => list?.forEach((x) => x.close()))
      .catch(() => {});
}
export const notifyLooping = () => loopTimer !== 0;

// tocar na notificação (service worker) para as repetições
navigator.serviceWorker?.addEventListener?.('message', (e: MessageEvent) => {
  if (e.data?.type === 'kemeth-foco-visto') stopNotifyLoop();
});

/* ---------- Tela acesa ---------- */

type Lock = { release: () => Promise<void> };
export async function keepAwake(): Promise<Lock | undefined> {
  try {
    return await (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<Lock> } }).wakeLock?.request('screen');
  } catch {
    return undefined;
  }
}
