import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { computeCost } from '../../src/domain/costs';
import {
  candidatesSignature,
  describeCandidateChanges,
  fnv1a,
  generateCandidates,
  hasThinDay,
  isCandidateUsable,
  mulberry32,
  placeScore,
  seedFor,
  taglineForVariant,
  VARIANT_META,
} from '../../src/domain/recommend';
import { realStops } from '../../src/domain/timeline';
import { clone, makePack, sampleInput, samplePlace } from './helpers';

describe('placeScore', () => {
  it('스타일 일치·우천·저렴·적정 체류 점수를 설계 문서대로 계산한다', () => {
    const input = sampleInput({ styles: ['역사·문화', '예술·감성'], rainIndoor: false, budgetPerPerson: 30000 });
    // 역사관: 두 스타일 모두 일치(+20), 3,000원 ≤ 10,500(+2), 90분(+1) = 23
    expect(placeScore(samplePlace('sample-capital-01'), input)).toBe(23);
    // 공원: 일치 없음, 0원(+2), 60분(+1) = 3
    expect(placeScore(samplePlace('sample-capital-02'), input)).toBe(3);
  });

  it('우천 시 실내 우선은 실내 +6, 실외 -3을 더한다', () => {
    const base = sampleInput({ styles: [], rainIndoor: false, budgetPerPerson: 10000 });
    const rain = { ...base, rainIndoor: true };
    const indoor = samplePlace('sample-capital-01'); // 3,000원, 90분
    const outdoor = samplePlace('sample-capital-02'); // 0원, 60분
    expect(placeScore(indoor, rain) - placeScore(indoor, base)).toBe(6);
    expect(placeScore(outdoor, rain) - placeScore(outdoor, base)).toBe(-3);
  });

  it('예산의 35% 이하일 때만 +2, 체류 60~120분일 때만 +1', () => {
    const input = sampleInput({ styles: [], budgetPerPerson: 10000, rainIndoor: false }); // 35% = 3,500
    const cheap = { ...samplePlace('sample-capital-01'), costPerPerson: 3500, durationMin: 60 };
    const pricey = { ...cheap, costPerPerson: 3501 };
    const tooShort = { ...cheap, durationMin: 45 };
    const tooLong = { ...cheap, durationMin: 135 };
    expect(placeScore(cheap, input)).toBe(3);
    expect(placeScore(pricey, input)).toBe(1);
    expect(placeScore(tooShort, input)).toBe(2);
    expect(placeScore(tooLong, input)).toBe(2);
  });
});

