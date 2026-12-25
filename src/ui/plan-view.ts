import { getApiKey } from '../ai/api-key';
import * as store from '../app/store';
import { navigateTo } from '../app/router';
import { PACK_BADGE_TEXT, placePack } from '../data/place-pack';
import { SAFETY_ITEMS } from '../data/safety';
import {
  ASSUMPTION_LIMITS,
  computeCost,
  costSubtotal,
  countAutoTransitLegs,
  countTotalLegs,
  isBudgetWalkAssumption,
} from '../domain/costs';
import {
  DAYS_SHORT_LABELS,
  formatManWon,
  formatMinutesKorean,
  formatNumber,
  formatWon,
  TRANSPORT_SHORT_LABELS,
} from '../domain/format';
import { getUsedSources } from '../domain/places';
import {
  dayEndMinute,
  effectiveTransferMode,
  formatTime,
  getDayStartMin,
  isWalkAutoCorrected,
  realStops,
} from '../domain/timeline';
import type {
  CostAssumptions,
  CostBreakdown,
  DayPlan,
  Itinerary,
  Stop,
  TripDays,
  TripPlan,
  Warning,
} from '../domain/types';
import { computeWarnings, hasEmptyDay, WARNING_LABELS, WARNING_SEVERITY } from '../domain/warnings';
import { openAiDialog } from './ai-dialog';
import { announce, escapeHtml, focusSelector, prefersReducedMotion, qs, qsa, scrollToElement, showToast } from './dom';
import { icon } from './icons';
import { renderOfflineMapSvg } from '../map/offline-map';
import { buildReadAloudText, planUpdateMessage } from './plan-feedback';
import { openRoleCardsDialog } from './role-cards';
import { openShareCodeDialog } from './share-dialog';
import { renderShell } from './shell';
import { openAddStopDialog, openReplaceDialog } from './stop-editor';

type MapController = import('../map/map-view').MapController;

// 지도는 #app 바깥이 아니라 화면 안에 있으므로, 일정이 다시 그려질 때 Leaflet 캔버스만 떼어 옮겨 쓴다.
let mapController: MapController | null = null;
let mapLoading = false;
let mapToken = 0;
let lastMapSignature = '';
let assumptionAnnounceTimer: number | null = null;
let speakingPlanId: string | null = null;

function speechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

function stopSpeaking(): void {
  speakingPlanId = null;
  if (speechSupported()) window.speechSynthesis.cancel();
}

function destroyMap(): void {
  mapToken += 1;
  mapLoading = false;
  lastMapSignature = '';
  if (mapController) {
    mapController.destroy();
    mapController = null;
  }
}

/** 다른 화면으로 이동할 때 main.ts가 호출한다. 열려 있던 Leaflet 지도와 타이머를 정리한다. */
export function disposePlanView(): void {
  destroyMap();
  stopSpeaking();
  if (assumptionAnnounceTimer !== null) {
    window.clearTimeout(assumptionAnnounceTimer);
    assumptionAnnounceTimer = null;
  }
}

function mapSignature(itinerary: Itinerary): string {
  return `${itinerary.variant}|${itinerary.days
    .map((day) => `${day.day}:${realStops(day).map((s) => s.placeId).join(',')}`)
    .join('|')}`;
}

type AssumptionFieldConfig = {
  key: keyof CostAssumptions;
  label: string;
  unit: '원' | '%';
  step: number;
  hint: string;
};

const ASSUMPTION_FIELDS: AssumptionFieldConfig[] = [
  { key: 'lunch', label: '점심 식비', unit: '원', step: 1000, hint: '하루 1회' },
  { key: 'dinner', label: '저녁 식비', unit: '원', step: 1000, hint: '1박 이상 하루 1회' },
  { key: 'snack', label: '간식비', unit: '원', step: 500, hint: '하루 1회' },
  { key: 'transitPerRide', label: '대중교통 1회', unit: '원', step: 500, hint: '구간 1회' },
  { key: 'busPerDay', label: '버스 1일', unit: '원', step: 1000, hint: '전세버스 가정' },
  { key: 'lodgingPerNight', label: '숙박 1인 1박', unit: '원', step: 5000, hint: '1박마다' },
  { key: 'contingencyPct', label: '예비비', unit: '%', step: 1, hint: '소계의 비율' },
  { key: 'roundTripExtra', label: '왕복 교통비 (선택)', unit: '원', step: 1000, hint: '집↔출발 권역, 별도 입력' },
];

function assumptionsPanelHtml(assumptions: CostAssumptions): string {
  const fields = ASSUMPTION_FIELDS.map((field) => {
    const limit = ASSUMPTION_LIMITS[field.key];
    const id = `assumption-${field.key}`;
    const helpId = `${id}-help`;
    const errorId = `${id}-error`;
    return `
      <div class="assumption-field">
        <label for="${id}">${escapeHtml(field.label)}</label>
        <div class="assumption-input-wrap">
          <input id="${id}" type="text" inputmode="numeric" autocomplete="off" value="${assumptions[field.key]}"
            data-assumption="${field.key}" aria-describedby="${helpId} ${errorId}" />
          <span class="assumption-unit" aria-hidden="true">${field.unit}</span>
        </div>
        <p class="field-help" id="${helpId}">${escapeHtml(field.hint)} · 0~${field.unit === '%' ? limit.max : formatNumber(limit.max)}${field.unit === '%' ? '%' : '원'}</p>
        <p class="field-error" id="${errorId}" data-error-for="${field.key}" role="alert" hidden></p>
      </div>`;
  }).join('');

  return `
    <section class="assumptions-panel" id="assumptions-panel" aria-labelledby="assumptions-title">
      <div class="assumptions-head">
        <div>
          <p class="eyebrow">가정값 조정</p>
          <h2 id="assumptions-title" tabindex="-1">예상 경비의 기준값을 바꿔요</h2>
          <p>숫자를 바꾸면 예상 경비와 경고가 바로 다시 계산되고 계획에 저장돼요. 모든 값은 0 이상의 정수예요.</p>
        </div>
        <div class="assumptions-actions">
          <button type="button" class="btn btn-ghost btn-sm" data-action="reset-assumptions">${icon('refresh')}초기값으로 되돌리기</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-assumptions">${icon('x')}닫기</button>
        </div>
      </div>
      <div class="assumption-grid">${fields}</div>
      <p class="fine">${icon('info')} 상한: 식비 5만 원 · 교통 10만 원 · 숙박 30만 원 · 예비비 30%. 왕복 교통비는 선택 입력이며 기본 0원이에요.</p>
    </section>`;
}

