// app/api/mapquest/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { searchV2MatchesFilter } from '@/lib/mapquestPoiMatch';
import { guardMapQuestApi } from '@/lib/mapquestApiGuard';
import { getServerMapQuestApiKey } from '@/lib/mapquestServerKey';

/** Search v4 /place often returns [] for standard developer keys; v2 radius + mqap.ntpois returns POIs. Response normalized to v4-style `{ results }`. */
const SEARCH_V2_RADIUS = 'https://www.mapquestapi.com/search/v2/radius';
const SEARCH_V5_PREDICTION = 'https://www.mapquestapi.com/search/v5/prediction';
const SEARCH_V5_PLACE = 'https://www.mapquestapi.com/search/v5/place';

/**
 * Short-lived cache for the high-churn traffic endpoints. Per server instance;
 * stale entries are only served when MapQuest answers 429.
 */
const trafficProxyCache = new Map<string, { ts: number; data: unknown }>();
const TRAFFIC_PROXY_TTL_MS = 45_000;

const ENDPOINTS: Record<string, string> = {
  geocoding: 'https://www.mapquestapi.com/geocoding/v1/address',
  reverse: 'https://www.mapquestapi.com/geocoding/v1/reverse',
  searchahead: SEARCH_V5_PREDICTION,
  search: SEARCH_V2_RADIUS,
  directions: 'https://www.mapquestapi.com/directions/v2/route',
  routematrix: 'https://www.mapquestapi.com/directions/v2/routematrix',
  optimizedroute: 'https://www.mapquestapi.com/directions/v2/optimizedroute',
  traffic: 'https://www.mapquestapi.com/traffic/v2/incidents',
  trafficflow: 'https://www.mapquestapi.com/traffic/v2/flow',
  // Isoline API (v1): driving / walking / bicycling
  // NOTE: We also accept `endpoint=isoline` (see switch) and select the correct mode below.
  isoline: 'https://www.mapquestapi.com/isolines/v1/driving',
  isoline_driving: 'https://www.mapquestapi.com/isolines/v1/driving',
  isoline_walking: 'https://www.mapquestapi.com/isolines/v1/walking',
  isoline_bicycling: 'https://www.mapquestapi.com/isolines/v1/bicycling',
};

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3959;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function locationFromBoundingBoxParam(boundingBox: string | null): { lat: number; lng: number } | null {
  if (!boundingBox) return null;
  const parts = boundingBox.split(',').map((s) => parseFloat(s.trim()));
  if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
  const [south, west, north, east] = parts;
  return { lat: (south + north) / 2, lng: (west + east) / 2 };
}

function mapSearchV5PlaceResult(row: any, originLat: number, originLng: number): any {
  const coords = row.place?.geometry?.coordinates;
  let lat: number | undefined;
  let lng: number | undefined;
  if (Array.isArray(coords) && coords.length >= 2) {
    lng = Number(coords[0]);
    lat = Number(coords[1]);
  }
  const props = row.place?.properties || {};
  const sicArr = props.sic;
  let sic = '';
  let sicName = '';
  const sicNameExt = '';
  if (Array.isArray(sicArr) && sicArr.length > 0) {
    const s = sicArr[0];
    const id = String(s?.id || '');
    sic = id.replace(/^SIC:/i, '').replace(/^sic:/i, '');
    sicName = String(s?.name || '');
  }
  let distance: number | undefined;
  if (Number.isFinite(lat) && Number.isFinite(lng)) {
    distance = haversineMiles(originLat, originLng, lat!, lng!);
  }
  return {
    id: row.id,
    name: row.name || 'Unknown',
    sic,
    sicName,
    sicNameExt,
    displayString: row.displayString || row.name || 'Unknown',
    distance,
    place: row.place,
  };
}

