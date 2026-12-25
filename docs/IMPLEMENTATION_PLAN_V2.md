# 모둠 여행 플래너 v1.1 구현 계획 (백엔드 없음)

- 작성일: 2026-12-25
- 기준 문서: `docs/design/trip-planner.md`
- 원칙: **런타임 백엔드·DB·계정·API 프록시를 추가하지 않는다.** 정적 PWA + 브라우저 저장소 + 선택적 외부 통신(OpenStreetMap 타일, 사용자 Gemini 키)만 사용한다.
- 범위: v1.0에서 제시한 개선 방향·발전 방향 중 백엔드 없이 코드로 구현 가능한 항목을 최대한 반영한다. 실제 장소 데이터 수집·2인 검수(전국 팩)와 수동 스크린리더 점검은 사람이 해야 하는 작업으로 남긴다.

## 1. 구현 항목과 우선순위

| ID | 구분 | 항목 | 내용 | 우선순위 |
| --- | --- | --- | --- | --- |
| A | 일정 현실성 | 하루 시작 시각 조정 | Day별 시작 시각(06:00~12:00)을 바꾸면 타임라인·종료 시각·점심·경고 재계산 | P0 |
| B | 일정 현실성 | 늦은 종료 경고 | 1일 18:30, 1박 이상 마지막 날 17:30 이후 종료 시 `late-end` 경고 | P0 |
| C | 데이터 정직성 | 장소 운영 정보 필드 | `openingHours`·`closedDays`·`reservationRequired` 선택 필드, 검증, 일정·교체·지도 팝업·인쇄 표시 | P0 |
| D | 편집 UX | 실행 취소·다시 실행 | 계획 편집·가정값·체크리스트·AI 적용을 되돌리기/다시 실행(최대 30단계, 현재 세션) | P1 |
| E | 편집 UX | 교체 전 차이 미리보기 | 장소 바꾸기 후보마다 1인 비용·경고 변화량 표시 | P1 |
| F | 추천 UX | 다른 조합 변경 설명 | `다른 조합 보기` 후 바뀐 장소·순서를 후보 화면에 요약 | P1 |
| G | 저장·백업 | 전체 계획 백업 파일 | 모든 계획을 한 JSON으로 내보내기/가져오기(스키마·버전 검증, 최대 개수 준수) | P1 |
| H | 저장·백업 | 백업 알림·저장량 표시 | 7일 이상 백업하지 않으면 홈에 알림, 설정에 저장량·마지막 백업 표시 | P1 |
| I | 저장·백업 | 공유 코드 | 계획을 짧은 텍스트 코드로 복사·붙여넣기 가져오기(파일 없이 모둠 간 공유) | P2 |
| J | 교실 활용 | 교실 모드 | 설정에서 켜면 계획을 5개 대신 12개까지 저장 | P1 |
| K | 접근성 | 고대비 테마 | 검정·흰색·노랑 중심 고대비 테마 토글 | P1 |
| L | 접근성 | 읽어 주기 | 브라우저 내장 음성 합성(Web Speech API)으로 현재 일정 요약 읽기 | P2 |
| M | 접근성 | 키보드 단축키 | `?` 도움말, `N` 새 계획, `M` 지도, `P` 인쇄, `S` 저장, `Ctrl/Cmd+Z` 실행 취소 | P1 |
| N | 지도 | 오프라인 약도 | 오프라인·타일 실패 시 번호 핀·직선을 그린 SVG 약도 표시(목록 폴백 유지) | P1 |
| O | 인쇄 | 인쇄 템플릿 3종 | 표준 계획서, 1장 요약본, 모둠 비교표+평가 루브릭 | P1 |
| P | AI | 모델 선택·평가 세트 | 설정에서 Gemini 모델 선택, AI 검증 평가 케이스 추가 | P2 |
| Q | PWA | 업데이트 안내 | 새 버전이 준비되면 “새로고침” 배너 표시(자동 새로고침 대신 사용자 확인) | P1 |
| R | 품질 | 접근성 자동 검사·CI | axe 검사, GitHub Actions(검증·테스트·빌드·E2E), Lighthouse CI 설정 | P0 |

## 2. 데이터 모델 변경

### 2.1 설정 (`Settings`)

```ts
type Settings = {
  theme: 'light' | 'dark';
  fontSize: 'default' | 'large';
  reducedMotion: boolean;
  highContrast: boolean;   // 신규
  classroomMode: boolean;  // 신규: 계획 12개 저장
  aiModel: 'gemini-2.5-flash' | 'gemini-2.5-pro'; // 신규
};
```

