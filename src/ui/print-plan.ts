import * as store from '../app/store';
import { PACK_BADGE_TEXT, placePack } from '../data/place-pack';
import { SAFETY_ITEMS } from '../data/safety';
import { computeCost, costSubtotal } from '../domain/costs';
import {
  DAYS_SHORT_LABELS,
  formatDate,
  formatMinutesKorean,
  formatWon,
  TRANSPORT_SHORT_LABELS,
} from '../domain/format';
import { getUsedSources } from '../domain/places';
import {
  dayEndMinute,
  effectiveTransferMode,
  formatTime,
  getDayStartMin,
  realStops,
} from '../domain/timeline';
import type { DayPlan, Stop, TripPlan } from '../domain/types';
import { computeWarnings, hasEmptyDay, WARNING_LABELS } from '../domain/warnings';
import { escapeHtml, focusSelector, qs, qsa } from './dom';
import { icon } from './icons';
import { renderShell } from './shell';

type PrintTemplate = store.PrintTemplate;

const TEMPLATE_LABELS: { value: PrintTemplate; label: string }[] = [
  { value: 'standard', label: '표준 계획서' },
  { value: 'summary', label: '1장 요약본' },
  { value: 'compare', label: '비교표·루브릭' },
];

function aliasOf(plan: TripPlan): string {
  return plan.input.groupAlias || '이름 없는 모둠';
}

function stylesOf(plan: TripPlan): string {
  return plan.input.styles.length > 0 ? plan.input.styles.join(' · ') : '스타일 자유';
}

function transferCell(day: DayPlan, stop: Stop, plan: TripPlan): string {
  const reals = realStops(day);
  const firstReal = reals[0];
  if (!firstReal || firstReal.id === stop.id) return '<span class="print-muted">-</span>';
  const variant = plan.selected?.variant ?? 'core';
  const autoCorrected =
    effectiveTransferMode(plan.input, variant) === 'walk' &&
    stop.transferModeUsed === 'transit' &&
    stop.transferMinFromPrev > 0;
  return `${stop.transferMinFromPrev}분<span class="print-cell-sub">${stop.transferKmFromPrev.toFixed(1)}km 직선 어림${autoCorrected ? ' · 대중교통 보정' : ''}</span>`;
}

function hoursLine(place: (typeof placePack.places)[number]): string {
  const parts: string[] = [];
  if (place.openingHours) parts.push(`운영 ${place.openingHours}`);
  if (place.closedDays) parts.push(`휴관 ${place.closedDays}`);
  if (place.reservationRequired) parts.push('예약 필요');
  return parts.length > 0 ? parts.join(' · ') : '';
}

function dayTable(plan: TripPlan, day: DayPlan, compact = false): string {
  const placeMap = new Map(placePack.places.map((p) => [p.id, p]));
  const reals = realStops(day);

  const rows = day.stops
    .map((stop) => {
      if (stop.isMealBreak) {
        return `
          <tr class="print-meal-row">
            <td>${escapeHtml(stop.arriveAt)}</td>
            <td><strong>점심 시간</strong><span class="print-cell-sub">자유 점심 60분</span></td>
            <td>60분</td>
            <td><span class="print-muted">-</span></td>
            <td>식비 포함</td>
          </tr>`;
      }
      const place = placeMap.get(stop.placeId);
      const name = place?.name ?? '알 수 없는 장소';
      const meta = place ? `${place.primaryCategory} · ${place.indoor ? '실내' : '실외'}` : '';
      const detail = compact
        ? ''
        : [
            place ? hoursLine(place) : '',
            place?.note ? `※ ${place.note}` : '',
          ]
            .filter(Boolean)
            .map((line) => `<span class="print-cell-note">${escapeHtml(line)}</span>`)
            .join('');
      return `
        <tr>
          <td>${escapeHtml(stop.arriveAt)}</td>
          <td>
            <strong>${escapeHtml(name)}</strong>
            <span class="print-cell-sub">${escapeHtml(meta)}</span>
            ${detail}
          </td>
          <td>${stop.stayMin}분</td>
          <td>${transferCell(day, stop, plan)}</td>
          <td>${stop.costPerPerson === 0 ? '무료' : escapeHtml(formatWon(stop.costPerPerson))}</td>
        </tr>`;
    })
    .join('');

  const start = formatTime(getDayStartMin(day));
  const end = reals.length > 0 ? formatTime(dayEndMinute(day)) : '-';
  return `
    <div class="print-day">
      <h3 class="print-day-title">
        <span class="print-day-tag">Day ${day.day}</span>
        <span>${escapeHtml(day.region)} · ${reals.length}곳 · ${escapeHtml(start)}~${escapeHtml(end)} (활동 ${escapeHtml(formatMinutesKorean(day.activeMin))})</span>
      </h3>
      <table class="print-table print-day-table">
        <caption class="sr-only">${day.day}일차 ${escapeHtml(day.region)} 일정표</caption>
        <thead>
          <tr>
            <th scope="col">시간</th>
            <th scope="col">장소</th>
            <th scope="col">체류</th>
            <th scope="col">이동</th>
            <th scope="col">예상 요금</th>
          </tr>
        </thead>
        <tbody>${rows || '<tr><td colspan="5">일정 없음</td></tr>'}</tbody>
      </table>
    </div>`;
}

