import { placePack } from '../data/place-pack';
import { SAFETY_IDS, isSafetyItemId } from '../data/safety';
import { defaultAssumptions, validateAssumptions } from '../domain/costs';
import { defaultInput, sanitizeGroupAlias, validateTripInput } from '../domain/input';
import {
  addStop as addStopInPlan,
  applyAiAdjustment,
  moveStop as moveStopInPlan,
  recomputePlan,
  removeStop as removeStopInPlan,
  replaceStop as replaceStopInPlan,
  setDayStart as setDayStartInPlan,
} from '../domain/plan-edit';
import {
  parseImportedPlan,
  parseImportedPlanBundle,
  parsePlanShareCode,
  serializePlan,
  serializePlanBundle,
  serializePlanShareCode,
} from '../domain/plan-io';
import { candidatesSignature, describeCandidateChanges, generateCandidates } from '../domain/recommend';
import {
  AI_MODELS,
  CLASSROOM_MAX_PLANS,
  DEFAULT_SETTINGS,
  MAX_PLANS,
  type AiAdjustResponse,
  type AiModel,
  type CostAssumptions,
  type Itinerary,
  type Settings,
  type TripDays,
  type TripInput,
  type TripPlan,
  type VariantId,
} from '../domain/types';
import {
  loadCurrentPlanId,
  loadLastBackupAt,
  loadPlans,
  loadSettings,
  saveCurrentPlanId,
  saveLastBackupAt,
  savePlans,
  saveSettings,
  sortPlansByRecent,
} from '../storage/local';

export type InputMode = 'new' | 'edit';
export type MapFailureReason = 'tile' | 'load' | null;
export type PrintTemplate = 'standard' | 'summary' | 'compare';

const HISTORY_LIMIT = 30;
const BACKUP_REMINDER_MS = 7 * 24 * 60 * 60 * 1000;

export type PlanHistory = {
  past: TripPlan[];
  future: TripPlan[];
};

export type UiState = {
  inputDraft: TripInput;
  inputMode: InputMode;
  inputEditPlanId: string | null;
  assumptionsOpen: boolean;
  /** 가정값 입력 한 세션을 실행 취소 1단계로 묶기 위한 표시 */
  assumptionsEditing: boolean;
  mapOpen: boolean;
  mapFailed: boolean;
  mapFailureReason: MapFailureReason;
  history: PlanHistory;
  regenerateSummary: string[];
  printTemplate: PrintTemplate;
};

export type AppState = {
  plans: TripPlan[];
  currentPlanId: string | null;
  settings: Settings;
  ui: UiState;
};

type Listener = () => void;

function cloneItinerary(itinerary: Itinerary): Itinerary {
  return JSON.parse(JSON.stringify(itinerary)) as Itinerary;
}

function cloneInput(input: TripInput): TripInput {
  return { ...input, styles: [...input.styles] };
}

let fallbackIdCounter = 0;
function makePlanId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // 아래 fallback 사용
  }
  fallbackIdCounter += 1;
  return `plan-${Date.now().toString(36)}-${fallbackIdCounter}`;
}

const EXAMPLE_PLAN_ID = 'example-plan';

function examplePlanInput(): TripInput {
  return {
    groupAlias: '예시 모둠',
    days: 1,
    people: 4,
    budgetPerPerson: 30_000,
    departureRegion: '수도권',
    transport: 'transit',
    styles: ['역사·문화', '자연·체험'],
    rainIndoor: false,
  };
}

function defaultUi(): UiState {
  return {
    inputDraft: defaultInput(),
    inputMode: 'new',
    inputEditPlanId: null,
    assumptionsOpen: false,
    assumptionsEditing: false,
    mapOpen: false,
    mapFailed: false,
    mapFailureReason: null,
    history: { past: [], future: [] },
    regenerateSummary: [],
    printTemplate: 'standard',
  };
}

function initialState(): AppState {
  const plans = loadPlans();
  const loadedCurrent = loadCurrentPlanId();
  const currentPlanId = loadedCurrent && plans.some((p) => p.id === loadedCurrent) ? loadedCurrent : null;
  return {
    plans,
    currentPlanId,
    settings: loadSettings(),
    ui: defaultUi(),
  };
}

