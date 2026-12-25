import * as store from '../app/store';
import { placePack } from '../data/place-pack';
import { clearApiKey, getApiKey, isApiKeyRemembered, maskApiKey, setApiKey } from '../ai/api-key';
import { formatDate, formatDateTime } from '../domain/format';
import { AI_MODEL_LABELS, AI_MODELS, MAX_PLANS, type AiModel } from '../domain/types';
import { confirmDialog } from './dialogs';
import { announce, downloadText, escapeHtml, focusSelector, qs, showToast } from './dom';
import { icon } from './icons';
import { renderShell } from './shell';

function aiKeySection(aiModel: AiModel): string {
  const key = getApiKey();
  const hasKey = key.length > 0;
  const remembered = isApiKeyRemembered();
  const masked = maskApiKey(key);

  return `
    <section class="settings-card" aria-labelledby="settings-ai-title">
      <div class="settings-card-head">
        <span class="settings-icon" aria-hidden="true">${icon('key')}</span>
        <div>
          <h2 id="settings-ai-title">AI 키 관리 <span class="optional">(선택)</span></h2>
          <p>Gemini 키를 넣으면 "AI로 조정하기"를 쓸 수 있어요. 키가 없어도 나머지 기능은 모두 똑같이 동작해요.</p>
        </div>
      </div>

      <div class="field settings-model-field">
        <label for="ai-model-select">AI 모델</label>
        <select id="ai-model-select" aria-describedby="ai-model-help">
          ${AI_MODELS.map(
            (model) => `<option value="${model}" ${model === aiModel ? 'selected' : ''}>${escapeHtml(AI_MODEL_LABELS[model])}</option>`,
          ).join('')}
        </select>
        <p class="field-help" id="ai-model-help">AI 조정 요청에 쓸 Gemini 모델이에요. 빠른 모델은 응답이 짧고, 정교한 모델은 더 오래 걸릴 수 있어요. 어느 쪽이든 앱이 응답을 검증하고 비용·경고는 로컬에서 다시 계산해요.</p>
      </div>

      <div class="key-status${hasKey ? ' has-key' : ''}" role="status">
        ${icon(hasKey ? 'check-circle' : 'info')}
        <div>
          ${
            hasKey
              ? `<strong>키가 저장되어 있어요: <code>${escapeHtml(masked)}</code></strong>
                 <p>${remembered ? '이 기기에 저장됨 (localStorage) · 공용 기기라면 사용 후 키를 삭제하세요.' : '이 탭에서만 사용 (sessionStorage) · 탭을 닫으면 사라져요.'}</p>`
              : `<strong>저장된 AI 키가 없어요.</strong><p>일정 상세의 "AI로 조정하기" 버튼이 비활성화되고 이유가 표시돼요.</p>`
          }
        </div>
      </div>

      <form id="api-key-form" class="api-key-form" novalidate>
        <div class="field">
          <label for="api-key-input">Gemini API 키</label>
          <input id="api-key-input" name="apiKey" type="password" autocomplete="off" autocapitalize="off" spellcheck="false"
            placeholder="${hasKey ? '새 키를 넣으면 저장된 키가 바뀌어요' : 'AIza로 시작하는 Gemini API 키'}"
            aria-describedby="api-key-help" />
          <p class="field-help" id="api-key-help">키는 입력창에 다시 표시하지 않아요. 새 키를 넣으면 기존 키를 바꿔요.</p>
        </div>
        <label class="check-inline">
          <input type="checkbox" id="api-key-remember" ${remembered ? 'checked' : ''} />
          <span>이 기기에 키 저장 (공용 기기에서는 체크하지 마세요)</span>
        </label>
        <p class="field-error" id="api-key-error" role="alert" hidden></p>
        <div class="inline-actions">
          <button type="submit" class="btn btn-primary btn-sm">${hasKey ? '키 바꾸기' : '키 저장'}</button>
          <button type="button" class="btn btn-ghost btn-sm" id="api-key-clear" ${hasKey ? '' : 'disabled'}>${icon('trash')}저장된 키 삭제</button>
        </div>
      </form>

      <div class="notice notice--info settings-notice">
        ${icon('shield')}
        <div>
          <strong>키는 이 브라우저에만 저장돼요.</strong>
          <p>기본은 탭을 닫으면 사라지는 sessionStorage이고, "이 기기에 키 저장"을 체크한 경우에만 localStorage에 남아요. 키는 Gemini 요청의 <code>x-goog-api-key</code> 헤더로만 보내며 계획·인쇄물·내보내기·주소창에는 넣지 않아요. 공용 기기에서는 사용 후 꼭 삭제하세요.</p>
        </div>
      </div>
    </section>`;
}