function conditionSummary(plan: TripPlan): string {
  const input = plan.input;
  return `${escapeHtml(input.departureRegion)} 출발 · ${escapeHtml(DAYS_SHORT_LABELS[input.days])} · ${input.people}명 · 1인 예산 ${escapeHtml(formatWon(input.budgetPerPerson))} · ${escapeHtml(TRANSPORT_SHORT_LABELS[input.transport])} · ${escapeHtml(stylesOf(plan))}${input.rainIndoor ? ' · 우천 시 실내 우선' : ''}`;
}

function headBlock(plan: TripPlan, today: string): string {
  return `
    <header class="print-head">
      <div class="print-head-top">
        <span class="print-brand">${icon('compass')}모둠 여행 플래너</span>
        <span class="print-badge${placePack.isSample ? ' print-badge--sample' : ''}">${escapeHtml(placePack.isSample ? '예시 장소 데이터 · 실제 장소 정보가 아님' : PACK_BADGE_TEXT)}</span>
      </div>
      <h1>모둠 여행 계획서 <span class="print-h1-sub">(사전 조사용)</span></h1>
      <p class="print-subtitle">${escapeHtml(aliasOf(plan))} · ${escapeHtml(plan.input.departureRegion)} 출발 · ${escapeHtml(DAYS_SHORT_LABELS[plan.input.days])} · ${plan.input.people}명</p>
      <dl class="print-meta">
        <div><dt>모둠</dt><dd>${escapeHtml(aliasOf(plan))}</dd></div>
        <div><dt>작성일</dt><dd>${escapeHtml(today)}</dd></div>
        <div class="print-meta-wide"><dt>여행 조건</dt><dd>${conditionSummary(plan)}</dd></div>
        <div><dt>장소 데이터</dt><dd>${escapeHtml(placePack.title)} · 기준일 ${escapeHtml(placePack.publishedAt)}</dd></div>
      </dl>
    </header>`;
}

function sourcesOf(plan: TripPlan) {
  const selected = plan.selected;
  const used = selected ? getUsedSources(selected, placePack) : [];
  return used.length > 0 ? used : placePack.sources;
}