describe('시드·해시', () => {
  it('FNV-1a("hello")는 알려진 32비트 값이다', () => {
    expect(fnv1a('hello')).toBe(0x4f9f2cab);
  });

  it('같은 시드는 같은 난수열, 다른 시드는 다른 난수열을 만든다', () => {
    const a1 = mulberry32(42);
    const a2 = mulberry32(42);
    const b = mulberry32(43);
    const seqA1 = [a1(), a1(), a1()];
    const seqA2 = [a2(), a2(), a2()];
    const seqB = [b(), b(), b()];
    expect(seqA1).toEqual(seqA2);
    expect(seqA1).not.toEqual(seqB);
    expect(seqA1.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  it('시드는 여행 조건으로 결정되고 모둠 별칭에는 영향받지 않는다', () => {
    const a = sampleInput({ groupAlias: 'A모둠' });
    const b = sampleInput({ groupAlias: 'B모둠' });
    expect(seedFor(a, 0)).toBe(seedFor(b, 0));
    expect(seedFor(a, 0)).not.toBe(seedFor(a, 1));
    expect(seedFor(a, 0)).not.toBe(seedFor(sampleInput({ budgetPerPerson: 40000 }), 0));
  });
});

describe('generateCandidates', () => {
  const input = sampleInput();

  it('같은 입력·시드면 항상 같은 결과를 만든다', () => {
    const first = generateCandidates(input, placePack, 0);
    const second = generateCandidates(clone(input), placePack, 0);
    expect(second).toEqual(first);
  });

  it('모둠 별칭만 바꿔도 추천 결과는 같다', () => {
    const a = generateCandidates(sampleInput({ groupAlias: '1모둠' }), placePack, 3);
    const b = generateCandidates(sampleInput({ groupAlias: '2모둠' }), placePack, 3);
    expect(b).toEqual(a);
  });

  it('시드를 바꾸면 실제 장소 조합이 달라지는 경우가 있다', () => {
    const base = candidatesSignature(generateCandidates(input, placePack, 0));
    const signatures = new Set<string>([base]);
    for (let offset = 1; offset <= 8; offset += 1) {
      signatures.add(candidatesSignature(generateCandidates(input, placePack, offset)));
    }
    expect(signatures.size).toBeGreaterThan(1);
  });

  it('세 변형의 라벨·순서·태그라인을 설계 문서대로 만든다', () => {
    const candidates = generateCandidates(input, placePack, 0);
    expect(candidates.map((c) => c.variant)).toEqual(['core', 'relaxed', 'budget']);
    expect(candidates.map((c) => c.label)).toEqual(['핵심 알찬 코스', '여유 감성 코스', '알뜰 도보 코스']);
    expect(candidates[0].tagline).toBe('역사·문화·자연·체험 중심');
    expect(candidates[1].tagline).toBe('예술·감성·휴식');
    expect(candidates[2].tagline).toBe('무료·저렴 장소');
    expect(VARIANT_META.core.label).toBe('핵심 알찬 코스');
    expect(taglineForVariant('core', sampleInput({ styles: [] }))).toBe('알찬 핵심 장소 중심');
  });

  it('수도권 1일: 핵심 3곳, 여유 2곳, 알뜰 2~3곳을 담는다', () => {
    const candidates = generateCandidates(input, placePack, 0);
    const [core, relaxed, budget] = candidates;
    expect(core.placeCount).toBe(3);
    expect(core.days[0].stops.filter((s) => !s.isMealBreak)).toHaveLength(3);
    expect(relaxed.placeCount).toBe(2);
    expect(budget.placeCount).toBeGreaterThanOrEqual(2);
    expect(budget.placeCount).toBeLessThanOrEqual(3);
    for (const c of candidates) {
      expect(c.placeCount).toBeLessThanOrEqual(4);
      expect(c.seedOffset).toBe(0);
      expect(c.days).toHaveLength(1);
    }
  });

  it('같은 날 같은 장소가 중복되지 않고 하루 4곳을 넘지 않는다', () => {
    for (const offset of [0, 1, 2, 3, 4]) {
      for (const candidate of generateCandidates(input, placePack, offset)) {
        for (const day of candidate.days) {
          const ids = realStops(day).map((s) => s.placeId);
          expect(new Set(ids).size).toBe(ids.length);
          expect(ids.length).toBeLessThanOrEqual(4);
        }
      }
    }
  });

  it('같은 primaryCategory는 하루 2곳을 넘지 않는다', () => {
    // 수도권 6곳을 모두 같은 카테고리로 바꾼 팩을 만들어도 2곳까지만 담아야 한다.
    const places = placePack.places.map((p) =>
      p.region === '수도권'
        ? { ...clone(p), primaryCategory: '역사·문화' as const, tags: ['역사·문화' as const] }
        : clone(p),
    );
    const pack = makePack(places);
    const candidates = generateCandidates(sampleInput({ styles: ['역사·문화'] }), pack, 0);
    const core = candidates.find((c) => c.variant === 'core')!;
    expect(realStops(core.days[0])).toHaveLength(2);
  });

  it('같은 날 권역이 섞이지 않는다', () => {
    for (const candidate of generateCandidates(input, placePack, 0)) {
      for (const day of candidate.days) {
        for (const stop of realStops(day)) {
          const place = samplePlace(stop.placeId);
          expect(place.region).toBe(day.region);
        }
      }
    }
  });

  it('1박 2일 수도권: 1일차는 수도권, 2일차는 인접 권역 장소로 채운다', () => {
    const twoDay = sampleInput({ days: 2 });
    const candidates = generateCandidates(twoDay, placePack, 0);
    for (const candidate of candidates) {
      expect(candidate.days).toHaveLength(2);
      expect(candidate.days[0].day).toBe(1);
      expect(candidate.days[1].day).toBe(2);
      expect(candidate.days[0].region).toBe('수도권');
      expect(['강원', '충청']).toContain(candidate.days[1].region);
      for (const day of candidate.days) {
        expect(realStops(day).length).toBeGreaterThanOrEqual(1);
        for (const stop of realStops(day)) expect(samplePlace(stop.placeId).region).toBe(day.region);
      }
    }
    const core = candidates.find((c) => c.variant === 'core')!;
    expect(realStops(core.days[0]).length).toBe(3);
    expect(realStops(core.days[1]).length).toBe(2); // 마지막 날은 2곳
    // 1일차·2일차에 같은 장소가 반복되지 않는다(다른 권역에 장소가 있는 경우).
    const day1Ids = realStops(core.days[0]).map((s) => s.placeId);
    const day2Ids = realStops(core.days[1]).map((s) => s.placeId);
    expect(day2Ids.some((id) => day1Ids.includes(id))).toBe(false);
  });

  it('제주는 제주 장소만 쓴다', () => {
    const jeju = sampleInput({ departureRegion: '제주', styles: [] });
    const candidates = generateCandidates(jeju, placePack, 0);
    for (const candidate of candidates) {
      expect(candidate.days.every((d) => d.region === '제주')).toBe(true);
      expect(candidate.placeCount).toBe(0); // 샘플 팩에는 제주 장소가 없다
      expect(isCandidateUsable(candidate)).toBe(false);
    }
  });

  it('출발 권역에 장소가 없으면 인접 권역 장소를 살펴본다', () => {
    const jeolla = sampleInput({ departureRegion: '전라', styles: [] });
    const candidates = generateCandidates(jeolla, placePack, 0);
    for (const candidate of candidates) {
      expect(candidate.days[0].region).toBe('충청');
      expect(isCandidateUsable(candidate)).toBe(true);
      expect(candidate.placeCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('장소가 하나도 없는 팩이면 빈 후보 3개를 돌려주고 사용 불가로 표시한다', () => {
    const emptyPack = makePack([]);
    const candidates = generateCandidates(input, emptyPack, 0);
    expect(candidates).toHaveLength(3);
    for (const candidate of candidates) {
      expect(candidate.placeCount).toBe(0);
      expect(candidate.days[0].stops).toEqual([]);
      expect(isCandidateUsable(candidate)).toBe(false);
    }
  });

  it('장소가 부족한 날을 표시한다(hasThinDay)', () => {
    const onlyTwo = placePack.places.filter((p) => p.id === 'sample-capital-01' || p.id === 'sample-capital-02');
    const pack = makePack(onlyTwo);
    const candidates = generateCandidates(input, pack, 0);
    const core = candidates.find((c) => c.variant === 'core')!;
    expect(core.placeCount).toBe(2);
    expect(hasThinDay(core, input)).toBe(true); // 핵심 코스는 3곳을 기대
    const relaxed = candidates.find((c) => c.variant === 'relaxed')!;
    expect(hasThinDay(relaxed, input)).toBe(false); // 여유 코스는 2곳이면 충분
  });

  it('예산 변형은 더 저렴한 장소를 우선하고, 실제 계산한 1인 비용도 핵심 코스보다 낮다', () => {
    const candidates = generateCandidates(input, placePack, 0);
    const core = candidates.find((c) => c.variant === 'core')!;
    const budget = candidates.find((c) => c.variant === 'budget')!;
    const coreCost = computeCost(core, input, { ...defaultAssumptionsForTest() });
    const budgetCost = computeCost(budget, input, { ...defaultAssumptionsForTest() });
    expect(budgetCost.totalPerPerson).toBeLessThan(coreCost.totalPerPerson);
    const coreAdmission = realStops(core.days[0]).reduce((sum, s) => sum + s.costPerPerson, 0);
    const budgetAdmission = realStops(budget.days[0]).reduce((sum, s) => sum + s.costPerPerson, 0);
    expect(budgetAdmission).toBeLessThanOrEqual(coreAdmission);
  });

  it('우천 시 실내 우선을 켜면 실내 장소 비중이 늘어난다', () => {
    const dry = sampleInput({ styles: [], rainIndoor: false });
    const rainy = sampleInput({ styles: [], rainIndoor: true });
    const countIndoor = (it: ReturnType<typeof generateCandidates>[number]) =>
      realStops(it.days[0]).filter((s) => samplePlace(s.placeId).indoor).length;
    const dryCore = generateCandidates(dry, placePack, 0).find((c) => c.variant === 'core')!;
    const rainyCore = generateCandidates(rainy, placePack, 0).find((c) => c.variant === 'core')!;
    expect(countIndoor(rainyCore)).toBeGreaterThanOrEqual(countIndoor(dryCore));
  });

  it('3일 일정(확장)도 후보 3개와 일수만큼의 날을 만든다', () => {
    const threeDays = sampleInput({ days: 3, styles: [] });
    const candidates = generateCandidates(threeDays, placePack, 0);
    for (const candidate of candidates) {
      expect(candidate.days).toHaveLength(3);
      expect(candidate.days.map((d) => d.day)).toEqual([1, 2, 3]);
      expect(isCandidateUsable(candidate)).toBe(true);
    }
  });
});

describe('describeCandidateChanges', () => {
  it('다른 시드 조합에서 바뀐 장소·순서를 후보별로 설명한다', () => {
    const before = generateCandidates(sampleInput(), placePack, 0);
    const after = generateCandidates(sampleInput(), placePack, 1);
    const notes = describeCandidateChanges(before, after, placePack);
    expect(notes.length).toBeGreaterThan(0);
    for (const note of notes) {
      expect(note).toMatch(/^(핵심 알찬 코스|여유 감성 코스|알뜰 도보 코스): /);
    }
    expect(notes.some((n) => n.includes('순서가 바뀌었어요') || n.includes('추가') || n.includes('빼기'))).toBe(true);
  });

  it('같은 후보끼리는 변화가 없다', () => {
    const before = generateCandidates(sampleInput(), placePack, 0);
    expect(describeCandidateChanges(before, clone(before), placePack)).toEqual([]);
  });

  it('장소가 바뀌면 뺀 장소와 더한 장소를 이름으로 보여 준다', () => {
    const before = generateCandidates(sampleInput(), placePack, 0);
    const after = clone(before);
    const core = after.find((c) => c.variant === 'core')!;
    const first = core.days[0].stops.find((s) => !s.isMealBreak)!;
    first.placeId = 'sample-capital-05';
    const notes = describeCandidateChanges(before, after, placePack);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toContain('핵심 알찬 코스');
    expect(notes[0]).toContain('예시 미술관 (인천) 추가');
    expect(notes[0]).toContain('빼기');
  });
});

function defaultAssumptionsForTest() {
  return {
    lunch: 10000,
    dinner: 12000,
    snack: 3000,
    transitPerRide: 1500,
    busPerDay: 15000,
    lodgingPerNight: 50000,
    contingencyPct: 10,
    roundTripExtra: 0,
  };
}

