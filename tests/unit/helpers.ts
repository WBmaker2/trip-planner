import { placePack } from '../../src/data/place-pack';
import { defaultAssumptions } from '../../src/domain/costs';
import { generateCandidates } from '../../src/domain/recommend';
import type {
  CostAssumptions,
  DayPlan,
  Itinerary,
  Place,
  PlacePack,
  Stop,
  TripInput,
  TripPlan,
  VariantId,
} from '../../src/domain/types';

export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function sampleInput(overrides: Partial<TripInput> = {}): TripInput {
  return {
    groupAlias: '',
    days: 1,
    people: 4,
    budgetPerPerson: 30_000,
    departureRegion: '수도권',
    transport: 'transit',
    styles: ['역사·문화', '자연·체험'],
    rainIndoor: false,
    ...overrides,
  };
}

export function sampleAssumptions(overrides: Partial<CostAssumptions> = {}): CostAssumptions {
  return { ...defaultAssumptions(), ...overrides };
}

export function samplePlace(id: string): Place {
  const place = placePack.places.find((p) => p.id === id);
  if (!place) throw new Error(`샘플 장소 없음: ${id}`);
  return place;
}

export function makePack(places: Place[] = placePack.places, overrides: Partial<PlacePack> = {}): PlacePack {
  return { ...clone(placePack), places: clone(places), ...overrides };
}

export function makeStop(placeId: string, overrides: Partial<Stop> = {}): Stop {
  const place = samplePlace(placeId);
  return {
    id: `d1-${placeId}`,
    placeId,
    arriveAt: '09:30',
    stayMin: place.durationMin,
    transferMinFromPrev: 0,
    transferKmFromPrev: 0,
    costPerPerson: place.costPerPerson,
    transferModeUsed: 'transit',
    ...overrides,
  };
}

export function makeMealStop(arriveAt = '12:00', overrides: Partial<Stop> = {}): Stop {
  return {
    id: 'd1-meal',
    placeId: '__lunch__',
    arriveAt,
    stayMin: 60,
    transferMinFromPrev: 0,
    transferKmFromPrev: 0,
    costPerPerson: 0,
    isMealBreak: true,
    ...overrides,
  };
}

export function makeDay(day: 1 | 2 | 3, stops: Stop[], region: DayPlan['region'] = '수도권', activeMin?: number): DayPlan {
  const computed = stops.reduce((sum, stop) => sum + stop.stayMin + stop.transferMinFromPrev, 0);
  return { day, region, stops, activeMin: activeMin ?? computed };
}

export function makeItinerary(
  days: DayPlan[],
  variant: VariantId = 'core',
  overrides: Partial<Itinerary> = {},
): Itinerary {
  const realCount = days.reduce((sum, day) => sum + day.stops.filter((s) => !s.isMealBreak).length, 0);
  return {
    variant,
    label: variant,
    tagline: '',
    seedOffset: 0,
    days,
    totalTransferMin: days.reduce((sum, d) => sum + d.stops.reduce((s, stop) => s + stop.transferMinFromPrev, 0), 0),
    placeCount: realCount,
    ...overrides,
  };
}

export function makePlan(
  input: TripInput = sampleInput(),
  options: { variant?: VariantId; seedOffset?: number; assumptions?: Partial<CostAssumptions> } = {},
): TripPlan {
  const seedOffset = options.seedOffset ?? 0;
  const variant = options.variant ?? 'core';
  const candidates = generateCandidates(input, placePack, seedOffset);
  const candidate = candidates.find((c) => c.variant === variant);
  if (!candidate) throw new Error('후보 없음');
  const now = 1_700_000_000_000;
  return {
    id: 'test-plan',
    createdAt: now,
    updatedAt: now,
    input: clone(input),
    assumptions: sampleAssumptions(options.assumptions),
    seedOffset,
    candidates,
    selectedVariant: variant,
    selected: clone(candidate),
    safetyChecks: [],
    saved: false,
  };
}
