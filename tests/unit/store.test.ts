import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getApiKey, setApiKey } from '../../src/ai/api-key';
import { buildAiAdjustRequest } from '../../src/ai/validate-ai';
import { placePack } from '../../src/data/place-pack';
import { defaultAssumptions } from '../../src/domain/costs';
import { defaultInput } from '../../src/domain/input';
import { candidatesSignature } from '../../src/domain/recommend';
import { STORAGE_KEYS, loadPlans, loadSettings } from '../../src/storage/local';
import { installFakeStorage, type MemoryStorage } from './fake-storage';
import { clone, sampleInput } from './helpers';

type Store = typeof import('../../src/app/store');

let store: Store;
let storage: { local: MemoryStorage; session: MemoryStorage };
let clock: number;

beforeEach(async () => {
  vi.resetModules();
  storage = installFakeStorage();
  clock = 1_700_000_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => {
    clock += 1000;
    return clock;
  });
  store = await import('../../src/app/store');
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function persistedPlans() {
  return JSON.parse(storage.local.getItem(STORAGE_KEYS.plans) ?? '[]') as { id: string; input: { groupAlias: string } }[];
}

function create(alias: string) {
  const result = store.createPlan(sampleInput({ groupAlias: alias }));
  if (!result.ok) throw new Error('계획 생성 실패');
  return result.plan;
}

describe('계획 생성과 후보 선택', () => {
  it('새 계획은 후보 3개와 기본 가정값을 만들고 localStorage·currentPlanId에 저장한다', () => {
    const result = store.createPlan(sampleInput({ groupAlias: 'A모둠' }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const plan = result.plan;
    expect(plan.id).toBeTruthy();
    expect(plan.candidates).toHaveLength(3);
    expect(plan.selected).toBeNull();
    expect(plan.selectedVariant).toBeNull();
    expect(plan.assumptions).toEqual(defaultAssumptions());
    expect(plan.saved).toBe(false);
    expect(plan.safetyChecks).toEqual([]);
    expect(plan.seedOffset).toBe(0);
    expect(store.getCurrentPlan()?.id).toBe(plan.id);
    expect(persistedPlans()).toHaveLength(1);
    expect(storage.local.getItem(STORAGE_KEYS.currentPlanId)).toBe(plan.id);
  });

  it('잘못된 입력이면 계획을 만들지 않는다', () => {
    const result = store.createPlan(sampleInput({ people: 1 }));
    expect(result).toMatchObject({ ok: false, reason: 'invalid' });
    expect(store.getState().plans).toHaveLength(0);
  });

  it('후보를 선택하면 selected와 selectedVariant가 정해지고 저장된다', () => {
    const plan = create('A모둠');
    expect(store.selectCandidate('core')).toBe(true);
    const selected = store.getCurrentPlan()!;
    expect(selected.selectedVariant).toBe('core');
    expect(selected.selected?.variant).toBe('core');
    expect(selected.selected?.placeCount).toBe(3);
    expect(selected.saved).toBe(false);
    // 후보 객체를 복사해 두므로 원본 후보를 나중에 바꿔도 선택 일정은 별개다.
    expect(selected.selected).not.toBe(selected.candidates.find((c) => c.variant === 'core'));
    expect(store.selectCandidate('nope' as never)).toBe(false);
    expect(store.getCurrentPlan()?.id).toBe(plan.id);
  });

  it('계획 저장 버튼은 saved를 true로 만들고 유지한다', () => {
    create('A모둠');
    store.selectCandidate('core');
    expect(store.saveCurrentPlan()).toBe(true);
    expect(store.getCurrentPlan()?.saved).toBe(true);
    expect(persistedPlans()).toHaveLength(1);
    // 저장된 계획을 편집해도 saved는 유지된다.
    const reals = store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak);
    expect(store.removeStop(1, reals[0].id)).toBe(true);
    expect(store.getCurrentPlan()?.saved).toBe(true);
  });

  it('계획이 없을 때 편집·저장·토글은 false를 돌려준다', () => {
    expect(store.saveCurrentPlan()).toBe(false);
    expect(store.selectCandidate('core')).toBe(false);
    expect(store.moveStop(1, 'x', 1)).toBe(false);
    expect(store.removeStop(1, 'x')).toBe(false);
    expect(store.replaceStop(1, 'x', 'sample-capital-01')).toBe(false);
    expect(store.addStop(1, 'sample-capital-01')).toBe(false);
    expect(store.toggleSafetyCheck('weather')).toBe(false);
    expect(store.toggleMapOpen()).toBe(false);
    expect(store.toggleAssumptionsOpen()).toBe(false);
    expect(store.applyAiSuggestion({ days: [{ day: 1, placeIds: [] }], note: '' })).toBe(false);
  });
});

describe('일정 편집 액션', () => {
  it('추가·교체·이동·삭제가 즉시 반영되고 저장소에도 기록된다', () => {
    create('편집 모둠');
    store.selectCandidate('core');
    const initial = clone(store.getCurrentPlan()!.selected!);
    const reals = initial.days[0].stops.filter((s) => !s.isMealBreak);
    expect(reals).toHaveLength(3);

    // 둘째 자리를 위로 이동
    expect(store.moveStop(1, reals[1].id, -1)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak)[0].id).toBe(reals[1].id);

    // 같은 권역 새 장소 추가 → 4곳
    const usedIds = new Set(initial.days[0].stops.map((s) => s.placeId));
    const unused = placePack.places.filter((p) => p.region === '수도권' && !usedIds.has(p.id));
    expect(unused.length).toBeGreaterThanOrEqual(2);
    expect(store.addStop(1, unused[0].id)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak)).toHaveLength(4);
    // 5번째는 거부
    expect(store.addStop(1, unused[1].id)).toBe(false);

    // 장소 교체
    const beforeReplace = store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak);
    const target = beforeReplace[3];
    expect(store.replaceStop(1, target.id, unused[1].id)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].stops.some((s) => s.placeId === unused[1].id)).toBe(true);
    // 다른 권역 교체는 거부
    expect(store.replaceStop(1, target.id, 'sample-gangwon-01')).toBe(false);

    // 삭제
    const currentReals = store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak);
    expect(store.removeStop(1, currentReals[0].id)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].stops.filter((s) => !s.isMealBreak)).toHaveLength(3);

    const stored = persistedPlans();
    expect(stored).toHaveLength(1);
    expect(JSON.parse(storage.local.getItem(STORAGE_KEYS.plans) ?? '[]')[0].selected.placeCount).toBe(3);
  });

  it('없는 날짜·stopId·장소 편집은 false를 돌려주고 상태를 바꾸지 않는다', () => {
    create('편집 모둠');
    store.selectCandidate('core');
    const before = clone(store.getCurrentPlan());
    expect(store.moveStop(9 as never, 'x', 1)).toBe(false);
    expect(store.removeStop(1, 'no-such-stop')).toBe(false);
    expect(store.replaceStop(1, 'no-such-stop', 'sample-capital-01')).toBe(false);
    expect(store.addStop(1, 'no-such-place')).toBe(false);
    expect(store.getCurrentPlan()).toEqual(before);
  });
});

