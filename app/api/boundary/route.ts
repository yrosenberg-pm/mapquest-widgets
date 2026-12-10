import { NextRequest, NextResponse } from 'next/server';
import * as turf from '@turf/turf';

const CACHE_HEADER = { 'Cache-Control': 'public, max-age=86400' };

// ─────────── Zillow neighborhood boundary data (primary source) ───────────

const ZILLOW_BASE = 'https://raw.githubusercontent.com/AlexMotz/us-neighborhood-geojson/master/neighborhood-GeoJSON';

const stateFileCache = new Map<string, { data: any; fetchedAt: number }>();
const CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours

const STATE_ABBR: Record<string, string> = {
  alabama:'AL',alaska:'AK',arizona:'AZ',arkansas:'AR',california:'CA',colorado:'CO',
  connecticut:'CT',delaware:'DE',florida:'FL',georgia:'GA',hawaii:'HI',idaho:'ID',
  illinois:'IL',indiana:'IN',iowa:'IA',kansas:'KS',kentucky:'KY',louisiana:'LA',
  maine:'ME',maryland:'MD',massachusetts:'MA',michigan:'MI',minnesota:'MN',
  mississippi:'MS',missouri:'MO',montana:'MT',nebraska:'NE',nevada:'NV',
  'new hampshire':'NH','new jersey':'NJ','new mexico':'NM','new york':'NY',
  'north carolina':'NC','north dakota':'ND',ohio:'OH',oklahoma:'OK',oregon:'OR',
  pennsylvania:'PA','rhode island':'RI','south carolina':'SC','south dakota':'SD',
  tennessee:'TN',texas:'TX',utah:'UT',vermont:'VT',virginia:'VA',washington:'WA',
  'west virginia':'WV',wisconsin:'WI',wyoming:'WY','district of columbia':'DC',
};

function toStateCode(stateStr: string): string | null {
  const s = stateStr.trim();
  if (/^[A-Z]{2}$/.test(s)) return s;
  return STATE_ABBR[s.toLowerCase()] || null;
}

async function getStateFeatures(stateCode: string): Promise<any[]> {
  const cached = stateFileCache.get(stateCode);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) return cached.data;
  try {
    const res = await fetch(`${ZILLOW_BASE}/ZillowNeighborhoods-${stateCode}.geojson`, {
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const features = data.features || [];
    stateFileCache.set(stateCode, { data: features, fetchedAt: Date.now() });
    return features;
  } catch {
    return [];
  }
}

/**
 * Search the Zillow neighborhood dataset for a polygon boundary.
 * Uses Nominatim to determine the state, then fetches the state file and matches by name.
 */
async function fetchZillowNeighborhood(
  name: string, lat: number, lon: number, stateCode: string | null
): Promise<{ label: string; geometry: object } | null> {
  if (!stateCode) return null;
  const features = await getStateFeatures(stateCode);
  if (!features.length) return null;

  const needle = name.toLowerCase().trim();
  // Only strip generic suffixes that don't form the identity of a neighborhood
  const needleStripped = needle.replace(/\b(district|neighborhood|neighbourhood)\b/gi, '').replace(/\s+/g, ' ').trim();
  let bestMatch: any = null;
  let bestDist = Infinity;

  for (const f of features) {
    const fName: string = (f.properties?.NAME || '').toLowerCase();
    const match = fName === needle || fName === needleStripped
      || fName.replace(/\s+/g, '') === needle.replace(/\s+/g, '')
      || (fName.length >= 4 && (fName.startsWith(needle) || needle.startsWith(fName)));
    if (!match) continue;
    const geo = f.geometry;
    if (!geo || (geo.type !== 'Polygon' && geo.type !== 'MultiPolygon')) continue;
    // If multiple matches, pick the closest to our center point
    const coords = geo.type === 'Polygon' ? geo.coordinates[0] : geo.coordinates[0][0];
    if (!coords?.length) continue;
    const cLat = coords.reduce((s: number, c: number[]) => s + c[1], 0) / coords.length;
    const cLon = coords.reduce((s: number, c: number[]) => s + c[0], 0) / coords.length;
    const d = Math.sqrt((cLat - lat) ** 2 + (cLon - lon) ** 2);
    if (d < bestDist) { bestDist = d; bestMatch = f; }
  }

  // Reject matches that are too far from the expected location (~35 mi / 0.5°)
  if (!bestMatch || bestDist > 0.5) return null;
  const city = bestMatch.properties?.CITY || '';
  const label = city ? `${bestMatch.properties.NAME}, ${city}` : bestMatch.properties.NAME;
  return { label, geometry: bestMatch.geometry };
}

// ─────────── Overpass / polygon utilities ───────────

type Pt = [number, number]; // [lon, lat]

function ptsEqual(a: Pt, b: Pt): boolean {
  return Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
}

function ptDist(a: Pt, b: Pt): number {
  return Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);
}

