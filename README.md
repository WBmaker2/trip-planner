# 모둠 여행 플래너 (Trip Planner)

학생 모둠이 **스스로** 여행 일정을 짜 보는 오프라인 우선 PWA입니다. 기간·인원·예산·이동 수단·관심사를 고르면 국내 장소 데이터로 성격이 다른 후보 코스 3개(핵심 알찬 / 여유 감성 / 알뜰 도보)를 만들고, 장소를 바꾸거나 빼면 예상 경비·이동 시간·경고가 즉시 다시 계산됩니다. 안전 체크리스트, A4 계획서, 모둠 역할 카드까지 인쇄할 수 있습니다.

> **학생 모둠 사전 조사용 · 공식 현장체험학습 기안서가 아닙니다.**
> 지금 번들된 장소는 모두 **예시 데이터**이며 실제 장소·요금·운영시간이 아닙니다. 실제 운영 정보는 방문 전 공식 안내를 확인하고, 학교 규정 확인과 교사 승인은 학교 절차로 진행해 주세요.

배포 주소: <https://wbmaker2.github.io/trip-planner/>

설계 문서: [`docs/design/trip-planner.md`](docs/design/trip-planner.md)

## 주요 기능

- **홈**: 앱 소개, 저장된 계획(최대 5개) 목록, 예시 계획 불러오기, 계획 가져오기/내보내기, 업데이트 내역
- **조건 입력**: 모둠 별칭(선택, 20자), 기간(당일 / 1박 2일 / 2박 3일), 인원 2~8명 stepper, 1인당 예산 1~50만 원(1만 원 단위), 출발 권역 6종, 이동 수단 3종, 스타일 태그 최대 2개, 우천 시 실내 우선
- **추천 엔진(오프라인·결정적)**: 같은 조건·시드면 같은 후보 3개. `다른 조합 보기`는 시드를 바꿔 실제 장소 조합이 달라질 때까지 다시 만듭니다.
- **후보 비교**: 1인 예상 비용·예산 대비 막대, 총 이동 어림 시간, 장소 수, 주요 태그, 경고 수, 일자별 코스 미리보기
- **일정 상세·편집**: 타임라인(도착 시각, 체류, 이동, 요금, 점심 시간), **하루 시작 시각 조정(06:00~12:00)**, 장소 바꾸기(같은 날·같은 권역 최대 5곳, **비용·경고 변화 미리보기**), 장소 추가(권역·태그·실내/실외·무료·검색 필터, 하루 최대 4곳), 위로/아래로 이동, 빼기, **실행 취소·다시 실행(최대 30단계)**
- **예상 경비**: 입장·체험비, 식비, 지역 내 교통비, 숙박비, 예비비, 선택적 왕복 교통비, 1인/모둠 합계, 예산 차이. `가정값 조정` 패널에서 값을 바꾸면 전체 화면을 다시 그리지 않고 비용·경고만 즉시 갱신합니다.
- **경고 8종**: 예산 초과, 긴 일정(9시간 초과), **늦은 종료(1일 18:30, 1박 이상 마지막 날 17:30 이후)**, 긴 이동(60분 초과), 우천 시 실외 다수, 하루 5곳 초과, 빈 일정, 숙박비 0원. 경고는 지울 수 없고 조건이 맞으면 자동으로 사라집니다.
- **장소 운영 정보**: 장소 팩의 선택 필드 `openingHours`·`closedDays`·`reservationRequired`를 일정 카드·장소 교체·추가·지도 팝업·인쇄에 표시합니다(예상치, 방문 전 공식 안내 확인).
- **지도(선택, 온라인)**: `지도 보기`를 처음 누를 때만 Leaflet을 동적 로드합니다. 번호 마커(일자별 색), 직선 점선 연결(실제 경로 아님), OpenStreetMap 출처 표시. 오프라인·타일 실패(3회 이상)·스크립트 로드 실패 시 **SVG 오프라인 약도**(번호 핀·일자별 점선)와 목록 폴백을 함께 보여 줍니다. 위치 권한을 요청하지 않으며 타일을 서비스 워커에 캐시하지 않습니다.
- **안전 체크리스트 10개**: 체크 상태 저장, 진행 `N/10`, 계획서에 포함
- **인쇄 템플릿 3종**:
  - **표준 계획서**: A4 1~2장. 일정표·경비표·경고 요약·안전 체크리스트·출처/기준일/면책·교사 확인 서명란. 빈 일정이 있으면 인쇄를 막고 안내합니다.
  - **1장 요약본**: 일정표를 축약하고 비용·경고·체크리스트·출처·서명을 압축한 A4 1장 템플릿
  - **비교표·루브릭**: 저장된 모둠 계획을 한 표로 비교하고 평가 루브릭·교사 총평·서명란을 인쇄(빈 일정이 있어도 비교표는 인쇄 가능)
  - **모둠 역할 카드 4장**(길잡이·예산 담당·기록 담당·안전 담당), A4 4페이지, 이름은 손으로 적는 빈칸
