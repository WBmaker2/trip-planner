import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { transferEstimate } from '../../src/domain/geo';
import {
  DAY_LIMIT_MIN,
  DAY_START_MIN,
  FINAL_DAY_LIMIT_MIN,
  buildDayTimeline,
  dayEndMinute,
  effectiveTransferMode,
  formatTime,
  getDayTimeLimit,
  getDayEndLimitMin,
  getDayStartMin,
  isWalkAutoCorrected,
  orderPlacesForLunch,
  realStops,
} from '../../src/domain/timeline';
import type { Place } from '../../src/domain/types';
import { sampleInput, samplePlace } from './helpers';

const place = (id: string): Place => samplePlace(id);

describe('formatTime', () => {
  it('분을 HH:MM으로 바꾼다', () => {
    expect(formatTime(570)).toBe('09:30');
    expect(formatTime(18 * 60 + 30)).toBe('18:30');
    expect(formatTime(0)).toBe('00:00');
  });
});

describe('buildDayTimeline', () => {
  it('09:30에 시작하고 점심 60분을 넣으며 1일 여행은 18:30 이전에 끝난다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-02'), place('sample-capital-03')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');

    expect(day.day).toBe(1);
    expect(day.region).toBe('수도권');
    expect(day.stops[0].arriveAt).toBe('09:30');
    const meals = day.stops.filter((s) => s.isMealBreak);
    expect(meals).toHaveLength(1);
    expect(meals[0].stayMin).toBe(60);
    expect(realStops(day)).toHaveLength(3);
    expect(dayEndMinute(day)).toBeLessThanOrEqual(18 * 60 + 30);
    expect(day.activeMin).toBeLessThanOrEqual(DAY_LIMIT_MIN);
  });

  it('활동 시간은 체류+이동+점심의 합과 같다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-02'), place('sample-capital-03')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');
    const sum = day.stops.reduce((acc, stop) => acc + stop.stayMin + stop.transferMinFromPrev, 0);
    expect(day.activeMin).toBe(sum);
    expect(day.activeMin).toBe(dayEndMinute(day) - DAY_START_MIN);
  });

  it('장소 사이 이동은 transferEstimate 결과를 5분 단위로 기록한다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-02')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');
    const reals = realStops(day);
    const expected = transferEstimate(place('sample-capital-01'), place('sample-capital-02'), 'transit');
    expect(reals[0].transferMinFromPrev).toBe(0);
    expect(reals[0].transferKmFromPrev).toBe(0);
    expect(reals[1].transferMinFromPrev).toBe(expected.minutes);
    expect(reals[1].transferKmFromPrev).toBeCloseTo(expected.km, 10);
    expect(reals[1].transferModeUsed).toBe('transit');
    expect(reals[1].transferMinFromPrev % 5).toBe(0);
  });

  it('점심 시간대에 먹거리·시장 장소가 있으면 자유 점심을 따로 넣지 않는다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-04'), place('sample-capital-03')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');
    expect(day.stops.filter((s) => s.isMealBreak)).toHaveLength(0);
    const market = day.stops.find((s) => s.placeId === 'sample-capital-04');
    expect(market).toBeDefined();
    const [h, m] = market!.arriveAt.split(':').map(Number);
    expect(h * 60 + m).toBeGreaterThanOrEqual(11 * 60);
    expect(h * 60 + m).toBeLessThan(13 * 60 + 30);
  });

  it('먹거리 장소가 점심 시간대가 아니면 자유 점심을 넣는다', () => {
    const input = sampleInput();
    // 시장을 첫 장소로 두면 09:30 방문이라 점심으로 치지 않는다.
    const places = [place('sample-capital-04'), place('sample-capital-01'), place('sample-capital-02')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');
    expect(day.stops.filter((s) => s.isMealBreak)).toHaveLength(1);
  });

  it('점심 시간대여도 너무 늦게 도착하는 먹거리 장소 앞에는 자유 점심 60분을 넣는다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-03'), place('sample-capital-04')];
    const day = buildDayTimeline(places, input, 1, 'core', '수도권');
    const meals = day.stops.filter((s) => s.isMealBreak);
    expect(meals).toHaveLength(1);
    const mealIndex = day.stops.findIndex((s) => s.isMealBreak);
    const marketIndex = day.stops.findIndex((s) => s.placeId === 'sample-capital-04');
    expect(mealIndex).toBeLessThan(marketIndex);
    expect(meals[0].arriveAt).toBe('13:40');
  });

  it('사용자 시작 시각(startMin)을 넘기면 도착·점심·종료 시각이 그만큼 이동한다', () => {
    const input = sampleInput();
    const places = [place('sample-capital-01'), place('sample-capital-02')];
    const normal = buildDayTimeline(places, input, 1, 'core', '수도권');
    const late = buildDayTimeline(places, input, 1, 'core', '수도권', 11 * 60);
    expect(normal.startMin).toBeUndefined();
    expect(normal.stops[0].arriveAt).toBe('09:30');
    expect(late.startMin).toBe(660);
    expect(late.stops[0].arriveAt).toBe('11:00');
    expect(late.activeMin).toBe(normal.activeMin);
    expect(dayEndMinute(late)).toBe(11 * 60 + late.activeMin);
    expect(getDayStartMin(late)).toBe(660);
    expect(getDayStartMin(normal)).toBe(DAY_START_MIN);
  });

  it('종료 목표 시각은 1일·중간 날 18:30, 1박 이상 마지막 날 17:30이다', () => {
    expect(getDayEndLimitMin(sampleInput({ days: 1 }), 1)).toBe(18 * 60 + 30);
    expect(getDayEndLimitMin(sampleInput({ days: 2 }), 1)).toBe(18 * 60 + 30);
    expect(getDayEndLimitMin(sampleInput({ days: 2 }), 2)).toBe(17 * 60 + 30);
    expect(getDayEndLimitMin(sampleInput({ days: 3 }), 3)).toBe(17 * 60 + 30);
  });

  it('1박 2일 둘째 날은 17:30 이전 종료를 목표로 하는 시간 상한(8시간)을 쓴다', () => {
    const input = sampleInput({ days: 2 });
    expect(getDayTimeLimit(input, 1)).toBe(DAY_LIMIT_MIN);
    expect(getDayTimeLimit(input, 2)).toBe(FINAL_DAY_LIMIT_MIN);
    const day2 = buildDayTimeline(
      [place('sample-gangwon-01'), place('sample-gangwon-04')],
      input,
      2,
      'relaxed',
      '강원',
    );
    expect(day2.day).toBe(2);
    expect(day2.region).toBe('강원');
    expect(day2.stops[0].arriveAt).toBe('09:30');
    expect(dayEndMinute(day2)).toBeLessThanOrEqual(17 * 60 + 30);
  });

  it('장소가 없으면 빈 일정이다', () => {
    const day = buildDayTimeline([], sampleInput(), 1, 'core', '수도권');
    expect(day.stops).toEqual([]);
    expect(day.activeMin).toBe(0);
  });

  it('알뜰 도보 코스는 대중교통 입력에서도 도보를 가정하고, 4km 초과 구간만 대중교통으로 보정한다', () => {
    const input = sampleInput({ transport: 'transit' });
    expect(effectiveTransferMode(input, 'budget')).toBe('walk');
    expect(effectiveTransferMode(input, 'core')).toBe('transit');

    // 서울 역사관 → 인천 미술관: 약 40km라 도보 불가 → 대중교통 보정
    const farDay = buildDayTimeline(
      [place('sample-capital-01'), place('sample-capital-05')],
      input,
      1,
      'budget',
      '수도권',
    );
    const farStop = realStops(farDay)[1];
    expect(farStop.transferKmFromPrev).toBeGreaterThan(4);
    expect(farStop.transferModeUsed).toBe('transit');
    expect(isWalkAutoCorrected(farStop, input, 'budget')).toBe(true);

    // 시장 → 역사관: 약 1.5km라 도보 유지
    const nearDay = buildDayTimeline(
      [place('sample-capital-04'), place('sample-capital-01')],
      input,
      1,
      'budget',
      '수도권',
    );
    const nearStop = realStops(nearDay)[1];
    expect(nearStop.transferKmFromPrev).toBeLessThan(4);
    expect(nearStop.transferModeUsed).toBe('walk');
    expect(isWalkAutoCorrected(nearStop, input, 'budget')).toBe(false);
    expect(nearStop.transferMinFromPrev).toBeGreaterThanOrEqual(15);
  });
});

describe('orderPlacesForLunch', () => {
  it('먹거리·시장 장소를 두 번째 자리로 옮기고 원본은 바꾸지 않는다', () => {
    const places = [place('sample-capital-01'), place('sample-capital-02'), place('sample-capital-04')];
    const before = places.map((p) => p.id);
    const ordered = orderPlacesForLunch(places);
    expect(ordered.map((p) => p.id)).toEqual(['sample-capital-01', 'sample-capital-04', 'sample-capital-02']);
    expect(places.map((p) => p.id)).toEqual(before);
  });

  it('먹거리 장소가 없거나 한 곳뿐이면 그대로 둔다', () => {
    const places = [place('sample-capital-01'), place('sample-capital-02')];
    expect(orderPlacesForLunch(places).map((p) => p.id)).toEqual(places.map((p) => p.id));
    expect(orderPlacesForLunch([place('sample-capital-04')]).map((p) => p.id)).toEqual(['sample-capital-04']);
  });
});

describe('샘플 장소 팩 기본값', () => {
  it('모든 장소는 유효한 좌표를 가진다', () => {
    for (const p of placePack.places) {
      expect(Number.isFinite(p.lat)).toBe(true);
      expect(Number.isFinite(p.lng)).toBe(true);
    }
  });
});