function dataSection(planCount: number, usageBytes: number, lastBackup: number | null): string {
  const limit = store.getPlanLimit();
  const usageText = usageBytes >= 1024 ? `${(usageBytes / 1024).toFixed(1)} KB` : `${usageBytes} B`;
  return `
    <section class="settings-card" aria-labelledby="settings-data-title">
      <div class="settings-card-head">
        <span class="settings-icon" aria-hidden="true">${icon('book-open')}</span>
        <div>
          <h2 id="settings-data-title">장소 데이터와 저장 공간</h2>
          <p>요금·체류 시간·좌표·출처가 담긴 내장 장소 데이터와 이 기기의 계획 저장량이에요.</p>
        </div>
      </div>
      <dl class="info-grid info-grid--settings">
        <div><dt>팩</dt><dd>${escapeHtml(placePack.title)}</dd></div>
        <div><dt>구분</dt><dd>${placePack.isSample ? '예시 데이터 (실제 장소 정보 아님)' : '검증 데이터'}</dd></div>
        <div><dt>기준일</dt><dd>${escapeHtml(placePack.publishedAt)}</dd></div>
        <div><dt>수록 장소</dt><dd>${placePack.places.length}곳 · 출처 ${placePack.sources.length}개</dd></div>
        <div><dt>저장된 계획</dt><dd>${planCount}개 / 최대 ${Math.max(limit, planCount)}개${store.getState().settings.classroomMode ? ' (교실 모드)' : ''}</dd></div>
        <div><dt>계획 저장량</dt><dd>약 ${usageText}</dd></div>
        <div><dt>마지막 전체 백업</dt><dd>${lastBackup ? escapeHtml(formatDateTime(lastBackup)) : '아직 없음'}</dd></div>
        <div><dt>자동 저장</dt><dd>이 기기 브라우저 저장소에 즉시 저장</dd></div>
      </dl>
      <p class="field-help">${escapeHtml(placePack.disclaimer)}</p>
      <div class="inline-actions">
        <button type="button" class="btn btn-secondary btn-sm" data-action="settings-export-backup" ${planCount === 0 ? 'disabled' : ''}>${icon('download')}전체 백업 내보내기</button>
        <button type="button" class="btn btn-ghost btn-sm" data-shell-action="data-info">${icon('info')}데이터 안내 자세히 보기</button>
      </div>
    </section>`;
}

