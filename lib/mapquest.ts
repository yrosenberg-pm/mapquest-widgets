import { getMultiStopDirectionsViaHere } from './hereMultiStopDirections';

const API_BASE = '/api/mapquest';

function buildUrl(query: string | URLSearchParams): string {
  const qs = query instanceof URLSearchParams ? query.toString() : query;
  return `${API_BASE}?${qs}`;
}

/** Optional bias for geocode/autocomplete (set from demo region in gallery). */
export type SearchContext = {
  countryCode?: string;
  near?: { lat: number; lng: number };
};

let _searchContext: SearchContext = {};

export function setSearchContext(ctx: SearchContext | null) {
  _searchContext = ctx ?? {};
}

export function getSearchContext(): SearchContext {
  return _searchContext;
}

function applySearchContext(params: URLSearchParams, overrides?: SearchContext) {
  const ctx = { ..._searchContext, ...overrides };
  if (ctx.countryCode) {
    const codes = ctx.countryCode
      .split(',')
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean)
      .join(',');
    if (codes) params.set('countryCode', codes);
  }
  if (ctx.near) {
    const pad = 0.35;
    const south = ctx.near.lat - pad;
    const north = ctx.near.lat + pad;
    const west = ctx.near.lng - pad;
    const east = ctx.near.lng + pad;
    params.set('boundingBox', `${south},${west},${north},${east}`);
  }
}

interface Location {
  lat: number;
  lng: number;
}

interface GeocodedLocation {
  street: string;
  adminArea5: string; // city
  adminArea3: string; // state
  adminArea1: string; // country
  postalCode: string;
  latLng: { lat: number; lng: number };
  displayLatLng: { lat: number; lng: number };
  lat: number;
  lng: number;
}

// ============ GEOCODING ============

export async function geocode(
  query: string,
  maxResults: number = 5,
  context?: SearchContext,
): Promise<GeocodedLocation | null> {
  const locations = await geocodeLocations(query, maxResults, context);
  const loc = locations[0];
  if (!loc) return null;
  return {
    ...loc,
    lat: loc.latLng?.lat || loc.displayLatLng?.lat,
    lng: loc.latLng?.lng || loc.displayLatLng?.lng,
  };
}

export async function geocodeLocations(
  query: string,
  maxResults: number = 5,
  context?: SearchContext,
): Promise<any[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'geocoding',
      location: query,
      maxResults: String(maxResults),
    });
    applySearchContext(params, context);
    const res = await fetch(buildUrl(params));
    if (!res.ok) return [];
    const data = await res.json();
    return data.results?.[0]?.locations || [];
  } catch (err) {
    console.error('Geocoding failed:', err);
    return [];
  }
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  context?: SearchContext,
): Promise<GeocodedLocation | null> {
  try {
    const params = new URLSearchParams({
      endpoint: 'geocoding',
      location: `${lat},${lng}`,
      maxResults: '1',
    });
    applySearchContext(params, context);
    const res = await fetch(buildUrl(params));
    if (!res.ok) return null;
    const data = await res.json();
    const loc = data.results?.[0]?.locations?.[0];
    if (!loc) return null;
    return {
      ...loc,
      lat: loc.latLng?.lat || lat,
      lng: loc.latLng?.lng || lng,
    };
  } catch (err) {
    console.error('Reverse geocoding failed:', err);
    return null;
  }
}

// ============ ISOLINES ============

export type IsolineMode = 'driving' | 'walking' | 'bicycling';

export interface IsolineResultPolygon {
  coordinates: { lat: number; lng: number }[];
}