function fallbackHtml(label: string, message: string, retry: boolean, detail?: string): string {
  return `
    <div class="map-fallback" role="status">
      <span class="map-fallback-icon" aria-hidden="true">${icon('map')}</span>
      <div>
        <strong>${escapeHtml(label)}</strong>
        <p>${escapeHtml(message)}</p>
        ${detail ? `<p class="map-fallback-detail">${escapeHtml(detail)}</p>` : ''}
        ${retry ? `<button type="button" class="btn btn-secondary btn-sm" data-action="retry-map">${icon('refresh')}지도 다시 불러오기</button>` : ''}
      </div>
    </div>`;
}

function offlineMapHtml(selected: Itinerary): string {
  const svg = renderOfflineMapSvg(selected, placePack);
  if (!svg) return '';
  return `
    <div class="offline-map-wrap">${svg}</div>
    <p class="fine offline-map-caption">${icon('info')} 오프라인 약도예요. 실제 지도·도로와 다르며, 장소 사이 위치 관계를 이해하기 위한 간단한 그림이에요. 정확한 길은 아래 일정 목록과 공식 지도를 확인하세요.</p>`;
}

function mapPanelHtml(selected: Itinerary, ui: Readonly<store.UiState>, online: boolean): string {
  if (!ui.mapOpen) return '';
  const hasStops = selected.placeCount > 0;
  let inner = '';
  let eyebrow = '온라인 지도';
  if (!hasStops) {
    inner = fallbackHtml('표시할 장소가 없어요', '장소를 추가하면 지도에 번호 핀으로 표시돼요. 아래 일정 목록을 확인하세요.', false);
  } else if (!online) {
    eyebrow = '오프라인 약도';
    inner = `<div class="map-fallback-stack">${fallbackHtml(
      '오프라인 상태예요',
      '지도를 불러올 수 없어요. 아래 일정 목록을 확인하세요.',
      false,
      '인터넷에 연결되면 실제 지도가 자동으로 나타나요. 지금은 오프라인 약도로 위치 관계를 보여 줘요.',
    )}${offlineMapHtml(selected)}</div>`;
  } else if (ui.mapFailed) {
    eyebrow = '오프라인 약도';
    inner = `<div class="map-fallback-stack">${fallbackHtml(
      '지도를 불러올 수 없어요',
      '지도를 불러올 수 없어요. 아래 일정 목록을 확인하세요.',
      true,
      ui.mapFailureReason === 'tile'
        ? '지도 타일을 불러오지 못했어요. 네트워크를 확인한 뒤 다시 시도해 주세요.'
        : '지도 기능을 불러오지 못했어요. 네트워크를 확인한 뒤 다시 시도해 주세요.',
    )}${offlineMapHtml(selected)}</div>`;
  } else {
    inner = `<p class="map-loading">${icon('map')}지도를 불러오는 중이에요…</p>`;
  }

  const legendDays = selected.days.filter((d) => realStops(d).length > 0);
  const legend = legendDays
    .map((day) => `<li><span class="day-dot day-${day.day}" aria-hidden="true"></span>${day.day}일차 · ${escapeHtml(day.region)}</li>`)
    .join('');

  return `
    <section class="map-panel" id="map-panel" aria-labelledby="map-panel-title">
      <div class="map-panel-head">
        <div>
          <p class="eyebrow">${eyebrow}</p>
          <h2 id="map-panel-title" tabindex="-1">일정 장소 지도</h2>
        </div>
        <button type="button" class="btn btn-ghost btn-sm" data-action="toggle-map">${icon('x')}지도 닫기</button>
      </div>
      <div class="map-host" data-map-slot role="region" aria-label="일정 장소 지도(시각 정보, 아래 목록과 동일)">${inner}</div>
      <div class="map-legend">
        ${legend ? `<ul class="map-legend-days">${legend}</ul>` : ''}
        <p class="map-legend-line">${icon('route')}<span>점선은 장소를 이동 순서대로 잇는 직선이에요. 실제 도로나 길찾기 경로가 아니에요.</span></p>
        <p class="map-legend-attr">지도 타일 © OpenStreetMap contributors · 온라인일 때만 불러오며, 위치 권한은 요청하지 않아요.</p>
      </div>
    </section>`;
}

function transferRowHtml(plan: TripPlan, selected: Itinerary, stop: Stop): string {
  const auto = isWalkAutoCorrected(stop, plan.input, selected.variant);
  const baseMode = effectiveTransferMode(plan.input, selected.variant);
  const modeLabel =
    baseMode === 'walk'
      ? auto
        ? '대중교통 보정'
        : '도보 가정'
      : baseMode === 'bus'
        ? '버스'
        : '대중교통';
  const modeIcon = baseMode === 'walk' ? (auto ? 'train' : 'walk') : baseMode === 'bus' ? 'bus' : 'train';
  return `
    <li class="transfer-row">
      <span class="transfer-rail" aria-hidden="true"></span>
      <div class="transfer-body">
        <span class="transfer-pill">${icon(modeIcon)}<span>이동 ${stop.transferMinFromPrev}분 · ${stop.transferKmFromPrev.toFixed(1)}km 어림 · ${modeLabel}</span></span>
        ${auto ? '<span class="transfer-auto">거리가 멀어 대중교통으로 계산했어요.</span>' : ''}
      </div>
    </li>`;
}

