import type { DemoRegion } from './demoRegions';

/** MapQuest searchahead / geocode: allow cross-border queries in North America. */
export const NORTH_AMERICA_SEARCH_COUNTRY_CODES = 'US,CA,MX';

/**
 * Demo regions carry a primary `countryCode`, but US/CA/MX embeds should not block
 * addresses in the other two countries (e.g. Vegas ↔ Canada/Mexico).
 */
export function searchCountryCodesForRegion(region: Pick<DemoRegion, 'countryCode'>): string | undefined {
  const primary = region.countryCode.trim().toUpperCase();
  if (primary === 'US' || primary === 'CA' || primary === 'MX') {
    return NORTH_AMERICA_SEARCH_COUNTRY_CODES;
  }
  return primary || undefined;
}