async function fetchSearchV5Filtered(
  apiKey: string,
  lat: number,
  lng: number,
  radiusMiles: number,
  opts: { q: string | null; category: string | null; limit: number },
): Promise<any[]> {
  const radiusM = Math.min(Math.max(radiusMiles, 0.1), 75) * 1609.344;
  const qTrim = opts.q?.trim() || '';
  const catTrim = opts.category?.trim() || '';
  const sort = qTrim ? 'relevance' : 'distance';
  let url =
    `${SEARCH_V5_PLACE}?key=${apiKey}` +
    `&location=${lng},${lat}` +
    `&sort=${sort}` +
    `&limit=${Math.min(500, Math.max(1, opts.limit))}` +
    `&circle=${lng},${lat},${Math.round(radiusM)}`;
  if (qTrim) {
    url += `&q=${encodeURIComponent(qTrim)}`;
  } else if (catTrim) {
    url += `&category=${encodeURIComponent(catTrim)}`;
  }
  const response = await fetch(url);
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`MapQuest Search v5 place error: ${response.status} ${errorText}`);
  }
  const data = await response.json();
  const rows = Array.isArray(data.results) ? data.results : [];
  const mapped = rows.map((r: any) => mapSearchV5PlaceResult(r, lat, lng));
  mapped.sort((a: any, b: any) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
  return mapped.slice(0, opts.limit);
}

function mapSearchV2ResultToPlaceRow(sr: any): any {
  const f = sr.fields || {};
  const sp = sr.shapePoints;
  let lat = Number(f.lat ?? f.disp_lat);
  let lng = Number(f.lng ?? f.disp_lng);
  if (Array.isArray(sp) && sp.length >= 2) {
    lat = Number(sp[0]);
    lng = Number(sp[1]);
  }
  const name = f.name || sr.name || 'Unknown';
  const displayString = [name, f.address, f.city, f.state, f.postal_code].filter(Boolean).join(', ');
  let distance = typeof sr.distance === 'number' ? sr.distance : parseFloat(String(sr.distance));
  if (!Number.isFinite(distance)) distance = undefined;
  if (sr.distanceUnit === 'k' && Number.isFinite(distance)) {
    distance = distance * 0.621371;
  }
  return {
    id: f.mqap_id || f.id || sr.key,
    name,
    sic: String(f.group_sic_code || f.group_sic_code_ext || ''),
    sicName: String(f.group_sic_code_name || ''),
    sicNameExt: String(f.group_sic_code_name_ext || ''),
    displayString,
    distance,
    place: {
      type: 'Feature',
      geometry:
        Number.isFinite(lat) && Number.isFinite(lng)
          ? { type: 'Point', coordinates: [lng, lat] }
          : undefined,
      properties: {
        street: f.address,
        city: f.city,
        state: f.state,
        phone: f.phone,
        postalCode: f.postal_code,
      },
    },
  };
}

function filterAndNormalizeSearchV2(pool: any[], opts: { q: string | null; category: string | null; limit: number }) {
  const filtered = pool.filter((sr) => searchV2MatchesFilter(sr, opts.q, opts.category));
  const mapped = filtered.map(mapSearchV2ResultToPlaceRow);
  mapped.sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
  return mapped.slice(0, opts.limit);
}

/** Straight-line miles for one ntpois row (handles km unit). */
function rowDistanceMiles(sr: any): number {
  let d = typeof sr.distance === 'number' ? sr.distance : parseFloat(String(sr.distance));
  if (!Number.isFinite(d)) return 0;
  if (sr.distanceUnit === 'k') d *= 0.621371;
  return d;
}

function maxNtpoisPoolDistanceMiles(pool: any[]): number {
  let m = 0;
  for (const sr of pool) m = Math.max(m, rowDistanceMiles(sr));
  return m;
}

/**
 * v2 radius returns at most maxMatches POIs sorted by distance. In dense metros the closest N
 * are all within a few blocks, so important POIs farther out (e.g. a supermarket 2 mi away)
 * never appear. When we're category/text filtering and the disk is "full" but still short
 * relative to the requested radius, merge pools from cardinal offsets at ±radius miles.
 */
function needsNtpoisPoolExpansion(pool: any[], maxMatches: number, radiusMiles: number): boolean {
  if (pool.length < maxMatches) return false;
  return maxNtpoisPoolDistanceMiles(pool) < radiusMiles * 0.55;
}

function offsetOriginMiles(lat: number, lng: number, northMiles: number, eastMiles: number) {
  const dLat = northMiles / 69.0;
  const dLng = eastMiles / (69.0 * Math.cos((lat * Math.PI) / 180));
  return { lat: lat + dLat, lng: lng + dLng };
}

