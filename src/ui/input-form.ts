import * as store from '../app/store';
import { navigateTo } from '../app/router';
import { validateTripInput } from '../domain/input';
import { formatManWon, formatWon } from '../domain/format';
import {
  MAX_PLANS,
  PLACE_TAGS,
  REGIONS,
  type PlaceTag,
  type Transport,
  type TripDays,
  type TripInput,
} from '../domain/types';
import { confirmDialog } from './dialogs';
import { escapeHtml, qs, qsa, showToast } from './dom';
import { icon } from './icons';
import { renderShell } from './shell';

const DAY_OPTIONS: { value: TripDays; label: string; hint: string }[] = [
  { value: 1, label: '당일(1일)', hint: '하루 알차게' },
  { value: 2, label: '1박 2일', hint: '하루 더 여유롭게' },
  { value: 3, label: '2박 3일', hint: '여러 권역까지' },
];

const TRANSPORT_OPTIONS: { value: Transport; label: string; hint: string; iconName: string }[] = [
  { value: 'transit', label: '대중교통', hint: '버스·지하철 중심', iconName: 'train' },
  { value: 'walk', label: '도보 중심', hint: '걸어서 다니기', iconName: 'walk' },
  { value: 'bus', label: '버스(전세버스 가정)', hint: '버스 1일 요금 가정', iconName: 'bus' },
];