// Returns one or more polygons (some responses can include multiple).
export async function getIsoline(
  origin: { lat: number; lng: number },
  timeMinutes: number,
  mode: IsolineMode = 'driving'
): Promise<IsolineResultPolygon[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'isoline',
      origin: `${origin.lat},${origin.lng}`,
      timeMinutes: String(timeMinutes),
      mode,
    });

    const res = await fetch(buildUrl(params));
    if (!res.ok) {
      const errorText = await res.text().catch(() => '');
      console.error('Isoline API error:', res.status, res.statusText, errorText);
      return [];
    }
    const data = await res.json();

    // The Isoline API response shape can vary; try the most common locations for polygons.
    const polygons =
      data?.results?.[0]?.polygons ||
      data?.polygons ||
      data?.result?.polygons ||
      [];

    if (!Array.isArray(polygons) || polygons.length === 0) return [];

    const out: IsolineResultPolygon[] = [];
    for (const p of polygons) {
      const latLngs =
        p?.latLngs ||
        p?.latLngCollection ||
        p?.latLng ||
        p?.shape ||
        [];

      if (!Array.isArray(latLngs) || latLngs.length < 3) continue;

      const coords: { lat: number; lng: number }[] = [];
      for (const pt of latLngs) {
        const lat = typeof pt?.lat === 'number' ? pt.lat : (typeof pt?.latitude === 'number' ? pt.latitude : undefined);
        const lng = typeof pt?.lng === 'number' ? pt.lng : (typeof pt?.lon === 'number' ? pt.lon : (typeof pt?.longitude === 'number' ? pt.longitude : undefined));
        if (typeof lat === 'number' && typeof lng === 'number') coords.push({ lat, lng });
      }

      if (coords.length >= 3) out.push({ coordinates: coords });
    }

    return out;
  } catch (err) {
    console.error('Isoline request failed:', err);
    return [];
  }
}

// ============ SEARCH AHEAD (Autocomplete) ============

interface SearchAheadResult {
  name: string;
  displayString: string;
  place?: {
    geometry?: {
      coordinates?: [number, number]; // [lng, lat]
    };
    properties?: {
      street?: string;
      city?: string;
      stateCode?: string;
      postalCode?: string;
    };
  };
}

export async function searchAhead(
  query: string,
  limit: number = 6,
  context?: SearchContext,
): Promise<SearchAheadResult[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'searchahead',
      q: query,
      limit: String(limit),
    });
    applySearchContext(params, context);
    const url = buildUrl(params);
    const res = await fetch(url);
    
    if (!res.ok) {
      const errorText = await res.text();
      console.error('Search ahead API error:', res.status, res.statusText, errorText);
      return [];
    }
    
    const data = await res.json();
    
    // MapQuest Search API v5 prediction returns data in 'results' array
    // Each result has: name, displayString, place (with geometry and properties)
    if (data.results && Array.isArray(data.results)) {
      return data.results.map((item: any) => {
        // Extract coordinates from place.geometry.coordinates [lng, lat]
        const coords = item.place?.geometry?.coordinates;
        return {
          name: item.name || item.displayString || '',
          displayString: item.displayString || item.name || '',
          place: item.place || undefined,
          // Add direct access to coordinates for easier use
          lat: coords ? coords[1] : undefined, // latitude is second
          lng: coords ? coords[0] : undefined, // longitude is first
          // Add properties for easier access
          street: item.place?.properties?.street,
          city: item.place?.properties?.city,
          state: item.place?.properties?.state || item.place?.properties?.stateCode,
          postalCode: item.place?.properties?.postalCode,
          country: item.place?.properties?.country,
        };
      });
    }
    
    // Fallback for other formats
    if (Array.isArray(data)) {
      return data;
    }
    
    if (data.predictions && Array.isArray(data.predictions)) {
      return data.predictions;
    }
    
    // Check for error in response
    if (data.error) {
      console.error('API returned error:', data.error);
      return [];
    }
    
    return [];
  } catch (err) {
    console.error('Search ahead failed:', err);
    return [];
  }
}

function geocodeLocationsToSearchAheadRows(locations: any[]): SearchAheadResult[] {
  return locations
    .map((loc) => {
      const lat = loc.latLng?.lat ?? loc.displayLatLng?.lat;
      const lng = loc.latLng?.lng ?? loc.displayLatLng?.lng;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
      const displayString =
        [loc.street, loc.adminArea5, loc.adminArea3, loc.postalCode, loc.adminArea1].filter(Boolean).join(', ') ||
        loc.street ||
        '';
      return {
        name: loc.street || displayString,
        displayString,
        lat,
        lng,
        street: loc.street,
        city: loc.adminArea5,
        state: loc.adminArea3,
        postalCode: loc.postalCode,
        country: loc.adminArea1,
      } as SearchAheadResult;
    })
    .filter((row): row is SearchAheadResult => row != null);
}

