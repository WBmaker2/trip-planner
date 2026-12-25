import {
  type DayPlan,
  type Itinerary,
  type Place,
  type PlacePack,
  type Region,
  type TripDays,
  type TripInput,
  type VariantId,
  VARIANT_IDS,
} from './types';
import {
  buildDayTimeline,
  getDayTimeLimit,
  orderPlacesForLunch,
  realStops,
} from './timeline';

export const VARIANT_META: Record<VariantId, { label: string; index: string }> = {
  core: { label: '핵심 알찬 코스', index: '01' },
  relaxed: { label: '여유 감성 코스', index: '02' },
  budget: { label: '알뜰 도보 코스', index: '03' },
};

/**
 * 장소 점수(설계 문서 §4.4).
 * 스타일 일치 +10(스타일마다), 우천 실내 우선 +6/-3, 저렴 기준 +2, 적정 체류 +1.
 */
export function placeScore(p: Place, input: TripInput): number {
  let s = 0;
  for (const t of input.styles) if (p.tags.includes(t)) s += 10;
  if (input.rainIndoor) s += p.indoor ? 6 : -3;
  if (p.costPerPerson <= input.budgetPerPerson * 0.35) s += 2;
  if (p.durationMin >= 60 && p.durationMin <= 120) s += 1;
  return s;
}

/** 여유 감성 코스 가점: 긴 체류·휴식·예술. */
export function relaxedScore(p: Place, input: TripInput): number {
  let s = placeScore(p, input);
  if (p.durationMin >= 90) s += 3;
  if (p.tags.includes('휴식·힐링')) s += 3;
  if (p.tags.includes('예술·감성')) s += 3;
  if (p.costPerPerson <= input.budgetPerPerson * 0.25) s += 1;
  return s;
}

export function taglineForVariant(variant: VariantId, input: TripInput): string {
  if (variant === 'core') {
    return input.styles.length > 0 ? `${input.styles.join('·')} 중심` : '알찬 핵심 장소 중심';
  }
  if (variant === 'relaxed') return '예술·감성·휴식';
  return '무료·저렴 장소';
}

/** FNV-1a 32비트 해시. */
export function fnv1a(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/** 시드 RNG (mulberry32). 0 이상 1 미만의 결정적 난수열. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 별칭은 추천 결과에 영향을 주지 않도록 시드 입력에서 뺀다. */
function canonicalPreferences(input: TripInput): string {
  return JSON.stringify({
    budgetPerPerson: input.budgetPerPerson,
    days: input.days,
    departureRegion: input.departureRegion,
    people: input.people,
    rainIndoor: input.rainIndoor,
    styles: [...input.styles].sort(),
    transport: input.transport,
  });
}

export function seedFor(input: TripInput, seedOffset: number): number {
  return fnv1a(`${canonicalPreferences(input)}|seed=${seedOffset}`);
}

type TieMap = Map<string, number>;

/** 장소 ID·권역 이름마다 시드 RNG 값(동점일 때만 사용)을 미리 배정한다. */
function buildTieMap(pack: PlacePack, seed: number, variant: VariantId): TieMap {
  const rng = mulberry32((seed ^ fnv1a(variant)) >>> 0);
  const keys = [
    ...pack.places.map((p) => `p:${p.id}`),
    ...Object.keys(pack.regionAdjacency).map((r) => `r:${r}`),
  ].sort();
  const map: TieMap = new Map();
  for (const key of keys) map.set(key, rng());
  return map;
}

function tieOf(map: TieMap, key: string): number {
  return map.get(key) ?? 1;
}

function comparatorFor(variant: VariantId, input: TripInput, tie: TieMap) {
  return (a: Place, b: Place): number => {
    const ta = tieOf(tie, `p:${a.id}`);
    const tb = tieOf(tie, `p:${b.id}`);
    if (variant === 'budget') {
      if (a.costPerPerson !== b.costPerPerson) return a.costPerPerson - b.costPerPerson;
      const diff = placeScore(b, input) - placeScore(a, input);
      if (diff !== 0) return diff;
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id);
    }
    if (variant === 'relaxed') {
      const diff = relaxedScore(b, input) - relaxedScore(a, input);
      if (diff !== 0) return diff;
      if (ta !== tb) return ta - tb;
      return a.id.localeCompare(b.id);
    }
    const diff = placeScore(b, input) - placeScore(a, input);
    if (diff !== 0) return diff;
    if (ta !== tb) return ta - tb;
    return a.id.localeCompare(b.id);
  };
}

