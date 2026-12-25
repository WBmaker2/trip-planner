import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { setDayStart } from '../../src/domain/plan-edit';
import {
  BUNDLE_KIND,
  EXPORT_APP_ID,
  SHARE_CODE_PREFIX,
  parseImportedPlan,
  parseImportedPlanBundle,
  parsePlanShareCode,
  serializePlan,
  serializePlanBundle,
  serializePlanShareCode,
} from '../../src/domain/plan-io';
import { realStops } from '../../src/domain/timeline';
import type { TripPlan } from '../../src/domain/types';
import { makePlan, sampleInput } from './helpers';

function richPlan(alias = '공유 모둠'): TripPlan {
  let plan = makePlan(sampleInput({ groupAlias: alias, days: 2 }), {
    variant: 'core',
    seedOffset: 2,
    assumptions: { lunch: 12000, roundTripExtra: 5000, contingencyPct: 15 },
  });
  plan = setDayStart(plan, 1, 10 * 60);
  plan.safetyChecks = ['weather', 'official-info'];
  plan.aiNote = '둘째 날 오후는 실내 위주로 바꿨어요.';
  plan.saved = true;
  return plan;
}

describe('단일 계획 JSON과 startMin', () => {
  it('하루 시작 시각(startMin)을 내보내고 가져올 때 유지한다', () => {
    const plan = richPlan();
    expect(plan.selected!.days[0].startMin).toBe(600);
    const text = serializePlan(plan, 1_700_000_000_000);
    const raw = JSON.parse(text);
    expect(raw.plan.selected.days[0].startMin).toBe(600);
    expect(raw.plan.selected.days[1].startMin).toBeUndefined();
    const parsed = parseImportedPlan(text, placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plan.selected!.days[0].startMin).toBe(600);
    expect(realStops(parsed.plan.selected!.days[0])[0].arriveAt).toBe('10:00');
  });

  it('시작 시각이 허용 범위를 벗어나면 가져오기를 거부한다', () => {
    const raw = JSON.parse(serializePlan(richPlan()));
    raw.plan.selected.days[0].startMin = 13 * 60;
    const result = parseImportedPlan(JSON.stringify(raw));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('시작 시각');
  });
});

describe('전체 백업 번들', () => {
  it('모든 계획을 kind:"bundle" 파일로 내보내고 다시 가져온다', () => {
    const a = richPlan('A모둠');
    const b = makePlan(sampleInput({ groupAlias: 'B모둠' }), { variant: 'budget' });
    b.safetyChecks = ['weather'];
    b.saved = true;
    const text = serializePlanBundle([a, b], 1_700_000_000_000);
    const raw = JSON.parse(text);
    expect(raw).toMatchObject({ app: EXPORT_APP_ID, kind: BUNDLE_KIND, version: 1 });
    expect(raw.plans).toHaveLength(2);
    expect(text).not.toContain('apiKey');

    const parsed = parseImportedPlanBundle(text, placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.plans).toHaveLength(2);
    expect(parsed.plans[0].input.groupAlias).toBe('A모둠');
    expect(parsed.plans[1].input.groupAlias).toBe('B모둠');
    expect(parsed.plans[0].selected!.days[0].startMin).toBe(600);
    expect(parsed.plans[0].assumptions.roundTripExtra).toBe(5000);
    expect(parsed.plans[0].safetyChecks).toEqual(['weather', 'official-info']);
    expect(parsed.plans[0].aiNote).toBe('둘째 날 오후는 실내 위주로 바꿨어요.');
    expect(parsed.plans[0].updatedAt).toBe(1_800_000_000_000);
    expect(parsed.plans[1].updatedAt).toBe(1_800_000_000_000 - 1);
    expect(parsed.plans.every((p) => p.saved)).toBe(true);
  });

  it('번들에 섞인 API 키·알 수 없는 필드는 버린다', () => {
    const raw = JSON.parse(serializePlanBundle([richPlan()]));
    raw.apiKey = 'AIzaLEAK';
    raw.plans[0].apiKey = 'AIzaLEAK';
    raw.plans[0].input.apiKey = 'AIzaLEAK';
    const parsed = parseImportedPlanBundle(JSON.stringify(raw), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(JSON.stringify(parsed)).not.toContain('AIzaLEAK');
  });

  it('번들이 아니거나 버전이 다르거나 비어 있으면 거부한다', () => {
    const text = serializePlanBundle([richPlan()]);
    const wrongKind = JSON.parse(text);
    wrongKind.kind = 'other';
    expect(parseImportedPlanBundle(JSON.stringify(wrongKind)).ok).toBe(false);
    const wrongVersion = JSON.parse(text);
    wrongVersion.version = 2;
    expect(parseImportedPlanBundle(JSON.stringify(wrongVersion)).ok).toBe(false);
    const empty = JSON.parse(text);
    empty.plans = [];
    expect(parseImportedPlanBundle(JSON.stringify(empty)).ok).toBe(false);
    expect(parseImportedPlanBundle('{broken').ok).toBe(false);
    // 단일 계획 파일은 번들 가져오기로 거부하고, 번들 파일은 단일 가져오기로 거부한다.
    expect(parseImportedPlanBundle(serializePlan(richPlan())).ok).toBe(false);
    expect(parseImportedPlan(text).ok).toBe(false);
  });

  it('계획이 하나라도 잘못되면 번들 전체를 거부한다', () => {
    const raw = JSON.parse(serializePlanBundle([richPlan('A'), richPlan('B')]));
    raw.plans[1].input.people = 1;
    const parsed = parseImportedPlanBundle(JSON.stringify(raw));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.reason).toContain('2번째');
      expect(parsed.reason).toContain('여행 조건');
    }
  });

  it('50개를 넘는 번들은 거부한다', () => {
    const raw = { app: EXPORT_APP_ID, kind: BUNDLE_KIND, version: 1, plans: Array.from({ length: 51 }, () => ({})) };
    const parsed = parseImportedPlanBundle(JSON.stringify(raw));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.reason).toContain('50개');
  });
});

