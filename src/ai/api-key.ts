/**
 * Gemini API 키 보관.
 * - 기본: sessionStorage (탭을 닫으면 사라짐)
 * - "이 기기에 키 저장"을 체크한 경우에만 localStorage
 * - 키는 계획·내보내기·인쇄·URL·로그에 넣지 않는다.
 */
export const API_KEY_STORAGE_KEY = 'trip-planner:v1:apiKey';

function safeGet(storage: 'session' | 'local'): string {
  try {
    const store = storage === 'session' ? window.sessionStorage : window.localStorage;
    return store.getItem(API_KEY_STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

function safeSet(storage: 'session' | 'local', value: string | null): void {
  try {
    const store = storage === 'session' ? window.sessionStorage : window.localStorage;
    if (value === null) store.removeItem(API_KEY_STORAGE_KEY);
    else store.setItem(API_KEY_STORAGE_KEY, value);
  } catch {
    // 저장소를 쓸 수 없는 브라우저(사생활 보호 모드 등)에서는 조용히 무시한다.
  }
}

export function getApiKey(): string {
  return safeGet('session') || safeGet('local');
}

/** 키를 저장하고 실제 저장된 값을 돌려준다. 빈 문자열이면 삭제. */
export function setApiKey(rawKey: string, rememberOnDevice: boolean): string {
  const key = rawKey.trim();
  safeSet('session', null);
  safeSet('local', null);
  if (!key) return '';
  safeSet(rememberOnDevice ? 'local' : 'session', key);
  return key;
}

export function clearApiKey(): void {
  safeSet('session', null);
  safeSet('local', null);
}

export function isApiKeyRemembered(): boolean {
  return safeGet('local').length > 0;
}

/** 화면 표시용 마스킹. 키 전체 길이나 앞뒤 일부 외에는 드러내지 않는다. */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '•'.repeat(trimmed.length);
  return `${trimmed.slice(0, 4)}${'•'.repeat(8)}${trimmed.slice(-4)}`;
}
