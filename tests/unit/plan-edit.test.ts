import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { computeCost } from '../../src/domain/costs';
import {
  addStop,
  applyAiAdjustment,
  moveStop,
  previewAiAdjustment,
  previewReplaceStop,
  recomputePlan,
  removeStop,
  replaceStop,
  setDayStart,
} from '../../src/domain/plan-edit';
import { dayEndMinute, realStops } from '../../src/domain/timeline';
import type { AiAdjustResponse, TripPlan } from '../../src/domain/types';
import { computeWarnings } from '../../src/domain/warnings';
import { clone, makePlan, sampleInput } from './helpers';

function dayReals(plan: TripPlan, dayNumber: number) {
  const day = plan.selected!.days.find((d) => d.day === dayNumber)!;
  return { day, reals: realStops(day) };
}

function removeAll(plan: TripPlan, dayNumber: number): TripPlan {
  let next = plan;
  let guard = 0;
  while (dayReals(next, dayNumber).reals.length > 0 && guard < 10) {
    next = removeStop(next, dayNumber, dayReals(next, dayNumber).reals[0].id);
    guard += 1;
  }
  return next;
}

describe('removeStop', () => {
  it('장소를 빼고 타임라인·장소 수·이동 합을 다시 계산하며 원본은 바꾸지 않는다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const { reals } = dayReals(plan, 1);
    const target = reals[1];
    const next = removeStop(plan, 1, target.id);

    expect(next).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    expect(dayReals(next, 1).reals.map((s) => s.placeId)).not.toContain(target.placeId);
    expect(dayReals(next, 1).reals).toHaveLength(reals.length - 1);
    expect(next.selected!.placeCount).toBe(plan.selected!.placeCount - 1);
    const expectedTransfer = next.selected!.days[0].stops.reduce((sum, s) => sum + s.transferMinFromPrev, 0);
    expect(next.selected!.totalTransferMin).toBe(expectedTransfer);
  });

  it('없는 stopId나 날짜면 원본을 그대로 돌려준다', () => {
    const plan = makePlan();
    expect(removeStop(plan, 1, 'no-such-stop')).toBe(plan);
    expect(removeStop(plan, 3, dayReals(plan, 1).reals[0].id)).toBe(plan);
  });

  it('그날 장소를 모두 빼면 빈 일정이 되고 empty-day 경고가 뜬다', () => {
    const plan = makePlan();
    const empty = removeAll(plan, 1);
    expect(empty.selected!.days[0].stops).toEqual([]);
    expect(empty.selected!.days[0].activeMin).toBe(0);
    expect(empty.selected!.placeCount).toBe(0);
    const cost = computeCost(empty.selected!, empty.input, empty.assumptions);
    const warnings = computeWarnings(empty.selected!, empty.input, cost, empty.assumptions, placePack);
    expect(warnings.some((w) => w.id === 'empty-day')).toBe(true);
  });

  it('삭제 후 경고의 stopId는 남아 있는 장소만 가리킨다', () => {
    const plan = makePlan(sampleInput({ transport: 'transit', styles: ['예술·감성'], budgetPerPerson: 200000 }), {
      variant: 'relaxed',
    });
    const { reals } = dayReals(plan, 1);
    const target = reals[1];
    const next = removeStop(plan, 1, target.id);
    const cost = computeCost(next.selected!, next.input, next.assumptions);
    const warnings = computeWarnings(next.selected!, next.input, cost, next.assumptions, placePack);
    const remainingIds = new Set(next.selected!.days[0].stops.map((s) => s.id));
    for (const warning of warnings) {
      if (warning.stopId) expect(remainingIds.has(warning.stopId)).toBe(true);
      expect(warning.stopId).not.toBe(target.id);
    }
  });
});

