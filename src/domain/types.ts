export const REGIONS = ['수도권', '강원', '충청', '전라', '경상', '제주'] as const;
export type Region = (typeof REGIONS)[number];

export const PLACE_TAGS = [
  '자연·체험',
  '역사·문화',
  '과학·기술',
  '예술·감성',
  '먹거리·시장',
  '활동·레포츠',
  '휴식·힐링',
] as const;
export type PlaceTag = (typeof PLACE_TAGS)[number];

export const TRANSPORTS = ['transit', 'walk', 'bus'] as const;
export type Transport = (typeof TRANSPORTS)[number];

export const VARIANT_IDS = ['core', 'relaxed', 'budget'] as const;
export type VariantId = (typeof VARIANT_IDS)[number];

/** 1일·1박 2일이 기본이며, 데이터 구조는 2박 3일까지 확장해 동작한다. */
export type TripDays = 1 | 2 | 3;

export type LatLng = {
  lat: number;
  lng: number;
};

export type Place = {
  id: string;
  name: string;
  region: Region;
  city: string;
  tags: PlaceTag[];
  primaryCategory: PlaceTag;
  indoor: boolean;
  durationMin: number;
  costPerPerson: number;
  costNote: string;
  lat: number;
  lng: number;
  description: string;
  note?: string;
  /** 예상 운영 시간(예: "09:00~18:00 (예시)"). 방문 전 공식 안내 확인용 참고값. */
  openingHours?: string;
  /** 예상 휴관일(예: "월요일 휴관(예시)"). */
  closedDays?: string;
  /** 단체 예약이 필요한지 여부(예상). */
  reservationRequired?: boolean;
  sourceId: string;
};

export type PlaceSource = {
  id: string;
  title: string;
  publisher: string;
  url: string;
  retrievedAt: string;
};

export type PlacePack = {
  version: 1;
  packId: string;
  title: string;
  isSample: boolean;
  publishedAt: string;
  disclaimer: string;
  regionAdjacency: Record<Region, Region[]>;
  sources: PlaceSource[];
  places: Place[];
};

export type TripInput = {
  groupAlias: string;
  days: TripDays;
  people: number;
  budgetPerPerson: number;
  departureRegion: Region;
  transport: Transport;
  styles: PlaceTag[];
  rainIndoor: boolean;
};

export type CostAssumptions = {
  lunch: number;
  dinner: number;
  snack: number;
  transitPerRide: number;
  busPerDay: number;
  lodgingPerNight: number;
  contingencyPct: number;
  roundTripExtra: number;
};

export type Stop = {
  /** 일정 내 고유 ID. 장소 ID와 1:1로 대응한다. */
  id: string;
  /** 식사 휴식은 내부 예약 ID(__lunch__)를 쓴다. */
  placeId: string;
  arriveAt: string;
  stayMin: number;
  transferMinFromPrev: number;
  transferKmFromPrev: number;
  costPerPerson: number;
  isMealBreak?: boolean;
  /** 실제 이동 어림치 계산에 쓴 수단(도보 불가 거리 자동 보정 포함). */
  transferModeUsed?: Transport;
};

export type DayPlan = {
  day: TripDays;
  region: Region;
  stops: Stop[];
  activeMin: number;
  /** 하루 시작 시각(분). 없으면 09:30(570). */
  startMin?: number;
};

export type Itinerary = {
  variant: VariantId;
  label: string;
  tagline: string;
  seedOffset: number;
  days: DayPlan[];
  totalTransferMin: number;
  placeCount: number;
};

export type CostBreakdown = {
  admission: number;
  meals: number;
  localTransit: number;
  lodging: number;
  contingency: number;
  roundTripExtra: number;
  totalPerPerson: number;
  totalGroup: number;
  remainingPerPerson: number;
};

export type WarningId =
  | 'over-budget'
  | 'long-day'
  | 'late-end'
  | 'long-transfer'
  | 'rain-outdoor'
  | 'too-many-stops'
  | 'empty-day'
  | 'lodging-zero';

export type Warning = {
  id: WarningId;
  day?: TripDays;
  message: string;
  stopId?: string;
};

export type TripPlan = {
  id: string;
  createdAt: number;
  updatedAt: number;
  input: TripInput;
  assumptions: CostAssumptions;
  seedOffset: number;
  candidates: Itinerary[];
  selectedVariant: VariantId | null;
  selected: Itinerary | null;
  aiNote?: string;
  safetyChecks: string[];
  saved: boolean;
};

export type ThemeSetting = 'light' | 'dark';
export type FontSizeSetting = 'default' | 'large';

export const AI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-pro'] as const;
export type AiModel = (typeof AI_MODELS)[number];

export const AI_MODEL_LABELS: Record<AiModel, string> = {
  'gemini-2.5-flash': 'Gemini 2.5 Flash (빠름·권장)',
  'gemini-2.5-pro': 'Gemini 2.5 Pro (더 정교)',
};

export type Settings = {
  theme: ThemeSetting;
  fontSize: FontSizeSetting;
  reducedMotion: boolean;
  /** 검정·흰색·노랑 중심 고대비 테마 */
  highContrast: boolean;
  /** 한 기기에서 계획을 5개 대신 12개까지 저장 */
  classroomMode: boolean;
  /** AI 조정에 쓸 Gemini 모델 */
  aiModel: AiModel;
};

export type AiAdjustRequest = {
  request: string;
  input: TripInput;
  assumptions: CostAssumptions;
  current: { days: { day: number; placeIds: string[] }[] };
  candidates: {
    id: string;
    name: string;
    tags: PlaceTag[];
    indoor: boolean;
    durationMin: number;
    costPerPerson: number;
  }[];
};

export type AiAdjustResponse = {
  days: { day: number; placeIds: string[] }[];
  note: string;
};

export const DEFAULT_SETTINGS: Settings = {
  theme: 'light',
  fontSize: 'default',
  reducedMotion: false,
  highContrast: false,
  classroomMode: false,
  aiModel: 'gemini-2.5-flash',
};

export const MAX_PLANS = 5;
export const CLASSROOM_MAX_PLANS = 12;
export const MAX_STOPS_PER_DAY = 4;
export const MIN_PEOPLE = 2;
export const MAX_PEOPLE = 8;
export const MIN_BUDGET = 10_000;
export const MAX_BUDGET = 500_000;
export const BUDGET_STEP = 10_000;
export const MEAL_PLACE_ID = '__lunch__';
