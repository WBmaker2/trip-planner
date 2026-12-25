import { placePack } from '../data/place-pack';
import { normalizeSafetyChecks } from '../data/safety';
import { validateAssumptions } from './costs';
import { validateTripInput } from './input';
import {
  buildDayTimeline,
  DAY_START_MIN,
  MAX_DAY_START_MIN,
  MIN_DAY_START_MIN,
  realStops,
} from './timeline';
import { generateCandidates, taglineForVariant, VARIANT_META } from './recommend';
import {
  MEAL_PLACE_ID,
  REGIONS,
  VARIANT_IDS,
  type CostAssumptions,
  type DayPlan,
  type Itinerary,
  type PlacePack,
  type Region,
  type Stop,
  type TripDays,
  type TripInput,
  type TripPlan,
  type VariantId,
} from './types';

export const EXPORT_APP_ID = 'trip-planner';
export const EXPORT_VERSION = 1;
export const BUNDLE_KIND = 'bundle';
export const SHARE_CODE_PREFIX = 'TP1.';

type ImportResult = { ok: true; plan: TripPlan } | { ok: false; reason: string };
export type BundleImportResult = { ok: true; plans: TripPlan[] } | { ok: false; reason: string };

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function sanitizeStopForExport(stop: Stop): Stop {
  const clean: Stop = {
    id: stop.id,
    placeId: stop.placeId,
    arriveAt: stop.arriveAt,
    stayMin: stop.stayMin,
    transferMinFromPrev: stop.transferMinFromPrev,
    transferKmFromPrev: stop.transferKmFromPrev,
    costPerPerson: stop.costPerPerson,
  };
  if (stop.isMealBreak) clean.isMealBreak = true;
  if (stop.transferModeUsed) clean.transferModeUsed = stop.transferModeUsed;
  return clean;
}

function sanitizeItineraryForExport(itinerary: Itinerary): Itinerary {
  return {
    variant: itinerary.variant,
    label: itinerary.label,
    tagline: itinerary.tagline,
    seedOffset: itinerary.seedOffset,
    days: itinerary.days.map((day) => ({
      day: day.day,
      region: day.region,
      activeMin: day.activeMin,
      ...(day.startMin !== undefined && day.startMin !== DAY_START_MIN ? { startMin: day.startMin } : {}),
      stops: day.stops.map(sanitizeStopForExport),
    })),
    totalTransferMin: itinerary.totalTransferMin,
    placeCount: itinerary.placeCount,
  };
}

/** 허용된 필드만 명시적으로 복사한 계획 사본. API 키나 알 수 없는 값이 섞이지 않는다. */
function sanitizePlanForExport(plan: TripPlan): TripPlan {
  const input: TripInput = {
    groupAlias: plan.input.groupAlias,
    days: plan.input.days,
    people: plan.input.people,
    budgetPerPerson: plan.input.budgetPerPerson,
    departureRegion: plan.input.departureRegion,
    transport: plan.input.transport,
    styles: [...plan.input.styles],
    rainIndoor: plan.input.rainIndoor,
  };
  const assumptions: CostAssumptions = { ...plan.assumptions };
  const cleanPlan: TripPlan = {
    id: plan.id,
    createdAt: plan.createdAt,
    updatedAt: plan.updatedAt,
    input,
    assumptions,
    seedOffset: plan.seedOffset,
    candidates: plan.candidates.map(sanitizeItineraryForExport),
    selectedVariant: plan.selectedVariant,
    selected: plan.selected ? sanitizeItineraryForExport(plan.selected) : null,
    safetyChecks: normalizeSafetyChecks(plan.safetyChecks),
    saved: plan.saved,
  };
  if (plan.aiNote) cleanPlan.aiNote = plan.aiNote;
  return cleanPlan;
}

/** 내보내기용 계획 JSON(단일 계획). */
export function serializePlan(plan: TripPlan, now: number = Date.now()): string {
  return JSON.stringify(
    {
      app: EXPORT_APP_ID,
      version: EXPORT_VERSION,
      exportedAt: new Date(now).toISOString(),
      plan: sanitizePlanForExport(plan),
    },
    null,
    2,
  );
}