describe('replaceStop', () => {
  it('같은 날 같은 권역의 다른 장소로 바꾸고 새 stopId로 타임라인을 다시 만든다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const { reals } = dayReals(plan, 1);
    const target = reals[1];
    const usedToday = new Set(reals.map((s) => s.placeId));
    const replacement = placePack.places.find((p) => p.region === '수도권' && !usedToday.has(p.id))!;
    expect(replacement).toBeDefined();

    const next = replaceStop(plan, 1, target.id, replacement.id);
    expect(next).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    const after = dayReals(next, 1).reals;
    expect(after).toHaveLength(reals.length);
    expect(after.some((s) => s.placeId === replacement.id)).toBe(true);
    expect(after.some((s) => s.placeId === target.placeId)).toBe(false);
    const newStop = after.find((s) => s.placeId === replacement.id)!;
    expect(newStop.id).toBe(`d1-${replacement.id}`);
    expect(newStop.costPerPerson).toBe(replacement.costPerPerson);
    expect(newStop.stayMin).toBe(replacement.durationMin);
    expect(next.selected!.placeCount).toBe(plan.selected!.placeCount);
    // 타임라인이 장소 순서대로 다시 계산되어 도착 시각이 오름차순이다.
    const times = after.map((s) => s.arriveAt);
    expect([...times].sort()).toEqual(times);
  });

  it('같은 날 이미 있는 장소·다른 권역 장소·없는 장소로는 바꿀 수 없다', () => {
    const plan = makePlan();
    const { reals } = dayReals(plan, 1);
    const target = reals[1];
    const alreadyUsed = reals[0].placeId;
    expect(replaceStop(plan, 1, target.id, alreadyUsed)).toBe(plan);
    const otherRegion = placePack.places.find((p) => p.region === '강원')!;
    expect(replaceStop(plan, 1, target.id, otherRegion.id)).toBe(plan);
    expect(replaceStop(plan, 1, target.id, 'no-such-place')).toBe(plan);
    expect(replaceStop(plan, 1, target.id, target.placeId)).toBe(plan);
  });
});

describe('moveStop', () => {
  it('위/아래로 한 칸씩 옮기고 도착 시각과 이동 시간을 다시 계산한다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const { reals } = dayReals(plan, 1);
    const firstId = reals[0].id;
    const secondId = reals[1].id;

    const down = moveStop(plan, 1, firstId, 1);
    expect(down).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    const after = dayReals(down, 1).reals;
    expect(after[0].id).toBe(secondId);
    expect(after[1].id).toBe(firstId);
    expect(after[0].transferMinFromPrev).toBe(0);
    expect(after[1].transferMinFromPrev).toBeGreaterThan(0);
    expect(after[1].arriveAt).not.toBe(reals[1].arriveAt);

    const up = moveStop(down, 1, firstId, -1);
    expect(dayReals(up, 1).reals.map((s) => s.id)).toEqual(reals.map((s) => s.id));
  });

  it('경계를 벗어나면 원본을 그대로 돌려준다', () => {
    const plan = makePlan();
    const { reals } = dayReals(plan, 1);
    expect(moveStop(plan, 1, reals[0].id, -1)).toBe(plan);
    expect(moveStop(plan, 1, reals[reals.length - 1].id, 1)).toBe(plan);
    expect(moveStop(plan, 1, 'no-such', 1)).toBe(plan);
  });
});

