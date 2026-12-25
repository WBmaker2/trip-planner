/** 안전 체크리스트 10개 (설계 문서 §4.8). 문구는 그대로 유지한다. */
export const SAFETY_ITEMS = [
  { id: 'weather', text: '날씨 예보 확인(비·더위·한파)' },
  { id: 'school-policy', text: '학교 규정·보호자/교사 동의 절차 확인' },
  { id: 'emergency-contacts', text: '비상 연락처(담당 선생님·보호자)를 종이에 적어 소지' },
  { id: 'cards-cash', text: '교통카드·신분증·현금(소액) 준비' },
  { id: 'rain-backup', text: '우천·휴관 대비 실내 대체 장소 1곳 정하기' },
  { id: 'shoes-gear', text: '편한 신발·복장·우산 준비' },
  { id: 'meds', text: '상비약과 담당자 확인' },
  { id: 'headcount-rule', text: '모둠 인원 확인 규칙(화장실·이동 전후) 정하기' },
  { id: 'return-plan', text: '귀가 시간·장소·방법 정하기' },
  { id: 'official-info', text: '공식 안내(휴관일·운영시간·요금) 방문 전 확인' },
] as const;

export type SafetyItemId = (typeof SAFETY_ITEMS)[number]['id'];

export const SAFETY_IDS: string[] = SAFETY_ITEMS.map((item) => item.id);

export function isSafetyItemId(value: unknown): value is SafetyItemId {
  return typeof value === 'string' && SAFETY_IDS.includes(value);
}

export function normalizeSafetyChecks(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const picked = new Set<string>();
  for (const item of value) {
    if (isSafetyItemId(item)) picked.add(item);
  }
  return SAFETY_IDS.filter((id) => picked.has(id));
}
