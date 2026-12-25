import { transferEstimate } from './geo';
import { MEAL_PLACE_ID, type DayPlan, type Place, type Region, type Stop, type Transport, type TripDays, type TripInput, type VariantId } from './types';

/** 첫 장소 도착 목표 시각: 09:30 */
export const DAY_START_MIN = 9 * 60 + 30;
export const LUNCH_STAY_MIN = 60;
/** 하루 활동 시간 경고 기준: 9시간 */
export const DAY_LIMIT_MIN = 9 * 60;
/** 1박 이상 여행의 마지막 날 종료 목표(17:30)까지 허용하는 활동 시간: 8시간 */
export const FINAL_DAY_LIMIT_MIN = 8 * 60;
/** 1일 여행·중간 날의 종료 목표 시각: 18:30 */
export const DAY_END_TARGET_MIN = 18 * 60 + 30;
/** 1박 이상 마지막 날의 종료 목표 시각: 17:30 */
export const FINAL_DAY_END_TARGET_MIN = 17 * 60 + 30;
/** 하루 시작 시각 허용 범위(06:00~12:00). */
export const MIN_DAY_START_MIN = 6 * 60;
export const MAX_DAY_START_MIN = 12 * 60;

/** 점심 시간대(11:30~13:30)와 겹치는 식사 장소를 점심으로 인정한다. */
const LUNCH_WINDOW_START = 11 * 60 + 30;
const LUNCH_WINDOW_END = 13 * 60 + 30;
/** 자유 점심을 끼워 넣기 시작하는 시각(12:00)과 마지막 한계(14:30). */
const FREE_LUNCH_FROM = 12 * 60;
const FREE_LUNCH_UNTIL = 14 * 60 + 30;

