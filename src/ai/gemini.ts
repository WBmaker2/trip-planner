import type { AiAdjustRequest, AiAdjustResponse } from '../domain/types';
import { SYSTEM_PROMPT_V1 } from './prompt';
import { validateAiAdjustment, AI_MAX_CANDIDATES, AI_MAX_REQUEST_CHARS } from './validate-ai';

export const GEMINI_ENDPOINT_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
export const TIMEOUT_MS = 20_000;
export const MAX_ATTEMPTS = 2;

export type AiErrorCode =
  | 'key'
  | 'rate-limit'
  | 'server'
  | 'request'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'invalid-response';

export class AiError extends Error {
  readonly code: AiErrorCode;

  constructor(code: AiErrorCode, message: string) {
    super(message);
    this.name = 'AiError';
    this.code = code;
  }
}

export const AI_INVALID_RESPONSE_MESSAGE = 'AI 제안을 정리하지 못했어요. 직접 장소를 바꿔 보세요.';

/** HTTP 상태를 학생이 읽을 수 있는 한국어 오류로 바꾼다. 응답 본문·키는 노출하지 않는다. */
export function mapHttpStatus(status: number): AiError {
  if (status === 400 || status === 401 || status === 403) {
    return new AiError('key', 'API 키가 올바르지 않거나 사용 권한이 없어요. 설정에서 Gemini 키를 확인해 주세요.');
  }
  if (status === 429) {
    return new AiError('rate-limit', 'AI 사용 한도를 넘었어요. 잠시 후 다시 시도해 주세요.');
  }
  if (status >= 500) {
    return new AiError('server', 'AI 서버가 잠시 응답하지 않아요. 잠시 후 다시 시도해 주세요.');
  }
  return new AiError('request', 'AI 요청을 처리하지 못했어요. 잠시 후 다시 시도해 주세요.');
}

/**
 * Gemini 요청 본문. 후보는 최대 24곳만 보내고, 재시도 때는 이전 응답이 왜 거부됐는지 한 줄 덧붙인다.
 * API 키는 본문에 넣지 않는다(호출 시 x-goog-api-key 헤더로만 전송).
 */
export function buildGeminiBody(req: AiAdjustRequest, retryReason?: string): Record<string, unknown> {
  const payload = {
    ...req,
    request: req.request.slice(0, AI_MAX_REQUEST_CHARS),
    candidates: req.candidates.slice(0, AI_MAX_CANDIDATES),
  };
  const parts: { text: string }[] = [{ text: JSON.stringify(payload) }];
  if (retryReason) {
    parts.push({
      text: `Your previous response was invalid (${retryReason}). Return ONLY corrected JSON matching the schema.`,
    });
  }
  return {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT_V1 }] },
    contents: [{ role: 'user', parts }],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2,
      maxOutputTokens: 1024,
    },
  };
}

/** Gemini 응답에서 첫 번째 텍스트 파트를 꺼낸다. */
export function extractCandidateText(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const candidates = (data as { candidates?: unknown }).candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  const content = (candidates[0] as { content?: unknown })?.content;
  const parts = (content as { parts?: unknown })?.parts;
  if (!Array.isArray(parts) || parts.length === 0) return null;
  const text = (parts[0] as { text?: unknown })?.text;
  return typeof text === 'string' ? text : null;
}

type ParsedJson = { ok: true; value: unknown } | { ok: false; reason: string };

/** JSON 앞뒤의 코드 펜스만 벗겨낸다. 그 밖의 임의 텍스트는 허용하지 않는다. */
export function parseAiJson(text: string): ParsedJson {
  let cleaned = text.replace(/^\uFEFF/, '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(cleaned);
  if (fenced) cleaned = fenced[1].trim();
  try {
    return { ok: true, value: JSON.parse(cleaned) as unknown };
  } catch {
    return { ok: false, reason: '응답이 올바른 JSON이 아니에요.' };
  }
}

type AttemptResult = { kind: 'ok'; value: AiAdjustResponse } | { kind: 'invalid'; reason: string };

async function callOnce(
  req: AiAdjustRequest,
  apiKey: string,
  model: string,
  retryReason: string | undefined,
  signal?: AbortSignal,
): Promise<AttemptResult> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, TIMEOUT_MS);
  const onOuterAbort = () => controller.abort();

  if (signal?.aborted) {
    clearTimeout(timer);
    throw new AiError('aborted', '요청을 취소했어요.');
  }
  signal?.addEventListener('abort', onOuterAbort, { once: true });

  const url = `${GEMINI_ENDPOINT_BASE}/${encodeURIComponent(model)}:generateContent`;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(buildGeminiBody(req, retryReason)),
      signal: controller.signal,
    });
    if (!response.ok) throw mapHttpStatus(response.status);

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      if (signal?.aborted) throw new AiError('aborted', '요청을 취소했어요.');
      if (timedOut) throw new AiError('timeout', 'AI 응답이 20초 안에 오지 않았어요. 다시 시도해 주세요.');
      return { kind: 'invalid', reason: '응답 본문을 JSON으로 읽지 못했어요.' };
    }

    const text = extractCandidateText(data);
    if (!text || text.trim().length === 0) return { kind: 'invalid', reason: '응답 텍스트가 비어 있어요.' };

    const parsed = parseAiJson(text);
    if (!parsed.ok) return { kind: 'invalid', reason: parsed.reason };

    const checked = validateAiAdjustment(parsed.value, req);
    if (!checked.ok) return { kind: 'invalid', reason: checked.reason };
    return { kind: 'ok', value: checked.value };
  } catch (error) {
    if (error instanceof AiError) throw error;
    if (signal?.aborted) throw new AiError('aborted', '요청을 취소했어요.');
    if (timedOut) throw new AiError('timeout', 'AI 응답이 20초 안에 오지 않았어요. 다시 시도해 주세요.');
    throw new AiError('network', '네트워크 연결을 확인한 뒤 다시 시도해 주세요.');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onOuterAbort);
  }
}

/**
 * Gemini에 일정 조정을 요청한다.
 * - 키는 x-goog-api-key 헤더로만 보낸다.
 * - 20초 타임아웃, 브라우저 오프라인이면 즉시 네트워크 오류.
 * - 스키마·ID 검증 실패(파싱 실패 포함)는 오류 이유를 붙여 1회만 자동 재요청하고,
 *   다시 실패하면 "AI 제안을 정리하지 못했어요..." 오류를 던진다.
 * - HTTP/네트워크/시간 초과 오류는 그대로 던져 UI가 재시도 버튼을 보여 준다.
 */
export async function requestAdjustment(
  req: AiAdjustRequest,
  apiKey: string,
  model: string = DEFAULT_GEMINI_MODEL,
  signal?: AbortSignal,
): Promise<AiAdjustResponse> {
  const key = apiKey.trim();
  if (!key) {
    throw new AiError('key', 'Gemini API 키가 없어요. 설정에서 키를 먼저 넣어 주세요.');
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new AiError('network', '오프라인 상태예요. 연결된 뒤 다시 시도해 주세요.');
  }

  let retryReason: string | undefined;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const result = await callOnce(req, key, model, retryReason, signal);
    if (result.kind === 'ok') return result.value;
    retryReason = result.reason;
  }
  throw new AiError('invalid-response', AI_INVALID_RESPONSE_MESSAGE);
}
