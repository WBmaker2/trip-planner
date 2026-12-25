import * as store from '../app/store';
import { navigateTo } from '../app/router';
import { placePack } from '../data/place-pack';
import { computeCost } from '../domain/costs';
import {
  DAYS_SHORT_LABELS,
  formatManWon,
  formatWon,
  TRANSPORT_SHORT_LABELS,
} from '../domain/format';
import { hasThinDay, isCandidateUsable, VARIANT_META } from '../domain/recommend';
import { realStops } from '../domain/timeline';
import type { Itinerary, PlaceTag, TripPlan } from '../domain/types';
import { computeWarnings, WARNING_LABELS } from '../domain/warnings';
import { escapeHtml, focusSelector, qs, qsa, showToast } from './dom';
import { icon } from './icons';
import { renderShell } from './shell';

function conditionChips(plan: TripPlan): string {
  const input = plan.input;
  const chips: string[] = [
    `${icon('calendar')}${escapeHtml(DAYS_SHORT_LABELS[input.days])}`,
    `${icon('users')}${input.people}명`,
    `${icon('wallet')}1인 예산 ${escapeHtml(formatManWon(input.budgetPerPerson))}`,
    `${icon('map-pin')}${escapeHtml(input.departureRegion)} 출발`,
    `${icon(input.transport === 'bus' ? 'bus' : input.transport === 'walk' ? 'walk' : 'train')}${escapeHtml(TRANSPORT_SHORT_LABELS[input.transport])}`,
  ];
  if (input.styles.length > 0) {
    chips.push(`${icon('leaf')}${input.styles.map(escapeHtml).join(' · ')}`);
  } else {
    chips.push(`${icon('leaf')}스타일 자유`);
  }
  if (input.rainIndoor) chips.push(`${icon('cloud-rain')}우천 시 실내 우선`);
  return chips.map((chip) => `<li class="cond-chip">${chip}</li>`).join('');
}

function progressPct(total: number, budget: number): number {
  if (budget <= 0) return 0;
  return Math.round((total / budget) * 100);
}