- **AI 일정 조정(선택, BYOK Gemini)**:
  - 설정에서 키와 모델(Flash/Pro)을 고르고 온라인일 때만 사용할 수 있습니다. 키가 없거나 오프라인이면 버튼이 비활성화되고 이유를 표시합니다.
  - 요청 문장 + 전송 동의 체크 → 최대 20초 요청 → 응답 스키마·후보 ID·일수·중복·1~4곳·메모 길이 검증(실패 시 오류 이유를 붙여 1회 자동 재요청)
  - 검증을 통과해도 자동 적용하지 않습니다. 변경 전/후 장소, 1인 비용 변화, 남는 경고를 미리 보여 주고 `적용하기`를 눌러야 반영합니다.
  - AI에게 보내는 것: 현재 일정의 장소 ID·순서, 여행 조건(별칭 제외), 가정값, 요청 문장, 후보 장소 최대 24곳. 보내지 않는 것: 모둠 별칭, 학생 이름·연락처, 안전 체크, 메모, API 키(요청 헤더로만 전송).
- **저장·관리·백업**:
  - localStorage에 최대 5개(설정의 **교실 모드**를 켜면 12개), 최신 수정순, 이름 변경, 복제, 삭제(2차 확인)
  - **전체 백업**: 모든 계획을 `kind: "bundle"` JSON 한 파일로 내보내기/가져오기(스키마·버전 검증, 남은 자리만큼 추가, ID 충돌 시 새 ID, API 키 제외)
  - **공유 코드(`TP1.…`)**: 계획을 짧은 텍스트 코드로 복사해 다른 기기·모둠에서 붙여넣기로 가져오기(파일 없이 공유)
  - **백업 알림**: 계획이 있고 마지막 전체 백업이 없거나 7일 이상 지나면 홈에 알림, 설정에 저장량(KB)·마지막 백업 시각 표시
  - JSON 내보내기/가져오기(단일 계획), 전체 계획 삭제(2차 확인)
- **설정**: 밝게/어둡게 테마, **고대비 테마**, 기본/크게 글자, 모션 줄이기, **교실 모드(12개)**, AI 모델·키 관리, 장소 데이터·저장 공간 안내
- **접근성·편의**: **읽어 주기**(브라우저 내장 음성 합성으로 현재 일정 요약 낭독), **키보드 단축키**(`?` 도움말, `N` 새 계획, `M` 지도, `S` 저장, `P` 인쇄, `Ctrl/⌘+Z` 실행 취소, `Ctrl/⌘+Shift+Z` 다시 실행), 320px 대응, 고대비 테마
- **PWA**: 앱 셸·장소 데이터 오프라인 캐시. 지도 타일과 AI 요청은 온라인 필요. **새 버전이 준비되면 “새 버전이 준비됐어요” 배너**를 띄우고 `새로고침`을 누를 때만 적용합니다(수업 중 자동 새로고침 방지).

## 빠른 시작

요구 사항: Node.js 20.19 이상 또는 22.12 이상 (개발·검증은 Node 24에서 진행)

```bash
npm install
npm run dev          # 개발 서버 (http://localhost:5173)
npm run validate:places
npm test             # Vitest 단위 테스트
npm run build        # 타입 검사 + 프로덕션 빌드 (dist/)
npm run preview      # 빌드 결과 미리 보기 (http://localhost:4173)
```

배포 전 확인:

```bash
npm run check        # validate:places → test → build
```

E2E 테스트(Playwright)는 브라우저 설치가 필요합니다.

```bash
npx playwright install chromium
npm run test:e2e      # 기능 E2E + axe 접근성 검사(tests/e2e/a11y.spec.ts)
npm run test:a11y     # axe 접근성 검사만 실행
```

- GitHub Actions(`.github/workflows/ci.yml`)가 데이터 검증·단위 테스트·빌드, Playwright E2E(axe 포함), Lighthouse CI(접근성 0.9 이상)를 실행합니다.
- Lighthouse를 로컬에서 돌리려면 `npm run lhci`를 사용합니다(`lighthouserc.json`, `dist/` 정적 대상).
- 이 저장소의 브라우저 수동 QA는 ego lite(ego-browser)로 진행했습니다. E2E 명세는 `tests/e2e/trip-planner.spec.ts`, `tests/e2e/a11y.spec.ts`에 들어 있습니다.

## 기술 스택

