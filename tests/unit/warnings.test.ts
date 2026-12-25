import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { computeCost, defaultAssumptions } from '../../src/domain/costs';
import { computeWarnings, hasEmptyDay, summarizeWarnings } from '../../src/domain/warnings';
import { clone, makeDay, makeItinerary, makeMealStop, makeStop, sampleAssumptions, sampleInput } from './helpers';

function costFor(itinerary: ReturnType<typeof makeItinerary>, input = sampleInput(), assumptions = defaultAssumptions()) {
  return computeCost(itinerary, input, assumptions);
}

describe('computeWarnings', () => {
  it('예산과 정확히 같으면 경고하지 않고 1원 초과부터 over-budget 경고를 낸다', () => {
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01')])]);
    const assumptions = defaultAssumptions();
    const baseCost = costFor(itinerary, sampleInput(), assumptions);
    // 입장 3,000 + 식비 13,000 + 예비 1,600 = 17,600
    const exact = sampleInput({ budgetPerPerson: baseCost.totalPerPerson });
    expect(computeWarnings(itinerary, exact, baseCost, assumptions, placePack).some((w) => w.id === 'over-budget')).toBe(false);

    const overCost = costFor(itinerary, sampleInput({ budgetPerPerson: baseCost.totalPerPerson - 1 }), assumptions);
    const warnings = computeWarnings(
      itinerary,
      sampleInput({ budgetPerPerson: baseCost.totalPerPerson - 1 }),
      overCost,
      assumptions,
      placePack,
    );
    const over = warnings.find((w) => w.id === 'over-budget');
    expect(over).toBeDefined();
    expect(over!.message).toContain('1원 초과');
    expect(over!.message).toContain('예산보다');
  });

  it('하루 활동이 정확히 9시간이면 경고하지 않고 9시간을 넘으면 long-day를 낸다', () => {
    const input = sampleInput();
    const assumptions = defaultAssumptions();
    const atLimit = makeItinerary([makeDay(1, [makeStop('sample-capital-01')], '수도권', 540)]);
    expect(
      computeWarnings(atLimit, input, costFor(atLimit, input, assumptions), assumptions, placePack).some(
        (w) => w.id === 'long-day',
      ),
    ).toBe(false);

    const over = makeItinerary([makeDay(1, [makeStop('sample-capital-01')], '수도권', 541)]);
    const warnings = computeWarnings(over, input, costFor(over, input, assumptions), assumptions, placePack);
    const longDay = warnings.find((w) => w.id === 'long-day');
    expect(longDay).toBeDefined();
    expect(longDay!.day).toBe(1);
    expect(longDay!.message).toContain('9시간');
  });

  it('단일 구간 이동이 60분이면 경고하지 않고 61분부터 long-transfer를 낸다', () => {
    const input = sampleInput();
    const assumptions = defaultAssumptions();
    const atLimit = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeStop('sample-capital-02', { id: 'd1-b', transferMinFromPrev: 60, transferKmFromPrev: 20 }),
      ]),
    ]);
    expect(
      computeWarnings(atLimit, input, costFor(atLimit, input, assumptions), assumptions, placePack).some(
        (w) => w.id === 'long-transfer',
      ),
    ).toBe(false);

    const over = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeStop('sample-capital-02', { id: 'd1-b', transferMinFromPrev: 61, transferKmFromPrev: 20 }),
      ]),
    ]);
    const warnings = computeWarnings(over, input, costFor(over, input, assumptions), assumptions, placePack);
    const longTransfer = warnings.find((w) => w.id === 'long-transfer');
    expect(longTransfer).toBeDefined();
    expect(longTransfer!.stopId).toBe('d1-b');
    expect(longTransfer!.day).toBe(1);
    expect(longTransfer!.message).toContain('예시 역사관 (서울)');
    expect(longTransfer!.message).toContain('예시 공원 산책길 (서울)');
    expect(longTransfer!.message).toContain('61분');
  });

  it('식사 휴식 뒤 장소의 이동은 직전 실제 장소 이름으로 경고를 만든다', () => {
    const input = sampleInput();
    const assumptions = defaultAssumptions();
    const itinerary = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01'),
        makeMealStop('12:00'),
        makeStop('sample-capital-03', { id: 'd1-c', transferMinFromPrev: 75, transferKmFromPrev: 25 }),
      ]),
    ]);
    const warnings = computeWarnings(itinerary, input, costFor(itinerary, input, assumptions), assumptions, placePack);
    const lt = warnings.find((w) => w.id === 'long-transfer');
    expect(lt?.message).toContain('예시 역사관 (서울)→예시 과학관 (서울)');
  });

  it('우천 실내 우선일 때 실외 체류 분이 실내보다 많을 때만 rain-outdoor를 낸다', () => {
    const assumptions = defaultAssumptions();
    const input = sampleInput({ rainIndoor: true, budgetPerPerson: 500000 });
    const indoorShort = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01', { stayMin: 60 }), // 실내 60
        makeStop('sample-capital-02', { id: 'd1-p', stayMin: 90 }), // 실외 90
      ]),
    ]);
    const warn = computeWarnings(indoorShort, input, costFor(indoorShort, input, assumptions), assumptions, placePack);
    expect(warn.some((w) => w.id === 'rain-outdoor')).toBe(true);

    const equal = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01', { stayMin: 90 }),
        makeStop('sample-capital-02', { id: 'd1-p', stayMin: 90 }),
      ]),
    ]);
    expect(
      computeWarnings(equal, input, costFor(equal, input, assumptions), assumptions, placePack).some(
        (w) => w.id === 'rain-outdoor',
      ),
    ).toBe(false);

    const indoorMore = makeItinerary([
      makeDay(1, [
        makeStop('sample-capital-01', { stayMin: 120 }),
        makeStop('sample-capital-02', { id: 'd1-p', stayMin: 60 }),
      ]),
    ]);
    expect(
      computeWarnings(indoorMore, input, costFor(indoorMore, input, assumptions), assumptions, placePack).some(
        (w) => w.id === 'rain-outdoor',
      ),
    ).toBe(false);

    // 우천 실내 우선이 꺼져 있으면 실외가 더 많아도 경고하지 않는다.
    const dryInput = { ...input, rainIndoor: false };
    expect(
      computeWarnings(indoorShort, dryInput, costFor(indoorShort, dryInput, assumptions), assumptions, placePack).some(
        (w) => w.id === 'rain-outdoor',
      ),
    ).toBe(false);
  });

  it('하루 5곳이면 too-many-stops, 4곳이면 경고하지 않는다', () => {
    const input = sampleInput({ budgetPerPerson: 500000 });
    const assumptions = defaultAssumptions();
    const four = makeItinerary([
      makeDay(1, [1, 2, 3, 4].map((n) => makeStop('sample-capital-01', { id: `s${n}`, placeId: 'sample-capital-02' }))),
    ]);
    expect(
      computeWarnings(four, input, costFor(four, input, assumptions), assumptions, placePack).some(
        (w) => w.id === 'too-many-stops',
      ),
    ).toBe(false);

    const five = makeItinerary([
      makeDay(1, [1, 2, 3, 4, 5].map((n) => makeStop('sample-capital-01', { id: `s${n}`, placeId: 'sample-capital-02' }))),
    ]);
    const warnings = computeWarnings(five, input, costFor(five, input, assumptions), assumptions, placePack);
    const tooMany = warnings.find((w) => w.id === 'too-many-stops');
    expect(tooMany).toBeDefined();
    expect(tooMany!.day).toBe(1);
  });

  it('하루가 비면 empty-day 경고를 내고 인쇄 차단 여부를 알려 준다', () => {
    const input = sampleInput({ days: 2, budgetPerPerson: 500000 });
    const assumptions = defaultAssumptions();
    const itinerary = makeItinerary([
      makeDay(1, [makeStop('sample-capital-01')]),
      makeDay(2, [], '강원'),
    ]);
    const warnings = computeWarnings(itinerary, input, costFor(itinerary, input, assumptions), assumptions, placePack);
    const empty = warnings.find((w) => w.id === 'empty-day');
    expect(empty).toBeDefined();
    expect(empty!.day).toBe(2);
    expect(hasEmptyDay(warnings)).toBe(true);
    expect(hasEmptyDay([])).toBe(false);
  });

  it('1박 이상인데 숙박 가정값이 0원이면 lodging-zero를 낸다', () => {
    const itinerary = makeItinerary([
      makeDay(1, [makeStop('sample-capital-01')]),
      makeDay(2, [makeStop('sample-capital-03')]),
    ]);
    const twoDay = sampleInput({ days: 2, budgetPerPerson: 500000 });
    const zeroLodging = sampleAssumptions({ lodgingPerNight: 0 });
    const warnings = computeWarnings(
      itinerary,
      twoDay,
      computeCost(itinerary, twoDay, zeroLodging),
      zeroLodging,
      placePack,
    );
    expect(warnings.some((w) => w.id === 'lodging-zero')).toBe(true);

    const normal = defaultAssumptions();
    expect(
      computeWarnings(itinerary, twoDay, computeCost(itinerary, twoDay, normal), normal, placePack).some(
        (w) => w.id === 'lodging-zero',
      ),
    ).toBe(false);

    const oneDay = sampleInput({ days: 1, budgetPerPerson: 500000 });
    const oneDayItinerary = clone(itinerary);
    oneDayItinerary.days = [oneDayItinerary.days[0]];
    expect(
      computeWarnings(
        oneDayItinerary,
        oneDay,
        computeCost(oneDayItinerary, oneDay, zeroLodging),
        zeroLodging,
        placePack,
      ).some((w) => w.id === 'lodging-zero'),
    ).toBe(false);
  });

  it('경고는 조건이 사라지면 자동으로 사라진다 (숙박 가정값 복구)', () => {
    const itinerary = makeItinerary([
      makeDay(1, [makeStop('sample-capital-01')]),
      makeDay(2, [makeStop('sample-capital-03')]),
    ]);
    const input = sampleInput({ days: 2, budgetPerPerson: 500000 });
    const broken = sampleAssumptions({ lodgingPerNight: 0 });
    expect(
      computeWarnings(itinerary, input, computeCost(itinerary, input, broken), broken, placePack).some(
        (w) => w.id === 'lodging-zero',
      ),
    ).toBe(true);
    const fixed = sampleAssumptions({ lodgingPerNight: 50000 });
    expect(
      computeWarnings(itinerary, input, computeCost(itinerary, input, fixed), fixed, placePack).some(
        (w) => w.id === 'lodging-zero',
      ),
    ).toBe(false);
  });

  it('늦게 시작해 종료 목표 시각(1일 18:30)을 넘으면 late-end 경고를 낸다', () => {
    const input = sampleInput();
    const assumptions = defaultAssumptions();
    // 11:00 시작 + 활동 480분 = 19:00 종료 (9시간 이하라 long-day는 아님)
    const late = makeItinerary([{ ...makeDay(1, [makeStop('sample-capital-01')], '수도권', 480), startMin: 660 }]);
    const warnings = computeWarnings(late, input, costFor(late, input, assumptions), assumptions, placePack);
    const lateEnd = warnings.find((w) => w.id === 'late-end');
    expect(lateEnd).toBeDefined();
    expect(lateEnd!.day).toBe(1);
    expect(lateEnd!.message).toContain('18:30');
    expect(warnings.some((w) => w.id === 'long-day')).toBe(false);
  });

  it('기본 09:30 시작으로 18:30에 끝나면 late-end 경고가 없다', () => {
    const input = sampleInput();
    const assumptions = defaultAssumptions();
    const atLimit = makeItinerary([makeDay(1, [makeStop('sample-capital-01')], '수도권', 540)]);
    const warnings = computeWarnings(atLimit, input, costFor(atLimit, input, assumptions), assumptions, placePack);
    expect(warnings.some((w) => w.id === 'late-end')).toBe(false);
  });

  it('1박 2일 마지막 날은 17:30 이후 종료 시 late-end, 첫째 날은 18:30 기준을 쓴다', () => {
    const input = sampleInput({ days: 2, budgetPerPerson: 500000 });
    const assumptions = defaultAssumptions();
    // 두 날 모두 10:00 시작 + 480분 = 18:00 종료
    const itinerary = makeItinerary([
      { ...makeDay(1, [makeStop('sample-capital-01')], '수도권', 480), startMin: 600 },
      { ...makeDay(2, [makeStop('sample-capital-03')], '수도권', 480), startMin: 600 },
    ]);
    const warnings = computeWarnings(itinerary, input, costFor(itinerary, input, assumptions), assumptions, placePack);
    const lateEnds = warnings.filter((w) => w.id === 'late-end');
    expect(lateEnds).toHaveLength(1);
    expect(lateEnds[0].day).toBe(2);
    expect(lateEnds[0].message).toContain('17:30');
  });

  it('summarizeWarnings는 라벨 요약을 만든다', () => {
    expect(summarizeWarnings([])).toBe('경고 없음');
    const itinerary = makeItinerary([makeDay(1, [])]);
    const input = sampleInput({ budgetPerPerson: 1 });
    const assumptions = defaultAssumptions();
    const warnings = computeWarnings(itinerary, input, costFor(itinerary, input, assumptions), assumptions, placePack);
    expect(summarizeWarnings(warnings)).toContain('빈 일정');
    expect(summarizeWarnings(warnings)).toContain('예산 초과');
  });
});
