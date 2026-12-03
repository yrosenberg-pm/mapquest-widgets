/** Map basemaps always load via `/api/mapquest/resource` — no client API key. */
export function getGalleryMapApiKey(): string {
  return '';
}

export function resolveMapWidgetApiKey(_apiKeyProp?: string | null): string {
  return '';
}