export function allowedRegionsFor(input: TripInput, pack: PlacePack): Region[] {
  const adjacency = pack.regionAdjacency[input.departureRegion] ?? [input.departureRegion];
  return Array.from(new Set<Region>([input.departureRegion, ...adjacency]));
}

type RegionChoice = { region: Region; reuseAllowed: boolean };

/**
 * 하루에 쓸 권역 하나를 고른다(같은 날 권역 혼합 금지).
 * - 1일차: 출발 권역에 장소가 있으면 출발 권역. 없으면 인접 권역 중 장소가 많은 곳.
 * - 이후: 아직 안 쓴 장소가 있는 인접 권역 중 장소가 많은 곳(이전 날과 다른 권역 우선).
 *   모든 권역의 장소를 이미 썼다면(예: 제주만 가능한 경우) 이전 권역을 다시 쓴다.
 */
function chooseRegion(
  day: TripDays,
  input: TripInput,
  pack: PlacePack,
  allowed: Region[],
  used: Set<string>,
  prevRegion: Region | null,
  tie: TieMap,
): RegionChoice {
  const allIn = (region: Region) => pack.places.filter((p) => p.region === region);
  const freshIn = (region: Region) => allIn(region).filter((p) => !used.has(p.id));

  if (day === 1) {
    if (allIn(input.departureRegion).length > 0) {
      return { region: input.departureRegion, reuseAllowed: false };
    }
    const candidates = allowed.filter((r) => allIn(r).length > 0);
    if (candidates.length === 0) return { region: input.departureRegion, reuseAllowed: false };
    candidates.sort((a, b) => {
      const countDiff = allIn(b).length - allIn(a).length;
      if (countDiff !== 0) return countDiff;
      const styleDiff = styleMatches(b, allIn(b), input) - styleMatches(a, allIn(a), input);
      if (styleDiff !== 0) return styleDiff;
      return tieOf(tie, `r:${a}`) - tieOf(tie, `r:${b}`);
    });
    return { region: candidates[0], reuseAllowed: false };
  }

  const freshRegions = allowed.filter((r) => freshIn(r).length > 0);
  const allWithPlaces = allowed.filter((r) => allIn(r).length > 0);
  const reuseAllowed = freshRegions.length === 0;
  const pool = reuseAllowed ? allWithPlaces : freshRegions;
  if (pool.length === 0) return { region: prevRegion ?? input.departureRegion, reuseAllowed: true };

  const different = pool.filter((r) => r !== prevRegion);
  const candidates = different.length > 0 ? different : pool;
  const placesOf = (r: Region) => (reuseAllowed ? allIn(r) : freshIn(r));

  candidates.sort((a, b) => {
    const countDiff = placesOf(b).length - placesOf(a).length;
    if (countDiff !== 0) return countDiff;
    const styleDiff = styleMatches(b, placesOf(b), input) - styleMatches(a, placesOf(a), input);
    if (styleDiff !== 0) return styleDiff;
    const sumA = topScoreSum(placesOf(a), input);
    const sumB = topScoreSum(placesOf(b), input);
    if (sumA !== sumB) return sumB - sumA;
    return tieOf(tie, `r:${a}`) - tieOf(tie, `r:${b}`);
  });
  return { region: candidates[0], reuseAllowed };
}