- 기존 저장 설정에 새 필드가 없으면 기본값으로 보완한다(마이그레이션).
- `localStorage` 키 `trip-planner:v1:lastBackupAt` 추가(마지막 백업 시각).

### 2.2 일정 (`DayPlan`)

- `startMin?: number`: 그날 시작 시각(분). 없으면 09:30.
- `buildDayTimeline(places, input, day, variant, region, startMin?)`로 확장.
- `dayEndMinute(day) = 시작 시각 + activeMin`.
- `setDayStart(plan, day, startMin, pack?)` 편집 함수 추가.
- 경고 `late-end` 추가: 종료 목표(1일 18:30, 1박 이상 마지막 날 17:30)를 넘으면 경고.

### 2.3 장소 (`Place`)

```ts
openingHours?: string;        // ≤ 60자, 예: "09:00~18:00 (예시)"
closedDays?: string;          // ≤ 60자, 예: "월요일 휴관(예시)"
reservationRequired?: boolean;
```

- 예시 팩 12곳에도 예시 값으로 채워 UI·검증을 확인한다.
- `scripts/validate-places.mjs`와 `src/domain/places.ts`의 검증 규칙을 함께 확장한다.

### 2.4 내보내기 형식

- 단일 계획: 기존 `{ app: 'trip-planner', version: 1, exportedAt, plan }` 유지.
- 전체 백업: `{ app: 'trip-planner', kind: 'bundle', version: 1, exportedAt, plans: [...] }`.
- 공유 코드: `TP1.<base64url(압축 JSON)>`. 후보 목록은 넣지 않고 입력·가정값·선택 일정(장소 ID·권역·시작 시각)·체크리스트·AI 메모만 담아 길이를 줄인다. API 키·학생 이름은 넣지 않는다.

## 3. 화면·상호작용 변경

### 3.1 홈
- 저장 개수 표시가 교실 모드에서 `n/12`로 바뀐다.
- 섹션 도구: `전체 내보내기`, `계획 가져오기`(단일 계획·전체 백업 자동 구분), `공유 코드로 가져오기`, `비교표 인쇄`.
- 백업 알림 카드: 계획이 있고 마지막 백업이 없거나 7일 이상 지났을 때 표시.
- 이름 변경·복제·삭제·가져오기 후 새 목록의 버튼으로 포커스 복귀.

### 3.2 조건 입력
- 변경 없음(기존 1일/1박 2일/2박 3일, 스타일 2개 등 유지).

### 3.3 후보 비교
- `다른 조합 보기` 후 “지난 조합과 달라진 점” 목록 표시.
- 후보 카드·경고·비용 계산은 기존과 동일.

### 3.4 일정 상세
- 상단 도구: 실행 취소/다시 실행, 공유 코드, 계획 저장, 인쇄.
- Day 머리글에 시작 시각 입력(`type="time"`, 06:00~12:00, 5분 단위) 추가.
- 도구 막대: 지도 보기, 가정값 조정, AI로 조정하기, 읽어 주기, 역할 카드 인쇄.
- 장소 카드에 운영 시간·휴관일·예약 필요 표시.
- 지도 패널: 오프라인·타일 실패 시 폴백 문구 + SVG 오프라인 약도.
- 가정값 입력은 기존처럼 전체 재렌더 없이 비용·경고 부분만 갱신하며, 한 입력 세션을 실행 취소 1단계로 묶는다.

### 3.5 인쇄
- `#/print` 도구 막대에 템플릿 선택(표준 / 1장 요약 / 비교표·루브릭) 추가.
- 표준: 기존 A4 1~2장 계획서.
- 요약: 1장 목표. 일정표를 축약하고 비용·경고·체크리스트 미확인 항목·출처·서명을 압축.
- 비교표·루브릭: 저장된 계획을 한 표로 비교하고 평가 루브릭·교사 메모·서명란을 인쇄.
- 빈 일정 인쇄 차단은 표준·요약에만 적용하고, 비교표는 저장된 계획 요약이므로 허용한다.

### 3.6 설정
- 화면: 테마, 글자 크기, 고대비 테마, 모션 줄이기, 교실 모드.
- AI: 모델 선택, 키 관리, 안내.
- 데이터: 팩 정보, 계획 저장량(KB)·한도·마지막 백업 시각, 전체 백업 내보내기, 데이터 안내.
- 전체 계획 삭제 2차 확인 유지.