function buildPrintSheet(plan: TripPlan): string {
  const selected = plan.selected;
  if (!selected) return '';
  const input = plan.input;
  const assumptions = plan.assumptions;
  const cost = computeCost(selected, input, assumptions);
  const warnings = computeWarnings(selected, input, cost, assumptions, placePack);
  const today = formatDate(new Date());
  const checkedCount = plan.safetyChecks.length;
  const unchecked = SAFETY_ITEMS.length - checkedCount;
  const checkedSet = new Set(plan.safetyChecks);
  const sources = sourcesOf(plan);
  const subtotal = costSubtotal(cost);
  const remaining = cost.remainingPerPerson;
  const lodgingNights = Math.max(0, input.days - 1);

  return `
    <article class="print-sheet" aria-label="모둠 여행 계획서 인쇄 미리보기">
      ${headBlock(plan, today)}

      <section class="print-section print-days" aria-labelledby="print-days-title">
        <h2 class="print-section-title" id="print-days-title">일자별 일정표</h2>
        ${selected.days.map((day) => dayTable(plan, day)).join('')}
      </section>

      <section class="print-section print-costs" aria-labelledby="print-costs-title">
        <h2 class="print-section-title" id="print-costs-title">예상 경비 <span class="print-section-badge">예상</span></h2>
        <div class="print-cost-grid">
          <table class="print-table print-cost-table">
            <caption class="sr-only">1인 기준 예상 경비</caption>
            <thead><tr><th scope="col">항목</th><th scope="col">금액(1인)</th></tr></thead>
            <tbody>
              <tr><th scope="row">입장·체험비</th><td>${escapeHtml(formatWon(cost.admission))}</td></tr>
              <tr><th scope="row">식비 <span class="print-cell-sub">점심·간식 ${input.days}일${input.days > 1 ? `, 저녁 ${input.days - 1}회` : ''}</span></th><td>${escapeHtml(formatWon(cost.meals))}</td></tr>
              <tr><th scope="row">지역 내 교통비</th><td>${escapeHtml(formatWon(cost.localTransit))}</td></tr>
              <tr><th scope="row">숙박비 <span class="print-cell-sub">${lodgingNights}박</span></th><td>${escapeHtml(formatWon(cost.lodging))}</td></tr>
              <tr><th scope="row">소계</th><td>${escapeHtml(formatWon(subtotal))}</td></tr>
              <tr><th scope="row">예비비 <span class="print-cell-sub">${assumptions.contingencyPct}%</span></th><td>${escapeHtml(formatWon(cost.contingency))}</td></tr>
              ${cost.roundTripExtra > 0 ? `<tr><th scope="row">왕복 교통비 <span class="print-cell-sub">별도 입력</span></th><td>${escapeHtml(formatWon(cost.roundTripExtra))}</td></tr>` : ''}
              <tr class="print-total-row"><th scope="row">1인 예상 합계</th><td>${escapeHtml(formatWon(cost.totalPerPerson))}</td></tr>
            </tbody>
          </table>
          <div class="print-cost-side">
            <p class="print-cost-big"><span>1인 예상</span><strong>${escapeHtml(formatWon(cost.totalPerPerson))}</strong></p>
            <p class="print-cost-big"><span>모둠 합계 (${input.people}명)</span><strong>${escapeHtml(formatWon(cost.totalGroup))}</strong></p>
            <p class="print-budget-line${remaining < 0 ? ' is-over' : ''}">1인 예산 ${escapeHtml(formatWon(input.budgetPerPerson))} · ${remaining >= 0 ? `${escapeHtml(formatWon(remaining))} 남음` : `${escapeHtml(formatWon(-remaining))} 초과`}</p>
            <p class="print-fine">왕복 교통비(집↔출발 권역)는 기본적으로 포함하지 않았어요.${cost.roundTripExtra > 0 ? ` 입력한 왕복 교통비 ${escapeHtml(formatWon(cost.roundTripExtra))}는 합계에 더했어요.` : ' 가정값 조정에서 왕복 교통비를 따로 넣을 수 있어요.'}</p>
            <p class="print-fine">가정: 점심 ${escapeHtml(formatWon(assumptions.lunch))} · 저녁 ${escapeHtml(formatWon(assumptions.dinner))} · 간식 ${escapeHtml(formatWon(assumptions.snack))} · 대중교통 1회 ${escapeHtml(formatWon(assumptions.transitPerRide))} · 버스 1일 ${escapeHtml(formatWon(assumptions.busPerDay))} · 숙박 1박 ${escapeHtml(formatWon(assumptions.lodgingPerNight))} · 예비비 ${assumptions.contingencyPct}%</p>
          </div>
        </div>
      </section>

      <div class="print-two-col">
        <section class="print-section print-warnings" aria-labelledby="print-warnings-title">
          <h2 class="print-section-title" id="print-warnings-title">경고 요약 <span class="print-section-count">${warnings.length}건</span></h2>
          ${
            warnings.length === 0
              ? '<p class="print-ok">걸리는 경고가 없어요.</p>'
              : `<ul class="print-warning-list">${warnings
                  .map(
                    (w) =>
                      `<li><strong>[${escapeHtml(WARNING_LABELS[w.id])}]</strong> ${escapeHtml(w.message)}</li>`,
                  )
                  .join('')}</ul>`
          }
        </section>

        <section class="print-section print-safety" aria-labelledby="print-safety-title">
          <h2 class="print-section-title" id="print-safety-title">안전 체크리스트 <span class="print-section-count">${checkedCount}/10 확인 · 미확인 ${unchecked}개</span></h2>
          <p class="print-fine">이 체크리스트는 참고 목록이며 안전을 보장하지 않아요. 학교와 교사의 지도를 대신하지 않습니다.</p>
          <ol class="print-checklist">
            ${SAFETY_ITEMS.map((item, index) => {
              const checked = checkedSet.has(item.id);
              return `<li class="${checked ? 'is-checked' : ''}"><span class="print-check" aria-hidden="true"></span><span class="print-check-text"><span class="sr-only">${checked ? '확인함: ' : '미확인: '}</span>${index + 1}. ${escapeHtml(item.text)}</span></li>`;
            }).join('')}
          </ol>
        </section>
      </div>

      <section class="print-section print-sources" aria-labelledby="print-sources-title">
        <h2 class="print-section-title" id="print-sources-title">출처 · 기준일 · 안내</h2>
        <ul class="print-source-list">
          ${sources
            .map(
              (s) =>
                `<li><strong>${escapeHtml(s.title)}</strong> — ${escapeHtml(s.publisher)}${s.url.startsWith('https://') ? ` (${escapeHtml(s.url)})` : ' (예시 데이터, 원문 링크 없음)'} · 조회일 ${escapeHtml(s.retrievedAt)}</li>`,
            )
            .join('')}
        </ul>
        <p class="print-fine">장소 데이터: ${escapeHtml(placePack.title)} · 기준일 ${escapeHtml(placePack.publishedAt)} · ${escapeHtml(selected.label)}</p>
        <ul class="print-disclaimers">
          <li>모든 요금·체류 시간·운영 정보는 예상치이며 실제 정보와 다를 수 있어요. 방문 전 공식 안내(휴관일·운영시간·요금)를 확인하세요.</li>
          <li>이동 시간은 두 장소의 직선거리와 평균 속도로 계산한 어림치이며 실제 도로·환승·배차와 달라요.</li>
          <li>이 문서는 모둠 사전 조사용이며 공식 현장체험학습 기안서가 아닙니다. 학교 규정 확인과 교사 승인이 필요해요.</li>
          ${plan.aiNote ? `<li>AI 조정 참고 메모: ${escapeHtml(plan.aiNote)} (AI 제안은 학생이 확인한 뒤 적용했고, 비용·경고는 앱이 다시 계산했어요.)</li>` : ''}
        </ul>
        <p class="print-disclaimer-text">${escapeHtml(placePack.disclaimer)}</p>
        <div class="print-sign">
          <p><span>교사 확인</span><span class="print-line" aria-hidden="true"></span></p>
          <p><span>날짜</span><span class="print-line print-line--short" aria-hidden="true"></span></p>
        </div>
        <p class="print-foot">모둠 여행 플래너 · 학생 모둠 사전 조사용 · 공식 기안서 아님 · ${escapeHtml(today)}</p>
      </section>
    </article>`;
}

