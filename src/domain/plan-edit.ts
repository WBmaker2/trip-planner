import { placePack } from '../data/place-pack';
import { computeCost } from './costs';
import { getPlaceById } from './places';
import { buildDayTimeline, DAY_START_MIN, MAX_DAY_START_MIN, MIN_DAY_START_MIN, realStops } from './timeline';
import {
  MAX_STOPS_PER_DAY,
  MEAL_PLACE_ID,
  type AiAdjustResponse,
  type CostBreakdown,
  type DayPlan,
  type Itinerary,
  type Place,
  type PlacePack,
  type Region,
  type TripDays,
  type TripPlan,
  type Warning,
} from './types';
import { computeWarnings } from './warnings';

function summarize(itinerary: Itinerary): Itinerary {
  const days = itinerary.days.map((day) => ({ ...day }));
  return {
    ...itinerary,
    days,
    totalTransferMin: days.reduce(
      (sum, day) => sum + day.stops.reduce((s, stop) => s + stop.transferMinFromPrev, 0),
      0,
    ),
    placeCount: days.reduce((sum, day) => sum + realStops(day).length, 0),
  };
}

function buildDayFromIds(
  base: DayPlan,
  orderedIds: string[],
  itinerary: Itinerary,
  input: TripPlan['input'],
  pack: PlacePack,
  regionOverride?: Region,
  startMinOverride?: number,
): { day: DayPlan; ok: boolean } {
  const places: Place[] = [];
  for (const id of orderedIds) {
    const place = getPlaceById(pack, id);
    if (!place) return { day: base, ok: false };
    places.push(place);
  }
  const region = regionOverride ?? base.region;
  const startMin = startMinOverride ?? base.startMin ?? DAY_START_MIN;
  const startProp = startMin !== DAY_START_MIN ? { startMin } : {};
  if (places.length === 0) {
    return { day: { day: base.day, region, stops: [], activeMin: 0, ...startProp }, ok: true };
  }
  return {
    day: buildDayTimeline(places, input, base.day, itinerary.variant, region, startMin),
    ok: true,
  };
}

function withSelected(plan: TripPlan, itinerary: Itinerary): TripPlan {
  return { ...plan, selected: summarize(itinerary) };
}

function rebuildDay(
  plan: TripPlan,
  dayNumber: number,
  orderedIds: string[],
  pack: PlacePack,
  regionOverride?: Region,
  startMinOverride?: number,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const dayIndex = itinerary.days.findIndex((d) => d.day === dayNumber);
  if (dayIndex < 0) return plan;
  const base = itinerary.days[dayIndex];
  const built = buildDayFromIds(base, orderedIds, itinerary, plan.input, pack, regionOverride, startMinOverride);
  if (!built.ok) return plan;
  const days = itinerary.days.map((d, i) => (i === dayIndex ? built.day : d));
  return withSelected(plan, { ...itinerary, days });
}

/**
 * 일정의 각 날을 현재 장소 순서로 다시 계산한다. 타임라인 → 비용·경고는 렌더 단계에서 계산된다.
 * (plan-edit의 모든 편집 함수가 마지막에 이 요약을 갱신한다.)
 */
export function recomputePlan(plan: TripPlan, pack: PlacePack = placePack): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const days: DayPlan[] = [];
  for (const day of itinerary.days) {
    const ids = realStops(day).map((s) => s.placeId);
    const built = buildDayFromIds(day, ids, itinerary, plan.input, pack);
    if (!built.ok) return plan;
    days.push(built.day);
  }
  return withSelected(plan, { ...itinerary, days });
}

/** 같은 날 같은 장소를 바꿔 넣는다. 같은 날 권역이 다르거나 중복이면 원본을 그대로 돌려준다. */
export function replaceStop(
  plan: TripPlan,
  dayNumber: number,
  stopId: string,
  placeId: string,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return plan;
  const place = getPlaceById(pack, placeId);
  if (!place) return plan;
  // 다른 권역으로 바꾸려면 먼저 기존 장소를 빼야 한다(같은 날 권역 혼합 금지).
  if (place.region !== day.region) return plan;

  const reals = realStops(day);
  const index = reals.findIndex((s) => s.id === stopId);
  if (index < 0) return plan;
  if (reals.some((s, i) => i !== index && s.placeId === placeId)) return plan;
  if (reals[index].placeId === placeId) return plan;

  const ids = reals.map((s) => s.placeId);
  ids[index] = placeId;
  return rebuildDay(plan, dayNumber, ids, pack);
}