function ntpoisDedupeKey(sr: any): string {
  const f = sr.fields || {};
  const id = f.mqap_id || f.id || sr.key;
  if (id) return `id:${id}`;
  const sp = sr.shapePoints;
  if (Array.isArray(sp) && sp.length >= 2) return `sp:${sp[0]},${sp[1]}`;
  return `n:${f.name || sr.name || ''}|${f.lat}|${f.lng}`;
}

function dedupeNtpoisPools(pools: any[][]): any[] {
  const seen = new Set<string>();
  const out: any[] = [];
  for (const pool of pools) {
    for (const sr of pool) {
      const k = ntpoisDedupeKey(sr);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(sr);
    }
  }
  return out;
}

/** Recompute straight-line miles from the user's origin (merged multi-center pools keep each arm's own distance). */
function recalcNtpoisDistancesFromOrigin(pool: any[], originLat: number, originLng: number) {
  const R = 3959;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const haversineMi = (lat1: number, lng1: number, lat2: number, lng2: number) => {
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  };

  for (const sr of pool) {
    const f = sr.fields || {};
    const sp = sr.shapePoints;
    let lat = Number(f.lat ?? f.disp_lat);
    let lng = Number(f.lng ?? f.disp_lng);
    if (Array.isArray(sp) && sp.length >= 2) {
      lat = Number(sp[0]);
      lng = Number(sp[1]);
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    sr.distance = haversineMi(originLat, originLng, lat, lng);
    sr.distanceUnit = 'm';
  }
}

async function fetchNtpoisRadiusRaw(
  apiKey: string,
  lat: number,
  lng: number,
  radius: string,
  maxMatches: number,
): Promise<any[]> {
  const v2Url = `${SEARCH_V2_RADIUS}?key=${apiKey}&origin=${encodeURIComponent(`${lat},${lng}`)}&radius=${encodeURIComponent(radius)}&units=m&maxMatches=${maxMatches}&hostedData=mqap.ntpois&ambiguities=ignore`;
  const response = await fetch(v2Url);
  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`MapQuest Search v2 error: ${response.status} ${errorText}`);
  }
  const v2 = await response.json();
  return Array.isArray(v2.searchResults) ? v2.searchResults : [];
}