function styleMatches(region: Region, places: Place[], input: TripInput): number {
  void region;
  return places.reduce(
    (sum, p) => sum + input.styles.filter((s) => p.tags.includes(s)).length,
    0,
  );
}

function topScoreSum(places: Place[], input: TripInput): number {
  return places
    .map((p) => placeScore(p, input))
    .sort((a, b) => b - a)
    .slice(0, 3)
    .reduce((sum, n) => sum + n, 0);
}

function targetForDay(variant: VariantId, input: TripInput, day: TripDays, pool: Place[]): number {
  if (variant === 'relaxed') return 2;
  if (variant === 'core') {
    // 1박 이상이면 마지막 날은 2곳으로 가볍게, 그 외에는 3곳.
    return input.days > 1 && day === input.days ? 2 : 3;
  }
  // 알뜰 도보: 저렴한 장소가 3곳 이상이면 3곳, 아니면 2곳.
  const cheapCount = pool.filter((p) => p.costPerPerson <= input.budgetPerPerson * 0.35).length;
  return cheapCount >= 3 ? 3 : 2;
}

/**
 * 하루 장소를 고른다: 점수(또는 가격) 순으로 훑되
 * - 같은 primaryCategory는 하루 2곳까지
 * - 하루 최대 4곳
 * - 점심 배치까지 계산한 활동 시간이 상한을 넘지 않게
 */
function pickForDay(
  variant: VariantId,
  input: TripInput,
  day: TripDays,
  pool: Place[],
  tie: TieMap,
  region: Region,
): Place[] {
  if (pool.length === 0) return [];
  const sorted = [...pool].sort(comparatorFor(variant, input, tie));
  const target = Math.min(4, Math.max(1, targetForDay(variant, input, day, pool)));
  const limit = getDayTimeLimit(input, day);
  const picked: Place[] = [];
  const categoryCount = new Map<string, number>();

  for (const candidate of sorted) {
    if (picked.length >= target) break;
    if ((categoryCount.get(candidate.primaryCategory) ?? 0) >= 2) continue;

    const tentative = orderPlacesForLunch([...picked, candidate]);
    const timeline = buildDayTimeline(tentative, input, day, variant, region);
    // 첫 장소는 항상 담고, 이후에는 시간 상한을 넘기지 않는 장소만 담는다.
    if (picked.length > 0 && timeline.activeMin > limit) continue;

    picked.push(candidate);
    categoryCount.set(candidate.primaryCategory, (categoryCount.get(candidate.primaryCategory) ?? 0) + 1);
  }

  return picked;
}

function emptyDay(day: TripDays, region: Region): DayPlan {
  return { day, region, stops: [], activeMin: 0 };
}

/**
 * 입력과 시드로 후보 3개(핵심 알찬 / 여유 감성 / 알뜰 도보)를 결정적으로 만든다.
 * 같은 입력·seedOffset이면 항상 같은 결과가 나온다.
 * 장소가 하나도 없는 권역이면 각 후보의 해당 날은 빈 일정이 되며, UI가 부족 안내를 보여 준다.
 */