/** 1장 요약본: 일정표를 축약하고 비용·경고·체크리스트·출처·서명을 압축해 A4 한 장을 목표로 한다. */
function buildSummarySheet(plan: TripPlan): string {
  const selected = plan.selected;
  if (!selected) return '';
  const input = plan.input;
  const assumptions = plan.assumptions;
  const cost = computeCost(selected, input, assumptions);
  const warnings = computeWarnings(selected, input, cost, assumptions, placePack);
  const today = formatDate(new Date());
  const checkedCount = plan.safetyChecks.length;
  const unchecked = SAFETY_ITEMS.length - checkedCount;
  const checkedSet = new Set(plan.safetyChecks);
  const sources = sourcesOf(plan);
  const remaining = cost.remainingPerPerson;

  const costItems: { label: string; value: string }[] = [
    { label: '입장·체험비', value: formatWon(cost.admission) },
    { label: '식비', value: formatWon(cost.meals) },
    { label: '지역 내 교통비', value: formatWon(cost.localTransit) },
    { label: `숙박비 (${Math.max(0, input.days - 1)}박)`, value: formatWon(cost.lodging) },
    { label: `예비비 (${assumptions.contingencyPct}%)`, value: formatWon(cost.contingency) },
  ];
  if (cost.roundTripExtra > 0) costItems.push({ label: '왕복 교통비', value: formatWon(cost.roundTripExtra) });

  return `
    <article class="print-sheet print-sheet--summary" aria-label="1장 요약 계획서 인쇄 미리보기">
      ${headBlock(plan, today)}

      <section class="print-section print-days" aria-labelledby="summary-days-title">
        <h2 class="print-section-title" id="summary-days-title">일자별 일정표 <span class="print-section-count">요약</span></h2>
        ${selected.days.map((day) => dayTable(plan, day, true)).join('')}
      </section>

      <section class="print-section print-costs" aria-labelledby="summary-costs-title">
        <h2 class="print-section-title" id="summary-costs-title">예상 경비 <span class="print-section-badge">예상 · 1인</span></h2>
        <div class="summary-cost-grid">
          ${costItems.map((item) => `<div class="summary-cost-item"><span>${escapeHtml(item.label)}</span><strong>${escapeHtml(item.value)}</strong></div>`).join('')}
        </div>
        <div class="summary-cost-totals">
          <p class="summary-total-line"><span>1인 예상 합계</span><strong>${escapeHtml(formatWon(cost.totalPerPerson))}</strong></p>
          <p class="summary-total-line"><span>모둠 합계 (${input.people}명)</span><strong>${escapeHtml(formatWon(cost.totalGroup))}</strong></p>
          <p class="print-budget-line${remaining < 0 ? ' is-over' : ''}">1인 예산 ${escapeHtml(formatWon(input.budgetPerPerson))} · ${remaining >= 0 ? `${escapeHtml(formatWon(remaining))} 남음` : `${escapeHtml(formatWon(-remaining))} 초과`}</p>
        </div>
        <p class="print-fine">왕복 교통비(집↔출발 권역)는 기본적으로 포함하지 않았어요.${cost.roundTripExtra > 0 ? ` 입력한 왕복 교통비 ${escapeHtml(formatWon(cost.roundTripExtra))}는 합계에 더했어요.` : ' 가정값 조정에서 별도로 넣을 수 있어요.'} 가정: 점심 ${escapeHtml(formatWon(assumptions.lunch))} · 저녁 ${escapeHtml(formatWon(assumptions.dinner))} · 간식 ${escapeHtml(formatWon(assumptions.snack))} · 대중교통 1회 ${escapeHtml(formatWon(assumptions.transitPerRide))} · 버스 1일 ${escapeHtml(formatWon(assumptions.busPerDay))} · 숙박 1박 ${escapeHtml(formatWon(assumptions.lodgingPerNight))} · 예비비 ${assumptions.contingencyPct}%</p>
      </section>

      <div class="print-two-col summary-two-col">
        <section class="print-section print-warnings" aria-labelledby="summary-warnings-title">
          <h2 class="print-section-title" id="summary-warnings-title">경고 요약 <span class="print-section-count">${warnings.length}건</span></h2>
          ${
            warnings.length === 0
              ? '<p class="print-ok">걸리는 경고가 없어요.</p>'
              : `<ul class="print-warning-list">${warnings
                  .map((w) => `<li><strong>[${escapeHtml(WARNING_LABELS[w.id])}]</strong> ${escapeHtml(w.message)}</li>`)
                  .join('')}</ul>`
          }
        </section>
        <section class="print-section print-safety" aria-labelledby="summary-safety-title">
          <h2 class="print-section-title" id="summary-safety-title">안전 체크리스트 <span class="print-section-count">${checkedCount}/10 확인 · 미확인 ${unchecked}개</span></h2>
          <ol class="print-checklist print-checklist--compact">
            ${SAFETY_ITEMS.map((item, index) => {
              const checked = checkedSet.has(item.id);
              return `<li class="${checked ? 'is-checked' : ''}"><span class="print-check" aria-hidden="true"></span><span class="print-check-text"><span class="sr-only">${checked ? '확인함: ' : '미확인: '}</span>${index + 1}. ${escapeHtml(item.text)}</span></li>`;
            }).join('')}
          </ol>
          <p class="print-fine">안전을 보장하지 않는 참고 목록이며 학교·교사의 지도를 대신하지 않아요.</p>
        </section>
      </div>

      <section class="print-section print-sources" aria-labelledby="summary-sources-title">
        <h2 class="print-section-title" id="summary-sources-title">출처 · 기준일 · 안내</h2>
        <p class="print-fine">${sources
          .map(
            (s) =>
              `<strong>${escapeHtml(s.title)}</strong>(${escapeHtml(s.publisher)}, 조회일 ${escapeHtml(s.retrievedAt)})`,
          )
          .join(' · ')} · 장소 데이터 기준일 ${escapeHtml(placePack.publishedAt)}</p>
        <p class="print-fine">※ 모든 요금·체류 시간·운영 정보는 예상치이며 방문 전 공식 안내를 확인하세요. 이동 시간은 직선거리 기준 어림치입니다. 이 문서는 공식 현장체험학습 기안서가 아니며 학교 규정 확인과 교사 승인이 필요해요.${plan.aiNote ? ` AI 조정 메모: ${escapeHtml(plan.aiNote)}` : ''}</p>
        <div class="print-sign">
          <p><span>교사 확인</span><span class="print-line" aria-hidden="true"></span></p>
          <p><span>날짜</span><span class="print-line print-line--short" aria-hidden="true"></span></p>
        </div>
        <p class="print-foot">모둠 여행 플래너 · 1장 요약본 · ${escapeHtml(today)}</p>
      </section>
    </article>`;
}

