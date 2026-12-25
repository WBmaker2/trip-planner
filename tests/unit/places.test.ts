import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { filterPlaces, getReplacementOptions, getUsedSources, validatePlacePack } from '../../src/domain/places';
import { clone, makePlan, sampleInput, samplePlace } from './helpers';

describe('validatePlacePack', () => {
  it('번들된 예시 팩 12곳은 모든 검증을 통과한다', () => {
    const result = validatePlacePack(placePack);
    expect(result).toEqual({ ok: true, errors: [] });
    expect(placePack.places).toHaveLength(12);
    expect(placePack.isSample).toBe(true);
    for (const place of placePack.places) expect(place.name).toContain('예시');
  });

  it('장소 ID가 중복되면 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { id: string }[] };
    raw.places[1].id = raw.places[0].id;
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('중복'))).toBe(true);
  });

  it('권역 6종이 regionAdjacency에 없으면 거부한다', () => {
    const raw = clone(placePack) as unknown as { regionAdjacency: Record<string, string[]> };
    delete raw.regionAdjacency['제주'];
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('제주'))).toBe(true);
  });

  it('허용되지 않은 태그를 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { tags: string[] }[] };
    raw.places[0].tags = ['역사·문화', '우주여행'];
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('태그'))).toBe(true);
  });

  it('대한민국 범위를 벗어난 좌표를 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { lat: number }[] };
    raw.places[0].lat = 45.0;
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('좌표'))).toBe(true);
  });

  it('출처가 없는 sourceId를 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { sourceId: string }[] };
    raw.places[0].sourceId = 'missing-source';
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('sourceId'))).toBe(true);
  });

  it('실데이터 팩에서 https가 아닌 출처 URL을 거부한다', () => {
    const raw = clone(placePack) as unknown as { isSample: boolean; sources: { url: string }[] };
    raw.isSample = false;
    raw.sources[0].url = '';
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('https://'))).toBe(true);
  });

  it('실데이터 팩에서는 예시 이름 규칙을 적용하지 않는다', () => {
    const raw = clone(placePack) as unknown as {
      isSample: boolean;
      sources: { url: string }[];
      places: { name: string }[];
    };
    raw.isSample = false;
    raw.sources[0].url = 'https://example.org/source';
    raw.places.forEach((p, i) => {
      p.name = `검증 장소 ${i + 1}`;
    });
    expect(validatePlacePack(raw).ok).toBe(true);
  });

  it('예시 팩인데 장소 이름에 "예시"가 없으면 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { name: string }[] };
    raw.places[0].name = '서울 역사관';
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('예시'))).toBe(true);
  });

  it('체류 시간이 15분 단위가 아니거나 범위를 벗어나면 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { durationMin: number }[] };
    raw.places[0].durationMin = 100;
    expect(validatePlacePack(raw).ok).toBe(false);
    raw.places[0].durationMin = 255;
    expect(validatePlacePack(raw).ok).toBe(false);
  });

  it('요금이 음수이거나 정수가 아니면 거부한다', () => {
    const raw = clone(placePack) as unknown as { places: { costPerPerson: number }[] };
    raw.places[0].costPerPerson = -1;
    expect(validatePlacePack(raw).ok).toBe(false);
    raw.places[0].costPerPerson = 3000.5;
    expect(validatePlacePack(raw).ok).toBe(false);
    raw.places[0].costPerPerson = 100001;
    expect(validatePlacePack(raw).ok).toBe(false);
  });

  it('운영 시간·휴관일·예약 필요 선택 필드를 검증한다', () => {
    expect(placePack.places.every((p) => typeof p.openingHours === 'string' && typeof p.closedDays === 'string' && typeof p.reservationRequired === 'boolean')).toBe(true);
    const longHours = clone(placePack) as unknown as { places: Record<string, unknown>[] };
    longHours.places[0].openingHours = '가'.repeat(61);
    expect(validatePlacePack(longHours).ok).toBe(false);
    const badClosed = clone(placePack) as unknown as { places: Record<string, unknown>[] };
    badClosed.places[0].closedDays = '';
    expect(validatePlacePack(badClosed).ok).toBe(false);
    const badReservation = clone(placePack) as unknown as { places: Record<string, unknown>[] };
    badReservation.places[0].reservationRequired = 'yes';
    expect(validatePlacePack(badReservation).ok).toBe(false);
  });

  it('이름·설명 길이 제한을 확인한다', () => {
    const raw = clone(placePack) as unknown as { places: { name: string; description: string }[] };
    raw.places[0].name = `예시 ${'가'.repeat(45)}`;
    raw.places[0].description = '가'.repeat(121);
    const result = validatePlacePack(raw);
    expect(result.ok).toBe(false);
    expect(result.errors.some((e) => e.includes('name'))).toBe(true);
    expect(result.errors.some((e) => e.includes('description'))).toBe(true);
  });
});