/**
 * Remove narrow peninsulas (e.g. piers, jetties) from a polygon ring.
 * Detects sequences where the boundary departs and returns to nearly the same
 * spot, with a high path-length-to-gap ratio (the hallmark of a narrow finger).
 */
function removePeninsulas(ring: Pt[], widthThreshold = 0.001, maxLookahead = 12): Pt[] {
  if (ring.length <= 4) return ring;
  const isClosed = ptsEqual(ring[0], ring[ring.length - 1]);
  let pts = isClosed ? ring.slice(0, -1) : [...ring];

  let changed = true;
  while (changed && pts.length > 4) {
    changed = false;
    for (let i = 0; i < pts.length; i++) {
      let bestJ = -1, bestRatio = Infinity;
      for (let la = 3; la <= Math.min(maxLookahead, pts.length - 1); la++) {
        const j = (i + la) % pts.length;
        if (j === i) continue;
        const gap = ptDist(pts[i], pts[j]);
        if (gap >= widthThreshold) continue;
        let pathLen = 0;
        for (let k = 0; k < la; k++) {
          pathLen += ptDist(pts[(i + k) % pts.length], pts[(i + k + 1) % pts.length]);
        }
        const ratio = pathLen / Math.max(gap, 1e-12);
        if (ratio > 3 && ratio < bestRatio) { bestJ = j; bestRatio = ratio; }
      }
      if (bestJ !== -1) {
        const toRemove = new Set<number>();
        if (bestJ > i) {
          for (let k = i + 1; k < bestJ; k++) toRemove.add(k);
        } else {
          for (let k = i + 1; k < pts.length; k++) toRemove.add(k);
          for (let k = 0; k < bestJ; k++) toRemove.add(k);
        }
        pts = pts.filter((_, idx) => !toRemove.has(idx));
        changed = true;
        break;
      }
    }
  }

  if (isClosed && pts.length > 0) pts.push([...pts[0]]);
  return pts;
}

/**
 * Remove water extensions from coastal/waterfront boundaries.
 * Detects wide protrusions where the boundary extends over water by
 * looking for sequences of vertices that are outliers relative to
 * the polygon's "core" shape (the median radius from centroid).
 */