describe('가정값·안전 체크리스트', () => {
  it('가정값을 바꾸면 계획에 저장되고 잘못된 값은 거부한다', () => {
    create('가정 모둠');
    store.selectCandidate('core');
    const base = store.getCurrentPlan()!.assumptions;
    expect(store.updateAssumptions({ ...base, lunch: 12000, contingencyPct: 0 })).toBe(true);
    expect(store.getCurrentPlan()!.assumptions.lunch).toBe(12000);
    expect(store.getCurrentPlan()!.assumptions.contingencyPct).toBe(0);
    expect(store.updateAssumptions({ ...base, lunch: -1 })).toBe(false);
    expect(store.updateAssumptions({ ...base, contingencyPct: 31 })).toBe(false);
    expect(store.getCurrentPlan()!.assumptions.lunch).toBe(12000);

    expect(store.resetAssumptions()).toBe(true);
    expect(store.getCurrentPlan()!.assumptions).toEqual(defaultAssumptions());
    // 이미 기본값이면 변경 없음(false)
    expect(store.resetAssumptions()).toBe(false);
  });

  it('silent 가정값 갱신은 저장하지만 구독자에게 알리지 않는다(가정값 패널 입력용)', () => {
    create('가정 모둠');
    store.selectCandidate('core');
    let calls = 0;
    store.subscribe(() => {
      calls += 1;
    });
    const base = store.getCurrentPlan()!.assumptions;
    expect(store.updateAssumptions({ ...base, lunch: 13000 }, { silent: true })).toBe(true);
    expect(store.getCurrentPlan()!.assumptions.lunch).toBe(13000);
    expect(calls).toBe(0);
    expect(JSON.parse(storage.local.getItem(STORAGE_KEYS.plans) ?? '[]')[0].assumptions.lunch).toBe(13000);
    // 같은 값이면 false
    expect(store.updateAssumptions({ ...base, lunch: 13000 }, { silent: true })).toBe(false);
  });

  it('안전 체크리스트는 허용된 ID만 토글하고 순서를 유지한다', () => {
    create('안전 모둠');
    store.selectCandidate('core');
    expect(store.toggleSafetyCheck('hack')).toBe(false);
    expect(store.toggleSafetyCheck('official-info')).toBe(true);
    expect(store.toggleSafetyCheck('weather')).toBe(true);
    expect(store.getCurrentPlan()!.safetyChecks).toEqual(['weather', 'official-info']);
    expect(store.toggleSafetyCheck('weather')).toBe(true);
    expect(store.getCurrentPlan()!.safetyChecks).toEqual(['official-info']);
  });
});