/** Autocomplete with geocode fallback when prediction returns no rows (e.g. abbrevs like “Wy”). */
export async function searchAheadOrGeocode(
  query: string,
  limit: number = 6,
  context?: SearchContext,
): Promise<SearchAheadResult[]> {
  const ahead = await searchAhead(query, limit, context);
  if (ahead.length > 0) return ahead;
  const locations = await geocodeLocations(query, limit, context);
  return geocodeLocationsToSearchAheadRows(locations);
}

// ============ PLACE SEARCH ============

interface PlaceSearchResult {
  name: string;
  displayString?: string;
  distance?: number;
  /** MapQuest group SIC (present on rawPool / ntpois rows). */
  sic?: string;
  sicName?: string;
  sicNameExt?: string;
  place?: {
    geometry?: {
      coordinates?: [number, number];
    };
    properties?: {
      street?: string;
      city?: string;
      phone?: string;
    };
  };
}

export async function searchPlaces(
  lat: number,
  lng: number,
  category: string,
  radiusMiles: number = 5,
  maxResults: number = 10
): Promise<PlaceSearchResult[]> {
  try {
    // Handle multi-search queries (e.g., "multi:bus stop,sic:411101,subway station")
    // This searches for multiple terms and combines results
    // Terms starting with "sic:" are treated as SIC code searches, others as text searches
    if (category.startsWith('multi:')) {
      const searchTerms = category.substring(6).split(',').map(t => t.trim());
      console.log(`[searchPlaces] Multi-search for terms: ${searchTerms.join(', ')}`);
      
      // Search for each term in parallel
      // If term starts with "sic:", use it as-is, otherwise treat as text query
      const searchPromises = searchTerms.map((term) => {
        const searchCategory = term.startsWith('sic:')
          ? term
          : term.startsWith('q:')
            ? term
            : `q:${term}`;
        return searchPlacesSingle(lat, lng, searchCategory, radiusMiles, Math.ceil(maxResults / searchTerms.length) + 5);
      });
      
      const allResults = await Promise.all(searchPromises);
      
      // Combine and deduplicate results by name + coordinates
      const seen = new Set<string>();
      const combinedResults: PlaceSearchResult[] = [];
      
      for (const results of allResults) {
        for (const result of results) {
          const key = `${result.name}-${result.place?.geometry?.coordinates?.join(',')}`;
          if (!seen.has(key)) {
            seen.add(key);
            combinedResults.push(result);
          }
        }
      }
      
      // Sort by distance and limit results
      combinedResults.sort((a, b) => (a.distance || 999) - (b.distance || 999));
      console.log(`[searchPlaces] Multi-search found ${combinedResults.length} unique results`);
      return combinedResults.slice(0, maxResults);
    }
    
    // Single search
    return searchPlacesSingle(lat, lng, category, radiusMiles, maxResults);
  } catch (err) {
    console.error('Place search failed:', err);
    return [];
  }
}

/**
 * One merged ntpois pool (optional cardinal expansion) for Neighborhood Score.
 * Client filters by category with matchesMqCategoryFromNormalized — avoids dozens of MapQuest round-trips.
 */
export async function fetchNtpoisPlacePool(
  lat: number,
  lng: number,
  radiusMiles: number,
  maxPlaces: number = 2500,
): Promise<PlaceSearchResult[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'search',
      location: `${lat},${lng}`,
      radius: radiusMiles.toString(),
      pageSize: String(Math.min(4000, Math.max(500, maxPlaces))),
      rawPool: '1',
    });

    const res = await fetch(buildUrl(params));
    if (!res.ok) {
      const errorText = await res.text();
      console.error('Place pool API error:', res.status, errorText);
      return [];
    }
    const data = await res.json();
    const results: any[] = Array.isArray(data.results) ? data.results : [];
    return results.map((item: any) => ({
      name: item.name || item.displayString || 'Unknown',
      displayString: item.displayString || item.name,
      distance: item.distance,
      sic: item.sic,
      sicName: item.sicName,
      sicNameExt: item.sicNameExt,
      place: item.place,
    }));
  } catch (err) {
    console.error('fetchNtpoisPlacePool failed:', err);
    return [];
  }
}

