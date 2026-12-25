import raw from './places.sample.json';
import { validatePlacePack } from '../domain/places';
import type { PlacePack } from '../domain/types';

const validation = validatePlacePack(raw);
if (!validation.ok) {
  // 잘못된 데이터 팩으로 앱이 조용히 동작하지 않도록 즉시 알린다.
  throw new Error(`장소 팩 검증 실패:\n${validation.errors.join('\n')}`);
}

/**
 * 앱에 번들된 장소 팩. 지금은 예시 팩이며, 검증된 전국 팩이 준비되면
 * 이 모듈에서 교체한다. 모든 화면·인쇄는 pack.isSample을 보고 예시 배지를 표시한다.
 */
export const placePack: PlacePack = raw as unknown as PlacePack;

export const PACK_IS_SAMPLE = placePack.isSample;

export const PACK_BADGE_TEXT = PACK_IS_SAMPLE
  ? '예시 장소 데이터 · 실제 장소 정보가 아님'
  : '검증된 장소 데이터 · 방문 전 공식 안내 확인';

export const PACK_SHORT_BADGE = PACK_IS_SAMPLE ? '예시 데이터' : '검증 데이터';

export const PACK_REFERENCE_DATE = placePack.publishedAt;

export const MOVE_DISCLAIMER = '이동 시간은 직선거리 기준 예상치이며 실제 도로·환승·배차와 달라요.';