const RUBRIC_ROWS: { level: string; cells: string[] }[] = [
  {
    level: '잘함',
    cells: [
      '기간·예산·이동·스타일을 현실적으로 정하고 이유를 설명함',
      '세 후보의 비용·이동·경고를 근거로 비교하고 모둠에 맞는 코스를 고름',
      '장소 변경이 비용·이동·경고에 미치는 영향을 정확히 설명함',
      '체크리스트와 출처·면책을 확인하고 공식 안내의 필요성을 말함',
    ],
  },
  {
    level: '보통',
    cells: [
      '조건을 정했지만 이유 설명이 짧음',
      '두 후보 이상을 비교함',
      '변경 결과를 확인했지만 이유 설명이 부족함',
      '체크리스트를 대부분 확인함',
    ],
  },
  {
    level: '노력 필요',
    cells: [
      '조건 정하기에 어려움이 있음',
      '한 후보만 보거나 비교 근거가 없음',
      '변경 결과를 기록하지 못함',
      '확인이 필요한 항목을 거의 다루지 못함',
    ],
  },
];

/** 모둠 비교표 + 평가 루브릭: 저장된 계획을 한눈에 비교하고 발표·교사 검토에 쓴다. */
function buildCompareSheet(plans: TripPlan[]): string {
  const today = formatDate(new Date());
  const rows = plans
    .map((plan, index) => {
      const selected = plan.selected;
      let costText = '-';
      let warnText = '-';
      let placeText = '-';
      let courseText = '미선택';
      if (selected) {
        const cost = computeCost(selected, plan.input, plan.assumptions);
        const warnings = computeWarnings(selected, plan.input, cost, plan.assumptions, placePack);
        costText = formatWon(cost.totalPerPerson);
        placeText = `${selected.placeCount}곳`;
        courseText = selected.label;
        const labels = warnings.slice(0, 2).map((w) => WARNING_LABELS[w.id]);
        warnText = warnings.length === 0 ? '없음' : `${warnings.length}개 (${labels.join(', ')}${warnings.length > 2 ? ' 외' : ''})`;
      }
      return `
        <tr>
          <td>${index + 1}</td>
          <td><strong>${escapeHtml(aliasOf(plan))}</strong><span class="print-cell-sub">${escapeHtml(stylesOf(plan))}</span></td>
          <td>${escapeHtml(DAYS_SHORT_LABELS[plan.input.days])} · ${escapeHtml(plan.input.departureRegion)}<span class="print-cell-sub">${plan.input.people}명 · 1인 ${escapeHtml(formatWon(plan.input.budgetPerPerson))} · ${escapeHtml(TRANSPORT_SHORT_LABELS[plan.input.transport])}</span></td>
          <td>${escapeHtml(courseText)}</td>
          <td>${escapeHtml(costText)}</td>
          <td>${escapeHtml(warnText)}</td>
          <td>${escapeHtml(placeText)}</td>
          <td class="print-memo-cell"></td>
        </tr>`;
    })
    .join('');

  return `
    <article class="print-sheet print-sheet--compare" aria-label="모둠 계획 비교표와 평가 루브릭 인쇄 미리보기">
      <header class="print-head">
        <div class="print-head-top">
          <span class="print-brand">${icon('compass')}모둠 여행 플래너</span>
          <span class="print-badge${placePack.isSample ? ' print-badge--sample' : ''}">${escapeHtml(placePack.isSample ? '예시 장소 데이터 · 실제 장소 정보가 아님' : PACK_BADGE_TEXT)}</span>
        </div>
        <h1>모둠 계획 비교표 <span class="print-h1-sub">(발표·교사 검토용)</span></h1>
        <p class="print-subtitle">저장된 계획 ${plans.length}개를 비교하고, 발표 메모와 평가 루브릭을 함께 적어요.</p>
        <dl class="print-meta">
          <div><dt>작성일</dt><dd>${escapeHtml(today)}</dd></div>
          <div><dt>비교 계획</dt><dd>${plans.length}개</dd></div>
          <div><dt>장소 데이터</dt><dd>${escapeHtml(placePack.title)} · 기준일 ${escapeHtml(placePack.publishedAt)}</dd></div>
        </dl>
      </header>

      <section class="print-section print-compare" aria-labelledby="compare-title">
        <h2 class="print-section-title" id="compare-title">모둠별 계획 비교</h2>
        <table class="print-table compare-table">
          <caption class="sr-only">저장된 모둠 계획 비교표</caption>
          <thead>
            <tr>
              <th scope="col">#</th>
              <th scope="col">모둠</th>
              <th scope="col">여행 조건</th>
              <th scope="col">고른 코스</th>
              <th scope="col">1인 예상</th>
              <th scope="col">경고</th>
              <th scope="col">장소</th>
              <th scope="col">발표 메모</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
        <p class="print-fine">※ 1인 예상 금액과 경고는 각 계획의 가정값·일정으로 앱이 계산한 예상치예요. 경고가 있어도 발표 자료로 비교할 수 있어요.</p>
      </section>

      <section class="print-section print-rubric" aria-labelledby="rubric-title">
        <h2 class="print-section-title" id="rubric-title">평가 루브릭 <span class="print-section-count">참고</span></h2>
        <table class="print-table rubric-table">
          <caption class="sr-only">모둠 여행 계획 평가 루브릭</caption>
          <thead>
            <tr>
              <th scope="col">수준</th>
              <th scope="col">조건 설정</th>
              <th scope="col">후보 비교·선택</th>
              <th scope="col">편집과 재계산 이해</th>
              <th scope="col">안전·출처 확인</th>
            </tr>
          </thead>
          <tbody>
            ${RUBRIC_ROWS.map(
              (row) =>
                `<tr><th scope="row">${escapeHtml(row.level)}</th>${row.cells.map((cell) => `<td>${escapeHtml(cell)}</td>`).join('')}</tr>`,
            ).join('')}
          </tbody>
        </table>
      </section>

      <section class="print-section print-teacher" aria-labelledby="teacher-title">
        <h2 class="print-section-title" id="teacher-title">교사 총평</h2>
        <div class="print-memo-lines" aria-hidden="true"><span></span><span></span><span></span></div>
        <p class="print-fine">이 비교표는 모둠 사전 조사 활동을 돕기 위한 참고 자료이며 공식 현장체험학습 기안서가 아닙니다. 학교 규정 확인과 교사 승인은 학교 절차로 진행해 주세요.</p>
        <div class="print-sign">
          <p><span>교사 확인</span><span class="print-line" aria-hidden="true"></span></p>
          <p><span>날짜</span><span class="print-line print-line--short" aria-hidden="true"></span></p>
        </div>
        <p class="print-foot">모둠 여행 플래너 · 모둠 비교표·평가 루브릭 · ${escapeHtml(today)}</p>
      </section>
    </article>`;
}