/** 모든 계획을 한 파일로 내보내는 전체 백업 JSON. API 키·설정은 넣지 않는다. */
export function serializePlanBundle(plans: TripPlan[], now: number = Date.now()): string {
  return JSON.stringify(
    {
      app: EXPORT_APP_ID,
      kind: BUNDLE_KIND,
      version: EXPORT_VERSION,
      exportedAt: new Date(now).toISOString(),
      plans: plans.map(sanitizePlanForExport),
    },
    null,
    2,
  );
}

const ASSUMPTION_KEYS: (keyof CostAssumptions)[] = [
  'lunch',
  'dinner',
  'snack',
  'transitPerRide',
  'busPerDay',
  'lodgingPerNight',
  'contingencyPct',
  'roundTripExtra',
];

function parseAssumptions(raw: unknown): CostAssumptions | null {
  if (!isRecord(raw)) return null;
  const result = {} as CostAssumptions;
  for (const key of ASSUMPTION_KEYS) {
    const value = raw[key];
    if (typeof value !== 'number') return null;
    result[key] = value;
  }
  return validateAssumptions(result).length === 0 ? result : null;
}

function parseStartMin(raw: unknown): { ok: true; value: number | undefined } | { ok: false } {
  if (raw === undefined || raw === null) return { ok: true, value: undefined };
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < MIN_DAY_START_MIN || raw > MAX_DAY_START_MIN) {
    return { ok: false };
  }
  return { ok: true, value: raw === DAY_START_MIN ? undefined : raw };
}

function parseSelected(
  raw: unknown,
  input: TripInput,
  seedOffset: number,
  pack: PlacePack,
): { ok: true; itinerary: Itinerary | null } | { ok: false; reason: string } {
  if (raw === null || raw === undefined) return { ok: true, itinerary: null };
  if (!isRecord(raw)) return { ok: false, reason: '선택한 일정 형식이 올바르지 않아요.' };
  if (!VARIANT_IDS.includes(raw.variant as VariantId)) {
    return { ok: false, reason: '선택한 일정의 코스 종류가 올바르지 않아요.' };
  }
  const variant = raw.variant as VariantId;
  if (!Array.isArray(raw.days) || raw.days.length !== input.days) {
    return { ok: false, reason: '선택한 일정의 일수가 여행 기간과 맞지 않아요.' };
  }

  const byDay = new Map<number, Record<string, unknown>>();
  for (const dayRaw of raw.days) {
    if (!isRecord(dayRaw) || typeof dayRaw.day !== 'number') {
      return { ok: false, reason: '선택한 일정의 날짜 형식이 올바르지 않아요.' };
    }
    if (dayRaw.day < 1 || dayRaw.day > input.days || !Number.isInteger(dayRaw.day) || byDay.has(dayRaw.day)) {
      return { ok: false, reason: '선택한 일정의 날짜가 중복되었거나 범위를 벗어났어요.' };
    }
    byDay.set(dayRaw.day, dayRaw);
  }

  const days: DayPlan[] = [];
  for (let d = 1; d <= input.days; d += 1) {
    const dayRaw = byDay.get(d);
    if (!dayRaw) return { ok: false, reason: '선택한 일정에 빠진 날이 있어요.' };
    const dayNumber = d as TripDays;
    if (!REGIONS.includes(dayRaw.region as Region)) {
      return { ok: false, reason: '선택한 일정의 권역이 올바르지 않아요.' };
    }
    const region = dayRaw.region as Region;
    if (!Array.isArray(dayRaw.stops)) return { ok: false, reason: '선택한 일정의 장소 목록이 올바르지 않아요.' };
    const startParsed = parseStartMin(dayRaw.startMin);
    if (!startParsed.ok) return { ok: false, reason: '선택한 일정의 시작 시각이 올바르지 않아요.' };
    const startMin = startParsed.value;

    const seen = new Set<string>();
    const places = [];
    for (const stopRaw of dayRaw.stops) {
      if (!isRecord(stopRaw)) return { ok: false, reason: '선택한 일정의 장소 형식이 올바르지 않아요.' };
      if (stopRaw.isMealBreak === true || stopRaw.placeId === MEAL_PLACE_ID) continue;
      if (typeof stopRaw.placeId !== 'string') return { ok: false, reason: '선택한 일정의 장소 ID가 올바르지 않아요.' };
      const place = pack.places.find((p) => p.id === stopRaw.placeId);
      if (!place) return { ok: false, reason: `이 장소 팩에 없는 장소가 들어 있어요: ${stopRaw.placeId}` };
      if (place.region !== region) return { ok: false, reason: '같은 날에 다른 권역 장소가 섞여 있어요.' };
      if (seen.has(place.id)) return { ok: false, reason: '같은 날에 같은 장소가 두 번 들어 있어요.' };
      seen.add(place.id);
      places.push(place);
    }
    if (places.length > 4) return { ok: false, reason: '하루 장소는 4곳을 넘을 수 없어요.' };
    const effectiveStart = startMin ?? DAY_START_MIN;
    days.push(
      places.length === 0
        ? {
            day: dayNumber,
            region,
            stops: [],
            activeMin: 0,
            ...(startMin !== undefined ? { startMin } : {}),
          }
        : buildDayTimeline(places, input, dayNumber, variant, region, effectiveStart),
    );
  }

  const itinerary: Itinerary = {
    variant,
    label: VARIANT_META[variant].label,
    tagline: taglineForVariant(variant, input),
    seedOffset,
    days,
    totalTransferMin: days.reduce(
      (sum, day) => sum + day.stops.reduce((s, stop) => s + stop.transferMinFromPrev, 0),
      0,
    ),
    placeCount: days.reduce((sum, day) => sum + realStops(day).length, 0),
  };
  return { ok: true, itinerary };
}

