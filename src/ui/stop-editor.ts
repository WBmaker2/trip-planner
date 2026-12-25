import * as store from '../app/store';
import { placePack } from '../data/place-pack';
import { formatWon } from '../domain/format';
import { previewReplaceStop } from '../domain/plan-edit';
import { filterPlaces, getReplacementOptions, type ReplacementOption } from '../domain/places';
import { effectiveTransferMode, realStops } from '../domain/timeline';
import { PLACE_TAGS, REGIONS, type Place, type PlaceTag, type Region, type TripDays } from '../domain/types';
import { overlayRoot } from './dialogs';
import { announce, escapeHtml, focusSelector, qs } from './dom';
import { icon } from './icons';
import { planUpdateMessage } from './plan-feedback';

const POSITION_LABELS = ['첫 번째', '두 번째', '세 번째', '네 번째'];

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function iconEl(name: string): Element {
  const wrapper = document.createElement('span');
  wrapper.innerHTML = icon(name);
  const svg = wrapper.firstElementChild;
  if (!svg) throw new Error('아이콘을 만들지 못했습니다.');
  return svg;
}

function closeAndRemove(dialog: HTMLDialogElement): void {
  if (dialog.open) dialog.close();
  dialog.remove();
}

function attachDialogDismiss(dialog: HTMLDialogElement): void {
  dialog.querySelectorAll<HTMLElement>('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (dialog.open) dialog.close();
    });
  });
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      if (dialog.open) dialog.close();
    }
  });
  dialog.addEventListener('close', () => dialog.remove());
}

function anchorText(option: ReplacementOption): string {
  if (option.anchorRelation === 'prev' && option.anchorName) return `이전 장소(${option.anchorName})에서`;
  if (option.anchorRelation === 'next' && option.anchorName) return `다음 장소(${option.anchorName})까지`;
  return '이 자리에서';
}

function hoursNode(place: Place): HTMLElement | null {
  if (!place.openingHours && !place.closedDays && place.reservationRequired === undefined) return null;
  const p = el('p', 'replace-hours');
  if (place.openingHours) p.append(el('span', '', `운영 ${place.openingHours}`));
  if (place.closedDays) p.append(el('span', '', `휴관 ${place.closedDays}`));
  if (place.reservationRequired) p.append(el('span', 'reserve-tag', '예약 필요'));
  return p;
}

function optionCard(
  option: ReplacementOption,
  plan: store.AppState['plans'][number],
  dayNumber: number,
  stopId: string,
): HTMLElement {
  const { place } = option;
  const li = el('li', 'replace-option');

  const info = el('div', 'replace-info');
  const titleRow = el('div', 'replace-title-row');
  titleRow.append(el('strong', '', place.name), el('span', 'cost-pill', `예상 ${place.costPerPerson === 0 ? '무료' : formatWon(place.costPerPerson)}`));
  info.append(titleRow);
  info.append(
    el(
      'p',
      'replace-meta',
      `${place.primaryCategory} · ${place.indoor ? '실내' : '실외'} · ${place.durationMin}분 · ${place.region} ${place.city}`,
    ),
  );
  info.append(el('p', 'replace-desc', place.description));
  if (place.note) info.append(el('p', 'replace-note', place.note));
  const hours = hoursNode(place);
  if (hours) info.append(hours);

  const variant = plan.selected?.variant ?? 'core';
  const autoCorrected =
    effectiveTransferMode(plan.input, variant) === 'walk' && option.transferModeUsed === 'transit' && option.transferMin > 0;
  const transfer = el(
    'p',
    'replace-transfer',
    option.anchorRelation === 'none'
      ? '이 자리는 첫 장소라 바로 시작해요.'
      : `${anchorText(option)} 약 ${option.transferMin}분 · ${option.transferKm.toFixed(1)}km 어림${autoCorrected ? ' · 거리가 멀어 대중교통으로 계산했어요' : ''}`,
  );
  info.append(transfer);

  // 바꾸기 전에 1인 비용·경고가 어떻게 달라지는지 미리 보여 준다.
  const preview = previewReplaceStop(plan, dayNumber, stopId, place.id);
  if (preview) {
    const delta = el('p', 'replace-delta');
    delta.append(
      el(
        'span',
        preview.costDelta > 0 ? 'delta-bad' : preview.costDelta < 0 ? 'delta-good' : 'delta-same',
        preview.costDelta === 0
          ? '1인 비용 변화 없음'
          : `1인 비용 ${preview.costDelta > 0 ? '+' : '−'}${formatWon(Math.abs(preview.costDelta))}`,
      ),
    );
    delta.append(
      el(
        'span',
        preview.warningDelta > 0 ? 'delta-bad' : preview.warningDelta < 0 ? 'delta-good' : 'delta-same',
        preview.warningDelta === 0
          ? '경고 변화 없음'
          : `경고 ${Math.abs(preview.warningDelta)}개 ${preview.warningDelta > 0 ? '증가' : '감소'}`,
      ),
    );
    info.append(delta);
  }

  const btn = el('button', 'btn btn-secondary btn-sm', '이 장소로 바꾸기');
  btn.type = 'button';
  btn.dataset.pickPlace = place.id;
  li.append(info, btn);
  return li;
}