describe('addStop', () => {
  it('같은 날 같은 권역 장소를 하루 최대 4곳까지 추가한다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const { reals } = dayReals(plan, 1);
    expect(reals).toHaveLength(3);
    const usedToday = new Set(reals.map((s) => s.placeId));
    const candidates = placePack.places.filter((p) => p.region === '수도권' && !usedToday.has(p.id));
    expect(candidates.length).toBeGreaterThanOrEqual(2);

    const four = addStop(plan, 1, candidates[0].id);
    expect(four).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    expect(dayReals(four, 1).reals).toHaveLength(4);
    expect(dayReals(four, 1).reals[3].placeId).toBe(candidates[0].id);
    expect(four.selected!.placeCount).toBe(4);

    // 5번째는 거부
    expect(addStop(four, 1, candidates[1].id)).toBe(four);
    // 중복도 거부
    expect(addStop(plan, 1, reals[0].placeId)).toBe(plan);
    // 다른 권역도 거부
    const otherRegion = placePack.places.find((p) => p.region === '강원')!;
    expect(addStop(plan, 1, otherRegion.id)).toBe(plan);
  });

  it('빈 날에 장소를 넣으면 그 장소의 권역으로 날 권역이 정해진다', () => {
    const plan = makePlan();
    const empty = removeAll(plan, 1);
    expect(empty.selected!.days[0].region).toBe('수도권');
    const gangwon = placePack.places.filter((p) => p.region === '강원');
    const one = addStop(empty, 1, gangwon[0].id);
    expect(one.selected!.days[0].region).toBe('강원');
    expect(dayReals(one, 1).reals[0].placeId).toBe(gangwon[0].id);
    expect(dayReals(one, 1).reals[0].arriveAt).toBe('09:30');
    // 이제 같은 날에 수도권 장소는 못 넣는다.
    expect(addStop(one, 1, 'sample-capital-01')).toBe(one);
    // 같은 강원 장소는 넣을 수 있다.
    const two = addStop(one, 1, gangwon[1].id);
    expect(dayReals(two, 1).reals).toHaveLength(2);
    expect(two.selected!.days[0].region).toBe('강원');
  });
});

describe('recomputePlan', () => {
  it('장소 순서로 타임라인을 다시 계산한 결과가 원래 일정과 같다', () => {
    const plan = makePlan();
    const next = recomputePlan(plan);
    expect(next).not.toBe(plan);
    expect(next.selected).toEqual(plan.selected);
    expect(plan.selected).toEqual(clone(plan.selected));
  });

  it('selected가 없으면 그대로 돌려준다', () => {
    const plan = makePlan();
    plan.selected = null;
    expect(recomputePlan(plan)).toBe(plan);
  });
});

describe('setDayStart', () => {
  it('하루 시작 시각을 바꾸면 타임라인·종료 시각이 다시 계산되고 원본은 그대로다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const next = setDayStart(plan, 1, 11 * 60);
    expect(next).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    const day = next.selected!.days[0];
    expect(day.startMin).toBe(660);
    expect(realStops(day)[0].arriveAt).toBe('11:00');
    expect(dayEndMinute(day)).toBe(660 + day.activeMin);
    expect(day.activeMin).toBeGreaterThan(0);
    expect(next.selected!.placeCount).toBe(plan.selected!.placeCount);
    // 원래 09:30으로 되돌리면 startMin 속성이 사라진다.
    const back = setDayStart(next, 1, 9 * 60 + 30);
    expect(back.selected!.days[0].startMin).toBeUndefined();
    expect(realStops(back.selected!.days[0])[0].arriveAt).toBe('09:30');
  });

  it('허용 범위(06:00~12:00)를 벗어나거나 같은 값이면 원본을 돌려준다', () => {
    const plan = makePlan();
    expect(setDayStart(plan, 1, 5 * 60 + 55)).toBe(plan);
    expect(setDayStart(plan, 1, 12 * 60 + 5)).toBe(plan);
    expect(setDayStart(plan, 1, 9 * 60 + 30)).toBe(plan);
    expect(setDayStart(plan, 9 as never, 600)).toBe(plan);
  });

  it('빈 날의 시작 시각도 저장하고, 장소를 추가하면 그 시각을 유지한다', () => {
    const plan = makePlan();
    const empty = removeAll(plan, 1);
    const lateEmpty = setDayStart(empty, 1, 600);
    expect(lateEmpty.selected!.days[0].startMin).toBe(600);
    expect(lateEmpty.selected!.days[0].stops).toEqual([]);
    const added = addStop(lateEmpty, 1, 'sample-capital-01');
    expect(realStops(added.selected!.days[0])[0].arriveAt).toBe('10:00');
    expect(added.selected!.days[0].startMin).toBe(600);
  });
});

