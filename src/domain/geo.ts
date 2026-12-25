import type { LatLng, Transport } from './types';

export const EARTH_RADIUS_KM = 6371;

/** 도보로 이동하기 어려운 직선거리 기준 상한(km). 넘으면 대중교통으로 보정한다. */
export const WALK_FALLBACK_KM = 4;

const SPEED_KMH: Record<Transport, number> = {
  walk: 4,
  transit: 18,
  bus: 35,
};

const WAIT_MIN: Record<Transport, number> = {
  walk: 0,
  transit: 10,
  bus: 5,
};

const toRad = (deg: number): number => (deg * Math.PI) / 180;

/**
 * 두 좌표 사이의 대권 거리(km)를 하버사인 공식으로 계산한다.
 * 실제 도로 거리가 아닌 직선거리다.
 */
export function haversineKm(a: LatLng, b: LatLng): number {
  if (a.lat === b.lat && a.lng === b.lng) return 0;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const clamped = Math.min(1, Math.max(0, h));
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(clamped));
}

export type TransferEstimate = {
  minutes: number;
  km: number;
  modeUsed: Transport;
};

/**
 * 직선거리와 이동 수단별 평균 속도·대기 시간으로 이동 시간을 어림한다.
 * - 5분 단위 올림
 * - 같은 좌표는 0분
 * - 도보인데 4km를 넘으면 대중교통으로 자동 보정하고 modeUsed로 알린다.
 */
export function transferEstimate(a: LatLng, b: LatLng, mode: Transport): TransferEstimate {
  const km = haversineKm(a, b);
  if (km < 0.0005) {
    return { minutes: 0, km: 0, modeUsed: mode };
  }
  const modeUsed: Transport = mode === 'walk' && km > WALK_FALLBACK_KM ? 'transit' : mode;
  const rawMinutes = (km / SPEED_KMH[modeUsed]) * 60 + WAIT_MIN[modeUsed];
  const minutes = Math.ceil(rawMinutes / 5) * 5;
  return { minutes, km, modeUsed };
}

export function isLatLng(value: unknown): value is LatLng {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.lat === 'number' &&
    Number.isFinite(v.lat) &&
    typeof v.lng === 'number' &&
    Number.isFinite(v.lng)
  );
}

/** 이 앱이 다루는 대한민국 범위(위도 33~39, 경도 124~132) 안인지 확인한다. */
export function isInKoreaBounds(lat: number, lng: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= 33 &&
    lat <= 39 &&
    lng >= 124 &&
    lng <= 132
  );
}