/** 24시간제 "HH:MM" 문자열. */
export function formatTime(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const h = Math.floor(safe / 60) % 24;
  const m = safe % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function realStops(day: DayPlan): Stop[] {
  return day.stops.filter((s) => !s.isMealBreak);
}

export function isFoodPlace(place: Place): boolean {
  return place.primaryCategory === '먹거리·시장' || place.tags.includes('먹거리·시장');
}

export function isMealStop(stop: Stop): boolean {
  return stop.isMealBreak === true || stop.placeId === MEAL_PLACE_ID;
}

/**
 * 알뜰 도보 코스는 입력 이동 수단이 대중교통이어도 도보를 가정한다.
 * (4km를 넘는 구간은 transferEstimate가 대중교통으로 자동 보정한다.)
 */
export function effectiveTransferMode(input: TripInput, variant: VariantId): Transport {
  return variant === 'budget' && input.transport === 'transit' ? 'walk' : input.transport;
}

/** 생성 단계에서 지키려는 하루 활동 시간 상한. 마지막 날(1박 이상)은 17:30 종료를 목표로 8시간. */
export function getDayTimeLimit(input: Pick<TripInput, 'days'>, day: TripDays): number {
  return input.days > 1 && day === input.days ? FINAL_DAY_LIMIT_MIN : DAY_LIMIT_MIN;
}

/** 그날 일정이 끝나야 하는 목표 시각(분). 1일·중간 날 18:30, 1박 이상 마지막 날 17:30. */
export function getDayEndLimitMin(input: Pick<TripInput, 'days'>, day: TripDays): number {
  return input.days > 1 && day === input.days ? FINAL_DAY_END_TARGET_MIN : DAY_END_TARGET_MIN;
}

/** 하루 시작 시각(분). 저장된 값이 없으면 09:30. */
export function getDayStartMin(day: Pick<DayPlan, 'startMin'>): number {
  return typeof day.startMin === 'number' && Number.isFinite(day.startMin) ? day.startMin : DAY_START_MIN;
}

/** 이 구간이 "도보 가정이었지만 거리가 멀어 대중교통으로 보정"되었는지. */
export function isWalkAutoCorrected(stop: Stop, input: TripInput, variant: VariantId): boolean {
  return (
    stop.transferMinFromPrev > 0 &&
    effectiveTransferMode(input, variant) === 'walk' &&
    stop.transferModeUsed === 'transit'
  );
}

/**
 * 추천용 장소 순서: 먹거리·시장 장소가 있으면 두 번째 자리(점심 무렵)로 옮긴다.
 * 2곳 이상일 때만 적용하며 원본 배열은 바꾸지 않는다.
 */
export function orderPlacesForLunch(places: Place[]): Place[] {
  const copy = [...places];
  if (copy.length < 2) return copy;
  const foodIndex = copy.findIndex(isFoodPlace);
  if (foodIndex < 0 || foodIndex === 1) return copy;
  const [food] = copy.splice(foodIndex, 1);
  copy.splice(1, 0, food);
  return copy;
}

function makeMealStop(day: TripDays, arriveMin: number): Stop {
  return {
    id: `d${day}-meal`,
    placeId: MEAL_PLACE_ID,
    arriveAt: formatTime(arriveMin),
    stayMin: LUNCH_STAY_MIN,
    transferMinFromPrev: 0,
    transferKmFromPrev: 0,
    costPerPerson: 0,
    isMealBreak: true,
  };
}

/**
 * 장소 순서대로 하루 타임라인을 만든다.
 * - 첫 장소 도착 09:30
 * - 장소 사이 이동은 직선거리 어림치(5분 단위 올림)
 * - 점심 시간대에 먹거리·시장 장소가 겹치면 그것이 점심, 아니면 자유 점심 60분을 넣는다.
 * - 같은 날 권역 혼합은 호출자(recommend/plan-edit)가 막는다.
 */
export function buildDayTimeline(
  places: Place[],
  input: TripInput,
  day: TripDays,
  variant: VariantId,
  region: Region = '수도권',
  startMin: number = DAY_START_MIN,
): DayPlan {
  const mode = effectiveTransferMode(input, variant);
  const stops: Stop[] = [];
  let now = startMin;
  let prev: Place | null = null;
  let lunchPlaced = false;

  for (const place of places) {
    let transferMin = 0;
    let transferKm = 0;
    let modeUsed: Transport = mode;

    if (prev) {
      const est = transferEstimate(prev, place, mode);
      // 점심 시간대(12:00~14:30)인데 다음 장소가 점심으로 인정되지 않으면(비먹거리 장소이거나
      // 너무 늦게 도착하는 먹거리 장소) 이동 전에 자유 점심 60분을 넣는다.
      if (!lunchPlaced && now >= FREE_LUNCH_FROM && now < FREE_LUNCH_UNTIL) {
        const foodArrival = now + est.minutes;
        const countsAsLunch =
          isFoodPlace(place) &&
          foodArrival < LUNCH_WINDOW_END &&
          foodArrival + place.durationMin > LUNCH_WINDOW_START;
        if (!countsAsLunch) {
          stops.push(makeMealStop(day, now));
          now += LUNCH_STAY_MIN;
          lunchPlaced = true;
        }
      }
      transferMin = est.minutes;
      transferKm = est.km;
      modeUsed = est.modeUsed;
      now += est.minutes;
    }

    const arrive = now;
    if (
      !lunchPlaced &&
      isFoodPlace(place) &&
      arrive < LUNCH_WINDOW_END &&
      arrive + place.durationMin > LUNCH_WINDOW_START
    ) {
      lunchPlaced = true;
    }

    stops.push({
      id: `d${day}-${place.id}`,
      placeId: place.id,
      arriveAt: formatTime(arrive),
      stayMin: place.durationMin,
      transferMinFromPrev: transferMin,
      transferKmFromPrev: transferKm,
      costPerPerson: place.costPerPerson,
      transferModeUsed: modeUsed,
    });

    now = arrive + place.durationMin;
    prev = place;
  }

  // 모든 장소를 돌았는데 아직 점심 전이라면 일정 끝에 자유 점심을 붙인다.
  if (stops.length > 0 && !lunchPlaced && now >= FREE_LUNCH_FROM && now < 15 * 60) {
    stops.push(makeMealStop(day, now));
    now += LUNCH_STAY_MIN;
    lunchPlaced = true;
  }

  return {
    day,
    region,
    stops,
    activeMin: stops.length > 0 ? now - startMin : 0,
    ...(startMin !== DAY_START_MIN ? { startMin } : {}),
  };
}

/** 타임라인의 장소 ID 순서(식사 휴식 제외). */
export function orderedPlaceIds(day: DayPlan): string[] {
  return realStops(day).map((s) => s.placeId);
}

/** 하루의 예상 종료 시각(분 단위, 시작 시각 + 활동 시간). */
export function dayEndMinute(day: DayPlan): number {
  return getDayStartMin(day) + day.activeMin;
}