function toolbarHtml(template: PrintTemplate, backHref: string, backLabel: string, printDisabled: boolean, printReasonId: string): string {
  return `
    <div class="print-toolbar no-print">
      <a class="btn btn-ghost" href="${backHref}">${icon('arrow-left')}${escapeHtml(backLabel)}</a>
      <div class="print-template-tabs" role="group" aria-label="인쇄 템플릿">
        ${TEMPLATE_LABELS.map(
          (item) =>
            `<button type="button" class="print-template-tab${template === item.value ? ' is-active' : ''}" data-print-template="${item.value}" aria-pressed="${template === item.value}">${escapeHtml(item.label)}</button>`,
        ).join('')}
      </div>
      <div class="print-toolbar-actions">
        <span class="print-hint">A4 · 흑백 출력에서도 읽을 수 있어요</span>
        <button type="button" id="print-now" class="btn btn-primary" ${printDisabled ? `disabled aria-describedby="${printReasonId}"` : ''}>${icon('printer')}인쇄하기</button>
      </div>
    </div>`;
}

function emptyPrintHtml(title: string, message: string, href: string, linkLabel: string): string {
  return `
    <div class="empty-panel">
      <span class="empty-panel-icon">${icon('printer')}</span>
      <div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p></div>
      <a class="btn btn-primary" href="${href}">${escapeHtml(linkLabel)}</a>
    </div>`;
}