async function searchPlacesSingle(
  lat: number,
  lng: number,
  category: string,
  radiusMiles: number,
  maxResults: number
): Promise<PlaceSearchResult[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'search',
      location: `${lat},${lng}`,
      pageSize: maxResults.toString(),
      radius: radiusMiles.toString(),
    });

    if (category.startsWith('q:')) {
      params.append('q', category.substring(2));
    } else {
      params.append('category', category);
    }

    console.log(
      `[searchPlaces] Requesting: ${category.startsWith('q:') ? 'q=' + category.substring(2) : 'category=' + category}, location=${lat},${lng}, radius=${radiusMiles}mi`
    );

    const res = await fetch(buildUrl(params));
    if (!res.ok) {
      const errorText = await res.text();
      console.error('Place search API error:', res.status, res.statusText, errorText);
      return [];
    }
    const data = await res.json();
    const results: any[] = Array.isArray(data.results) ? data.results : [];

    console.log(`[searchPlaces] Category: ${category}, Found ${results.length} results (after proxy filter)`);

    return results.map((item: any) => ({
      name: item.name || item.displayString || 'Unknown',
      displayString: item.displayString || item.name,
      distance: item.distance,
      sic: item.sic,
      sicName: item.sicName,
      sicNameExt: item.sicNameExt,
      place: item.place,
    }));
  } catch (err) {
    console.error('Place search failed:', err);
    return [];
  }
}

// ============ DIRECTIONS ============

export interface DirectionsResult {
  distance: number;
  /** Drive time in minutes. */
  time: number;
  fuelUsed?: number;
  hasTolls?: boolean;
  hasHighway?: boolean;
  legs?: any[];
  steps?: any[];
  shapePoints?: { lat: number; lng: number }[];
  /** Indices into the route shape (one per maneuver); used to split the polyline by turn. */
  maneuverIndexes?: number[];
  /** Shape point indices marking the start of each leg (MapQuest `shape.legIndexes`). */
  legIndexes?: number[];
  /** MapQuest route.time in seconds. */
  timeSeconds?: number;
  /** Traffic-adjusted drive time in seconds (MapQuest route.realTime). */
  realTimeSeconds?: number;
}

export interface GetDirectionsOptions {
  /** When true, asks MapQuest to try to avoid toll roads (`avoids=Toll Road`). */
  avoidTolls?: boolean;
  /** When true, asks MapQuest to try to avoid limited-access highways (`avoids=Limited Access`). */
  avoidHighways?: boolean;
}

function mapQuestAvoidsParam(options?: GetDirectionsOptions): string | undefined {
  const avoids: string[] = [];
  if (options?.avoidTolls) avoids.push('Toll Road');
  if (options?.avoidHighways) avoids.push('Limited Access');
  return avoids.length > 0 ? avoids.join(',') : undefined;
}

export async function getDirections(
  from: string,
  to: string,
  routeType: 'fastest' | 'shortest' | 'pedestrian' | 'bicycle' = 'fastest',
  departureTime?: Date | 'now',
  options?: GetDirectionsOptions
): Promise<DirectionsResult | null> {
  try {
    const params = new URLSearchParams({
      endpoint: 'directions',
      from,
      to,
      routeType,
      useTraffic: 'true', // Enable real-time traffic
      fullShape: 'true',
    });

    const avoids = mapQuestAvoidsParam(options);
    if (avoids) params.set('avoids', avoids);
    
    // Add departure time for traffic predictions
    if (departureTime && departureTime !== 'now') {
      params.set('timeType', '1'); // 1 = departure time
      // Format: MM/DD/YYYY HH:MM:SS
      const dt = departureTime;
      const dateStr = `${(dt.getMonth() + 1).toString().padStart(2, '0')}/${dt.getDate().toString().padStart(2, '0')}/${dt.getFullYear()} ${dt.getHours().toString().padStart(2, '0')}:${dt.getMinutes().toString().padStart(2, '0')}:00`;
      params.set('dateTime', dateStr);
    }
    
    const res = await fetch(buildUrl(params));
    if (!res.ok) {
      console.error('Directions API error:', res.status);
      return null;
    }
    
    const data = await res.json();
    const route = data.route;
    
    if (!route || (route as any).routeError) {
      console.error('Route error:', (route as any)?.routeError?.message || 'Could not calculate route');
      return null;
    }
    
    // Parse flat shapePoints array [lat, lng, lat, lng, ...] into coordinate objects
    let shapePoints: { lat: number; lng: number }[] | undefined;
    const rawShape = route.shape?.shapePoints;
    if (Array.isArray(rawShape) && rawShape.length >= 2) {
      shapePoints = [];
      for (let i = 0; i < rawShape.length - 1; i += 2) {
        shapePoints.push({ lat: rawShape[i], lng: rawShape[i + 1] });
      }
    }

    const maneuverIndexesRaw = route.shape?.maneuverIndexes;
    const maneuverIndexes = Array.isArray(maneuverIndexesRaw)
      ? maneuverIndexesRaw.map((n: unknown) => Number(n)).filter((n) => Number.isFinite(n))
      : undefined;

    return {
      distance: route.distance,
      time: route.time / 60, // Convert seconds to minutes
      fuelUsed: route.fuelUsed,
      hasTolls: route.hasTollRoad,
      hasHighway: route.hasHighway,
      legs: route.legs || [],
      steps: route.legs?.[0]?.maneuvers || [],
      shapePoints,
      maneuverIndexes:
        maneuverIndexes && maneuverIndexes.length > 0 ? maneuverIndexes : undefined,
      timeSeconds: Number.isFinite(Number(route.time)) ? Number(route.time) : undefined,
      realTimeSeconds: Number.isFinite(Number(route.realTime)) ? Number(route.realTime) : undefined,
    };
  } catch (err) {
    console.error('getDirections failed:', err);
    return null;
  }
}