- **Vite 8 + TypeScript 5.9 + Vanilla TS/CSS** (UI 프레임워크 없음)
- **Leaflet 1.9** (npm 번들, 지도 열 때 dynamic import) + OpenStreetMap 타일
- **Vitest 5** 단위 테스트, **Playwright** E2E 명세
- **vite-plugin-pwa 2** (Workbox `generateSW`, 앱 셸·장소 팩만 precache, 런타임 캐시 없음)
- 외부 폰트·CDN·분석 도구 없음. 아이콘은 인라인 SVG 심볼, PWA 아이콘은 `public/icons/`의 로컬 PNG/SVG
- 프로덕션 빌드에만 CSP 메타 태그 주입:
  `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https://tile.openstreetmap.org; connect-src 'self' https://tile.openstreetmap.org https://generativelanguage.googleapis.com; font-src 'self'; base-uri 'none'; form-action 'none'`

## 프로젝트 구조

```
trip-planner/
├── index.html
├── package.json
├── vite.config.ts              # CSP 주입, PWA, Vitest 설정
├── playwright.config.ts
├── public/
│   ├── icons/                  # icon.svg, icon-192.png, icon-512.png
│   └── manifest.webmanifest
├── .github/workflows/ci.yml    # 검증·테스트·빌드·E2E(axe)·Lighthouse CI
├── lighthouserc.json
├── scripts/
│   └── validate-places.mjs     # 장소 팩 검증 CLI
├── src/
│   ├── main.ts                 # 라우터·구독·공통 모달·PWA 등록
│   ├── app/
│   │   ├── store.ts            # 상태·구독·저장·계획 액션
│   │   ├── router.ts           # #/home, #/input, #/candidates, #/plan, #/print, #/settings
│   │   └── theme.ts            # 테마·글자 크기·모션 줄이기 적용
│   ├── domain/
│   │   ├── types.ts            # 데이터 모델
│   │   ├── geo.ts              # haversine, transferEstimate
│   │   ├── timeline.ts         # 도착 시각·점심·활동 시간
│   │   ├── costs.ts            # 경비 계산·가정값 검증
│   │   ├── warnings.ts         # 경고 7종
│   │   ├── places.ts           # 장소 팩 검증·검색·교체 후보
│   │   ├── recommend.ts        # 점수·시드·후보 3개 생성
│   │   ├── plan-edit.ts        # 추가·삭제·순서·교체·AI 적용·미리보기
│   │   ├── plan-io.ts          # JSON 내보내기·가져오기 검증
│   │   ├── input.ts            # 입력 검증·별칭 정리
│   │   └── format.ts           # 금액·시간·날짜 표시
│   ├── data/
│   │   ├── places.sample.json  # 예시 장소 12곳 + 출처
│   │   ├── place-pack.ts       # 팩 로드·배지 문구
│   │   └── safety.ts           # 안전 체크리스트 10개
│   ├── ai/
│   │   ├── prompt.ts           # 고정 시스템 프롬프트 v1
│   │   ├── api-key.ts          # 키 보관·마스킹
│   │   ├── validate-ai.ts      # 요청 생성·응답 검증
│   │   └── gemini.ts           # 요청·타임아웃·재요청·오류 매핑
│   ├── map/
│   │   ├── map-view.ts         # Leaflet 컨트롤러(동적 import)
│   │   └── offline-map.ts      # 오프라인 SVG 약도(외부 요청 없음)
│   ├── ui/                     # 화면·모달·컴포넌트(공유 코드·단축키·인쇄 템플릿 포함)
│   ├── storage/local.ts        # localStorage 래퍼
│   └── styles/
│       ├── main.css            # 디자인 시스템·화면·다이얼로그·반응형
│       └── print.css           # 화면 미리보기 + A4 인쇄 규칙
├── tests/
│   ├── unit/                   # 16개 파일, 265개 테스트
│   └── e2e/
│       ├── trip-planner.spec.ts
│       └── a11y.spec.ts        # axe WCAG 2.1 AA 검사
└── docs/
    ├── design/trip-planner.md
    ├── IMPLEMENTATION_PLAN_V2.md
    ├── DATA_GUIDE.md
    ├── TEACHER_GUIDE.md
    └── UPDATELOG.md
```

## 핵심 규칙 요약

### 이동 시간 어림치

- 하버사인 직선거리(km) = `2 × 6371 × asin(sqrt(sin²(Δlat/2) + cos(lat1)cos(lat2)sin²(Δlng/2)))`
- 속도: 도보 4km/h, 대중교통 18km/h, 버스 35km/h
- 대기: 도보 0분, 대중교통 10분, 버스 5분
- `ceil((km / 속도 × 60 + 대기) / 5) × 5`분, 같은 좌표는 0분
- 도보인데 4km를 넘는 구간은 대중교통으로 자동 보정하고 타임라인에 "거리가 멀어 대중교통으로 계산했어요"를 표시합니다.

### 예상 경비(1인)

