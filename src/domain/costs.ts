import type { CostAssumptions, CostBreakdown, Itinerary, TripInput } from './types';

const FIVE_MAN = 50_000;
const TEN_MAN = 100_000;
const THIRTY_MAN = 300_000;
const FIFTY_MAN = 500_000;

export const ASSUMPTION_LIMITS: Record<keyof CostAssumptions, { min: number; max: number; label: string }> = {
  lunch: { min: 0, max: FIVE_MAN, label: '점심 식비' },
  dinner: { min: 0, max: FIVE_MAN, label: '저녁 식비' },
  snack: { min: 0, max: FIVE_MAN, label: '간식비' },
  transitPerRide: { min: 0, max: TEN_MAN, label: '대중교통 1회' },
  busPerDay: { min: 0, max: TEN_MAN, label: '버스 1일' },
  lodgingPerNight: { min: 0, max: THIRTY_MAN, label: '숙박 1인 1박' },
  contingencyPct: { min: 0, max: 30, label: '예비비 비율' },
  roundTripExtra: { min: 0, max: FIFTY_MAN, label: '왕복 교통비(1인)' },
};

export const ASSUMPTION_ORDER: (keyof CostAssumptions)[] = [
  'lunch',
  'dinner',
  'snack',
  'transitPerRide',
  'busPerDay',
  'lodgingPerNight',
  'contingencyPct',
  'roundTripExtra',
];

export function defaultAssumptions(): CostAssumptions {
  return {
    lunch: 10_000,
    dinner: 12_000,
    snack: 3_000,
    transitPerRide: 1_500,
    busPerDay: 15_000,
    lodgingPerNight: 50_000,
    contingencyPct: 10,
    roundTripExtra: 0,
  };
}

/** 모든 가정값은 0 이상의 정수이며 항목별 상한이 있다. */
export function validateAssumptions(a: CostAssumptions): string[] {
  const errors: string[] = [];
  for (const key of ASSUMPTION_ORDER) {
    const value = a[key];
    const { min, max, label } = ASSUMPTION_LIMITS[key];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      errors.push(`${label}은(는) ${min.toLocaleString('ko-KR')}~${max.toLocaleString('ko-KR')} 사이의 정수여야 합니다.`);
    }
  }
  return errors;
}

/** 하루에서 장소와 장소 사이의 이동 구간 수(첫 장소 제외). */
export function countLegsInDay(realStopCount: number): number {
  return Math.max(0, realStopCount - 1);
}

export function countTotalLegs(itinerary: Itinerary): number {
  let legs = 0;
  for (const day of itinerary.days) {
    const count = day.stops.filter((s) => !s.isMealBreak).length;
    legs += countLegsInDay(count);
  }
  return legs;
}

/**
 * 알뜰 도보 코스에서 도보 가정이지만 4km 초과로 대중교통 보정된 구간 수.
 * 요금 계산은 이 구간에만 대중교통 1회 요금을 넣는다.
 */
export function countAutoTransitLegs(itinerary: Itinerary): number {
  let legs = 0;
  for (const day of itinerary.days) {
    const real = day.stops.filter((s) => !s.isMealBreak);
    real.forEach((stop, i) => {
      if (i === 0) return;
      const usedTransit =
        stop.transferModeUsed === 'transit' || (stop.transferModeUsed === undefined && stop.transferKmFromPrev > 4);
      if (usedTransit) legs += 1;
    });
  }
  return legs;
}

export function isBudgetWalkAssumption(itinerary: Itinerary, input: TripInput): boolean {
  return itinerary.variant === 'budget' && input.transport === 'transit';
}

/**
 * 예상 경비(1인 기준)를 계산한다.
 * - 입장·체험비: 장소 costPerPerson 합(식사 휴식 제외)
 * - 식비: 점심 1회/일 + 간식 1회/일 + 저녁 (일수-1)회
 * - 지역 내 교통비: 대중교통은 구간×1회 요금, 도보 중심은 0, 버스는 1일 요금×일수
 *   알뜰 도보 코스(대중교통 입력)는 도보 가정, 4km 초과 보정 구간만 대중교통 요금
 * - 숙박비: (일수-1) × 1인 1박
 * - 예비비: 소계 × 비율(반올림)
 * - 왕복 교통비는 별도 입력값만 더한다(기본 0).
 */
export function computeCost(
  itinerary: Itinerary,
  input: TripInput,
  assumptions: CostAssumptions,
): CostBreakdown {
  let admission = 0;
  for (const day of itinerary.days) {
    for (const stop of day.stops) {
      if (stop.isMealBreak) continue;
      admission += stop.costPerPerson;
    }
  }

  const days = input.days;
  const meals = assumptions.lunch + assumptions.snack * days + assumptions.dinner * Math.max(0, days - 1);

  let localTransit = 0;
  if (input.transport === 'bus') {
    localTransit = assumptions.busPerDay * days;
  } else if (input.transport === 'transit') {
    if (itinerary.variant === 'budget') {
      localTransit = countAutoTransitLegs(itinerary) * assumptions.transitPerRide;
    } else {
      localTransit = countTotalLegs(itinerary) * assumptions.transitPerRide;
    }
  }

  const lodging = Math.max(0, days - 1) * assumptions.lodgingPerNight;
  const subtotal = admission + meals + localTransit + lodging;
  const contingency = Math.round((subtotal * assumptions.contingencyPct) / 100);
  const roundTripExtra = assumptions.roundTripExtra;
  const totalPerPerson = subtotal + contingency + roundTripExtra;
  const totalGroup = totalPerPerson * input.people;
  const remainingPerPerson = input.budgetPerPerson - totalPerPerson;

  return {
    admission,
    meals,
    localTransit,
    lodging,
    contingency,
    roundTripExtra,
    totalPerPerson,
    totalGroup,
    remainingPerPerson,
  };
}

/** 경비표에 쓰는 소계(예비비·왕복 제외). */
export function costSubtotal(cost: CostBreakdown): number {
  return cost.admission + cost.meals + cost.localTransit + cost.lodging;
}