/** 장소를 뺀다. 그날 장소가 0곳이 되어도 편집은 가능하며 empty-day 경고가 뜬다. */
export function removeStop(
  plan: TripPlan,
  dayNumber: number,
  stopId: string,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return plan;
  const reals = realStops(day);
  if (!reals.some((s) => s.id === stopId)) return plan;
  const ids = reals.filter((s) => s.id !== stopId).map((s) => s.placeId);
  return rebuildDay(plan, dayNumber, ids, pack);
}

/** 같은 날 안에서 장소 순서를 한 칸 위(-1) 또는 아래(+1)로 옮긴다. */
export function moveStop(
  plan: TripPlan,
  dayNumber: number,
  stopId: string,
  dir: -1 | 1,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return plan;
  const ids = realStops(day).map((s) => s.placeId);
  const stopIds = realStops(day).map((s) => s.id);
  const index = stopIds.indexOf(stopId);
  const target = index + dir;
  if (index < 0 || target < 0 || target >= ids.length) return plan;
  [ids[index], ids[target]] = [ids[target], ids[index]];
  return rebuildDay(plan, dayNumber, ids, pack);
}

/**
 * 장소를 하루 끝에 추가한다.
 * - 하루 최대 4곳
 * - 같은 날 같은 장소 중복 금지
 * - 이미 장소가 있는 날은 같은 권역 장소만 추가 가능
 * - 빈 날이면 그 장소의 권역으로 그날 권역이 정해진다.
 */
export function addStop(
  plan: TripPlan,
  dayNumber: number,
  placeId: string,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return plan;
  const place = getPlaceById(pack, placeId);
  if (!place) return plan;
  const ids = realStops(day).map((s) => s.placeId);
  if (ids.length >= MAX_STOPS_PER_DAY) return plan;
  if (ids.includes(placeId)) return plan;
  if (ids.length > 0 && place.region !== day.region) return plan;
  return rebuildDay(plan, dayNumber, [...ids, placeId], pack, ids.length === 0 ? place.region : undefined);
}

/**
 * 하루 시작 시각을 바꾼다(06:00~12:00, 분 단위 정수).
 * 장소 순서·권역은 그대로 두고 도착 시각·점심·종료 시각·활동 시간을 다시 계산한다.
 */
export function setDayStart(
  plan: TripPlan,
  dayNumber: number,
  startMin: number,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  const day = itinerary.days.find((d) => d.day === dayNumber);
  if (!day) return plan;
  if (!Number.isInteger(startMin) || startMin < MIN_DAY_START_MIN || startMin > MAX_DAY_START_MIN) return plan;
  const current = day.startMin ?? DAY_START_MIN;
  if (current === startMin) return plan;
  const ids = realStops(day).map((s) => s.placeId);
  return rebuildDay(plan, dayNumber, ids, pack, undefined, startMin);
}

/** 장소 바꾸기 후보의 1인 비용·경고 변화를 적용 전에 미리 계산한다. 원본 계획은 바꾸지 않는다. */
export type ReplacePreview = {
  costBefore: number;
  costAfter: number;
  costDelta: number;
  warningsBefore: number;
  warningsAfter: number;
  warningDelta: number;
  warningsAfterIds: string[];
};

export function previewReplaceStop(
  plan: TripPlan,
  dayNumber: number,
  stopId: string,
  placeId: string,
  pack: PlacePack = placePack,
): ReplacePreview | null {
  const before = plan.selected;
  if (!before) return null;
  const replaced = replaceStop(plan, dayNumber, stopId, placeId, pack);
  if (replaced === plan || !replaced.selected) return null;
  const costBefore = computeCost(before, plan.input, plan.assumptions);
  const costAfter = computeCost(replaced.selected, plan.input, plan.assumptions);
  const warningsBefore = computeWarnings(before, plan.input, costBefore, plan.assumptions, pack);
  const warningsAfter = computeWarnings(replaced.selected, plan.input, costAfter, plan.assumptions, pack);
  return {
    costBefore: costBefore.totalPerPerson,
    costAfter: costAfter.totalPerPerson,
    costDelta: costAfter.totalPerPerson - costBefore.totalPerPerson,
    warningsBefore: warningsBefore.length,
    warningsAfter: warningsAfter.length,
    warningDelta: warningsAfter.length - warningsBefore.length,
    warningsAfterIds: warningsAfter.map((w) => w.id),
  };
}