/**
 * 장소 바꾸기 모달: 같은 날·같은 권역의 다른 장소 최대 5곳을 예상 요금·이동 시간과 함께 보여 준다.
 * 선택하면 즉시 교체하고 비용·이동·경고를 다시 계산한다.
 */
export function openReplaceDialog(dayNumber: number, stopId: string): void {
  const plan = store.getCurrentPlan();
  const selected = plan?.selected;
  if (!plan || !selected) return;
  const day = selected.days.find((d) => d.day === dayNumber);
  if (!day) return;
  const reals = realStops(day);
  const index = reals.findIndex((s) => s.id === stopId);
  if (index < 0) return;
  const currentPlace = placePack.places.find((p) => p.id === reals[index].placeId);
  const options = getReplacementOptions(placePack, plan, dayNumber, stopId, 5);

  document.querySelectorAll<HTMLDialogElement>('dialog[data-dialog="replace-stop"]').forEach(closeAndRemove);

  const title = `장소 바꾸기 · Day ${dayNumber} ${POSITION_LABELS[index] ?? `${index + 1}번째`} 자리`;
  const dialog = document.createElement('dialog');
  dialog.className = 'modal stop-editor-dialog';
  dialog.dataset.dialog = 'replace-stop';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'replace-stop-title');

  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">장소 바꾸기</p>
          <h2 id="replace-stop-title"></h2>
          <p class="modal-sub">현재: <strong data-current-name></strong></p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="장소 바꾸기 닫기">${icon('x')}</button>
      </header>
      <div class="modal-scroll">
        <p class="field-help">같은 날 같은 권역(<strong>${escapeHtml(day.region)}</strong>)의 다른 장소만 바꿔 넣을 수 있어요. 예상 요금과 이동 시간은 어림치예요.</p>
        <div class="inline-error" data-inline-error role="alert" hidden></div>
        <ul class="replace-list" data-replace-list></ul>
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn btn-ghost" data-more>${icon('search')}장소 추가에서 더 찾기</button>
        <button type="button" class="btn btn-ghost" data-close>닫기</button>
      </footer>
    </div>
  `;

  qs<HTMLElement>(dialog, '#replace-stop-title')!.textContent = title;
  qs<HTMLElement>(dialog, '[data-current-name]')!.textContent = currentPlace?.name ?? '알 수 없는 장소';
  const list = qs<HTMLUListElement>(dialog, '[data-replace-list]')!;
  const errorEl = qs<HTMLElement>(dialog, '[data-inline-error]')!;

  if (options.length === 0) {
    const empty = el('li', 'empty-inline');
    empty.append(iconEl('info'), el('span', '', '이 권역에 바꿔 넣을 수 있는 다른 장소가 없어요. "장소 추가"에서 더 찾아보거나 같은 날 장소를 먼저 빼 보세요.'));
    list.append(empty);
  } else {
    options.forEach((option) => list.append(optionCard(option, plan, dayNumber, stopId)));
  }

  list.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-pick-place]');
    if (!target) return;
    const placeId = target.dataset.pickPlace ?? '';
    const changed = store.replaceStop(dayNumber as TripDays, stopId, placeId);
    if (!changed) {
      errorEl.textContent = '이 장소로는 바꿀 수 없어요. 같은 날 중복이거나 권역이 다른 장소인지 확인해 주세요.';
      errorEl.hidden = false;
      return;
    }
    closeAndRemove(dialog);
    announce(planUpdateMessage('장소를 바꿨어요.'));
    const newStopId = `d${dayNumber}-${placeId}`;
    if (!focusSelector(`[data-action="open-replace-stop"][data-stop-id="${CSS.escape(newStopId)}"]`)) {
      focusSelector(`#day-${dayNumber}-title`);
    }
  });

  qs<HTMLButtonElement>(dialog, '[data-more]')?.addEventListener('click', () => {
    closeAndRemove(dialog);
    openAddStopDialog(dayNumber);
  });

  attachDialogDismiss(dialog);
  overlayRoot().appendChild(dialog);
  dialog.showModal();
  dialog.querySelector<HTMLButtonElement>('[data-close]')?.focus();
}

