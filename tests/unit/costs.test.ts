import { describe, expect, it } from 'vitest';
import {
  ASSUMPTION_LIMITS,
  computeCost,
  costSubtotal,
  countAutoTransitLegs,
  countTotalLegs,
  defaultAssumptions,
  validateAssumptions,
} from '../../src/domain/costs';
import { generateCandidates } from '../../src/domain/recommend';
import { placePack } from '../../src/data/place-pack';
import {
  clone,
  makeDay,
  makeItinerary,
  makeMealStop,
  makeStop,
  sampleAssumptions,
  sampleInput,
} from './helpers';

describe('defaultAssumptions', () => {
  it('설계 문서의 기본 가정값을 쓴다', () => {
    expect(defaultAssumptions()).toEqual({
      lunch: 10000,
      dinner: 12000,
      snack: 3000,
      transitPerRide: 1500,
      busPerDay: 15000,
      lodgingPerNight: 50000,
      contingencyPct: 10,
      roundTripExtra: 0,
    });
  });
});

describe('validateAssumptions', () => {
  it('기본값은 통과한다', () => {
    expect(validateAssumptions(defaultAssumptions())).toEqual([]);
  });

  it('음수·소수·상한 초과를 거부한다', () => {
    const base = defaultAssumptions();
    expect(validateAssumptions({ ...base, lunch: -1 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, lunch: 1000.5 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, lunch: 50001 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, transitPerRide: 100001 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, lodgingPerNight: 300001 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, contingencyPct: 31 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, contingencyPct: -1 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, roundTripExtra: -1 }).length).toBeGreaterThan(0);
    expect(validateAssumptions({ ...base, roundTripExtra: 500001 }).length).toBeGreaterThan(0);
  });

  it('경계값은 통과한다', () => {
    const boundary = {
      lunch: 50000,
      dinner: 50000,
      snack: 50000,
      transitPerRide: 100000,
      busPerDay: 100000,
      lodgingPerNight: 300000,
      contingencyPct: 30,
      roundTripExtra: 500000,
    };
    expect(validateAssumptions(boundary)).toEqual([]);
    expect(validateAssumptions({ ...defaultAssumptions(), contingencyPct: 0 })).toEqual([]);
    expect(ASSUMPTION_LIMITS.contingencyPct.max).toBe(30);
  });

  it('여러 항목이 잘못되면 오류를 모두 모은다', () => {
    const errors = validateAssumptions({ ...defaultAssumptions(), lunch: -1, dinner: 999999 });
    expect(errors).toHaveLength(2);
  });
});