describe('후보 다시 만들기·AI 제안 적용', () => {
  it('다른 조합 보기는 시드를 올려 실제 장소 조합을 바꾸고 선택 일정은 유지한다', () => {
    create('조합 모둠');
    store.selectCandidate('core');
    const before = store.getCurrentPlan()!;
    const beforeSig = candidatesSignature(before.candidates);
    const beforeSelected = clone(before.selected);
    const result = store.regenerateCandidates();
    expect(result.changed).toBe(true);
    const after = store.getCurrentPlan()!;
    expect(after.seedOffset).toBeGreaterThan(0);
    expect(candidatesSignature(after.candidates)).not.toBe(beforeSig);
    expect(after.candidates).toHaveLength(3);
    expect(after.selected).toEqual(beforeSelected);
    expect(after.selectedVariant).toBe('core');
  });

  it('AI 제안을 적용하면 장소 순서와 aiNote가 바뀌고, 잘못된 제안은 거부한다', () => {
    create('AI 모둠');
    store.selectCandidate('core');
    const plan = store.getCurrentPlan()!;
    const req = buildAiAdjustRequest(plan, '바꿔 줘', placePack);
    const ids = req.candidates.slice(0, 2).map((c) => c.id);
    const before = clone(plan);

    expect(store.applyAiSuggestion({ days: [{ day: 1, placeIds: ['invented'] }], note: 'bad' })).toBe(false);
    expect(store.getCurrentPlan()).toEqual(before);

    expect(store.applyAiSuggestion({ days: [{ day: 1, placeIds: ids }], note: '실내 위주로 바꿨어요.' })).toBe(true);
    const applied = store.getCurrentPlan()!;
    expect(applied.selected!.days[0].stops.filter((s) => !s.isMealBreak).map((s) => s.placeId)).toEqual(ids);
    expect(applied.aiNote).toBe('실내 위주로 바꿨어요.');
    expect(applied.updatedAt).toBeGreaterThan(before.updatedAt);
  });
});

describe('계획 5개 상한과 관리', () => {
  it('5개가 가득 차면 새 계획을 거부하고, removeOldest를 켜면 가장 오래된 계획을 지운다', () => {
    ['A1', 'A2', 'A3', 'A4', 'A5'].forEach((alias) => create(alias));
    expect(store.getState().plans).toHaveLength(5);
    const oldestId = store.getState().plans[store.getState().plans.length - 1].id;

    const rejected = store.createPlan(sampleInput({ groupAlias: 'A6' }));
    expect(rejected).toMatchObject({ ok: false, reason: 'limit' });
    expect(store.getState().plans).toHaveLength(5);

    const replaced = store.createPlan(sampleInput({ groupAlias: 'A6' }), { removeOldest: true });
    expect(replaced.ok).toBe(true);
    expect(store.getState().plans).toHaveLength(5);
    const aliases = store.getState().plans.map((p) => p.input.groupAlias);
    expect(aliases).toContain('A6');
    expect(aliases).not.toContain('A1');
    expect(store.getState().plans.some((p) => p.id === oldestId)).toBe(false);
    expect(store.getCurrentPlan()?.input.groupAlias).toBe('A6');
    expect(persistedPlans()).toHaveLength(5);
  });

  it('이름 변경·복제·삭제와 5개 상한에서의 복제 거부', () => {
    const source = create('원본 모둠');
    store.selectCandidate('core');
    store.toggleSafetyCheck('weather');

    const dup = store.duplicatePlan(source.id);
    expect(dup.ok).toBe(true);
    if (!dup.ok) return;
    expect(dup.plan.id).not.toBe(source.id);
    expect(dup.plan.input.groupAlias).toBe('원본 모둠 복사본');
    expect(dup.plan.saved).toBe(false);
    expect(dup.plan.selected).toEqual(store.getPlanById(source.id)!.selected);
    expect(dup.plan.safetyChecks).toEqual(['weather']);
    expect(store.getState().plans).toHaveLength(2);

    expect(store.renamePlan(dup.plan.id, '  새 이름  ')).toEqual({ ok: true });
    expect(store.getPlanById(dup.plan.id)!.input.groupAlias).toBe('새 이름');
    expect(store.renamePlan(dup.plan.id, '   ')).toEqual({ ok: false, reason: 'empty' });
    expect(store.renamePlan('missing', '이름')).toEqual({ ok: false, reason: 'missing' });
    // 이름 변경은 최신 수정순 맨 앞으로 올린다.
    expect(store.getState().plans[0].id).toBe(dup.plan.id);

    expect(store.deletePlan(dup.plan.id)).toBe(true);
    expect(store.getState().plans).toHaveLength(1);
    expect(store.deletePlan(dup.plan.id)).toBe(false);

    create('둘');
    create('셋');
    create('넷');
    const fifth = create('다섯');
    expect(store.getState().plans).toHaveLength(5);
    expect(store.duplicatePlan(fifth.id)).toEqual({ ok: false, reason: 'limit' });
    expect(store.duplicatePlan('missing')).toEqual({ ok: false, reason: 'missing' });
  });

  it('현재 계획을 삭제하면 currentPlanId가 비워지고, 전체 삭제는 모든 계획을 지운다', () => {
    const plan = create('현재 모둠');
    expect(store.deletePlan(plan.id)).toBe(true);
    expect(store.getCurrentPlan()).toBeNull();
    expect(storage.local.getItem(STORAGE_KEYS.currentPlanId)).toBeNull();

    create('하나');
    create('둘');
    store.deleteAllPlans();
    expect(store.getState().plans).toEqual([]);
    expect(store.getState().currentPlanId).toBeNull();
    expect(loadPlans()).toEqual([]);
  });

  it('계획 열기와 마지막 계획 id 복원', () => {
    const first = create('첫째');
    create('둘째');
    expect(store.openPlan(first.id)).toBe(true);
    expect(store.getCurrentPlan()?.id).toBe(first.id);
    expect(storage.local.getItem(STORAGE_KEYS.currentPlanId)).toBe(first.id);
    expect(store.openPlan('missing')).toBe(false);
  });
});