function parseRouteShapePoints(route: { shape?: { shapePoints?: unknown } }): { lat: number; lng: number }[] | undefined {
  const rawShape = route.shape?.shapePoints;
  if (!Array.isArray(rawShape) || rawShape.length < 2) return undefined;
  const shapePoints: { lat: number; lng: number }[] = [];
  for (let i = 0; i < rawShape.length - 1; i += 2) {
    shapePoints.push({ lat: rawShape[i] as number, lng: rawShape[i + 1] as number });
  }
  return shapePoints;
}

/** Single directions request for an ordered list of stops (replaces N−1 pairwise calls). */
export async function getMultiStopDirections(
  locations: Location[],
  routeType: 'fastest' | 'shortest' = 'fastest',
  departureTime?: Date | 'now',
  options?: GetDirectionsOptions,
): Promise<DirectionsResult | null> {
  if (locations.length < 2) return null;
  try {
    const params = new URLSearchParams({
      endpoint: 'directions',
      from: `${locations[0].lat},${locations[0].lng}`,
      routeType,
      useTraffic: 'true',
      fullShape: 'true',
    });
    for (let i = 1; i < locations.length; i++) {
      params.append('to', `${locations[i].lat},${locations[i].lng}`);
    }
    const avoids = mapQuestAvoidsParam(options);
    if (avoids) params.set('avoids', avoids);
    if (departureTime && departureTime !== 'now') {
      params.set('timeType', '1');
      const dt = departureTime;
      const dateStr = `${(dt.getMonth() + 1).toString().padStart(2, '0')}/${dt.getDate().toString().padStart(2, '0')}/${dt.getFullYear()} ${dt.getHours().toString().padStart(2, '0')}:${dt.getMinutes().toString().padStart(2, '0')}:00`;
      params.set('dateTime', dateStr);
    }

    const res = await fetch(buildUrl(params));
    if (!res.ok) {
      console.warn('Multi-stop directions API error:', res.status, '— trying HERE');
      const hereResult = await getMultiStopDirectionsViaHere(locations, departureTime);
      if (!hereResult) return null;
      return {
        distance: hereResult.distance,
        time: hereResult.time,
        legs: hereResult.legs,
        steps: [],
        shapePoints: hereResult.shapePoints,
      };
    }

    const data = await res.json();
    const route = data.route;
    if (!route || (route as { routeError?: unknown }).routeError) {
      const mqError = (route as { routeError?: { errorCode?: number; message?: string } })?.routeError;
      console.warn(
        'Multi-stop MapQuest route failed, trying HERE:',
        mqError?.message || mqError?.errorCode || 'Could not calculate route',
      );
      const hereResult = await getMultiStopDirectionsViaHere(locations, departureTime);
      if (!hereResult) return null;
      return {
        distance: hereResult.distance,
        time: hereResult.time,
        legs: hereResult.legs,
        steps: [],
        shapePoints: hereResult.shapePoints,
      };
    }

    const maneuverIndexesRaw = route.shape?.maneuverIndexes;
    const maneuverIndexes = Array.isArray(maneuverIndexesRaw)
      ? maneuverIndexesRaw.map((n: unknown) => Number(n)).filter((n) => Number.isFinite(n))
      : undefined;
    const legIndexesRaw = route.shape?.legIndexes;
    const legIndexes = Array.isArray(legIndexesRaw)
      ? legIndexesRaw.map((n: unknown) => Number(n)).filter((n) => Number.isFinite(n))
      : undefined;

    return {
      distance: route.distance,
      time: route.time / 60,
      fuelUsed: route.fuelUsed,
      hasTolls: route.hasTollRoad,
      hasHighway: route.hasHighway,
      legs: route.legs || [],
      steps: route.legs?.[0]?.maneuvers || [],
      shapePoints: parseRouteShapePoints(route),
      maneuverIndexes: maneuverIndexes && maneuverIndexes.length > 0 ? maneuverIndexes : undefined,
      legIndexes: legIndexes && legIndexes.length > 0 ? legIndexes : undefined,
    };
  } catch (err) {
    console.warn('getMultiStopDirections failed, trying HERE:', err);
    try {
      const hereResult = await getMultiStopDirectionsViaHere(locations, departureTime);
      if (hereResult) {
        return {
          distance: hereResult.distance,
          time: hereResult.time,
          legs: hereResult.legs,
          steps: [],
          shapePoints: hereResult.shapePoints,
        };
      }
    } catch {
      /* ignore */
    }
    return null;
  }
}