function removeWaterExtensions(ring: Pt[]): Pt[] {
  if (ring.length <= 10) return ring;
  const isClosed = ptsEqual(ring[0], ring[ring.length - 1]);
  const pts = isClosed ? ring.slice(0, -1) : [...ring];
  if (pts.length <= 10) return ring;

  // Compute centroid
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p[0]; cy += p[1]; }
  cx /= pts.length; cy /= pts.length;

  // Compute distances from centroid
  const dists = pts.map((p) => ptDist(p, [cx, cy]));

  // Compute median distance (this represents the "core" polygon radius)
  const sorted = [...dists].sort((a, b) => a - b);
  const q75 = sorted[Math.floor(sorted.length * 0.75)];
  // Threshold: a vertex is "extended" if it's beyond 1.5× the 75th percentile
  const extThresh = q75 * 1.5;
  if (extThresh < 0.002) return ring; // polygon too small to clip

  // Find contiguous runs of extended vertices
  const extended = dists.map((d) => d > extThresh);
  const runs: { start: number; end: number }[] = [];
  let runStart = -1;
  for (let i = 0; i < pts.length; i++) {
    if (extended[i]) {
      if (runStart === -1) runStart = i;
    } else if (runStart !== -1) {
      if (i - runStart >= 3) runs.push({ start: runStart, end: i - 1 });
      runStart = -1;
    }
  }
  // Handle wrap-around
  if (runStart !== -1 && pts.length - runStart >= 3) {
    runs.push({ start: runStart, end: pts.length - 1 });
  }

  if (runs.length === 0) return ring;

  // Remove extended runs — keep start and end points, remove interior
  const keep = new Set<number>();
  for (let i = 0; i < pts.length; i++) keep.add(i);
  for (const run of runs) {
    for (let i = run.start + 1; i < run.end; i++) keep.delete(i);
  }

  const result = pts.filter((_, i) => keep.has(i));
  if (isClosed && result.length > 0) result.push([...result[0]]);
  return result.length >= 4 ? result : ring;
}

/**
 * Stitch an unordered set of ways into a closed ring by matching endpoints.
 * Ways may need to be reversed to connect properly.
 */
function stitchRing(ways: Pt[][]): Pt[] | null {
  if (ways.length === 0) return null;
  const used = new Array(ways.length).fill(false);
  used[0] = true;
  const ring = [...ways[0]];

  for (let iter = 1; iter < ways.length; iter++) {
    const tail = ring[ring.length - 1];
    let found = false;
    for (let i = 0; i < ways.length; i++) {
      if (used[i]) continue;
      const w = ways[i];
      const wStart = w[0], wEnd = w[w.length - 1];
      if (ptsEqual(tail, wStart)) {
        ring.push(...w.slice(1));
        used[i] = true;
        found = true;
        break;
      }
      if (ptsEqual(tail, wEnd)) {
        const reversed = [...w].reverse();
        ring.push(...reversed.slice(1));
        used[i] = true;
        found = true;
        break;
      }
    }
    if (!found) break;
  }

  if (ring.length < 4) return null;
  if (!ptsEqual(ring[0], ring[ring.length - 1])) {
    ring.push([...ring[0]]);
  }
  return ring;
}

async function fetchOverpassBoundary(name: string, lat: number, lon: number): Promise<object | null> {
  const delta = 0.08; // ~5.5 miles — wide enough for city-level relations
  const bbox = `${lat - delta},${lon - delta},${lat + delta},${lon + delta}`;
  const esc = name.replace(/"/g, '');
  // Search for both place and administrative boundaries
  const query = `[out:json][timeout:12];(relation["boundary"="place"]["name"="${esc}"](${bbox});relation["boundary"="administrative"]["name"="${esc}"](${bbox}););out geom;`;
  try {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      body: `data=${encodeURIComponent(query)}`,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: AbortSignal.timeout(14000),
    });
    if (!res.ok) return null;
    const text = await res.text();
    let data: any;
    try { data = JSON.parse(text); } catch { return null; }
    const elements = data.elements;
    if (!Array.isArray(elements) || !elements.length) return null;

    // Try each matching relation, keep the best (smallest valid polygon —
    // smaller polygons are less likely to include water extensions)
    let bestRing: Pt[] | null = null;
    let bestArea = Infinity;

    for (const elem of elements) {
      if (!elem?.members) continue;
      const outerWays: Pt[][] = [];
      for (const m of elem.members) {
        if (m.role !== 'outer' || !m.geometry?.length) continue;
        outerWays.push(m.geometry.map((g: { lon: number; lat: number }): Pt => [g.lon, g.lat]));
      }
      const raw = stitchRing(outerWays);
      if (!raw || raw.length < 4) continue;
      let ring = removePeninsulas(raw);
      ring = removeWaterExtensions(ring);
      if (ring.length < 4) continue;

      // Approximate area using the shoelace formula
      let area = 0;
      for (let i = 0; i < ring.length - 1; i++) {
        area += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
      }
      area = Math.abs(area) / 2;

      if (area < bestArea) { bestArea = area; bestRing = ring; }
    }

    if (!bestRing) return null;
    return { type: 'Polygon', coordinates: [bestRing] };
  } catch {
    return null;
  }
}


