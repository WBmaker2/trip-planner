import { describe, expect, it } from 'vitest';
import { placePack } from '../../src/data/place-pack';
import { buildOfflineMapModel, renderOfflineMapSvg } from '../../src/map/offline-map';
import { realStops } from '../../src/domain/timeline';
import { clone, makeDay, makeItinerary, makePack, makePlan, makeStop, sampleInput } from './helpers';

describe('buildOfflineMapModel', () => {
  it('2일 일정의 장소를 SVG 영역 안에 정규화하고 일자별 선을 만든다', () => {
    const plan = makePlan(sampleInput({ days: 2 }), { variant: 'core' });
    const itinerary = plan.selected!;
    const model = buildOfflineMapModel(itinerary, placePack, 800, 420);
    expect(model.hasPoints).toBe(true);
    expect(model.points).toHaveLength(itinerary.placeCount);
    expect(model.lines).toHaveLength(2);
    expect(model.lines.map((l) => l.day)).toEqual([1, 2]);
    for (const point of model.points) {
      expect(point.x).toBeGreaterThanOrEqual(58);
      expect(point.x).toBeLessThanOrEqual(742);
      expect(point.y).toBeGreaterThanOrEqual(58);
      expect(point.y).toBeLessThanOrEqual(362);
    }
    for (const day of itinerary.days) {
      const dayPoints = model.points.filter((p) => p.day === day.day);
      expect(dayPoints.map((p) => p.number)).toEqual(realStops(day).map((_, i) => i + 1));
      expect(dayPoints.map((p) => p.name)).toEqual(
        realStops(day).map((s) => placePack.places.find((p) => p.id === s.placeId)!.name),
      );
    }
  });

  it('장소가 하나뿐이면 영역 가운데에 두고 선은 만들지 않는다', () => {
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01')])]);
    const model = buildOfflineMapModel(itinerary, placePack, 800, 420);
    expect(model.hasPoints).toBe(true);
    expect(model.points).toHaveLength(1);
    expect(model.points[0]).toMatchObject({ x: 400, y: 210, day: 1, number: 1 });
    expect(model.lines).toEqual([]);
  });

  it('장소가 없는 일정은 hasPoints=false다', () => {
    const itinerary = makeItinerary([makeDay(1, [])]);
    const model = buildOfflineMapModel(itinerary, placePack);
    expect(model.hasPoints).toBe(false);
    expect(model.points).toEqual([]);
    expect(model.lines).toEqual([]);
    expect(renderOfflineMapSvg(itinerary, placePack)).toBe('');
  });

  it('같은 위도의 장소들은 세로로 가운데 정렬된다', () => {
    const pack = clone(placePack);
    pack.places[0].lat = 37.5;
    pack.places[0].lng = 127.0;
    pack.places[1].lat = 37.5;
    pack.places[1].lng = 127.5;
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01'), makeStop('sample-capital-02')])]);
    const model = buildOfflineMapModel(itinerary, makePack(pack.places), 800, 420);
    expect(model.points[0].y).toBe(210);
    expect(model.points[1].y).toBe(210);
    expect(model.points[0].x).toBeLessThan(model.points[1].x);
  });
});

describe('renderOfflineMapSvg', () => {
  it('외부 요청 없는 SVG 약도를 만들고 마커·선·안내 문구를 담는다', () => {
    const plan = makePlan(sampleInput({ days: 2 }), { variant: 'core' });
    const svg = renderOfflineMapSvg(plan.selected!, placePack);
    expect(svg).toContain('<svg class="offline-map-svg"');
    expect(svg).toContain('role="img"');
    expect(svg).toContain('오프라인 약도:');
    expect(svg).toContain('실제 지도나 도로가 아님');
    expect(svg.match(/class="offline-map-marker"/g)).toHaveLength(plan.selected!.placeCount);
    expect(svg.match(/<polyline /g)).toHaveLength(2);
    expect(svg).not.toContain('http://');
    expect(svg).not.toContain('https://');
    expect(svg).not.toContain('<script');
  });

  it('장소 이름의 HTML 문자를 이스케이프한다', () => {
    const pack = clone(placePack);
    pack.places[0].name = '예시 <b>위험</b> 장소';
    const itinerary = makeItinerary([makeDay(1, [makeStop('sample-capital-01')])]);
    const svg = renderOfflineMapSvg(itinerary, makePack(pack.places));
    expect(svg).toContain('&lt;b&gt;위험&lt;/b&gt;');
    expect(svg).not.toContain('<b>위험</b>');
  });
});
