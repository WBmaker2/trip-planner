import { overlayRoot } from './dialogs';
import { icon } from './icons';

export type ShortcutItem = { keys: string[]; label: string };

export const KEYBOARD_SHORTCUTS: ShortcutItem[] = [
  { keys: ['?'], label: '키보드 단축키 도움말 열기' },
  { keys: ['N'], label: '홈에서 새 여행 계획 시작' },
  { keys: ['M'], label: '일정 상세에서 지도 보기 / 닫기' },
  { keys: ['S'], label: '일정 상세에서 계획 저장' },
  { keys: ['P'], label: '일정 상세에서 인쇄 미리보기 열기' },
  { keys: ['Ctrl/⌘', 'Z'], label: '일정 편집 실행 취소 (입력 칸 밖에서)' },
  { keys: ['Ctrl/⌘', 'Shift', 'Z'], label: '다시 실행 (입력 칸 밖에서)' },
  { keys: ['Esc'], label: '열린 창 닫기' },
];

/** 키보드 단축키 도움말 모달. `?` 키나 푸터의 "단축키" 버튼으로 연다. */
export function openShortcutsDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="shortcuts"]');
  if (existing) {
    existing.focus();
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'modal shortcuts-dialog';
  dialog.dataset.dialog = 'shortcuts';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'shortcuts-title');
  dialog.innerHTML = `
    <div class="modal-card modal-card--narrow">
      <header class="modal-head">
        <div>
          <p class="eyebrow">키보드</p>
          <h2 id="shortcuts-title">키보드 단축키</h2>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="단축키 도움말 닫기">${icon('x')}</button>
      </header>
      <p class="modal-sub">입력 칸이나 글을 쓰는 중에는 단축키가 동작하지 않아요. 버튼과 메뉴는 키보드 Tab·Enter로 모두 사용할 수 있어요.</p>
      <dl class="shortcut-list" tabindex="0" aria-label="키보드 단축키 목록">
        ${KEYBOARD_SHORTCUTS.map(
          (item) => `
            <div class="shortcut-row">
              <dt>${item.keys.map((key) => `<kbd>${key}</kbd>`).join('<span class="shortcut-plus" aria-hidden="true">+</span>')}</dt>
              <dd>${item.label}</dd>
            </div>`,
        ).join('')}
      </dl>
      <div class="modal-actions">
        <button type="button" class="btn btn-primary" data-close>확인</button>
      </div>
    </div>
  `;
  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => dialog.remove());
  overlayRoot().appendChild(dialog);
  dialog.showModal();
}
