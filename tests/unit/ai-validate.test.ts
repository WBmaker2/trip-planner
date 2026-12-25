import { describe, expect, it } from 'vitest';
import { buildAiAdjustRequest, validateAiAdjustment } from '../../src/ai/validate-ai';
import { placePack } from '../../src/data/place-pack';
import { realStops } from '../../src/domain/timeline';
import type { AiAdjustRequest } from '../../src/domain/types';
import { clone, makePlan, sampleInput } from './helpers';

function makeRequest(days: 1 | 2 = 1): { plan: ReturnType<typeof makePlan>; req: AiAdjustRequest } {
  const plan = makePlan(sampleInput({ groupAlias: '2학년 3반 2모둠', days }), { variant: 'core' });
  return { plan, req: buildAiAdjustRequest(plan, '둘째 날 오후는 실내 위주로 바꿔 줘', placePack) };
}

describe('buildAiAdjustRequest', () => {
  it('모둠 별칭을 지우고 현재 일정·조건·가정값·후보 목록을 보낸다', () => {
    const { plan, req } = makeRequest(1);
    expect(req.input.groupAlias).toBe('');
    expect(req.input.days).toBe(1);
    expect(req.input.people).toBe(4);
    expect(req.input.budgetPerPerson).toBe(30000);
    expect(req.input.styles).toEqual(['역사·문화', '자연·체험']);
    expect(req.assumptions).toEqual(plan.assumptions);
    expect(JSON.stringify(req)).not.toContain('2학년 3반 2모둠');

    const currentIds = realStops(plan.selected!.days[0]).map((s) => s.placeId);
    expect(req.current.days).toEqual([{ day: 1, placeIds: currentIds }]);
    expect(req.current.days[0].placeIds).not.toContain('__lunch__');

    expect(req.candidates.length).toBeGreaterThan(0);
    expect(req.candidates.length).toBeLessThanOrEqual(24);
    const allowedRegions = new Set(['수도권', '강원', '충청']);
    for (const candidate of req.candidates) {
      const place = placePack.places.find((p) => p.id === candidate.id)!;
      expect(allowedRegions.has(place.region)).toBe(true);
      expect(Object.keys(candidate).sort()).toEqual([
        'costPerPerson',
        'durationMin',
        'id',
        'indoor',
        'name',
        'tags',
      ]);
    }
  });

  it('요청 문장을 200자로 자르고 앞뒤 공백을 정리한다', () => {
    const plan = makePlan();
    const req = buildAiAdjustRequest(plan, `  ${'가'.repeat(250)}  `, placePack);
    expect(Array.from(req.request)).toHaveLength(200);
    expect(req.request.startsWith('  ')).toBe(false);
  });

  it('1박 2일이면 현재 일정에 두 날이 모두 들어간다', () => {
    const { req } = makeRequest(2);
    expect(req.current.days.map((d) => d.day)).toEqual([1, 2]);
    expect(req.current.days[1].placeIds.length).toBeGreaterThan(0);
  });
});