/**
 * 장소 추가 모달: 권역·태그·실내/실외·무료 필터와 검색으로 장소를 찾아 하루에 추가한다.
 * - 하루 최대 4곳
 * - 이미 장소가 있는 날은 같은 권역 장소만 추가 가능(다른 권역은 기존 장소를 먼저 빼야 함)
 * - 빈 날이면 고른 권역의 장소를 넣는 순간 그날 권역이 정해진다.
 */
export function openAddStopDialog(dayNumber: number): void {
  const plan = store.getCurrentPlan();
  const selected = plan?.selected;
  if (!plan || !selected) return;
  const day = selected.days.find((d) => d.day === dayNumber);
  if (!day) return;

  const reals = realStops(day);
  const dayEmpty = reals.length === 0;
  const alreadyIds = new Set(reals.map((s) => s.placeId));

  document.querySelectorAll<HTMLDialogElement>('dialog[data-dialog="add-stop"]').forEach(closeAndRemove);

  const dialog = document.createElement('dialog');
  dialog.className = 'modal stop-editor-dialog add-stop-dialog';
  dialog.dataset.dialog = 'add-stop';
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-labelledby', 'add-stop-title');

  const regionOptions = (dayEmpty ? REGIONS : [day.region])
    .map((r) => `<option value="${escapeHtml(r)}" ${r === day.region ? 'selected' : ''}>${escapeHtml(r)}</option>`)
    .join('');
  const tagOptions = ['<option value="all">전체 태그</option>']
    .concat(PLACE_TAGS.map((tag) => `<option value="${escapeHtml(tag)}">${escapeHtml(tag)}</option>`))
    .join('');

  dialog.innerHTML = `
    <div class="modal-card modal-card--wide">
      <header class="modal-head">
        <div>
          <p class="eyebrow">장소 추가</p>
          <h2 id="add-stop-title">장소 추가 · Day ${dayNumber}</h2>
          <p class="modal-sub"><span data-day-region>${escapeHtml(day.region)}</span> · 현재 <strong data-real-count>${reals.length}/4곳</strong></p>
        </div>
        <button type="button" class="icon-btn" data-close aria-label="장소 추가 닫기">${icon('x')}</button>
      </header>
      <div class="add-filters">
        <div class="field">
          <label for="add-region">권역</label>
          <select id="add-region" ${dayEmpty ? '' : 'disabled'} aria-describedby="add-region-note">${regionOptions}</select>
        </div>
        <div class="field">
          <label for="add-tag">태그</label>
          <select id="add-tag">${tagOptions}</select>
        </div>
        <div class="field">
          <label for="add-indoor">실내·실외</label>
          <select id="add-indoor">
            <option value="all">전체</option>
            <option value="indoor">실내</option>
            <option value="outdoor">실외</option>
          </select>
        </div>
        <div class="field field--search">
          <label for="add-query">검색</label>
          <input id="add-query" type="search" placeholder="장소명·도시·설명" autocomplete="off" />
        </div>
        <label class="check-inline">
          <input id="add-free" type="checkbox" />
          <span>무료만 보기</span>
        </label>
      </div>
      <p class="field-help add-region-note" id="add-region-note"></p>
      <div class="inline-error" data-inline-error role="alert" hidden></div>
      <div class="modal-scroll">
        <p class="add-count" id="add-count" role="status" aria-live="polite"></p>
        <ul class="replace-list" data-add-results></ul>
      </div>
      <footer class="modal-foot">
        <button type="button" class="btn btn-ghost" data-close>닫기</button>
      </footer>
    </div>
  `;

  const regionSelect = qs<HTMLSelectElement>(dialog, '#add-region')!;
  const tagSelect = qs<HTMLSelectElement>(dialog, '#add-tag')!;
  const indoorSelect = qs<HTMLSelectElement>(dialog, '#add-indoor')!;
  const queryInput = qs<HTMLInputElement>(dialog, '#add-query')!;
  const freeInput = qs<HTMLInputElement>(dialog, '#add-free')!;
  const noteEl = qs<HTMLElement>(dialog, '#add-region-note')!;
  const countEl = qs<HTMLElement>(dialog, '#add-count')!;
  const resultsEl = qs<HTMLUListElement>(dialog, '[data-add-results]')!;
  const errorEl = qs<HTMLElement>(dialog, '[data-inline-error]')!;

  noteEl.textContent = dayEmpty
    ? '빈 날이에요. 고른 권역의 장소를 넣으면 그 권역으로 일정이 정해져요. 하루 최대 4곳까지 넣을 수 있어요.'
    : `이 날은 ${day.region} 일정이에요. 같은 날에는 같은 권역 장소만 넣을 수 있고, 하루 최대 4곳까지 넣을 수 있어요.`;

  const addOptionCard = (place: Place, full: boolean): HTMLElement => {
    const li = el('li', 'replace-option');
    const info = el('div', 'replace-info');
    const titleRow = el('div', 'replace-title-row');
    titleRow.append(
      el('strong', '', place.name),
      el('span', 'cost-pill', `예상 ${place.costPerPerson === 0 ? '무료' : formatWon(place.costPerPerson)}`),
    );
    info.append(titleRow);
    info.append(
      el(
        'p',
        'replace-meta',
        `${place.primaryCategory} · ${place.indoor ? '실내' : '실외'} · ${place.durationMin}분 · ${place.region} ${place.city}`,
      ),
    );
    info.append(el('p', 'replace-desc', place.description));
    const hours = hoursNode(place);
    if (hours) info.append(hours);
    const tags = el('p', 'replace-tags');
    place.tags.forEach((tag) => tags.append(el('span', 'tag-chip tag-chip--sm', tag)));
    info.append(tags);

    const already = alreadyIds.has(place.id);
    const mismatch = !dayEmpty && place.region !== day.region;
    const btn = el('button', 'btn btn-secondary btn-sm');
    btn.type = 'button';
    btn.dataset.addPlace = place.id;
    if (full) {
      btn.textContent = '4곳 가득 참';
      btn.disabled = true;
    } else if (already) {
      btn.textContent = '이미 이 날에 있어요';
      btn.disabled = true;
    } else if (mismatch) {
      btn.textContent = '다른 권역 장소예요';
      btn.disabled = true;
    } else {
      btn.textContent = '이 날에 추가';
    }
    li.append(info, btn);
    return li;
  };

  const renderResults = () => {
    const full = reals.length >= 4;
    const region = regionSelect.value as Region | 'all';
    const tag = tagSelect.value as PlaceTag | 'all';
    const indoor = indoorSelect.value as 'all' | 'indoor' | 'outdoor';
    const places = filterPlaces(placePack, {
      region,
      tag,
      indoor,
      freeOnly: freeInput.checked,
      query: queryInput.value,
    });
    resultsEl.replaceChildren();
    errorEl.hidden = true;

    if (full) {
      countEl.textContent = '하루 4곳이 가득 차서 더 넣을 수 없어요. 다른 장소를 넣으려면 먼저 한 곳을 빼 주세요.';
    } else {
      countEl.textContent = `조건에 맞는 장소 ${places.length}곳${dayEmpty ? ` · ${regionSelect.value} 권역` : ''}`;
    }

    if (places.length === 0) {
      const empty = el('li', 'empty-inline');
      empty.append(iconEl('search'), el('span', '', '조건에 맞는 장소가 없어요. 검색어나 필터를 바꿔 보세요.'));
      resultsEl.append(empty);
      return;
    }
    places.forEach((place) => resultsEl.append(addOptionCard(place, full)));
  };

  resultsEl.addEventListener('click', (event) => {
    const target = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-add-place]');
    if (!target) return;
    const placeId = target.dataset.addPlace ?? '';
    const changed = store.addStop(dayNumber as TripDays, placeId);
    if (!changed) {
      errorEl.textContent = '장소를 추가하지 못했어요. 하루 4곳 상한·같은 날 중복·같은 권역 조건을 확인해 주세요.';
      errorEl.hidden = false;
      return;
    }
    closeAndRemove(dialog);
    announce(planUpdateMessage('장소를 추가했어요.'));
    focusSelector(`#day-${dayNumber}-title`);
  });

  [regionSelect, tagSelect, indoorSelect].forEach((select) => select.addEventListener('change', renderResults));
  freeInput.addEventListener('change', renderResults);
  queryInput.addEventListener('input', renderResults);

  attachDialogDismiss(dialog);
  overlayRoot().appendChild(dialog);
  dialog.showModal();
  renderResults();
  queryInput.focus();
}

/** 다른 화면으로 이동할 때 열린 장소 편집 모달을 정리한다(라우터가 호출). */
export function closeStopEditorDialogs(): void {
  document.querySelectorAll<HTMLDialogElement>('dialog[data-dialog="replace-stop"], dialog[data-dialog="add-stop"]').forEach(closeAndRemove);
}
