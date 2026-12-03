import { isStopInDemoRegion } from './demoRegionBounds';

/** LA weekend open-house demo — coords verified vs MapQuest geocoding (in-city, not offshore). */
export type ListingTourDemoStopSeed = {
  address: string;
  lat: number;
  lng: number;
};

export type ListingTourDemoDaySeed = {
  stops: ListingTourDemoStopSeed[];
};

const LA_REGION_ID = 'los-angeles';

function assertInLaMetro(seed: ListingTourDemoStopSeed) {
  if (!isStopInDemoRegion(seed.lat, seed.lng, LA_REGION_ID)) {
    throw new Error(`[listingTourDemo] Stop outside LA metro: ${seed.address} (${seed.lat}, ${seed.lng})`);
  }
}

/** Friday – central / east LA */
const FRIDAY_STOPS: ListingTourDemoStopSeed[] = [
  { address: '2800 E Observatory Rd, Los Angeles, CA 90027', lat: 34.1184, lng: -118.3004 },
  { address: '6333 W 3rd St, Los Angeles, CA 90036', lat: 34.0716, lng: -118.3577 },
  { address: '6925 Hollywood Blvd, Los Angeles, CA 90028', lat: 34.102, lng: -118.3407 },
  { address: '751 Echo Park Ave, Los Angeles, CA 90026', lat: 34.0787, lng: -118.2606 },
  { address: '111 S Grand Ave, Los Angeles, CA 90012', lat: 34.0553, lng: -118.2499 },
];

/** Saturday – San Gabriel Valley (avoids beach geocodes drifting offshore). */
const SATURDAY_STOPS: ListingTourDemoStopSeed[] = [
  { address: '100 Garfield Ave, Pasadena, CA 91101', lat: 34.1459, lng: -118.1226 },
  { address: '100 W Broadway, Glendale, CA 91210', lat: 34.1469, lng: -118.2551 },
  { address: '150 E Olive Ave, Burbank, CA 91502', lat: 34.1808, lng: -118.309 },
];

/** Sunday – west side (inland corridors, not Pacific shoreline). */
const SUNDAY_STOPS: ListingTourDemoStopSeed[] = [
  { address: '10920 Lindbrook Dr, Los Angeles, CA 90024', lat: 34.0585, lng: -118.4449 },
  { address: '9300 Culver Blvd, Culver City, CA 90232', lat: 34.0259, lng: -118.3964 },
  { address: '3600 W 6th St, Los Angeles, CA 90020', lat: 34.0634, lng: -118.3009 },
  { address: '9641 Sunset Blvd, Beverly Hills, CA 90210', lat: 34.0912, lng: -118.4065 },
];

export const LISTING_TOUR_DEMO_DAY_SEEDS: ListingTourDemoDaySeed[] = [
  { stops: FRIDAY_STOPS },
  { stops: SATURDAY_STOPS },
  { stops: SUNDAY_STOPS },
];

for (const day of LISTING_TOUR_DEMO_DAY_SEEDS) {
  for (const stop of day.stops) assertInLaMetro(stop);
}