describe('예시 계획', () => {
  it('예시 계획을 만들고 다시 부르면 기존 계획을 연다', () => {
    const first = store.loadExamplePlan();
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.openedExisting).toBe(false);
    expect(first.plan.id).toBe('example-plan');
    expect(first.plan.selectedVariant).toBe('budget');
    expect(first.plan.selected?.label).toBe('알뜰 도보 코스');
    expect(first.plan.saved).toBe(true);
    expect(store.getCurrentPlan()?.id).toBe('example-plan');
    expect(store.getState().plans).toHaveLength(1);

    const second = store.loadExamplePlan();
    expect(second).toMatchObject({ ok: true, openedExisting: true });
    expect(store.getState().plans).toHaveLength(1);
  });

  it('계획이 5개일 때는 확인 후 가장 오래된 계획을 지우고 예시 계획을 넣는다', () => {
    ['A1', 'A2', 'A3', 'A4', 'A5'].forEach((alias) => create(alias));
    expect(store.loadExamplePlan()).toEqual({ ok: false, reason: 'limit' });
    const result = store.loadExamplePlan({ removeOldest: true });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.openedExisting).toBe(false);
    expect(store.getState().plans).toHaveLength(5);
    expect(store.getState().plans.some((p) => p.input.groupAlias === 'A1')).toBe(false);
    expect(store.getCurrentPlan()?.id).toBe('example-plan');
  });
});

describe('내보내기·가져오기', () => {
  it('내보내기에는 API 키가 없고, 가져오면 새 id로 추가된다', () => {
    setApiKey('AIzaSECRETKEY123456', true);
    const plan = create('공유 모둠');
    store.selectCandidate('relaxed');
    store.saveCurrentPlan();
    const text = store.exportPlan(plan.id);
    expect(text).toBeTruthy();
    expect(text!).not.toContain('AIzaSECRETKEY123456');
    expect(text!).not.toContain('apiKey');
    expect(store.exportPlan('missing')).toBeNull();
    expect(getApiKey()).toBe('AIzaSECRETKEY123456');

    const imported = store.importPlan(text!);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.plan.id).not.toBe(plan.id);
    expect(imported.plan.input.groupAlias).toBe('공유 모둠');
    expect(imported.plan.saved).toBe(true);
    expect(store.getState().plans).toHaveLength(2);
    expect(persistedPlans()).toHaveLength(2);
  });

  it('잘못된 파일과 5개 상한 초과 가져오기를 거부한다', () => {
    expect(store.importPlan('{broken')).toMatchObject({ ok: false });
    ['A1', 'A2', 'A3', 'A4', 'A5'].forEach((alias) => create(alias));
    const text = store.exportPlan(store.getState().plans[0].id)!;
    const result = store.importPlan(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('최대 5개');
    expect(store.getState().plans).toHaveLength(5);
  });
});