export function generateCandidates(input: TripInput, pack: PlacePack, seedOffset: number): Itinerary[] {
  const seed = seedFor(input, seedOffset);
  const allowed = allowedRegionsFor(input, pack);

  return VARIANT_IDS.map((variant) => {
    const tie = buildTieMap(pack, seed, variant);
    const used = new Set<string>();
    const days: DayPlan[] = [];
    let prevRegion: Region | null = null;

    for (let d = 1; d <= input.days; d += 1) {
      const day = d as TripDays;
      const choice = chooseRegion(day, input, pack, allowed, used, prevRegion, tie);
      const region = choice.region;
      const allInRegion = pack.places.filter((p) => p.region === region);
      const fresh = allInRegion.filter((p) => !used.has(p.id));
      // 다른 권역에 남은 장소가 없을 때만(예: 제주) 이전에 쓴 장소를 다시 쓴다.
      const pool = fresh.length > 0 ? fresh : allInRegion;
      const picks = pickForDay(variant, input, day, pool, tie, region);
      const ordered = orderPlacesForLunch(picks);
      const timeline = ordered.length > 0 ? buildDayTimeline(ordered, input, day, variant, region) : emptyDay(day, region);
      days.push(timeline);
      ordered.forEach((p) => used.add(p.id));
      prevRegion = region;
    }

    const totalTransferMin = days.reduce(
      (sum, day) => sum + day.stops.reduce((s, stop) => s + stop.transferMinFromPrev, 0),
      0,
    );
    const placeCount = days.reduce((sum, day) => sum + realStops(day).length, 0);

    return {
      variant,
      label: VARIANT_META[variant].label,
      tagline: taglineForVariant(variant, input),
      seedOffset,
      days,
      totalTransferMin,
      placeCount,
    };
  });
}

/** 후보의 실제 장소 조합만 비교하기 위한 서명(시드 값 자체는 제외). */
export function candidatesSignature(candidates: Itinerary[]): string {
  return JSON.stringify(
    candidates.map((it) => ({
      variant: it.variant,
      days: it.days.map((day) => realStops(day).map((stop) => stop.placeId)),
    })),
  );
}

/** 후보가 모든 날에 최소 1곳 이상 담았는지. */
export function isCandidateUsable(itinerary: Itinerary): boolean {
  return itinerary.days.length > 0 && itinerary.days.every((day) => realStops(day).length > 0);
}

/** 후보의 예상 장소 수보다 적게 담긴 날이 있는지(장소 부족 안내용). */
export function hasThinDay(itinerary: Itinerary, input: TripInput): boolean {
  return itinerary.days.some((day) => {
    const count = realStops(day).length;
    if (itinerary.variant === 'relaxed') return count < 2;
    if (itinerary.variant === 'core') return count < (input.days > 1 && day.day === input.days ? 2 : 3);
    return count < 2;
  });
}

/**
 * "다른 조합 보기" 전후 후보를 비교해 사람이 읽을 수 있는 변화 요약을 만든다.
 * 예: "핵심 알찬 코스: 예시 과학관 (서울) 빼기 · 예시 레포츠 체험장 (경기) 추가"
 */
export function describeCandidateChanges(
  before: Itinerary[],
  after: Itinerary[],
  pack: PlacePack,
): string[] {
  const nameOf = (id: string): string => pack.places.find((p) => p.id === id)?.name ?? id;
  const notes: string[] = [];

  for (const next of after) {
    const prev = before.find((candidate) => candidate.variant === next.variant);
    if (!prev) continue;
    const prevIds = prev.days.flatMap((day) => realStops(day).map((stop) => stop.placeId));
    const nextIds = next.days.flatMap((day) => realStops(day).map((stop) => stop.placeId));
    if (prevIds.join('|') === nextIds.join('|')) continue;

    const prevSet = new Set(prevIds);
    const nextSet = new Set(nextIds);
    const removed = Array.from(new Set(prevIds.filter((id) => !nextSet.has(id)))).map(nameOf);
    const added = Array.from(new Set(nextIds.filter((id) => !prevSet.has(id)))).map(nameOf);

    if (removed.length === 0 && added.length === 0) {
      notes.push(`${next.label}: 장소 순서가 바뀌었어요.`);
      continue;
    }
    const parts: string[] = [];
    if (removed.length > 0) {
      parts.push(`${removed.slice(0, 2).join(', ')}${removed.length > 2 ? ' 외' : ''} 빼기`);
    }
    if (added.length > 0) {
      parts.push(`${added.slice(0, 2).join(', ')}${added.length > 2 ? ' 외' : ''} 추가`);
    }
    notes.push(`${next.label}: ${parts.join(' · ')}`);
  }
  return notes;
}
