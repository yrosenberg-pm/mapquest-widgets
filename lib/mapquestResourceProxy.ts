/** Map tiles/styles always load via `/api/mapquest/resource` (server holds MAPQUEST_API_KEY). */
export function mapQuestMapsProxyEnabled(): boolean {
  return true;
}

export function mapQuestMapsReady(_apiKey?: string | null): boolean {
  return mapQuestMapsProxyEnabled();
}

const MAPQUEST_HOST_PATTERNS = [
  /^www\.mapquestapi\.com$/i,
  /^mapquestapi\.com$/i,
  /^tiles\.mapquest\.com$/i,
  /^[a-z0-9-]+\.tiles\.mapquest\.com$/i,
  /^[a-z0-9-]+\.aws\.mapquest\.com$/i,
];

export function isMapQuestUpstreamResourceUrl(url: string): boolean {
  if (!url || url.startsWith('/api/mapquest/resource')) return false;
  try {
    const u = new URL(url, 'https://placeholder.local');
    if (u.protocol !== 'https:') return false;
    return MAPQUEST_HOST_PATTERNS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

export function stripMapQuestKeyFromUrl(url: string): string {
  const u = new URL(url);
  u.searchParams.delete('key');
  return u.toString();
}

export function mapQuestResourceProxyUrl(targetUrl: string, _clientApiKey?: string | null): string {
  const stripped = isMapQuestUpstreamResourceUrl(targetUrl)
    ? stripMapQuestKeyFromUrl(targetUrl)
    : targetUrl;
  const params = new URLSearchParams({ target: stripped });
  return `/api/mapquest/resource?${params.toString()}`;
}

export function assertMapQuestProxyTarget(target: string): URL {
  const u = new URL(target);
  if (u.protocol !== 'https:') {
    throw new Error('Only HTTPS MapQuest URLs are allowed');
  }
  if (!MAPQUEST_HOST_PATTERNS.some((re) => re.test(u.hostname))) {
    throw new Error('URL host is not an allowed MapQuest resource');
  }
  return u;
}