/** 계획 객체 하나를 검증해 현재 장소 팩에 맞는 TripPlan으로 정리한다. */
function parsePlanObject(planRaw: Record<string, unknown>, pack: PlacePack, now: number): ImportResult {
  const inputResult = validateTripInput(planRaw.input);
  if (!inputResult.ok) {
    return { ok: false, reason: `여행 조건이 올바르지 않아요. ${inputResult.errors[0]}` };
  }
  const input = inputResult.value;

  const assumptions = parseAssumptions(planRaw.assumptions);
  if (!assumptions) return { ok: false, reason: '가정값이 올바르지 않아요. 0 이상의 정수와 상한을 확인해 주세요.' };

  const seedOffset =
    typeof planRaw.seedOffset === 'number' &&
    Number.isInteger(planRaw.seedOffset) &&
    planRaw.seedOffset >= 0 &&
    planRaw.seedOffset <= 1_000_000
      ? planRaw.seedOffset
      : 0;

  const selectedResult = parseSelected(planRaw.selected, input, seedOffset, pack);
  if (!selectedResult.ok) return { ok: false, reason: selectedResult.reason };
  if (planRaw.selected !== null && planRaw.selected !== undefined && !selectedResult.itinerary) {
    return { ok: false, reason: '선택한 일정을 읽지 못했어요.' };
  }

  const candidates = generateCandidates(input, pack, seedOffset);
  const rawId = typeof planRaw.id === 'string' ? planRaw.id.trim() : '';
  const createdAt =
    typeof planRaw.createdAt === 'number' && Number.isFinite(planRaw.createdAt) && planRaw.createdAt > 0
      ? planRaw.createdAt
      : now;
  const candidateNote =
    typeof planRaw.aiNote === 'string' ? Array.from(planRaw.aiNote.trim()).slice(0, 120).join('') : '';

  const plan: TripPlan = {
    id: rawId.length > 0 && rawId.length <= 100 ? rawId : `imported-${now}`,
    createdAt,
    updatedAt: now,
    input,
    assumptions,
    seedOffset,
    candidates,
    selectedVariant: selectedResult.itinerary?.variant ?? null,
    selected: selectedResult.itinerary,
    safetyChecks: normalizeSafetyChecks(planRaw.safetyChecks),
    saved: true,
  };
  if (candidateNote) plan.aiNote = candidateNote;
  return { ok: true, plan };
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false; reason: string } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, reason: 'JSON 파일을 읽을 수 없어요. 파일이 손상되지 않았는지 확인해 주세요.' };
  }
}