// ─────────── Geometry simplification ───────────

/**
 * TIGER ZCTAs are not clipped to the shoreline, so coastal ZIPs spill into
 * bays and lakes. Subtract Census areal hydrography from the shape.
 */
async function clipWaterFromGeometry(geometry: any): Promise<any> {
  try {
    const feat = turf.feature(geometry);
    const [xmin, ymin, xmax, ymax] = turf.bbox(feat);
    const env = encodeURIComponent(JSON.stringify({ xmin, ymin, xmax, ymax }));
    const url =
      `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Hydro/MapServer/1/query` +
      `?geometry=${env}&geometryType=esriGeometryEnvelope&inSR=4326&spatialRel=esriSpatialRelIntersects` +
      `&outFields=NAME&f=geojson&outSR=4326&resultRecordCount=200`;
    const res = await fetch(url);
    if (!res.ok) return geometry;
    const data = await res.json();
    // Skip small ponds; only carve out water big enough to read on the map (> 0.2 km²).
    const water = (data.features ?? []).filter(
      (f: any) => f?.geometry && turf.area(f) > 200_000,
    );
    if (water.length === 0) return geometry;
    let clipped: any = feat;
    for (const w of water) {
      const next = turf.difference(turf.featureCollection([clipped, w]));
      if (!next) return geometry;
      clipped = next;
    }
    return clipped.geometry ?? geometry;
  } catch {
    return geometry;
  }
}

const MAX_RING_POINTS = 1800;

/** Evenly thin a ring that has far more points than any widget needs to draw. */
function thinRing(ring: number[][]): number[][] {
  if (ring.length <= MAX_RING_POINTS) return ring;
  const step = Math.ceil(ring.length / MAX_RING_POINTS);
  const out: number[][] = [];
  for (let i = 0; i < ring.length; i += step) out.push(ring[i]);
  if (out[out.length - 1] !== ring[ring.length - 1]) out.push(ring[ring.length - 1]);
  return out;
}