const state: AppState = initialState();
const listeners = new Set<Listener>();

function notify(): void {
  for (const listener of listeners) listener();
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getState(): Readonly<AppState> {
  return state;
}

export function getCurrentPlan(): TripPlan | null {
  if (!state.currentPlanId) return null;
  return state.plans.find((p) => p.id === state.currentPlanId) ?? null;
}

export function getPlanById(id: string): TripPlan | null {
  return state.plans.find((p) => p.id === id) ?? null;
}

export function getUi(): Readonly<UiState> {
  return state.ui;
}

export function refresh(): void {
  notify();
}

/** 현재 설정에서 허용하는 최대 계획 수(기본 5, 교실 모드 12). */
export function getPlanLimit(): number {
  return state.settings.classroomMode ? CLASSROOM_MAX_PLANS : MAX_PLANS;
}

function persistPlans(): boolean {
  return savePlans(state.plans);
}

function persistCurrent(): void {
  saveCurrentPlanId(state.currentPlanId);
}

function resetUiForPlan(): void {
  state.ui.assumptionsOpen = false;
  state.ui.assumptionsEditing = false;
  state.ui.mapOpen = false;
  state.ui.mapFailed = false;
  state.ui.mapFailureReason = null;
  state.ui.history = { past: [], future: [] };
  state.ui.regenerateSummary = [];
}

/** 현재 계획을 바꾸지 않고 UI 패널 상태만 바꾼다. */
export function resetPlanPanels(): void {
  resetUiForPlan();
}

function sortStatePlans(): void {
  state.plans = sortPlansByRecent(state.plans);
}

function pushHistory(previous: TripPlan): void {
  const past = [...state.ui.history.past, previous].slice(-HISTORY_LIMIT);
  state.ui.history = { past, future: [] };
  state.ui.assumptionsEditing = false;
}

/**
 * 계획 하나를 갱신한다. updater가 같은 객체를 돌려주면 변경 없음으로 보고 아무것도 하지 않는다.
 * 변경이 있으면 (현재 계획이고 recordHistory가 false가 아니면) 실행 취소용 이력을 남기고,
 * updatedAt을 갱신한 뒤 최신 수정순으로 정렬·저장·알림한다.
 */
function updatePlanById(
  planId: string,
  updater: (plan: TripPlan) => TripPlan,
  touch = true,
  options: { recordHistory?: boolean } = {},
): TripPlan | null {
  const index = state.plans.findIndex((p) => p.id === planId);
  if (index < 0) return null;
  const previous = state.plans[index];
  const updated = updater(previous);
  if (updated === previous) return previous;
  if (options.recordHistory !== false && planId === state.currentPlanId) {
    pushHistory(previous);
  }
  const stamped: TripPlan = touch ? { ...updated, updatedAt: Date.now() } : updated;
  state.plans = state.plans.map((p, i) => (i === index ? stamped : p));
  sortStatePlans();
  persistPlans();
  notify();
  return stamped;
}

function applyToCurrentPlan(updater: (plan: TripPlan) => TripPlan): boolean {
  const current = getCurrentPlan();
  if (!current) return false;
  const result = updatePlanById(current.id, updater);
  return result !== null && result !== current;
}

// ───────────────────────── 실행 취소·다시 실행 ─────────────────────────

export function canUndo(): boolean {
  return state.ui.history.past.length > 0;
}

export function canRedo(): boolean {
  return state.ui.history.future.length > 0;
}

function restorePlan(current: TripPlan, target: TripPlan): void {
  const stamped: TripPlan = { ...target, updatedAt: Date.now() };
  state.plans = sortPlansByRecent(state.plans.map((p) => (p.id === current.id ? stamped : p)));
  persistPlans();
  notify();
}

export function undo(): boolean {
  const current = getCurrentPlan();
  const past = state.ui.history.past;
  if (!current || past.length === 0) return false;
  const previous = past[past.length - 1];
  state.ui.history = {
    past: past.slice(0, -1),
    future: [...state.ui.history.future, current].slice(-HISTORY_LIMIT),
  };
  state.ui.assumptionsEditing = false;
  restorePlan(current, previous);
  return true;
}

export function redo(): boolean {
  const current = getCurrentPlan();
  const future = state.ui.history.future;
  if (!current || future.length === 0) return false;
  const next = future[future.length - 1];
  state.ui.history = {
    past: [...state.ui.history.past, current].slice(-HISTORY_LIMIT),
    future: future.slice(0, -1),
  };
  state.ui.assumptionsEditing = false;
  restorePlan(current, next);
  return true;
}

// ───────────────────────── 입력·계획 생성 ─────────────────────────

export function beginNewPlanInput(): void {
  state.ui.inputDraft = defaultInput();
  state.ui.inputMode = 'new';
  state.ui.inputEditPlanId = null;
}

export function beginEditPlanInput(planId: string): boolean {
  const plan = getPlanById(planId);
  if (!plan) return false;
  state.ui.inputDraft = cloneInput(plan.input);
  state.ui.inputMode = 'edit';
  state.ui.inputEditPlanId = planId;
  return true;
}

export function getInputContext(): { draft: TripInput; mode: InputMode; editPlanId: string | null } {
  return {
    draft: cloneInput(state.ui.inputDraft),
    mode: state.ui.inputMode,
    editPlanId: state.ui.inputEditPlanId,
  };
}

export type CreatePlanResult =
  | { ok: true; plan: TripPlan }
  | { ok: false; reason: 'limit' | 'invalid'; errors?: string[] };

function removeOldestPlan(): void {
  sortStatePlans();
  if (state.plans.length === 0) return;
  const oldest = state.plans[state.plans.length - 1];
  state.plans = state.plans.filter((p) => p.id !== oldest.id);
  if (state.currentPlanId === oldest.id) {
    state.currentPlanId = null;
    persistCurrent();
  }
}

/**
 * 입력으로 새 계획을 만든다(후보 3개 생성, 선택 전 상태).
 * 계획이 한도(기본 5, 교실 모드 12)에 도달했으면 removeOldest가 true일 때만 가장 오래된 계획을 지우고 만든다.
 */
export function createPlan(input: TripInput, options: { removeOldest?: boolean } = {}): CreatePlanResult {
  const validated = validateTripInput(input);
  if (!validated.ok) return { ok: false, reason: 'invalid', errors: validated.errors };
  const limit = getPlanLimit();
  if (state.plans.length >= limit) {
    if (!options.removeOldest) return { ok: false, reason: 'limit' };
    removeOldestPlan();
  }

  const cleanInput = validated.value;
  const now = Date.now();
  const plan: TripPlan = {
    id: makePlanId(),
    createdAt: now,
    updatedAt: now,
    input: cleanInput,
    assumptions: defaultAssumptions(),
    seedOffset: 0,
    candidates: generateCandidates(cleanInput, placePack, 0),
    selectedVariant: null,
    selected: null,
    safetyChecks: [],
    saved: false,
  };
  state.plans = sortPlansByRecent([...state.plans, plan]);
  state.currentPlanId = plan.id;
  resetUiForPlan();
  state.ui.inputDraft = cloneInput(cleanInput);
  state.ui.inputMode = 'new';
  state.ui.inputEditPlanId = null;
  persistPlans();
  persistCurrent();
  notify();
  return { ok: true, plan };
}

/** 후보 비교의 "조건 수정"에서 기존 계획의 조건을 바꾸고 후보를 다시 만든다. 선택은 초기화된다. */
export function updatePlanConditions(planId: string, input: TripInput): boolean {
  const existing = getPlanById(planId);
  if (!existing) return false;
  const validated = validateTripInput(input);
  if (!validated.ok) return false;
  const cleanInput = validated.value;
  resetUiForPlan();
  state.currentPlanId = planId;
  const result = updatePlanById(
    planId,
    (plan) => {
      const next: TripPlan = {
        ...plan,
        input: cleanInput,
        seedOffset: 0,
        candidates: generateCandidates(cleanInput, placePack, 0),
        selectedVariant: null,
        selected: null,
        saved: false,
      };
      delete next.aiNote;
      return next;
    },
    true,
    { recordHistory: false },
  );
  persistCurrent();
  return Boolean(result && result !== existing);
}

export type ExampleResult = { ok: true; plan: TripPlan; openedExisting: boolean } | { ok: false; reason: 'limit' };

/** 예시 계획(수도권 당일, 알뜰 도보 코스)을 불러온다. 이미 있으면 그 계획을 연다. */
export function loadExamplePlan(options: { removeOldest?: boolean } = {}): ExampleResult {
  const existing = getPlanById(EXAMPLE_PLAN_ID);
  if (existing) {
    state.currentPlanId = existing.id;
    resetUiForPlan();
    persistCurrent();
    notify();
    return { ok: true, plan: existing, openedExisting: true };
  }
  const limit = getPlanLimit();
  if (state.plans.length >= limit) {
    if (!options.removeOldest) return { ok: false, reason: 'limit' };
    removeOldestPlan();
  }
  const input = examplePlanInput();
  const now = Date.now();
  const candidates = generateCandidates(input, placePack, 0);
  const budgetCandidate = candidates.find((c) => c.variant === 'budget') ?? null;
  const plan: TripPlan = {
    id: EXAMPLE_PLAN_ID,
    createdAt: now,
    updatedAt: now,
    input,
    assumptions: defaultAssumptions(),
    seedOffset: 0,
    candidates,
    selectedVariant: budgetCandidate ? 'budget' : null,
    selected: budgetCandidate ? cloneItinerary(budgetCandidate) : null,
    safetyChecks: [],
    saved: true,
  };
  state.plans = sortPlansByRecent([...state.plans, plan]);
  state.currentPlanId = plan.id;
  resetUiForPlan();
  persistPlans();
  persistCurrent();
  notify();
  return { ok: true, plan, openedExisting: false };
}

export function openPlan(id: string): boolean {
  const plan = getPlanById(id);
  if (!plan) return false;
  state.currentPlanId = id;
  resetUiForPlan();
  persistCurrent();
  notify();
  return true;
}

// ───────────────────────── 후보 선택·재생성 ─────────────────────────

export function selectCandidate(variant: VariantId): boolean {
  const current = getCurrentPlan();
  if (!current) return false;
  const candidate = current.candidates.find((c) => c.variant === variant);
  if (!candidate) return false;
  resetUiForPlan();
  const result = updatePlanById(
    current.id,
    (plan) => ({
      ...plan,
      selectedVariant: variant,
      selected: cloneItinerary(candidate),
      saved: plan.saved,
    }),
    true,
    { recordHistory: false },
  );
  return Boolean(result && result !== current);
}

/**
 * "다른 조합 보기": 시드를 하나씩 올려 실제 장소 조합이 달라질 때까지 찾는다.
 * 12번 안에 달라지지 않으면(장소가 너무 적은 경우) 시드만 +1 해 다시 만든다.
 */
export function regenerateCandidates(): { changed: boolean; candidates: Itinerary[]; summary: string[] } {
  const current = getCurrentPlan();
  if (!current) return { changed: false, candidates: [], summary: [] };
  const before = candidatesSignature(current.candidates);
  let offset = current.seedOffset + 1;
  let candidates = generateCandidates(current.input, placePack, offset);
  let changed = candidatesSignature(candidates) !== before;
  let tries = 0;
  while (!changed && tries < 12) {
    offset += 1;
    candidates = generateCandidates(current.input, placePack, offset);
    changed = candidatesSignature(candidates) !== before;
    tries += 1;
  }
  if (!changed) {
    offset = current.seedOffset + 1;
    candidates = generateCandidates(current.input, placePack, offset);
  }
  const diffs = describeCandidateChanges(current.candidates, candidates, placePack);
  const summary = changed ? (diffs.length > 0 ? diffs : ['장소 구성은 같지만 순서·시드가 달라졌어요.']) : [];
  state.ui.regenerateSummary = summary;
  updatePlanById(
    current.id,
    (plan) => ({ ...plan, seedOffset: offset, candidates }),
    true,
    { recordHistory: false },
  );
  return { changed, candidates, summary };
}

export function saveCurrentPlan(): boolean {
  const current = getCurrentPlan();
  if (!current) return false;
  const result = updatePlanById(current.id, (plan) => ({ ...plan, saved: true }), true, { recordHistory: false });
  return Boolean(result);
}

// ───────────────────────── 일정 편집 ─────────────────────────

export function replaceStop(day: TripDays, stopId: string, placeId: string): boolean {
  return applyToCurrentPlan((plan) => replaceStopInPlan(plan, day, stopId, placeId, placePack));
}

export function removeStop(day: TripDays, stopId: string): boolean {
  return applyToCurrentPlan((plan) => removeStopInPlan(plan, day, stopId, placePack));
}

export function moveStop(day: TripDays, stopId: string, dir: -1 | 1): boolean {
  return applyToCurrentPlan((plan) => moveStopInPlan(plan, day, stopId, dir, placePack));
}

export function addStop(day: TripDays, placeId: string): boolean {
  return applyToCurrentPlan((plan) => addStopInPlan(plan, day, placeId, placePack));
}

export function setDayStart(day: TripDays, startMin: number): boolean {
  return applyToCurrentPlan((plan) => setDayStartInPlan(plan, day, startMin, placePack));
}

export function updateAssumptions(
  next: CostAssumptions,
  options: { silent?: boolean; coalesceHistory?: boolean } = {},
): boolean {
  if (validateAssumptions(next).length > 0) return false;
  const current = getCurrentPlan();
  if (!current) return false;
  const same = (Object.keys(next) as (keyof CostAssumptions)[]).every((k) => current.assumptions[k] === next[k]);
  if (same) return false;
  const updated = recomputePlan({ ...current, assumptions: { ...next } }, placePack);
  if (updated === current) return false;

  if (options.silent) {
    // 가정값 입력 중에는 전체 알림을 잠시 생략한다. 이력은 입력 세션당 1번만 남긴다.
    if (options.coalesceHistory && !state.ui.assumptionsEditing) {
      pushHistory(current);
      state.ui.assumptionsEditing = true;
    }
  } else {
    pushHistory(current);
  }

  const stamped: TripPlan = { ...updated, updatedAt: Date.now() };
  state.plans = sortPlansByRecent(state.plans.map((p) => (p.id === current.id ? stamped : p)));
  persistPlans();
  if (!options.silent) notify();
  return true;
}

/** 가정값 입력 세션 종료(포커스 이동·패널 닫기). 다음 입력은 새 실행 취소 단계가 된다. */
export function endAssumptionEdit(): void {
  state.ui.assumptionsEditing = false;
}

export function resetAssumptions(): boolean {
  return updateAssumptions(defaultAssumptions());
}

export function toggleSafetyCheck(id: string): boolean {
  if (!isSafetyItemId(id)) return false;
  return applyToCurrentPlan((plan) => {
    const checked = new Set(plan.safetyChecks);
    if (checked.has(id)) checked.delete(id);
    else checked.add(id);
    return { ...plan, safetyChecks: SAFETY_IDS.filter((item) => checked.has(item)) };
  });
}

export function applyAiSuggestion(response: AiAdjustResponse): boolean {
  const current = getCurrentPlan();
  if (!current?.selected) return false;
  const applied = applyAiAdjustment(current, response, placePack);
  if (applied === current) return false;
  const result = updatePlanById(current.id, () => applied);
  return Boolean(result && result !== current);
}

// ───────────────────────── 저장된 계획 관리 ─────────────────────────

export function renamePlan(id: string, rawName: string): { ok: true } | { ok: false; reason: 'empty' | 'missing' } {
  const alias = sanitizeGroupAlias(rawName);
  if (!alias) return { ok: false, reason: 'empty' };
  const plan = getPlanById(id);
  if (!plan) return { ok: false, reason: 'missing' };
  updatePlanById(id, (p) => ({ ...p, input: { ...p.input, groupAlias: alias } }), true, { recordHistory: false });
  return { ok: true };
}

export function duplicatePlan(id: string): { ok: true; plan: TripPlan } | { ok: false; reason: 'limit' | 'missing' } {
  const source = getPlanById(id);
  if (!source) return { ok: false, reason: 'missing' };
  if (state.plans.length >= getPlanLimit()) return { ok: false, reason: 'limit' };
  const now = Date.now();
  const copy = JSON.parse(JSON.stringify(source)) as TripPlan;
  copy.id = makePlanId();
  const base = source.input.groupAlias || '우리 모둠';
  copy.input.groupAlias = sanitizeGroupAlias(`${base} 복사본`);
  copy.createdAt = now;
  copy.updatedAt = now;
  copy.saved = false;
  state.plans = sortPlansByRecent([...state.plans, copy]);
  persistPlans();
  notify();
  return { ok: true, plan: copy };
}

export function deletePlan(id: string): boolean {
  if (!state.plans.some((p) => p.id === id)) return false;
  state.plans = state.plans.filter((p) => p.id !== id);
  if (state.currentPlanId === id) {
    state.currentPlanId = null;
    resetUiForPlan();
    persistCurrent();
  }
  persistPlans();
  notify();
  return true;
}

export function deleteAllPlans(): void {
  state.plans = [];
  state.currentPlanId = null;
  resetUiForPlan();
  persistPlans();
  persistCurrent();
  notify();
}

export function exportPlan(id: string): string | null {
  const plan = getPlanById(id);
  if (!plan) return null;
  return serializePlan(plan);
}

/** 모든 계획을 한 파일로 내보낸다. 계획이 없으면 null. */
export function exportAllPlans(): string | null {
  if (state.plans.length === 0) return null;
  return serializePlanBundle(state.plans);
}

/** 전체 백업 파일을 내려받은 뒤 호출해 마지막 백업 시각을 기록한다. */
export function markBackupDone(): void {
  saveLastBackupAt(Date.now());
  notify();
}

export function getLastBackupAt(): number | null {
  return loadLastBackupAt();
}

export function needsBackupReminder(now: number = Date.now()): boolean {
  if (state.plans.length === 0) return false;
  const last = loadLastBackupAt();
  return last === null || now - last > BACKUP_REMINDER_MS;
}

/** 현재 계획을 공유 코드 문자열로 만든다. */
export function getShareCode(): string | null {
  const current = getCurrentPlan();
  return current ? serializePlanShareCode(current) : null;
}

/** 이 기기에 저장된 계획 JSON의 대략적인 바이트 크기(저장량 표시용). */
export function getStorageUsageBytes(): number {
  return new TextEncoder().encode(JSON.stringify(state.plans)).length;
}

function addImportedPlan(plan: TripPlan, now: number): void {
  if (state.plans.some((p) => p.id === plan.id)) plan.id = makePlanId();
  plan.saved = true;
  plan.updatedAt = now;
  state.plans = sortPlansByRecent([...state.plans, plan]);
}

export function importPlan(text: string): { ok: true; plan: TripPlan } | { ok: false; reason: string } {
  const limit = getPlanLimit();
  if (state.plans.length >= limit) {
    return { ok: false, reason: `계획은 최대 ${limit}개까지 저장할 수 있어요. 하나를 삭제한 뒤 다시 시도해 주세요.` };
  }
  const parsed = parseImportedPlan(text, placePack, Date.now());
  if (!parsed.ok) return parsed;
  addImportedPlan(parsed.plan, Date.now());
  persistPlans();
  notify();
  return { ok: true, plan: parsed.plan };
}

export type BundleImportOutcome =
  | { ok: true; added: number; skipped: number; renamed: number; plans: TripPlan[] }
  | { ok: false; reason: string };

/** 전체 백업 JSON을 가져온다. 남은 자리만큼만 추가하고, ID가 겹치면 새 ID를 붙인다. */
export function importPlanBundle(text: string): BundleImportOutcome {
  const limit = getPlanLimit();
  const slots = limit - state.plans.length;
  if (slots <= 0) {
    return { ok: false, reason: `계획은 최대 ${limit}개까지 저장할 수 있어요. 하나를 삭제한 뒤 다시 시도해 주세요.` };
  }
  const now = Date.now();
  const parsed = parseImportedPlanBundle(text, placePack, now);
  if (!parsed.ok) return parsed;
  const accepted = parsed.plans.slice(0, slots);
  const skipped = parsed.plans.length - accepted.length;
  let renamed = 0;
  const existingIds = new Set(state.plans.map((p) => p.id));
  accepted.forEach((plan, i) => {
    if (existingIds.has(plan.id)) {
      plan.id = makePlanId();
      renamed += 1;
    }
    existingIds.add(plan.id);
    plan.saved = true;
    plan.updatedAt = now - i;
  });
  state.plans = sortPlansByRecent([...state.plans, ...accepted]);
  persistPlans();
  notify();
  return { ok: true, added: accepted.length, skipped, renamed, plans: accepted };
}

/** 공유 코드(TP1.…)를 가져와 새 계획으로 추가한다. */
export function importShareCode(code: string): { ok: true; plan: TripPlan } | { ok: false; reason: string } {
  const limit = getPlanLimit();
  if (state.plans.length >= limit) {
    return { ok: false, reason: `계획은 최대 ${limit}개까지 저장할 수 있어요. 하나를 삭제한 뒤 다시 시도해 주세요.` };
  }
  const now = Date.now();
  const parsed = parsePlanShareCode(code, placePack, now);
  if (!parsed.ok) return parsed;
  addImportedPlan(parsed.plan, now);
  persistPlans();
  notify();
  return { ok: true, plan: parsed.plan };
}

// ───────────────────────── 설정 ─────────────────────────

export function setSettings(patch: Partial<Settings>): void {
  const next: Settings = {
    theme: patch.theme === 'dark' || patch.theme === 'light' ? patch.theme : state.settings.theme,
    fontSize: patch.fontSize === 'large' || patch.fontSize === 'default' ? patch.fontSize : state.settings.fontSize,
    reducedMotion:
      typeof patch.reducedMotion === 'boolean' ? patch.reducedMotion : state.settings.reducedMotion,
    highContrast:
      typeof patch.highContrast === 'boolean' ? patch.highContrast : state.settings.highContrast,
    classroomMode:
      typeof patch.classroomMode === 'boolean' ? patch.classroomMode : state.settings.classroomMode,
    aiModel:
      typeof patch.aiModel === 'string' && AI_MODELS.includes(patch.aiModel as AiModel)
        ? (patch.aiModel as AiModel)
        : state.settings.aiModel,
  };
  if (
    next.theme === state.settings.theme &&
    next.fontSize === state.settings.fontSize &&
    next.reducedMotion === state.settings.reducedMotion &&
    next.highContrast === state.settings.highContrast &&
    next.classroomMode === state.settings.classroomMode &&
    next.aiModel === state.settings.aiModel
  ) {
    return;
  }
  state.settings = next;
  saveSettings(next);
  notify();
}

// ───────────────────────── 화면 UI 상태(지도·가정값 패널·인쇄 템플릿) ─────────────────────────

export function toggleMapOpen(): boolean {
  const current = getCurrentPlan();
  if (!current?.selected) return false;
  state.ui.mapOpen = !state.ui.mapOpen;
  state.ui.mapFailed = false;
  state.ui.mapFailureReason = null;
  notify();
  return state.ui.mapOpen;
}

export function closeMap(): void {
  if (!state.ui.mapOpen && !state.ui.mapFailed) return;
  state.ui.mapOpen = false;
  state.ui.mapFailed = false;
  state.ui.mapFailureReason = null;
  notify();
}

export function setMapFailed(reason: Exclude<MapFailureReason, null>): void {
  if (state.ui.mapFailed && state.ui.mapFailureReason === reason) return;
  state.ui.mapFailed = true;
  state.ui.mapFailureReason = reason;
  notify();
}

export function retryMap(): void {
  if (!state.ui.mapFailed) return;
  state.ui.mapFailed = false;
  state.ui.mapFailureReason = null;
  notify();
}

export function toggleAssumptionsOpen(): boolean {
  if (!getCurrentPlan()?.selected) return false;
  state.ui.assumptionsOpen = !state.ui.assumptionsOpen;
  state.ui.assumptionsEditing = false;
  notify();
  return state.ui.assumptionsOpen;
}

export function setPrintTemplate(template: PrintTemplate): void {
  if (state.ui.printTemplate === template) return;
  state.ui.printTemplate = template;
  notify();
}

// 테스트에서 기본 설정 참조용
export { DEFAULT_SETTINGS, EXAMPLE_PLAN_ID };