describe('previewReplaceStop', () => {
  it('장소를 바꾸기 전 1인 비용·경고 변화량을 계산하며 원본을 바꾸지 않는다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const { reals } = dayReals(plan, 1);
    const target = reals[1];
    const usedToday = new Set(reals.map((s) => s.placeId));
    const replacement = placePack.places.find((p) => p.region === '수도권' && !usedToday.has(p.id))!;
    const preview = previewReplaceStop(plan, 1, target.id, replacement.id, placePack);
    expect(preview).not.toBeNull();
    expect(plan).toEqual(snapshot);

    const applied = replaceStop(plan, 1, target.id, replacement.id);
    const beforeCost = computeCost(plan.selected!, plan.input, plan.assumptions);
    const afterCost = computeCost(applied.selected!, applied.input, applied.assumptions);
    expect(preview!.costBefore).toBe(beforeCost.totalPerPerson);
    expect(preview!.costAfter).toBe(afterCost.totalPerPerson);
    expect(preview!.costDelta).toBe(afterCost.totalPerPerson - beforeCost.totalPerPerson);

    const afterWarnings = computeWarnings(applied.selected!, applied.input, afterCost, applied.assumptions, placePack);
    expect(preview!.warningsAfter).toBe(afterWarnings.length);
    expect(preview!.warningDelta).toBe(preview!.warningsAfter - preview!.warningsBefore);
    expect(preview!.warningsAfterIds).toEqual(afterWarnings.map((w) => w.id));
  });

  it('바꿀 수 없는 장소(이미 있는 장소·다른 권역)면 null이다', () => {
    const plan = makePlan();
    const { reals } = dayReals(plan, 1);
    expect(previewReplaceStop(plan, 1, reals[1].id, reals[0].placeId)).toBeNull();
    expect(previewReplaceStop(plan, 1, reals[1].id, 'sample-gangwon-01')).toBeNull();
    expect(previewReplaceStop(plan, 9 as never, reals[1].id, 'sample-capital-04')).toBeNull();
  });
});