function renderForm(draft: TripInput, mode: 'new' | 'edit'): string {
  const days = draft.days;
  const budgetMan = Math.round(draft.budgetPerPerson / 10_000);
  const stylesSelected = new Set(draft.styles);
  const stylesFull = stylesSelected.size >= 2;
  const backHref = mode === 'edit' ? '#/candidates' : '#/home';
  const backLabel = mode === 'edit' ? '후보 비교로 돌아가기' : '홈으로';

  return `
    <div class="page input-page">
      <div class="page-top no-print">
        <a class="back-link" href="${backHref}">${icon('arrow-left')}<span>${backLabel}</span></a>
      </div>
      <header class="page-head page-head--narrow">
        <p class="eyebrow">${mode === 'edit' ? '조건 수정' : '새 여행 계획'}</p>
        <h1>${mode === 'edit' ? '여행 조건을 다시 골라요' : '어떤 여행을 떠올리고 있나요?'}</h1>
        <p class="page-lead">조건을 고르면 성격이 다른 후보 코스 3개를 만들어 드려요. 나중에 일정에서 장소를 바꾸거나 빼도 예상 경비와 경고가 바로 다시 계산돼요.</p>
      </header>

      <form id="trip-input-form" class="input-form" novalidate>
        <div id="form-error" class="form-error" role="alert" tabindex="-1" hidden></div>

        <section class="form-card" aria-labelledby="form-basic-title">
          <div class="form-card-head">
            <span class="step-mark">01</span>
            <div>
              <h2 id="form-basic-title">누구와, 얼마나, 얼마로 떠나나요?</h2>
              <p>모둠 별칭은 선택이에요. 학생 이름·연락처는 적지 않아요.</p>
            </div>
          </div>

          <div class="form-field">
            <div class="label-row">
              <label for="group-alias">모둠 별칭 <span class="optional">(선택)</span></label>
              <span class="char-count" id="alias-count" aria-hidden="true">${Array.from(draft.groupAlias).length}/20</span>
            </div>
            <input id="group-alias" name="groupAlias" type="text" autocomplete="off" maxlength="20"
              value="${escapeHtml(draft.groupAlias)}" placeholder="예: 2학년 3반 2모둠" aria-describedby="alias-help" />
            <p class="field-help" id="alias-help">계획을 구분하는 이름이에요. 비워 두어도 돼요. (최대 20자)</p>
          </div>

          <fieldset class="form-field">
            <legend>기간</legend>
            <div class="segmented segmented--3" role="radiogroup" aria-label="여행 기간">
              ${DAY_OPTIONS.map(
                (opt) => `
                  <label class="seg-option">
                    <input type="radio" name="days" value="${opt.value}" ${opt.value === days ? 'checked' : ''} />
                    <span class="seg-face"><strong>${opt.label}</strong><small>${opt.hint}</small></span>
                  </label>`,
              ).join('')}
            </div>
            <p class="field-help">1박 이상이면 숙박비 가정이 자동으로 들어가요. 2박 3일은 확장 일정이에요.</p>
          </fieldset>

          <div class="form-grid-2">
            <div class="form-field">
              <label for="people-input">인원</label>
              <div class="stepper">
                <button type="button" class="stepper-btn" data-stepper="people" data-delta="-1" aria-label="인원 줄이기">${icon('minus')}</button>
                <input id="people-input" name="people" type="number" inputmode="numeric" min="2" max="8" step="1" value="${draft.people}" aria-describedby="people-help" />
                <span class="stepper-unit" aria-hidden="true">명</span>
                <button type="button" class="stepper-btn" data-stepper="people" data-delta="1" aria-label="인원 늘리기">${icon('plus')}</button>
              </div>
              <p class="field-help" id="people-help">2~8명까지. <span id="people-live" class="sr-only" aria-live="polite">현재 ${draft.people}명</span></p>
            </div>

            <div class="form-field">
              <div class="label-row">
                <label for="budget-input">1인당 예산</label>
                <output id="total-budget" class="total-budget" for="budget-input people-input">총 예산 ${formatManWon(draft.budgetPerPerson * draft.people)}</output>
              </div>
              <div class="money-input">
                <input id="budget-input" name="budget" type="number" inputmode="numeric" min="1" max="50" step="1" value="${budgetMan}" aria-describedby="budget-help" />
                <span aria-hidden="true">만 원</span>
              </div>
              <input id="budget-range" class="range" type="range" min="1" max="50" step="1" value="${budgetMan}" aria-label="1인당 예산 슬라이더, 1만 원부터 50만 원까지" />
              <p class="field-help" id="budget-help">1만~50만 원, 1만 원 단위. <span id="budget-live" class="sr-only" aria-live="polite"></span></p>
            </div>
          </div>
        </section>

        <section class="form-card" aria-labelledby="form-style-title">
          <div class="form-card-head">
            <span class="step-mark">02</span>
            <div>
              <h2 id="form-style-title">어떻게, 어떤 곳을 좋아하나요?</h2>
              <p>이동 수단과 스타일은 추천 점수와 이동 시간 계산에 쓰여요.</p>
            </div>
          </div>

          <div class="form-grid-2 form-grid-2--align-end">
            <div class="form-field">
              <label for="departure-region">출발 권역</label>
              <select id="departure-region" name="departureRegion" aria-describedby="region-help">
                ${REGIONS.map(
                  (region) => `<option value="${escapeHtml(region)}" ${region === draft.departureRegion ? 'selected' : ''}>${escapeHtml(region)}</option>`,
                ).join('')}
              </select>
              <p class="field-help" id="region-help">출발 권역과 인접한 권역의 장소를 살펴봐요. 제주는 제주 장소만 살펴봐요.</p>
            </div>
            <div class="region-note">
              ${icon('map-pin')}
              <p><strong>예시 팩은 수도권·강원·충청에 장소가 있어요.</strong> 다른 권역을 고르면 인접 권역 장소를 대신 살펴보고, 장소가 정말 없으면 부족 안내를 보여 줘요.</p>
            </div>
          </div>

          <fieldset class="form-field">
            <legend>이동 수단</legend>
            <div class="choice-grid choice-grid--3">
              ${TRANSPORT_OPTIONS.map(
                (opt) => `
                  <label class="choice-card">
                    <input type="radio" name="transport" value="${opt.value}" ${opt.value === draft.transport ? 'checked' : ''} />
                    <span class="choice-face">
                      <span class="choice-icon" aria-hidden="true">${icon(opt.iconName)}</span>
                      <span><strong>${opt.label}</strong><small>${opt.hint}</small></span>
                    </span>
                  </label>`,
              ).join('')}
            </div>
          </fieldset>

          <fieldset class="form-field">
            <legend>스타일 <span class="optional">(최대 2개)</span></legend>
            <div class="chip-grid">
              ${PLACE_TAGS.map((tag) => {
                const checked = stylesSelected.has(tag);
                const disabled = stylesFull && !checked;
                return `
                  <label class="chip${disabled ? ' is-disabled' : ''}">
                    <input class="style-checkbox" type="checkbox" name="styles" value="${escapeHtml(tag)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
                    <span class="chip-face">${escapeHtml(tag)}</span>
                  </label>`;
              }).join('')}
            </div>
            <p class="field-help" id="style-help"><span id="style-help-text">아직 고르지 않아도 괜찮아요. 최대 2개까지 고를 수 있어요.</span> <span id="style-live" class="sr-only" aria-live="polite"></span></p>
          </fieldset>

          <div class="toggle-field">
            <label class="switch-row" for="rain-indoor">
              <input type="checkbox" id="rain-indoor" name="rainIndoor" class="switch-input" ${draft.rainIndoor ? 'checked' : ''} aria-describedby="rain-help" />
              <span class="switch-track" aria-hidden="true"></span>
              <span class="switch-text">
                <strong>비 오면 실내 위주로</strong>
                <small id="rain-help">추천에서 실내 장소를 우대하고, 일정에 실외가 더 많으면 경고를 띄워요.</small>
              </span>
            </label>
          </div>
        </section>

        <div class="form-actions">
          <button type="submit" class="btn btn-primary btn-lg btn-pulse">
            ${mode === 'edit' ? '후보 다시 만들기' : '일정 만들기'}${icon('arrow-right')}
          </button>
          <a class="btn btn-ghost" href="${backHref}">취소</a>
        </div>
        <p class="form-footnote">${icon('info')}<span>모든 장소·요금·이동 시간은 예상치예요. 실제 운영 정보는 방문 전 공식 안내를 확인하세요. 입력한 내용은 이 기기에만 저장돼요.</span></p>
      </form>
    </div>`;
}