export function renderPrint(root: HTMLElement): void {
  const state = store.getState();
  const template = state.ui.printTemplate;
  const plan = store.getCurrentPlan();
  const plans = state.plans;
  const selected = plan?.selected ?? null;
  const backHref = plan ? '#/plan' : '#/home';
  const backLabel = plan ? '일정으로 돌아가기' : '홈으로';

  if (template === 'compare') {
    const content = `
      <div class="page print-page">
        ${toolbarHtml(template, backHref, backLabel, plans.length === 0, 'print-empty-reason')}
        ${
          plans.length === 0
            ? `<p class="sr-only" id="print-empty-reason">비교할 계획이 없어요.</p>${emptyPrintHtml('비교할 계획이 없어요', '홈에서 여행 계획을 만들고 저장한 뒤 비교표를 인쇄해 주세요.', '#/home', '홈으로 가기')}`
            : `${buildCompareSheet(plans)}`
        }
      </div>`;
    root.innerHTML = renderShell({ route: 'print', content, mainClass: 'app-main--print' });
    bindPrint(root, template);
    return;
  }

  if (!plan || !selected) {
    const content = `
      <div class="page print-page">
        ${toolbarHtml(template, backHref, backLabel, true, 'print-empty-reason')}
        <p class="sr-only" id="print-empty-reason">인쇄할 계획이 없어요.</p>
        ${emptyPrintHtml('인쇄할 계획이 없어요', '후보 코스에서 마음에 드는 일정을 고른 뒤 인쇄해 주세요.', '#/candidates', '후보 비교로 가기')}
      </div>`;
    root.innerHTML = renderShell({ route: 'print', content, mainClass: 'app-main--print' });
    bindPrint(root, template);
    return;
  }

  const cost = computeCost(selected, plan.input, plan.assumptions);
  const warnings = computeWarnings(selected, plan.input, cost, plan.assumptions, placePack);
  const blocked = hasEmptyDay(warnings);

  if (blocked) {
    const emptyDays = warnings.filter((w) => w.id === 'empty-day').map((w) => `Day ${w.day}`);
    const content = `
      <div class="page print-page">
        ${toolbarHtml(template, backHref, backLabel, true, 'print-blocked-reason')}
        <div class="print-blocked" role="alert" id="print-blocked-reason">
          <span class="print-blocked-icon" aria-hidden="true">${icon('alert-triangle')}</span>
          <div>
            <h1>빈 일정이 있어 인쇄할 수 없어요</h1>
            <p>${escapeHtml(emptyDays.join(', '))}에 장소가 없어요. 일정 상세에서 장소를 추가하거나, 다른 코스를 골라 주세요. 다른 템플릿으로 바꾸거나 비교표를 인쇄할 수도 있어요.</p>
            <a class="btn btn-primary" href="#/plan">${icon('arrow-left')}일정으로 돌아가 채우기</a>
          </div>
        </div>
      </div>`;
    root.innerHTML = renderShell({ route: 'print', content });
    bindPrint(root, template);
    return;
  }

  const sheet = template === 'summary' ? buildSummarySheet(plan) : buildPrintSheet(plan);
  const content = `
    <div class="page print-page">
      ${toolbarHtml(template, backHref, backLabel, false, '')}
      <p class="print-screen-note no-print">${icon('info')}<span>${
        template === 'summary'
          ? '아래 내용이 A4 1장 요약본으로 인쇄돼요. 자세한 일정·가정값은 표준 계획서에서 확인하세요.'
          : '아래 내용이 A4 계획서(1~2장)로 인쇄돼요. 브라우저 인쇄 창에서 용지 크기 A4, 배경 그래픽 끔을 권장해요.'
      }</span></p>
      ${sheet}
    </div>`;

  root.innerHTML = renderShell({ route: 'print', content, mainClass: 'app-main--print' });
  bindPrint(root, template);
}

function bindPrint(root: HTMLElement, template: PrintTemplate): void {
  qsa<HTMLButtonElement>(root, '[data-print-template]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.printTemplate as PrintTemplate | undefined;
      if (!next || next === template) return;
      store.setPrintTemplate(next);
      focusSelector(`[data-print-template="${next}"]`);
    });
  });
  qs<HTMLButtonElement>(root, '#print-now')?.addEventListener('click', (event) => {
    const btn = event.currentTarget as HTMLButtonElement;
    if (btn.disabled) return;
    window.print();
  });
}
