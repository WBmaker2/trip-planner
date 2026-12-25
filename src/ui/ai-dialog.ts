import { getApiKey } from '../ai/api-key';
import {
  AI_INVALID_RESPONSE_MESSAGE,
  AiError,
  requestAdjustment,
} from '../ai/gemini';
import {
  AI_MAX_REQUEST_CHARS,
  buildAiAdjustRequest,
  validateAiAdjustment,
} from '../ai/validate-ai';
import * as store from '../app/store';
import { placePack } from '../data/place-pack';
import { formatWon } from '../domain/format';
import { previewAiAdjustment, type AiAdjustPreview } from '../domain/plan-edit';
import { AI_MODEL_LABELS, type AiAdjustRequest, type AiAdjustResponse } from '../domain/types';
import { WARNING_LABELS, WARNING_SEVERITY } from '../domain/warnings';
import { overlayRoot } from './dialogs';
import { announce, escapeHtml, focusSelector, qs, showToast } from './dom';
import { icon } from './icons';
import { planUpdateMessage } from './plan-feedback';

type Stage = 'form' | 'loading' | 'preview';

function suggestionsFor(days: number): string[] {
  const list: string[] = [];
  if (days > 1) list.push('둘째 날 오후는 실내 위주로 바꿔 줘');
  list.push('예산을 아껴 줘');
  list.push('점심은 시장에서 먹고 싶어');
  list.push('이동이 짧은 순서로 바꿔 줘');
  return list.slice(0, 4);
}

/**
 * AI 일정 조정 모달(선택 기능, BYOK Gemini).
 * 흐름: 요청 입력 + 전송 동의 → 요청(최대 20초) → 검증된 제안 미리보기 → 적용하기/취소.
 * 어떤 경우에도 자동 적용하지 않으며, 적용 시 store.applyAiSuggestion이 로컬에서 비용·경고를 다시 계산한다.
 */