function timelineHtml(plan: TripPlan, selected: Itinerary, day: DayPlan, assumptions: CostAssumptions): string {
  const placeMap = new Map(placePack.places.map((p) => [p.id, p]));
  const reals = realStops(day);
  if (reals.length === 0) {
    return `
      <div class="empty-day">
        ${icon('alert-circle')}
        <div><strong>이 날 일정이 비어 있어요.</strong><p>아래 "장소 추가"로 장소를 넣어 주세요.</p></div>
      </div>`;
  }

  let realIndex = 0;
  const items: string[] = [];
  for (const stop of day.stops) {
    if (stop.isMealBreak) {
      items.push(`
        <li class="stop-row meal-row">
          <div class="stop-rail">
            <span class="meal-badge" aria-hidden="true">${icon('utensils')}</span>
            <time class="stop-time">${escapeHtml(stop.arriveAt)}</time>
          </div>
          <div class="stop-content">
            <div class="stop-title-row">
              <h3>점심 시간</h3>
              <span class="cost-pill cost-pill--muted">식비 포함</span>
            </div>
            <p class="stop-meta">자유 점심 60분 · 예상 식비 <span data-meal-cost>${escapeHtml(formatWon(assumptions.lunch))}</span></p>
          </div>
        </li>`);
      continue;
    }

    realIndex += 1;
    const place = placeMap.get(stop.placeId);
    if (realIndex > 1 && (stop.transferMinFromPrev > 0 || stop.transferKmFromPrev > 0)) {
      items.push(transferRowHtml(plan, selected, stop));
    }
    if (!place) {
      items.push(`<li class="stop-row"><div class="stop-content"><h3>알 수 없는 장소</h3><p class="stop-meta">장소 ID: ${escapeHtml(stop.placeId)}</p></div></li>`);
      continue;
    }

    const isFirst = realIndex === 1;
    const isLast = realIndex === reals.length;
    const nameEsc = escapeHtml(place.name);
    const hoursBits: string[] = [];
    if (place.openingHours) hoursBits.push(`<span>${icon('clock')}운영 ${escapeHtml(place.openingHours)}</span>`);
    if (place.closedDays) hoursBits.push(`<span>휴관 ${escapeHtml(place.closedDays)}</span>`);
    if (place.reservationRequired) hoursBits.push('<span class="reserve-tag">예약 필요</span>');
    const hoursHtml = hoursBits.length > 0 ? `<p class="stop-hours">${hoursBits.join('')}</p>` : '';
    items.push(`
      <li class="stop-row" data-stop-id="${escapeHtml(stop.id)}" data-place-id="${escapeHtml(place.id)}">
        <div class="stop-rail">
          <span class="stop-num day-${day.day}" aria-hidden="true">${realIndex}</span>
          <time class="stop-time" datetime="${escapeHtml(stop.arriveAt)}">${escapeHtml(stop.arriveAt)}</time>
        </div>
        <div class="stop-content">
          <div class="stop-title-row">
            <h3>${nameEsc}</h3>
            <span class="cost-pill">${stop.costPerPerson === 0 ? '무료' : escapeHtml(formatWon(stop.costPerPerson))}</span>
          </div>
          <p class="stop-meta">${escapeHtml(place.primaryCategory)} · ${place.indoor ? '실내' : '실외'} · 체류 ${stop.stayMin}분 · ${escapeHtml(place.region)} ${escapeHtml(place.city)}</p>
          ${hoursHtml}
          <p class="stop-desc">${escapeHtml(place.description)}</p>
          ${place.note ? `<p class="stop-note">${icon('info')}<span>${escapeHtml(place.note)}</span></p>` : ''}
          <div class="stop-controls no-print" role="group" aria-label="${nameEsc} 편집">
            <button type="button" class="stop-btn" data-action="move-stop-up" data-day="${day.day}" data-stop-id="${escapeHtml(stop.id)}" aria-label="${nameEsc} 위로 이동" ${isFirst ? 'disabled' : ''}>${icon('arrow-up')}<span>위로</span></button>
            <button type="button" class="stop-btn" data-action="move-stop-down" data-day="${day.day}" data-stop-id="${escapeHtml(stop.id)}" aria-label="${nameEsc} 아래로 이동" ${isLast ? 'disabled' : ''}>${icon('arrow-down')}<span>아래로</span></button>
            <button type="button" class="stop-btn" data-action="open-replace-stop" data-day="${day.day}" data-stop-id="${escapeHtml(stop.id)}" aria-label="${nameEsc} 바꾸기">${icon('swap')}<span>바꾸기</span></button>
            <button type="button" class="stop-btn stop-btn--danger" data-action="remove-stop" data-day="${day.day}" data-stop-id="${escapeHtml(stop.id)}" aria-label="${nameEsc} 빼기">${icon('trash')}<span>빼기</span></button>
          </div>
        </div>
      </li>`);
  }

  return `<ol class="timeline" aria-label="Day ${day.day} 일정 타임라인">${items.join('')}</ol>`;
}

function dayCardHtml(plan: TripPlan, selected: Itinerary, day: DayPlan): string {
  const reals = realStops(day);
  const full = reals.length >= 4;
  const start = formatTime(getDayStartMin(day));
  const end = reals.length > 0 ? formatTime(dayEndMinute(day)) : '-';
  const addButton = full
    ? `<button type="button" class="btn btn-ghost btn-sm" disabled aria-describedby="day-${day.day}-full">${icon('plus')}장소 추가</button><span class="small-note" id="day-${day.day}-full">하루 최대 4곳까지 넣을 수 있어요.</span>`
    : `<button type="button" class="btn btn-ghost btn-sm" data-action="open-add-stop" data-day="${day.day}">${icon('plus')}장소 추가</button><span class="small-note">같은 날 같은 권역 장소만 넣을 수 있어요.</span>`;

  return `
    <section class="day-card day-card--${day.day}" aria-labelledby="day-${day.day}-title">
      <header class="day-head">
        <div class="day-heading">
          <span class="day-tab day-${day.day}">Day ${day.day}</span>
          <h2 id="day-${day.day}-title" tabindex="-1">${day.day}일차 · ${escapeHtml(day.region)}</h2>
        </div>
        <div class="day-meta">
          <span>${reals.length}곳</span>
          <label class="day-start-label" for="day-${day.day}-start">시작</label>
          <input type="time" id="day-${day.day}-start" class="day-start-input" data-day-start="${day.day}" value="${escapeHtml(start)}" min="06:00" max="12:00" step="300" aria-label="Day ${day.day} 시작 시각" />
          <span>~ ${escapeHtml(end)} · 활동 ${escapeHtml(formatMinutesKorean(day.activeMin))}</span>
        </div>
      </header>
      ${timelineHtml(plan, selected, day, plan.assumptions)}
      <div class="day-foot no-print">${addButton}</div>
    </section>`;
}

function warningsCardHtml(warnings: Warning[]): string {
  const items = warnings
    .map((w) => {
      const severity = WARNING_SEVERITY[w.id];
      return `
        <li class="warning-item warning-item--${severity}">
          ${icon(severity === 'danger' ? 'alert-circle' : 'alert-triangle')}
          <div>
            <strong>${escapeHtml(WARNING_LABELS[w.id])}${w.day ? ` · Day ${w.day}` : ''}</strong>
            <p>${escapeHtml(w.message)}</p>
          </div>
        </li>`;
    })
    .join('');
  return `
    <section class="side-card warnings-card" aria-labelledby="warnings-title">
      <div class="side-card-head">
        <h2 id="warnings-title">확인할 점</h2>
        <span class="count-badge${warnings.length > 0 ? ' count-badge--warn' : ''}">${warnings.length}</span>
      </div>
      ${
        warnings.length === 0
          ? `<p class="side-empty">${icon('check-circle')}걸리는 경고가 없어요.</p>`
          : `<ul class="warning-list">${items}</ul>`
      }
      <p class="fine">경고는 실제 값이 조건을 만족하면 자동으로 사라져요.</p>
    </section>`;
}

