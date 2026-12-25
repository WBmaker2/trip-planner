import type {
  CostAssumptions,
  CostBreakdown,
  Itinerary,
  Place,
  PlacePack,
  TripInput,
  Warning,
  WarningId,
} from './types';
import { formatWon } from './format';
import { DAY_LIMIT_MIN, FINAL_DAY_END_TARGET_MIN, dayEndMinute, getDayEndLimitMin } from './timeline';
import { getPlaceById } from './places';

export const WARNING_LABELS: Record<WarningId, string> = {
  'over-budget': '예산 초과',
  'long-day': '긴 일정',
  'late-end': '늦은 종료',
  'long-transfer': '긴 이동',
  'rain-outdoor': '우천 시 실외',
  'too-many-stops': '장소 과다',
  'empty-day': '빈 일정',
  'lodging-zero': '숙박비 0원',
};

export const WARNING_SEVERITY: Record<WarningId, 'danger' | 'caution'> = {
  'over-budget': 'danger',
  'empty-day': 'danger',
  'long-day': 'caution',
  'late-end': 'caution',
  'long-transfer': 'caution',
  'rain-outdoor': 'caution',
  'too-many-stops': 'caution',
  'lodging-zero': 'caution',
};

/**
 * 설계 문서 §4.6 경고 규칙. 경고는 학생이 지울 수 없고, 실제 값이 조건을 만족하면 자동으로 사라진다.
 * - over-budget: 1인 예상 총액 > 1인당 예산
 * - long-day: 하루 활동(체류+이동+점심) > 9시간(540분)
 * - long-transfer: 단일 구간 이동 어림치 > 60분
 * - rain-outdoor: 우천 실내 우선 && 실외 체류 분 > 실내 체류 분
 * - too-many-stops: 하루 4곳 초과
 * - empty-day: 하루 0곳
 * - lodging-zero: 1박 이상인데 숙박 가정값 0원
 */
export function computeWarnings(
  itinerary: Itinerary,
  input: TripInput,
  cost: CostBreakdown,
  assumptions: CostAssumptions,
  pack?: PlacePack,
): Warning[] {
  const warnings: Warning[] = [];
  const lookup = (placeId: string): Place | undefined => (pack ? getPlaceById(pack, placeId) : undefined);

  if (cost.totalPerPerson > input.budgetPerPerson) {
    const over = cost.totalPerPerson - input.budgetPerPerson;
    warnings.push({
      id: 'over-budget',
      message: `예산보다 ${formatWon(over)} 초과했어요. 장소를 바꾸거나 식비 가정을 조정해 보세요.`,
    });
  }

  if (input.days > 1 && assumptions.lodgingPerNight === 0) {
    warnings.push({
      id: 'lodging-zero',
      message: '숙박비 가정이 0원이에요. 숙소 정보를 확인해 주세요.',
    });
  }

  let indoorMin = 0;
  let outdoorMin = 0;

  for (const day of itinerary.days) {
    const real = day.stops.filter((s) => !s.isMealBreak);

    if (real.length === 0) {
      warnings.push({
        id: 'empty-day',
        day: day.day,
        message: '이 날 일정이 비어 있어요. 장소를 추가해 주세요.',
      });
    }

    if (real.length > 4) {
      warnings.push({
        id: 'too-many-stops',
        day: day.day,
        message: '하루 4곳을 넘으면 이동이 많아져요.',
      });
    }

    if (day.activeMin > DAY_LIMIT_MIN) {
      warnings.push({
        id: 'long-day',
        day: day.day,
        message: '이 날 일정이 9시간을 넘어요. 장소를 하나 줄여 보세요.',
      });
    }

    // 하루 시작 시각을 늦추거나 장소가 많아 종료 목표 시각을 넘으면 알린다.
    // (기본 09:30 시작·생성 상한에서는 이 경고가 생기지 않는다.)
    const endLimit = getDayEndLimitMin(input, day.day);
    if (day.stops.length > 0 && dayEndMinute(day) > endLimit) {
      const limitLabel = endLimit === FINAL_DAY_END_TARGET_MIN ? '17:30' : '18:30';
      warnings.push({
        id: 'late-end',
        day: day.day,
        message: `이 날 일정이 ${limitLabel} 이후에 끝나요. 시작 시각을 앞당기거나 장소를 줄여 보세요.`,
      });
    }

    let prevPlace: Place | null = null;
    for (const stop of day.stops) {
      if (stop.isMealBreak) continue;
      const place = lookup(stop.placeId);
      if (place) {
        if (place.indoor) indoorMin += stop.stayMin;
        else outdoorMin += stop.stayMin;
      }
      if (prevPlace && stop.transferMinFromPrev > 60) {
        const fromName = prevPlace.name;
        const toName = place?.name ?? '다음 장소';
        warnings.push({
          id: 'long-transfer',
          day: day.day,
          stopId: stop.id,
          message: `${fromName}→${toName} 이동이 약 ${stop.transferMinFromPrev}분으로 길어요. 가까운 장소로 바꿔 보세요.`,
        });
      }
      if (place) prevPlace = place;
    }
  }

  if (input.rainIndoor && outdoorMin > indoorMin) {
    warnings.push({
      id: 'rain-outdoor',
      message: '우천 시 실외 장소가 더 많아요. 실내 장소를 추가해 보세요.',
    });
  }

  return warnings;
}

export function hasEmptyDay(warnings: Warning[]): boolean {
  return warnings.some((w) => w.id === 'empty-day');
}

/** 디버그·테스트용으로 경고 요약 문장을 만든다. */
export function summarizeWarnings(warnings: Warning[]): string {
  if (warnings.length === 0) return '경고 없음';
  return warnings.map((w) => WARNING_LABELS[w.id]).join(', ');
}
