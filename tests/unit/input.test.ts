import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatManWon,
  formatMinutesKorean,
  formatNumber,
  formatWon,
} from '../../src/domain/format';
import { defaultInput, sanitizeGroupAlias, validateTripInput } from '../../src/domain/input';
import { sampleInput } from './helpers';

describe('sanitizeGroupAlias', () => {
  it('제어문자를 지우고 앞뒤 공백을 정리한다', () => {
    expect(sanitizeGroupAlias('  2학년\u0000 3반\t2모둠  ')).toBe('2학년 3반2모둠');
  });

  it('20자를 넘으면 자르고 문자열이 아니면 빈 문자열을 돌려준다', () => {
    expect(sanitizeGroupAlias('가'.repeat(30))).toBe('가'.repeat(20));
    expect(sanitizeGroupAlias(123)).toBe('');
    expect(sanitizeGroupAlias(null)).toBe('');
  });
});

describe('validateTripInput', () => {
  it('기본 입력은 통과한다', () => {
    const result = validateTripInput(defaultInput());
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.days).toBe(1);
      expect(result.value.people).toBe(4);
      expect(result.value.budgetPerPerson).toBe(30000);
      expect(result.value.departureRegion).toBe('수도권');
      expect(result.value.transport).toBe('transit');
    }
  });

  it('모둠 별칭을 정리하고 스타일 중복을 거부한다', () => {
    const ok = validateTripInput({ ...sampleInput({ groupAlias: '  A모둠  ' }) });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.groupAlias).toBe('A모둠');

    const dup = validateTripInput({ ...sampleInput(), styles: ['역사·문화', '역사·문화'] });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.fieldErrors.styles).toBeDefined();
  });

  it.each([
    ['people', { people: 1 }],
    ['people', { people: 9 }],
    ['people', { people: 4.5 }],
    ['budgetPerPerson', { budgetPerPerson: 5000 }],
    ['budgetPerPerson', { budgetPerPerson: 35000 }],
    ['budgetPerPerson', { budgetPerPerson: 510000 }],
    ['days', { days: 4 }],
    ['days', { days: 0 }],
    ['departureRegion', { departureRegion: '부산' }],
    ['transport', { transport: 'plane' }],
    ['styles', { styles: ['역사·문화', '자연·체험', '과학·기술'] }],
    ['styles', { styles: ['우주여행'] }],
    ['rainIndoor', { rainIndoor: 'yes' }],
    ['groupAlias', { groupAlias: '가'.repeat(21) }],
  ])('%s 잘못된 값(%o)을 거부한다', (field, patch) => {
    const result = validateTripInput({ ...sampleInput(), ...patch });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.fieldErrors[field as keyof typeof result.fieldErrors]).toBeDefined();
    }
  });

  it('객체가 아니면 거부한다', () => {
    expect(validateTripInput(null).ok).toBe(false);
    expect(validateTripInput([]).ok).toBe(false);
    expect(validateTripInput('x').ok).toBe(false);
  });

  it('경계값은 통과한다', () => {
    expect(validateTripInput(sampleInput({ people: 2, budgetPerPerson: 10000, days: 3, styles: [] })).ok).toBe(true);
    expect(validateTripInput(sampleInput({ people: 8, budgetPerPerson: 500000, days: 2 })).ok).toBe(true);
  });
});

describe('표시 형식', () => {
  it('금액에 천 단위 쉼표를 넣는다', () => {
    expect(formatNumber(0)).toBe('0');
    expect(formatNumber(1234567)).toBe('1,234,567');
    expect(formatNumber(-1500)).toBe('-1,500');
    expect(formatWon(25850)).toBe('25,850원');
    expect(formatWon(0)).toBe('0원');
  });

  it('만 원 단위 금액은 소수 첫째 자리까지 간단히 쓴다', () => {
    expect(formatManWon(30000)).toBe('3만 원');
    expect(formatManWon(29000)).toBe('2.9만 원');
    expect(formatManWon(114000)).toBe('11.4만 원');
    expect(formatManWon(5000)).toBe('5,000원');
    // 실제 금액보다 크게 보이지 않도록 버림한다.
    expect(formatManWon(29700)).toBe('2.9만 원');
    expect(formatManWon(19750)).toBe('1.9만 원');
    expect(formatManWon(29999)).toBe('2.9만 원');
  });

  it('분을 한국어 시간 표기로 바꾼다', () => {
    expect(formatMinutesKorean(45)).toBe('45분');
    expect(formatMinutesKorean(120)).toBe('2시간');
    expect(formatMinutesKorean(445)).toBe('7시간 25분');
  });

  it('날짜를 YYYY-MM-DD로 바꾼다', () => {
    const date = new Date(2026, 11, 25, 15, 30);
    expect(formatDate(date)).toBe('2026-12-25');
    expect(formatDate(date.getTime())).toBe('2026-12-25');
  });
});
