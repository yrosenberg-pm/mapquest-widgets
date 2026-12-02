export const US_MAP_CENTER = { lat: 39.8283, lng: -98.5795 };

/** Gallery Customize → Theme → Map basemap (forwarded to MapQuestMap in the widget gallery). */
export type DemoGalleryMapType = 'map' | 'dark' | 'satellite' | 'hybrid';

export type DemoMapProps = {
  apiKey?: string;
  defaultMapCenter?: { lat: number; lng: number };
  defaultMapZoom?: number;
  demoRegionId?: string;
  /** Set from gallery preferences; widgets pass through to MapQuestMap when not zoom-overridden. */
  mapType?: DemoGalleryMapType;
};

/** Map center when no route/selection coords exist yet. */
export function resolveMapCenter(
  primary?: { lat: number; lng: number } | null,
  demo?: { lat: number; lng: number } | null,
): { lat: number; lng: number } {
  if (primary) return primary;
  if (demo) return demo;
  return US_MAP_CENTER;
}
