import { escapeHtml } from './dom';
import { icon } from './icons';

const OVERLAY_ID = 'overlay-root';

function getOverlay(): HTMLElement {
  let overlay = document.getElementById(OVERLAY_ID);
  if (!overlay) {
    overlay = document.createElement('div');
    overlay.id = OVERLAY_ID;
    document.body.appendChild(overlay);
  }
  return overlay;
}

export type ConfirmOptions = {
  title: string;
  message?: string;
  detail?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  iconName?: string;
};

/**
 * 2차 확인용 모달. 네이티브 <dialog>를 쓰므로 Esc 닫기·배경 비활성·포커스 가두기가 기본 제공된다.
 * 위험한 동작(삭제)은 취소 버튼에 처음 포커스를 둔다.
 */
export function confirmDialog(options: ConfirmOptions): Promise<boolean> {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const titleId = 'confirm-title';
    const descId = options.message || options.detail ? 'confirm-desc' : '';
    const dialog = document.createElement('dialog');
    dialog.className = 'modal confirm-dialog';
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', titleId);
    if (descId) dialog.setAttribute('aria-describedby', descId);

    const danger = options.danger === true;
    const confirmLabel = options.confirmLabel ?? (danger ? '삭제하기' : '확인');
    const cancelLabel = options.cancelLabel ?? '취소';

    dialog.innerHTML = `
      <div class="modal-card modal-card--narrow">
        <div class="confirm-head">
          <span class="confirm-icon${danger ? ' confirm-icon--danger' : ''}" aria-hidden="true">${icon(options.iconName ?? (danger ? 'alert-triangle' : 'info'))}</span>
          <h2 id="${titleId}">${escapeHtml(options.title)}</h2>
        </div>
        ${descId ? `<div id="${descId}" class="confirm-desc"><p>${escapeHtml(options.message ?? '')}</p>${options.detail ? `<p class="fine">${escapeHtml(options.detail)}</p>` : ''}</div>` : ''}
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-dialog-cancel>${escapeHtml(cancelLabel)}</button>
          <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-dialog-confirm>${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;

    let settled = false;
    const finish = (result: boolean) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close(result ? 'confirm' : 'cancel');
      dialog.remove();
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
      resolve(result);
    };

    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-dialog-cancel]');
    const confirmBtn = dialog.querySelector<HTMLButtonElement>('[data-dialog-confirm]');
    cancelBtn?.addEventListener('click', () => finish(false));
    confirmBtn?.addEventListener('click', () => finish(true));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish(false);
    });

    getOverlay().appendChild(dialog);
    dialog.showModal();
    cancelBtn?.focus();
  });
}

export type PromptOptions = {
  title: string;
  message?: string;
  label: string;
  value?: string;
  placeholder?: string;
  maxLength?: number;
  confirmLabel?: string;
  cancelLabel?: string;
  helper?: string;
};

/** 이름 변경처럼 한 줄 입력이 필요한 모달. 빈 값은 오류를 보여 주고 닫지 않는다. */
export function promptDialog(options: PromptOptions): Promise<string | null> {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const titleId = 'prompt-title';
    const inputId = 'prompt-input';
    const errorId = 'prompt-error';
    const helperId = options.helper ? 'prompt-helper' : '';
    const dialog = document.createElement('dialog');
    dialog.className = 'modal prompt-dialog';
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-labelledby', titleId);

    const describedBy = [helperId, errorId].filter(Boolean).join(' ');

    dialog.innerHTML = `
      <form class="modal-card modal-card--narrow" novalidate>
        <h2 id="${titleId}">${escapeHtml(options.title)}</h2>
        ${options.message ? `<p class="modal-sub">${escapeHtml(options.message)}</p>` : ''}
        <div class="field">
          <label for="${inputId}">${escapeHtml(options.label)}</label>
          <input id="${inputId}" name="value" type="text" autocomplete="off" maxlength="${options.maxLength ?? 20}"
            placeholder="${escapeHtml(options.placeholder ?? '')}" value="${escapeHtml(options.value ?? '')}"
            aria-describedby="${describedBy}" />
          ${options.helper ? `<p class="field-help" id="${helperId}">${escapeHtml(options.helper)}</p>` : ''}
          <p class="field-error" id="${errorId}" role="alert" hidden></p>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-dialog-cancel>${escapeHtml(options.cancelLabel ?? '취소')}</button>
          <button type="submit" class="btn btn-primary">${escapeHtml(options.confirmLabel ?? '저장')}</button>
        </div>
      </form>
    `;

    const form = dialog.querySelector<HTMLFormElement>('form');
    const input = dialog.querySelector<HTMLInputElement>(`#${inputId}`);
    const errorEl = dialog.querySelector<HTMLParagraphElement>(`#${errorId}`);
    const cancelBtn = dialog.querySelector<HTMLButtonElement>('[data-dialog-cancel]');

    let settled = false;
    const finish = (value: string | null) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close(value === null ? 'cancel' : 'confirm');
      dialog.remove();
      if (previousFocus && previousFocus.isConnected) previousFocus.focus();
      resolve(value);
    };

    const showError = (message: string) => {
      if (!errorEl || !input) return;
      errorEl.textContent = message;
      errorEl.hidden = false;
      input.setAttribute('aria-invalid', 'true');
      input.focus();
    };

    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!input) return;
      const value = input.value.replace(/[\u0000-\u001F\u007F]/g, '').trim();
      if (!value) {
        showError('이름을 한 글자 이상 입력해 주세요.');
        return;
      }
      finish(value);
    });
    input?.addEventListener('input', () => {
      if (!input || !errorEl) return;
      input.removeAttribute('aria-invalid');
      errorEl.hidden = true;
    });
    cancelBtn?.addEventListener('click', () => finish(null));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(null);
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) finish(null);
    });

    getOverlay().appendChild(dialog);
    dialog.showModal();
    input?.focus();
    input?.select();
  });
}

/** 테스트·다른 모달에서 공통으로 쓰는 오버레이 접근자. */
export function overlayRoot(): HTMLElement {
  return getOverlay();
}