describe('validateAiAdjustment', () => {
  it('정상 응답을 통과시키고 원본을 바꾸지 않는다', () => {
    const { plan, req } = makeRequest(1);
    const planSnapshot = clone(plan);
    const ids = req.candidates.slice(0, 2).map((c) => c.id);
    const raw = { days: [{ day: 1, placeIds: ids }], note: '실내 위주로 바꿨어요.' };
    const rawSnapshot = clone(raw);
    const result = validateAiAdjustment(raw, req);
    expect(result).toEqual({ ok: true, value: { days: [{ day: 1, placeIds: ids }], note: '실내 위주로 바꿨어요.' } });
    expect(raw).toEqual(rawSnapshot);
    expect(plan).toEqual(planSnapshot);
  });

  it('후보 목록 밖의 장소 ID가 하나라도 있으면 전체를 거부한다', () => {
    const { req } = makeRequest(1);
    const validId = req.candidates[0].id;
    const result = validateAiAdjustment(
      { days: [{ day: 1, placeIds: [validId, 'invented-place-id'] }], note: 'ok' },
      req,
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toContain('invented-place-id');
      expect(result.reason).toContain('후보');
    }
  });

  it('일수 불일치를 거부한다', () => {
    const { req } = makeRequest(1);
    const ids = req.candidates.slice(0, 2).map((c) => c.id);
    const tooMany = validateAiAdjustment(
      { days: [{ day: 1, placeIds: [ids[0]] }, { day: 2, placeIds: [ids[1]] }], note: 'ok' },
      req,
    );
    expect(tooMany.ok).toBe(false);
    if (!tooMany.ok) expect(tooMany.reason).toContain('일수 불일치');

    const twoDay = makeRequest(2).req;
    const tooFew = validateAiAdjustment({ days: [{ day: 1, placeIds: [ids[0]] }], note: 'ok' }, twoDay);
    expect(tooFew.ok).toBe(false);
  });

  it('하루 0곳 또는 5곳을 거부한다', () => {
    const { req } = makeRequest(1);
    const ids = req.candidates.slice(0, 5).map((c) => c.id);
    expect(validateAiAdjustment({ days: [{ day: 1, placeIds: [] }], note: 'ok' }, req).ok).toBe(false);
    expect(validateAiAdjustment({ days: [{ day: 1, placeIds: ids }], note: 'ok' }, req).ok).toBe(false);
    expect(validateAiAdjustment({ days: [{ day: 1, placeIds: ids.slice(0, 4) }], note: 'ok' }, req).ok).toBe(true);
  });

  it('같은 날 또는 다른 날의 장소 ID 중복을 거부한다', () => {
    const { req } = makeRequest(1);
    const id = req.candidates[0].id;
    const sameDay = validateAiAdjustment({ days: [{ day: 1, placeIds: [id, id] }], note: 'ok' }, req);
    expect(sameDay.ok).toBe(false);
    if (!sameDay.ok) expect(sameDay.reason).toContain('두 번');

    const twoDay = makeRequest(2).req;
    const acrossDays = validateAiAdjustment(
      {
        days: [
          { day: 1, placeIds: [id] },
          { day: 2, placeIds: [id] },
        ],
        note: 'ok',
      },
      twoDay,
    );
    expect(acrossDays.ok).toBe(false);
  });

  it('note가 120자를 넘거나 문자열이 아니면 거부하고, 120자는 통과한다', () => {
    const { req } = makeRequest(1);
    const id = req.candidates[0].id;
    const base = { days: [{ day: 1, placeIds: [id] }] };
    expect(validateAiAdjustment({ ...base, note: '가'.repeat(120) }, req).ok).toBe(true);
    const tooLong = validateAiAdjustment({ ...base, note: '가'.repeat(121) }, req);
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.reason).toContain('120');
    expect(validateAiAdjustment({ ...base, note: 123 }, req).ok).toBe(false);
    expect(validateAiAdjustment({ ...base }, req).ok).toBe(false);
    // 이모지도 코드 포인트 기준으로 센다.
    expect(validateAiAdjustment({ ...base, note: '😀'.repeat(120) }, req).ok).toBe(true);
    expect(validateAiAdjustment({ ...base, note: '😀'.repeat(121) }, req).ok).toBe(false);
  });

  it('날짜 번호가 범위를 벗어나거나 중복되면 거부한다', () => {
    const { req } = makeRequest(1);
    const id = req.candidates[0].id;
    expect(validateAiAdjustment({ days: [{ day: 0, placeIds: [id] }], note: 'ok' }, req).ok).toBe(false);
    expect(validateAiAdjustment({ days: [{ day: 2, placeIds: [id] }], note: 'ok' }, req).ok).toBe(false);

    const twoDay = makeRequest(2).req;
    const id2 = twoDay.candidates[1].id;
    expect(
      validateAiAdjustment(
        {
          days: [
            { day: 1, placeIds: [id] },
            { day: 1, placeIds: [id2] },
          ],
          note: 'ok',
        },
        twoDay,
      ).ok,
    ).toBe(false);
  });

  it('응답 날짜가 순서가 달라도 1일차부터 정렬해 돌려준다', () => {
    const twoDay = makeRequest(2).req;
    const [a, b] = twoDay.candidates.slice(0, 2).map((c) => c.id);
    const result = validateAiAdjustment(
      {
        days: [
          { day: 2, placeIds: [b] },
          { day: 1, placeIds: [a] },
        ],
        note: '순서 정리',
      },
      twoDay,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.days.map((d) => d.day)).toEqual([1, 2]);
  });

  it('days·placeIds 형식이 잘못되면 거부한다', () => {
    const { req } = makeRequest(1);
    const id = req.candidates[0].id;
    const bad: unknown[] = [
      null,
      [],
      'text',
      {},
      { days: 'nope', note: 'x' },
      { days: [null], note: 'x' },
      { days: [{ day: 1, placeIds: 'id' }], note: 'x' },
      { days: [{ day: 1, placeIds: [123] }], note: 'x' },
      { days: [{ day: '1', placeIds: [id] }], note: 'x' },
    ];
    for (const raw of bad) expect(validateAiAdjustment(raw, req).ok).toBe(false);
  });

  it('요청에 쓴 후보가 24곳을 넘으면 25번째 이후 ID는 거부한다', () => {
    const { req } = makeRequest(1);
    const extended: AiAdjustRequest = {
      ...req,
      candidates: Array.from({ length: 25 }, (_, i) => ({
        id: `cand-${i + 1}`,
        name: `후보 ${i + 1}`,
        tags: ['역사·문화'],
        indoor: true,
        durationMin: 60,
        costPerPerson: 0,
      })),
    };
    expect(validateAiAdjustment({ days: [{ day: 1, placeIds: ['cand-24'] }], note: 'ok' }, extended).ok).toBe(true);
    const outside = validateAiAdjustment({ days: [{ day: 1, placeIds: ['cand-25'] }], note: 'ok' }, extended);
    expect(outside.ok).toBe(false);
  });

  it('note 앞뒤 공백은 정리해서 돌려준다', () => {
    const { req } = makeRequest(1);
    const result = validateAiAdjustment(
      { days: [{ day: 1, placeIds: [req.candidates[0].id] }], note: '  짧은 설명  ' },
      req,
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.note).toBe('짧은 설명');
  });
});
