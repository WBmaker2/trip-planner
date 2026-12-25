import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearApiKey,
  getApiKey,
  isApiKeyRemembered,
  maskApiKey,
  setApiKey,
} from '../../src/ai/api-key';
import { placePack } from '../../src/data/place-pack';
import { parseImportedPlan, serializePlan } from '../../src/domain/plan-io';
import { generateCandidates } from '../../src/domain/recommend';
import {
  STORAGE_KEYS,
  loadCurrentPlanId,
  loadLastBackupAt,
  loadPlans,
  loadSettings,
  saveCurrentPlanId,
  saveLastBackupAt,
  savePlans,
  saveSettings,
} from '../../src/storage/local';
import { MemoryStorage, installFakeStorage } from './fake-storage';
import { clone, makePlan, sampleInput } from './helpers';

let storage: { local: MemoryStorage; session: MemoryStorage };

beforeEach(() => {
  storage = installFakeStorage();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function plansWithTimestamps(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const plan = makePlan();
    plan.id = `plan-${i + 1}`;
    plan.input.groupAlias = `모둠 ${i + 1}`;
    plan.updatedAt = 1000 + i;
    plan.createdAt = 1000 + i;
    return plan;
  });
}

describe('계획 저장소', () => {
  it('계획을 저장하고 최신 수정순으로 최대 12개(교실 모드 상한)까지 불러온다', () => {
    const plans = plansWithTimestamps(14);
    expect(savePlans(plans)).toBe(true);
    const loaded = loadPlans();
    expect(loaded).toHaveLength(12);
    expect(loaded[0].id).toBe('plan-14');
    expect(loaded[11].id).toBe('plan-3');
    expect(storage.local.getItem(STORAGE_KEYS.plans)).toContain('plan-14');
  });

  it('저장된 값이 없거나 망가졌거나 배열이 아니면 빈 배열을 돌려준다', () => {
    expect(loadPlans()).toEqual([]);
    storage.local.setItem(STORAGE_KEYS.plans, '{broken');
    expect(loadPlans()).toEqual([]);
    storage.local.setItem(STORAGE_KEYS.plans, JSON.stringify({ not: 'array' }));
    expect(loadPlans()).toEqual([]);
  });

  it('형태가 잘못된 계획 항목은 걸러 낸다', () => {
    const valid = makePlan();
    valid.updatedAt = 10;
    storage.local.setItem(
      STORAGE_KEYS.plans,
      JSON.stringify([valid, { id: 'bad' }, null, { ...valid, id: 'no-input', input: null }]),
    );
    const loaded = loadPlans();
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe(valid.id);
  });

  it('저장소에 쓸 수 없으면 false를 돌려주고 예외를 던지지 않는다', () => {
    const broken: Storage = {
      length: 0,
      clear: () => undefined,
      getItem: () => null,
      key: () => null,
      removeItem: () => undefined,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    vi.stubGlobal('localStorage', broken);
    expect(savePlans([makePlan()])).toBe(false);
    expect(loadPlans()).toEqual([]);
  });

  it('currentPlanId를 저장하고 삭제한다', () => {
    expect(loadCurrentPlanId()).toBeNull();
    saveCurrentPlanId('plan-1');
    expect(loadCurrentPlanId()).toBe('plan-1');
    expect(storage.local.getItem(STORAGE_KEYS.currentPlanId)).toBe('plan-1');
    saveCurrentPlanId(null);
    expect(loadCurrentPlanId()).toBeNull();
  });
});

describe('설정 저장소', () => {
  it('기본 설정을 돌려주고 저장한 설정을 읽는다', () => {
    const defaults = {
      theme: 'light',
      fontSize: 'default',
      reducedMotion: false,
      highContrast: false,
      classroomMode: false,
      aiModel: 'gemini-2.5-flash',
    };
    expect(loadSettings()).toEqual(defaults);
    const next = {
      theme: 'dark' as const,
      fontSize: 'large' as const,
      reducedMotion: true,
      highContrast: true,
      classroomMode: true,
      aiModel: 'gemini-2.5-pro' as const,
    };
    expect(saveSettings(next)).toBe(true);
    expect(loadSettings()).toEqual(next);
  });

  it('v1.0 설정처럼 새 필드가 없으면 기본값으로 보완한다(마이그레이션)', () => {
    storage.local.setItem(STORAGE_KEYS.settings, JSON.stringify({ theme: 'dark', fontSize: 'large', reducedMotion: true }));
    expect(loadSettings()).toEqual({
      theme: 'dark',
      fontSize: 'large',
      reducedMotion: true,
      highContrast: false,
      classroomMode: false,
      aiModel: 'gemini-2.5-flash',
    });
  });

  it('잘못된 값은 기본값으로 보정한다', () => {
    storage.local.setItem(
      STORAGE_KEYS.settings,
      JSON.stringify({ theme: 'neon', fontSize: 12, reducedMotion: 'yes', highContrast: 'x', classroomMode: 1, aiModel: 'evil-model' }),
    );
    expect(loadSettings()).toEqual({
      theme: 'light',
      fontSize: 'default',
      reducedMotion: false,
      highContrast: false,
      classroomMode: false,
      aiModel: 'gemini-2.5-flash',
    });
    storage.local.setItem(STORAGE_KEYS.settings, 'broken');
    expect(loadSettings()).toEqual({
      theme: 'light',
      fontSize: 'default',
      reducedMotion: false,
      highContrast: false,
      classroomMode: false,
      aiModel: 'gemini-2.5-flash',
    });
  });

  it('마지막 전체 백업 시각을 저장하고 읽는다', () => {
    expect(loadLastBackupAt()).toBeNull();
    saveLastBackupAt(1_700_000_000_000);
    expect(loadLastBackupAt()).toBe(1_700_000_000_000);
    expect(storage.local.getItem(STORAGE_KEYS.lastBackupAt)).toBe('1700000000000');
    saveLastBackupAt(null);
    expect(loadLastBackupAt()).toBeNull();
  });
});

describe('API 키 보관', () => {
  it('기본은 sessionStorage에만 저장한다', () => {
    expect(getApiKey()).toBe('');
    expect(setApiKey('  AIzaTESTKEY123456  ', false)).toBe('AIzaTESTKEY123456');
    expect(getApiKey()).toBe('AIzaTESTKEY123456');
    expect(storage.session.getItem(STORAGE_KEYS.apiKey)).toBe('AIzaTESTKEY123456');
    expect(storage.local.getItem(STORAGE_KEYS.apiKey)).toBeNull();
    expect(isApiKeyRemembered()).toBe(false);
  });

  it('"이 기기에 저장"을 켜면 localStorage에만 저장한다', () => {
    setApiKey('AIzaTESTKEY123456', false);
    setApiKey('AIzaOTHERKEY987654', true);
    expect(getApiKey()).toBe('AIzaOTHERKEY987654');
    expect(storage.local.getItem(STORAGE_KEYS.apiKey)).toBe('AIzaOTHERKEY987654');
    expect(storage.session.getItem(STORAGE_KEYS.apiKey)).toBeNull();
    expect(isApiKeyRemembered()).toBe(true);
  });

  it('빈 키를 저장하거나 삭제하면 두 저장소에서 모두 지운다', () => {
    setApiKey('AIzaTESTKEY123456', true);
    setApiKey('   ', true);
    expect(getApiKey()).toBe('');
    expect(storage.local.getItem(STORAGE_KEYS.apiKey)).toBeNull();
    expect(storage.session.getItem(STORAGE_KEYS.apiKey)).toBeNull();

    setApiKey('AIzaTESTKEY123456', false);
    clearApiKey();
    expect(getApiKey()).toBe('');
    expect(isApiKeyRemembered()).toBe(false);
  });

  it('마스킹은 앞 4자와 뒤 4자만 남기고 가운데를 가린다', () => {
    expect(maskApiKey('')).toBe('');
    expect(maskApiKey('short')).toBe('•••••');
    expect(maskApiKey('12345678')).toBe('••••••••');
    expect(maskApiKey('AIzaTESTKEY123456')).toBe('AIza••••••••3456');
    expect(maskApiKey('AIzaTESTKEY123456')).not.toContain('TESTKEY');
  });
});

describe('계획 내보내기·가져오기 (plan-io)', () => {
  function richPlan() {
    const plan = makePlan(sampleInput({ groupAlias: '2학년 3반 2모둠', days: 2 }), {
      variant: 'core',
      seedOffset: 2,
      assumptions: { lunch: 12000, roundTripExtra: 5000, contingencyPct: 15 },
    });
    plan.safetyChecks = ['weather', 'school-policy', 'official-info'];
    plan.aiNote = '둘째 날 오후는 실내 위주로 바꿨어요.';
    plan.saved = true;
    return plan;
  }

  it('내보내기 JSON은 버전 봉투를 쓰고 API 키를 포함하지 않는다', () => {
    setApiKey('AIzaSUPERSECRETKEY9999', true);
    const plan = richPlan();
    const text = serializePlan(plan, 1_700_000_000_000);
    expect(text).not.toContain('AIzaSUPERSECRETKEY9999');
    expect(text).not.toContain('apiKey');
    const raw = JSON.parse(text);
    expect(raw.app).toBe('trip-planner');
    expect(raw.version).toBe(1);
    expect(raw.exportedAt).toBe(new Date(1_700_000_000_000).toISOString());
    expect(Object.keys(raw.plan).sort()).toEqual([
      'aiNote',
      'assumptions',
      'candidates',
      'createdAt',
      'id',
      'input',
      'safetyChecks',
      'saved',
      'seedOffset',
      'selected',
      'selectedVariant',
      'updatedAt',
    ]);
  });

  it('내보낸 계획을 다시 가져오면 조건·가정값·선택 일정·체크리스트가 유지된다', () => {
    const plan = richPlan();
    const text = serializePlan(plan, 1_700_000_000_000);
    const parsed = parseImportedPlan(text, placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const imported = parsed.plan;
    expect(imported.id).toBe(plan.id);
    expect(imported.input).toEqual(plan.input);
    expect(imported.assumptions).toEqual(plan.assumptions);
    expect(imported.selectedVariant).toBe('core');
    expect(imported.safetyChecks).toEqual(['weather', 'school-policy', 'official-info']);
    expect(imported.aiNote).toBe('둘째 날 오후는 실내 위주로 바꿨어요.');
    expect(imported.saved).toBe(true);
    expect(imported.createdAt).toBe(plan.createdAt);
    expect(imported.updatedAt).toBe(1_800_000_000_000);
    expect(imported.selected!.days.map((d) => d.region)).toEqual(plan.selected!.days.map((d) => d.region));
    for (let i = 0; i < plan.selected!.days.length; i += 1) {
      const before = plan.selected!.days[i].stops.filter((s) => !s.isMealBreak).map((s) => s.placeId);
      const after = imported.selected!.days[i].stops.filter((s) => !s.isMealBreak).map((s) => s.placeId);
      expect(after).toEqual(before);
    }
    expect(imported.candidates).toEqual(generateCandidates(plan.input, placePack, plan.seedOffset));
  });

  it('알 수 없는 필드와 API 키처럼 보이는 값은 버린다', () => {
    const plan = richPlan();
    const raw = JSON.parse(serializePlan(plan));
    raw.apiKey = 'AIzaLEAK';
    raw.plan.apiKey = 'AIzaLEAK';
    raw.plan.input.apiKey = 'AIzaLEAK';
    raw.plan.selected.apiKey = 'AIzaLEAK';
    const parsed = parseImportedPlan(JSON.stringify(raw), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(JSON.stringify(parsed.plan)).not.toContain('AIzaLEAK');
      expect(JSON.stringify(parsed.plan)).not.toContain('apiKey');
    }
  });

  it('JSON이 깨졌거나 앱 식별자·버전이 다르면 거부한다', () => {
    expect(parseImportedPlan('{broken')).toMatchObject({ ok: false });
    expect(parseImportedPlan(JSON.stringify({ app: 'other', version: 1, plan: {} }))).toMatchObject({ ok: false });
    const text = serializePlan(richPlan());
    const wrongVersion = JSON.parse(text);
    wrongVersion.version = 2;
    const result = parseImportedPlan(JSON.stringify(wrongVersion));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('버전');
    expect(parseImportedPlan(JSON.stringify({ app: 'trip-planner', version: 1 }))).toMatchObject({ ok: false });
  });

  it('여행 조건·가정값이 스키마에 맞지 않으면 거부한다', () => {
    const base = JSON.parse(serializePlan(richPlan()));
    const badPeople = clone(base);
    badPeople.plan.input.people = 1;
    expect(parseImportedPlan(JSON.stringify(badPeople)).ok).toBe(false);

    const badBudget = clone(base);
    badBudget.plan.input.budgetPerPerson = 35000;
    expect(parseImportedPlan(JSON.stringify(badBudget)).ok).toBe(false);

    const badStyles = clone(base);
    badStyles.plan.input.styles = ['역사·문화', '자연·체험', '과학·기술'];
    expect(parseImportedPlan(JSON.stringify(badStyles)).ok).toBe(false);

    const badAssumptions = clone(base);
    badAssumptions.plan.assumptions.lunch = -1;
    expect(parseImportedPlan(JSON.stringify(badAssumptions)).ok).toBe(false);
  });

  it('선택 일정의 장소가 현재 팩에 없거나 중복·권역 혼합·5곳이면 거부한다', () => {
    const base = JSON.parse(serializePlan(richPlan()));

    const unknown = clone(base);
    unknown.plan.selected.days[0].stops[0].placeId = 'not-in-pack';
    expect(parseImportedPlan(JSON.stringify(unknown)).ok).toBe(false);

    const duplicate = clone(base);
    const firstPlaceId = duplicate.plan.selected.days[0].stops.find((s: { isMealBreak?: boolean }) => !s.isMealBreak).placeId;
    const secondReal = duplicate.plan.selected.days[0].stops.filter((s: { isMealBreak?: boolean }) => !s.isMealBreak)[1];
    secondReal.placeId = firstPlaceId;
    expect(parseImportedPlan(JSON.stringify(duplicate)).ok).toBe(false);

    const mixedRegion = clone(base);
    const firstReal = mixedRegion.plan.selected.days[0].stops.find((s: { isMealBreak?: boolean }) => !s.isMealBreak);
    firstReal.placeId = 'sample-gangwon-01';
    expect(parseImportedPlan(JSON.stringify(mixedRegion)).ok).toBe(false);

    const tooMany = clone(base);
    const realStops = tooMany.plan.selected.days[0].stops.filter((s: { isMealBreak?: boolean }) => !s.isMealBreak);
    const template = clone(realStops[0]);
    const extraIds = ['sample-capital-04', 'sample-capital-05', 'sample-capital-06'];
    extraIds.forEach((id: string, i: number) => {
      tooMany.plan.selected.days[0].stops.push({ ...template, id: `extra-${i}`, placeId: id });
    });
    expect(tooMany.plan.selected.days[0].stops.filter((s: { isMealBreak?: boolean }) => !s.isMealBreak).length).toBeGreaterThan(4);
    expect(parseImportedPlan(JSON.stringify(tooMany)).ok).toBe(false);
  });

  it('선택 일정의 일수·날짜·코스 종류가 맞지 않으면 거부한다', () => {
    const base = JSON.parse(serializePlan(richPlan()));

    const fewerDays = clone(base);
    fewerDays.plan.selected.days = [fewerDays.plan.selected.days[0]];
    expect(parseImportedPlan(JSON.stringify(fewerDays)).ok).toBe(false);

    const badDay = clone(base);
    badDay.plan.selected.days[1].day = 1;
    expect(parseImportedPlan(JSON.stringify(badDay)).ok).toBe(false);

    const badVariant = clone(base);
    badVariant.plan.selected.variant = 'luxury';
    expect(parseImportedPlan(JSON.stringify(badVariant)).ok).toBe(false);
  });

  it('선택한 코스가 없는 계획도 가져올 수 있다', () => {
    const plan = makePlan();
    plan.selected = null;
    plan.selectedVariant = null;
    plan.saved = false;
    const parsed = parseImportedPlan(serializePlan(plan), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.selected).toBeNull();
      expect(parsed.plan.selectedVariant).toBeNull();
      expect(parsed.plan.saved).toBe(true);
      expect(parsed.plan.candidates).toHaveLength(3);
    }
  });

  it('선택 일정의 식사 휴식 stop은 무시하고 실제 장소만으로 타임라인을 다시 만든다', () => {
    const base = JSON.parse(serializePlan(richPlan()));
    const day = base.plan.selected.days[0];
    day.stops.push({
      id: 'fake-meal',
      placeId: '__lunch__',
      arriveAt: '23:00',
      stayMin: 999,
      transferMinFromPrev: 0,
      transferKmFromPrev: 0,
      costPerPerson: 99999,
      isMealBreak: true,
    });
    const parsed = parseImportedPlan(JSON.stringify(base), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.selected!.days[0].stops.some((s) => s.stayMin === 999)).toBe(false);
      const meal = parsed.plan.selected!.days[0].stops.find((s) => s.isMealBreak);
      if (meal) expect(meal.stayMin).toBe(60);
    }
  });

  it('안전 체크리스트 ID는 허용된 것만 남긴다', () => {
    const base = JSON.parse(serializePlan(richPlan()));
    base.plan.safetyChecks = ['weather', 'hack', 'official-info', 'weather'];
    const parsed = parseImportedPlan(JSON.stringify(base), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.plan.safetyChecks).toEqual(['weather', 'official-info']);
  });
});
