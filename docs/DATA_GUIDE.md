# 장소 데이터 가이드

이 문서는 모둠 여행 플래너의 장소 팩을 고치거나 검증된 전국 팩으로 바꿀 때 따르는 절차입니다. 설계 문서 `docs/design/trip-planner.md` §4.3을 기준으로 합니다.

## 1. 지금 들어 있는 팩

- 파일: `src/data/places.sample.json`
- 성격: **예시 데이터** (`isSample: true`)
- 수록: 12곳 — 수도권 6, 강원 4, 충청 2
- 출처: `src-sample-1` (예시 장소 데이터 안내, 조회일 2026-12-25)
- 모든 장소 이름에 "예시"가 들어가며 실제 장소·요금·운영시간·좌표가 아닙니다.

샘플 팩에는 전라·경상·제주 장소가 없습니다.

- 출발 권역에 장소가 없으면 출발 권역과 인접한 권역 중 장소가 있는 곳을 살펴봅니다(예: 전라 출발 → 충청).
- 제주처럼 인접 권역이 없는 곳은 "장소가 부족해요" 안내와 함께 빈 후보가 나옵니다.

## 2. 장소 팩 스키마

```json
{
  "version": 1,
  "packId": "sample-v1-2026-12-25",
  "title": "예시 장소 팩 v1 (수도권·강원·충청 중심)",
  "isSample": true,
  "publishedAt": "2026-12-25",
  "disclaimer": "이 팩은 …",
  "regionAdjacency": {
    "수도권": ["수도권", "강원", "충청"],
    "강원": ["강원", "수도권", "충청", "경상"],
    "충청": ["충청", "수도권", "강원", "전라", "경상"],
    "전라": ["전라", "충청", "경상"],
    "경상": ["경상", "강원", "충청", "전라"],
    "제주": ["제주"]
  },
  "sources": [
    { "id": "src-sample-1", "title": "…", "publisher": "…", "url": "", "retrievedAt": "2026-12-25" }
  ],
  "places": [
    {
      "id": "sample-capital-01",
      "name": "예시 역사관 (서울)",
      "region": "수도권",
      "city": "서울",
      "tags": ["역사·문화", "예술·감성"],
      "primaryCategory": "역사·문화",
      "indoor": true,
      "durationMin": 90,
      "costPerPerson": 3000,
      "costNote": "예상 입장료 3,000원",
      "lat": 37.5796,
      "lng": 126.977,
      "description": "…",
      "note": "예시 데이터 · 월요일 휴관 가능, 방문 전 확인",
      "openingHours": "09:00~18:00 (예시)",
      "closedDays": "월요일 휴관(예시)",
      "reservationRequired": false,
      "sourceId": "src-sample-1"
    }
  ]
}
```

### 검증 규칙

| 항목 | 규칙 |
| --- | --- |
| 팩 | `version === 1`, `packId`·`title`·`disclaimer` 존재, `publishedAt`은 올바른 날짜 |
| 권역 | `regionAdjacency`에 수도권·강원·충청·전라·경상·제주 6개가 모두 있어야 함 |
| 출처 | `sources` 최소 1개, `id` 중복 금지, `retrievedAt` 유효 날짜 |
| 실데이터 출처 | `isSample: false`이면 모든 출처 `url`이 `https://`로 시작 |
| 장소 ID | 중복 금지 |
| 이름·도시 | `name` 1~40자, `city` 1~20자 |
| 예시 이름 | `isSample: true`이면 모든 장소 `name`에 "예시" 포함 |
| 태그 | 허용된 7개 태그 중 1~3개, 중복 금지, `primaryCategory`는 `tags`에 포함 |
| 체류 시간 | 30~240분, 15분 단위 정수 |
| 요금 | 0~100,000원 정수, `costNote` 1~40자 |
| 좌표 | 위도 33~39, 경도 124~132 (대한민국 범위) |
| 설명 | `description` 1~120자, `note`는 선택 문자열 |
| 운영 정보(선택) | `openingHours`·`closedDays`는 각 1~60자 문자열, `reservationRequired`는 boolean |
| 출처 연결 | 모든 장소의 `sourceId`가 `sources`에 존재 |

## 3. 검증 명령