describe('설정·UI 상태·입력 컨텍스트', () => {
  it('설정을 바꾸면 저장되고 새로 불러와도 유지된다', async () => {
    expect(store.getState().settings).toEqual({ theme: 'light', fontSize: 'default', reducedMotion: false, highContrast: false, classroomMode: false, aiModel: 'gemini-2.5-flash' });
    store.setSettings({ theme: 'dark' });
    expect(store.getState().settings.theme).toBe('dark');
    expect(loadSettings().theme).toBe('dark');
    store.setSettings({ fontSize: 'large', reducedMotion: true });
    expect(store.getState().settings).toEqual({ theme: 'dark', fontSize: 'large', reducedMotion: true, highContrast: false, classroomMode: false, aiModel: 'gemini-2.5-flash' });
    // 같은 값은 아무 일도 하지 않는다.
    store.setSettings({ theme: 'dark' });
    expect(store.getState().settings.theme).toBe('dark');
    expect(loadSettings()).toEqual({ theme: 'dark', fontSize: 'large', reducedMotion: true, highContrast: false, classroomMode: false, aiModel: 'gemini-2.5-flash' });

    vi.resetModules();
    const reloaded: Store = await import('../../src/app/store');
    expect(reloaded.getState().settings).toEqual({ theme: 'dark', fontSize: 'large', reducedMotion: true, highContrast: false, classroomMode: false, aiModel: 'gemini-2.5-flash' });
  });

  it('지도·가정값 패널 상태를 토글하고 실패·재시도를 관리한다', () => {
    create('UI 모둠');
    expect(store.toggleMapOpen()).toBe(false); // 선택 전에는 열 수 없다
    store.selectCandidate('core');
    expect(store.toggleMapOpen()).toBe(true);
    expect(store.getUi().mapOpen).toBe(true);
    store.setMapFailed('tile');
    expect(store.getUi().mapFailed).toBe(true);
    expect(store.getUi().mapFailureReason).toBe('tile');
    store.retryMap();
    expect(store.getUi().mapFailed).toBe(false);
    expect(store.toggleMapOpen()).toBe(false);
    expect(store.getUi().mapOpen).toBe(false);

    expect(store.toggleAssumptionsOpen()).toBe(true);
    expect(store.getUi().assumptionsOpen).toBe(true);
    expect(store.toggleAssumptionsOpen()).toBe(false);

    // 다른 코스를 고르면 패널 상태가 초기화된다.
    store.toggleMapOpen();
    store.toggleAssumptionsOpen();
    store.selectCandidate('relaxed');
    expect(store.getUi().mapOpen).toBe(false);
    expect(store.getUi().assumptionsOpen).toBe(false);
  });

  it('조건 수정은 후보를 다시 만들고 선택을 초기화하며 입력 컨텍스트를 관리한다', () => {
    const plan = create('원래 모둠');
    store.selectCandidate('core');
    store.saveCurrentPlan();

    expect(store.beginEditPlanInput(plan.id)).toBe(true);
    const context = store.getInputContext();
    expect(context.mode).toBe('edit');
    expect(context.editPlanId).toBe(plan.id);
    expect(context.draft.groupAlias).toBe('원래 모둠');

    const newInput = sampleInput({ groupAlias: '바뀐 모둠', styles: ['과학·기술'], budgetPerPerson: 40000, days: 2 });
    expect(store.updatePlanConditions(plan.id, newInput)).toBe(true);
    const updated = store.getCurrentPlan()!;
    expect(updated.input).toEqual(newInput);
    expect(updated.selected).toBeNull();
    expect(updated.selectedVariant).toBeNull();
    expect(updated.saved).toBe(false);
    expect(updated.candidates).toHaveLength(3);
    expect(updated.seedOffset).toBe(0);
    expect(storage.local.getItem(STORAGE_KEYS.currentPlanId)).toBe(plan.id);
    expect(store.updatePlanConditions('missing', newInput)).toBe(false);
    expect(store.updatePlanConditions(plan.id, sampleInput({ people: 1 }))).toBe(false);

    store.beginNewPlanInput();
    expect(store.getInputContext()).toMatchObject({ mode: 'new', editPlanId: null });
    expect(store.getInputContext().draft).toEqual(defaultInput());
  });

  it('구독자는 상태 변경 알림을 받고 구독 해제 후에는 받지 않는다', () => {
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls += 1;
    });
    create('구독 모둠');
    expect(calls).toBe(1);
    store.selectCandidate('core');
    expect(calls).toBe(2);
    store.toggleSafetyCheck('weather');
    expect(calls).toBe(3);
    unsubscribe();
    store.saveCurrentPlan();
    expect(calls).toBe(3);
  });
});

