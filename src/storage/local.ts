import {
  AI_MODELS,
  CLASSROOM_MAX_PLANS,
  DEFAULT_SETTINGS,
  type AiModel,
  type Settings,
  type TripPlan,
} from '../domain/types';

export const STORAGE_PREFIX = 'trip-planner:v1';

export const STORAGE_KEYS = {
  plans: `${STORAGE_PREFIX}:plans`,
  currentPlanId: `${STORAGE_PREFIX}:currentPlanId`,
  settings: `${STORAGE_PREFIX}:settings`,
  apiKey: `${STORAGE_PREFIX}:apiKey`,
  lastBackupAt: `${STORAGE_PREFIX}:lastBackupAt`,
} as const;

type StorageKind = 'local' | 'session';

function getStorage(kind: StorageKind): Storage | null {
  try {
    if (kind === 'local') {
      if (typeof localStorage !== 'undefined') return localStorage;
      if (typeof window !== 'undefined') return window.localStorage;
    } else {
      if (typeof sessionStorage !== 'undefined') return sessionStorage;
      if (typeof window !== 'undefined') return window.sessionStorage;
    }
  } catch {
    return null;
  }
  return null;
}

function readRaw(kind: StorageKind, key: string): string | null {
  try {
    return getStorage(kind)?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function writeRaw(kind: StorageKind, key: string, value: string | null): boolean {
  try {
    const store = getStorage(kind);
    if (!store) return false;
    if (value === null) store.removeItem(key);
    else store.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** 저장된 계획의 최소 형태 검사. 자세한 스키마 검증은 가져오기(plan-io)에서 한다. */
function isPlanLike(v: unknown): v is TripPlan {
  if (!isRecord(v)) return false;
  if (typeof v.id !== 'string' || v.id.length === 0) return false;
  if (!isRecord(v.input)) return false;
  if (!isRecord(v.assumptions)) return false;
  if (!Array.isArray(v.candidates)) return false;
  if (!Array.isArray(v.safetyChecks)) return false;
  if (v.selected !== null && !isRecord(v.selected)) return false;
  if (typeof v.updatedAt !== 'number' || !Number.isFinite(v.updatedAt)) return false;
  return true;
}

export function sortPlansByRecent(plans: TripPlan[]): TripPlan[] {
  return [...plans].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadPlans(): TripPlan[] {
  const raw = readRaw('local', STORAGE_KEYS.plans);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const plans = parsed.filter(isPlanLike).map((plan) => ({
      ...plan,
      saved: typeof plan.saved === 'boolean' ? plan.saved : true,
      seedOffset: typeof plan.seedOffset === 'number' ? plan.seedOffset : 0,
      selectedVariant: plan.selectedVariant ?? null,
      createdAt: typeof plan.createdAt === 'number' ? plan.createdAt : plan.updatedAt,
    }));
    return sortPlansByRecent(plans).slice(0, CLASSROOM_MAX_PLANS);
  } catch {
    return [];
  }
}

export function savePlans(plans: TripPlan[]): boolean {
  return writeRaw('local', STORAGE_KEYS.plans, JSON.stringify(plans));
}

export function loadCurrentPlanId(): string | null {
  const id = readRaw('local', STORAGE_KEYS.currentPlanId);
  return id && id.length > 0 ? id : null;
}

export function saveCurrentPlanId(id: string | null): void {
  writeRaw('local', STORAGE_KEYS.currentPlanId, id);
}

export function loadSettings(): Settings {
  const raw = readRaw('local', STORAGE_KEYS.settings);
  if (!raw) return { ...DEFAULT_SETTINGS };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { ...DEFAULT_SETTINGS };
    return {
      theme: parsed.theme === 'dark' ? 'dark' : 'light',
      fontSize: parsed.fontSize === 'large' ? 'large' : 'default',
      reducedMotion: parsed.reducedMotion === true,
      // v1.0 설정에는 없던 필드는 기본값으로 보완한다(마이그레이션).
      highContrast: parsed.highContrast === true,
      classroomMode: parsed.classroomMode === true,
      aiModel: AI_MODELS.includes(parsed.aiModel as AiModel)
        ? (parsed.aiModel as AiModel)
        : DEFAULT_SETTINGS.aiModel,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: Settings): boolean {
  return writeRaw('local', STORAGE_KEYS.settings, JSON.stringify(settings));
}

/** 마지막으로 계획을 파일로 백업한 시각(ms). 없으면 null. */
export function loadLastBackupAt(): number | null {
  const raw = readRaw('local', STORAGE_KEYS.lastBackupAt);
  if (!raw) return null;
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function saveLastBackupAt(timestamp: number | null): void {
  writeRaw('local', STORAGE_KEYS.lastBackupAt, timestamp === null ? null : String(timestamp));
}

/** 테스트·초기화용: 이 앱의 localStorage 키만 지운다(다른 앱 데이터는 건드리지 않음). */
export function clearLocalAppKeys(): void {
  writeRaw('local', STORAGE_KEYS.plans, null);
  writeRaw('local', STORAGE_KEYS.currentPlanId, null);
  writeRaw('local', STORAGE_KEYS.settings, null);
}