export function openAiDialog(): void {
  const plan = store.getCurrentPlan();
  if (!plan?.selected) return;
  if (document.querySelector('dialog[data-dialog="ai-adjust"]')) return;

  const dialog = document.createElement('dialog');
  dialog.className = 'modal ai-dialog';
  dialog.dataset.dialog = 'ai-adjust';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'ai-dialog-title');
  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">선택 기능 · Gemini</p>
          <h2 id="ai-dialog-title">AI로 일정 조정하기</h2>
        </div>
        <button type="button" class="icon-btn" data-ai-close aria-label="AI 조정 닫기">${icon('x')}</button>
      </header>
      <div class="modal-scroll" data-ai-body></div>
    </div>
  `;

  const body = qs<HTMLElement>(dialog, '[data-ai-body]')!;
  let stage: Stage = 'form';
  let requestText = '';
  let consent = false;
  let errorMessage = '';
  let response: AiAdjustResponse | null = null;
  let preview: AiAdjustPreview | null = null;
  let controller: AbortController | null = null;
  let requestSeq = 0;
  let closed = false;

  const closeDialog = () => {
    if (closed) return;
    closed = true;
    requestSeq += 1;
    controller?.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
  };

  const setError = (message: string) => {
    errorMessage = message;
    stage = 'form';
    renderForm(true);
  };

  function updateSubmitState(): void {
    const submit = qs<HTMLButtonElement>(body, '[data-ai-submit]');
    const help = qs<HTMLElement>(body, '[data-ai-submit-help]');
    const count = qs<HTMLElement>(body, '#ai-request-count');
    if (count) count.textContent = `${Array.from(requestText).length}/${AI_MAX_REQUEST_CHARS}`;
    const can = consent && requestText.trim().length > 0;
    if (submit) submit.disabled = !can;
    if (help) {
      help.textContent = can
        ? '전송하면 Gemini가 제안을 만들고, 적용하기를 누르기 전까지 일정은 바뀌지 않아요.'
        : !consent
          ? '전송 동의에 체크하면 요청을 보낼 수 있어요.'
          : '요청 문장을 입력하면 보낼 수 있어요.';
    }
  }

  function renderForm(focusError = false): void {
    stage = 'form';
    const chars = Array.from(requestText).length;
    const can = consent && requestText.trim().length > 0;
    const examples = suggestionsFor(plan!.input.days);
    body.innerHTML = `
      <form data-ai-form class="ai-form" novalidate>
        <div class="ai-intro">
          <span class="ai-intro-icon" aria-hidden="true">${icon('sparkles')}</span>
          <p>AI는 <strong>이미 가진 장소 목록 안에서만</strong> 순서를 바꾸거나 빼요. 장소·요금·시간을 새로 지어내지 못하게 앱이 검사하고, 비용·경고는 항상 앱이 다시 계산해요.</p>
        </div>

        <div class="field">
          <div class="label-row">
            <label for="ai-request">어떻게 바꿀까요?</label>
            <span class="char-count" id="ai-request-count" aria-hidden="true">${chars}/${AI_MAX_REQUEST_CHARS}</span>
          </div>
          <textarea id="ai-request" name="aiRequest" rows="3" maxlength="${AI_MAX_REQUEST_CHARS}"
            placeholder="예: 둘째 날 오후는 실내 위주로 바꿔 줘" aria-describedby="ai-request-help">${escapeHtml(requestText)}</textarea>
          <p class="field-help" id="ai-request-help">한 번에 한 가지 요청을 200자까지 적어 보세요. 사용 모델: ${escapeHtml(AI_MODEL_LABELS[store.getState().settings.aiModel])} (설정에서 바꿀 수 있어요)</p>
        </div>

        <div class="ai-examples" role="group" aria-label="요청 예시">
          <span class="mini-label">이런 요청은 어때요?</span>
          <div class="suggestion-row">
            ${examples.map((text) => `<button type="button" class="suggestion-chip" data-suggestion="${escapeHtml(text)}">${escapeHtml(text)}</button>`).join('')}
          </div>
        </div>

        <div class="inline-error" id="ai-error" role="alert" tabindex="-1" ${errorMessage ? '' : 'hidden'}>${escapeHtml(errorMessage)}</div>

        <div class="ai-privacy">
          <label class="check-inline">
            <input type="checkbox" id="ai-consent" ${consent ? 'checked' : ''} aria-describedby="ai-privacy-help" />
            <span>현재 일정 요약과 가능한 장소 목록이 Gemini로 전송되는 것을 이해했어요. (모둠 별칭·이름·연락처는 보내지 않아요.)</span>
          </label>
          <details class="ai-privacy-details">
            <summary>무엇이 전송되나요?</summary>
            <div id="ai-privacy-help">
              <p><strong>전송:</strong> 현재 일정의 장소 ID와 순서, 여행 조건(기간·인원·예산·이동 수단·스타일·우천 우선), 가정값, 요청 문장, 후보 장소 목록(최대 24곳)만 보내요.</p>
              <p><strong>전송하지 않음:</strong> 모둠 별칭, 학생 이름·연락처, 안전 체크리스트, 메모, API 키(키는 요청 헤더로만 전송).</p>
            </div>
          </details>
        </div>

        <div class="modal-actions">
          <button type="button" class="btn btn-ghost" data-ai-close>취소</button>
          <button type="submit" class="btn btn-primary" data-ai-submit ${can ? '' : 'disabled'}>${errorMessage ? '다시 시도' : '요청 보내기'}${icon('sparkles')}</button>
        </div>
        <p class="fine" data-ai-submit-help>${can ? '전송하면 Gemini가 제안을 만들고, 적용하기를 누르기 전까지 일정은 바뀌지 않아요.' : !consent ? '전송 동의에 체크하면 요청을 보낼 수 있어요.' : '요청 문장을 입력하면 보낼 수 있어요.'}</p>
      </form>
    `;

    const form = qs<HTMLFormElement>(body, '[data-ai-form]')!;
    const textarea = qs<HTMLTextAreaElement>(body, '#ai-request')!;
    const consentBox = qs<HTMLInputElement>(body, '#ai-consent')!;

    textarea.addEventListener('input', () => {
      let value = textarea.value;
      if (Array.from(value).length > AI_MAX_REQUEST_CHARS) {
        value = Array.from(value).slice(0, AI_MAX_REQUEST_CHARS).join('');
        textarea.value = value;
      }
      requestText = value;
      updateSubmitState();
    });
    consentBox.addEventListener('change', () => {
      consent = consentBox.checked;
      updateSubmitState();
    });
    body.querySelectorAll<HTMLButtonElement>('[data-suggestion]').forEach((btn) => {
      btn.addEventListener('click', () => {
        requestText = btn.dataset.suggestion ?? '';
        textarea.value = requestText;
        textarea.focus();
        updateSubmitState();
      });
    });
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      if (!consent || requestText.trim().length === 0) return;
      void submitRequest();
    });

    updateSubmitState();
    if (focusError && errorMessage) {
      const err = qs<HTMLElement>(body, '#ai-error');
      if (err) {
        err.hidden = false;
        err.textContent = errorMessage;
        err.focus();
      }
    } else {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }

  function renderLoading(): void {
    stage = 'loading';
    body.innerHTML = `
      <div class="ai-loading" role="status">
        <span class="ai-spinner" aria-hidden="true">${icon('sparkles')}</span>
        <h3 tabindex="-1">AI가 제안을 만들고 있어요…</h3>
        <p>보통 몇 초면 끝나요. 최대 20초까지 기다리며, 그동안 현재 일정은 바뀌지 않아요.</p>
        <button type="button" class="btn btn-ghost btn-sm" data-ai-cancel-load>요청 취소</button>
      </div>
    `;
    const cancelBtn = qs<HTMLButtonElement>(body, '[data-ai-cancel-load]');
    cancelBtn?.addEventListener('click', () => {
      requestSeq += 1;
      controller?.abort();
      controller = null;
      errorMessage = '';
      renderForm();
    });
    cancelBtn?.focus();
  }

  async function submitRequest(): Promise<void> {
    const current = store.getCurrentPlan();
    if (!current?.selected) {
      setError('조정할 일정이 없어요. 먼저 코스를 골라 주세요.');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError('오프라인 상태예요. 인터넷에 연결된 뒤 다시 시도해 주세요.');
      return;
    }
    const apiKey = getApiKey();
    if (!apiKey) {
      setError('Gemini API 키가 없어요. 설정에서 키를 먼저 넣어 주세요.');
      return;
    }
    const req: AiAdjustRequest = buildAiAdjustRequest(current, requestText, placePack);
    if (req.candidates.length === 0) {
      setError('AI가 고를 수 있는 후보 장소가 없어요. 출발 권역이나 스타일을 바꿔 보세요.');
      return;
    }

    const seq = ++requestSeq;
    controller?.abort();
    controller = new AbortController();
    errorMessage = '';
    renderLoading();

    try {
      const result = await requestAdjustment(req, apiKey, store.getState().settings.aiModel, controller.signal);
      if (closed || seq !== requestSeq) return;
      // 이중 검증: 요청에 포함한 후보(최대 24곳) 밖의 장소가 있으면 적용하지 않는다.
      const checked = validateAiAdjustment(result, req);
      if (!checked.ok) {
        setError(AI_INVALID_RESPONSE_MESSAGE);
        return;
      }
      const latestPlan = store.getCurrentPlan();
      if (!latestPlan?.selected) {
        setError('일정이 바뀌어 제안을 미리 볼 수 없어요. 다시 시도해 주세요.');
        return;
      }
      const nextPreview = previewAiAdjustment(latestPlan, checked.value, placePack);
      if (!nextPreview) {
        setError(AI_INVALID_RESPONSE_MESSAGE);
        return;
      }
      response = checked.value;
      preview = nextPreview;
      stage = 'preview';
      renderPreview();
    } catch (error) {
      if (closed || seq !== requestSeq) return;
      if (error instanceof AiError && error.code === 'aborted') return;
      if (error instanceof AiError) {
        setError(error.code === 'invalid-response' ? AI_INVALID_RESPONSE_MESSAGE : error.message);
      } else {
        setError('AI 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    } finally {
      if (seq === requestSeq) controller = null;
    }
  }

  function renderPreview(): void {
    if (!preview || !response) return;
    stage = 'preview';
    const current = store.getCurrentPlan();
    if (!current) return;
    const budget = current.input.budgetPerPerson;
    const before = preview.beforeCost.totalPerPerson;
    const after = preview.afterCost.totalPerPerson;
    const diff = after - before;
    const afterRemain = budget - after;
    const warningDelta = preview.afterWarnings.length - preview.beforeWarnings.length;
    const note = response.note.trim() || '설명이 없어요.';

    const dayChangesHtml = preview.dayChanges
      .map((change) => {
        const same = change.beforeNames.join('|') === change.afterNames.join('|');
        const delta =
          change.removedNames.length === 0 && change.addedNames.length === 0
            ? `<p class="ai-delta ai-delta--same">${icon('check')}${same ? '순서와 장소가 그대로예요.' : '장소는 같고 순서만 바뀌었어요.'}</p>`
            : `<p class="ai-delta">
                ${change.removedNames.map((n) => `<span class="delta-out">− ${escapeHtml(n)}</span>`).join('')}
                ${change.addedNames.map((n) => `<span class="delta-in">+ ${escapeHtml(n)}</span>`).join('')}
              </p>`;
        return `
          <div class="ai-day-change">
            <h4>Day ${change.day}</h4>
            <div class="ai-route-compare">
              <div>
                <span class="mini-label">변경 전</span>
                <p>${change.beforeNames.length > 0 ? change.beforeNames.map(escapeHtml).join(' → ') : '장소 없음'}</p>
              </div>
              <div>
                <span class="mini-label">변경 후</span>
                <p>${change.afterNames.length > 0 ? change.afterNames.map(escapeHtml).join(' → ') : '장소 없음'}</p>
              </div>
            </div>
            ${delta}
          </div>`;
      })
      .join('');

    const warningsHtml =
      preview.afterWarnings.length === 0
        ? `<p class="ai-warning-ok">${icon('check-circle')}적용 후에는 걸리는 경고가 없어요.</p>`
        : `
          <div class="ai-warning-box">
            <p class="ai-warning-title">${icon('alert-triangle')}<strong>적용하면 아래 경고가 남아요.</strong>${
              warningDelta > 0
                ? `<span>경고가 ${warningDelta}개 늘어나요.</span>`
                : warningDelta < 0
                  ? `<span>경고가 ${-warningDelta}개 줄어요.</span>`
                  : '<span>경고 수는 그대로예요.</span>'
            }</p>
            <ul class="ai-warning-list">
              ${preview.afterWarnings
                .map((w) => {
                  const severity = WARNING_SEVERITY[w.id];
                  return `<li class="ai-warning-item ai-warning-item--${severity}">${icon(severity === 'danger' ? 'alert-circle' : 'alert-triangle')}<div><strong>${escapeHtml(WARNING_LABELS[w.id])}</strong><p>${escapeHtml(w.message)}</p></div></li>`;
                })
                .join('')}
            </ul>
          </div>`;

    body.innerHTML = `
      <div class="ai-preview">
        <div class="ai-preview-banner">
          <span class="preview-flag">${icon('sparkles')}아직 적용되지 않은 제안</span>
          <h3 tabindex="-1" data-ai-preview-heading>AI 제안 미리보기</h3>
          <p class="ai-note"><span class="mini-label">AI 설명</span> ${escapeHtml(note)}</p>
        </div>

        <div class="ai-cost-compare">
          <div class="ai-cost-main">
            <span class="mini-label">1인 예상 비용</span>
            <p><strong>${escapeHtml(formatWon(before))}</strong>${icon('arrow-right')}<strong>${escapeHtml(formatWon(after))}</strong>
              <span class="ai-cost-diff${diff > 0 ? ' is-up' : diff < 0 ? ' is-down' : ''}">${diff === 0 ? '변화 없음' : diff > 0 ? `+${escapeHtml(formatWon(diff))}` : `−${escapeHtml(formatWon(-diff))}`}</span>
            </p>
          </div>
          <p class="ai-budget-after${afterRemain < 0 ? ' is-over' : ''}">
            ${icon(afterRemain < 0 ? 'alert-circle' : 'wallet')}
            ${afterRemain < 0 ? `예산 ${escapeHtml(formatWon(budget))}보다 ${escapeHtml(formatWon(-afterRemain))} 초과해요.` : `예산 ${escapeHtml(formatWon(budget))} 이내 · ${escapeHtml(formatWon(afterRemain))} 남아요.`}
          </p>
        </div>

        <section class="ai-changes" aria-labelledby="ai-changes-title">
          <h4 class="ai-section-title" id="ai-changes-title">일자별 변경 전 → 후</h4>
          ${dayChangesHtml}
        </section>

        <section class="ai-warnings" aria-labelledby="ai-warnings-title">
          <h4 class="ai-section-title" id="ai-warnings-title">경고 미리보기 (${preview.beforeWarnings.length}개 → ${preview.afterWarnings.length}개)</h4>
          ${warningsHtml}
        </section>

        <div class="modal-actions ai-preview-actions">
          <button type="button" class="btn btn-ghost" data-ai-cancel-preview>취소</button>
          <button type="button" class="btn btn-primary" data-ai-apply>${icon('check')}적용하기</button>
        </div>
        <p class="fine">AI 문장은 참고 설명이에요. AI가 예산·시간을 만족한다고 말해도 앱이 로컬에서 다시 계산한 결과를 우선해요. "적용하기"를 누르기 전까지 현재 일정은 바뀌지 않아요.</p>
      </div>
    `;

    qs<HTMLElement>(body, '[data-ai-preview-heading]')?.focus();

    qs<HTMLButtonElement>(body, '[data-ai-cancel-preview]')?.addEventListener('click', () => {
      showToast('AI 제안을 적용하지 않았어요.');
      closeDialog();
      focusSelector('[data-action="open-ai"]');
    });

    qs<HTMLButtonElement>(body, '[data-ai-apply]')?.addEventListener('click', () => {
      if (!response) return;
      const applied = store.applyAiSuggestion(response);
      if (!applied) {
        setError('AI 제안을 적용하지 못했어요. 일정을 다시 확인한 뒤 직접 장소를 바꿔 보세요.');
        return;
      }
      closeDialog();
      showToast('AI 제안을 적용했어요. 비용과 경고를 다시 계산했어요.', 'success');
      announce(planUpdateMessage('AI 제안을 적용했어요.'));
      focusSelector('[data-action="open-ai"]');
    });
  }

  dialog.addEventListener('click', (event) => {
    const target = event.target as HTMLElement;
    if (target === dialog || target.closest('[data-ai-close]')) {
      if (stage === 'preview' && target.closest('[data-ai-close]')) {
        showToast('AI 제안을 적용하지 않았어요.');
      }
      closeDialog();
    }
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeDialog();
  });
  dialog.addEventListener('close', () => {
    if (!closed) {
      closed = true;
      requestSeq += 1;
      controller?.abort();
    }
    dialog.remove();
  });

  overlayRoot().appendChild(dialog);
  dialog.showModal();
  renderForm();
}