// ============ ROUTE MATRIX ============

interface RouteMatrixOptions {
  routeType?: 'fastest' | 'shortest' | 'pedestrian' | 'bicycle';
  allToAll?: boolean;
  /** Route every location to the FIRST one (drivers → pickup). */
  manyToOne?: boolean;
}

interface RouteMatrixResult {
  distance: number[];
  time: number[];
}

export async function getRouteMatrix(
  locations: Location[],
  options: RouteMatrixOptions = {}
): Promise<RouteMatrixResult> {
  try {
    const params = new URLSearchParams({
      endpoint: 'routematrix',
      locations: locations.map(l => `${l.lat},${l.lng}`).join('|'),
      routeType: options.routeType || 'fastest',
      allToAll: (options.allToAll ?? false).toString(),
      manyToOne: (options.manyToOne ?? false).toString(),
    });
    
    const res = await fetch(buildUrl(params));
    if (!res.ok) return { distance: [], time: [] };
    const data = await res.json();
    
    return {
      distance: data.distance || [],
      time: data.time || [],
    };
  } catch (err) {
    console.error('Route matrix failed:', err);
    return { distance: [], time: [] };
  }
}

// ============ ROUTE OPTIMIZATION ============

export interface OptimizeRouteResult {
  locationSequence: number[];
  distance: number;
  time: number;
  legs?: { distance?: number; time?: number }[];
  shapePoints?: { lat: number; lng: number }[];
  legIndexes?: number[];
  /** Traffic-adjusted total drive time in seconds (MapQuest route.realTime). */
  realTimeSeconds?: number;
}

export async function optimizeRoute(locations: Location[]): Promise<OptimizeRouteResult | null> {
  try {
    const params = new URLSearchParams({
      endpoint: 'optimizedroute',
      locations: locations.map(l => `${l.lat},${l.lng}`).join('|'),
    });
    
    console.log('[optimizeRoute] Calling API with', locations.length, 'locations');
    const res = await fetch(buildUrl(params));
    
    if (!res.ok) {
      const errorText = await res.text();
      console.error('[optimizeRoute] API error:', res.status, errorText);
      return null;
    }
    
    const data = await res.json();
    console.log('[optimizeRoute] Full API response:', JSON.stringify(data, null, 2));
    
    const route = data.route;
    if (!route) {
      console.error('[optimizeRoute] No route in response:', data);
      return null;
    }
    
    console.log('[optimizeRoute] Route found:', {
      locationSequence: route.locationSequence,
      distance: route.distance,
      time: route.time,
    });
    
    const legIndexesRaw = route.shape?.legIndexes;
    const legIndexes = Array.isArray(legIndexesRaw)
      ? legIndexesRaw.map((n: unknown) => Number(n)).filter((n) => Number.isFinite(n))
      : undefined;

    return {
      locationSequence: route.locationSequence || [],
      distance: route.distance || 0,
      time: (route.time || 0) / 60,
      legs: route.legs || [],
      shapePoints: parseRouteShapePoints(route),
      legIndexes: legIndexes && legIndexes.length > 0 ? legIndexes : undefined,
      realTimeSeconds:
        Number.isFinite(route.realTime) && route.realTime > 0 && route.realTime < 1e7
          ? route.realTime
          : undefined,
    };
  } catch (err) {
    console.error('[optimizeRoute] Exception:', err);
    return null;
  }
}

