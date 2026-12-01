import { getGalleryMapApiKey } from '@/lib/galleryMapApiKey';
import { resolveMapQuestVectorStyleUrl, type MapQuestVectorTheme } from '@/lib/mapquestMaplibreStyle';
import { mapQuestMapsReady } from '@/lib/mapquestResourceProxy';

const THEMES: MapQuestVectorTheme[] = ['light', 'dark'];

/** Warm HTTP cache for proxied MapQuest vector style JSON (speeds gallery widget switches). */
export function prefetchMapQuestVectorStyles(apiKey?: string | null): void {
  const key = (apiKey !== undefined ? apiKey : getGalleryMapApiKey()) ?? '';
  if (!mapQuestMapsReady(key)) return;
  if (typeof fetch === 'undefined') return;

  for (const theme of THEMES) {
    const url = resolveMapQuestVectorStyleUrl(key, theme);
    void fetch(url, { credentials: 'same-origin' }).catch(() => {
      /* ignore — MapLibre will retry */
    });
  }
}