export function renderInput(root: HTMLElement): void {
  const context = store.getInputContext();
  const draft = context.draft;
  const content = renderForm(draft, context.mode);
  root.innerHTML = renderShell({ route: 'input', content });
  bindInput(root, context.mode, context.editPlanId);
}

function bindInput(root: HTMLElement, mode: 'new' | 'edit', editPlanId: string | null): void {
  const form = qs<HTMLFormElement>(root, '#trip-input-form');
  if (!form) return;

  const aliasInput = qs<HTMLInputElement>(root, '#group-alias');
  const aliasCount = qs<HTMLElement>(root, '#alias-count');
  const peopleInput = qs<HTMLInputElement>(root, '#people-input');
  const peopleLive = qs<HTMLElement>(root, '#people-live');
  const budgetInput = qs<HTMLInputElement>(root, '#budget-input');
  const budgetRange = qs<HTMLInputElement>(root, '#budget-range');
  const budgetLive = qs<HTMLElement>(root, '#budget-live');
  const totalBudget = qs<HTMLOutputElement>(root, '#total-budget');
  const styleBoxes = qsa<HTMLInputElement>(root, '.style-checkbox');
  const styleHelpText = qs<HTMLElement>(root, '#style-help-text');
  const styleLive = qs<HTMLElement>(root, '#style-live');
  const errorBox = qs<HTMLElement>(root, '#form-error');

  const clampPeople = (value: number): number => Math.min(8, Math.max(2, Number.isFinite(value) ? Math.round(value) : 4));
  const clampBudgetMan = (value: number): number => Math.min(50, Math.max(1, Number.isFinite(value) ? Math.round(value) : 3));

  const refreshTotal = () => {
    const people = Number(peopleInput?.value);
    const man = Number(budgetInput?.value);
    if (!totalBudget) return;
    if (!Number.isFinite(people) || !Number.isFinite(man) || people < 1 || man < 1) {
      totalBudget.textContent = '총 예산 –';
      if (budgetLive) budgetLive.textContent = '';
      return;
    }
    const total = people * man * 10_000;
    totalBudget.textContent = `총 예산 ${formatManWon(total)}`;
    if (budgetLive) {
      budgetLive.textContent = `1인당 예산 ${man}만 원, ${people}명 총 예산 ${formatWon(total)}`;
    }
  };

  aliasInput?.addEventListener('input', () => {
    const cleaned = Array.from(aliasInput.value.replace(/[\u0000-\u001F\u007F]/g, '')).slice(0, 20).join('');
    if (aliasInput.value !== cleaned) aliasInput.value = cleaned;
    if (aliasCount) aliasCount.textContent = `${Array.from(cleaned).length}/20`;
  });

  root.querySelectorAll<HTMLButtonElement>('[data-stepper="people"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!peopleInput) return;
      const delta = Number(btn.dataset.delta) || 0;
      const current = Number(peopleInput.value);
      const next = clampPeople((Number.isFinite(current) ? current : 4) + delta);
      peopleInput.value = String(next);
      if (peopleLive) peopleLive.textContent = `현재 ${next}명`;
      refreshTotal();
    });
  });

  peopleInput?.addEventListener('input', () => {
    const value = Number(peopleInput.value);
    if (Number.isInteger(value) && value >= 2 && value <= 8) {
      if (peopleLive) peopleLive.textContent = `현재 ${value}명`;
      refreshTotal();
    }
    peopleInput.removeAttribute('aria-invalid');
  });
  peopleInput?.addEventListener('change', () => {
    const next = clampPeople(Number(peopleInput.value));
    peopleInput.value = String(next);
    if (peopleLive) peopleLive.textContent = `현재 ${next}명`;
    peopleInput.removeAttribute('aria-invalid');
    refreshTotal();
  });

  budgetRange?.addEventListener('input', () => {
    if (!budgetInput || !budgetRange) return;
    budgetInput.value = budgetRange.value;
    budgetInput.removeAttribute('aria-invalid');
    refreshTotal();
  });

  budgetInput?.addEventListener('input', () => {
    const value = Number(budgetInput.value);
    if (Number.isFinite(value) && value >= 1 && value <= 50 && budgetRange) {
      budgetRange.value = String(clampBudgetMan(value));
    }
    budgetInput.removeAttribute('aria-invalid');
    refreshTotal();
  });
  budgetInput?.addEventListener('change', () => {
    if (!budgetInput) return;
    const next = clampBudgetMan(Number(budgetInput.value));
    budgetInput.value = String(next);
    if (budgetRange) budgetRange.value = String(next);
    budgetInput.removeAttribute('aria-invalid');
    refreshTotal();
  });

  const syncStyleChips = () => {
    const checked = styleBoxes.filter((box) => box.checked);
    const full = checked.length >= 2;
    styleBoxes.forEach((box) => {
      box.disabled = full && !box.checked;
      box.closest('.chip')?.classList.toggle('is-disabled', box.disabled);
    });
    if (styleHelpText) {
      styleHelpText.textContent = full
        ? '2개 선택됨 · 다른 스타일을 고르려면 하나를 해제하세요.'
        : '아직 고르지 않아도 괜찮아요. 최대 2개까지 고를 수 있어요.';
    }
    if (styleLive) {
      styleLive.textContent = checked.length > 0 ? `선택한 스타일 ${checked.map((b) => b.value).join(', ')}` : '선택한 스타일 없음';
    }
  };
  styleBoxes.forEach((box) => box.addEventListener('change', syncStyleChips));
  syncStyleChips();
  refreshTotal();

  const showErrors = (messages: string[], focusField?: HTMLElement | null) => {
    if (!errorBox) return;
    errorBox.replaceChildren();
    const title = document.createElement('strong');
    title.textContent = '입력한 내용을 다시 확인해 주세요.';
    errorBox.appendChild(title);
    if (messages.length > 0) {
      const list = document.createElement('ul');
      const seen = new Set<string>();
      for (const message of messages) {
        if (seen.has(message)) continue;
        seen.add(message);
        const li = document.createElement('li');
        li.textContent = message;
        list.appendChild(li);
      }
      errorBox.appendChild(list);
    }
    errorBox.hidden = false;
    focusField?.focus();
  };

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    if (errorBox) errorBox.hidden = true;
    peopleInput?.removeAttribute('aria-invalid');
    budgetInput?.removeAttribute('aria-invalid');

    const rawPeople = Number(peopleInput?.value);
    const rawMan = Number(budgetInput?.value);
    const checkedDays = form.querySelector<HTMLInputElement>('input[name="days"]:checked');
    const checkedTransport = form.querySelector<HTMLInputElement>('input[name="transport"]:checked');
    const regionSelect = qs<HTMLSelectElement>(root, '#departure-region');
    const rainInput = qs<HTMLInputElement>(root, '#rain-indoor');

    const styles = styleBoxes.filter((box) => box.checked).map((box) => box.value as PlaceTag);
    const candidate: TripInput = {
      groupAlias: aliasInput?.value ?? '',
      days: Number(checkedDays?.value ?? 1) as TripDays,
      people: rawPeople,
      budgetPerPerson: rawMan * 10_000,
      departureRegion: (regionSelect?.value ?? '수도권') as TripInput['departureRegion'],
      transport: (checkedTransport?.value ?? 'transit') as Transport,
      styles,
      rainIndoor: rainInput?.checked === true,
    };

    const validation = validateTripInput(candidate);
    let firstInvalid: HTMLElement | null = null;
    if (!validation.ok) {
      if (validation.fieldErrors.people) {
        peopleInput?.setAttribute('aria-invalid', 'true');
        firstInvalid = peopleInput;
      }
      if (validation.fieldErrors.budgetPerPerson) {
        budgetInput?.setAttribute('aria-invalid', 'true');
        firstInvalid = firstInvalid ?? budgetInput;
      }
      showErrors(validation.errors, firstInvalid);
      return;
    }

    const input = validation.value;
    const state = store.getState();

    const finishNavigate = () => {
      showToast(
        mode === 'edit'
          ? '조건을 바꿔 후보 3개를 다시 만들었어요.'
          : '후보 3개를 만들었어요. 마음에 드는 코스를 골라 보세요.',
        'success',
      );
      navigateTo('candidates');
    };

    if (mode === 'edit' && editPlanId && store.getPlanById(editPlanId)) {
      if (store.updatePlanConditions(editPlanId, input)) {
        finishNavigate();
      } else {
        showErrors(['조건을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.']);
      }
      return;
    }

    const create = (removeOldest: boolean) => {
      const result = store.createPlan(input, { removeOldest });
      if (result.ok) {
        finishNavigate();
      } else if (result.reason === 'limit') {
        showErrors([`계획은 최대 ${MAX_PLANS}개까지 저장할 수 있어요. 홈에서 하나를 삭제한 뒤 다시 시도해 주세요.`], errorBox);
      } else {
        showErrors(result.errors ?? ['여행 조건을 다시 확인해 주세요.'], errorBox);
      }
    };

    if (state.plans.length >= MAX_PLANS) {
      const oldest = state.plans[state.plans.length - 1];
      void confirmDialog({
        title: '가장 오래된 계획을 지우고 새 계획을 만들까요?',
        message: `계획이 이미 ${MAX_PLANS}개예요. 가장 오래된 "${oldest.input.groupAlias || '이름 없는 모둠'}" 계획을 삭제하고 새 계획을 만들어요.`,
        detail: '삭제한 계획은 되돌릴 수 없어요. 필요하면 먼저 홈에서 내보내기로 백업해 주세요.',
        confirmLabel: '지우고 만들기',
        danger: true,
      }).then((ok) => {
        if (ok) create(true);
      });
      return;
    }

    create(false);
  });
}
