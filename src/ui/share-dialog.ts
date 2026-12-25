import * as store from '../app/store';
import { overlayRoot } from './dialogs';
import { escapeHtml, focusSelector, showToast } from './dom';
import { icon } from './icons';

/** 현재 계획을 공유 코드로 보여 주고 복사하는 모달. */
export function openShareCodeDialog(): void {
  const plan = store.getCurrentPlan();
  const code = store.getShareCode();
  if (!plan || !code) {
    showToast('공유할 계획이 없어요.', 'error');
    return;
  }
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="share-code"]');
  if (existing) {
    existing.focus();
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'modal share-dialog';
  dialog.dataset.dialog = 'share-code';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'share-code-title');
  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">파일 없이 나누기</p>
          <h2 id="share-code-title">공유 코드로 계획 나누기</h2>
          <p class="modal-sub">다른 기기의 홈 → <strong>공유 코드로 가져오기</strong>에 이 코드를 붙여넣으면 같은 계획이 열려요.</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="공유 코드 닫기">${icon('x')}</button>
      </header>
      <div class="field">
        <div class="label-row">
          <label for="share-code-output">공유 코드</label>
          <span class="char-count">${code.length.toLocaleString('ko-KR')}자</span>
        </div>
        <textarea id="share-code-output" class="share-code-text" rows="5" readonly spellcheck="false">${escapeHtml(code)}</textarea>
        <p class="field-help">계획 이름·조건·가정값·선택한 장소와 순서·안전 체크·AI 메모만 들어 있어요. 학생 이름·연락처·API 키는 들어가지 않아요.</p>
      </div>
      <div class="inline-error" data-share-message role="status" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-close>닫기</button>
        <button type="button" class="btn btn-primary" data-copy-code>${icon('copy')}코드 복사</button>
      </div>
    </div>
  `;
  const textarea = dialog.querySelector<HTMLTextAreaElement>('#share-code-output')!;
  const message = dialog.querySelector<HTMLElement>('[data-share-message]')!;
  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  dialog.querySelector<HTMLButtonElement>('[data-copy-code]')?.addEventListener('click', async () => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      textarea.focus();
      textarea.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
    }
    if (copied) {
      message.hidden = true;
      showToast('공유 코드를 복사했어요. 다른 기기에 붙여넣어 보세요.', 'success');
    } else {
      message.hidden = false;
      message.textContent = '자동으로 복사하지 못했어요. 코드가 선택되어 있으니 직접 복사해 주세요.';
      textarea.focus();
      textarea.select();
    }
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  overlayRoot().appendChild(dialog);
  dialog.showModal();
  textarea.focus();
  textarea.select();
}

/** 홈에서 공유 코드를 붙여넣어 계획을 가져오는 모달. */
export function openImportShareDialog(): void {
  const existing = document.querySelector<HTMLDialogElement>('dialog[data-dialog="import-share"]');
  if (existing) {
    existing.focus();
    return;
  }
  const dialog = document.createElement('dialog');
  dialog.className = 'modal share-dialog';
  dialog.dataset.dialog = 'import-share';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'import-share-title');
  dialog.innerHTML = `
    <form class="modal-card modal-card--wide" novalidate>
      <header class="modal-head">
        <div>
          <p class="eyebrow">공유 코드</p>
          <h2 id="import-share-title">공유 코드로 계획 가져오기</h2>
          <p class="modal-sub">다른 모둠이나 기기에서 복사한 <strong>TP1.</strong>로 시작하는 코드를 붙여넣어 주세요.</p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="공유 코드 가져오기 닫기">${icon('x')}</button>
      </header>
      <div class="field">
        <label for="share-code-input">공유 코드</label>
        <textarea id="share-code-input" class="share-code-text" rows="4" placeholder="TP1.…" spellcheck="false" autocomplete="off"></textarea>
      </div>
      <div class="inline-error" id="share-import-error" role="alert" hidden></div>
      <div class="modal-actions">
        <button type="button" class="btn btn-ghost" data-close>취소</button>
        <button type="submit" class="btn btn-primary">${icon('download')}계획 가져오기</button>
      </div>
    </form>
  `;
  const form = dialog.querySelector<HTMLFormElement>('form')!;
  const input = dialog.querySelector<HTMLTextAreaElement>('#share-code-input')!;
  const error = dialog.querySelector<HTMLElement>('#share-import-error')!;
  const close = () => {
    if (dialog.open) dialog.close();
  };
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => btn.addEventListener('click', close));
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) {
      error.hidden = false;
      error.textContent = '공유 코드를 붙여넣어 주세요.';
      input.focus();
      return;
    }
    const result = store.importShareCode(value);
    if (!result.ok) {
      error.hidden = false;
      error.textContent = result.reason;
      input.focus();
      return;
    }
    close();
    showToast(`"${result.plan.input.groupAlias || '이름 없는 모둠'}" 계획을 공유 코드로 가져왔어요.`, 'success');
    focusSelector('.plan-card [data-action="open-plan"]');
  });
  input.addEventListener('input', () => {
    error.hidden = true;
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  overlayRoot().appendChild(dialog);
  dialog.showModal();
  input.focus();
}