function costCardHtml(plan: TripPlan, selected: Itinerary, cost: CostBreakdown): string {
  const input = plan.input;
  const a = plan.assumptions;
  const subtotal = costSubtotal(cost);
  const budgetWalk = isBudgetWalkAssumption(selected, input);
  const totalLegs = countTotalLegs(selected);
  const autoLegs = countAutoTransitLegs(selected);
  const nights = Math.max(0, input.days - 1);

  let transitHint = '';
  if (input.transport === 'bus') transitHint = `버스 1일 ${formatWon(a.busPerDay)} × ${input.days}일`;
  else if (input.transport === 'walk') transitHint = '도보 중심 0원';
  else if (budgetWalk) transitHint = `도보 가정 · 4km 초과 ${autoLegs}구간`;
  else transitHint = `구간 ${totalLegs}회 × ${formatWon(a.transitPerRide)}`;

  const mealHint = `점심 ${formatWon(a.lunch)} + 간식 ${formatWon(a.snack)}×${input.days}${input.days > 1 ? ` + 저녁 ${formatWon(a.dinner)}×${input.days - 1}` : ''}`;

  return `
    <section class="side-card cost-card" aria-labelledby="cost-title">
      <div class="side-card-head">
        <h2 id="cost-title">예상 경비</h2>
        <span class="badge badge--estimate">예상 · 1인</span>
      </div>
      <table class="cost-table">
        <caption class="sr-only">1인 기준 예상 경비</caption>
        <thead><tr><th scope="col">항목</th><th scope="col">금액</th></tr></thead>
        <tbody>
          <tr>
            <th scope="row"><span class="cost-label">입장·체험비</span><span class="cost-hint">장소 ${selected.placeCount}곳 합</span></th>
            <td>${escapeHtml(formatWon(cost.admission))}</td>
          </tr>
          <tr>
            <th scope="row"><span class="cost-label">식비</span><span class="cost-hint">${escapeHtml(mealHint)}</span></th>
            <td>${escapeHtml(formatWon(cost.meals))}</td>
          </tr>
          <tr>
            <th scope="row"><span class="cost-label">지역 내 교통비</span><span class="cost-hint">${escapeHtml(transitHint)}</span></th>
            <td>${escapeHtml(formatWon(cost.localTransit))}</td>
          </tr>
          <tr>
            <th scope="row"><span class="cost-label">숙박비</span><span class="cost-hint">${nights}박 × ${escapeHtml(formatWon(a.lodgingPerNight))}</span></th>
            <td>${escapeHtml(formatWon(cost.lodging))}</td>
          </tr>
          <tr class="cost-subtotal-row">
            <th scope="row"><span class="cost-label">소계</span></th>
            <td>${escapeHtml(formatWon(subtotal))}</td>
          </tr>
          <tr>
            <th scope="row"><span class="cost-label">예비비</span><span class="cost-hint">소계 × ${a.contingencyPct}%</span></th>
            <td>${escapeHtml(formatWon(cost.contingency))}</td>
          </tr>
          ${
            cost.roundTripExtra > 0
              ? `<tr><th scope="row"><span class="cost-label">왕복 교통비</span><span class="cost-hint">별도 입력</span></th><td>${escapeHtml(formatWon(cost.roundTripExtra))}</td></tr>`
              : ''
          }
          <tr class="cost-total-row">
            <th scope="row"><span class="cost-label">1인 합계</span><span class="cost-hint">예상</span></th>
            <td>${escapeHtml(formatWon(cost.totalPerPerson))}</td>
          </tr>
        </tbody>
      </table>
      <p class="cost-group">
        <span>모둠 합계</span>
        <strong>${escapeHtml(formatWon(cost.totalGroup))}</strong>
        <span class="cost-group-calc">${escapeHtml(formatWon(cost.totalPerPerson))} × ${input.people}명</span>
      </p>
      <p class="cost-budget${cost.remainingPerPerson < 0 ? ' is-over' : ''}">
        ${icon(cost.remainingPerPerson < 0 ? 'alert-circle' : 'check-circle')}
        <span>${
          cost.remainingPerPerson < 0
            ? `1인 예산 ${escapeHtml(formatWon(input.budgetPerPerson))}보다 ${escapeHtml(formatWon(-cost.remainingPerPerson))} 초과했어요.`
            : `1인 예산 ${escapeHtml(formatWon(input.budgetPerPerson))} 중 ${escapeHtml(formatWon(cost.remainingPerPerson))} 남았어요.`
        }</span>
      </p>
      <p class="fine">왕복 교통비(집↔출발 권역)는 기본적으로 포함하지 않았어요.${
        cost.roundTripExtra > 0
          ? ` 입력한 왕복 교통비 ${escapeHtml(formatWon(cost.roundTripExtra))}는 합계에 더했어요.`
          : ' 가정값 조정에서 별도로 넣을 수 있어요.'
      }</p>
      ${budgetWalk ? `<p class="fine">알뜰 도보 코스는 도보를 가정하고, 4km를 넘는 ${autoLegs}개 구간만 대중교통 요금을 넣었어요.</p>` : ''}
      <p class="fine">모든 금액은 예상치이며 실제 요금과 다를 수 있어요.</p>
    </section>`;
}

function safetyCardHtml(plan: TripPlan): string {
  const checked = new Set(plan.safetyChecks);
  const count = checked.size;
  return `
    <section class="side-card safety-card" aria-labelledby="safety-title">
      <div class="side-card-head">
        <h2 id="safety-title">안전 체크리스트</h2>
        <span class="count-badge" id="safety-count">${count}/10</span>
      </div>
      <p class="fine safety-intro">${icon('shield')}<span>안전을 보장하는 목록이 아니며 학교·교사의 지도를 대체하지 않아요. 방문 전 공식 안내도 꼭 확인하세요.</span></p>
      <progress class="safety-progress" max="10" value="${count}" aria-label="안전 체크리스트 ${count}/10 확인">${count}/10</progress>
      <ul class="safety-list">
        ${SAFETY_ITEMS.map((item) => {
          const isChecked = checked.has(item.id);
          return `
            <li>
              <label class="safety-item">
                <input type="checkbox" class="safety-checkbox" data-safety-id="${item.id}" ${isChecked ? 'checked' : ''} />
                <span class="safety-box" aria-hidden="true">${icon('check')}</span>
                <span class="safety-text">${escapeHtml(item.text)}</span>
              </label>
            </li>`;
        }).join('')}
      </ul>
    </section>`;
}