function candidateTags(candidate: Itinerary): PlaceTag[] {
  const counts = new Map<PlaceTag, number>();
  for (const day of candidate.days) {
    for (const stop of realStops(day)) {
      if (stop.isMealBreak) continue;
      const place = placePack.places.find((p) => p.id === stop.placeId);
      if (!place) continue;
      counts.set(place.primaryCategory, (counts.get(place.primaryCategory) ?? 0) + 1);
      for (const tag of place.tags) counts.set(tag, (counts.get(tag) ?? 0) + 0.5);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([tag]) => tag);
}

function candidateCard(plan: TripPlan, candidate: Itinerary): string {
  const input = plan.input;
  const cost = computeCost(candidate, input, plan.assumptions);
  const warnings = computeWarnings(candidate, input, cost, plan.assumptions, placePack);
  const usable = isCandidateUsable(candidate);
  const selected = plan.selectedVariant === candidate.variant;
  const meta = VARIANT_META[candidate.variant];
  const pct = progressPct(cost.totalPerPerson, input.budgetPerPerson);
  const over = cost.remainingPerPerson < 0;
  const dangerWarnings = warnings.filter((w) => w.id === 'over-budget' || w.id === 'empty-day').length;
  const tags = candidateTags(candidate);

  const route = candidate.days
    .map((day) => {
      const names = realStops(day)
        .map((stop) => placePack.places.find((p) => p.id === stop.placeId)?.name ?? '알 수 없는 장소')
        .map(escapeHtml);
      const foodNote = names.length === 0 ? '장소 없음' : names.join(' → ');
      return `<li class="route-row"><span class="route-day day-${day.day}">Day ${day.day}</span><span class="route-stops">${foodNote}</span></li>`;
    })
    .join('');

  if (!usable) {
    return `
      <li class="candidate-item">
        <article class="candidate-card candidate-card--${candidate.variant} is-unusable${selected ? ' is-selected' : ''}" aria-labelledby="candidate-${candidate.variant}-title">
          <div class="candidate-top">
            <span class="candidate-index">추천 ${meta.index}</span>
          </div>
          <h2 class="candidate-title" id="candidate-${candidate.variant}-title">${escapeHtml(candidate.label)}</h2>
          <p class="candidate-tagline">${escapeHtml(candidate.tagline)}</p>
          <div class="candidate-unusable">
            ${icon('alert-circle')}
            <div>
              <strong>이 코스에 쓸 수 있는 장소가 부족해요</strong>
              <p>출발 권역을 바꾸거나 스타일을 다르게 골라 다시 만들어 보세요.</p>
            </div>
          </div>
          <p class="candidate-card-note">이 권역에 조건에 맞는 장소가 부족해요. 스타일을 바꾸거나 인접 권역을 포함해 보세요.</p>
        </article>
      </li>`;
  }

  return `
    <li class="candidate-item">
      <article class="candidate-card candidate-card--${candidate.variant}${selected ? ' is-selected' : ''}${over ? ' is-over-budget' : ''}" aria-labelledby="candidate-${candidate.variant}-title">
        <div class="candidate-top">
          <span class="candidate-index">추천 ${meta.index}</span>
          ${selected ? `<span class="selected-flag">${icon('check')} 현재 선택한 코스</span>` : ''}
        </div>
        <div class="candidate-heading">
          <h2 class="candidate-title" id="candidate-${candidate.variant}-title">${escapeHtml(candidate.label)}</h2>
          <p class="candidate-tagline">${escapeHtml(candidate.tagline)}</p>
        </div>

        <div class="candidate-cost-block">
          <p class="candidate-cost">
            <span class="candidate-amount">${escapeHtml(formatManWon(cost.totalPerPerson))}</span>
            <span class="candidate-per">/ 1인 예상</span>
          </p>
          <progress class="budget-progress${over ? ' is-over' : ''}" max="100" value="${Math.min(100, Math.max(0, pct))}" aria-label="1인 예상 비용 ${escapeHtml(formatWon(cost.totalPerPerson))}, 1인 예산의 ${pct}%">${pct}%</progress>
          <p class="candidate-budget-line${over ? ' is-over' : ''}">
            <span>예산의 ${pct}%</span>
            <span>${over ? `${escapeHtml(formatWon(-cost.remainingPerPerson))} 초과` : `${escapeHtml(formatWon(cost.remainingPerPerson))} 남음`}</span>
          </p>
        </div>

        <dl class="candidate-stats">
          <div>
            <dt>${icon('route')}<span>총 이동(어림)</span></dt>
            <dd>${candidate.totalTransferMin}분</dd>
          </div>
          <div>
            <dt>${icon('map-pin')}<span>방문 장소</span></dt>
            <dd>${candidate.placeCount}곳</dd>
          </div>
          <div class="${dangerWarnings > 0 ? 'stat-danger' : ''}">
            <dt>${icon('alert-triangle')}<span>경고</span></dt>
            <dd>${warnings.length === 0 ? '없음' : `${warnings.length}개`}</dd>
          </div>
        </dl>

        <div class="candidate-route">
          <h3 class="mini-label">코스 미리보기</h3>
          <ul class="route-list">${route}</ul>
        </div>

        <div class="candidate-tags" aria-label="주요 태그">
          ${tags.map((tag) => `<span class="tag-chip tag-chip--sm">${escapeHtml(tag)}</span>`).join('')}
        </div>
        ${hasThinDay(candidate, input) ? `<p class="candidate-card-note">${icon('info')} 예시 장소가 부족해 일부 날은 적게 담았어요.</p>` : ''}

        <div class="candidate-footer">
          <button type="button" class="btn btn-card" data-action="select-candidate" data-variant="${candidate.variant}">
            ${selected ? '이 코스 이어서 보기' : '이 코스 자세히 보기'}${icon('arrow-right')}
          </button>
          <p class="candidate-warning-preview">${warnings.length === 0 ? '걸리는 경고가 없어요.' : `확인할 점: ${warnings.map((w) => escapeHtml(WARNING_LABELS[w.id])).join(' · ')}`}</p>
        </div>
      </article>
    </li>`;
}

export function renderCandidates(root: HTMLElement): void {
  const plan = store.getCurrentPlan();
  if (!plan) {
    root.innerHTML = renderShell({
      route: 'candidates',
      content: `
        <div class="page">
          <div class="empty-panel">
            <span class="empty-panel-icon">${icon('map')}</span>
            <div><h1>비교할 후보가 없어요</h1><p>홈에서 새 여행 계획을 만들거나 저장된 계획을 열어 주세요.</p></div>
            <a class="btn btn-primary" href="#/home">홈으로 가기</a>
          </div>
        </div>`,
    });
    return;
  }

  const input = plan.input;
  const ui = store.getUi();
  const allUnusable = plan.candidates.every((c) => !isCandidateUsable(c));
  const titleName = input.groupAlias ? `"${escapeHtml(input.groupAlias)}" 모둠을 위한 세 가지 코스` : '우리 모둠을 위한 세 가지 코스';
  const regenNote =
    ui.regenerateSummary.length > 0
      ? `<div class="regen-note" role="status">
          <strong>${icon('refresh')}지난 조합과 달라진 점</strong>
          <ul>${ui.regenerateSummary.map((line) => `<li>${escapeHtml(line)}</li>`).join('')}</ul>
        </div>`
      : '';

  const content = `
    <div class="page candidates-page">
      <div class="page-top no-print">
        <button type="button" class="back-link" data-action="edit-conditions">${icon('arrow-left')}<span>조건 수정</span></button>
      </div>

      <header class="page-head candidates-head">
        <div>
          <p class="eyebrow">추천 후보 3개</p>
          <h1>${titleName}</h1>
          <p class="page-lead">같은 조건에서 성격이 다른 코스 3개를 만들었어요. 비용·이동 시간·경고를 나란히 놓고 우리 모둠에 맞는 코스를 골라 보세요. 고른 뒤에도 장소를 자유롭게 바꿀 수 있어요.</p>
        </div>
        <div class="head-actions">
          <button type="button" class="btn btn-secondary" data-action="regenerate-candidates">
            ${icon('refresh')}다른 조합 보기
          </button>
        </div>
      </header>

      <ul class="condition-chips" aria-label="입력한 여행 조건">
        ${conditionChips(plan)}
      </ul>
      ${regenNote}

      ${
        allUnusable
          ? `<div class="notice notice--warning all-empty-notice" role="alert">
              ${icon('alert-triangle')}
              <div>
                <strong>이 권역에 조건에 맞는 장소가 부족해요.</strong>
                <p>스타일을 바꾸거나 출발 권역을 인접 권역이 있는 곳으로 바꿔 다시 만들어 보세요. 지금 장소 팩에는 ${escapeHtml(placePack.title)}이 들어 있어요.</p>
              </div>
            </div>`
          : ''
      }

      <ul class="candidate-grid" aria-label="추천 후보 3개 비교">
        ${plan.candidates.map((candidate) => candidateCard(plan, candidate)).join('')}
      </ul>

      <p class="candidate-footnote">
        ${icon('info')}
        <span>모든 금액은 <strong>예상</strong>이며 식비·교통·숙박 가정값에 따라 달라져요. 이동 시간은 직선거리 기준 어림치이고, 장소 정보는 방문 전 공식 안내를 확인해야 해요. ${placePack.isSample ? '지금은 예시 장소 데이터예요.' : ''}</span>
      </p>
    </div>`;

  root.innerHTML = renderShell({ route: 'candidates', content });
  bindCandidates(root);
}

function bindCandidates(root: HTMLElement): void {
  qsa<HTMLElement>(root, '[data-action="edit-conditions"]').forEach((el) => {
    el.addEventListener('click', () => {
      const plan = store.getCurrentPlan();
      if (!plan) return;
      store.beginEditPlanInput(plan.id);
      navigateTo('input');
    });
  });

  qs<HTMLButtonElement>(root, '[data-action="regenerate-candidates"]')?.addEventListener('click', () => {
    const result = store.regenerateCandidates();
    if (result.changed) {
      showToast('새 조합 3개를 만들었어요.', 'success');
    } else {
      showToast('이 권역에서 만들 수 있는 조합이 모두 비슷해요. 스타일이나 권역을 바꿔 보세요.');
    }
    focusSelector('[data-action="regenerate-candidates"]');
  });

  qsa<HTMLButtonElement>(root, '[data-action="select-candidate"]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const variant = btn.dataset.variant as Itinerary['variant'] | undefined;
      if (!variant) return;
      if (store.selectCandidate(variant)) {
        navigateTo('plan');
      } else {
        showToast('코스를 선택하지 못했어요. 다시 시도해 주세요.', 'error');
      }
    });
  });
}