// ============ TRUCK ROUTE (v2 POST, address strings) ============

export interface TruckRouteOptions {
  routeType: 'TRUCK';
  unit: 'm';
  narrativeType: 'none';
  manMaps: boolean;
  timeType: 2;
  useTraffic: boolean;
  shapeFormat: 'raw';
  fullShape: true;
  date: string;
  localTime: string;
  vehicleLength: number;
  vehicleWidth: number;
  vehicleHeight: number;
  vehicleWeightTotal: number;
  vehicleAxleWeight: string;
}

export interface TruckRouteLocation {
  street?: string;
  adminArea5?: string;
  adminArea3?: string;
  adminArea1?: string;
  postalCode?: string;
  latLng?: { lat: number; lng: number };
  geocodeQuality?: string;
  geocodeQualityCode?: string;
  sideOfStreet?: string;
  linkId?: string;
  unknownInput?: string;
}

export interface TruckRouteLeg {
  /** Elapsed time for this leg in seconds (MapQuest v2). */
  time: number;
  distance?: number;
  maneuvers?: { distance?: number; time?: number }[];
}

export interface TruckRouteResponse {
  info?: { statuscode?: number; messages?: string[] };
  route?: {
    distance?: number;
    /** Seconds (MapQuest v2). */
    time?: number;
    /** Seconds (MapQuest v2). Traffic-adjusted when useTraffic is on. */
    realTime?: number;
    hasUTurn?: boolean;
    hasDifficultTurn?: boolean;
    locationSequence?: number[];
    legs?: TruckRouteLeg[];
    locations?: TruckRouteLocation[];
    shape?: { shapePoints?: number[]; legIndexes?: number[]; maneuverIndexes?: number[] };
    boundingBox?: { ul?: { lat: number; lng: number }; lr?: { lat: number; lng: number } };
  };
}

export interface TruckRouteCallMeta {
  elapsedMs: number;
  endpointPath: string;
  method: 'POST';
  optimized: boolean;
  options: TruckRouteOptions;
  locations: string[];
}

export interface TruckRouteCallResult {
  data: TruckRouteResponse;
  meta: TruckRouteCallMeta;
}

/** MapQuest may return 1-based or 0-based indices; validates a full permutation. */
export function normalizeLocationSequence(seq: number[] | undefined, n: number): number[] | null {
  const nums = (Array.isArray(seq) ? seq : [])
    .map((x) => Number(x))
    .filter((x) => Number.isFinite(x));
  if (!nums.length || !Number.isFinite(n) || n <= 0 || nums.length < n) return null;

  const slice = nums.slice(0, n);
  let indices: number[];
  if (slice.every((x) => x >= 1 && x <= n)) {
    indices = slice.map((x) => x - 1);
  } else if (slice.every((x) => x >= 0 && x < n)) {
    indices = slice.slice();
  } else {
    return null;
  }

  const sorted = [...indices].sort((a, b) => a - b);
  if (!sorted.every((v, i) => v === i)) return null;
  return indices;
}

export function buildVisitOrder(locationCount: number, locationSequence?: number[]): number[] {
  const normalized = normalizeLocationSequence(locationSequence, locationCount);
  if (normalized) return normalized;
  return Array.from({ length: locationCount }, (_, i) => i);
}

export function remapTruckRouteToVisitOrder(
  route: NonNullable<TruckRouteResponse['route']>,
  visitOrder: number[],
): NonNullable<TruckRouteResponse['route']> {
  const oldLocs = route.locations ?? [];
  return {
    ...route,
    locations: visitOrder.map((i) => oldLocs[i]),
    locationSequence: visitOrder.map((_, i) => i),
  };
}

export function parseTruckShapePoints(raw?: number[]): { lat: number; lng: number }[] {
  if (!Array.isArray(raw) || raw.length < 2) return [];
  const out: { lat: number; lng: number }[] = [];
  for (let i = 0; i < raw.length - 1; i += 2) {
    out.push({ lat: raw[i], lng: raw[i + 1] });
  }
  return out;
}

