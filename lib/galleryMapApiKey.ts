import { mapQuestMapsProxyEnabled } from '@/lib/mapquestResourceProxy';

/**
 * API key for MapLibre basemaps in the hosted gallery.
 * When the resource proxy is on, returns empty so tiles/styles use MAPQUEST_API_KEY server-side.
 */
export function getGalleryMapApiKey(): string {
  if (mapQuestMapsProxyEnabled()) return '';
  return process.env.NEXT_PUBLIC_MAPQUEST_API_KEY?.trim() || '';
}

/**
 * Key passed to MapLibre + transformRequest. When the tile proxy is on, always use the
 * server key (empty client key) so a stale NEXT_PUBLIC_MAPQUEST_API_KEY in the bundle
 * cannot break basemaps after rotation.
 */
export function resolveMapWidgetApiKey(apiKeyProp?: string | null): string {
  if (mapQuestMapsProxyEnabled()) return '';
  const trimmed = apiKeyProp?.trim();
  if (trimmed && trimmed !== 'YOUR_MAPQUEST_API_KEY') return trimmed;
  return getGalleryMapApiKey();
}