export function renderSettings(root: HTMLElement): void {
  const state = store.getState();
  const settings = state.settings;
  const planCount = state.plans.length;
  const usageBytes = store.getStorageUsageBytes();
  const lastBackup = store.getLastBackupAt();

  const content = `
    <div class="page settings-page">
      <header class="page-head page-head--narrow">
        <p class="eyebrow">설정</p>
        <h1>내 화면과 데이터를 관리해요</h1>
        <p class="page-lead">화면 설정은 이 기기에만 저장돼요. 계획·안전 체크리스트·AI 키도 서버로 보내지 않아요.</p>
      </header>

      <div class="settings-grid">
        <section class="settings-card" aria-labelledby="settings-display-title">
          <div class="settings-card-head">
            <span class="settings-icon" aria-hidden="true">${icon('sun')}</span>
            <div>
              <h2 id="settings-display-title">화면과 저장</h2>
              <p>교실 조명과 기기에 맞게 바꿔 보세요. 바로 적용되고 이 기기에 저장돼요.</p>
            </div>
          </div>

          <fieldset class="form-field">
            <legend>테마</legend>
            <div class="segmented segmented--2">
              <label class="seg-option">
                <input type="radio" name="theme" value="light" ${settings.theme === 'light' ? 'checked' : ''} />
                <span class="seg-face">${icon('sun')}<strong>밝게</strong></span>
              </label>
              <label class="seg-option">
                <input type="radio" name="theme" value="dark" ${settings.theme === 'dark' ? 'checked' : ''} />
                <span class="seg-face">${icon('moon')}<strong>어둡게</strong></span>
              </label>
            </div>
          </fieldset>

          <fieldset class="form-field">
            <legend>글자 크기</legend>
            <div class="segmented segmented--2">
              <label class="seg-option">
                <input type="radio" name="fontSize" value="default" ${settings.fontSize === 'default' ? 'checked' : ''} />
                <span class="seg-face"><strong>기본</strong></span>
              </label>
              <label class="seg-option">
                <input type="radio" name="fontSize" value="large" ${settings.fontSize === 'large' ? 'checked' : ''} />
                <span class="seg-face"><strong>크게</strong></span>
              </label>
            </div>
            <p class="field-help">"크게"는 글자와 버튼을 약 12% 키워요. 브라우저 확대(200%)와 함께 써도 화면이 잘리지 않아요.</p>
          </fieldset>

          <div class="toggle-field">
            <label class="switch-row" for="setting-high-contrast">
              <input type="checkbox" id="setting-high-contrast" class="switch-input" ${settings.highContrast ? 'checked' : ''} aria-describedby="high-contrast-help" />
              <span class="switch-track" aria-hidden="true"></span>
              <span class="switch-text">
                <strong>고대비 테마</strong>
                <small id="high-contrast-help">검정 바탕에 흰색 글자, 노랑 강조색으로 바꿔요. 밝은 교실·어두운 화면·인쇄 미리보기에서 글자를 더 또렷하게 볼 수 있어요.</small>
              </span>
            </label>
          </div>

          <div class="toggle-field">
            <label class="switch-row" for="setting-reduced-motion">
              <input type="checkbox" id="setting-reduced-motion" class="switch-input" ${settings.reducedMotion ? 'checked' : ''} aria-describedby="reduced-motion-help" />
              <span class="switch-track" aria-hidden="true"></span>
              <span class="switch-text">
                <strong>모션 줄이기</strong>
                <small id="reduced-motion-help">카드 전환·지도 이동 애니메이션·로딩 반짝임을 줄이거나 즉시 표시해요. 기기에서 모션 줄이기를 켜 둔 경우에도 자동으로 줄어요.</small>
              </span>
            </label>
          </div>

          <div class="toggle-field">
            <label class="switch-row" for="setting-classroom-mode">
              <input type="checkbox" id="setting-classroom-mode" class="switch-input" ${settings.classroomMode ? 'checked' : ''} aria-describedby="classroom-mode-help" />
              <span class="switch-track" aria-hidden="true"></span>
              <span class="switch-text">
                <strong>교실 모드 (계획 최대 12개)</strong>
                <small id="classroom-mode-help">한 기기를 여러 모둠이 돌려 쓸 때 켜세요. 끄면 새 계획은 5개 이하일 때만 추가할 수 있고, 이미 저장된 계획은 그대로 남아요.</small>
              </span>
            </label>
          </div>
        </section>

        ${aiKeySection(settings.aiModel)}
        ${dataSection(planCount, usageBytes, lastBackup)}

        <section class="settings-card settings-card--danger" aria-labelledby="settings-danger-title">
          <div class="settings-card-head">
            <span class="settings-icon" aria-hidden="true">${icon('trash')}</span>
            <div>
              <h2 id="settings-danger-title">전체 계획 삭제</h2>
              <p>이 기기에 저장된 모든 여행 계획을 지워요. 화면 설정과 AI 키는 그대로 남아요.</p>
            </div>
          </div>
          <div class="danger-row">
            <p>지금 저장된 계획: <strong>${planCount}개</strong>${planCount === 0 ? ' · 삭제할 계획이 없어요.' : ''}</p>
            <button type="button" class="btn btn-danger btn-sm" id="delete-all-plans" ${planCount === 0 ? 'disabled' : ''}>${icon('trash')}모든 계획 삭제</button>
          </div>
        </section>

        <section class="settings-card settings-card--about" aria-labelledby="settings-about-title">
          <div class="settings-card-head">
            <span class="settings-icon" aria-hidden="true">${icon('compass')}</span>
            <div>
              <h2 id="settings-about-title" tabindex="-1">모둠 여행 플래너 <span class="version-text">v1.1.0</span></h2>
              <p>학생 모둠이 직접 짜는 여행 사전 조사 도구예요. 공식 현장체험학습 기안서가 아니며, 학교 규정 확인과 교사 승인은 학교 절차로 진행해요.</p>
            </div>
          </div>
          <div class="inline-actions">
            <button type="button" class="btn btn-ghost btn-sm" data-shell-action="update-log">${icon('history')}업데이트 내역</button>
            <button type="button" class="btn btn-ghost btn-sm" data-shell-action="shortcuts">${icon('keyboard')}단축키</button>
            <a class="btn btn-ghost btn-sm" href="#/home">${icon('arrow-left')}홈으로</a>
          </div>
        </section>
      </div>
    </div>`;

  root.innerHTML = renderShell({ route: 'settings', content });
  bindSettings(root);
}