export async function GET(request: NextRequest) {
  const denied = guardMapQuestApi(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);

  const apiKey = getServerMapQuestApiKey();

  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured. Set MAPQUEST_API_KEY on the server.' }, { status: 500 });
  }

  const endpoint = searchParams.get('endpoint');

  if (!endpoint || !ENDPOINTS[endpoint]) {
    return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 });
  }

  try {
    let url: string;
    let options: RequestInit = { method: 'GET' };

    switch (endpoint) {
      case 'geocoding': {
        const location = searchParams.get('location');
        const maxResults = searchParams.get('maxResults') || '5';
        const boundingBox = searchParams.get('boundingBox');
        const countryCode = searchParams.get('countryCode');
        url = `${ENDPOINTS.geocoding}?key=${apiKey}&location=${encodeURIComponent(location || '')}&maxResults=${maxResults}`;
        if (boundingBox) {
          url += `&boundingBox=${encodeURIComponent(boundingBox)}`;
        }
        if (countryCode) {
          url += `&countryCode=${encodeURIComponent(countryCode)}`;
        }
        break;
      }

      case 'searchahead': {
        const q = searchParams.get('q');
        const limit = searchParams.get('limit') || '6';
        const countryCode = searchParams.get('countryCode');
        const boundingBox = searchParams.get('boundingBox');
        const loc = locationFromBoundingBoxParam(boundingBox);
        url = `${ENDPOINTS.searchahead}?key=${apiKey}&q=${encodeURIComponent(q || '')}&limit=${limit}`;
        if (countryCode) {
          url += `&countryCode=${encodeURIComponent(countryCode)}`;
        }
        if (loc) {
          url += `&location=${loc.lng},${loc.lat}`;
        }
        break;
      }

      case 'search': {
        const location = searchParams.get('location');
        const category = searchParams.get('category');
        const q = searchParams.get('q');
        const radius = searchParams.get('radius') || '5';
        const pageSizeRaw = searchParams.get('pageSize') || '10';
        const rawPool = searchParams.get('rawPool') === '1';
        const limitRequested = Math.max(1, parseInt(pageSizeRaw, 10) || (rawPool ? 2500 : 10));
        const limitForCategorySearch = Math.min(500, limitRequested);
        const limit = limitForCategorySearch;
        const [latStr, lngStr] = location?.split(',').map((s) => s.trim()) || ['', ''];
        const latNum = parseFloat(latStr);
        const lngNum = parseFloat(lngStr);
        if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
          return NextResponse.json({ error: 'Invalid location (expected lat,lng)' }, { status: 400 });
        }

        const radiusNum = Math.min(Math.max(parseFloat(radius) || 5, 0.1), 75);
        const maxMatches = Math.min(500, Math.max(rawPool ? 500 : limit * 50, 200));
        const radiusParam = String(radiusNum);
        const hasFilter =
          (category && category.trim() !== '') || (q && q.trim() !== '');

        if (!rawPool && hasFilter) {
          try {
            const v5Results = await fetchSearchV5Filtered(apiKey, latNum, lngNum, radiusNum, {
              q,
              category,
              limit,
            });
            console.log('[API] Search v5 place:', {
              lat: latNum,
              lng: lngNum,
              radiusMiles: radiusNum,
              limit,
              q,
              category,
              count: v5Results.length,
            });
            return NextResponse.json(
              { results: v5Results, pagination: { currentPage: 1 } },
              { headers: { 'Cache-Control': 'public, max-age=60' } },
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('[API] Search v5 failed, falling back to v2 ntpois:', msg);
          }
        }

        console.log('[API] Search v2 radius:', {
          lat: latNum,
          lng: lngNum,
          radiusMiles: radiusParam,
          maxMatches,
          limit,
          rawPool,
          category,
          q,
        });

        let pool: any[];
        try {
          pool = await fetchNtpoisRadiusRaw(apiKey, latNum, lngNum, radiusParam, maxMatches);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          console.error(msg);
          return NextResponse.json({ error: 'MapQuest search failed', details: msg }, { status: 502 });
        }

        const shouldExpand =
          (hasFilter || rawPool) && needsNtpoisPoolExpansion(pool, maxMatches, radiusNum);

        if (shouldExpand) {
          const r = radiusNum;
          const north = offsetOriginMiles(latNum, lngNum, r, 0);
          const south = offsetOriginMiles(latNum, lngNum, -r, 0);
          const east = offsetOriginMiles(latNum, lngNum, 0, r);
          const west = offsetOriginMiles(latNum, lngNum, 0, -r);
          try {
            const [n, s, e, w] = await Promise.all([
              fetchNtpoisRadiusRaw(apiKey, north.lat, north.lng, radiusParam, maxMatches),
              fetchNtpoisRadiusRaw(apiKey, south.lat, south.lng, radiusParam, maxMatches),
              fetchNtpoisRadiusRaw(apiKey, east.lat, east.lng, radiusParam, maxMatches),
              fetchNtpoisRadiusRaw(apiKey, west.lat, west.lng, radiusParam, maxMatches),
            ]);
            pool = dedupeNtpoisPools([pool, n, s, e, w]);
            console.log('[API] Search v2 expanded pool (cardinal offsets):', { merged: pool.length });
          } catch (err) {
            console.error('[API] Search v2 expansion failed', err);
          }
        }

        recalcNtpoisDistancesFromOrigin(pool, latNum, lngNum);

        if (rawPool) {
          const mapped = pool.map(mapSearchV2ResultToPlaceRow);
          mapped.sort((a, b) => (a.distance ?? 1e9) - (b.distance ?? 1e9));
          const maxOut = Math.min(4000, limitRequested);
          return NextResponse.json(
            { results: mapped.slice(0, maxOut), pagination: { currentPage: 1 } },
            { headers: { 'Cache-Control': 'public, max-age=60' } },
          );
        }

        const normalized = filterAndNormalizeSearchV2(pool, { q, category, limit });

        return NextResponse.json(
          {
            results: normalized,
            pagination: { currentPage: 1 },
          },
          {
            headers: { 'Cache-Control': 'public, max-age=60' },
          },
        );
      }

      case 'directions': {
        const from = searchParams.get('from');
        // Get all 'to' parameters for waypoints
        const allToParams = searchParams.getAll('to');
        const routeType = searchParams.get('routeType') || 'fastest';
        const avoids = searchParams.get('avoids');
        const useTraffic = searchParams.get('useTraffic');
        const timeType = searchParams.get('timeType');
        const dateTime = searchParams.get('dateTime');
        const type = searchParams.get('type'); // truck, etc.
        
        // Truck-specific parameters
        const vehicleHeight = searchParams.get('vehicleHeight');
        const vehicleWeight = searchParams.get('vehicleWeight');
        const vehicleLength = searchParams.get('vehicleLength');
        const vehicleWidth = searchParams.get('vehicleWidth');
        const vehicleAxles = searchParams.get('vehicleAxles');
        
        let directionsUrl = `${ENDPOINTS.directions}?key=${apiKey}&from=${from}&routeType=${routeType}&narrativeType=text&unit=m&fullShape=true`;
        
        // Add all waypoints as 'to' parameters
        allToParams.forEach(to => {
          directionsUrl += `&to=${to}`;
        });
        
        if (avoids) directionsUrl += `&avoids=${encodeURIComponent(avoids)}`;
        
        // Traffic and time-based routing
        if (useTraffic === 'true') {
          directionsUrl += '&doReverseGeocode=false&useTraffic=true';
        }
        if (timeType) {
          directionsUrl += `&timeType=${timeType}`;
        }
        if (dateTime) {
          directionsUrl += `&dateTime=${encodeURIComponent(dateTime)}`;
        }
        
        // Truck routing options
        if (type === 'truck') {
          directionsUrl += '&drivingStyle=2'; // Truck driving style
          if (vehicleHeight) directionsUrl += `&vehicleHeight=${vehicleHeight}`;
          if (vehicleWeight) directionsUrl += `&vehicleWeight=${vehicleWeight}`;
          if (vehicleLength) directionsUrl += `&vehicleLength=${vehicleLength}`;
          if (vehicleWidth) directionsUrl += `&vehicleWidth=${vehicleWidth}`;
          if (vehicleAxles) directionsUrl += `&vehicleAxles=${vehicleAxles}`;
        }
        
        url = directionsUrl;
        break;
      }

      case 'routematrix': {
        const locations = searchParams.get('locations')?.split('|') || [];
        const routeType = searchParams.get('routeType') || 'fastest';
        const allToAll = searchParams.get('allToAll') === 'true';
        const manyToOne = searchParams.get('manyToOne') === 'true';
        
        // Route matrix uses POST with JSON body
        url = `${ENDPOINTS.routematrix}?key=${apiKey}`;
        options = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locations: locations.map(loc => {
              const [lat, lng] = loc.split(',');
              return { latLng: { lat: parseFloat(lat), lng: parseFloat(lng) } };
            }),
            options: {
              routeType,
              allToAll,
              manyToOne,
              unit: 'm',
            },
          }),
        };
        break;
      }

      case 'optimizedroute': {
        const locationsParam = searchParams.get('locations') || '';
        const locations = locationsParam.split('|').filter(Boolean);
        
        console.log('[optimizedroute] Received locations:', locations.length);
        
        const requestBody = {
          locations: locations.map(loc => {
            const [lat, lng] = loc.split(',');
            return { latLng: { lat: parseFloat(lat), lng: parseFloat(lng) } };
          }),
          options: {
            routeType: 'fastest',
            unit: 'm',
            fullShape: true,
            shapeFormat: 'raw',
            generalize: 0,
            useTraffic: true,
          },
        };
        
        console.log('[optimizedroute] Request body:', JSON.stringify(requestBody, null, 2));
        
        url = `${ENDPOINTS.optimizedroute}?key=${apiKey}`;
        options = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(requestBody),
        };
        break;
      }

      case 'traffic': {
        const boundingBox = searchParams.get('boundingBox');
        url = `${ENDPOINTS.traffic}?key=${apiKey}&boundingBox=${boundingBox}&filters=incidents,construction`;
        break;
      }

      case 'trafficflow': {
        const mapLat = searchParams.get('mapLat');
        const mapLng = searchParams.get('mapLng');
        const mapWidth = searchParams.get('mapWidth') || '400';
        const mapHeight = searchParams.get('mapHeight') || mapWidth;
        const mapScale = searchParams.get('mapScale') || '108335';
        if (!mapLat || !mapLng) {
          return NextResponse.json({ error: 'mapLat and mapLng are required' }, { status: 400 });
        }
        url =
          `${ENDPOINTS.trafficflow}?key=${apiKey}` +
          `&outFormat=json&projection=merc` +
          `&mapLat=${encodeURIComponent(mapLat)}` +
          `&mapLng=${encodeURIComponent(mapLng)}` +
          `&mapWidth=${encodeURIComponent(mapWidth)}` +
          `&mapHeight=${encodeURIComponent(mapHeight)}` +
          `&mapScale=${encodeURIComponent(mapScale)}` +
          `&minSeverity=green&maxLines=1000`;
        break;
      }

      case 'isoline': {
        const origin = searchParams.get('origin'); // "lat,lng"
        const timeMinutes = searchParams.get('timeMinutes') || searchParams.get('time') || searchParams.get('contour') || searchParams.get('contours');
        const mode = (searchParams.get('mode') || 'driving').toLowerCase(); // driving|walking|bicycling
        const generalize = searchParams.get('generalize') || '0';

        const isolineEndpoint =
          mode === 'walking'
            ? ENDPOINTS.isoline_walking
            : mode === 'bicycling' || mode === 'bicycle' || mode === 'bike'
              ? ENDPOINTS.isoline_bicycling
              : ENDPOINTS.isoline_driving;

        // Note: MapQuest Isoline API supports `origin` and `contours` (minutes) for time-based isolines.
        // We keep this proxy permissive and pass through common parameters.
        url = `${isolineEndpoint}?key=${apiKey}`
          + `&origin=${encodeURIComponent(origin || '')}`
          + (timeMinutes ? `&contours=${encodeURIComponent(timeMinutes)}` : '')
          + `&generalize=${encodeURIComponent(generalize)}`
          + `&polygons=true`;
        break;
      }

      default:
        return NextResponse.json({ error: 'Unknown endpoint' }, { status: 400 });
    }

    // Traffic endpoints are hit on every pan/zoom and MapQuest rate-limits
    // them (429), so serve from a short in-memory cache and fall back to
    // stale data when rate-limited instead of failing the widget.
    const cacheable = endpoint === 'traffic' || endpoint === 'trafficflow';
    if (cacheable) {
      const hit = trafficProxyCache.get(url);
      if (hit && Date.now() - hit.ts < TRAFFIC_PROXY_TTL_MS) {
        return NextResponse.json(hit.data, {
          headers: { 'Cache-Control': 'public, max-age=30', 'X-Proxy-Cache': 'HIT' },
        });
      }
    }

    const response = await fetch(url, options);
    
    if (!response.ok) {
      if (cacheable && response.status === 429) {
        const stale = trafficProxyCache.get(url);
        if (stale) {
          return NextResponse.json(stale.data, {
            headers: { 'Cache-Control': 'public, max-age=15', 'X-Proxy-Cache': 'STALE' },
          });
        }
      }
      const errorText = await response.text();
      console.error(`MapQuest API error: ${response.status}`, errorText);
      console.error(`[API] Failed URL: ${url}`);
      return NextResponse.json(
        { error: 'MapQuest API request failed', details: errorText },
        { status: response.status }
      );
    }

    const data = await response.json();
    if (cacheable) {
      trafficProxyCache.set(url, { ts: Date.now(), data });
      if (trafficProxyCache.size > 300) {
        const byAge = [...trafficProxyCache.entries()].sort((a, b) => a[1].ts - b[1].ts);
        for (const [k] of byAge.slice(0, 100)) trafficProxyCache.delete(k);
      }
    }

    // Log optimizedroute responses for debugging
    if (endpoint === 'optimizedroute') {
      console.log('[API] Optimizedroute response:', {
        hasRoute: !!data.route,
        locationSequence: data.route?.locationSequence,
        distance: data.route?.distance,
        time: data.route?.time,
        info: data.info,
      });
    }
    
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, max-age=60', // Cache for 1 minute
      },
    });
    
  } catch (error) {
    console.error('Proxy error:', error);
    return NextResponse.json(
      { error: 'Failed to proxy request', details: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

/** Truck routing v2 — POST JSON `{ locations: string[], options }` with address strings only. */
async function handleTruckRoutePost(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const denied = guardMapQuestApi(request);
  if (denied) return denied;

  const apiKey = getServerMapQuestApiKey();

  if (!apiKey) {
    return NextResponse.json({ error: 'API key not configured' }, { status: 500 });
  }

  let body: { optimized?: boolean; locations?: string[]; options?: Record<string, unknown> };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const locations = Array.isArray(body.locations)
    ? body.locations.filter((loc): loc is string => typeof loc === 'string' && loc.trim() !== '')
    : [];

  if (locations.length < 2) {
    return NextResponse.json({ error: 'At least two location strings are required' }, { status: 400 });
  }

  const optimized = body.optimized === true;
  const mqPath = optimized ? ENDPOINTS.optimizedroute : ENDPOINTS.directions;
  const url = `${mqPath}?key=${apiKey}`;
  const requestBody = {
    locations,
    options: body.options ?? {},
  };

  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(requestBody),
  });

  if (!response.ok) {
    const errorText = await response.text();
    console.error(`MapQuest truck route error: ${response.status}`, errorText);
    return NextResponse.json(
      { error: 'MapQuest API request failed', details: errorText },
      { status: response.status },
    );
  }

  const data = await response.json();
  return NextResponse.json(data, {
    headers: { 'Cache-Control': 'no-store' },
  });
}

// Also support POST for widgets that need it
export async function POST(request: NextRequest) {
  const denied = guardMapQuestApi(request);
  if (denied) return denied;

  const { searchParams } = new URL(request.url);
  const endpoint = searchParams.get('endpoint');

  if (endpoint === 'truck-route') {
    try {
      return await handleTruckRoutePost(request);
    } catch (error) {
      console.error('Truck route proxy error:', error);
      return NextResponse.json(
        { error: 'Failed to proxy truck route request', details: error instanceof Error ? error.message : 'Unknown error' },
        { status: 500 },
      );
    }
  }

  if (endpoint === 'directions') {
    try {
      const apiKey = getServerMapQuestApiKey();
      if (!apiKey) {
        return NextResponse.json({ error: 'API key not configured' }, { status: 500 });
      }
      const body = await request.json();
      const url = `${ENDPOINTS.directions}?key=${apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      return NextResponse.json(data, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('Directions POST proxy error:', error);
      return NextResponse.json(
        { error: 'Failed to proxy directions request', details: error instanceof Error ? error.message : 'Unknown error' },
        { status: 500 },
      );
    }
  }

  if (endpoint === 'routematrix') {
    try {
      const apiKey = getServerMapQuestApiKey();
      if (!apiKey) {
        return NextResponse.json({ error: 'API key not configured' }, { status: 500 });
      }
      const body = await request.json();
      const url = `${ENDPOINTS.routematrix}?key=${apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      return NextResponse.json(data, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('Route matrix proxy error:', error);
      return NextResponse.json(
        { error: 'Failed to proxy route matrix request', details: error instanceof Error ? error.message : 'Unknown error' },
        { status: 500 },
      );
    }
  }

  if (endpoint === 'fleet-optimized-route') {
    try {
      const apiKey = getServerMapQuestApiKey();
      if (!apiKey) {
        return NextResponse.json({ error: 'API key not configured' }, { status: 500 });
      }
      const body = await request.json();
      const url = `${ENDPOINTS.optimizedroute}?key=${apiKey}`;
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      return NextResponse.json(data, { status: response.status, headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
      console.error('Fleet optimized route proxy error:', error);
      return NextResponse.json(
        { error: 'Failed to proxy fleet optimized route request', details: error instanceof Error ? error.message : 'Unknown error' },
        { status: 500 },
      );
    }
  }

  return GET(request);
}