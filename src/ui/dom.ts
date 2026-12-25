// Tiny DOM helpers + V2 soft-candy 3D buttons (with top-left gloss bean) with a global 150 ms click throttle.
import { TIMING } from '../core/constants';
import { imgUrl } from '../renderer/assets';
import { VECTOR_ICONS } from './vectorIcons';

type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Array<Node | string | null | undefined | false>): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (k === 'style') el.setAttribute('style', String(v));
    else if (k === 'html') el.innerHTML = String(v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids) if (c !== null && c !== undefined && c !== false) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

export function icon(key: string, cls = 'icon'): HTMLImageElement {
  const img = h('img', { class: cls, src: VECTOR_ICONS[key] ?? imgUrl(key), alt: '', draggable: 'false' });
  return img;
}

let lastClick = 0;
export type BtnVariant = 'green' | 'purple' | 'yellow' | 'amber' | 'pill' | 'red';

export function btn3d(variant: BtnVariant, content: Array<Node | string>, onClick: () => void, cls = '', attrs: Attrs = {}): HTMLButtonElement {
  const face = h('span', { class: 'face' }, ...content.map((c) => (typeof c === 'string' ? h('span', { class: 'label' }, c) : c)));
  const b = h('button', { class: `btn3d ${variant} ${cls}`, type: 'button', ...attrs }, face);
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    const now = performance.now();
    if (now - lastClick < TIMING.buttonThrottle) return; // global double-tap guard
    if (b.classList.contains('pending')) return;
    lastClick = now;
    onClick();
  });
  return b;
}

export function setBadge(el: HTMLElement, n: number | 'AD'): void {
  el.className = 'badge';
  el.innerHTML = '';
  if (n === 'AD') {
    el.classList.add('ad');
    el.append(icon('icon_ad'), document.createTextNode('AD'));
    return;
  }
  const s = n > 99 ? '99+' : String(n);
  if (s.length === 2) el.classList.add('two');
  if (s.length >= 3) el.classList.add('three');
  el.textContent = s;
}

/** bounded integer roll-up (≤ 600 ms, EaseOutExpo) */
export function rollNumber(el: HTMLElement, from: number, to: number, ms = TIMING.scoreRollMax): void {
  const t0 = performance.now();
  const step = () => {
    const k = Math.min(1, (performance.now() - t0) / ms);
    const e = k >= 1 ? 1 : 1 - Math.pow(2, -10 * k);
    el.textContent = String(Math.round(from + (to - from) * e));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