/**
 * 검증을 통과한 AI 제안을 일정에 적용한다(학생이 적용하기를 누른 뒤에만 호출).
 * 순서는 AI가 제시한 순서를 따르고, 비용·이동·경고는 항상 로컬에서 다시 계산한다.
 * 알 수 없는 장소·일수 불일치·중복·하루 4곳 초과·빈 날은 방어적으로 거부한다.
 */
export function applyAiAdjustment(
  plan: TripPlan,
  response: AiAdjustResponse,
  pack: PlacePack = placePack,
): TripPlan {
  const itinerary = plan.selected;
  if (!itinerary) return plan;
  if (response.days.length !== itinerary.days.length) return plan;

  const wantedDays = new Set<number>(itinerary.days.map((d) => d.day));
  const responseDays = new Set<number>();
  const usedIds = new Set<string>();
  const newDays: DayPlan[] = [];

  for (const day of itinerary.days) {
    const incoming = response.days.find((d) => d.day === day.day);
    if (!incoming || !wantedDays.has(incoming.day) || responseDays.has(incoming.day)) return plan;
    responseDays.add(incoming.day);
    if (!Array.isArray(incoming.placeIds) || incoming.placeIds.length < 1 || incoming.placeIds.length > MAX_STOPS_PER_DAY) {
      return plan;
    }
    const places: Place[] = [];
    for (const id of incoming.placeIds) {
      if (usedIds.has(id)) return plan;
      const place = getPlaceById(pack, id);
      if (!place) return plan;
      usedIds.add(id);
      places.push(place);
    }
    const region = places[0].region;
    newDays.push(
      buildDayTimeline(places, plan.input, day.day, itinerary.variant, region, day.startMin ?? DAY_START_MIN),
    );
  }

  if (responseDays.size !== wantedDays.size) return plan;
  const note = response.note.trim();
  const next: TripPlan = {
    ...plan,
    selected: summarize({ ...itinerary, days: newDays }),
    aiNote: note.length > 0 ? note : undefined,
  };
  return next;
}

export type AiDayChange = {
  day: TripDays;
  beforeNames: string[];
  afterNames: string[];
  removedNames: string[];
  addedNames: string[];
};

export type AiAdjustPreview = {
  beforeCost: CostBreakdown;
  afterCost: CostBreakdown;
  beforeWarnings: Warning[];
  afterWarnings: Warning[];
  beforeItinerary: Itinerary;
  afterItinerary: Itinerary;
  dayChanges: AiDayChange[];
};

/** AI 제안을 적용하기 전에 비용·경고·장소 목록 변화를 미리 계산한다. 원본 계획은 바꾸지 않는다. */
export function previewAiAdjustment(
  plan: TripPlan,
  response: AiAdjustResponse,
  pack: PlacePack = placePack,
): AiAdjustPreview | null {
  const before = plan.selected;
  if (!before) return null;
  const applied = applyAiAdjustment(plan, response, pack);
  const after = applied.selected;
  if (!after || after === before) return null;

  const beforeCost = computeCost(before, plan.input, plan.assumptions);
  const afterCost = computeCost(after, plan.input, plan.assumptions);
  const beforeWarnings = computeWarnings(before, plan.input, beforeCost, plan.assumptions, pack);
  const afterWarnings = computeWarnings(after, plan.input, afterCost, plan.assumptions, pack);

  const dayChanges: AiDayChange[] = before.days.map((day) => {
    const afterDay = after.days.find((d) => d.day === day.day);
    const beforePlaces = realStops(day)
      .map((s) => getPlaceById(pack, s.placeId)?.name ?? '알 수 없는 장소');
    const afterPlaces = (afterDay ? realStops(afterDay) : [])
      .map((s) => getPlaceById(pack, s.placeId)?.name ?? '알 수 없는 장소');
    const beforeSet = new Set(beforePlaces);
    const afterSet = new Set(afterPlaces);
    return {
      day: day.day,
      beforeNames: beforePlaces,
      afterNames: afterPlaces,
      removedNames: beforePlaces.filter((n) => !afterSet.has(n)),
      addedNames: afterPlaces.filter((n) => !beforeSet.has(n)),
    };
  });

  return {
    beforeCost,
    afterCost,
    beforeWarnings,
    afterWarnings,
    beforeItinerary: before,
    afterItinerary: after,
    dayChanges,
  };
}

/** 식사 휴식 stop인지 안전하게 판별(내보내기·가져오기에서도 사용). */
export function isMealPlaceId(placeId: string): boolean {
  return placeId === MEAL_PLACE_ID;
}