### 3.7 공통
- 키보드 단축키 도움말 모달(`?` 또는 푸터 “단축키”).
- 새 버전 준비 시 하단 업데이트 배너(“새로고침”/“나중에”).
- 푸터에 단축키 버튼 추가.

## 4. 도메인·저장소 함수 계획

- `src/domain/timeline.ts`: `getDayStartMin`, `buildDayTimeline(..., startMin?)`, `dayEndMinute`.
- `src/domain/warnings.ts`: `late-end` 라벨·심각도·규칙.
- `src/domain/plan-edit.ts`: `setDayStart`, `previewReplaceStop`, AI 적용 시 시작 시각 보존.
- `src/domain/recommend.ts`: `describeCandidateChanges`.
- `src/domain/plan-io.ts`: `serializePlanBundle`, `parseImportedPlanBundle`, `serializePlanShareCode`, `parsePlanShareCode`, `startMin` 보존.
- `src/domain/types.ts`: 설정·장소·경고·DayPlan 확장.
- `src/domain/format.ts`: `formatTimeToKorean` 등 필요한 표시 함수.
- `src/storage/local.ts`: 설정 마이그레이션, `lastBackupAt`, 계획 최대 12개 로드.
- `src/app/store.ts`: 실행 취소/다시 실행, 교실 모드 한도, 백업·공유 코드·인쇄 템플릿·업데이트 요약·시작 시각·가정값 편집 세션.
- `src/map/offline-map.ts`: SVG 오프라인 약도 모델·렌더러.
- `src/ui/shortcuts-dialog.ts`, `src/ui/share-dialog.ts`: 신규 모달.
- `src/ui/*`: 홈·후보·일정·인쇄·설정·AI·교체 UI 확장.
- `src/styles/main.css`, `print.css`: 고대비, 새 컴포넌트, 인쇄 템플릿, 업데이트 배너, 반응형.
- `vite.config.ts`: PWA `registerType: 'prompt'`, Workbox `skipWaiting`/`clientsClaim` 제거.
- `src/main.ts`: 업데이트 배너, 전역 단축키.

## 5. 테스트 계획

### 5.1 단위 테스트 추가
- `timeline`: 사용자 시작 시각, `activeMin`, 점심, 종료 시각.
- `warnings`: `late-end` 경계(1일 18:30, 마지막 날 17:30).
- `plan-edit`: `setDayStart`, `previewReplaceStop` 비용·경고 변화, 원본 불변.
- `recommend`: `describeCandidateChanges`.
- `places`: 새 선택 필드 검증, 예시 팩 통과.
- `plan-io`: 전체 백업 왕복·버전/스키마 오류, 공유 코드 왕복·오류·API 키 미포함, `startMin` 보존.
- `store`: 실행 취소/다시 실행(편집·가정값·체크리스트·AI), 교실 모드 12개 상한, 백업·공유 가져오기, 인쇄 템플릿, 시작 시각.
- `storage`: 설정 마이그레이션, `lastBackupAt`, 12개 로드.
- `ai`: 모델 선택 반영, AI 평가 케이스 세트.
- `offline-map`: 좌표 정규화·마커/선 개수·빈 일정 처리.

### 5.2 E2E·접근성
- 기존 Playwright 명세 갱신(새 버튼·문구·인쇄 템플릿·시작 시각).
- `tests/e2e/a11y.spec.ts`: 홈·입력·후보·일정·설정·인쇄에서 axe 검사.
- 실제 브라우저(ego lite)로 주요 흐름, 오프라인 약도, 인쇄 PDF(표준 2장·요약 1장·비교표), 320px, 고대비, axe 검사 확인.

## 6. CI·문서

- `.github/workflows/ci.yml`: `npm ci` → `validate:places` → `test` → `build`, Playwright E2E(axe 포함), Lighthouse CI(접근성 예산).
- `lighthouserc.json`: 정적 `dist/` 대상, 접근성 0.9 이상.
- 문서 갱신: `README.md`, `docs/DATA_GUIDE.md`, `docs/TEACHER_GUIDE.md`, `docs/UPDATELOG.md`, 버전 `1.1.0`.

## 7. 하지 않거나 남기는 것