/**
 * 내보낸 계획 JSON을 검증해 현재 장소 팩에 맞는 TripPlan으로 정리한다.
 * - 봉투(app/version)와 버전이 다르면 거부
 * - 여행 조건·가정값·선택 일정 스키마 검증, 장소 ID는 현재 팩에 있어야 함
 * - 후보는 현재 입력·시드로 다시 만들고, API 키 등 알 수 없는 필드는 버린다.
 */
export function parseImportedPlan(
  text: string,
  pack: PlacePack = placePack,
  now: number = Date.now(),
): ImportResult {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const raw = parsed.value;
  if (!isRecord(raw) || raw.app !== EXPORT_APP_ID) {
    return { ok: false, reason: '모둠 여행 플래너에서 내보낸 계획 파일이 아니에요.' };
  }
  if (raw.version !== EXPORT_VERSION) {
    return { ok: false, reason: '지원하지 않는 계획 파일 버전이에요. version 1 파일만 가져올 수 있어요.' };
  }
  const planRaw = raw.plan;
  if (!isRecord(planRaw)) return { ok: false, reason: '계획 파일에 계획 내용이 없어요.' };
  return parsePlanObject(planRaw, pack, now);
}

/**
 * 전체 백업 JSON({ app, kind:'bundle', version:1, plans:[...] })을 검증해 계획 배열로 정리한다.
 * 계획이 하나라도 스키마에 맞지 않으면 전체를 거부한다(부분 복원으로 데이터가 섞이는 것을 막는다).
 */
export function parseImportedPlanBundle(
  text: string,
  pack: PlacePack = placePack,
  now: number = Date.now(),
): BundleImportResult {
  const parsed = parseJson(text);
  if (!parsed.ok) return parsed;
  const raw = parsed.value;
  if (!isRecord(raw) || raw.app !== EXPORT_APP_ID || raw.kind !== BUNDLE_KIND) {
    return { ok: false, reason: '모둠 여행 플래너 전체 백업 파일이 아니에요.' };
  }
  if (raw.version !== EXPORT_VERSION) {
    return { ok: false, reason: '지원하지 않는 백업 파일 버전이에요. version 1 파일만 가져올 수 있어요.' };
  }
  if (!Array.isArray(raw.plans) || raw.plans.length === 0) {
    return { ok: false, reason: '백업 파일에 계획이 없어요.' };
  }
  if (raw.plans.length > 50) {
    return { ok: false, reason: '백업 파일의 계획이 너무 많아요. 한 번에 50개까지만 가져올 수 있어요.' };
  }
  const plans: TripPlan[] = [];
  for (let i = 0; i < raw.plans.length; i += 1) {
    const planRaw = raw.plans[i];
    if (!isRecord(planRaw)) return { ok: false, reason: `${i + 1}번째 계획 형식이 올바르지 않아요.` };
    const result = parsePlanObject(planRaw, pack, now - i);
    if (!result.ok) return { ok: false, reason: `${i + 1}번째 계획: ${result.reason}` };
    plans.push(result.plan);
  }
  return { ok: true, plans };
}

// ───────────────────────── 공유 코드 (TP1.) ─────────────────────────

type ShareDay = { d: TripDays; r: Region; ids: string[]; sm?: number };