describe('applyAiAdjustment · previewAiAdjustment', () => {
  const aiResponse: AiAdjustResponse = {
    days: [{ day: 1, placeIds: ['sample-capital-02', 'sample-capital-04', 'sample-capital-03'] }],
    note: '  점심 시간에 시장을 넣고 과학관으로 바꿨어요.  ',
  };

  it('검증된 제안을 적용하면 장소 순서와 AI 메모가 바뀌고 원본은 그대로다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const applied = applyAiAdjustment(plan, aiResponse, placePack);
    expect(applied).not.toBe(plan);
    expect(plan).toEqual(snapshot);
    expect(dayReals(applied, 1).reals.map((s) => s.placeId)).toEqual(aiResponse.days[0].placeIds);
    expect(applied.aiNote).toBe('점심 시간에 시장을 넣고 과학관으로 바꿨어요.');
    expect(applied.selectedVariant).toBe(plan.selectedVariant);
    expect(applied.candidates).toEqual(plan.candidates);
    expect(applied.selected!.placeCount).toBe(3);
    expect(applied.selected!.days[0].activeMin).toBeGreaterThan(0);
  });

  it('미리보기는 적용 전/후 비용·경고·장소 변화를 계산하며 원본을 바꾸지 않는다', () => {
    const plan = makePlan();
    const snapshot = clone(plan);
    const preview = previewAiAdjustment(plan, aiResponse, placePack);
    expect(preview).not.toBeNull();
    expect(plan).toEqual(snapshot);

    const beforeCost = computeCost(plan.selected!, plan.input, plan.assumptions);
    const applied = applyAiAdjustment(plan, aiResponse, placePack);
    const afterCost = computeCost(applied.selected!, applied.input, applied.assumptions);
    expect(preview!.beforeCost).toEqual(beforeCost);
    expect(preview!.afterCost).toEqual(afterCost);
    // 새 일정: 무료 공원 + 무료 시장 + 5,000원 과학관 → 입장·체험비 5,000원
    expect(preview!.afterCost.admission).toBe(5000);
    expect(preview!.beforeCost.admission).not.toBe(preview!.afterCost.admission);

    const beforeWarnings = computeWarnings(plan.selected!, plan.input, beforeCost, plan.assumptions, placePack);
    const afterWarnings = computeWarnings(applied.selected!, applied.input, afterCost, applied.assumptions, placePack);
    expect(preview!.beforeWarnings).toEqual(beforeWarnings);
    expect(preview!.afterWarnings).toEqual(afterWarnings);

    const change = preview!.dayChanges[0];
    expect(change.day).toBe(1);
    expect(change.beforeNames).toHaveLength(3);
    expect(change.afterNames).toHaveLength(3);
    expect(change.addedNames).toContain('예시 전통시장 (서울)');
    expect(change.removedNames.length).toBeGreaterThan(0);
  });

  it('후보 밖 장소·중복·일수 불일치·하루 0곳/5곳은 거부하고 미리보기도 null이다', () => {
    const plan = makePlan();
    const before = clone(plan);
    const invalidResponses: AiAdjustResponse[] = [
      { days: [{ day: 1, placeIds: ['sample-capital-01', 'invented-place'] }], note: 'x' },
      { days: [{ day: 1, placeIds: ['sample-capital-01', 'sample-capital-01'] }], note: 'x' },
      { days: [{ day: 1, placeIds: ['sample-capital-01'] }, { day: 2, placeIds: ['sample-capital-02'] }], note: 'x' },
      { days: [{ day: 1, placeIds: [] }], note: 'x' },
      { days: [{ day: 1, placeIds: ['sample-capital-01', 'sample-capital-02', 'sample-capital-03', 'sample-capital-04', 'sample-capital-05'] }], note: 'x' },
      { days: [{ day: 2, placeIds: ['sample-capital-01'] }], note: 'x' },
    ];
    for (const response of invalidResponses) {
      expect(applyAiAdjustment(plan, response, placePack)).toBe(plan);
      expect(previewAiAdjustment(plan, response, placePack)).toBeNull();
    }
    expect(plan).toEqual(before);
  });

  it('2일 일정에서 다른 날 같은 장소가 중복되면 거부한다', () => {
    const plan = makePlan(sampleInput({ days: 2 }), { variant: 'relaxed' });
    const before = clone(plan);
    const dupAcrossDays: AiAdjustResponse = {
      days: [
        { day: 1, placeIds: ['sample-capital-01'] },
        { day: 2, placeIds: ['sample-capital-01'] },
      ],
      note: '중복',
    };
    expect(applyAiAdjustment(plan, dupAcrossDays, placePack)).toBe(plan);
    expect(plan).toEqual(before);

    const validAcrossDays: AiAdjustResponse = {
      days: [
        { day: 1, placeIds: ['sample-capital-01'] },
        { day: 2, placeIds: ['sample-gangwon-04'] },
      ],
      note: '둘째 날은 실내로',
    };
    const applied = applyAiAdjustment(plan, validAcrossDays, placePack);
    expect(applied).not.toBe(plan);
    expect(dayReals(applied, 1).reals[0].placeId).toBe('sample-capital-01');
    expect(dayReals(applied, 2).reals[0].placeId).toBe('sample-gangwon-04');
    expect(applied.selected!.days[1].region).toBe('강원');
  });

  it('빈 note는 aiNote를 만들지 않는다', () => {
    const plan = makePlan();
    const applied = applyAiAdjustment(
      plan,
      { days: [{ day: 1, placeIds: ['sample-capital-01', 'sample-capital-02'] }], note: '   ' },
      placePack,
    );
    expect(applied.aiNote).toBeUndefined();
  });
});