- 하루 시작 시각은 기본 09:30이며, 일정 상세에서 Day별로 06:00~12:00, 5분 단위로 바꿀 수 있습니다. 종료 목표는 1일·중간 날 18:30, 1박 이상 마지막 날 17:30입니다(넘으면 `late-end` 경고).
- 입장·체험비 = 장소 `costPerPerson` 합(식사 휴식 제외)
- 식비 = 점심 + 간식 × 일수 + 저녁 × (일수 − 1)
- 지역 내 교통비: 대중교통은 구간 수 × 1회 요금, 도보 중심은 0원, 버스는 1일 요금 × 일수
  - 알뜰 도보 코스는 대중교통 입력이어도 도보를 가정하고, 4km를 넘어 대중교통으로 보정된 구간만 요금을 넣습니다.
- 숙박비 = (일수 − 1) × 1인 1박
- 예비비 = round(소계 × 예비비율 / 100)
- 1인 합계 = 소계 + 예비비 + 왕복 교통비(선택 입력, 기본 0원)
- 모둠 합계 = 1인 합계 × 인원. 왕복 교통비(집↔출발 권역)는 기본적으로 포함하지 않습니다.

### 장소 데이터

- 현재 팩: 예시 12곳(수도권 6·강원 4·충청 2), 모든 이름에 "예시" 포함, 출처·조회일 2026-12-25
- 선택 필드: `openingHours`·`closedDays`(각 60자 이하), `reservationRequired`(boolean). 예시 값으로 채워져 있으며 실제 팩에서는 공식 안내로 확인한 값만 넣습니다.
- 검증: `npm run validate:places` — 자세한 절차는 [`docs/DATA_GUIDE.md`](docs/DATA_GUIDE.md)
- 실제 팩으로 바꾸려면 출처 기록과 2인 검수를 거쳐 `isSample: false`로 전환합니다.

## 개인정보·보안

- 계정·학생 이름·연락처·위치 권한·마이크·카메라 권한을 요청하지 않습니다.
- 모둠 별칭(선택)과 계획·안전 체크리스트만 이 기기의 localStorage에 저장합니다.
- AI 키는 설정 화면에서만 입력하며, 계획 JSON·내보내기·인쇄물·URL·로그에 넣지 않습니다. Gemini 요청에는 `x-goog-api-key` 헤더로만 전송합니다. 공용 기기에서는 사용 후 키를 삭제하세요.
- 사용자 입력(별칭, 요청 문장, AI 메모)은 HTML 템플릿에서 모두 이스케이프하고, 지도 팝업·모달의 동적 값은 `textContent`/DOM API로 렌더합니다.
- AI 응답은 스키마·후보 ID 검증을 통과해야만 미리보기에 나타나며 자동 적용되지 않습니다.
- 서비스 워커는 같은 출처의 앱 셸·장소 데이터만 캐시합니다. OpenStreetMap 타일과 Gemini 요청은 캐시하지 않습니다.

## 알려진 범위

- 번들된 예시 팩에는 전라·경상·제주 장소가 없습니다. 해당 권역은 인접 권역 장소를 살펴보거나(전라·경상) "장소가 부족해요" 안내(제주)가 나옵니다. 실제 전국 팩은 `docs/DATA_GUIDE.md` 절차로 별도 구축합니다.
- 2박 3일은 설계 문서 Phase 4의 확장 범위로 UI·엔진·경비·인쇄까지 동작합니다.
- AI 모델은 설정에서 `gemini-2.5-flash` / `gemini-2.5-pro` 중 고를 수 있습니다(기본 Flash).
- v1.1에서도 남겨 둔 것: 실제 전국 장소 팩 데이터 수집·2인 검수, 구간별 이동 수단 개별 변경, QR 코드 이미지 생성(공유 코드 텍스트로 대체), 영어 등 다국어, VoiceOver/NVDA 수동 점검, Lighthouse 실측(CI 설정만 추가). 자세한 내용은 [`docs/IMPLEMENTATION_PLAN_V2.md`](docs/IMPLEMENTATION_PLAN_V2.md)를 참고하세요.
- 공식 현장체험학습 기안서 대체, 예약·결제, 실시간 교통·날씨·휴관 API, GPS 위치 추적, 학생 계정·서버 공유는 만들지 않았습니다.

## 문서

- [설계 문서](docs/design/trip-planner.md)
- [v1.1 구현 계획](docs/IMPLEMENTATION_PLAN_V2.md)
- [장소 데이터 가이드](docs/DATA_GUIDE.md)
- [교사용 수업 가이드](docs/TEACHER_GUIDE.md)
- [업데이트 내역](docs/UPDATELOG.md) — 앱 홈·설정의 "업데이트 내역" 버튼에서도 날짜순으로 볼 수 있습니다.