type ShareDTO = {
  v: 1;
  n: string;
  d: TripDays;
  p: number;
  b: number;
  r: Region;
  t: TripInput['transport'];
  st: TripInput['styles'];
  w: 0 | 1;
  a: number[];
  so: number;
  sv: VariantId | null;
  sel: ShareDay[] | null;
  c: string[];
  note?: string;
};

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToBytes(value: string): Uint8Array | null {
  try {
    const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * 계획을 짧은 텍스트 공유 코드로 만든다. 후보 목록·학생 이름·API 키는 넣지 않고,
 * 입력·가정값·선택 일정(장소 ID·권역·시작 시각)·체크리스트·AI 메모만 담는다.
 */
export function serializePlanShareCode(plan: TripPlan): string {
  const dto: ShareDTO = {
    v: 1,
    n: plan.input.groupAlias,
    d: plan.input.days,
    p: plan.input.people,
    b: plan.input.budgetPerPerson,
    r: plan.input.departureRegion,
    t: plan.input.transport,
    st: [...plan.input.styles],
    w: plan.input.rainIndoor ? 1 : 0,
    a: ASSUMPTION_KEYS.map((key) => plan.assumptions[key]),
    so: plan.seedOffset,
    sv: plan.selected?.variant ?? null,
    sel: plan.selected
      ? plan.selected.days.map((day) => ({
          d: day.day,
          r: day.region,
          ids: realStops(day).map((stop) => stop.placeId),
          ...(day.startMin !== undefined && day.startMin !== DAY_START_MIN ? { sm: day.startMin } : {}),
        }))
      : null,
    c: normalizeSafetyChecks(plan.safetyChecks),
    ...(plan.aiNote ? { note: plan.aiNote } : {}),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(dto));
  return `${SHARE_CODE_PREFIX}${bytesToBase64Url(bytes)}`;
}

/** 공유 코드를 검증해 새 계획으로 연다. 코드가 손상되었거나 장소 ID가 현재 팩에 없으면 거부한다. */
export function parsePlanShareCode(
  code: string,
  pack: PlacePack = placePack,
  now: number = Date.now(),
): ImportResult {
  const cleaned = code.replace(/\s+/g, '');
  if (!cleaned.startsWith(SHARE_CODE_PREFIX)) {
    return { ok: false, reason: '공유 코드는 TP1.로 시작해야 해요. 코드를 다시 확인해 주세요.' };
  }
  const bytes = base64UrlToBytes(cleaned.slice(SHARE_CODE_PREFIX.length));
  if (!bytes) return { ok: false, reason: '공유 코드를 읽을 수 없어요. 코드가 잘리지 않았는지 확인해 주세요.' };
  let dto: unknown;
  try {
    dto = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return { ok: false, reason: '공유 코드를 읽을 수 없어요. 코드가 잘리지 않았는지 확인해 주세요.' };
  }
  if (!isRecord(dto) || dto.v !== 1) {
    return { ok: false, reason: '지원하지 않는 공유 코드 버전이에요.' };
  }
  const assumptionsRaw: Record<string, unknown> = {};
  if (Array.isArray(dto.a) && dto.a.length === ASSUMPTION_KEYS.length) {
    ASSUMPTION_KEYS.forEach((key, i) => {
      assumptionsRaw[key] = (dto.a as unknown[])[i];
    });
  }
  let selectedRaw: unknown = null;
  if (dto.sv !== null && dto.sv !== undefined) {
    if (!Array.isArray(dto.sel)) return { ok: false, reason: '공유 코드의 선택 일정이 올바르지 않아요.' };
    selectedRaw = {
      variant: dto.sv,
      days: (dto.sel as unknown[]).map((day) => {
        if (!isRecord(day) || !Array.isArray(day.ids)) return day;
        return {
          day: day.d,
          region: day.r,
          ...(day.sm !== undefined ? { startMin: day.sm } : {}),
          stops: day.ids.map((placeId) => ({ placeId })),
        };
      }),
    };
  }
  const rawPlan: Record<string, unknown> = {
    id: `shared-${now}`,
    createdAt: now,
    updatedAt: now,
    input: {
      groupAlias: dto.n,
      days: dto.d,
      people: dto.p,
      budgetPerPerson: dto.b,
      departureRegion: dto.r,
      transport: dto.t,
      styles: dto.st,
      rainIndoor: dto.w === 1 ? true : dto.w === 0 ? false : dto.w,
    },
    assumptions: assumptionsRaw,
    seedOffset: dto.so,
    selected: selectedRaw,
    safetyChecks: dto.c,
    aiNote: dto.note,
    saved: true,
  };
  return parsePlanObject(rawPlan, pack, now);
}