function sourcesCardHtml(selected: Itinerary): string {
  const used = getUsedSources(selected, placePack);
  const sources = used.length > 0 ? used : placePack.sources;
  return `
    <section class="side-card sources-card" aria-labelledby="sources-title">
      <h2 id="sources-title">출처와 안내</h2>
      <p class="source-badge-line">
        <span class="pack-badge${placePack.isSample ? ' pack-badge--sample' : ''}">${icon(placePack.isSample ? 'alert-triangle' : 'shield')} ${escapeHtml(PACK_BADGE_TEXT)}</span>
      </p>
      <ul class="source-list">
        ${sources
          .map(
            (s) => `
              <li class="source-item">
                <strong>${escapeHtml(s.title)}</strong>
                <span>${escapeHtml(s.publisher)} · 조회일 ${escapeHtml(s.retrievedAt)}</span>
                ${s.url.startsWith('https://') ? `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener noreferrer">원문 보기</a>` : '<span class="fine">예시 데이터라 원문 링크가 없어요.</span>'}
              </li>`,
          )
          .join('')}
      </ul>
      <p class="fine">장소 데이터 기준일 ${escapeHtml(placePack.publishedAt)} · ${escapeHtml(placePack.title)}</p>
      <p class="fine">이동 시간은 직선거리 기준 예상치이며 실제 도로·환승·배차와 달라요. 요금·운영 정보는 방문 전 공식 안내를 확인하세요.</p>
      <p class="fine">이 앱은 공식 현장체험학습 기안서가 아니며 학교 규정과 교사 승인이 필요해요.</p>
    </section>`;
}

function aiToolbarState(online: boolean, hasKey: boolean): { disabled: boolean; reasonHtml: string } {
  if (online && hasKey) return { disabled: false, reasonHtml: '' };
  if (!online && !hasKey) {
    return {
      disabled: true,
      reasonHtml: 'AI 조정은 온라인 연결과 Gemini API 키가 있어야 쓸 수 있어요. <a href="#/settings">설정에서 키 입력</a>',
    };
  }
  if (!online) {
    return {
      disabled: true,
      reasonHtml: '오프라인에서는 AI 조정을 쓸 수 없어요. 인터넷에 연결되면 다시 시도해 주세요.',
    };
  }
  return {
    disabled: true,
    reasonHtml: 'AI 조정을 쓰려면 <a href="#/settings">설정에서 Gemini API 키</a>를 넣어 주세요. 키가 없어도 다른 기능은 모두 동작해요.',
  };
}

function heroCostHtml(plan: TripPlan, cost: CostBreakdown, warnings: Warning[]): string {
  const remaining = cost.remainingPerPerson;
  return `
    <div class="plan-hero-cost" data-hero-cost>
      <span class="cost-eyebrow">1인 예상 비용 <span class="badge badge--light">예상</span></span>
      <strong class="plan-hero-amount">${escapeHtml(formatManWon(cost.totalPerPerson))}</strong>
      <p class="plan-hero-budget${remaining < 0 ? ' is-over' : ''}">
        ${icon(remaining < 0 ? 'alert-circle' : 'wallet')}
        <span>${remaining < 0 ? `1인 예산 ${escapeHtml(formatManWon(plan.input.budgetPerPerson))}보다 ${escapeHtml(formatWon(-remaining))} 초과` : `1인 예산 ${escapeHtml(formatManWon(plan.input.budgetPerPerson))} 중 ${escapeHtml(formatWon(remaining))} 남음`}</span>
      </p>
      <p class="plan-hero-meta">총 이동 ${plan.selected?.totalTransferMin ?? 0}분(직선 어림) · 장소 ${plan.selected?.placeCount ?? 0}곳 · 경고 ${warnings.length}개</p>
    </div>`;
}

/**
 * 가정값 입력 중에는 전체 화면을 다시 그리지 않고(silent 저장) 비용·경고 관련 부분만 갈아 끼운다.
 * 입력 중인 <input>이 DOM에서 떨어지지 않아 커서·포커스·IME 입력이 안정적이다.
 */
function refreshAssumptionDerivedDom(root: HTMLElement): void {
  const plan = store.getCurrentPlan();
  const selected = plan?.selected;
  if (!plan || !selected) return;
  const cost = computeCost(selected, plan.input, plan.assumptions);
  const warnings = computeWarnings(selected, plan.input, cost, plan.assumptions, placePack);

  const hero = root.querySelector<HTMLElement>('[data-hero-cost]');
  if (hero) hero.outerHTML = heroCostHtml(plan, cost, warnings);
  const warningsCard = root.querySelector<HTMLElement>('.warnings-card');
  if (warningsCard) warningsCard.outerHTML = warningsCardHtml(warnings);
  const costCard = root.querySelector<HTMLElement>('.cost-card');
  if (costCard) costCard.outerHTML = costCardHtml(plan, selected, cost);
  qsa<HTMLElement>(root, '[data-meal-cost]').forEach((el) => {
    el.textContent = formatWon(plan.assumptions.lunch);
  });
}

function conditionItems(plan: TripPlan): string {
  const input = plan.input;
  const items = [
    `${icon('map-pin')}${escapeHtml(input.departureRegion)} 출발`,
    `${icon('calendar')}${escapeHtml(DAYS_SHORT_LABELS[input.days])}`,
    `${icon('users')}${input.people}명`,
    `${icon('wallet')}1인 예산 ${escapeHtml(formatManWon(input.budgetPerPerson))}`,
    `${icon(input.transport === 'bus' ? 'bus' : input.transport === 'walk' ? 'walk' : 'train')}${escapeHtml(TRANSPORT_SHORT_LABELS[input.transport])}`,
    `${icon('leaf')}${input.styles.length > 0 ? input.styles.map(escapeHtml).join(' + ') : '스타일 자유'}`,
  ];
  if (input.rainIndoor) items.push(`${icon('cloud-rain')}우천 시 실내 우선`);
  return items.map((item) => `<li>${item}</li>`).join('');
}