describe('filterPlaces', () => {
  it('권역·태그·실내/실외·무료·검색어·제외 ID를 조합한다', () => {
    expect(filterPlaces(placePack)).toHaveLength(12);
    expect(filterPlaces(placePack, { region: '강원' })).toHaveLength(4);
    expect(filterPlaces(placePack, { region: '제주' })).toHaveLength(0);
    expect(filterPlaces(placePack, { indoor: 'indoor' }).every((p) => p.indoor)).toBe(true);
    expect(filterPlaces(placePack, { indoor: 'outdoor' }).every((p) => !p.indoor)).toBe(true);
    expect(filterPlaces(placePack, { freeOnly: true }).every((p) => p.costPerPerson === 0)).toBe(true);
    expect(filterPlaces(placePack, { tag: '먹거리·시장' }).every((p) => p.tags.includes('먹거리·시장'))).toBe(true);
    expect(filterPlaces(placePack, { query: '시장' }).length).toBeGreaterThan(0);
    expect(filterPlaces(placePack, { query: '없는검색어xyz' })).toHaveLength(0);
    expect(filterPlaces(placePack, { excludeIds: ['sample-capital-01'] }).some((p) => p.id === 'sample-capital-01')).toBe(false);
    expect(filterPlaces(placePack, { region: '수도권', indoor: 'outdoor', freeOnly: true })).toHaveLength(1);
  });
});

describe('getReplacementOptions', () => {
  it('같은 날·같은 권역의 다른 장소만 최대 5곳 돌려주고 현재 위치 이동 어림치를 붙인다', () => {
    const plan = makePlan(sampleInput(), { variant: 'core' });
    const day = plan.selected!.days[0];
    const reals = day.stops.filter((s) => !s.isMealBreak);
    const target = reals[1];
    const options = getReplacementOptions(placePack, plan, 1, target.id, 5);
    expect(options.length).toBeGreaterThan(0);
    expect(options.length).toBeLessThanOrEqual(5);
    const usedToday = new Set(reals.map((s) => s.placeId));
    for (const option of options) {
      expect(option.place.region).toBe('수도권');
      expect(usedToday.has(option.place.id)).toBe(false);
      expect(option.place.id).not.toBe(target.placeId);
      expect(option.anchorRelation).toBe('prev');
      expect(option.anchorName).toBe(samplePlace(reals[0].placeId).name);
      expect(option.transferMin).toBeGreaterThanOrEqual(0);
      expect(option.transferMin % 5).toBe(0);
    }
  });

  it('첫 장소는 다음 장소를 기준으로, 유일한 장소는 기준 없음으로 표시한다', () => {
    const plan = makePlan(sampleInput(), { variant: 'core' });
    const reals = plan.selected!.days[0].stops.filter((s) => !s.isMealBreak);
    const first = getReplacementOptions(placePack, plan, 1, reals[0].id, 5);
    expect(first[0]?.anchorRelation).toBe('next');
    expect(first[0]?.anchorName).toBe(samplePlace(reals[1].placeId).name);
  });

  it('장소가 하나뿐인 날은 기준 없음(none)이다', () => {
    const plan = makePlan(sampleInput({ styles: ['역사·문화'], budgetPerPerson: 10000 }), { variant: 'relaxed' });
    // 직접 한 곳짜리 계획을 만든다.
    plan.selected!.days[0].stops = plan.selected!.days[0].stops.filter((s) => !s.isMealBreak).slice(0, 1);
    const stop = plan.selected!.days[0].stops[0];
    const options = getReplacementOptions(placePack, plan, 1, stop.id, 5);
    expect(options.length).toBeGreaterThan(0);
    expect(options[0].anchorRelation).toBe('none');
    expect(options[0].transferMin).toBe(0);
  });

  it('없는 날짜나 stopId면 빈 배열을 돌려준다', () => {
    const plan = makePlan();
    expect(getReplacementOptions(placePack, plan, 9, 'x')).toEqual([]);
    expect(getReplacementOptions(placePack, plan, 1, 'no-such-stop')).toEqual([]);
  });
});

describe('getUsedSources', () => {
  it('일정에서 쓰인 장소의 출처를 중복 없이 모은다', () => {
    const plan = makePlan();
    const sources = getUsedSources(plan.selected, placePack);
    expect(sources).toHaveLength(1);
    expect(sources[0].id).toBe('src-sample-1');
    expect(sources[0].retrievedAt).toBe('2026-12-25');
    expect(getUsedSources(null, placePack)).toEqual([]);
  });
});
