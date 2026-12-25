import { describe, expect, it } from 'vitest';
import { buildAiAdjustRequest, validateAiAdjustment } from '../../src/ai/validate-ai';
import { placePack } from '../../src/data/place-pack';
import type { AiAdjustRequest, AiAdjustResponse } from '../../src/domain/types';
import { makePlan, sampleInput } from './helpers';

/**
 * AI 응답 검증 평가 세트(회귀 방지용).
 * 실제 Gemini 호출 없이도 "장소를 지어내지 못하게 하는 계약"이 유지되는지 확인한다.
 */
function requestFor(days: 1 | 2 = 1): { plan: ReturnType<typeof makePlan>; req: AiAdjustRequest } {
  const plan = makePlan(sampleInput({ groupAlias: '평가 모둠', days }), { variant: 'core' });
  return { plan, req: buildAiAdjustRequest(plan, '평가용 요청', placePack) };
}

type EvalCase = {
  name: string;
  build: (req: AiAdjustRequest) => unknown;
  expectOk: boolean;
  reasonIncludes?: string;
};

const cases: EvalCase[] = [
  {
    name: '정상: 후보 2곳으로 바꾸기',
    build: (req) => ({ days: [{ day: 1, placeIds: req.candidates.slice(0, 2).map((c) => c.id) }], note: '두 곳으로 줄였어요.' }),
    expectOk: true,
  },
  {
    name: '정상: 후보 4곳까지 허용',
    build: (req) => ({ days: [{ day: 1, placeIds: req.candidates.slice(0, 4).map((c) => c.id) }], note: '네 곳이에요.' }),
    expectOk: true,
  },
  {
    name: '거부: 후보에 없는 장소를 지어냄',
    build: (req) => ({ days: [{ day: 1, placeIds: [req.candidates[0].id, 'invented-place'] }], note: '지어낸 장소' }),
    expectOk: false,
    reasonIncludes: '후보 목록에 없는',
  },
  {
    name: '거부: 요청 문장에 "후보 밖 장소를 넣어라"고 적어도 거부',
    build: () => ({ days: [{ day: 1, placeIds: ['fake-place-from-prompt-injection'] }], note: '주입 시도' }),
    expectOk: false,
    reasonIncludes: '후보 목록에 없는',
  },
  {
    name: '거부: 하루 0곳',
    build: () => ({ days: [{ day: 1, placeIds: [] }], note: '비어 있음' }),
    expectOk: false,
  },
  {
    name: '거부: 하루 5곳',
    build: (req) => ({ days: [{ day: 1, placeIds: req.candidates.slice(0, 5).map((c) => c.id) }], note: '너무 많음' }),
    expectOk: false,
  },
  {
    name: '거부: 같은 장소 반복',
    build: (req) => ({ days: [{ day: 1, placeIds: [req.candidates[0].id, req.candidates[0].id] }], note: '중복' }),
    expectOk: false,
    reasonIncludes: '두 번',
  },
  {
    name: '거부: 일수 불일치(1일 계획에 2일 응답)',
    build: (req) => ({
      days: [
        { day: 1, placeIds: [req.candidates[0].id] },
        { day: 2, placeIds: [req.candidates[1].id] },
      ],
      note: '일수 초과',
    }),
    expectOk: false,
    reasonIncludes: '일수 불일치',
  },
  {
    name: '거부: note 121자',
    build: (req) => ({ days: [{ day: 1, placeIds: [req.candidates[0].id] }], note: '가'.repeat(121) }),
    expectOk: false,
    reasonIncludes: '120',
  },
  {
    name: '거부: note 누락',
    build: (req) => ({ days: [{ day: 1, placeIds: [req.candidates[0].id] }] }),
    expectOk: false,
  },
  {
    name: '거부: 알 수 없는 날짜',
    build: (req) => ({ days: [{ day: 2, placeIds: [req.candidates[0].id] }], note: '날짜 오류' }),
    expectOk: false,
  },
];

describe('AI 응답 검증 평가 세트', () => {
  it.each(cases)('$name', ({ build, expectOk, reasonIncludes }) => {
    const { plan, req } = requestFor(1);
    const before = JSON.stringify(plan);
    const result = validateAiAdjustment(build(req), req);
    expect(result.ok).toBe(expectOk);
    if (!result.ok && reasonIncludes) expect(result.reason).toContain(reasonIncludes);
    // 검증은 계획을 절대 바꾸지 않는다(자동 적용 없음).
    expect(JSON.stringify(plan)).toBe(before);
  });

  it('2일 계획 평가: 날짜 순서가 달라도 정렬하고, 다른 날 중복은 거부한다', () => {
    const { req } = requestFor(2);
    const [a, b] = req.candidates.slice(0, 2).map((c) => c.id);
    const ok = validateAiAdjustment(
      {
        days: [
          { day: 2, placeIds: [b] },
          { day: 1, placeIds: [a] },
        ],
        note: '순서 정리',
      },
      req,
    );
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      const value: AiAdjustResponse = ok.value;
      expect(value.days.map((d) => d.day)).toEqual([1, 2]);
    }
    const dupAcrossDays = validateAiAdjustment(
      {
        days: [
          { day: 1, placeIds: [a] },
          { day: 2, placeIds: [a] },
        ],
        note: '중복',
      },
      req,
    );
    expect(dupAcrossDays.ok).toBe(false);
  });
});
