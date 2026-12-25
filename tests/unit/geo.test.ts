import { describe, expect, it } from 'vitest';
import { haversineKm, isInKoreaBounds, transferEstimate } from '../../src/domain/geo';

describe('haversineKm', () => {
  it('같은 좌표는 0km다', () => {
    expect(haversineKm({ lat: 37.5665, lng: 126.978 }, { lat: 37.5665, lng: 126.978 })).toBe(0);
  });

  it('서울 시청–부산 시청 직선거리를 약 325km로 계산한다', () => {
    const km = haversineKm({ lat: 37.5665, lng: 126.978 }, { lat: 35.1796, lng: 129.0756 });
    expect(km).toBeGreaterThan(318);
    expect(km).toBeLessThan(332);
  });

  it('대칭이다', () => {
    const a = { lat: 37.5796, lng: 126.977 };
    const b = { lat: 37.5444, lng: 127.0374 };
    expect(haversineKm(a, b)).toBeCloseTo(haversineKm(b, a), 10);
  });
});

describe('transferEstimate', () => {
  const origin = { lat: 37.5, lng: 127.0 };

  it('같은 좌표는 어떤 수단이든 0분이다', () => {
    expect(transferEstimate(origin, origin, 'walk')).toEqual({ minutes: 0, km: 0, modeUsed: 'walk' });
    expect(transferEstimate(origin, origin, 'transit')).toEqual({ minutes: 0, km: 0, modeUsed: 'transit' });
    expect(transferEstimate(origin, origin, 'bus')).toEqual({ minutes: 0, km: 0, modeUsed: 'bus' });
  });

  it('5분 단위로 올림한다 (도보 1.1km ≈ 16.5분 → 20분)', () => {
    const km = 1.1;
    const dLat = km / 111.195;
    const est = transferEstimate(origin, { lat: origin.lat + dLat, lng: origin.lng }, 'walk');
    expect(est.km).toBeCloseTo(km, 2);
    expect(est.minutes).toBe(20);
    expect(est.minutes % 5).toBe(0);
    expect(est.modeUsed).toBe('walk');
  });

  it('이동 수단별 속도와 대기를 반영한다', () => {
    const dLat = 2 / 111.195; // 약 2km
    const target = { lat: origin.lat + dLat, lng: origin.lng };
    const walk = transferEstimate(origin, target, 'walk');
    const transit = transferEstimate(origin, target, 'transit');
    const bus = transferEstimate(origin, target, 'bus');
    // 도보 2km/4kmh = 30분, 대중교통 6.7+10=16.7→20분, 버스 3.4+5=8.4→10분
    expect(walk.minutes).toBe(30);
    expect(transit.minutes).toBe(20);
    expect(bus.minutes).toBe(10);
    expect(walk.modeUsed).toBe('walk');
    expect(transit.modeUsed).toBe('transit');
    expect(bus.modeUsed).toBe('bus');
  });

  it('도보 4km 이하는 도보로 유지한다', () => {
    const dLat = 3.9 / 111.195;
    const est = transferEstimate(origin, { lat: origin.lat + dLat, lng: origin.lng }, 'walk');
    expect(est.km).toBeLessThan(4);
    expect(est.modeUsed).toBe('walk');
  });

  it('도보 4km 초과 구간은 대중교통으로 보정하고 modeUsed를 transit으로 돌려준다', () => {
    const dLat = 5.5 / 111.195;
    const target = { lat: origin.lat + dLat, lng: origin.lng };
    const walkMode = transferEstimate(origin, target, 'walk');
    const transitMode = transferEstimate(origin, target, 'transit');
    expect(walkMode.km).toBeGreaterThan(4);
    expect(walkMode.modeUsed).toBe('transit');
    expect(walkMode.minutes).toBe(transitMode.minutes);
    // 5.5km / 18kmh * 60 = 18.3 + 대기 10 = 28.3 → 30분
    expect(walkMode.minutes).toBe(30);
  });

  it('대한민국 좌표 범위를 확인한다', () => {
    expect(isInKoreaBounds(37.5, 127)).toBe(true);
    expect(isInKoreaBounds(33, 124)).toBe(true);
    expect(isInKoreaBounds(39, 132)).toBe(true);
    expect(isInKoreaBounds(32.9, 127)).toBe(false);
    expect(isInKoreaBounds(37.5, 132.1)).toBe(false);
  });
});