```bash
npm run validate:places
# 다른 파일도 검사하려면
node scripts/validate-places.mjs path/to/places.verified.json
```

검증에 실패하면 문제 위치와 이유를 한국어로 보여 주고 종료 코드 1을 돌려줍니다. 앱을 시작할 때도 같은 규칙으로 팩을 검사하므로, 잘못된 팩은 조용히 동작하지 않습니다.

## 4. 검증된 전국 팩 v1을 만드는 절차

목표: 6권역 × 10~12곳 = 60~72곳, 장소별 공식 출처·조회일, 2인 검수.

1. **후보 목록 만들기**
   - 권역별로 학교 현장체험학습에 자주 쓰는 공공 박물관·과학관·공원·시장·체험 시설을 고릅니다.
   - AI로 장소를 지어내지 않습니다. 공식 홈페이지·지자체 문화관광 안내·시설 공지에서 직접 확인합니다.
2. **출처 기록하기**
   - `sources`에 `title`, `publisher`, `url`(https), `retrievedAt`(조회일 YYYY-MM-DD)을 남깁니다.
   - 요금·운영시간은 공식 안내 기준으로 적고, 변동 가능성이 있으면 `costNote`와 `note`에 "방문 전 확인"을 적습니다.
3. **장소 필드 채우기**
   - 좌표는 공식 안내의 도로명주소를 지도에서 확인한 위도·경도(소수점 4자리 이상)를 씁니다.
   - 체류 시간은 15분 단위(예: 60, 75, 90, 105, 120)로 정합니다.
   - `indoor`는 비 오는 날 실내에서 머무는 일정인지 기준으로 정합니다. 시장은 반드시 실내라고 단정하지 말고 공식 안내를 확인합니다.
   - `tags`는 1~3개, `primaryCategory`는 대표 성격 하나를 고릅니다.
   - `openingHours`·`closedDays`·`reservationRequired`는 공식 안내에서 확인한 경우에만 채웁니다. 확인하지 못한 값은 비워 두고, 확인일과 출처를 `sources`에 남깁니다. 이 값은 참고용 예상 정보이며 앱은 날짜별 휴관을 자동 판정하지 않습니다.
4. **2인 검수**
   - 작성자 1명, 검수자 1명이 각 장소의 ① 이름·주소·좌표 ② 요금·`costNote` ③ 체류 시간 ④ 운영 시간·휴관일·예약 필요 여부(`openingHours`·`closedDays`·`reservationRequired`)와 `note` ⑤ 출처 URL과 조회일을 따로 확인하고 검수 기록(날짜·이름·수정 내용)을 남깁니다.
5. **실데이터로 전환**
   - `isSample: false`로 바꿉니다. 이때 예시 이름 규칙은 적용되지 않지만, 출처 URL은 모두 `https://`여야 합니다.
   - `disclaimer`를 실제 데이터 기준 문구로 바꿉니다.
   - `docs/UPDATELOG.md`에 팩 버전·기준일·검수 사실을 기록합니다.
6. **앱에 연결하고 확인하기**
   - `src/data/place-pack.ts`에서 불러오는 JSON을 새 팩으로 바꿉니다. (예: `import raw from './places.verified.json'`)
   - 예시 배지 문구는 `isSample`에 따라 자동으로 바뀝니다.
   - 아래 명령을 모두 통과해야 배포합니다.

```bash
npm run validate:places && npm test && npm run build
```

## 5. 자주 하는 실수

- 실제 장소를 예시 팩에 넣으면서 `isSample: true`를 그대로 두면 이름에 "예시"가 없어 검증에 실패합니다. 반대로 예시 장소를 `isSample: false`로 바꾸면 실제 정보처럼 보이므로 절대 그대로 전환하지 않습니다.
- `durationMin: 100`처럼 15분 단위가 아닌 값은 검증에 실패합니다.
- 출처 URL이 `http://`이거나 빈 문자열이면 실데이터 팩에서 실패합니다. 샘플 팩만 빈 URL을 허용합니다.
- 한 장소의 `sourceId`가 `sources`에 없으면 실패합니다.
- 12곳 샘플만으로 모든 권역을 채우려고 예시 장소를 지어내지 않습니다. 부족한 권역은 안내 문구로 정직하게 처리하고, 실제 팩을 별도로 만듭니다.
