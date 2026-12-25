import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { formatWon } from '../domain/format';
import type { Itinerary, Place, PlacePack, TripDays } from '../domain/types';

export const MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
export const MAP_ARIA_LABEL = '일정 장소 지도(시각 정보, 아래 목록과 동일)';
export const MAP_FALLBACK_MESSAGE = '지도를 불러올 수 없어요. 아래 일정 목록을 확인하세요.';

/** 1일차·2일차·3일차 마커/점선 색. CSS 변수 --day-1..3과 같은 값이어야 한다. */
export const DAY_COLORS: Record<number, string> = {
  1: '#b4532a',
  2: '#3f6b57',
  3: '#7a5c22',
};

export type MapController = {
  canvas: HTMLElement;
  /** 지도 캔버스를 새 호스트에 다시 붙이고 크기를 다시 잰다. refit이 true일 때만 보기 범위를 다시 맞춘다. */
  attach(host: HTMLElement, refit?: boolean): void;
  /** 일정 장소·연결 점선을 최신 일정으로 바꾼다. */
  update(itinerary: Itinerary, pack: PlacePack): void;
  destroy(): void;
  tileErrorCount(): number;
};

const KOREA_CENTER: L.LatLngTuple = [36.5, 127.8];

function realDayStops(day: Itinerary['days'][number]) {
  return day.stops.filter((s) => !s.isMealBreak);
}

/**
 * Leaflet 지도 컨트롤러 생성. 이 모듈은 지도 보기를 처음 열 때만 동적 import된다.
 * - 번호 마커(일자별 색), 직선 점선 연결(실제 경로 아님)
 * - 타일 오류가 3회 이상이면 onTileFailure를 한 번 호출
 * - 타일 외 다른 외부 요청 없음
 */
export function createMapController(
  canvas: HTMLElement,
  options: { reducedMotion: boolean; onTileFailure: () => void },
): MapController {
  canvas.classList.add('map-canvas');
  canvas.setAttribute('role', 'region');
  canvas.setAttribute('aria-label', MAP_ARIA_LABEL);

  const map = L.map(canvas, {
    center: KOREA_CENTER,
    zoom: 7,
    minZoom: 6,
    maxZoom: 18,
    zoomControl: true,
    attributionControl: true,
    zoomAnimation: !options.reducedMotion,
    fadeAnimation: !options.reducedMotion,
    markerZoomAnimation: !options.reducedMotion,
    keyboard: true,
  });

  const tiles = L.tileLayer(MAP_TILE_URL, {
    maxZoom: 18,
    minZoom: 6,
    attribution: MAP_ATTRIBUTION,
  });
  tiles.addTo(map);

  let tileErrors = 0;
  let failureNotified = false;
  tiles.on('tileerror', () => {
    tileErrors += 1;
    if (!failureNotified && tileErrors >= 3) {
      failureNotified = true;
      options.onTileFailure();
    }
  });

  const layers = L.layerGroup().addTo(map);
  let destroyed = false;
  let lastPoints: L.LatLng[] = [];
  let hasFit = false;

  const fitToPoints = (points: L.LatLng[], animate: boolean) => {
    if (destroyed) return;
    lastPoints = points;
    hasFit = true;
    if (points.length === 0) {
      map.setView(KOREA_CENTER, 7, { animate: false });
      return;
    }
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 13, animate });
  };

  const buildPopup = (
    dayNumber: TripDays,
    index: number,
    place: Place,
    arriveAt: string,
    stayMin: number,
    cost: number,
  ): HTMLElement => {
    const root = document.createElement('div');
    root.className = 'map-popup';

    const badge = document.createElement('span');
    badge.className = `map-popup-day day-${dayNumber}`;
    badge.textContent = `${dayNumber}일차 · ${index}번`;

    const title = document.createElement('strong');
    title.className = 'map-popup-title';
    title.textContent = place.name;

    const line1 = document.createElement('p');
    line1.textContent = `도착 ${arriveAt} · 체류 ${stayMin}분 · ${place.indoor ? '실내' : '실외'}`;

    const line2 = document.createElement('p');
    line2.textContent = `예상 요금 ${cost === 0 ? '무료' : formatWon(cost)}`;

    root.append(badge, title, line1, line2);
    const hours = [place.openingHours ? `운영 ${place.openingHours}` : '', place.reservationRequired ? '예약 필요' : '']
      .filter(Boolean)
      .join(' · ');
    if (hours) {
      const line3 = document.createElement('p');
      line3.textContent = hours;
      root.append(line3);
    }
    return root;
  };

  const update = (itinerary: Itinerary, pack: PlacePack) => {
    if (destroyed) return;
    layers.clearLayers();

    const placeMap = new Map(pack.places.map((p) => [p.id, p]));
    const allPoints: L.LatLng[] = [];
    let hasMarkerLayer = false;

    const days = [...itinerary.days].sort((a, b) => a.day - b.day);
    for (const day of days) {
      const color = DAY_COLORS[day.day] ?? DAY_COLORS[1];
      const points: L.LatLng[] = [];

      realDayStops(day).forEach((stop, idx) => {
        const place = placeMap.get(stop.placeId);
        if (!place) return;
        if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) return;
        const latlng = L.latLng(place.lat, place.lng);
        points.push(latlng);
        allPoints.push(latlng);

        const number = idx + 1;
        const markerEl = document.createElement('span');
        markerEl.className = `trip-marker trip-marker--day-${day.day}`;
        markerEl.textContent = String(number);
        markerEl.dataset.day = String(day.day);

        const markerIcon = L.divIcon({
          className: 'trip-marker-wrap',
          html: markerEl,
          iconSize: [40, 46],
          iconAnchor: [20, 44],
          popupAnchor: [0, -38],
        });

        const label = `${day.day}일차 ${number}번 ${place.name}`;
        const marker = L.marker(latlng, {
          icon: markerIcon,
          keyboard: true,
          title: label,
          alt: label,
          riseOnHover: true,
        });
        marker.bindPopup(buildPopup(day.day, number, place, stop.arriveAt, stop.stayMin, stop.costPerPerson), {
          maxWidth: 270,
          minWidth: 200,
          autoPanPadding: [24, 24],
        });
        marker.addTo(layers);
        hasMarkerLayer = true;
        const el = marker.getElement();
        if (el) {
          el.setAttribute('role', 'button');
          el.setAttribute('aria-label', `${label}, 도착 ${stop.arriveAt}, 체류 ${stop.stayMin}분`);
        }
      });

      if (points.length >= 2) {
        L.polyline(points, {
          color,
          weight: 3,
          opacity: 0.9,
          dashArray: '8 9',
          lineCap: 'round',
          interactive: false,
        }).addTo(layers);
      }
    }

    if (hasMarkerLayer) fitToPoints(allPoints, !options.reducedMotion);
    else fitToPoints([], false);
  };

  return {
    canvas,
    attach(host: HTMLElement, refit = true) {
      if (destroyed) return;
      if (canvas.parentElement !== host) host.replaceChildren(canvas);
      map.invalidateSize({ animate: false, pan: false });
      if (refit && hasFit) fitToPoints(lastPoints, false);
    },
    update,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      layers.clearLayers();
      map.remove();
      canvas.remove();
    },
    tileErrorCount() {
      return tileErrors;
    },
  };
}