export function renderPlan(root: HTMLElement): void {
  const plan = store.getCurrentPlan();
  if (!plan) {
    destroyMap();
    stopSpeaking();
    root.innerHTML = renderShell({
      route: 'plan',
      content: `
        <div class="page">
          <div class="empty-panel">
            <span class="empty-panel-icon">${icon('map')}</span>
            <div><h1>열린 계획이 없어요</h1><p>홈에서 새 여행 계획을 만들거나 저장된 계획을 열어 주세요.</p></div>
            <a class="btn btn-primary" href="#/home">홈으로 가기</a>
          </div>
        </div>`,
    });
    return;
  }

  const selected = plan.selected;
  if (!selected) {
    destroyMap();
    stopSpeaking();
    root.innerHTML = renderShell({
      route: 'plan',
      content: `
        <div class="page">
          <div class="empty-panel">
            <span class="empty-panel-icon">${icon('route')}</span>
            <div>
              <h1>아직 고른 코스가 없어요</h1>
              <p>"${escapeHtml(plan.input.groupAlias || '우리 모둠')}" 계획의 후보 3개를 비교하고 마음에 드는 코스를 골라 주세요.</p>
            </div>
            <a class="btn btn-primary" href="#/candidates">후보 3개 보기${icon('arrow-right')}</a>
          </div>
        </div>`,
    });
    return;
  }

  if (speakingPlanId && speakingPlanId !== plan.id) stopSpeaking();
  const state = store.getState();
  const ui = state.ui;
  const cost = computeCost(selected, plan.input, plan.assumptions);
  const warnings = computeWarnings(selected, plan.input, cost, plan.assumptions, placePack);
  const printBlocked = hasEmptyDay(warnings);
  const online = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  const hasKey = getApiKey().length > 0;
  const aiState = aiToolbarState(online, hasKey);
  const reduced = prefersReducedMotion(state.settings.reducedMotion);
  const alias = plan.input.groupAlias || selected.label;
  const speechReady = speechSupported();
  const isSpeaking = speechReady && speakingPlanId === plan.id;
  const undoAvailable = store.canUndo();
  const redoAvailable = store.canRedo();

  const content = `
    <div class="page plan-page">
      <div class="page-top plan-topbar no-print">
        <a class="back-link" href="#/candidates">${icon('arrow-left')}<span>후보 비교</span></a>
        <div class="plan-top-actions">
          <button type="button" class="icon-btn icon-btn--sm" data-action="undo-plan" aria-label="실행 취소" title="실행 취소 (Ctrl+Z)" ${undoAvailable ? '' : 'disabled'}>${icon('undo')}</button>
          <button type="button" class="icon-btn icon-btn--sm" data-action="redo-plan" aria-label="다시 실행" title="다시 실행 (Ctrl+Shift+Z)" ${redoAvailable ? '' : 'disabled'}>${icon('redo')}</button>
          <button type="button" class="btn btn-ghost btn-sm" data-action="share-plan">${icon('share')}공유 코드</button>
          <button type="button" class="btn btn-sm ${plan.saved ? 'btn-ghost' : 'btn-primary btn-pulse'}" data-action="save-plan">
            ${icon(plan.saved ? 'check' : 'save')}${plan.saved ? '저장됨' : '계획 저장'}
          </button>
          <button type="button" class="btn btn-secondary btn-sm" data-action="open-print" ${printBlocked ? 'disabled aria-describedby="print-blocked-help"' : ''}>
            ${icon('printer')}인쇄 · 계획서
          </button>
        </div>
      </div>
      ${printBlocked ? `<p class="toolbar-reason" id="print-blocked-help">${icon('alert-triangle')}<span>빈 일정이 있어 인쇄할 수 없어요. 장소를 추가한 뒤 다시 시도해 주세요.</span></p>` : ''}

      <header class="plan-hero">
        <div class="plan-hero-copy">
          <p class="hero-eyebrow plan-eyebrow"><span class="eyebrow-dot" aria-hidden="true"></span>${escapeHtml(selected.label)} · ${escapeHtml(selected.tagline)}</p>
          <h1 id="plan-title" tabindex="-1">${escapeHtml(alias)}</h1>
          <ul class="plan-cond-list" aria-label="여행 조건">${conditionItems(plan)}</ul>
          ${plan.aiNote ? `<p class="plan-ai-note">${icon('sparkles')}<span>AI 조정 메모: ${escapeHtml(plan.aiNote)}</span></p>` : ''}
        </div>
        ${heroCostHtml(plan, cost, warnings)}
      </header>

      <div class="plan-toolbar no-print" role="toolbar" aria-label="일정 도구">
        <button type="button" class="tool-pill${ui.mapOpen ? ' is-active' : ''}" data-action="toggle-map" aria-expanded="${ui.mapOpen}"${ui.mapOpen ? ' aria-controls="map-panel"' : ''}>
          ${icon('map')}${ui.mapOpen ? '지도 닫기' : '지도 보기'}
        </button>
        <button type="button" class="tool-pill${ui.assumptionsOpen ? ' is-active' : ''}" data-action="toggle-assumptions" aria-expanded="${ui.assumptionsOpen}"${ui.assumptionsOpen ? ' aria-controls="assumptions-panel"' : ''}>
          ${icon('sliders')}${ui.assumptionsOpen ? '가정값 닫기' : '가정값 조정'}
        </button>
        <button type="button" class="tool-pill tool-pill--ai" data-action="open-ai" ${aiState.disabled ? 'disabled aria-describedby="ai-disabled-reason"' : ''}>
          ${icon('sparkles')}AI로 조정하기
        </button>
        ${
          speechReady
            ? `<button type="button" class="tool-pill${isSpeaking ? ' is-active' : ''}" data-action="read-aloud" aria-pressed="${isSpeaking}">
                ${icon('volume')}${isSpeaking ? '읽기 멈추기' : '읽어 주기'}
              </button>`
            : ''
        }
        <button type="button" class="tool-pill" data-action="open-role-cards">
          ${icon('ticket')}역할 카드 인쇄
        </button>
      </div>
      ${aiState.disabled ? `<p class="toolbar-reason" id="ai-disabled-reason">${icon('info')}<span>${aiState.reasonHtml}</span></p>` : ''}

      ${mapPanelHtml(selected, ui, online)}
      ${ui.assumptionsOpen ? assumptionsPanelHtml(plan.assumptions) : ''}

      <div class="plan-grid">
        <div class="plan-main">
          ${selected.days.map((day) => dayCardHtml(plan, selected, day)).join('')}
        </div>
        <aside class="plan-side" aria-label="경비·경고·안전·출처">
          ${warningsCardHtml(warnings)}
          ${costCardHtml(plan, selected, cost)}
          ${safetyCardHtml(plan)}
          ${sourcesCardHtml(selected)}
        </aside>
      </div>
    </div>`;

  root.innerHTML = renderShell({ route: 'plan', content, mainClass: 'app-main--plan' });
  syncMap(root, selected, reduced);
  bindPlan(root, reduced);
}

