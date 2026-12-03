import { getFiveStopDemo } from '@/lib/demo/multiStopDemoStops';

export type GalleryRouteWaypoint = { lat: number; lng: number; label?: string };

/** Start → intermediates → end for Custom Route gallery builder */
export function customRouteGalleryWaypoints(demoRegionId: string): GalleryRouteWaypoint[] {
  const seeds = getFiveStopDemo(demoRegionId);
  if (seeds.length < 2) return [];
  return seeds.map((s) => ({
    lat: s.lat,
    lng: s.lng,
    label: s.address,
  }));
}