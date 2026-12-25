import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { computeCost, defaultAssumptions } from '../../src/domain/costs';
import { computeWarnings } from '../../src/domain/warnings';
import { buildReadAloudText } from '../../src/ui/plan-feedback';
import { makeDay, makeItinerary, makePlan, makeStop, sampleInput } from './helpers';

describe('buildReadAloudText', () => {
  it('별칭·코스·비용·경고·일자별 장소를 읽기 문장으로 만든다', () => {
    const plan = makePlan(sampleInput({ groupAlias: '낭독 모둠' }), { variant: 'core' });
    const selected = plan.selected!;
    const cost = computeCost(selected, plan.input, defaultAssumptions());
    const warnings = computeWarnings(selected, plan.input, cost, defaultAssumptions(), placePack);
    const text = buildReadAloudText(plan, selected, cost, warnings);
    expect(text).toContain('낭독 모둠 여행 계획이에요.');
    expect(text).toContain('핵심 알찬 코스');
    expect(text).toContain('1인 예상 비용은');
    expect(text).toContain('걸리는 경고는 없어요.');
    expect(text).toContain('1일차 수도권, 09:30 시작.');
    expect(text).toContain('예시 ');
    expect(text).toContain('일정 목록과 경비표');
  });

  it('별칭이 없으면 "우리 모둠"으로 읽고, 빈 날과 경고를 안내한다', () => {
    const plan = makePlan(sampleInput({ groupAlias: '', days: 2, budgetPerPerson: 10000 }), { variant: 'relaxed' });
    const selected = makeItinerary([makeDay(1, [makeStop('sample-capital-01')]), makeDay(2, [], '강원')], 'relaxed');
    const assumptions = { ...defaultAssumptions(), lodgingPerNight: 0 };
    const cost = computeCost(selected, plan.input, assumptions);
    const warnings = computeWarnings(selected, plan.input, cost, assumptions, placePack);
    const text = buildReadAloudText(plan, selected, cost, warnings);
    expect(text).toContain('우리 모둠 여행 계획이에요.');
    expect(text).toContain('초과해요');
    expect(text).toContain('확인할 점이');
    expect(text).toContain('숙박비 0원');
    expect(text).toContain('2일차 일정은 비어 있어요.');
  });

  it('시작 시각을 바꾼 날은 바뀐 시각으로 읽는다', () => {
    const plan = makePlan();
    const selected = plan.selected!;
    selected.days[0].startMin = 600;
    const cost = computeCost(selected, plan.input, defaultAssumptions());
    const warnings = computeWarnings(selected, plan.input, cost, defaultAssumptions(), placePack);
    const text = buildReadAloudText(plan, selected, cost, warnings);
    expect(text).toContain('10:00 시작.');
  });
});