export function truckRouteBoundingBoxToFitBounds(
  bbox?: { ul?: { lat: number; lng: number }; lr?: { lat: number; lng: number } },
) {
  if (!bbox?.ul || !bbox?.lr) return undefined;
  return {
    north: Math.max(bbox.ul.lat, bbox.lr.lat),
    south: Math.min(bbox.ul.lat, bbox.lr.lat),
    west: Math.min(bbox.ul.lng, bbox.lr.lng),
    east: Math.max(bbox.ul.lng, bbox.lr.lng),
  };
}

export async function truckRoute(params: {
  locations: string[];
  options: TruckRouteOptions;
  optimized?: boolean;
}): Promise<TruckRouteCallResult> {
  const optimized = params.optimized === true;
  const endpointPath = optimized ? '/directions/v2/optimizedroute' : '/directions/v2/route';

  const urlParams = new URLSearchParams({ endpoint: 'truck-route' });

  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const res = await fetch(buildUrl(urlParams), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      optimized,
      locations: params.locations,
      options: params.options,
    }),
  });
  const elapsedMs = Math.round(
    (typeof performance !== 'undefined' ? performance.now() : Date.now()) - started,
  );

  const data = (await res.json()) as TruckRouteResponse & { error?: string; details?: string };
  if (!res.ok) {
    throw new Error(data.details || data.error || `Truck route failed (${res.status})`);
  }

  return {
    data,
    meta: {
      elapsedMs,
      endpointPath,
      method: 'POST',
      optimized,
      options: params.options,
      locations: params.locations,
    },
  };
}

// ============ FLEET ROUTE MATRIX & OPTIMIZATION ============

export async function postRouteMatrixAllToAll(
  locations: Location[],
): Promise<unknown> {
  const urlParams = new URLSearchParams({ endpoint: 'routematrix' });

  const res = await fetch(buildUrl(urlParams), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      locations: locations.map((l) => ({ latLng: { lat: l.lat, lng: l.lng } })),
      options: { allToAll: true, doReverseGeocode: false, routeType: 'fastest', unit: 'm' },
    }),
  });

  const data = await res.json();
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `Route matrix failed (${res.status})`);
  }
  return data;
}

export interface FleetOptimizedRouteResponse {
  info?: { statuscode?: number; messages?: string[] };
  route?: {
    distance?: number;
    time?: number;
    realTime?: number;
    locationSequence?: number[];
    shape?: { shapePoints?: number[] };
  };
}

export async function fleetOptimizedRoute(body: {
  locations: (
    | string
    | { latLng: { lat: number; lng: number }; constraints?: { visitDurationInSeconds: number } }
  )[];
  options?: Record<string, unknown>;
}): Promise<FleetOptimizedRouteResponse> {
  const urlParams = new URLSearchParams({ endpoint: 'fleet-optimized-route' });

  const res = await fetch(buildUrl(urlParams), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  const data = (await res.json()) as FleetOptimizedRouteResponse & { error?: string; details?: string };
  if (!res.ok) {
    throw new Error(data.details || data.error || `Fleet optimized route failed (${res.status})`);
  }
  const status = data.info?.statuscode;
  if (status !== undefined && status !== 0) {
    const msg = data.info?.messages?.join(' ') || 'Optimized route failed';
    throw new Error(msg);
  }
  return data;
}

// ============ TRAFFIC ============

interface TrafficIncident {
  id: string;
  type: string;
  severity: number;
  shortDesc: string;
  fullDesc: string;
  lat: number;
  lng: number;
}

export async function getTrafficIncidents(
  boundingBox: { north: number; south: number; east: number; west: number }
): Promise<TrafficIncident[]> {
  try {
    const params = new URLSearchParams({
      endpoint: 'traffic',
      boundingBox: `${boundingBox.north},${boundingBox.west},${boundingBox.south},${boundingBox.east}`,
    });
    
    const res = await fetch(buildUrl(params));
    if (!res.ok) return [];
    const data = await res.json();
    
    return (data.incidents || []).map((inc: any) => ({
      id: inc.id,
      type: inc.type,
      severity: inc.severity,
      shortDesc: inc.shortDesc,
      fullDesc: inc.fullDesc,
      lat: inc.lat,
      lng: inc.lng,
    }));
  } catch (err) {
    console.error('Traffic request failed:', err);
    return [];
  }
}