- **실제 전국 장소 팩 데이터 수집·2인 검수**: 실제 장소·요금을 지어낼 수 없으므로 코드·검증 도구·표시만 준비하고 데이터 작업은 남긴다. (절차는 `docs/DATA_GUIDE.md`)
- **구간별 이동 수단 개별 변경**: 비용 계산 규칙이 복잡해지고 오류 위험이 커서 이번 범위에서는 Day 시작 시각 조정으로 일정 현실성을 보완한다. 다음 후보로 기록.
- **QR 코드 이미지 생성**: 공유 코드(텍스트 복사·붙여넣기)로 파일 없는 공유를 구현하고, QR은 외부 의존성·스캔 밀도 문제로 남긴다.
- **다국어(영어)**: UI 문구 전체 번역은 별도 작업으로 남긴다.
- **실시간 교통·날씨·휴관 API, 계정·클라우드 동기화**: 백엔드 금지 원칙에 따라 제외.
- **수동 스크린리더 점검**: 자동 axe 검사는 수행하지만 VoiceOver/NVDA 실제 사용자 점검은 사람이 필요하다.
- **Lighthouse 실측**: CI 설정은 추가하지만 이 작업 환경에서는 axe와 빌드 크기·브라우저 검증으로 대체한다.

## 8. 진행 상태

- [x] A 하루 시작 시각 조정
- [x] B 늦은 종료 경고
- [x] C 장소 운영 정보 필드
- [x] D 실행 취소·다시 실행
- [x] E 교체 전 차이 미리보기
- [x] F 다른 조합 변경 설명
- [x] G 전체 계획 백업 파일
- [x] H 백업 알림·저장량 표시
- [x] I 공유 코드
- [x] J 교실 모드
- [x] K 고대비 테마
- [x] L 읽어 주기
- [x] M 키보드 단축키
- [x] N 오프라인 약도
- [x] O 인쇄 템플릿 3종
- [x] P AI 모델 선택·평가 세트
- [x] Q PWA 업데이트 안내
- [x] R axe·CI·Lighthouse 설정
- [x] 문서·업데이트 내역·버전 갱신


## 9. 구현 결과 (2026-12-25 완료)

- A~R과 문서·업데이트 내역·버전 갱신을 모두 반영했습니다. 버전 `1.1.0`.
- 단위 테스트: 16개 파일, 265개 통과 (`npm test`)
- 장소 데이터 검증: 예시 12곳 통과 (`npm run validate:places`, 새 선택 필드 포함)
- 빌드: `npm run build` 통과. 초기 로드 gzip 약 93KB(JS 71.4 + CSS 18.1 + HTML·Workbox 약 3.5KB), Leaflet은 지도 열 때 지연 로드.
- 실제 브라우저(ego lite) 확인:
  - 하루 시작 시각 변경·실행 취소/다시 실행·키보드 단축키
  - 장소 교체 전 비용·경고 변화 미리보기, 운영 정보 표시
  - 공유 코드 복사·가져오기, 전체 백업 내보내기·가져오기, 백업 알림
  - 교실 모드 12개, 고대비 테마, AI 모델 선택(Pro 요청 URL 확인)
  - 오프라인 약도(SVG 마커·직선), 새 버전 안내 배너
  - 인쇄 PDF: 표준 2장, 1장 요약본 1장(2일 일정 포함), 비교표·루브릭 1장(계획 5개)
  - 320px 폭에서 홈·일정·설정 가로 넘침 없음
  - axe WCAG 2.1 AA 자동 검사: 홈·입력·후보·일정·단축키/교체 모달·설정·표준/요약/비교 인쇄에서 위반 0건
- GitHub Actions CI 확인: 데이터 검증·단위 테스트·빌드, Playwright E2E(axe 접근성 포함), Lighthouse CI 모두 통과. `main` 브랜치 푸시 시 GitHub Pages 자동 배포(https://wbmaker2.github.io/trip-planner/).
- 사람이 이어서 할 일: 실제 전국 장소 팩 수집·2인 검수, VoiceOver/NVDA 수동 점검.

## 10. 다음 확장 후보 (v1.2+)

1. 구간별 이동 수단 개별 변경(비용 규칙 포함)과 실제 경로 메모
2. 공유 코드 QR 이미지(외부 의존성 없이 짧은 코드만)
3. 다국어(한국어·영어) UI
4. 검증 장소 팩 버전 선택(파일 가져오기)과 학교 맞춤 팩
5. 오프라인 약도에 권역 경계·도시 이름 표시
