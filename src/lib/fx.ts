/**
 * Efeitos de toque: véu de luz (ripple) e pó de ouro.
 * Sem bibliotecas. As partículas só são desenhadas enquanto o efeito dura (≤ 1 s),
 * e nada acontece com movimento reduzido.
 */

export const motionReduced = () => document.documentElement.dataset.motion === 'reduced';
const isDark = () => document.documentElement.dataset.theme === 'dark';

interface Particle {
  k: 'b' | 'd';
  x: number; y: number; vx: number; vy: number;
  hx: number; hy: number; dx: number; dy: number;
  t0: number; d: number; r: number; c: string; ph: number;
}

let cv: HTMLCanvasElement | null = null;
let ctx: CanvasRenderingContext2D | null = null;
let parts: Particle[] = [];
let raf = 0;

function ensure() {
  if (cv) return;
  cv = document.createElement('canvas');
  cv.className = 'fx-layer';
  cv.setAttribute('aria-hidden', 'true');
  document.body.appendChild(cv);
  ctx = cv.getContext('2d');
  const resize = () => {
    const d = window.devicePixelRatio || 1;
    cv!.width = innerWidth * d;
    cv!.height = innerHeight * d;
    ctx?.setTransform(d, 0, 0, d, 0, 0);
  };
  resize();
  addEventListener('resize', resize);
}

const palette = () => (isDark() ? ['#C8A963', '#D8BF88', '#B08D50', '#E2CFA0', '#8A949A'] : ['#8E7240', '#A3874F', '#B89A5E', '#C8A963', '#C9CED1']);
const eo = (t: number) => 1 - Math.pow(1 - t, 3);
const eio = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function tick(now: number) {
  raf = 0;
  if (!ctx) return;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  parts = parts.filter((p) => {
    const t = Math.min(1, (now - p.t0) / p.d);
    let x: number, y: number, a: number;
    if (p.k === 'b') {
      const e = eo(t);
      x = p.x + p.vx * e;
      y = p.y + p.vy * e - 10 * t;
      a = 1 - t * t;
    } else {
      const k = t < 0.38 ? eo(t / 0.38) : 1 - eio((t - 0.38) / 0.62);
      x = p.hx + p.dx * k;
      y = p.hy + p.dy * k;
      a = (t < 0.88 ? 1 : 1 - (t - 0.88) / 0.12) * (0.75 + 0.25 * Math.sin(now / 60 + p.ph));
    }
    ctx!.globalAlpha = Math.max(0, a);
    ctx!.fillStyle = p.c;
    ctx!.beginPath();
    ctx!.arc(x, y, p.r, 0, Math.PI * 2);
    ctx!.fill();
    return t < 1;
  });
  ctx.globalAlpha = 1;
  if (parts.length) raf = requestAnimationFrame(tick);
}
const run = () => {
  if (!raf) raf = requestAnimationFrame(tick);
};

/** Um pouco de pó de ouro que sobe e some. Usado só ao concluir algo importante. */
export function goldBurst(el: Element | null, n = 12) {
  if (!el || motionReduced()) return;
  ensure();
  const r = el.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2, now = performance.now(), g = palette();
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.5, sp = 14 + Math.random() * 24;
    parts.push({ k: 'b', x: cx, y: cy, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, hx: 0, hy: 0, dx: 0, dy: 0, t0: now, d: 650 + Math.random() * 350, r: 0.7 + Math.random() * 1.1, c: g[i % g.length], ph: 0 });
  }
  run();
}

let dissolving = false;
/** O fio de ouro se desfaz em pó e se recompõe (~1 s). */
export function goldDissolve(el: HTMLElement | null) {
  if (!el || dissolving) return;
  if (motionReduced()) {
    el.animate?.([{ opacity: 1 }, { opacity: 0.15 }, { opacity: 1 }], { duration: 400 });
    return;
  }
  ensure();
  dissolving = true;
  const r = el.getBoundingClientRect(), now = performance.now(), n = 28, g = palette();
  el.style.transition = 'none';
  el.style.opacity = '0';
  for (let i = 0; i < n; i++) {
    const a = -Math.PI / 2 + (Math.random() - 0.5) * Math.PI * 1.7, dist = 8 + Math.random() * 24;
    parts.push({ k: 'd', x: 0, y: 0, vx: 0, vy: 0, hx: r.left + ((i + 0.5) / n) * r.width, hy: r.top + 0.5, dx: Math.cos(a) * dist, dy: Math.sin(a) * dist - 3, t0: now, d: 1050, r: 0.6 + Math.random() * 0.8, c: g[i % 4], ph: Math.random() * 6 });
  }
  run();
  setTimeout(() => {
    el.style.transition = '';
    el.style.opacity = '';
    dissolving = false;
  }, 930);
}

/** Véu de luz a partir do ponto de toque, em botões e linhas tocáveis. */
export function installRipple() {
  const sel = '.btn, .icon-btn, .chip, .lk, .row-btn, .xph, .state, .crystal, .nav .add';
  const onDown = (e: PointerEvent) => {
    if (motionReduced()) return;
    const el = (e.target as Element | null)?.closest?.(sel) as HTMLElement | null;
    if (!el || el.classList.contains('crystal')) return;
    const r = el.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const s = document.createElement('span');
    s.className = 'ripple';
    s.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    el.appendChild(s);
    s.addEventListener('animationend', () => s.remove());
  };
  document.addEventListener('pointerdown', onDown);
  return () => document.removeEventListener('pointerdown', onDown);
}

/** Vibração curta, só onde o aparelho permite. */
export function tick10() {
  try {
    navigator.vibrate?.(10);
  } catch {
    /* sem suporte */
  }
}