describe('새로고침 지속성', () => {
  it('계획·선택 일정·체크리스트·가정값·currentPlanId가 다시 불러와도 유지된다', async () => {
    const plan = create('지속 모둠');
    store.selectCandidate('core');
    store.saveCurrentPlan();
    store.toggleSafetyCheck('weather');
    const assumptions = store.getCurrentPlan()!.assumptions;
    store.updateAssumptions({ ...assumptions, lunch: 12000 });
    const before = clone(store.getCurrentPlan()!);
    const snapshot = clone(store.getState().settings);
    expect(snapshot).toEqual({ theme: 'light', fontSize: 'default', reducedMotion: false, highContrast: false, classroomMode: false, aiModel: 'gemini-2.5-flash' });

    vi.resetModules();
    const reloaded: Store = await import('../../src/app/store');
    expect(reloaded.getState().plans).toHaveLength(1);
    expect(reloaded.getState().currentPlanId).toBe(plan.id);
    const restored = reloaded.getCurrentPlan()!;
    expect(restored.input.groupAlias).toBe('지속 모둠');
    expect(restored.saved).toBe(true);
    expect(restored.safetyChecks).toEqual(['weather']);
    expect(restored.assumptions.lunch).toBe(12000);
    expect(restored.selected!.days[0].stops.filter((s) => !s.isMealBreak).map((s) => s.placeId)).toEqual(
      before.selected!.days[0].stops.filter((s) => !s.isMealBreak).map((s) => s.placeId),
    );
  });
});

describe('v1.1 실행 취소·다시 실행', () => {
  it('장소 편집·체크리스트·AI 적용을 되돌리고 다시 실행할 수 있다', () => {
    create('되돌리기 모둠');
    store.selectCandidate('core');
    store.saveCurrentPlan();
    const initial = clone(store.getCurrentPlan()!.selected!);
    const reals = initial.days[0].stops.filter((s) => !s.isMealBreak);
    expect(store.canUndo()).toBe(false);
    expect(store.undo()).toBe(false);

    expect(store.moveStop(1, reals[1].id, -1)).toBe(true);
    const moved = clone(store.getCurrentPlan()!.selected!);
    expect(store.canUndo()).toBe(true);
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.selected).toEqual(initial);
    expect(store.canRedo()).toBe(true);
    expect(store.redo()).toBe(true);
    expect(store.getCurrentPlan()!.selected).toEqual(moved);

    // 삭제 → 실행 취소로 복구
    expect(store.removeStop(1, reals[0].id)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.placeCount).toBe(2);
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.selected!.placeCount).toBe(3);

    // 체크리스트 토글 → 실행 취소
    expect(store.toggleSafetyCheck('weather')).toBe(true);
    expect(store.getCurrentPlan()!.safetyChecks).toEqual(['weather']);
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.safetyChecks).toEqual([]);

    // AI 제안 적용 → 실행 취소
    const plan = store.getCurrentPlan()!;
    const beforeAi = clone(plan.selected!);
    const req = buildAiAdjustRequest(plan, '바꿔 줘', placePack);
    const ids = req.candidates.slice(0, 2).map((c) => c.id);
    expect(store.applyAiSuggestion({ days: [{ day: 1, placeIds: ids }], note: 'AI 메모' })).toBe(true);
    expect(store.getCurrentPlan()!.aiNote).toBe('AI 메모');
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.aiNote).toBeUndefined();
    expect(store.getCurrentPlan()!.selected).toEqual(beforeAi);
  });

  it('가정값 입력 세션은 실행 취소 1단계로 묶이고, 세션을 끝내면 다음 입력은 새 단계가 된다', () => {
    create('가정 실행 취소 모둠');
    store.selectCandidate('core');
    const base = store.getCurrentPlan()!.assumptions;
    expect(store.updateAssumptions({ ...base, lunch: 12000 }, { silent: true, coalesceHistory: true })).toBe(true);
    expect(store.updateAssumptions({ ...base, lunch: 12000, dinner: 14000 }, { silent: true, coalesceHistory: true })).toBe(true);
    expect(store.getCurrentPlan()!.assumptions).toMatchObject({ lunch: 12000, dinner: 14000 });
    expect(store.getUi().history.past).toHaveLength(1);

    store.endAssumptionEdit();
    expect(store.updateAssumptions({ ...base, lunch: 12000, dinner: 14000, snack: 5000 }, { silent: true, coalesceHistory: true })).toBe(true);
    expect(store.getUi().history.past).toHaveLength(2);

    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.assumptions.snack).toBe(3000);
    expect(store.getCurrentPlan()!.assumptions.dinner).toBe(14000);
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.assumptions).toEqual(base);
    expect(store.redo()).toBe(true);
    expect(store.getCurrentPlan()!.assumptions.lunch).toBe(12000);
    expect(store.getCurrentPlan()!.assumptions.dinner).toBe(14000);
  });

  it('하루 시작 시각 변경도 실행 취소할 수 있고, 새 계획을 열면 이력이 비워진다', () => {
    const plan = create('시작 시각 모둠');
    store.selectCandidate('core');
    expect(store.setDayStart(1, 10 * 60)).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].startMin).toBe(600);
    expect(store.setDayStart(1, 13 * 60)).toBe(false);
    expect(store.undo()).toBe(true);
    expect(store.getCurrentPlan()!.selected!.days[0].startMin).toBeUndefined();
    expect(store.canUndo()).toBe(false);

    store.setDayStart(1, 660);
    store.openPlan(plan.id);
    expect(store.canUndo()).toBe(false);
    expect(store.canRedo()).toBe(false);
  });

  it('저장 버튼·후보 다시 만들기는 실행 취소 이력을 쌓지 않는다', () => {
    create('이력 모둠');
    store.selectCandidate('core');
    store.saveCurrentPlan();
    store.regenerateCandidates();
    expect(store.canUndo()).toBe(false);
    expect(store.getUi().regenerateSummary.length).toBeGreaterThan(0);
  });
});

