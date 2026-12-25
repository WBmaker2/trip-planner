import { icon } from './icons';

/** HTML 템플릿에 값을 넣기 전에 항상 거치는 이스케이프. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function qs<T extends Element = HTMLElement>(root: ParentNode, selector: string): T | null {
  return root.querySelector<T>(selector);
}

export function qsa<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  return Array.from(root.querySelectorAll<T>(selector));
}

export function focusSelector(selector: string): boolean {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return false;
  el.focus();
  return true;
}

let announceTimer: number | null = null;

/** 화면에는 보이지 않지만 스크린리더가 읽는 전역 polite 안내 영역. */
export function announce(message: string): void {
  const region = document.getElementById('sr-announcer');
  if (!region) return;
  if (announceTimer !== null) window.clearTimeout(announceTimer);
  region.textContent = '';
  announceTimer = window.setTimeout(() => {
    region.textContent = message;
    announceTimer = null;
  }, 30);
}

let toastTimer: number | null = null;

/** 눈에 보이는 토스트 + role=status 안내. 오류는 색과 아이콘을 함께 쓴다. */
export function showToast(message: string, tone: 'default' | 'success' | 'error' = 'default'): void {
  const region = document.getElementById('toast-region');
  if (!region) return;
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  const toneClass = tone === 'success' ? ' toast--success' : tone === 'error' ? ' toast--error' : '';
  const iconName = tone === 'error' ? 'alert-circle' : tone === 'success' ? 'check-circle' : 'info';
  region.innerHTML = `<div class="toast${toneClass}">${icon(iconName)}<span></span></div>`;
  const textEl = region.querySelector('span');
  if (textEl) textEl.textContent = message;
  toastTimer = window.setTimeout(() => {
    region.replaceChildren();
    toastTimer = null;
  }, 4200);
}

export function prefersReducedMotion(reducedMotionSetting: boolean): boolean {
  if (reducedMotionSetting) return true;
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/** Blob 다운로드(내보내기). API 키 등 민감 정보는 호출자가 넣지 않는다. */
export function downloadText(filename: string, text: string, mime = 'application/json'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function scrollToElement(selector: string, reducedMotion: boolean, block: ScrollLogicalPosition = 'start'): void {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return;
  el.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth', block });
}

export function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}`;
}
