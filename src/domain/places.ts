import {
  MEAL_PLACE_ID,
  PLACE_TAGS,
  REGIONS,
  type DayPlan,
  type Place,
  type PlacePack,
  type PlaceSource,
  type PlaceTag,
  type Region,
  type Stop,
  type Transport,
  type TripPlan,
} from './types';
import { isInKoreaBounds, transferEstimate } from './geo';
import { placeScore } from './recommend';
import { effectiveTransferMode } from './timeline';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export type PlacePackValidation = { ok: boolean; errors: string[] };

/**
 * 장소 팩을 검증한다. 오류 메시지는 사용자·데이터 담당자가 바로 읽을 수 있는 한국어로 돌려준다.
 * 설계 문서 §4.3의 모든 규칙(예시 이름, 출처, 길이, 태그, 좌표 등)을 확인한다.
 */
export function validatePlacePack(raw: unknown): PlacePackValidation {
  const errors: string[] = [];
  const err = (msg: string) => errors.push(msg);
  if (!isRecord(raw)) return { ok: false, errors: ['팩은 JSON 객체여야 합니다.'] };

  if (raw.version !== 1) err(`version은 1이어야 합니다. (현재: ${String(raw.version)})`);
  if (!isNonEmptyString(raw.packId)) err('packId가 비어 있습니다.');
  if (!isNonEmptyString(raw.title)) err('title이 비어 있습니다.');
  if (typeof raw.isSample !== 'boolean') err('isSample은 boolean이어야 합니다.');
  if (!isNonEmptyString(raw.disclaimer)) err('disclaimer가 비어 있습니다.');
  if (!isValidIsoDate(raw.publishedAt)) err('publishedAt은 올바른 YYYY-MM-DD 날짜여야 합니다.');

  if (!isRecord(raw.regionAdjacency)) {
    err('regionAdjacency 객체가 필요합니다.');
  } else {
    for (const region of REGIONS) {
      const list = raw.regionAdjacency[region];
      if (!(region in raw.regionAdjacency)) {
        err(`regionAdjacency에 ${region} 권역이 없습니다.`);
      } else if (!Array.isArray(list) || list.length === 0) {
        err(`regionAdjacency.${region}은 비어 있지 않은 배열이어야 합니다.`);
      } else if (list.some((r) => !REGIONS.includes(r as Region))) {
        err(`regionAdjacency.${region}에 알 수 없는 권역이 있습니다.`);
      }
    }
  }

  const sourceIds = new Set<string>();
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
    err('sources는 최소 1개 이상의 배열이어야 합니다.');
  } else {
    raw.sources.forEach((source, i) => {
      const at = `sources[${i}]`;
      if (!isRecord(source)) {
        err(`${at}는 객체여야 합니다.`);
        return;
      }
      if (!isNonEmptyString(source.id)) err(`${at}.id가 비어 있습니다.`);
      else if (sourceIds.has(source.id)) err(`${at}.id가 중복되었습니다: ${source.id}`);
      else sourceIds.add(source.id);
      if (!isNonEmptyString(source.title)) err(`${at}.title이 비어 있습니다.`);
      if (!isNonEmptyString(source.publisher)) err(`${at}.publisher가 비어 있습니다.`);
      if (typeof source.url !== 'string') err(`${at}.url은 문자열이어야 합니다.`);
      if (!isValidIsoDate(source.retrievedAt)) {
        err(`${at}.retrievedAt이 올바른 날짜가 아닙니다: ${String(source.retrievedAt)}`);
      }
      if (raw.isSample === false && (typeof source.url !== 'string' || !source.url.startsWith('https://'))) {
        err(`${at}.url은 실데이터 팩에서 https://로 시작해야 합니다.`);
      }
    });
  }

  if (!Array.isArray(raw.places) || raw.places.length === 0) {
    err('places는 최소 1개 이상의 배열이어야 합니다.');
  } else {
    const placeIds = new Set<string>();
    raw.places.forEach((place, i) => {
      const at = `places[${i}]${isRecord(place) && typeof place.id === 'string' ? ` (${place.id})` : ''}`;
      if (!isRecord(place)) {
        err(`${at}: 객체여야 합니다.`);
        return;
      }
      if (!isNonEmptyString(place.id)) err(`${at}: id가 비어 있습니다.`);
      else if (placeIds.has(place.id)) err(`${at}: id가 중복되었습니다.`);
      else placeIds.add(place.id);

      if (!isNonEmptyString(place.name) || place.name.length > 40) err(`${at}: name은 1~40자여야 합니다.`);
      if (raw.isSample === true && (typeof place.name !== 'string' || !place.name.includes('예시'))) {
        err(`${at}: 예시 팩의 장소 이름에는 "예시"가 포함되어야 합니다.`);
      }
      if (!REGIONS.includes(place.region as Region)) err(`${at}: region이 올바르지 않습니다.`);
      if (!isNonEmptyString(place.city) || place.city.length > 20) err(`${at}: city는 1~20자여야 합니다.`);

      const tags = place.tags;
      if (!Array.isArray(tags) || tags.length < 1 || tags.length > 3) {
        err(`${at}: tags는 1~3개여야 합니다.`);
      } else {
        if (tags.some((t) => !PLACE_TAGS.includes(t as PlaceTag))) err(`${at}: 허용되지 않은 태그가 있습니다.`);
        if (new Set(tags).size !== tags.length) err(`${at}: tags에 중복이 있습니다.`);
      }
      if (!PLACE_TAGS.includes(place.primaryCategory as PlaceTag)) {
        err(`${at}: primaryCategory가 올바르지 않습니다.`);
      } else if (Array.isArray(tags) && !tags.includes(place.primaryCategory)) {
        err(`${at}: primaryCategory는 tags에 포함되어야 합니다.`);
      }
      if (typeof place.indoor !== 'boolean') err(`${at}: indoor는 boolean이어야 합니다.`);

      const duration = place.durationMin;
      if (
        typeof duration !== 'number' ||
        !Number.isInteger(duration) ||
        duration < 30 ||
        duration > 240 ||
        duration % 15 !== 0
      ) {
        err(`${at}: durationMin은 30~240 사이 15분 단위 정수여야 합니다.`);
      }
      const cost = place.costPerPerson;
      if (typeof cost !== 'number' || !Number.isInteger(cost) || cost < 0 || cost > 100000) {
        err(`${at}: costPerPerson은 0~100,000 사이 정수여야 합니다.`);
      }
      if (!isNonEmptyString(place.costNote) || place.costNote.length > 40) {
        err(`${at}: costNote는 1~40자여야 합니다.`);
      }
      if (typeof place.lat !== 'number' || typeof place.lng !== 'number' || !isInKoreaBounds(place.lat, place.lng)) {
        err(`${at}: 좌표가 대한민국 범위(위도 33~39, 경도 124~132)를 벗어났습니다.`);
      }
      if (!isNonEmptyString(place.description) || place.description.length > 120) {
        err(`${at}: description은 1~120자여야 합니다.`);
      }
      if (place.note !== undefined && typeof place.note !== 'string') err(`${at}: note는 문자열이어야 합니다.`);
      if (
        place.openingHours !== undefined &&
        (!isNonEmptyString(place.openingHours) || place.openingHours.length > 60)
      ) {
        err(`${at}: openingHours는 1~60자 문자열이어야 합니다.`);
      }
      if (
        place.closedDays !== undefined &&
        (!isNonEmptyString(place.closedDays) || place.closedDays.length > 60)
      ) {
        err(`${at}: closedDays는 1~60자 문자열이어야 합니다.`);
      }
      if (place.reservationRequired !== undefined && typeof place.reservationRequired !== 'boolean') {
        err(`${at}: reservationRequired는 boolean이어야 합니다.`);
      }
      if (!isNonEmptyString(place.sourceId) || !sourceIds.has(place.sourceId)) {
        err(`${at}: sourceId(${String(place.sourceId)})가 sources에 없습니다.`);
      }
    });
  }

  return { ok: errors.length === 0, errors };
}

