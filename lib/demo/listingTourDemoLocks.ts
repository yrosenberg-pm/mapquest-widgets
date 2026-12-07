import { isStopInDemoRegion } from './demoRegionBounds';
import {
  LISTING_TOUR_DEMO_DAY_SEEDS,
  type ListingTourDemoStopSeed,
} from './listingTourDemoDays';

export const LISTING_TOUR_DEMO_REGION_ID = 'los-angeles';

const ALL_SEEDS: ListingTourDemoStopSeed[] = LISTING_TOUR_DEMO_DAY_SEEDS.flatMap((d) => d.stops);

function normalizeAddressKey(address: string): string {
  return address
    .trim()
    .toLowerCase()
    .replace(/[.,#]/g, '')
    .replace(/\broad\b/g, 'rd')
    .replace(/\bstreet\b/g, 'st')
    .replace(/\bavenue\b/g, 'ave')
    .replace(/\bboulevard\b/g, 'blvd')
    .replace(/\s+/g, ' ');
}

const SEED_BY_KEY = new Map(ALL_SEEDS.map((s) => [normalizeAddressKey(s.address), s]));

/** Pacific / harbor boxes — never show gallery demo pins here. */
const LA_WATER_BOXES: Array<{ south: number; north: number; west: number; east: number }> = [
  { south: 33.76, north: 34.03, west: -120, east: -118.5 },
  { south: 33.98, north: 34.03, west: -118.55, east: -118.47 },
  { south: 33.72, north: 33.88, west: -118.28, east: -118.12 },
];

const SEED_COORD_KEYS = new Set(
  ALL_SEEDS.map((s) => `${s.lat.toFixed(5)},${s.lng.toFixed(5)}`),
);

export function resolveListingTourDemoSeed(address: string): ListingTourDemoStopSeed | undefined {
  const key = normalizeAddressKey(address);
  if (!key) return undefined;
  const exact = SEED_BY_KEY.get(key);
  if (exact) return exact;
  const house = key.match(/^(\d+)\s+/);
  if (!house) return undefined;
  const n = house[1];
  for (const seed of ALL_SEEDS) {
    const sk = normalizeAddressKey(seed.address);
    if (sk.startsWith(`${n} `) && sk.slice(0, 28) === key.slice(0, 28)) return seed;
  }
  return undefined;
}

export function isLaOffshoreCoord(lat: number, lng: number): boolean {
  const ck = `${lat.toFixed(5)},${lng.toFixed(5)}`;
  if (SEED_COORD_KEYS.has(ck)) return false;
  return LA_WATER_BOXES.some(
    (b) => lat >= b.south && lat <= b.north && lng >= b.west && lng <= b.east,
  );
}

export function isRoutableListingTourCoord(
  lat: number,
  lng: number,
  regionId: string = LISTING_TOUR_DEMO_REGION_ID,
): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (Math.abs(lat) > 70 && Math.abs(lng) <= 55) return false;
  if (isLaOffshoreCoord(lat, lng)) return false;
  if (regionId === LISTING_TOUR_DEMO_REGION_ID && lng > -110) return false;
  return isStopInDemoRegion(lat, lng, regionId);
}

export type ListingTourStopLike = {
  address: string;
  lat?: number;
  lng?: number;
  geocoded?: boolean;
};

/** Pin demo listings to verified inland seeds; drop offshore junk. */
export function lockListingTourStop<T extends ListingTourStopLike>(stop: T): T {
  const seed = resolveListingTourDemoSeed(stop.address);
  if (seed) {
    return {
      ...stop,
      address: seed.address,
      lat: seed.lat,
      lng: seed.lng,
      geocoded: true,
    };
  }
  const { lat, lng } = stop;
  if (lat != null && lng != null && isRoutableListingTourCoord(lat, lng, LISTING_TOUR_DEMO_REGION_ID)) {
    return { ...stop, geocoded: true };
  }
  return { ...stop, lat: undefined, lng: undefined, geocoded: false };
}