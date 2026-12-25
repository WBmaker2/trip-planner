import { escapeHtml } from '../ui/dom';
import type { Itinerary, PlacePack } from '../domain/types';

/** 지도 타일을 쓸 수 없을 때 쓰는 오프라인 SVG 약도의 고정 색(Leaflet 마커와 같은 계열). */
const OFFLINE_DAY_COLORS: Record<number, string> = {
  1: '#b4532a',
  2: '#3f6b57',
  3: '#7a5c22',
};

export type OfflineMapPoint = {
  day: number;
  number: number;
  x: number;
  y: number;
  name: string;
};

export type OfflineMapLine = {
  day: number;
  color: string;
  points: { x: number; y: number }[];
};

export type OfflineMapModel = {
  width: number;
  height: number;
  points: OfflineMapPoint[];
  lines: OfflineMapLine[];
  hasPoints: boolean;
};

const PADDING = 58;

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/**
 * 일정의 실제 장소 좌표를 SVG 영역(기본 800×420) 안에 정규화한다.
 * 위도가 높을수록 위쪽(북쪽), 경도가 클수록 오른쪽(동쪽)에 놓는다.
 * 실제 축척·도로·행정구역은 표현하지 않는 관계도용 약도다.
 */
export function buildOfflineMapModel(
  itinerary: Itinerary,
  pack: PlacePack,
  width = 800,
  height = 420,
): OfflineMapModel {
  const placeMap = new Map(pack.places.map((p) => [p.id, p]));
  const rawDays: { day: number; places: { placeId: string; name: string; lat: number; lng: number }[] }[] = [];

  for (const day of [...itinerary.days].sort((a, b) => a.day - b.day)) {
    const places: { placeId: string; name: string; lat: number; lng: number }[] = [];
    for (const stop of day.stops) {
      if (stop.isMealBreak) continue;
      const place = placeMap.get(stop.placeId);
      if (!place) continue;
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
      places.push({ placeId: place.id, name: place.name, lat: place.lat, lng: place.lng });
    }
    if (places.length > 0) rawDays.push({ day: day.day, places });
  }

  const all = rawDays.flatMap((d) => d.places);
  if (all.length === 0) {
    return { width, height, points: [], lines: [], hasPoints: false };
  }

  const lats = all.map((p) => p.lat);
  const lngs = all.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const latSpan = maxLat - minLat;
  const lngSpan = maxLng - minLng;
  const innerW = width - PADDING * 2;
  const innerH = height - PADDING * 2;

  const project = (lat: number, lng: number): { x: number; y: number } => {
    const nx = lngSpan < 1e-6 ? 0.5 : (lng - minLng) / lngSpan;
    const ny = latSpan < 1e-6 ? 0.5 : (lat - minLat) / latSpan;
    return {
      x: round1(PADDING + nx * innerW),
      y: round1(height - PADDING - ny * innerH),
    };
  };

  const points: OfflineMapPoint[] = [];
  const lines: OfflineMapLine[] = [];

  for (const day of rawDays) {
    const color = OFFLINE_DAY_COLORS[day.day] ?? OFFLINE_DAY_COLORS[1];
    const projected = day.places.map((place, index) => {
      const pos = project(place.lat, place.lng);
      points.push({ day: day.day, number: index + 1, x: pos.x, y: pos.y, name: place.name });
      return pos;
    });
    if (projected.length >= 2) {
      lines.push({ day: day.day, color, points: projected });
    }
  }

  return { width, height, points, lines, hasPoints: true };
}

/**
 * 오프라인 약도 SVG 문자열. 사용자 입력(장소명)은 <title>과 aria-label에만 이스케이프해 넣고,
 * 마커에는 번호만 그린다. 외부 요청·스크립트가 전혀 없다.
 */
export function renderOfflineMapSvg(itinerary: Itinerary, pack: PlacePack): string {
  const model = buildOfflineMapModel(itinerary, pack);
  if (!model.hasPoints) return '';

  const { width, height } = model;
  const gridLines: string[] = [];
  for (const ratio of [0.25, 0.5, 0.75]) {
    gridLines.push(
      `<line x1="${round1(width * ratio)}" y1="24" x2="${round1(width * ratio)}" y2="${height - 24}" stroke="#cdbfa8" stroke-width="1" stroke-dasharray="4 8"/>`,
      `<line x1="24" y1="${round1(height * ratio)}" x2="${width - 24}" y2="${round1(height * ratio)}" stroke="#cdbfa8" stroke-width="1" stroke-dasharray="4 8"/>`,
    );
  }

  const lines = model.lines
    .map((line) => {
      const pointsAttr = line.points.map((p) => `${p.x},${p.y}`).join(' ');
      return `<polyline points="${pointsAttr}" fill="none" stroke="${line.color}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="10 10" opacity="0.9"/>`;
    })
    .join('');

  const markers = model.points
    .map((point) => {
      const color = OFFLINE_DAY_COLORS[point.day] ?? OFFLINE_DAY_COLORS[1];
      return `
        <g class="offline-map-marker">
          <title>${point.day}일차 ${point.number}번 ${escapeHtml(point.name)}</title>
          <circle cx="${point.x}" cy="${point.y}" r="21" fill="${color}" stroke="#fbf8f1" stroke-width="4"/>
          <text x="${point.x}" y="${point.y + 6}" text-anchor="middle" font-size="17" font-weight="800" fill="#fff8ec" font-family="system-ui, sans-serif">${point.number}</text>
        </g>`;
    })
    .join('');

  const dayCount = new Set(model.points.map((p) => p.day)).size;
  const label = `오프라인 약도: ${dayCount}일 일정 장소 ${model.points.length}곳의 위치 관계를 간단히 그린 그림. 실제 지도나 도로가 아님.`;

  return `
    <svg class="offline-map-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}" preserveAspectRatio="xMidYMid meet">
      <title>${escapeHtml(label)}</title>
      <rect x="1" y="1" width="${width - 2}" height="${height - 2}" rx="20" fill="#f3ebde" stroke="#c9bca5" stroke-width="2"/>
      ${gridLines.join('')}
      ${lines}
      ${markers}
      <g aria-hidden="true">
        <circle cx="${width - 46}" cy="46" r="20" fill="#2f3d2f"/>
        <path d="M ${width - 46} 32 L ${width - 39} 51 L ${width - 46} 46 L ${width - 53} 51 Z" fill="#e8dcc7"/>
        <text x="${width - 46}" y="82" text-anchor="middle" font-size="12" font-weight="800" fill="#344034" font-family="system-ui, sans-serif">N</text>
      </g>
    </svg>`;
}
