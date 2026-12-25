import * as store from '../app/store';
import { placePack } from '../data/place-pack';
import { computeCost } from '../domain/costs';
import { DAYS_SHORT_LABELS, formatWon } from '../domain/format';
import { getDayStartMin, realStops } from '../domain/timeline';
import type { CostBreakdown, Itinerary, TripPlan, Warning } from '../domain/types';
import { computeWarnings, WARNING_LABELS } from '../domain/warnings';

/**
 * 편집·AI 적용·가정값 변경 뒤 aria-live로 읽어 줄 짧은 요약.
 * 모든 숫자를 나열하지 않고 1인 비용·예산 차이·경고 개수만 알린다.
 */
export function planUpdateMessage(prefix: string): string {
  const plan = store.getCurrentPlan();
  const selected = plan?.selected;
  if (!plan || !selected) return prefix;
  const cost = computeCost(selected, plan.input, plan.assumptions);
  const warnings = computeWarnings(selected, plan.input, cost, plan.assumptions, placePack);
  const remaining = cost.remainingPerPerson;
  const budgetText =
    remaining >= 0
      ? `예산보다 ${formatWon(remaining)} 남았어요`
      : `예산보다 ${formatWon(-remaining)} 초과했어요`;
  return `${prefix} 1인 예상 비용 ${formatWon(cost.totalPerPerson)}, ${budgetText}. 경고 ${warnings.length}개.`;
}

/**
 * 브라우저 내장 음성 합성(Web Speech API)으로 읽어 줄 현재 일정 요약 문장.
 * 화면에 보이는 내용과 같은 사실만 담고, 별도 서버·TTS 키를 쓰지 않는다.
 */
export function buildReadAloudText(
  plan: TripPlan,
  selected: Itinerary,
  cost: CostBreakdown,
  warnings: Warning[],
): string {
  const alias = plan.input.groupAlias || '우리 모둠';
  const remaining = cost.remainingPerPerson;
  const intro = `${alias} 여행 계획이에요. ${selected.label}, ${DAYS_SHORT_LABELS[plan.input.days]} 일정, ${plan.input.people}명, 1인 예산 ${formatWon(plan.input.budgetPerPerson)}이에요.`;
  const costText = `1인 예상 비용은 ${formatWon(cost.totalPerPerson)}이고, ${
    remaining >= 0 ? `예산보다 ${formatWon(remaining)} 남아요` : `예산보다 ${formatWon(-remaining)} 초과해요`
  }.`;
  const warningText =
    warnings.length === 0
      ? '걸리는 경고는 없어요.'
      : `확인할 점이 ${warnings.length}개 있어요. ${warnings
          .map((w) => `${WARNING_LABELS[w.id]}: ${w.message}`)
          .join(' ')}`;

  const dayTexts = selected.days.map((day) => {
    const reals = realStops(day);
    if (reals.length === 0) return `${day.day}일차 일정은 비어 있어요.`;
    const stops = reals
      .map((stop) => {
        const name = placePack.places.find((p) => p.id === stop.placeId)?.name ?? '알 수 없는 장소';
        return `${stop.arriveAt} ${name}, ${stop.stayMin}분`;
      })
      .join('. ');
    return `${day.day}일차 ${day.region}, ${formatTimeFromMin(getDayStartMin(day))} 시작. ${stops}.`;
  });

  return [intro, costText, warningText, ...dayTexts, '자세한 내용은 화면의 일정 목록과 경비표를 확인해 주세요.'].join(' ');
}

function formatTimeFromMin(min: number): string {
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