describe('computeCost', () => {
  it('1일 수도권 대중교통: 입장·식비·교통·예비비를 계산한다', () => {
    // 2곳(역사관 3,000원 + 공원 0원), 구간 1개, 점심+간식, 숙박 없음
    const itinerary = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeStop('sample-capital-02', { transferMinFromPrev: 20, transferKmFromPrev: 5 }),
      ]),
    ]);
    const input = sampleInput();
    const cost = computeCost(itinerary, input, defaultAssumptions());
    expect(cost.admission).toBe(3000);
    expect(cost.meals).toBe(13000); // 점심 10,000 + 간식 3,000 (1일, 저녁 없음)
    expect(cost.localTransit).toBe(1500); // 1구간 × 1,500
    expect(cost.lodging).toBe(0);
    expect(cost.contingency).toBe(1750); // (3,000+13,000+1,500)의 10%
    expect(cost.roundTripExtra).toBe(0);
    expect(cost.totalPerPerson).toBe(19250);
    expect(cost.totalGroup).toBe(77000);
    expect(cost.remainingPerPerson).toBe(10750);
    expect(costSubtotal(cost)).toBe(17500);
  });

  it('1박 2일: 식비·숙박비·교통 구간·인원 곱을 계산한다', () => {
    const itinerary = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeStop('sample-capital-02', { transferMinFromPrev: 20, transferKmFromPrev: 5 }),
      ]),
      makeDay(2, [makeStop('sample-capital-03')], '수도권'),
    ]);
    const input = sampleInput({ days: 2, people: 5, budgetPerPerson: 120000 });
    const cost = computeCost(itinerary, input, defaultAssumptions());
    expect(cost.admission).toBe(3000 + 5000);
    expect(cost.meals).toBe(28000); // 10,000 + 3,000×2 + 12,000×1
    expect(cost.localTransit).toBe(1500); // 총 구간 1개
    expect(cost.lodging).toBe(50000);
    expect(cost.contingency).toBe(8750); // 87,500의 10%
    expect(cost.totalPerPerson).toBe(96250);
    expect(cost.totalGroup).toBe(481250);
    expect(cost.remainingPerPerson).toBe(23750);
  });

  it('식사 휴식 stop은 입장·체험비에 넣지 않는다', () => {
    const itinerary = makeItinerary([
      makeDay(1, [makeStop('sample-capital-01'), makeMealStop('12:00'), makeStop('sample-capital-02')]),
    ]);
    const cost = computeCost(itinerary, sampleInput(), defaultAssumptions());
    expect(cost.admission).toBe(3000);
  });

  it('왕복 교통비는 예비비 계산 전 소계에 넣지 않고 합계에만 더한다', () => {
    const itinerary = makeItinerary([
      makeDay(1, [makeStop('sample-capital-01'), makeStop('sample-capital-02', { transferMinFromPrev: 20, transferKmFromPrev: 5 })]),
    ]);
    const withExtra = computeCost(itinerary, sampleInput(), defaultAssumptions());
    const extra = computeCost(itinerary, sampleInput(), sampleAssumptions({ roundTripExtra: 20000 }));
    expect(extra.contingency).toBe(withExtra.contingency);
    expect(extra.totalPerPerson).toBe(withExtra.totalPerPerson + 20000);
    expect(extra.roundTripExtra).toBe(20000);
    expect(extra.remainingPerPerson).toBe(withExtra.remainingPerPerson - 20000);
  });

  it('가정값 변경이 바로 반영된다', () => {
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01')])]);
    const cost = computeCost(
      itinerary,
      sampleInput(),
      sampleAssumptions({ lunch: 12000, snack: 0, contingencyPct: 0, lodgingPerNight: 0 }),
    );
    expect(cost.meals).toBe(12000);
    expect(cost.contingency).toBe(0);
    expect(cost.totalPerPerson).toBe(3000 + 12000);
  });

  it('예산을 넘으면 remainingPerPerson이 음수다', () => {
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01')])]);
    const cost = computeCost(itinerary, sampleInput({ budgetPerPerson: 10000 }), defaultAssumptions());
    expect(cost.remainingPerPerson).toBeLessThan(0);
    expect(cost.remainingPerPerson).toBe(10000 - cost.totalPerPerson);
  });

  it('장소가 없는 빈 일정도 식비·숙박·교통 가정은 계산한다', () => {
    const itinerary = makeItinerary([makeDay(1, []), makeDay(2, [])]);
    const cost = computeCost(itinerary, sampleInput({ days: 2, transport: 'bus' }), defaultAssumptions());
    expect(cost.admission).toBe(0);
    expect(cost.localTransit).toBe(30000); // 버스 1일 15,000 × 2일
    expect(cost.meals).toBe(28000);
    expect(cost.lodging).toBe(50000);
    expect(cost.contingency).toBe(Math.round((0 + 28000 + 30000 + 50000) * 0.1));
  });

  it('도보 중심 입력은 지역 내 교통비가 0원이다', () => {
    const itinerary = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeStop('sample-capital-02', { transferMinFromPrev: 100, transferKmFromPrev: 8, transferModeUsed: 'transit' }),
      ]),
    ]);
    const cost = computeCost(itinerary, sampleInput({ transport: 'walk' }), defaultAssumptions());
    expect(cost.localTransit).toBe(0);
  });

  it('알뜰 도보 코스(대중교통 입력)는 4km 초과 보정 구간만 교통비를 낸다', () => {
    const itinerary = makeItinerary(
      [
        makeDay(1, [
          makeStop('sample-capital-01'),
          makeStop('sample-capital-02', { transferMinFromPrev: 25, transferKmFromPrev: 2.5, transferModeUsed: 'walk' }),
          makeStop('sample-capital-03', { transferMinFromPrev: 35, transferKmFromPrev: 6.5, transferModeUsed: 'transit' }),
        ]),
      ],
      'budget',
    );
    expect(countTotalLegs(itinerary)).toBe(2);
    expect(countAutoTransitLegs(itinerary)).toBe(1);
    const cost = computeCost(itinerary, sampleInput({ transport: 'transit' }), defaultAssumptions());
    expect(cost.localTransit).toBe(1500);
  });

  it('샘플 추천의 알뜰 도보 코스는 핵심 알찬 코스보다 1인 예상 비용이 낮다', () => {
    const input = sampleInput();
    const candidates = generateCandidates(input, placePack, 0);
    const core = candidates.find((c) => c.variant === 'core')!;
    const budget = candidates.find((c) => c.variant === 'budget')!;
    const coreCost = computeCost(core, input, defaultAssumptions());
    const budgetCost = computeCost(budget, input, defaultAssumptions());
    expect(budgetCost.totalPerPerson).toBeLessThan(coreCost.totalPerPerson);
    // 알뜰 도보: 무료 공원 + 무료 시장 + 3,000원 역사관, 4km 초과 1구간만 대중교통
    expect(budgetCost.admission).toBe(3000);
    expect(budgetCost.localTransit).toBe(1500);
    expect(budgetCost.totalPerPerson).toBe(19250);
    expect(clone(budgetCost)).toEqual(budgetCost);
  });
});
