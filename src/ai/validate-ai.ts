import { placePack } from '../data/place-pack';
import { allowedRegionsFor, placeScore } from '../domain/recommend';
import { realStops } from '../domain/timeline';
import type {
  AiAdjustRequest,
  AiAdjustResponse,
  PlacePack,
  Region,
  TripInput,
  TripPlan,
} from '../domain/types';

export const AI_MAX_REQUEST_CHARS = 200;
export const AI_MAX_NOTE_CHARS = 120;
export const AI_MAX_CANDIDATES = 24;
export const AI_MAX_STOPS_PER_DAY = 4;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function codePointLength(text: string): number {
  return Array.from(text).length;
}

function truncateCodePoints(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length <= max ? text : chars.slice(0, max).join('');
}

/**
 * AI에 보낼 요청을 만든다.
 * - 모둠 별칭(groupAlias)은 빈 문자열로 지워 보내지 않는다.
 * - 후보 장소는 출발 권역 인접 권역 + 현재 일정 권역에서 최대 24곳.
 * - 현재 일정은 장소 ID 순서만 보낸다(식사 휴식 제외).
 */
export function buildAiAdjustRequest(
  plan: TripPlan,
  requestText: string,
  pack: PlacePack = placePack,
): AiAdjustRequest {
  const allowed = new Set<Region>(allowedRegionsFor(plan.input, pack));
  if (plan.selected) {
    for (const day of plan.selected.days) allowed.add(day.region);
  }

  const candidates = pack.places
    .filter((p) => allowed.has(p.region))
    .map((p) => ({ place: p, score: placeScore(p, plan.input) }))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.place.id.localeCompare(b.place.id);
    })
    .slice(0, AI_MAX_CANDIDATES)
    .map(({ place }) => ({
      id: place.id,
      name: place.name,
      tags: [...place.tags],
      indoor: place.indoor,
      durationMin: place.durationMin,
      costPerPerson: place.costPerPerson,
    }));

  // 학생 이름·별칭·메모·안전 체크·키는 보내지 않는다.
  const input: TripInput = {
    groupAlias: '',
    days: plan.input.days,
    people: plan.input.people,
    budgetPerPerson: plan.input.budgetPerPerson,
    departureRegion: plan.input.departureRegion,
    transport: plan.input.transport,
    styles: [...plan.input.styles],
    rainIndoor: plan.input.rainIndoor,
  };

  return {
    request: truncateCodePoints(requestText.trim(), AI_MAX_REQUEST_CHARS),
    input,
    assumptions: { ...plan.assumptions },
    current: {
      days: plan.selected
        ? plan.selected.days.map((day) => ({
            day: day.day,
            placeIds: realStops(day).map((stop) => stop.placeId),
          }))
        : [],
    },
    candidates,
  };
}

export type AiValidationResult =
  | { ok: true; value: AiAdjustResponse }
  | { ok: false; reason: string };

/**
 * AI 응답 검증 (설계 문서 §4.7).
 * - days 개수 = 여행 일수, 각 날 1~4곳
 * - 모든 장소 ID가 제공한 후보 목록에 있어야 함(하나라도 벗어나면 전체 거부)
 * - 전체 일정에서 장소 ID 중복 금지
 * - note는 문자열이며 120자(코드 포인트) 이하
 * 통과해도 자동 적용하지 않으며, 호출자가 학생 확인 뒤에만 적용한다.
 */
export function validateAiAdjustment(raw: unknown, req: AiAdjustRequest): AiValidationResult {
  if (!isRecord(raw)) return { ok: false, reason: '응답이 JSON 객체가 아니에요.' };

  const expectedDays = Array.from({ length: req.input.days }, (_, i) => i + 1);
  if (!Array.isArray(raw.days)) return { ok: false, reason: 'days 배열이 없어요.' };
  if (raw.days.length !== expectedDays.length) {
    return { ok: false, reason: '일수 불일치: 여행 일수와 응답의 날 수가 달라요.' };
  }

  const allowedIds = new Set(req.candidates.slice(0, AI_MAX_CANDIDATES).map((c) => c.id));
  const seenDays = new Set<number>();
  const usedPlaceIds = new Set<string>();
  const parsedDays: { day: number; placeIds: string[] }[] = [];

  for (const dayRaw of raw.days) {
    if (!isRecord(dayRaw)) return { ok: false, reason: '일정 항목이 객체가 아니에요.' };
    const day = dayRaw.day;
    if (typeof day !== 'number' || !Number.isInteger(day) || !expectedDays.includes(day)) {
      return { ok: false, reason: `알 수 없는 날짜예요: ${String(day)}` };
    }
    if (seenDays.has(day)) return { ok: false, reason: `같은 날짜가 두 번 들어 있어요: ${day}일차` };
    seenDays.add(day);

    if (!Array.isArray(dayRaw.placeIds)) return { ok: false, reason: `${day}일차 placeIds가 배열이 아니에요.` };
    if (dayRaw.placeIds.length < 1 || dayRaw.placeIds.length > AI_MAX_STOPS_PER_DAY) {
      return { ok: false, reason: `${day}일차 장소는 1~4곳이어야 해요.` };
    }

    const placeIds: string[] = [];
    for (const idRaw of dayRaw.placeIds) {
      if (typeof idRaw !== 'string') return { ok: false, reason: `${day}일차 장소 ID가 문자열이 아니에요.` };
      if (!allowedIds.has(idRaw)) {
        return { ok: false, reason: `제공한 후보 목록에 없는 장소 ID예요: ${idRaw}` };
      }
      if (usedPlaceIds.has(idRaw)) {
        return { ok: false, reason: `같은 장소가 일정에 두 번 들어 있어요: ${idRaw}` };
      }
      usedPlaceIds.add(idRaw);
      placeIds.push(idRaw);
    }
    parsedDays.push({ day, placeIds });
  }

  if (seenDays.size !== expectedDays.length) {
    return { ok: false, reason: '일수 불일치: 빠진 날이 있어요.' };
  }

  if (typeof raw.note !== 'string') return { ok: false, reason: 'note가 문자열이 아니에요.' };
  const note = raw.note.trim();
  if (codePointLength(note) > AI_MAX_NOTE_CHARS) {
    return { ok: false, reason: `note가 ${AI_MAX_NOTE_CHARS}자를 넘어요.` };
  }

  parsedDays.sort((a, b) => a.day - b.day);
  return { ok: true, value: { days: parsedDays, note } };
}