describe('공유 코드 (TP1.)', () => {
  it('계획을 공유 코드로 만들고 다시 가져오면 조건·일정·체크·AI 메모가 유지된다', () => {
    const plan = richPlan();
    const code = serializePlanShareCode(plan);
    expect(code.startsWith(SHARE_CODE_PREFIX)).toBe(true);
    expect(code).not.toContain('apiKey');
    expect(code).not.toContain('candidates');
    // 줄바꿈·공백이 섞여도 읽는다.
    const wrapped = `${code.slice(0, 20)}\n  ${code.slice(20)}  `;
    const parsed = parsePlanShareCode(wrapped, placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const restored = parsed.plan;
    expect(restored.input).toEqual(plan.input);
    expect(restored.assumptions).toEqual(plan.assumptions);
    expect(restored.selectedVariant).toBe('core');
    expect(restored.selected!.variant).toBe('core');
    expect(restored.selected!.days[0].startMin).toBe(600);
    for (let i = 0; i < plan.selected!.days.length; i += 1) {
      expect(restored.selected!.days[i].region).toBe(plan.selected!.days[i].region);
      expect(realStops(restored.selected!.days[i]).map((s) => s.placeId)).toEqual(
        realStops(plan.selected!.days[i]).map((s) => s.placeId),
      );
    }
    expect(restored.safetyChecks).toEqual(['weather', 'official-info']);
    expect(restored.aiNote).toBe('둘째 날 오후는 실내 위주로 바꿨어요.');
    expect(restored.candidates).toHaveLength(3);
    expect(restored.saved).toBe(true);
  });

  it('선택한 코스가 없는 계획도 공유 코드로 주고받을 수 있다', () => {
    const plan = makePlan(sampleInput({ groupAlias: '미선택 모둠' }));
    plan.selected = null;
    plan.selectedVariant = null;
    const parsed = parsePlanShareCode(serializePlanShareCode(plan), placePack, 1_800_000_000_000);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.plan.input.groupAlias).toBe('미선택 모둠');
      expect(parsed.plan.selected).toBeNull();
      expect(parsed.plan.selectedVariant).toBeNull();
    }
  });

  it('형식이 다르거나 잘린 코드, 지원하지 않는 버전은 거부한다', () => {
    expect(parsePlanShareCode('hello')).toMatchObject({ ok: false });
    if (true) {
      const wrong = parsePlanShareCode('hello');
      if (!wrong.ok) expect(wrong.reason).toContain('TP1.');
    }
    const code = serializePlanShareCode(richPlan());
    const truncated = parsePlanShareCode(code.slice(0, code.length - 12));
    expect(truncated.ok).toBe(false);
    const notJson = `${SHARE_CODE_PREFIX}${Buffer.from('not json', 'utf8').toString('base64url')}`;
    expect(parsePlanShareCode(notJson).ok).toBe(false);
    const v2 = `${SHARE_CODE_PREFIX}${Buffer.from(JSON.stringify({ v: 2 }), 'utf8').toString('base64url')}`;
    const v2Result = parsePlanShareCode(v2);
    expect(v2Result.ok).toBe(false);
    if (!v2Result.ok) expect(v2Result.reason).toContain('버전');
  });

  it('현재 장소 팩에 없는 장소 ID가 든 공유 코드는 거부한다', () => {
    const plan = richPlan();
    const raw = JSON.parse(serializePlanBundle([plan])).plans[0];
    const dto = {
      v: 1,
      n: plan.input.groupAlias,
      d: plan.input.days,
      p: plan.input.people,
      b: plan.input.budgetPerPerson,
      r: plan.input.departureRegion,
      t: plan.input.transport,
      st: plan.input.styles,
      w: plan.input.rainIndoor ? 1 : 0,
      a: [10000, 12000, 3000, 1500, 15000, 50000, 10, 0],
      so: 0,
      sv: 'core',
      sel: [
        { d: 1, r: '수도권', ids: ['sample-capital-01', 'invented-place'] },
        { d: 2, r: '강원', ids: ['sample-gangwon-01'] },
      ],
      c: [],
    };
    const code = `${SHARE_CODE_PREFIX}${Buffer.from(JSON.stringify(dto), 'utf8').toString('base64url')}`;
    const result = parsePlanShareCode(code, placePack, 1_800_000_000_000);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toContain('invented-place');
    void raw;
  });
});