function syncMap(root: HTMLElement, selected: Itinerary, reduced: boolean): void {
  const ui = store.getUi();
  const slot = qs<HTMLElement>(root, '[data-map-slot]');
  if (!ui.mapOpen || !slot) {
    if (mapController) destroyMap();
    return;
  }
  if (!navigator.onLine || ui.mapFailed || selected.placeCount === 0) {
    if (mapController) destroyMap();
    return;
  }

  const signature = mapSignature(selected);
  if (mapController) {
    mapController.attach(slot, false);
    if (signature !== lastMapSignature) {
      mapController.update(selected, placePack);
      lastMapSignature = signature;
    }
    return;
  }
  if (mapLoading) return;

  mapLoading = true;
  const token = ++mapToken;
  import('../map/map-view')
    .then((mod) => {
      if (token !== mapToken) return;
      const current = store.getCurrentPlan();
      const currentUi = store.getUi();
      if (!current?.selected || !currentUi.mapOpen || currentUi.mapFailed || !navigator.onLine) return;
      const latestSlot = document.querySelector<HTMLElement>('[data-map-slot]');
      if (!latestSlot) return;
      const canvas = document.createElement('div');
      const ctrl = mod.createMapController(canvas, {
        reducedMotion: reduced,
        onTileFailure: () => store.setMapFailed('tile'),
      });
      mapController = ctrl;
      lastMapSignature = '';
      ctrl.attach(latestSlot, true);
      ctrl.update(current.selected, placePack);
      lastMapSignature = mapSignature(current.selected);
    })
    .catch(() => {
      if (token === mapToken) {
        mapLoading = false;
        store.setMapFailed('load');
      }
    })
    .finally(() => {
      if (token === mapToken) mapLoading = false;
    });
}

