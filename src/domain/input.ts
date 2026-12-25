import {
  BUDGET_STEP,
  MAX_BUDGET,
  MAX_PEOPLE,
  MIN_BUDGET,
  MIN_PEOPLE,
  PLACE_TAGS,
  REGIONS,
  TRANSPORTS,
  type PlaceTag,
  type Region,
  type Transport,
  type TripInput,
} from './types';

/** 제어문자를 지우고 앞뒤 공백을 정리한 별칭. 최대 20자(코드 포인트 기준)로 자른다. */
export function sanitizeGroupAlias(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  return Array.from(cleaned).slice(0, 20).join('');
}

export function defaultInput(): TripInput {
  return {
    groupAlias: '',
    days: 1,
    people: 4,
    budgetPerPerson: 30_000,
    departureRegion: '수도권',
    transport: 'transit',
    styles: [],
    rainIndoor: false,
  };
}

export type InputField = 'groupAlias' | 'days' | 'people' | 'budgetPerPerson' | 'departureRegion' | 'transport' | 'styles' | 'rainIndoor';
export type InputFieldErrors = Partial<Record<InputField, string>>;

export type TripInputValidation =
  | { ok: true; value: TripInput }
  | { ok: false; errors: string[]; fieldErrors: InputFieldErrors };

export function validateTripInput(raw: unknown): TripInputValidation {
  const fieldErrors: InputFieldErrors = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['여행 조건 형식이 올바르지 않아요.'], fieldErrors: {} };
  }
  const r = raw as Record<string, unknown>;

  let groupAlias = '';
  if (typeof r.groupAlias !== 'string') {
    fieldErrors.groupAlias = '모둠 별칭은 문자열이어야 해요.';
  } else {
    const cleaned = r.groupAlias.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    if (Array.from(cleaned).length > 20) fieldErrors.groupAlias = '모둠 별칭은 20자까지 쓸 수 있어요.';
    else groupAlias = cleaned;
  }

  const days = r.days;
  if (days !== 1 && days !== 2 && days !== 3) fieldErrors.days = '기간은 1일, 1박 2일, 2박 3일 중에서 골라 주세요.';

  const people = r.people;
  if (typeof people !== 'number' || !Number.isInteger(people) || people < MIN_PEOPLE || people > MAX_PEOPLE) {
    fieldErrors.people = `인원은 ${MIN_PEOPLE}~${MAX_PEOPLE}명 사이 정수여야 해요.`;
  }

  const budget = r.budgetPerPerson;
  if (
    typeof budget !== 'number' ||
    !Number.isInteger(budget) ||
    budget < MIN_BUDGET ||
    budget > MAX_BUDGET ||
    budget % BUDGET_STEP !== 0
  ) {
    fieldErrors.budgetPerPerson = '1인당 예산은 1만~50만 원 사이에서 1만 원 단위로 정해 주세요.';
  }

  if (!REGIONS.includes(r.departureRegion as Region)) {
    fieldErrors.departureRegion = '출발 권역을 골라 주세요.';
  }
  if (!TRANSPORTS.includes(r.transport as Transport)) {
    fieldErrors.transport = '이동 수단을 골라 주세요.';
  }

  let styles: PlaceTag[] = [];
  if (!Array.isArray(r.styles) || r.styles.length > 2 || r.styles.some((s) => !PLACE_TAGS.includes(s as PlaceTag))) {
    fieldErrors.styles = '스타일은 허용된 태그 중 최대 2개까지 고를 수 있어요.';
  } else {
    const unique = Array.from(new Set(r.styles as PlaceTag[]));
    if (unique.length !== r.styles.length) fieldErrors.styles = '같은 스타일을 두 번 고를 수 없어요.';
    else styles = unique;
  }

  if (typeof r.rainIndoor !== 'boolean') fieldErrors.rainIndoor = '우천 시 실내 우선 설정이 올바르지 않아요.';

  const errors = Object.values(fieldErrors).filter((v): v is string => Boolean(v));
  if (errors.length > 0) return { ok: false, errors, fieldErrors };

  return {
    ok: true,
    value: {
      groupAlias,
      days: days as TripInput['days'],
      people: people as number,
      budgetPerPerson: budget as number,
      departureRegion: r.departureRegion as Region,
      transport: r.transport as Transport,
      styles,
      rainIndoor: r.rainIndoor as boolean,
    },
  };
}
