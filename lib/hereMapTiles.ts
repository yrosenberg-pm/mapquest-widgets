/** Proxied HERE map tiles (server holds HERE_API_KEY). */

export const HERE_DEM_TILE_MAX_ZOOM = 14;

export function hereDemRasterDemTileTemplate(): string {
  const base =
    typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : '';
  return `${base}/api/here/map-tile?z={z}&x={x}&y={y}&style=dem`;
}