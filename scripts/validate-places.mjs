#!/usr/bin/env node
/**
 * 장소 팩 검증 스크립트 (설계 문서 §4.3)
 * 사용법: npm run validate:places [-- path/to/pack.json ...]
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const REGIONS = ['수도권', '강원', '충청', '전라', '경상', '제주'];
const TAGS = ['자연·체험', '역사·문화', '과학·기술', '예술·감성', '먹거리·시장', '활동·레포츠', '휴식·힐링'];
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isRecord = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNonEmptyString = (v) => typeof v === 'string' && v.trim().length > 0;

function isValidDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

function validatePlacePack(raw) {
  const errors = [];
  const err = (msg) => errors.push(msg);
  if (!isRecord(raw)) return ['팩은 JSON 객체여야 합니다.'];

  if (raw.version !== 1) err(`version은 1이어야 합니다. (현재: ${String(raw.version)})`);
  if (!isNonEmptyString(raw.packId)) err('packId가 비어 있습니다.');
  if (!isNonEmptyString(raw.title)) err('title이 비어 있습니다.');
  if (typeof raw.isSample !== 'boolean') err('isSample은 boolean이어야 합니다.');
  if (!isNonEmptyString(raw.disclaimer)) err('disclaimer가 비어 있습니다.');
  if (!isValidDate(raw.publishedAt)) err('publishedAt은 올바른 YYYY-MM-DD 날짜여야 합니다.');

  // 권역 인접 관계
  if (!isRecord(raw.regionAdjacency)) {
    err('regionAdjacency 객체가 필요합니다.');
  } else {
    for (const region of REGIONS) {
      if (!(region in raw.regionAdjacency)) {
        err(`regionAdjacency에 ${region} 권역이 없습니다.`);
        continue;
      }
      const list = raw.regionAdjacency[region];
      if (!Array.isArray(list) || list.length === 0) {
        err(`regionAdjacency.${region}은 비어 있지 않은 배열이어야 합니다.`);
        continue;
      }
      if (list.some((r) => !REGIONS.includes(r))) {
        err(`regionAdjacency.${region}에 알 수 없는 권역이 있습니다.`);
      }
    }
  }

  // 출처
  const sourceIds = new Set();
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) {
    err('sources는 최소 1개 이상의 배열이어야 합니다.');
  } else {
    raw.sources.forEach((s, i) => {
      const p = `sources[${i}]`;
      if (!isRecord(s)) {
        err(`${p}는 객체여야 합니다.`);
        return;
      }
      if (!isNonEmptyString(s.id)) err(`${p}.id가 비어 있습니다.`);
      else if (sourceIds.has(s.id)) err(`${p}.id가 중복되었습니다: ${s.id}`);
      else sourceIds.add(s.id);
      if (!isNonEmptyString(s.title)) err(`${p}.title이 비어 있습니다.`);
      if (!isNonEmptyString(s.publisher)) err(`${p}.publisher가 비어 있습니다.`);
      if (typeof s.url !== 'string') err(`${p}.url은 문자열이어야 합니다.`);
      if (!isValidDate(s.retrievedAt)) err(`${p}.retrievedAt이 올바른 날짜가 아닙니다: ${String(s.retrievedAt)}`);
      if (raw.isSample === false) {
        if (typeof s.url !== 'string' || !s.url.startsWith('https://')) {
          err(`${p}.url은 실데이터 팩에서 https://로 시작해야 합니다.`);
        }
      }
    });
  }

  // 장소
  if (!Array.isArray(raw.places) || raw.places.length === 0) {
    err('places는 최소 1개 이상의 배열이어야 합니다.');
  } else {
    const placeIds = new Set();
    raw.places.forEach((p, i) => {
      const at = `places[${i}]${isRecord(p) && typeof p.id === 'string' ? ` (${p.id})` : ''}`;
      if (!isRecord(p)) {
        err(`${at}: 객체여야 합니다.`);
        return;
      }
      if (!isNonEmptyString(p.id)) err(`${at}: id가 비어 있습니다.`);
      else if (placeIds.has(p.id)) err(`${at}: id가 중복되었습니다.`);
      else placeIds.add(p.id);

      if (!isNonEmptyString(p.name) || p.name.length > 40) err(`${at}: name은 1~40자여야 합니다.`);
      if (raw.isSample === true && (typeof p.name !== 'string' || !p.name.includes('예시'))) {
        err(`${at}: 예시 팩의 장소 이름에는 "예시"가 포함되어야 합니다.`);
      }
      if (!REGIONS.includes(p.region)) err(`${at}: region이 올바르지 않습니다.`);
      if (!isNonEmptyString(p.city) || p.city.length > 20) err(`${at}: city는 1~20자여야 합니다.`);
      if (!Array.isArray(p.tags) || p.tags.length < 1 || p.tags.length > 3) {
        err(`${at}: tags는 1~3개여야 합니다.`);
      } else {
        if (p.tags.some((t) => !TAGS.includes(t))) err(`${at}: 허용되지 않은 태그가 있습니다.`);
        if (new Set(p.tags).size !== p.tags.length) err(`${at}: tags에 중복이 있습니다.`);
      }
      if (!TAGS.includes(p.primaryCategory)) err(`${at}: primaryCategory가 올바르지 않습니다.`);
      else if (Array.isArray(p.tags) && !p.tags.includes(p.primaryCategory)) {
        err(`${at}: primaryCategory는 tags에 포함되어야 합니다.`);
      }
      if (typeof p.indoor !== 'boolean') err(`${at}: indoor는 boolean이어야 합니다.`);
      if (!Number.isInteger(p.durationMin) || p.durationMin < 30 || p.durationMin > 240 || p.durationMin % 15 !== 0) {
        err(`${at}: durationMin은 30~240 사이 15분 단위 정수여야 합니다.`);
      }
      if (!Number.isInteger(p.costPerPerson) || p.costPerPerson < 0 || p.costPerPerson > 100000) {
        err(`${at}: costPerPerson은 0~100,000 사이 정수여야 합니다.`);
      }
      if (!isNonEmptyString(p.costNote) || p.costNote.length > 40) err(`${at}: costNote는 1~40자여야 합니다.`);
      if (typeof p.lat !== 'number' || !Number.isFinite(p.lat) || p.lat < 33 || p.lat > 39) {
        err(`${at}: lat은 33~39 범위여야 합니다.`);
      }
      if (typeof p.lng !== 'number' || !Number.isFinite(p.lng) || p.lng < 124 || p.lng > 132) {
        err(`${at}: lng은 124~132 범위여야 합니다.`);
      }
      if (!isNonEmptyString(p.description) || p.description.length > 120) {
        err(`${at}: description은 1~120자여야 합니다.`);
      }
      if (p.note !== undefined && typeof p.note !== 'string') err(`${at}: note는 문자열이어야 합니다.`);
      if (p.openingHours !== undefined && (!isNonEmptyString(p.openingHours) || p.openingHours.length > 60)) {
        err(`${at}: openingHours는 1~60자 문자열이어야 합니다.`);
      }
      if (p.closedDays !== undefined && (!isNonEmptyString(p.closedDays) || p.closedDays.length > 60)) {
        err(`${at}: closedDays는 1~60자 문자열이어야 합니다.`);
      }
      if (p.reservationRequired !== undefined && typeof p.reservationRequired !== 'boolean') {
        err(`${at}: reservationRequired는 boolean이어야 합니다.`);
      }
      if (!isNonEmptyString(p.sourceId) || !sourceIds.has(p.sourceId)) {
        err(`${at}: sourceId(${String(p.sourceId)})가 sources에 없습니다.`);
      }
    });
  }

  return errors;
}

async function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const files = args.length > 0 ? args.map((f) => path.resolve(f)) : [path.join(root, 'src/data/places.sample.json')];

  let failed = false;
  for (const file of files) {
    let raw;
    try {
      raw = JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      console.error(`✖ ${path.relative(root, file)}: JSON을 읽을 수 없습니다. (${error.message})`);
      failed = true;
      continue;
    }
    const errors = validatePlacePack(raw);
    if (errors.length > 0) {
      failed = true;
      console.error(`✖ ${path.relative(root, file)}: ${errors.length}개 문제`);
      for (const e of errors) console.error(`  - ${e}`);
    } else {
      const regions = REGIONS.map((r) => `${r} ${raw.places.filter((p) => p.region === r).length}`).join(' · ');
      console.log(
        `✔ ${path.relative(root, file)}: ${raw.places.length}곳 · ${raw.isSample ? '예시 데이터' : '검증 데이터'} · ${regions} · 출처 ${raw.sources.length}개`,
      );
    }
  }
  process.exit(failed ? 1 : 0);
}

main();