/** Cap polygon detail: a state boundary can arrive with 45k+ points and choke the client. */
function simplifyGeometry(geometry: any): any {
  if (!geometry) return geometry;
  if (geometry.type === 'Polygon') {
    return { ...geometry, coordinates: geometry.coordinates.map(thinRing) };
  }
  if (geometry.type === 'MultiPolygon') {
    return {
      ...geometry,
      coordinates: geometry.coordinates.map((poly: number[][][]) => poly.map(thinRing)),
    };
  }
  return geometry;
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const type = searchParams.get('type'); // zip | city | state
  const q = searchParams.get('q')?.trim();

  if (!type || !q) {
    return NextResponse.json({ error: 'Missing type or q parameter' }, { status: 400 });
  }

  try {
    if (type === 'zip') {
      const url = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2023/MapServer/2/query?where=ZCTA5%3D%27${encodeURIComponent(q)}%27&outFields=ZCTA5&f=geojson&geometryType=esriGeometryPolygon&outSR=4326`;
      const res = await fetch(url);
      if (!res.ok) return NextResponse.json({ error: 'Census API error' }, { status: 502 });
      const data = await res.json();
      const feat = data.features?.[0];
      if (!feat?.geometry) return NextResponse.json({ error: 'Zip code not found' }, { status: 404 });
      return NextResponse.json({ label: `ZIP ${q}`, geometry: simplifyGeometry(await clipWaterFromGeometry(feat.geometry)) }, { headers: CACHE_HEADER });
    }

    if (type === 'city') {
      const parts = q.split(',').map(s => s.trim());
      const cityName = parts[0];

      // Try Census TIGER Incorporated Places (layer 28) first — tighter boundaries
      try {
        const tigerUrl = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2023/MapServer/28/query?where=NAME+LIKE+%27${encodeURIComponent(cityName)}%25%27&outFields=NAME,GEOID&f=geojson&outSR=4326`;
        const tigerRes = await fetch(tigerUrl);
        if (tigerRes.ok) {
          const tigerData = await tigerRes.json();
          const feat = tigerData.features?.[0];
          if (feat?.geometry) {
            const label = feat.properties?.NAME?.replace(/ (city|town|village|borough|CDP)$/i, '') || cityName;
            return NextResponse.json({ label, geometry: simplifyGeometry(feat.geometry) }, { headers: CACHE_HEADER });
          }
        }
      } catch { /* fall through to Nominatim */ }

      // Fallback: Nominatim
      const qs = parts.length >= 2
        ? `city=${encodeURIComponent(cityName)}&state=${encodeURIComponent(parts[1])}`
        : `q=${encodeURIComponent(q)}`;
      const url = `https://nominatim.openstreetmap.org/search?${qs}&countrycodes=us&format=json&polygon_geojson=1&limit=1`;
      const res = await fetch(url, { headers: { 'User-Agent': 'MapQuestWidgets/1.0' } });
      if (!res.ok) return NextResponse.json({ error: 'Nominatim error' }, { status: 502 });
      const data = await res.json();
      const item = data[0];
      if (!item?.geojson) return NextResponse.json({ error: 'City not found' }, { status: 404 });
      const label = item.display_name?.split(',').slice(0, 2).join(',').trim() || q;
      return NextResponse.json({ label, geometry: simplifyGeometry(item.geojson) }, { headers: CACHE_HEADER });
    }

    if (type === 'state') {
      const url = `https://nominatim.openstreetmap.org/search?state=${encodeURIComponent(q)}&countrycodes=us&format=json&polygon_geojson=1&limit=1`;
      const res = await fetch(url, { headers: { 'User-Agent': 'MapQuestWidgets/1.0' } });
      if (!res.ok) return NextResponse.json({ error: 'Nominatim error' }, { status: 502 });
      const data = await res.json();
      const item = data[0];
      if (!item?.geojson) return NextResponse.json({ error: 'State not found' }, { status: 404 });
      const label = item.display_name?.split(',')[0]?.trim() || q;
      return NextResponse.json({ label, geometry: simplifyGeometry(item.geojson) }, { headers: CACHE_HEADER });
    }

    if (type === 'neighborhood') {
      // Geocode via Nominatim to get center coordinates and state
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(q)}&countrycodes=us&format=json&polygon_geojson=1&polygon_threshold=0&addressdetails=1&limit=1`;
      const res = await fetch(url, { headers: { 'User-Agent': 'MapQuestWidgets/1.0' } });
      if (!res.ok) return NextResponse.json({ error: 'Nominatim error' }, { status: 502 });
      const data = await res.json();
      const item = data[0];
      if (!item) return NextResponse.json({ error: 'Neighborhood not found' }, { status: 404 });

      const label = item.display_name?.split(',').slice(0, 2).join(',').trim() || q;
      const lat = parseFloat(item.lat);
      const lon = parseFloat(item.lon);

      // 1. Nominatim has a real polygon — use it if it's sub-city level.
      //    Nominatim's addresstype distinguishes neighborhoods/suburbs from cities reliably.
      const addrType = (item.addresstype || '').toLowerCase();
      const isCityOrLarger = ['city', 'town', 'state', 'county', 'country'].includes(addrType);

      if (!isCityOrLarger && item.geojson && (item.geojson.type === 'Polygon' || item.geojson.type === 'MultiPolygon')) {
        return NextResponse.json({ label, geometry: simplifyGeometry(item.geojson) }, { headers: CACHE_HEADER });
      }

      // Nominatim matched a city/admin boundary, not a neighborhood — bail so the city handler can take over
      if (isCityOrLarger) {
        return NextResponse.json({ error: 'Not a neighborhood' }, { status: 404 });
      }

      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        return NextResponse.json({ error: 'Neighborhood not found' }, { status: 404 });
      }

      // Extract state — try multiple sources for robustness
      const nbName = item.display_name?.split(',')[0]?.trim() || q;
      let stateCode: string | null = null;

      // Source 1: Nominatim address details
      if (item.address?.state) stateCode = toStateCode(item.address.state);
      // Source 2: ISO code from Nominatim (e.g. "US-WA")
      if (!stateCode && item.address?.['ISO3166-2-lvl4']) {
        const iso = item.address['ISO3166-2-lvl4'];
        const m = iso.match(/US-([A-Z]{2})/);
        if (m) stateCode = m[1];
      }
      // Source 3: scan all display_name parts for a state name/code
      if (!stateCode) {
        for (const part of (item.display_name || '').split(',')) {
          const c = toStateCode(part.trim());
          if (c) { stateCode = c; break; }
        }
      }
      // Source 4: scan the original user query for a 2-letter state code
      if (!stateCode) {
        const twoLetter = q.match(/\b([A-Z]{2})\b/);
        if (twoLetter) {
          const ALL_CODES = new Set(Object.values(STATE_ABBR));
          if (ALL_CODES.has(twoLetter[1])) stateCode = twoLetter[1];
        }
      }

      // 2. Zillow neighborhood boundaries (most comprehensive free source)
      const zillow = await fetchZillowNeighborhood(nbName, lat, lon, stateCode);
      if (zillow) {
        return NextResponse.json({ label: zillow.label || label, geometry: zillow.geometry }, { headers: CACHE_HEADER });
      }

      // 3. Overpass for OSM boundary=place polygon
      const overpassGeo = await fetchOverpassBoundary(nbName, lat, lon);
      if (overpassGeo) {
        return NextResponse.json({ label, geometry: simplifyGeometry(overpassGeo) }, { headers: CACHE_HEADER });
      }

      // 4. ZIP code fallback — Nominatim often includes the postcode even when no polygon exists
      const postcode = item.address?.postcode;
      if (postcode && /^\d{5}$/.test(postcode)) {
        try {
          const tigerUrl = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2023/MapServer/2/query?where=ZCTA5%3D%27${encodeURIComponent(postcode)}%27&outFields=ZCTA5&f=geojson&geometryType=esriGeometryPolygon&outSR=4326`;
          const tigerRes = await fetch(tigerUrl);
          if (tigerRes.ok) {
            const tigerData = await tigerRes.json();
            const feat = tigerData.features?.[0];
            if (feat?.geometry) {
              return NextResponse.json({ label, geometry: simplifyGeometry(feat.geometry) }, { headers: CACHE_HEADER });
            }
          }
        } catch { /* fall through to circle */ }
      }

      // 5. Last resort: approximate circle (~0.5 mi radius)
      const radiusMiles = 0.5;
      const nPts = 48;
      const coords: [number, number][] = [];
      for (let i = 0; i <= nPts; i++) {
        const angle = (i / nPts) * 2 * Math.PI;
        const dLat = (radiusMiles / 69.0) * Math.cos(angle);
        const dLon = (radiusMiles / (69.0 * Math.cos(lat * Math.PI / 180))) * Math.sin(angle);
        coords.push([lon + dLon, lat + dLat]);
      }
      return NextResponse.json(
        { label, geometry: { type: 'Polygon', coordinates: [coords] }, approximate: true },
        { headers: CACHE_HEADER },
      );
    }

    if (type === 'attom-neighborhood') {
      // Use ATTOM to resolve the authoritative neighborhood for a lat/lng or address,
      // then look up the boundary using Zillow / Overpass / TIGER.
      const lat = parseFloat(searchParams.get('lat') || '');
      const lng = parseFloat(searchParams.get('lng') || '');
      const address1 = searchParams.get('address1') || '';
      const address2 = searchParams.get('address2') || '';
      const stateHint = searchParams.get('state') || '';

      const ATTOM_API_KEY = process.env.ATTOM_API_KEY;
      if (!ATTOM_API_KEY) {
        return NextResponse.json({ error: 'ATTOM API key not configured' }, { status: 500 });
      }

      // Step 1: Get property geoIdV4 — either by address or lat/lng
      let geoIdV4N2: string | null = null;
      let geoIdV4ZI: string | null = null;
      let propLat = lat;
      let propLng = lng;
      let propState: string | null = stateHint || null;

      const tryAttomProperty = async (url: string): Promise<any> => {
        const res = await fetch(url, {
          headers: { Accept: 'application/json', apikey: ATTOM_API_KEY! },
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return null;
        const data = await res.json();
        return data?.property?.[0] || null;
      };

      try {
        let prop: any = null;

        // Try address lookup first, then fall back to lat/lng radius search
        if (address1) {
          prop = await tryAttomProperty(
            `https://api.gateway.attomdata.com/propertyapi/v1.0.0/property/basicprofile?address1=${encodeURIComponent(address1)}&address2=${encodeURIComponent(address2)}`,
          );
        }
        if (!prop && Number.isFinite(lat) && Number.isFinite(lng)) {
          prop = await tryAttomProperty(
            `https://api.gateway.attomdata.com/propertyapi/v1.0.0/property/basicprofile?latitude=${lat}&longitude=${lng}&radius=0.1&pagesize=1`,
          );
        }
        if (!prop && !address1 && !Number.isFinite(lat)) {
          return NextResponse.json({ error: 'Need address1+address2 or lat+lng' }, { status: 400 });
        }

        if (prop) {
          const gv4 = prop.location?.geoIdV4 || {};
          geoIdV4N2 = gv4.N2 || gv4.N1 || null;
          geoIdV4ZI = gv4.ZI || null;
          if (prop.location?.latitude) propLat = parseFloat(prop.location.latitude);
          if (prop.location?.longitude) propLng = parseFloat(prop.location.longitude);
          if (prop.address?.countrySubd) propState = prop.address.countrySubd;
        }
      } catch { /* ATTOM unavailable, fall through */ }

      // Step 2: Resolve neighborhood name from ATTOM community endpoint
      let nbName: string | null = null;
      let nbLabel: string | null = null;

      if (geoIdV4N2) {
        try {
          const commRes = await fetch(
            `https://api.gateway.attomdata.com/v4/neighborhood/community?geoidv4=${geoIdV4N2}`,
            { headers: { Accept: 'application/json', apikey: ATTOM_API_KEY }, signal: AbortSignal.timeout(6000) },
          );
          if (commRes.ok) {
            const commData = await commRes.json();
            const geo = commData?.community?.geography;
            if (geo?.geographyName) {
              // geographyName is like "Berkeley, Denver, Denver County, CO"
              nbLabel = geo.geographyName;
              nbName = geo.geographyName.split(',')[0].trim();
            }
          }
        } catch { /* community unavailable */ }
      }

      const stateCode = propState ? toStateCode(propState) : null;

      // Step 3: Try boundary sources with the ATTOM-resolved name (+ variants)
      if (nbName && Number.isFinite(propLat) && Number.isFinite(propLng)) {
        // Generate name variants: "Inner Mission" -> try "Inner Mission", then "Mission"
        const DIR_PREFIXES = /^(inner|outer|north|south|east|west|upper|lower|central|old|new|greater)\s+/i;
        const nameVariants = [nbName];
        const stripped = nbName.replace(DIR_PREFIXES, '').trim();
        if (stripped && stripped !== nbName) nameVariants.push(stripped);
        // Also try "X / Y" split names individually
        if (nbName.includes('/')) {
          for (const part of nbName.split('/')) {
            const p = part.trim();
            if (p && !nameVariants.includes(p)) nameVariants.push(p);
          }
        }

        // Try Zillow with each name variant
        for (const variant of nameVariants) {
          const zillow = await fetchZillowNeighborhood(variant, propLat, propLng, stateCode);
          if (zillow) {
            return NextResponse.json(
              { label: zillow.label || nbLabel || nbName, geometry: zillow.geometry, source: 'attom+zillow' },
              { headers: CACHE_HEADER },
            );
          }
        }

        // Try Overpass with each name variant
        for (const variant of nameVariants) {
          const overpassGeo = await fetchOverpassBoundary(variant, propLat, propLng);
          if (overpassGeo) {
            return NextResponse.json(
              { label: nbLabel || nbName, geometry: overpassGeo, source: 'attom+overpass' },
              { headers: CACHE_HEADER },
            );
          }
        }
      }

      // Step 4: Fall back to ZIP boundary from ATTOM's geoIdV4 ZI or from Census TIGER
      const zipCode = geoIdV4ZI
        ? await (async () => {
            try {
              const ziRes = await fetch(
                `https://api.gateway.attomdata.com/v4/neighborhood/community?geoidv4=${geoIdV4ZI}`,
                { headers: { Accept: 'application/json', apikey: ATTOM_API_KEY }, signal: AbortSignal.timeout(5000) },
              );
              if (ziRes.ok) {
                const ziData = await ziRes.json();
                const zipName = ziData?.community?.geography?.geographyName;
                return zipName && /^\d{5}$/.test(zipName) ? zipName : null;
              }
            } catch {}
            return null;
          })()
        : null;

      if (zipCode) {
        try {
          const tigerUrl = `https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_ACS2023/MapServer/2/query?where=ZCTA5%3D%27${encodeURIComponent(zipCode)}%27&outFields=ZCTA5&f=geojson&geometryType=esriGeometryPolygon&outSR=4326`;
          const tigerRes = await fetch(tigerUrl, { signal: AbortSignal.timeout(8000) });
          if (tigerRes.ok) {
            const tigerData = await tigerRes.json();
            const feat = tigerData.features?.[0];
            if (feat?.geometry) {
              return NextResponse.json(
                { label: nbLabel || `ZIP ${zipCode}`, geometry: simplifyGeometry(await clipWaterFromGeometry(feat.geometry)), source: 'attom+tiger-zip' },
                { headers: CACHE_HEADER },
              );
            }
          }
        } catch { /* TIGER unavailable */ }
      }

      // Step 5: Approximate circle as last resort
      if (Number.isFinite(propLat) && Number.isFinite(propLng)) {
        const radiusMiles = 0.5;
        const nPts = 48;
        const coords: [number, number][] = [];
        for (let i = 0; i <= nPts; i++) {
          const angle = (i / nPts) * 2 * Math.PI;
          const dLat = (radiusMiles / 69.0) * Math.cos(angle);
          const dLon = (radiusMiles / (69.0 * Math.cos(propLat * Math.PI / 180))) * Math.sin(angle);
          coords.push([propLng + dLon, propLat + dLat]);
        }
        return NextResponse.json(
          { label: nbLabel || nbName || q, geometry: { type: 'Polygon', coordinates: [coords] }, approximate: true, source: 'attom+approx' },
          { headers: CACHE_HEADER },
        );
      }

      return NextResponse.json({ error: 'Could not resolve neighborhood boundary' }, { status: 404 });
    }

    return NextResponse.json({ error: 'Invalid type — use zip, city, state, neighborhood, or attom-neighborhood' }, { status: 400 });
  } catch (error) {
    console.error('[Boundary API] Error:', error);
    return NextResponse.json(
      { error: 'Boundary lookup failed', details: error instanceof Error ? error.message : 'Unknown' },
      { status: 500 },
    );
  }
}