function bindPlan(root: HTMLElement, reduced: boolean): void {
  // ── 상단·도구 버튼 ──
  qs<HTMLButtonElement>(root, '[data-action="save-plan"]')?.addEventListener('click', () => {
    if (store.saveCurrentPlan()) {
      showToast('계획을 저장했어요. 이 기기에 저장되어 새로고침해도 남아 있어요.', 'success');
      focusSelector('[data-action="save-plan"]');
    }
  });

  const focusAfterHistory = (preferred: 'undo-plan' | 'redo-plan') => {
    const primary = root.querySelector<HTMLButtonElement>(`[data-action="${preferred}"]`);
    if (primary && !primary.disabled) {
      primary.focus();
      return;
    }
    const other = root.querySelector<HTMLButtonElement>(
      `[data-action="${preferred === 'undo-plan' ? 'redo-plan' : 'undo-plan'}"]`,
    );
    if (other && !other.disabled) other.focus();
    else focusSelector('#plan-title');
  };

  qs<HTMLButtonElement>(root, '[data-action="undo-plan"]')?.addEventListener('click', () => {
    if (!store.undo()) return;
    announce(planUpdateMessage('실행 취소했어요.'));
    focusAfterHistory('undo-plan');
  });

  qs<HTMLButtonElement>(root, '[data-action="redo-plan"]')?.addEventListener('click', () => {
    if (!store.redo()) return;
    announce(planUpdateMessage('다시 실행했어요.'));
    focusAfterHistory('redo-plan');
  });

  qs<HTMLButtonElement>(root, '[data-action="share-plan"]')?.addEventListener('click', () => {
    openShareCodeDialog();
  });

  qs<HTMLButtonElement>(root, '[data-action="open-print"]')?.addEventListener('click', (event) => {
    const btn = event.currentTarget as HTMLButtonElement;
    if (btn.disabled) return;
    store.setPrintTemplate('standard');
    navigateTo('print');
  });

  // ── 읽어 주기(브라우저 내장 음성 합성) ──
  qs<HTMLButtonElement>(root, '[data-action="read-aloud"]')?.addEventListener('click', () => {
    if (!speechSupported()) return;
    const synth = window.speechSynthesis;
    const current = store.getCurrentPlan();
    if (!current?.selected) return;

    if (speakingPlanId === current.id) {
      stopSpeaking();
      const button = root.querySelector<HTMLButtonElement>('[data-action="read-aloud"]');
      if (button) {
        button.classList.remove('is-active');
        button.setAttribute('aria-pressed', 'false');
        button.innerHTML = `${icon('volume')}읽어 주기`;
      }
      announce('읽어 주기를 멈췄어요.');
      return;
    }

    synth.cancel();
    const cost = computeCost(current.selected, current.input, current.assumptions);
    const warnings = computeWarnings(current.selected, current.input, cost, current.assumptions, placePack);
    const text = buildReadAloudText(current, current.selected, cost, warnings);
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ko-KR';
    utterance.rate = 1;
    const resetButton = () => {
      if (speakingPlanId !== current.id) return;
      speakingPlanId = null;
      const button = root.querySelector<HTMLButtonElement>('[data-action="read-aloud"]');
      if (button) {
        button.classList.remove('is-active');
        button.setAttribute('aria-pressed', 'false');
        button.innerHTML = `${icon('volume')}읽어 주기`;
      }
    };
    utterance.onend = resetButton;
    utterance.onerror = resetButton;
    speakingPlanId = current.id;
    const button = root.querySelector<HTMLButtonElement>('[data-action="read-aloud"]');
    if (button) {
      button.classList.add('is-active');
      button.setAttribute('aria-pressed', 'true');
      button.innerHTML = `${icon('volume')}읽기 멈추기`;
    }
    synth.speak(utterance);
    announce('일정 요약을 읽어 주기 시작했어요. 멈추려면 읽기 멈추기를 누르세요.');
  });

  qsa<HTMLButtonElement>(root, '[data-action="toggle-map"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const willOpen = !store.getUi().mapOpen;
      if (!willOpen) destroyMap();
      const open = store.toggleMapOpen();
      if (willOpen && open) {
        scrollToElement('#map-panel', reduced, 'start');
        focusSelector('#map-panel-title');
      } else {
        focusSelector('.plan-toolbar [data-action="toggle-map"]');
      }
    });
  });

  qs<HTMLButtonElement>(root, '[data-action="retry-map"]')?.addEventListener('click', () => {
    store.retryMap();
    focusSelector('#map-panel-title');
  });

  qsa<HTMLButtonElement>(root, '[data-action="toggle-assumptions"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (assumptionAnnounceTimer !== null) {
        window.clearTimeout(assumptionAnnounceTimer);
        assumptionAnnounceTimer = null;
      }
      const willOpen = !store.getUi().assumptionsOpen;
      const open = store.toggleAssumptionsOpen();
      if (willOpen && open) {
        scrollToElement('#assumptions-panel', reduced, 'start');
        focusSelector('#assumptions-title');
      } else {
        focusSelector('.plan-toolbar [data-action="toggle-assumptions"]');
      }
    });
  });

  qs<HTMLButtonElement>(root, '[data-action="reset-assumptions"]')?.addEventListener('click', () => {
    if (assumptionAnnounceTimer !== null) {
      window.clearTimeout(assumptionAnnounceTimer);
      assumptionAnnounceTimer = null;
    }
    if (store.resetAssumptions()) {
      announce(planUpdateMessage('가정값을 초기값으로 되돌렸어요.'));
      focusSelector('[data-action="reset-assumptions"]');
    } else {
      showToast('이미 기본 가정값이에요.');
    }
  });

  qs<HTMLButtonElement>(root, '[data-action="open-ai"]')?.addEventListener('click', () => {
    openAiDialog();
  });

  qs<HTMLButtonElement>(root, '[data-action="open-role-cards"]')?.addEventListener('click', () => {
    openRoleCardsDialog();
  });

  // ── 장소 편집 ──
  qsa<HTMLButtonElement>(root, '[data-action="move-stop-up"], [data-action="move-stop-down"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const day = Number(btn.dataset.day) as TripDays;
      const stopId = btn.dataset.stopId ?? '';
      const dir: -1 | 1 = btn.dataset.action === 'move-stop-up' ? -1 : 1;
      if (!store.moveStop(day, stopId, dir)) return;
      announce(planUpdateMessage(dir === -1 ? '장소를 위로 옮겼어요.' : '장소를 아래로 옮겼어요.'));
      const same = root.querySelector<HTMLButtonElement>(
        `[data-action="${dir === -1 ? 'move-stop-up' : 'move-stop-down'}"][data-stop-id="${CSS.escape(stopId)}"]`,
      );
      if (same && !same.disabled) {
        same.focus();
      } else {
        const fallback = root.querySelector<HTMLButtonElement>(
          `[data-action="open-replace-stop"][data-stop-id="${CSS.escape(stopId)}"]`,
        );
        if (fallback) fallback.focus();
        else focusSelector(`#day-${day}-title`);
      }
    });
  });

  qsa<HTMLButtonElement>(root, '[data-action="remove-stop"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const day = Number(btn.dataset.day) as TripDays;
      const stopId = btn.dataset.stopId ?? '';
      if (!store.removeStop(day, stopId)) return;
      announce(planUpdateMessage('장소를 뺐어요.'));
      focusSelector(`#day-${day}-title`);
    });
  });

  qsa<HTMLButtonElement>(root, '[data-action="open-replace-stop"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openReplaceDialog(Number(btn.dataset.day), btn.dataset.stopId ?? '');
    });
  });

  qsa<HTMLButtonElement>(root, '[data-action="open-add-stop"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openAddStopDialog(Number(btn.dataset.day));
    });
  });

  // ── 안전 체크리스트 ──
  qsa<HTMLInputElement>(root, '.safety-checkbox').forEach((checkbox) => {
    checkbox.addEventListener('change', () => {
      const id = checkbox.dataset.safetyId ?? '';
      if (!store.toggleSafetyCheck(id)) return;
      const count = store.getCurrentPlan()?.safetyChecks.length ?? 0;
      announce(`안전 체크리스트 ${count}/10 확인했어요.`);
      focusSelector(`[data-safety-id="${id}"]`);
    });
  });

  // ── 하루 시작 시각 ──
  qsa<HTMLInputElement>(root, '[data-day-start]').forEach((input) => {
    input.addEventListener('change', () => {
      const day = Number(input.dataset.dayStart) as TripDays;
      const match = /^(\d{2}):(\d{2})$/.exec(input.value);
      if (!match) {
        showToast('시작 시각을 다시 선택해 주세요.', 'error');
        store.refresh();
        return;
      }
      const minutes = Number(match[1]) * 60 + Number(match[2]);
      if (minutes < 6 * 60 || minutes > 12 * 60 || minutes % 5 !== 0) {
        showToast('시작 시각은 06:00~12:00 사이에서 5분 단위로 정할 수 있어요.', 'error');
        focusSelector(`[data-day-start="${day}"]`);
        store.refresh();
        return;
      }
      if (store.setDayStart(day, minutes)) {
        announce(planUpdateMessage('시작 시각을 바꿨어요.'));
      }
      focusSelector(`[data-day-start="${day}"]`);
    });
  });

  // ── 가정값 조정 ──
  qsa<HTMLInputElement>(root, '[data-assumption]').forEach((input) => {
    const key = input.dataset.assumption as keyof CostAssumptions;

    const clearError = () => {
      input.removeAttribute('aria-invalid');
      const errorEl = root.querySelector<HTMLElement>(`[data-error-for="${key}"]`);
      if (errorEl) {
        errorEl.hidden = true;
        errorEl.textContent = '';
      }
    };

    const showFieldError = (message: string) => {
      input.setAttribute('aria-invalid', 'true');
      const errorEl = root.querySelector<HTMLElement>(`[data-error-for="${key}"]`);
      if (errorEl) {
        errorEl.textContent = message;
        errorEl.hidden = false;
      }
    };

    input.addEventListener('input', () => {
      const limit = ASSUMPTION_LIMITS[key];
      const raw = input.value.trim();
      const numeric = /^\d+$/.test(raw);
      const value = Number(raw);
      if (!numeric || !Number.isInteger(value) || value < limit.min || value > limit.max) {
        const unitText =
          key === 'contingencyPct'
            ? `${limit.min}~${limit.max} 사이의 정수`
            : `${formatNumber(limit.min)}~${formatNumber(limit.max)}원 사이의 정수`;
        showFieldError(`${unitText}를 입력하세요.`);
        return;
      }
      clearError();
      const plan = store.getCurrentPlan();
      if (!plan || plan.assumptions[key] === value) return;
      const next: CostAssumptions = { ...plan.assumptions, [key]: value };
      // 전체 재렌더 없이 상태만 저장하고(silent) 비용·경고 부분만 갱신해 입력 포커스를 지킨다.
      // 한 입력 세션의 여러 변경은 실행 취소 1단계로 묶는다.
      const updated = store.updateAssumptions(next, { silent: true, coalesceHistory: true });
      if (!updated) {
        showFieldError('가정값을 저장하지 못했어요. 다시 확인해 주세요.');
        return;
      }
      refreshAssumptionDerivedDom(root);
      if (assumptionAnnounceTimer !== null) window.clearTimeout(assumptionAnnounceTimer);
      assumptionAnnounceTimer = window.setTimeout(() => {
        assumptionAnnounceTimer = null;
        if (store.getCurrentPlan()?.selected) announce(planUpdateMessage('가정값을 바꿨어요.'));
      }, 700);
    });

    input.addEventListener('blur', () => {
      store.endAssumptionEdit();
      const stored = store.getCurrentPlan()?.assumptions[key];
      if (stored === undefined) return;
      // 잘못된 값은 마지막으로 저장된 값으로 되돌리고, 유효한 값은 앞자리 0을 정리한다.
      input.value = String(stored);
      clearError();
    });
  });
}
