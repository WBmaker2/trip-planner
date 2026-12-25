/** 숫자·금액·시간 표시를 한 곳에서 맞춘다. (Intl 없이도 같은 결과) */
export function formatNumber(value: number): string {
  const rounded = Math.round(value);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded).toString();
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function formatWon(value: number): string {
  return `${formatNumber(value)}원`;
}

/**
 * 금액이 1만 원 이상이면 "2.9만 원"처럼 소수 첫째 자리까지 쓴다.
 * 실제 금액보다 크게 보이지 않도록 소수 둘째 자리 이하는 버린다(29,700 → 2.9만 원).
 */
export function formatManWon(value: number): string {
  if (Math.abs(value) < 10_000) return formatWon(value);
  const sign = value < 0 ? '-' : '';
  const man = Math.trunc((Math.abs(value) / 10_000) * 10) / 10;
  const text = man.toFixed(1).replace(/\.0$/, '');
  return `${sign}${text}만 원`;
}

export function formatMinutesKorean(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}분`;
  if (m === 0) return `${h}시간`;
  return `${h}시간 ${m}분`;
}

/** 로컬 시간대 기준 YYYY-MM-DD */
export function formatDate(value: Date | number | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateTime(value: Date | number | string): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(d)} ${hh}:${mm}`;
}

export const TRANSPORT_LABELS: Record<'transit' | 'walk' | 'bus', string> = {
  transit: '대중교통',
  walk: '도보 중심',
  bus: '버스(전세버스 가정)',
};

export const TRANSPORT_SHORT_LABELS: Record<'transit' | 'walk' | 'bus', string> = {
  transit: '대중교통',
  walk: '도보',
  bus: '버스',
};

export const DAYS_LABELS: Record<1 | 2 | 3, string> = {
  1: '당일(1일)',
  2: '1박 2일',
  3: '2박 3일',
};

export const DAYS_SHORT_LABELS: Record<1 | 2 | 3, string> = {
  1: '당일',
  2: '1박 2일',
  3: '2박 3일',
};