export function getPlaceById(pack: PlacePack, placeId: string): Place | undefined {
  return pack.places.find((p) => p.id === placeId);
}

export function getPlaceMap(pack: PlacePack): Map<string, Place> {
  return new Map(pack.places.map((p) => [p.id, p]));
}

export type PlaceFilters = {
  region?: Region | 'all';
  tag?: PlaceTag | 'all';
  indoor?: 'all' | 'indoor' | 'outdoor';
  freeOnly?: boolean;
  query?: string;
  excludeIds?: string[];
};

/** 장소 추가 패널의 검색·필터. 입력은 모두 이미 검증된 값이며 설명·도시·태그까지 찾는다. */
export function filterPlaces(pack: PlacePack, filters: PlaceFilters = {}): Place[] {
  const query = (filters.query ?? '').trim().toLowerCase();
  const excluded = new Set(filters.excludeIds ?? []);
  return pack.places.filter((p) => {
    if (excluded.has(p.id)) return false;
    if (filters.region && filters.region !== 'all' && p.region !== filters.region) return false;
    if (filters.tag && filters.tag !== 'all' && !p.tags.includes(filters.tag)) return false;
    if (filters.indoor === 'indoor' && !p.indoor) return false;
    if (filters.indoor === 'outdoor' && p.indoor) return false;
    if (filters.freeOnly && p.costPerPerson !== 0) return false;
    if (query) {
      const haystack = `${p.name} ${p.city} ${p.region} ${p.description} ${p.tags.join(' ')}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });
}

export function getSourceById(pack: PlacePack, sourceId: string): PlaceSource | undefined {
  return pack.sources.find((s) => s.id === sourceId);
}

/** 일정에서 실제로 쓰인 장소의 출처만 중복 없이 모은다. */
export function getUsedSources(itinerary: TripPlan['selected'], pack: PlacePack): PlaceSource[] {
  if (!itinerary) return [];
  const seen = new Set<string>();
  const used: PlaceSource[] = [];
  for (const day of itinerary.days) {
    for (const stop of day.stops) {
      if (stop.isMealBreak || stop.placeId === MEAL_PLACE_ID) continue;
      const place = getPlaceById(pack, stop.placeId);
      if (!place || seen.has(place.sourceId)) continue;
      const source = getSourceById(pack, place.sourceId);
      if (source) {
        seen.add(place.sourceId);
        used.push(source);
      }
    }
  }
  return used;
}

export type ReplacementOption = {
  place: Place;
  transferMin: number;
  transferKm: number;
  transferModeUsed: Transport;
  anchorName: string | null;
  anchorRelation: 'prev' | 'next' | 'none';
};

function realStops(day: DayPlan): Stop[] {
  return day.stops.filter((s) => !s.isMealBreak);
}

/**
 * 장소 바꾸기 후보: 같은 날·같은 권역의 다른 장소를 최대 5곳.
 * 현재 위치(이전 장소, 없으면 다음 장소)에서의 이동 어림치를 함께 돌려준다.
 */
export function getReplacementOptions(
  pack: PlacePack,
  plan: TripPlan,
  dayNumber: number,
  stopId: string,
  limit = 5,
): ReplacementOption[] {
  const itinerary = plan.selected;
  if (!itinerary) return [];
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return [];
  const reals = realStops(day);
  const index = reals.findIndex((s) => s.id === stopId);
  if (index < 0) return [];

  const current = reals[index];
  const usedToday = new Set(reals.map((s) => s.placeId));
  const prev = index > 0 ? getPlaceById(pack, reals[index - 1].placeId) : undefined;
  const next = index < reals.length - 1 ? getPlaceById(pack, reals[index + 1].placeId) : undefined;
  const anchor = prev ?? next;
  const anchorRelation: ReplacementOption['anchorRelation'] = prev ? 'prev' : next ? 'next' : 'none';
  const mode = effectiveTransferMode(plan.input, itinerary.variant);

  const options = pack.places
    .filter((p) => p.region === day.region && !usedToday.has(p.id) && p.id !== current.placeId)
    .map((place) => {
      const est = anchor ? transferEstimate(anchor, place, mode) : null;
      return {
        place,
        transferMin: est?.minutes ?? 0,
        transferKm: est?.km ?? 0,
        transferModeUsed: est?.modeUsed ?? mode,
        anchorName: anchor?.name ?? null,
        anchorRelation,
      };
    })
    .sort((a, b) => {
      const scoreDiff = placeScore(b.place, plan.input) - placeScore(a.place, plan.input);
      if (scoreDiff !== 0) return scoreDiff;
      if (a.place.costPerPerson !== b.place.costPerPerson) return a.place.costPerPerson - b.place.costPerPerson;
      return a.place.id.localeCompare(b.place.id);
    });
  return options.slice(0, limit);
}