function bindSettings(root: HTMLElement): void {
  root.querySelectorAll<HTMLInputElement>('input[name="theme"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const theme = input.value === 'dark' ? 'dark' : 'light';
      store.setSettings({ theme });
      announce(theme === 'dark' ? '어두운 테마로 바꿨어요.' : '밝은 테마로 바꿨어요.');
      focusSelector(`input[name="theme"][value="${theme}"]`);
    });
  });

  root.querySelectorAll<HTMLInputElement>('input[name="fontSize"]').forEach((input) => {
    input.addEventListener('change', () => {
      if (!input.checked) return;
      const fontSize = input.value === 'large' ? 'large' : 'default';
      store.setSettings({ fontSize });
      announce(fontSize === 'large' ? '글자 크기를 크게 바꿨어요.' : '글자 크기를 기본으로 바꿨어요.');
      focusSelector(`input[name="fontSize"][value="${fontSize}"]`);
    });
  });

  qs<HTMLInputElement>(root, '#setting-reduced-motion')?.addEventListener('change', (event) => {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    store.setSettings({ reducedMotion: checked });
    announce(checked ? '모션 줄이기를 켰어요.' : '모션 줄이기를 껐어요.');
    focusSelector('#setting-reduced-motion');
  });

  qs<HTMLInputElement>(root, '#setting-high-contrast')?.addEventListener('change', (event) => {
    const checked = (event.currentTarget as HTMLInputElement).checked;
    store.setSettings({ highContrast: checked });
    announce(checked ? '고대비 테마를 켰어요.' : '고대비 테마를 껐어요.');
    focusSelector('#setting-high-contrast');
  });

  qs<HTMLInputElement>(root, '#setting-classroom-mode')?.addEventListener('change', (event) => {
    const input = event.currentTarget as HTMLInputElement;
    const checked = input.checked;
    if (!checked && store.getState().plans.length > MAX_PLANS) {
      const count = store.getState().plans.length;
      void confirmDialog({
        title: '교실 모드를 끌까요?',
        message: `지금 계획이 ${count}개 있어요. 교실 모드를 끄면 기존 계획은 그대로 남지만, 새 계획은 ${MAX_PLANS}개 이하가 될 때까지 추가할 수 없어요.`,
        confirmLabel: '교실 모드 끄기',
      }).then((ok) => {
        if (ok) {
          store.setSettings({ classroomMode: false });
          announce('교실 모드를 껐어요.');
        } else {
          store.refresh();
        }
        focusSelector('#setting-classroom-mode');
      });
      return;
    }
    store.setSettings({ classroomMode: checked });
    announce(checked ? '교실 모드를 켰어요. 계획을 최대 12개까지 저장할 수 있어요.' : '교실 모드를 껐어요.');
    focusSelector('#setting-classroom-mode');
  });

  qs<HTMLSelectElement>(root, '#ai-model-select')?.addEventListener('change', (event) => {
    const select = event.currentTarget as HTMLSelectElement;
    const model = AI_MODELS.includes(select.value as AiModel) ? (select.value as AiModel) : 'gemini-2.5-flash';
    store.setSettings({ aiModel: model });
    announce(`AI 모델을 ${AI_MODEL_LABELS[model]}로 바꿨어요.`);
    focusSelector('#ai-model-select');
  });

  qs<HTMLButtonElement>(root, '[data-action="settings-export-backup"]')?.addEventListener('click', () => {
    const text = store.exportAllPlans();
    if (!text) {
      showToast('내보낼 계획이 없어요.', 'error');
      return;
    }
    const count = store.getState().plans.length;
    downloadText(`trip-planner-backup-${formatDate(new Date())}.json`, text);
    store.markBackupDone();
    showToast(`계획 ${count}개를 한 파일로 백업했어요. API 키는 포함되지 않아요.`, 'success');
    focusSelector('[data-action="settings-export-backup"]');
  });

  const keyForm = qs<HTMLFormElement>(root, '#api-key-form');
  const keyInput = qs<HTMLInputElement>(root, '#api-key-input');
  const rememberInput = qs<HTMLInputElement>(root, '#api-key-remember');
  const keyError = qs<HTMLElement>(root, '#api-key-error');

  keyForm?.addEventListener('submit', (event) => {
    event.preventDefault();
    if (!keyInput || !keyError) return;
    const value = keyInput.value.trim();
    if (!value) {
      keyError.textContent = 'Gemini API 키를 입력해 주세요.';
      keyError.hidden = false;
      keyInput.setAttribute('aria-invalid', 'true');
      keyInput.focus();
      return;
    }
    if (/\s/.test(value)) {
      keyError.textContent = 'API 키에는 공백이 들어가면 안 돼요. 키를 다시 확인해 주세요.';
      keyError.hidden = false;
      keyInput.setAttribute('aria-invalid', 'true');
      keyInput.focus();
      return;
    }
    const remembered = rememberInput?.checked === true;
    setApiKey(value, remembered);
    keyInput.value = '';
    showToast(
      remembered
        ? 'AI 키를 이 기기에 저장했어요. 공용 기기라면 사용 후 삭제하세요.'
        : 'AI 키를 이 탭에만 저장했어요. 탭을 닫으면 사라져요.',
      'success',
    );
    store.refresh();
    focusSelector('#api-key-input');
  });

  keyInput?.addEventListener('input', () => {
    if (!keyInput || !keyError) return;
    keyInput.removeAttribute('aria-invalid');
    keyError.hidden = true;
  });

  qs<HTMLButtonElement>(root, '#api-key-clear')?.addEventListener('click', () => {
    clearApiKey();
    showToast('저장된 AI 키를 삭제했어요.', 'success');
    announce('저장된 AI 키를 삭제했어요.');
    store.refresh();
    focusSelector('#api-key-input');
  });

  qs<HTMLButtonElement>(root, '#delete-all-plans')?.addEventListener('click', () => {
    const count = store.getState().plans.length;
    if (count === 0) return;
    void confirmDialog({
      title: '모든 계획을 삭제할까요?',
      message: `이 기기에 저장된 계획 ${count}개를 모두 지워요.`,
      detail: '삭제한 계획은 되돌릴 수 없어요. 화면 설정과 AI 키는 그대로 남아요. 필요하면 먼저 전체 백업으로 내보내 두세요.',
      confirmLabel: '모두 삭제하기',
      danger: true,
    }).then((ok) => {
      if (!ok) return;
      store.deleteAllPlans();
      showToast('모든 계획을 삭제했어요.', 'success');
      announce('모든 계획을 삭제했어요.');
      focusSelector('#settings-about-title');
    });
  });
}