describe('v1.1 교실 모드·설정 확장', () => {
  it('교실 모드를 켜면 계획을 12개까지 만들고 13번째는 거부한다', () => {
    for (let i = 1; i <= 5; i += 1) create(`기본 ${i}`);
    expect(store.createPlan(sampleInput({ groupAlias: '여섯째' }))).toMatchObject({ ok: false, reason: 'limit' });
    store.setSettings({ classroomMode: true });
    expect(store.getPlanLimit()).toBe(12);
    for (let i = 6; i <= 12; i += 1) {
      const result = store.createPlan(sampleInput({ groupAlias: `교실 ${i}` }));
      expect(result.ok).toBe(true);
    }
    expect(store.getState().plans).toHaveLength(12);
    expect(store.createPlan(sampleInput({ groupAlias: '열셋째' }))).toMatchObject({ ok: false, reason: 'limit' });
    expect(store.duplicatePlan(store.getState().plans[0].id)).toEqual({ ok: false, reason: 'limit' });

    store.setSettings({ classroomMode: false });
    expect(store.getPlanLimit()).toBe(5);
    // 기존 계획은 남아 있고, 5개 이하가 될 때까지 새 계획은 거부된다
    expect(store.getState().plans).toHaveLength(12);
    expect(store.createPlan(sampleInput({ groupAlias: '새 계획' }))).toMatchObject({ ok: false, reason: 'limit' });
  });

  it('고대비·AI 모델 설정을 저장하고 다시 불러와도 유지된다', async () => {
    store.setSettings({ highContrast: true, aiModel: 'gemini-2.5-pro', classroomMode: true });
    expect(store.getState().settings).toMatchObject({
      highContrast: true,
      aiModel: 'gemini-2.5-pro',
      classroomMode: true,
    });
    expect(loadSettings().aiModel).toBe('gemini-2.5-pro');
    store.setSettings({ aiModel: 'not-a-model' as never });
    expect(store.getState().settings.aiModel).toBe('gemini-2.5-pro');

    vi.resetModules();
    const reloaded: Store = await import('../../src/app/store');
    expect(reloaded.getState().settings).toMatchObject({
      highContrast: true,
      aiModel: 'gemini-2.5-pro',
      classroomMode: true,
    });
  });
});

describe('v1.1 전체 백업·공유 코드·인쇄 템플릿', () => {
  it('전체 백업을 내보내고, 계획을 모두 지운 뒤 번들로 복원한다', () => {
    setApiKey('AIzaSUPERSECRETKEY9999', true);
    const plan = create('백업 모둠');
    store.selectCandidate('core');
    store.setDayStart(1, 600);
    store.toggleSafetyCheck('weather');
    store.saveCurrentPlan();
    expect(store.needsBackupReminder()).toBe(true);

    const bundle = store.exportAllPlans();
    expect(bundle).toBeTruthy();
    expect(bundle!).not.toContain('AIzaSUPERSECRETKEY9999');
    expect(bundle!).toContain('"kind": "bundle"');
    store.markBackupDone();
    expect(store.needsBackupReminder()).toBe(false);

    // 8일 뒤에는 다시 백업 알림이 필요하다
    storage.local.setItem(STORAGE_KEYS.lastBackupAt, String(Date.now() - 8 * 24 * 60 * 60 * 1000));
    expect(store.needsBackupReminder()).toBe(true);

    store.deleteAllPlans();
    expect(store.getState().plans).toHaveLength(0);
    expect(store.exportAllPlans()).toBeNull();
    const imported = store.importPlanBundle(bundle!);
    expect(imported).toMatchObject({ ok: true, added: 1, skipped: 0, renamed: 0 });
    if (!imported.ok) return;
    const restored = store.getState().plans[0];
    expect(restored.id).toBe(plan.id);
    expect(restored.input.groupAlias).toBe('백업 모둠');
    expect(restored.selected!.days[0].startMin).toBe(600);
    expect(restored.safetyChecks).toEqual(['weather']);
  });

  it('백업 가져오기는 남은 자리만큼만 추가하고 ID 충돌 시 새 ID를 붙인다', () => {
    const source = create('원본');
    store.selectCandidate('core');
    create('원본 둘');
    const bundle = store.exportAllPlans()!;
    // 같은 ID 2개가 이미 있는 상태에서 가져오기 → 둘 다 새 ID로 추가
    const first = store.importPlanBundle(bundle);
    expect(first).toMatchObject({ ok: true, added: 2, renamed: 2 });
    expect(store.getState().plans).toHaveLength(4);
    expect(new Set(store.getState().plans.map((p) => p.id)).size).toBe(4);
    // 5개까지 채운 뒤에는 가져오기 거부
    create('채우기');
    expect(store.getState().plans).toHaveLength(5);
    const full = store.importPlanBundle(bundle);
    expect(full.ok).toBe(false);
    if (!full.ok) expect(full.reason).toContain('최대 5개');
    // 한 자리만 남기고 2개 번들 가져오기 → 1개 추가, 1개 건너뜀
    store.deletePlan(source.id);
    const partial = store.importPlanBundle(bundle);
    expect(partial).toMatchObject({ ok: true, added: 1, skipped: 1 });
    expect(store.getState().plans).toHaveLength(5);
  });

  it('공유 코드를 만들고 다른 계획이 없는 상태에서 가져온다', () => {
    const plan = create('공유 원본 모둠');
    store.selectCandidate('core');
    store.setDayStart(1, 600);
    store.toggleSafetyCheck('official-info');
    store.saveCurrentPlan();
    const code = store.getShareCode();
    expect(code).toMatch(/^TP1\./);
    expect(code!).not.toContain('apiKey');
    expect(store.getShareCode()).toBe(code);
    expect(store.getState().plans[0].id).toBe(plan.id);

    store.deleteAllPlans();
    const imported = store.importShareCode(code!);
    expect(imported.ok).toBe(true);
    if (!imported.ok) return;
    expect(imported.plan.input.groupAlias).toBe('공유 원본 모둠');
    expect(imported.plan.selected!.days[0].startMin).toBe(600);
    expect(imported.plan.safetyChecks).toEqual(['official-info']);
    expect(store.getState().plans).toHaveLength(1);
    expect(store.getCurrentPlan()).toBeNull(); // 가져오기만 하고 현재 계획을 바꾸지 않는다

    const bad = store.importShareCode('not-a-code');
    expect(bad.ok).toBe(false);
    expect(store.getShareCode()).toBeNull();
  });

  it('인쇄 템플릿을 바꾸고, 후보를 다시 고르면 다른 조합 요약이 초기화된다', () => {
    create('템플릿 모둠');
    store.selectCandidate('core');
    expect(store.getUi().printTemplate).toBe('standard');
    store.setPrintTemplate('summary');
    expect(store.getUi().printTemplate).toBe('summary');
    store.setPrintTemplate('compare');
    expect(store.getUi().printTemplate).toBe('compare');
    // 다른 코스를 고르면 요약은 지워지지만 인쇄 템플릿 선택은 유지된다
    const regen = store.regenerateCandidates();
    expect(regen.summary.length).toBeGreaterThan(0);
    expect(store.getUi().regenerateSummary).toEqual(regen.summary);
    store.selectCandidate('relaxed');
    expect(store.getUi().regenerateSummary).toEqual([]);
    expect(store.getUi().printTemplate).toBe('compare');
  });

  it('저장량 계산과 계획 없음 상태를 처리한다', () => {
    expect(store.getStorageUsageBytes()).toBe(2); // "[]"
    create('용량 모둠');
    store.selectCandidate('core');
    expect(store.getStorageUsageBytes()).toBeGreaterThan(500);
  });
});
