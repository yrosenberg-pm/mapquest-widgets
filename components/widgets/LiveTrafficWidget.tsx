// components/widgets/LiveTrafficWidget.tsx
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Loader2, MapPin, RefreshCw, Route, X, Search, Navigation2, Milestone, Layers } from 'lucide-react';
import WidgetHeader from './WidgetHeader';
import * as turf from '@turf/turf';
import { fetchMapQuestFlowPolylinesForBounds } from '@/lib/mapquestTrafficFlow';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import AddressAutocomplete from '../AddressAutocomplete';
import { reverseGeocode, geocode, searchAhead } from '@/lib/mapquest';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';
import type { DemoGalleryMapType } from '@/lib/demo/mapDefaults';

export interface TrafficWidgetProps {
  center: { lat: number; lng: number };
  title?: string;
  zoom?: number; // default: 11
  width?: number; // default: 400
  height?: number; // default: 500
  refreshInterval?: number; // seconds, default: 120
  incidentFilters?: Array<'construction' | 'incidents' | 'event' | 'congestion'>;
  theme?: 'light' | 'dark'; // default: dark
  // Optional Prism design system hooks (mirrors other widgets)
  accentColor?: string;
  fontFamily?: string;
  borderRadius?: string;
  mapType?: DemoGalleryMapType;
}

type Severity = 1 | 2 | 3 | 4;

// Only 3 icon categories (per request). Everything else (including accidents, congestion, events) maps to 'traffic'.
type IncidentKind = 'closure' | 'construction' | 'traffic';

type NormalizedIncident = {
  id: string;
  severity: Severity;
  lat: number;
  lng: number;
  shortDesc: string;
  fullDesc?: string;
  type?: string;
  kind: IncidentKind;
  road?: string;
  crossStreet?: string;
  between?: string;
  direction?: string;
  startTime?: string;
  endTime?: string;
  distanceMiles: number;
  delayMinutes?: number;
};

const DEFAULT_ZOOM = 7;
const DEFAULT_WIDTH = 400;
const DEFAULT_HEIGHT = 500;
const DEFAULT_REFRESH_S = 120;
const DEFAULT_FILTERS: TrafficWidgetProps['incidentFilters'] = ['construction', 'incidents', 'event', 'congestion'];
const MAX_NEARBY_REVERSE_GEO_ITEMS = 120;
const NEARBY_REVERSE_BATCH = 5;

/** Below this zoom: incident-density heatmap. At/above: MapQuest road-by-road flow lines. */
const ZOOM_CROSSOVER = 13;
/** Below this zoom the view is too wide for traffic to mean anything — hide hotspots too. */
const TRAFFIC_FOG_MIN_ZOOM = 9;
/** Opening view: an overview where hotspots tell the story; zooming in brings road detail. */
const MAX_INITIAL_ZOOM = 11;
/** Zoom threshold: include functional class 3 (major roads beyond motorway/trunk). */
const HERE_FLOW_FULL_CLASSES_ZOOM = 12;

const severityMeta: Record<Severity, { label: string; dot: string }> = {
  4: { label: 'Critical', dot: 'bg-red-500/85' },
  3: { label: 'Major', dot: 'bg-orange-400/85' },
  2: { label: 'Minor', dot: 'bg-amber-500/85' },
  1: { label: 'Low', dot: 'bg-yellow-400/80' },
};

function severityChipClass(sev: Severity, isDark: boolean) {
  if (isDark) {
    if (sev === 4) return 'bg-rose-950/40 text-rose-100/95';
    if (sev === 3) return 'bg-amber-950/35 text-amber-100/90';
    if (sev === 2) return 'bg-stone-800/40 text-stone-200/95';
    return 'bg-slate-800/40 text-slate-200/95';
  }
  if (sev === 4) return 'bg-rose-50 text-rose-950 border border-rose-200/70';
  if (sev === 3) return 'bg-amber-50 text-amber-950 border border-amber-200/70';
  if (sev === 2) return 'bg-stone-100 text-stone-800 border border-stone-200/80';
  return 'bg-slate-100 text-slate-800 border border-slate-200/80';
}

const responseCache = new Map<
  string,
  { ts: number; incidents: NormalizedIncident[] }
>();

type RouteState =
  | { status: 'idle' }
  | { status: 'loading' }
  | {
      status: 'ready';
      polyline: { lat: number; lng: number }[];
      segments: { coords: { lat: number; lng: number }[]; color: string; speedMph: number }[];
      routeTimeMinutes?: number; // baseline (MapQuest route.time)
      routeRealTimeMinutes?: number; // traffic-adjusted (MapQuest route.realTime)
      routeDelayMinutes?: number; // max(0, realTime - time)
      bbox: { lat1: number; lng1: number; lat2: number; lng2: number };
    }
  | { status: 'error'; message: string };

function clamp(n: number, min: number, max: number) {
  return Math.min(max, Math.max(min, n));
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function toSeverity(v: unknown): Severity {
  const n = Number(v);
  if (n === 4 || n === 3 || n === 2 || n === 1) return n;
  return 1;
}

function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 3959; // miles
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(lat1) * Math.cos(lat2) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function getBoundingBox(center: { lat: number; lng: number }, zoom: number) {
  // Per prompt approximation: offset = 0.5 / (2^(zoom - 11))
  const offset = 0.5 / 2 ** (zoom - 11);
  const lat1 = center.lat - offset;
  const lng1 = center.lng - offset;
  const lat2 = center.lat + offset;
  const lng2 = center.lng + offset;
  return { lat1, lng1, lat2, lng2, offset };
}

function minutesAgo(ts: number) {
  const deltaMs = Date.now() - ts;
  const m = Math.max(0, Math.floor(deltaMs / 60000));
  if (m <= 0) return 'just now';
  if (m === 1) return '1 min ago';
  return `${m} min ago`;
}

function cleanText(s: unknown) {
  if (typeof s !== 'string') return undefined;
  const t = s.trim();
  return t ? t : undefined;
}

function classifyIncidentKind(input: { type?: string; shortDesc: string; fullDesc?: string }): IncidentKind {
  const s = `${input.type || ''} ${input.shortDesc || ''} ${input.fullDesc || ''}`.toLowerCase();
  if (/(road closed|closure|closed|lanes closed)/i.test(s)) return 'closure';
  if (/(construction|road work|work zone|maintenance|repairs?)/i.test(s)) return 'construction';
  return 'traffic';
}

function parseRoadCrossFromDesc(desc: string): { road?: string; crossStreet?: string; between?: string; direction?: string } {
  const s = (desc || '').trim();
  if (!s) return {};

  // Common patterns:
  // - "I-405 N at Wilshire Blvd"
  // - "US-101 S near Vine St"
  // - "Main St between 1st Ave and 2nd Ave"
  const mBetween = s.match(/^(.*?)\s+between\s+(.*?)\s+and\s+(.*)$/i);
  if (mBetween) return { road: mBetween[1].trim(), between: `${mBetween[2].trim()} and ${mBetween[3].trim()}` };

  const mAt = s.match(/^(.*?)\s+at\s+(.*)$/i);
  if (mAt) return { road: mAt[1].trim(), crossStreet: mAt[2].trim() };

  const mNear = s.match(/^(.*?)\s+near\s+(.*)$/i);
  if (mNear) return { road: mNear[1].trim(), crossStreet: mNear[2].trim() };

  // Direction hint inside the "road" string ("I-405 N", "I-5 SB", etc.)
  const mDir = s.match(/\b([NSEW]|NB|SB|EB|WB)\b/i);
  const direction = mDir ? mDir[1].toUpperCase() : undefined;
  return { direction };
}

function bboxFromRadiusMiles(center: { lat: number; lng: number }, radiusMiles: number) {
  const r = Math.max(0.25, radiusMiles);
  const latOffset = r / 69; // ~69 miles per degree latitude
  const lngOffset = r / (69 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)));
  return {
    lat1: center.lat - latOffset,
    lng1: center.lng - lngOffset,
    lat2: center.lat + latOffset,
    lng2: center.lng + lngOffset,
  };
}

function normalizeIncidents(raw: any[], center: { lat: number; lng: number }): NormalizedIncident[] {
  const out: NormalizedIncident[] = [];
  for (const item of raw || []) {
    const lat = Number(item?.lat ?? item?.latitude ?? item?.y);
    const lng = Number(item?.lng ?? item?.longitude ?? item?.x);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const severity = toSeverity(item?.severity ?? item?.severityLevel ?? item?.severityId);
    const shortDesc =
      String(item?.shortDesc ?? item?.shortDescription ?? item?.typeDesc ?? item?.description ?? item?.fullDesc ?? 'Traffic incident');
    const fullDesc = item?.fullDesc ?? item?.fullDescription;
    const type =
      cleanText(item?.typeDesc) ||
      cleanText(item?.type) ||
      cleanText(item?.eventCode) ||
      (typeof item?.iconURL === 'string' ? item.iconURL : undefined);
    const kind = classifyIncidentKind({
      type,
      shortDesc,
      fullDesc: typeof fullDesc === 'string' ? fullDesc : undefined,
    });
    const delayMinutesRaw = item?.delayFromTypicalMinutes ?? item?.delayFromTypical ?? item?.delayMinutes ?? item?.delay;
    const delayMinutesNum = Number.isFinite(Number(delayMinutesRaw)) ? Math.max(0, Math.round(Number(delayMinutesRaw))) : undefined;
    // Incidents often omit delay or provide 0. Treat 0 as "unknown / not meaningful" to avoid showing "0 min delay".
    const delayMinutes = typeof delayMinutesNum === 'number' && delayMinutesNum > 0 ? delayMinutesNum : undefined;

    const parsed = parseRoadCrossFromDesc(shortDesc);
    const road =
      cleanText(item?.roadName) ||
      cleanText(item?.road) ||
      cleanText(item?.street) ||
      cleanText(item?.location) ||
      parsed.road;
    const crossStreet =
      cleanText(item?.crossStreet) ||
      cleanText(item?.crossStreetName) ||
      cleanText(item?.nearestCrossStreet) ||
      parsed.crossStreet;
    const between =
      cleanText(item?.between) ||
      parsed.between;
    const direction =
      cleanText(item?.direction) ||
      cleanText(item?.dir) ||
      parsed.direction;
    const startTime =
      cleanText(item?.startTime) ||
      cleanText(item?.startDate) ||
      cleanText(item?.start) ||
      undefined;
    const endTime =
      cleanText(item?.endTime) ||
      cleanText(item?.endDate) ||
      cleanText(item?.end) ||
      undefined;

    const distanceMiles = haversineMiles(center, { lat, lng });
    const id = String(item?.id ?? item?.incidentId ?? item?.eventId ?? `${severity}:${lat.toFixed(5)},${lng.toFixed(5)}:${shortDesc.slice(0, 36)}`);
    out.push({
      id,
      severity,
      lat,
      lng,
      shortDesc,
      fullDesc: typeof fullDesc === 'string' ? fullDesc : undefined,
      type,
      kind,
      road,
      crossStreet,
      between,
      direction,
      startTime,
      endTime,
      distanceMiles,
      delayMinutes,
    });
  }

  out.sort((a, b) => (b.severity - a.severity) || (a.distanceMiles - b.distanceMiles));
  return out;
}

/**
 * Snap a bbox outward to a coarse grid so a small pan or zoom reuses the same
 * request (cache hit client- and server-side) instead of a fresh MapQuest call.
 */
function quantizeBboxOutward(b: { lat1: number; lng1: number; lat2: number; lng2: number }, step = 0.02) {
  const lo = (v: number) => Number((Math.floor(v / step) * step).toFixed(4));
  const hi = (v: number) => Number((Math.ceil(v / step) * step).toFixed(4));
  return {
    lat1: b.lat1 >= b.lat2 ? hi(b.lat1) : lo(b.lat1),
    lat2: b.lat1 >= b.lat2 ? lo(b.lat2) : hi(b.lat2),
    lng1: b.lng1 >= b.lng2 ? hi(b.lng1) : lo(b.lng1),
    lng2: b.lng1 >= b.lng2 ? lo(b.lng2) : hi(b.lng2),
  };
}

async function fetchIncidentsByBbox(opts: {
  centerForDistance: { lat: number; lng: number };
  bbox: { lat1: number; lng1: number; lat2: number; lng2: number };
  filters: string[];
  cacheTtlMs: number;
}): Promise<{ incidents: NormalizedIncident[]; ts: number }> {
  const bbox = quantizeBboxOutward(opts.bbox);
  const key = JSON.stringify({
    bbox: [bbox.lat1, bbox.lng1, bbox.lat2, bbox.lng2],
    filters: opts.filters,
  });

  const cached = responseCache.get(key);
  if (cached && Date.now() - cached.ts < opts.cacheTtlMs) {
    return { incidents: cached.incidents, ts: cached.ts };
  }

  const url = new URL('/api/mapquest', window.location.origin);
  url.searchParams.set('endpoint', 'traffic');
  url.searchParams.set(
    'boundingBox',
    `${bbox.lat1},${bbox.lng1},${bbox.lat2},${bbox.lng2}`,
  );
  url.searchParams.set('filters', opts.filters.join(','));

  const res = await fetch(url.toString());
  if (!res.ok) {
    // Rate-limited? Serve the stale cache rather than blanking the widget.
    if (res.status === 429 && cached) {
      return { incidents: cached.incidents, ts: cached.ts };
    }
    throw new Error(`Traffic incidents request failed (${res.status})`);
  }
  const json: any = await res.json();
  const incidentsRaw = Array.isArray(json?.incidents) ? json.incidents : Array.isArray(json?.results) ? json.results : [];
  const incidents = normalizeIncidents(incidentsRaw, opts.centerForDistance);
  const ts = Date.now();
  responseCache.set(key, { ts, incidents });
  return { incidents, ts };
}

function isLikelyRoadClosure(desc?: string) {
  const s = (desc || '').toLowerCase();
  return s.includes('road closed') || s.includes('closure') || s.includes('lanes closed') || s.includes('closed');
}

function svgDataUri(svg: string) {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function incidentIconDataUri(kind: IncidentKind, color: string) {
  // Filled circular background + scaled glyph so it reads clearly on busy map tiles.
  const glyphMarkup =
    kind === 'closure'

      ? `<path d="M224,64H32A16,16,0,0,0,16,80v72a16,16,0,0,0,16,16H56v32a8,8,0,0,0,16,0V168H184v32a8,8,0,0,0,16,0V168h24a16,16,0,0,0,16-16V80A16,16,0,0,0,224,64Zm0,64.69L175.31,80H224ZM80.69,80l72,72H103.31L32,80.69V80ZM32,103.31,80.69,152H32ZM224,152H175.31l-72-72h49.38L224,151.32V152Z" fill="white" opacity="0.96"/>`
      : kind === 'construction'
        ? `<path d="M232,208H213.69L153.42,34.75A16,16,0,0,0,138.31,24H117.69a16,16,0,0,0-15.11,10.74L42.31,208H24a8,8,0,0,0,0,16H232a8,8,0,0,0,0-16ZM95.43,104h65.14l16.7,48H78.73Zm22.26-64h20.62L155,88H101ZM73.17,168H182.83l13.92,40H59.25Z" fill="white" opacity="0.96"/>`
        : // Traffic: "car fleet" icon (provided SVG), flattened into 3 paths with our fill/styling.
          `<g transform="translate(1.4065934065934016 1.4065934065934016) scale(2.81 2.81)">
            <path d="M 57.254 54.832 l -3.246 -3.37 l -3.893 -9.728 c -0.676 -1.686 -2.199 -2.864 -3.978 -3.074 c -10.144 -1.2 -20.432 -1.199 -30.578 0 c -1.779 0.21 -3.303 1.388 -3.977 3.074 l -3.894 9.728 l -3.245 3.37 C 1.392 58 -0.219 62.335 0.024 66.727 l 0.361 6.526 c 0.033 0.603 0.15 1.182 0.326 1.734 v 8.747 c 0 1.469 1.195 2.664 2.663 2.664 h 8.723 c 1.469 0 2.663 -1.195 2.663 -2.664 v -3.914 h 32.174 v 3.914 c 0 1.469 1.195 2.664 2.663 2.664 h 8.724 c 1.469 0 2.664 -1.195 2.664 -2.664 v -8.749 c 0.176 -0.551 0.292 -1.128 0.325 -1.731 l 0.361 -6.526 C 61.915 62.336 60.304 58 57.254 54.832 z M 55.787 63.05 c 1.375 2.685 0.742 5.756 -1.414 6.861 c -2.156 1.104 -5.019 -0.177 -6.394 -2.861 c -1.375 -2.685 -0.742 -5.756 1.414 -6.86 C 51.549 59.084 54.412 60.365 55.787 63.05 z M 12.924 42.362 c 0.554 -1.383 1.812 -2.372 3.292 -2.547 c 9.755 -1.153 19.51 -1.153 29.265 0 c 1.48 0.175 2.738 1.164 3.292 2.547 l 3.794 9.479 c -14.479 -0.769 -28.957 -0.769 -43.436 0 L 12.924 42.362 z M 41.099 66.926 c 0 0.568 -0.461 1.028 -1.028 1.028 H 21.625 c -0.568 0 -1.028 -0.461 -1.028 -1.028 c 0 -0.568 0.46 -1.028 1.028 -1.028 h 18.446 C 40.639 65.898 41.099 66.358 41.099 66.926 z M 5.909 63.05 c 1.375 -2.685 4.238 -3.966 6.394 -2.861 c 2.156 1.104 2.789 4.176 1.414 6.86 c -1.375 2.685 -4.238 3.966 -6.394 2.861 C 5.167 68.806 4.534 65.734 5.909 63.05 z M 44.526 72.753 H 17.169 c -0.568 0 -1.028 -0.461 -1.028 -1.028 c 0 -0.568 0.46 -1.028 1.028 -1.028 h 27.357 c 0.568 0 1.028 0.461 1.028 1.028 C 45.555 72.292 45.094 72.753 44.526 72.753 z" fill="white" opacity="0.96"/>
            <path d="M 85.558 36.389 l -3.246 -3.37 l -3.893 -9.728 c -0.676 -1.686 -2.199 -2.864 -3.978 -3.074 c -10.144 -1.2 -20.432 -1.199 -30.578 0 c -1.779 0.21 -3.303 1.388 -3.977 3.074 l -3.894 9.728 l -0.788 0.818 c 3.811 0.123 7.616 0.404 11.401 0.851 c 3.233 0.381 6 2.511 7.221 5.558 l 2.885 7.21 h 11.664 c 0.568 0 1.028 0.461 1.028 1.028 c 0 0.568 -0.461 1.028 -1.028 1.028 H 57.683 l 2.453 2.545 c 0.061 0.063 0.111 0.134 0.171 0.197 h 12.525 c 0.568 0 1.028 0.461 1.028 1.028 s -0.461 1.028 -1.028 1.028 H 61.972 c 1.517 2.13 2.601 4.531 3.189 7.066 h 10.078 v 3.914 c 0 1.469 1.195 2.664 2.663 2.664 h 8.724 c 1.469 0 2.664 -1.195 2.664 -2.664 v -8.749 c 0.176 -0.551 0.292 -1.128 0.325 -1.731 l 0.361 -6.526 C 90.22 43.893 88.609 39.558 85.558 36.389 z M 37.435 33.398 l 3.794 -9.479 c 0.554 -1.383 1.812 -2.372 3.292 -2.547 c 9.755 -1.153 19.51 -1.153 29.265 0 c 1.48 0.175 2.738 1.164 3.292 2.547 l 3.794 9.479 C 66.392 32.63 51.913 32.63 37.435 33.398 z M 82.678 51.468 c -2.156 1.104 -5.019 -0.177 -6.394 -2.861 c -1.375 -2.685 -0.742 -5.756 1.414 -6.86 c 2.156 -1.104 5.019 0.177 6.394 2.861 S 84.834 50.364 82.678 51.468 z" fill="white" opacity="0.96"/>
            <path d="M 32.535 30.843 h -8.88 c -0.512 0 -0.928 -0.416 -0.928 -0.928 s 0.415 -0.928 0.928 -0.928 h 9.643 l 2.875 -7.182 c 1.22 -3.047 3.987 -5.178 7.222 -5.56 c 0.673 -0.08 1.349 -0.14 2.023 -0.209 c -11.012 -0.401 -22.024 -0.315 -33.035 0.269 l 3.423 -8.551 c 0.5 -1.248 1.635 -2.14 2.97 -2.298 c 8.8 -1.041 17.601 -1.041 26.401 0 c 1.335 0.158 2.47 1.05 2.97 2.298 l 3.12 7.796 c 0.471 -0.028 0.942 -0.04 1.413 -0.062 l -3.321 -8.3 c -0.609 -1.521 -1.984 -2.583 -3.589 -2.773 c -9.152 -1.082 -18.433 -1.082 -27.586 0 c -1.605 0.19 -2.98 1.252 -3.588 2.773 l -3.513 8.776 l -2.928 3.04 c -2.752 2.858 -4.205 6.77 -3.986 10.732 l 0.326 5.887 c 0.03 0.544 0.135 1.067 0.294 1.564 v 7.891 c 0 0.573 0.21 1.092 0.545 1.505 l 2.536 -6.335 c 1.22 -3.047 3.987 -5.178 7.222 -5.56 c 1.208 -0.143 2.419 -0.265 3.631 -0.375 c -0.002 -0.024 -0.014 -0.044 -0.014 -0.069 c 0 -0.512 0.415 -0.928 0.928 -0.928 h 10.518 L 32.535 30.843 z M 16.52 30.026 c -1.241 2.422 -3.823 3.578 -5.768 2.581 c -1.945 -0.996 -2.516 -3.767 -1.276 -6.189 c 1.241 -2.422 3.823 -3.578 5.768 -2.581 C 17.19 24.833 17.761 27.604 16.52 30.026 z" fill="white" opacity="0.96"/>
          </g>`;

  // Background uses bright category color; glyph is white for contrast.
  const bg = `<circle cx="128" cy="128" r="124" fill="${color}" stroke="white" stroke-width="10" />`;
  // Scale glyph down so it fits comfortably inside the circle (some paths reach the viewBox edges).
  const glyph = `
    <g transform="translate(128 128) scale(0.78) translate(-128 -128)">
      ${glyphMarkup}
    </g>
  `.trim();
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="36" height="36" viewBox="0 0 256 256">
      ${bg}
      ${glyph}
    </svg>
  `.trim();

  return svgDataUri(svg);
}

type TrafficFogBlob = {
  lat: number;
  lng: number;
  radius: number;
  color: string;
  fillOpacity: number;
  strokeOpacity: number;
  strokeWeight: number;
};

type MQMarkerLite = {
  lat: number;
  lng: number;
  type?: 'home' | 'poi' | 'default';
  color?: string;
  tooltipHtml?: string;
  iconUrl?: string;
  iconCircular?: boolean;
  iconSize?: [number, number];
  iconAnchor?: [number, number];
  clusterable?: boolean;
  zIndexOffset?: number;
};

/**
 * Cluster of stacked incidents: the familiar red hazard circle. The event
 * count for the area lives in the hotspot's own bubble, so the cluster icon
 * stays clean.
 */
function incidentClusterIconDataUri(): {
  iconUrl: string;
  iconSize: [number, number];
  iconAnchor: [number, number];
} {
  const circle = 36;
  const c = circle / 2;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${circle}" height="${circle}" viewBox="0 0 ${circle} ${circle}" style="filter:drop-shadow(0 2px 5px rgba(0,0,0,0.3))">
      <circle cx="${c}" cy="${c}" r="${c - 2}" fill="#dc2626" stroke="white" stroke-width="2.5"/>
      <g transform="translate(${c} ${c}) scale(${(circle / 256) * 0.6}) translate(-128 -128)">
        <path d="M142.4 40.9 L246 219 a16 16 0 0 1 -13.8 24 H23.8 A16 16 0 0 1 10 219 L113.6 40.9 a16.6 16.6 0 0 1 28.8 0 Z" fill="white" opacity="0.96"/>
        <rect x="118" y="104" width="20" height="62" rx="10" fill="#dc2626"/>
        <circle cx="128" cy="196" r="12" fill="#dc2626"/>
      </g>
    </svg>
  `.trim();
  return { iconUrl: svgDataUri(svg), iconSize: [circle, circle], iconAnchor: [c, c] };
}

/** White count bubble pinned to a hotspot blob's top-right edge. */
function fogCountBubbleIcon(count: number): { iconUrl: string; iconSize: [number, number] } {
  const label = count > 99 ? '99+' : String(count);
  // Readable at a glance; grows a touch with the count.
  const r = label.length > 2 ? 17 : label.length > 1 ? 16 : 14;
  const d = r * 2;
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" width="${d}" height="${d}" viewBox="0 0 ${d} ${d}" style="filter:drop-shadow(0 1px 4px rgba(0,0,0,0.3))">
      <circle cx="${r}" cy="${r}" r="${r - 1.5}" fill="white" stroke="#dc2626" stroke-width="1.5"/>
      <text x="${r}" y="${r}" text-anchor="middle" dominant-baseline="central"
            font-family="ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial"
            font-size="${label.length > 2 ? 11 : 13}" font-weight="700" fill="#b91c1c">${label}</text>
    </svg>
  `.trim();
  return { iconUrl: svgDataUri(svg), iconSize: [d, d] };
}

/**
 * Traffic ramp — punchy but not neon; reads well on dark basemaps.
 */
const TRAFFIC_FLOW = {
  unknown: '#a8c8e8',
  smooth: '#1ca747',
  light: '#f0d030',
  moderate: '#f59e0b',
  heavy: '#f87171',
  severe: '#ef4444',
} as const;

function parseHexRgb(hex: string): [number, number, number] | null {
  const h = hex.replace('#', '').trim();
  if (h.length !== 6) return null;
  const n = parseInt(h, 16);
  if (!Number.isFinite(n)) return null;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function mixHex(a: string, b: string, t: number): string {
  const pa = parseHexRgb(a);
  const pb = parseHexRgb(b);
  if (!pa || !pb) return a;
  const u = clamp(t, 0, 1);
  const out = pa.map((v, i) => Math.round(v + (pb[i]! - v) * u)) as [number, number, number];
  return `#${out.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

/** Continuous blend along speed/freeflow — avoids harsh “bands” between congestion levels. */
function trafficColorFromFlowRatio(ratio: number): string {
  const r = clamp(ratio, 0, 1);
  const stops: { t: number; c: string }[] = [
    { t: 0, c: TRAFFIC_FLOW.severe },
    { t: 0.22, c: TRAFFIC_FLOW.heavy },
    { t: 0.42, c: TRAFFIC_FLOW.moderate },
    { t: 0.62, c: TRAFFIC_FLOW.light },
    { t: 0.82, c: TRAFFIC_FLOW.smooth },
    { t: 1, c: TRAFFIC_FLOW.smooth },
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i]!;
    const b = stops[i + 1]!;
    if (r <= b.t) {
      const span = b.t - a.t;
      const u = span < 1e-6 ? 0 : clamp((r - a.t) / span, 0, 1);
      return mixHex(a.c, b.c, u);
    }
  }
  return TRAFFIC_FLOW.smooth;
}

/**
 * Incident icon fills — one warm red/orange family; **kind** picks the hue (not severity).
 * Severity stays on chips, fog size, and marker scale.
 */
const INCIDENT_KIND_COLORS: Record<IncidentKind, string> = {
  closure: '#b91c1c', // deep red — road closed
  construction: '#c2410c', // burnt orange — work zones
  traffic: '#e11d48', // rose — congestion, crashes, events
};

function kindMarkerColor(kind: IncidentKind): string {
  return INCIDENT_KIND_COLORS[kind];
}

function congestionColorFromSpeedMph(mph: number) {
  if (!Number.isFinite(mph)) return TRAFFIC_FLOW.unknown;
  // Rough tiers from typical road speeds (not ratio-based); keeps the same palette as flow lines.
  if (mph >= 45) return TRAFFIC_FLOW.smooth;
  if (mph >= 30) return TRAFFIC_FLOW.light;
  if (mph >= 18) return TRAFFIC_FLOW.moderate;
  if (mph >= 10) return TRAFFIC_FLOW.heavy;
  return TRAFFIC_FLOW.severe;
}

// --------------- Incident density heatmap grid (zoomed-out view) ---------------

/** Fixed bin size for zoomed-out fog (stable while panning/zooming — avoids grid jumping). */
const TRAFFIC_FOG_CELL_DEG = 0.022;
const METERS_PER_DEG_LAT = 111_320;

/** Zoomed-out hotspot blobs — red family only (darker = worse). */
const TRAFFIC_HOTSPOT = {
  critical: { fill: '#7f1d1d', halo: '#b91c1c', glow: '#dc2626' },
  major: { fill: '#991b1b', halo: '#dc2626', glow: '#ef4444' },
  minor: { fill: '#b91c1c', halo: '#ef4444', glow: '#f87171' },
  light: { fill: '#dc2626', halo: '#f87171', glow: '#fca5a5' },
} as const;

type TrafficFogCell = {
  count: number;
  maxSeverity: Severity;
  incidentCount: number;
  rowLat: number;
  colLng: number;
};

function buildIncidentGrid(incidents: NormalizedIncident[], cellDeg: number): TrafficFogCell[] {
  const cells = new Map<string, TrafficFogCell>();
  for (const inc of incidents) {
    const row = Math.floor(inc.lat / cellDeg);
    const col = Math.floor(inc.lng / cellDeg);
    const key = `${row}:${col}`;
    if (!cells.has(key)) {
      cells.set(key, { count: 0, maxSeverity: 1, incidentCount: 0, rowLat: row * cellDeg, colLng: col * cellDeg });
    }
    const cell = cells.get(key)!;
    cell.count += inc.severity;
    cell.incidentCount += 1;
    cell.maxSeverity = Math.max(cell.maxSeverity, inc.severity) as Severity;
  }
  return [...cells.values()];
}

/**
 * A hotspot groups events the way a cluster does: any cell holding two or
 * more events gets one, whatever their severity. Lone events never do.
 */
function shouldShowTrafficFog(cell: TrafficFogCell): boolean {
  return cell.incidentCount >= 2;
}

function fogStressRank(cell: TrafficFogCell): number {
  return cell.maxSeverity * 100 + cell.count + cell.incidentCount * 8;
}

type TrafficFogVisual = {
  fill: string;
  haloFill: string;
  opacity: number;
  haloOpacity: number;
  radiusM: number;
  coreRadiusM: number;
  coreOpacity: number;
};

function fogVisualForCell(cell: TrafficFogCell, cellDeg: number, zoom: number): TrafficFogVisual {
  const { maxSeverity: maxS, incidentCount: n } = cell;
  const centerLat = cell.rowLat + cellDeg / 2;

  const palette =
    maxS >= 4
      ? TRAFFIC_HOTSPOT.critical
      : maxS === 3
        ? TRAFFIC_HOTSPOT.major
        : maxS === 2
          ? TRAFFIC_HOTSPOT.minor
          : TRAFFIC_HOTSPOT.light;

  const fill = palette.fill;
  const haloFill = palette.glow;

  let opacity: number;
  let coreScale: number;
  let coreOpacity: number;

  // Size is set in SCREEN pixels, like a cluster pin, so blobs look the same
  // at every zoom: count drives the growth, severity only the color + a nudge.
  const sevBase = maxS >= 4 ? 1.1 : maxS === 3 ? 1.0 : 0.92;
  const radiusPx = Math.min(58, (15 + 9 * Math.sqrt(n)) * sevBase);
  opacity = Math.min(0.42, 0.18 + 0.045 * n + (maxS >= 3 ? 0.04 : 0));
  coreScale = 0.42;
  coreOpacity = Math.min(0.55, 0.3 + 0.035 * n);

  const haloOpacity = opacity * 0.52;
  const metersPerPx = (156543.03392 * Math.cos((centerLat * Math.PI) / 180)) / Math.pow(2, zoom);
  const radiusM = radiusPx * metersPerPx;

  return {
    fill,
    haloFill,
    opacity,
    haloOpacity,
    radiusM,
    coreRadiusM: radiusM * coreScale,
    coreOpacity,
  };
}

/** Match default map pins (~36px); spread by severity without shrinking below readable size. */
function severityMarkerIconSize(severity: Severity, isSelected: boolean): [number, number] {
  // Uniform size for every event; the selected one gets a slight bump.
  const px = 36 + (isSelected ? 4 : 0);
  return [px, px];
}

// --------------- HERE Traffic Flow color from km/h ---------------

function flowColorFromKmh(currentSpeed: number, freeFlowSpeed: number) {
  if (!Number.isFinite(currentSpeed) || !Number.isFinite(freeFlowSpeed) || freeFlowSpeed <= 0) return TRAFFIC_FLOW.unknown;
  return trafficColorFromFlowRatio(currentSpeed / freeFlowSpeed);
}

const HERE_LINK_MERGE_EPS = 1e-5;

function approxSameLinkPoint(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): boolean {
  return Math.abs(a.lat - b.lat) < HERE_LINK_MERGE_EPS && Math.abs(a.lng - b.lng) < HERE_LINK_MERGE_EPS;
}

/**
 * HERE traffic flow returns many short `links` per road feature. Join them into longer chains
 * so the map shows whole-road polylines (with one outline per chain) instead of tiny segment strokes.
 */
function mergeHereShapeLinksToChains(links: any[]): { lat: number; lng: number }[][] {
  const chains: { lat: number; lng: number }[][] = [];
  let current: { lat: number; lng: number }[] = [];

  const flush = () => {
    if (current.length >= 2) chains.push(current);
    current = [];
  };

  for (const link of links) {
    const pts: any[] = link?.points || [];
    if (pts.length < 2) continue;
    const coords = pts
      .filter((p: any) => typeof p.lat === 'number' && typeof p.lng === 'number')
      .map((p: any) => ({ lat: p.lat, lng: p.lng }));
    if (coords.length < 2) continue;

    if (current.length === 0) {
      current = [...coords];
      continue;
    }

    const joint = current[current.length - 1];
    const linkStart = coords[0];
    const linkEnd = coords[coords.length - 1];

    if (approxSameLinkPoint(joint, linkStart)) {
      current.push(...coords.slice(1));
    } else if (approxSameLinkPoint(joint, linkEnd)) {
      for (let i = coords.length - 2; i >= 0; i--) current.push(coords[i]);
    } else {
      flush();
      current = [...coords];
    }
  }
  flush();
  return chains;
}

async function fetchTrafficSegments(opts: {
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
  signal?: AbortSignal;
}): Promise<{ coords: { lat: number; lng: number }[]; color: string; speedMph: number }[]> {
  // Use Next proxy (avoids CORS and keeps consistent with other widgets)
  const url = new URL('/api/mapquest', window.location.origin);
  url.searchParams.set('endpoint', 'directions');
  url.searchParams.set('from', `${opts.from.lat},${opts.from.lng}`);
  url.searchParams.set('to', `${opts.to.lat},${opts.to.lng}`);
  url.searchParams.set('routeType', 'fastest');
  url.searchParams.set('useTraffic', 'true');

  const res = await fetch(url.toString(), { signal: opts.signal });
  if (!res.ok) throw new Error(`Directions request failed (${res.status})`);
  const data: any = await res.json();
  const route = data?.route;
  if (!route || route?.routeError) throw new Error(route?.routeError?.message || 'Could not calculate route');

  const shapePoints: any[] = route?.shape?.shapePoints;
  const maneuvers: any[] = route?.legs?.[0]?.maneuvers || [];
  const maneuverIndexes: number[] = Array.isArray(route?.shape?.maneuverIndexes) ? route.shape.maneuverIndexes : [];
  const pointPairs = Array.isArray(shapePoints) ? Math.floor(shapePoints.length / 2) : 0;
  if (!Array.isArray(shapePoints) || shapePoints.length < 4) return [];

  const segments: { coords: { lat: number; lng: number }[]; color: string; speedMph: number }[] = [];
  if (maneuvers.length > 0 && maneuverIndexes.length === maneuvers.length && pointPairs > 1) {
    for (let i = 0; i < maneuvers.length; i++) {
      const startPt = Math.max(0, Math.min(pointPairs - 1, Number(maneuverIndexes[i]) || 0));
      const endPt =
        i === maneuvers.length - 1
          ? pointPairs - 1
          : Math.max(startPt + 1, Math.min(pointPairs - 1, Number(maneuverIndexes[i + 1]) || startPt + 1));

      const coords: { lat: number; lng: number }[] = [];
      for (let p = startPt; p <= endPt; p++) {
        const lat = Number(shapePoints[p * 2]);
        const lng = Number(shapePoints[p * 2 + 1]);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
        coords.push({ lat, lng });
      }
      if (coords.length < 2) continue;

      const distMi = Number(maneuvers[i]?.distance);
      const timeS = Number(maneuvers[i]?.time);
      const mph = Number.isFinite(distMi) && Number.isFinite(timeS) && timeS > 0 ? distMi / (timeS / 3600) : NaN;
      segments.push({ coords, speedMph: mph, color: congestionColorFromSpeedMph(mph) });
    }
  } else {
    // Fallback: single segment for entire shape
    const coords: { lat: number; lng: number }[] = [];
    for (let i = 0; i < shapePoints.length - 1; i += 2) {
      const lat = Number(shapePoints[i]);
      const lng = Number(shapePoints[i + 1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      coords.push({ lat, lng });
    }
    if (coords.length >= 2) segments.push({ coords, speedMph: NaN, color: TRAFFIC_FLOW.unknown });
  }

  return segments;
}

async function fetchRoutePolyline(opts: {
  from: { lat: number; lng: number };
  to: { lat: number; lng: number };
}): Promise<{
  polyline: { lat: number; lng: number }[];
  segments: { coords: { lat: number; lng: number }[]; color: string; speedMph: number }[];
  routeTimeMinutes?: number;
  routeRealTimeMinutes?: number;
  routeDelayMinutes?: number;
  bbox: { lat1: number; lng1: number; lat2: number; lng2: number };
}> {
  // Use Next proxy (avoids CORS and keeps consistent with other widgets)
  const url = new URL('/api/mapquest', window.location.origin);
  url.searchParams.set('endpoint', 'directions');
  url.searchParams.set('from', `${opts.from.lat},${opts.from.lng}`);
  url.searchParams.set('to', `${opts.to.lat},${opts.to.lng}`);
  url.searchParams.set('routeType', 'fastest');
  url.searchParams.set('useTraffic', 'true');

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`Directions request failed (${res.status})`);
  const data: any = await res.json();
  const route = data?.route;
  if (!route || route?.routeError) {
    throw new Error(route?.routeError?.message || 'Could not calculate route');
  }

  const timeS = Number(route?.time);
  const realTimeS = Number(route?.realTime);
  const routeTimeMinutes = Number.isFinite(timeS) ? Math.round(timeS / 60) : undefined;
  const routeRealTimeMinutes = Number.isFinite(realTimeS) ? Math.round(realTimeS / 60) : undefined;
  const routeDelayMinutes =
    (typeof routeTimeMinutes === 'number' && typeof routeRealTimeMinutes === 'number')
      ? Math.max(0, routeRealTimeMinutes - routeTimeMinutes)
      : undefined;

  const shapePoints: any[] = route?.shape?.shapePoints;
  if (!Array.isArray(shapePoints) || shapePoints.length < 4) {
    throw new Error('Route shape missing');
  }

  const polyline: { lat: number; lng: number }[] = [];
  for (let i = 0; i < shapePoints.length - 1; i += 2) {
    const lat = Number(shapePoints[i]);
    const lng = Number(shapePoints[i + 1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    polyline.push({ lat, lng });
  }
  if (polyline.length < 2) throw new Error('Invalid route shape');

  let minLat = Infinity, maxLat = -Infinity, minLng = Infinity, maxLng = -Infinity;
  for (const p of polyline) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLng = Math.min(minLng, p.lng);
    maxLng = Math.max(maxLng, p.lng);
  }

  return {
    polyline,
    segments: [],
    routeTimeMinutes,
    routeRealTimeMinutes,
    routeDelayMinutes,
    bbox: { lat1: minLat, lng1: minLng, lat2: maxLat, lng2: maxLng },
  };
}

export default function LiveTrafficWidget({
  center,
  title = 'Live Traffic',
  zoom = DEFAULT_ZOOM,
  width,
  height = DEFAULT_HEIGHT,
  refreshInterval = DEFAULT_REFRESH_S,
  incidentFilters = DEFAULT_FILTERS,
  theme = 'dark',
  accentColor = '#2563eb',
  fontFamily,
  borderRadius = '1rem',
  mapType,
}: TrafficWidgetProps) {
  const z = clamp(Math.round(zoom), 1, 18);
  const refreshMs = Math.max(15, Math.round(refreshInterval)) * 1000;

  const isDark = theme === 'dark';

  // Traffic flow overlay toggle — controls both the flow polylines AND the heatmap
  const [showFlow, setShowFlow] = useState(true);
  // Track whether user has searched so we can start zoomed out
  // Traffic loads for the initial viewport right away; a search just recenters.
  const [hasSearched, setHasSearched] = useState(true);
  const initialMapZoom = Math.min(z, MAX_INITIAL_ZOOM);
  // Current map zoom level — drives heatmap vs markers+flow crossover
  const [currentZoom, setCurrentZoom] = useState(initialMapZoom);

  // HERE Traffic Flow polylines for major roads (fetched when zoomed in)
  const [flowPolylines, setFlowPolylines] = useState<
    { coords: { lat: number; lng: number }[]; color: string; weight: number }[]
  >([]);
  /** True while a MapQuest flow request is in flight (keep prior lines visible while refreshing). */
  const [flowLoading, setFlowLoading] = useState(false);

  // Area mode center can be changed by the user (starting location).
  const [areaCenter, setAreaCenter] = useState<{ lat: number; lng: number }>(center);
  // Stable ref for the map's initial center — prevents the MapQuestMap center/zoom
  // effect from re-firing and fighting the user's zoom level.
  const initialCenterRef = useRef(center);
  const [areaQuery, setAreaQuery] = useState('');
  // Viewport bbox updated on every pan/zoom via onBoundsChange
  const [viewportBbox, setViewportBbox] = useState<{ lat1: number; lng1: number; lat2: number; lng2: number } | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [incidents, setIncidents] = useState<NormalizedIncident[]>([]);
  const [lastUpdated, setLastUpdated] = useState<number>(0);

  const [mode, setMode] = useState<'area' | 'route'>('area');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIncident = useMemo(() => incidents.find((i) => i.id === selectedId) || null, [incidents, selectedId]);
  const [severityFilter, setSeverityFilter] = useState<Set<Severity>>(() => new Set<Severity>([1, 2, 3, 4]));

  const [routeFrom, setRouteFrom] = useState('');
  const [routeTo, setRouteTo] = useState('');
  const [routeFromLL, setRouteFromLL] = useState<{ lat: number; lng: number } | null>(null);
  const [routeToLL, setRouteToLL] = useState<{ lat: number; lng: number } | null>(null);
  const [routeState, setRouteState] = useState<RouteState>({ status: 'idle' });
  const [corridorMiles, setCorridorMiles] = useState(1.0);

  const [zoomToLocation, setZoomToLocation] = useState<{ lat: number; lng: number; zoom?: number } | undefined>(undefined);
  // Bumped when a route is (re)built so the map fits the whole route, traffic ribbon and all.
  const [routeFitKey, setRouteFitKey] = useState(0);

  // Exit / mile marker search state
  interface ExitSearchResult {
    title: string;
    address: string;
    lat: number;
    lng: number;
  }
  const [exitQuery, setExitQuery] = useState('');
  const [exitResults, setExitResults] = useState<ExitSearchResult[]>([]);
  const [exitSearching, setExitSearching] = useState(false);
  const [exitError, setExitError] = useState<string | null>(null);
  const [exitPin, setExitPin] = useState<{ lat: number; lng: number; label: string } | null>(null);

  useEffect(() => {
    setAreaCenter(center);
  }, [center.lat, center.lng]);

  const filters = useMemo(() => {
    const safe = (incidentFilters && incidentFilters.length ? incidentFilters : DEFAULT_FILTERS) as string[];
    return safe;
  }, [incidentFilters]);

  const severityCounts = useMemo(() => {
    const counts: Record<Severity, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const i of incidents) counts[i.severity] += 1;
    return counts;
  }, [incidents]);

  const showRoadFlowDetail = currentZoom >= ZOOM_CROSSOVER;

  // Default bbox (2.5 mi) used only for the initial search; after that viewport bbox takes over.
  const defaultBbox = useMemo(() => bboxFromRadiusMiles(areaCenter, 2.5), [areaCenter]);
  const areaBbox = viewportBbox ?? defaultBbox;

  const routeFilteredIncidents = useMemo(() => {
    if (mode !== 'route') return incidents;
    if (routeState.status !== 'ready') return incidents;
    if (!routeState.polyline || routeState.polyline.length < 2) return incidents;

    const line = turf.lineString(routeState.polyline.map((p) => [p.lng, p.lat]));
    const buffered = turf.buffer(line, Math.max(0.2, corridorMiles), { units: 'miles' });

    const scored = incidents
      .map((i) => {
        const pt = turf.point([i.lng, i.lat]);
        const within = turf.booleanPointInPolygon(pt, buffered as any);
        const d = turf.pointToLineDistance(pt, line, { units: 'miles' });
        return { i, within, d };
      })
      .filter((x) => x.within)
      .sort((a, b) => (b.i.severity - a.i.severity) || (a.d - b.d));

    return scored.map((s) => s.i);
  }, [mode, routeState, incidents, corridorMiles]);

  const selectedMapMarker = useMemo(() => {
    if (!selectedIncident) return [];
    const markerColor = kindMarkerColor(selectedIncident.kind);
    return [
      {
        lat: selectedIncident.lat,
        lng: selectedIncident.lng,
        type: 'default' as const,
        color: markerColor,
        label: `${severityMeta[selectedIncident.severity].label}: ${selectedIncident.shortDesc}`,
        zIndexOffset: 8000,
        iconUrl: incidentIconDataUri(selectedIncident.kind, markerColor),
        iconCircular: false,
        clusterable: false,
        iconSize: severityMarkerIconSize(selectedIncident.severity, true),
      },
    ];
  }, [selectedIncident]);

  const incidentMarkers = useMemo(() => {
    const base = mode === 'route' ? routeFilteredIncidents : incidents;
    const filtered = base.filter((i) => severityFilter.has(i.severity));

    return filtered.map((i) => {
      const c = kindMarkerColor(i.kind);
      const isSelected = i.id === selectedId;
      return {
        id: i.id,
        lat: i.lat,
        lng: i.lng,
        type: 'default' as const,
        color: c,
        label: `${severityMeta[i.severity].label}: ${i.shortDesc}`,
        zIndexOffset: isSelected ? 10000 : i.severity * 100,
        iconUrl: incidentIconDataUri(i.kind, c),
        iconCircular: false,
        // Cluster stacked incidents (duplicate closures etc.); the selected one
        // is rendered separately with clusterable: false so it always shows.
        clusterable: !isSelected,
        iconSize: severityMarkerIconSize(i.severity, isSelected),
        onClick: () => {
          setSelectedId(i.id);
          setZoomToLocation({ lat: i.lat, lng: i.lng, zoom: 15 });
        },
      };
    });
  }, [
    mode,
    incidents,
    routeFilteredIncidents,
    severityFilter,
    selectedId,
  ]);

  // Fetch HERE Traffic Flow for major roads in the current viewport
  const flowAbortRef = useRef<AbortController | null>(null);
  const flowRequestIdRef = useRef(0);
  const lastMapBoundsRef = useRef<{
    north: number;
    south: number;
    east: number;
    west: number;
    zoom: number;
  } | null>(null);

  const fetchHereFlow = useCallback(async (bounds: { north: number; south: number; east: number; west: number; zoom: number }) => {
    const reqId = ++flowRequestIdRef.current;
    try {
      const z = bounds.zoom;
      if (!Number.isFinite(z)) {
        flowAbortRef.current?.abort();
        setFlowPolylines([]);
        return;
      }

      flowAbortRef.current?.abort();
      const ac = new AbortController();
      flowAbortRef.current = ac;

      const maxFeatures = z >= HERE_FLOW_FULL_CLASSES_ZOOM ? 2200 : z >= 10 ? 1400 : 900;
      const lines = await fetchMapQuestFlowPolylinesForBounds(
        { north: bounds.north, south: bounds.south, east: bounds.east, west: bounds.west },
        { signal: ac.signal, maxLines: maxFeatures },
      );
      if (flowRequestIdRef.current !== reqId) return;
      setFlowPolylines(lines.map((l) => ({ ...l, weight: 5 })));
    } catch (e: any) {
      if (e?.name !== 'AbortError') setFlowPolylines([]);
    } finally {
      if (flowRequestIdRef.current === reqId) setFlowLoading(false);
    }
  }, []);

  // Debounced viewport-change handler: updates incidents when user pans/zooms.
  // Uses a ref-based stable callback so the map's init-time listener always
  // calls the latest version (avoids stale closure over hasSearched/showFlow).
  const viewportTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flowTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const boundsHandlerRef = useRef<(bounds: { north: number; south: number; east: number; west: number; zoom: number }) => void>(undefined);
  boundsHandlerRef.current = (bounds) => {
    lastMapBoundsRef.current = bounds;
    const bbox = { lat1: bounds.south, lng1: bounds.west, lat2: bounds.north, lng2: bounds.east };
    setViewportBbox(bbox);
    setCurrentZoom(bounds.zoom);
    if (!hasSearched) return;
    if (viewportTimerRef.current) clearTimeout(viewportTimerRef.current);
    viewportTimerRef.current = setTimeout(() => {
      void loadRef.current();
    }, 600);
    if (showFlow) {
      if (flowTimerRef.current) clearTimeout(flowTimerRef.current);
      if (bounds.zoom < ZOOM_CROSSOVER) {
        // Zoomed out: hotspots + clusters carry the signal; skip flow fetches.
        setFlowPolylines([]);
        setFlowLoading(false);
      } else {
        setFlowLoading(true);
        flowTimerRef.current = setTimeout(() => {
          void fetchHereFlow(bounds);
        }, 280);
      }
    } else {
      setFlowPolylines([]);
      setFlowLoading(false);
    }
  };
  const handleBoundsChange = useCallback((bounds: { north: number; south: number; east: number; west: number; zoom: number }) => {
    boundsHandlerRef.current?.(bounds);
  }, []);

  /** Soft overlapping “fog” blobs when zoomed out (not road-level flow lines). */
  const trafficFog = useMemo(() => {
    if (!showFlow || mode !== 'area' || !hasSearched || showRoadFlowDetail || currentZoom < TRAFFIC_FOG_MIN_ZOOM)
      return { blobs: [] as TrafficFogBlob[], bubbles: [] as MQMarkerLite[], cellKeys: new Set<string>() };
    // Grow the grouping cell as the view zooms out, the way cluster radii
    // grow in screen space, so nearby events merge into one hotspot.
    const cellDeg = Math.min(
      0.26,
      TRAFFIC_FOG_CELL_DEG * Math.pow(2, Math.max(0, (ZOOM_CROSSOVER - currentZoom) * 0.7)),
    );
    const visible = incidents.filter((i) => severityFilter.has(i.severity));
    const cells = buildIncidentGrid(visible, cellDeg);

    const blobs: TrafficFogBlob[] = [];
    const bubbles: MQMarkerLite[] = [];
    const cellKeys = new Set<string>();

    const activeCells = cells.filter((c) => c.count > 0 && shouldShowTrafficFog(c));
    activeCells.sort((a, b) => fogStressRank(a) - fogStressRank(b));

    for (const cell of activeCells) {
      const visual = fogVisualForCell(cell, cellDeg, currentZoom);
      const centerLat = cell.rowLat + cellDeg / 2;
      const centerLng = cell.colLng + cellDeg / 2;
      cellKeys.add(`${Math.round(cell.rowLat / cellDeg)}:${Math.round(cell.colLng / cellDeg)}`);

      blobs.push({
        lat: centerLat,
        lng: centerLng,
        radius: visual.radiusM,
        color: visual.haloFill,
        fillOpacity: Math.min(0.55, visual.haloOpacity * 2.2),
        strokeOpacity: 0,
        strokeWeight: 0,
      });
      blobs.push({
        lat: centerLat,
        lng: centerLng,
        radius: visual.radiusM * 0.88,
        color: visual.fill,
        fillOpacity: Math.min(0.58, visual.opacity * 2.15),
        strokeOpacity: 0,
        strokeWeight: 0,
      });
      blobs.push({
        lat: centerLat,
        lng: centerLng,
        radius: visual.coreRadiusM,
        color: visual.fill,
        fillOpacity: Math.min(0.65, visual.coreOpacity * 2.1),
        strokeOpacity: 0,
        strokeWeight: 0,
      });

      // Count bubble pinned to the blob's top-right edge (NE, at ~45°).
      const offsetM = visual.radiusM * 0.72;
      const dLat = offsetM / METERS_PER_DEG_LAT;
      const dLng = offsetM / (METERS_PER_DEG_LAT * Math.max(0.2, Math.cos((centerLat * Math.PI) / 180)));
      const bubble = fogCountBubbleIcon(cell.incidentCount);
      bubbles.push({
        lat: centerLat + dLat,
        lng: centerLng + dLng,
        type: 'default',
        color: '#b91c1c',
        tooltipHtml: `<b>${cell.incidentCount}</b> ${cell.incidentCount === 1 ? 'event' : 'events'} in this area`,
        iconUrl: bubble.iconUrl,
        iconSize: bubble.iconSize,
        iconAnchor: [bubble.iconSize[0] / 2, bubble.iconSize[1] / 2],
        clusterable: false,
        zIndexOffset: 1200,
      });
    }
    return { blobs, bubbles, cellKeys };
  }, [showFlow, mode, hasSearched, showRoadFlowDetail, incidents, severityFilter, currentZoom]);

  // Zoomed out, hotspots are the whole story: only grouped events (2+) show,
  // as blobs with a count bubble. Individual pins wait for the zoomed-in view;
  // the selected incident is the one exception so list clicks always land.
  const fogTakesOver = showFlow && mode === 'area' && hasSearched && !showRoadFlowDetail;
  const areaIncidentMarkers = useMemo(() => {
    if (!fogTakesOver) return incidentMarkers;
    return incidentMarkers.filter((m) => m.id === selectedId);
  }, [incidentMarkers, fogTakesOver, selectedId]);

  const trafficFlowMapLines = useMemo(() => {
    // Road-level flow is the zoomed-in experience; zoomed out, the count-sized
    // hotspots and clustered incidents carry the signal instead.
    if (!showFlow || mode !== 'area' || !showRoadFlowDetail || flowPolylines.length === 0) return [];
    const weight = currentZoom >= 15 ? 4 : 4.5;
    return flowPolylines.map((pl) => ({ ...pl, weight, opacity: 0.92 }));
  }, [flowPolylines, currentZoom, showFlow, mode, showRoadFlowDetail]);

  const searchExitOrMileMarker = useCallback(async (query: string) => {
    const q = query.trim();
    if (!q) return;
    setExitSearching(true);
    setExitError(null);
    setExitResults([]);

    try {
      const [geoResult, suggestResults] = await Promise.all([
        geocode(q, 5),
        searchAhead(q, 6),
      ]);

      const seen = new Set<string>();
      const results: ExitSearchResult[] = [];

      // Merge geocode result
      if (geoResult?.lat != null && geoResult?.lng != null) {
        const key = `${geoResult.lat.toFixed(5)},${geoResult.lng.toFixed(5)}`;
        seen.add(key);
        const label = [geoResult.street, geoResult.adminArea5, geoResult.adminArea3].filter(Boolean).join(', ');
        results.push({
          title: label || `${geoResult.lat.toFixed(5)}, ${geoResult.lng.toFixed(5)}`,
          address: label || `${geoResult.lat.toFixed(5)}, ${geoResult.lng.toFixed(5)}`,
          lat: geoResult.lat,
          lng: geoResult.lng,
        });
      }

      // Merge searchahead results
      for (const item of suggestResults || []) {
        const coords = (item as any).place?.geometry?.coordinates;
        const lat = (item as any).lat ?? (coords ? coords[1] : undefined);
        const lng = (item as any).lng ?? (coords ? coords[0] : undefined);
        if (lat == null || lng == null) continue;
        const key = `${lat.toFixed(5)},${lng.toFixed(5)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        results.push({
          title: item.displayString || item.name || 'Unknown',
          address: item.displayString || `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
          lat,
          lng,
        });
      }

      if (results.length === 0) {
        setExitError(`No results found for "${q}". Try "Exit 9 I-405" or "I-95 mile marker 42".`);
      }
      setExitResults(results.slice(0, 8));
    } catch (err) {
      console.error('[ExitSearch] Error:', err);
      setExitError('Search failed. Please try again.');
    } finally {
      setExitSearching(false);
    }
  }, [areaCenter.lat, areaCenter.lng]);

  function selectExitResult(result: ExitSearchResult) {
    setExitPin({ lat: result.lat, lng: result.lng, label: result.title });
    setAreaCenter({ lat: result.lat, lng: result.lng });
    setHasSearched(true);
    setZoomToLocation({ lat: result.lat, lng: result.lng, zoom: 15 });
    setSelectedId(null);
    setExitResults([]);
    setTimeout(() => void load(), 0);
  }

  async function load() {
    setError(null);
    setRefreshing(true);
    try {
      const bbox =
        mode === 'route' && routeState.status === 'ready'
          ? routeState.bbox
          : areaBbox;

      const centerForDistance =
        mode === 'route' && routeFromLL
          ? routeFromLL
          : areaCenter;

      const r = await fetchIncidentsByBbox({
        centerForDistance,
        bbox,
        filters,
        cacheTtlMs: refreshMs,
      });
      setIncidents(r.incidents);
      setLastUpdated(r.ts || Date.now());
    } catch (e: any) {
      const msg = e?.message ? String(e.message) : 'Failed to load traffic data.';
      if (/\(429\)/.test(msg)) {
        // Rate-limited upstream: keep what's on screen and retry once it cools off.
        setError(incidents.length > 0 ? null : 'Traffic service is busy — retrying shortly…');
        if (!rateLimitRetryRef.current) {
          rateLimitRetryRef.current = window.setTimeout(() => {
            rateLimitRetryRef.current = null;
            void loadRef.current();
          }, 20_000);
        }
      } else {
        setError(msg);
      }
    } finally {
      setLoading(false);
      // Fade “refresh” state out a beat later so the transition feels intentional.
      window.setTimeout(() => setRefreshing(false), 250);
    }
  }

  // One-shot retry timer for upstream 429s.
  const rateLimitRetryRef = useRef<number | null>(null);
  useEffect(() => () => {
    if (rateLimitRetryRef.current) window.clearTimeout(rateLimitRetryRef.current);
  }, []);

  // Keep a stable ref so the debounced viewport handler always calls the latest version
  const loadRef = useRef(load);
  useEffect(() => { loadRef.current = load; });

  useEffect(() => {
    if (mode === 'area' && !hasSearched) {
      setLoading(false);
      return;
    }
    setLoading(true);
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaCenter.lat, areaCenter.lng, z, filters.join('|'), mode, routeState.status, hasSearched]);

  useEffect(() => {
    if (mode === 'area' && !hasSearched) return;
    const id = window.setInterval(() => {
      void load();
    }, refreshMs);
    return () => window.clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshMs, areaCenter.lat, areaCenter.lng, z, filters.join('|'), mode, routeState.status, hasSearched]);

  const widgetH = Math.max(520, Math.round(height));
  const widgetW = isFiniteNumber(width) ? Math.max(280, Math.round(width)) : undefined;
  const outerStyle: React.CSSProperties = {
    width: widgetW ? `${widgetW}px` : '100%',
    height: `${widgetH}px`,
  };

  const listBase = useMemo(
    () => (mode === 'route' ? routeFilteredIncidents : incidents),
    [mode, routeFilteredIncidents, incidents]
  );

  const list = useMemo(() => listBase.filter((i) => severityFilter.has(i.severity)), [listBase, severityFilter]);

  const reverseCacheRef = useRef<Map<string, string>>(new Map());
  /** Reverse-geocoded "nearby" line per incident id for visible list rows. */
  const [nearbyById, setNearbyById] = useState<Record<string, string>>({});

  const nearbyListIdsKey = useMemo(
    () => list.slice(0, MAX_NEARBY_REVERSE_GEO_ITEMS).map((i: NormalizedIncident) => i.id).join('\0'),
    [list],
  );

  useEffect(() => {
    const incidents = list.slice(0, MAX_NEARBY_REVERSE_GEO_ITEMS) as NormalizedIncident[];
    const allowed = new Set(incidents.map((i) => i.id));
    setNearbyById(() => {
      const next: Record<string, string> = {};
      for (const inc of incidents) {
        const hit = reverseCacheRef.current.get(inc.id);
        if (hit) next[inc.id] = hit;
      }
      return next;
    });

    let cancelled = false;
    (async () => {
      const pending = incidents.filter((inc) => !reverseCacheRef.current.has(inc.id));
      for (let i = 0; i < pending.length && !cancelled; i += NEARBY_REVERSE_BATCH) {
        const batch = pending.slice(i, i + NEARBY_REVERSE_BATCH);
        await Promise.all(
          batch.map(async (inc) => {
            if (cancelled || !allowed.has(inc.id)) return;
            try {
              const r = await reverseGeocode(inc.lat, inc.lng);
              if (cancelled || !allowed.has(inc.id)) return;
              const parts = [r?.street, r?.adminArea5, r?.adminArea3].filter(Boolean);
              const label = parts.length ? parts.join(', ') : null;
              if (label) {
                reverseCacheRef.current.set(inc.id, label);
                setNearbyById((p) => (p[inc.id] === label ? p : { ...p, [inc.id]: label }));
              }
            } catch {
              /* ignore */
            }
          }),
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [nearbyListIdsKey]);

  const countsForListBase = useMemo(() => {
    const counts: Record<Severity, number> = { 1: 0, 2: 0, 3: 0, 4: 0 };
    for (const i of listBase as any[]) counts[i.severity] += 1;
    return counts;
  }, [listBase]);

  useEffect(() => {
    // If the currently selected incident is filtered out, clear the selection to avoid confusion.
    if (selectedId && !list.some((i: any) => i.id === selectedId)) setSelectedId(null);
  }, [severityFilter, list, selectedId]);

  const calcRoute = async () => {
    if (!routeFromLL || !routeToLL) {
      setRouteState({ status: 'error', message: 'Pick both a start and end location.' });
      return;
    }
    setRouteState({ status: 'loading' });
    try {
      const r = await fetchRoutePolyline({ from: routeFromLL, to: routeToLL });
      setRouteState({
        status: 'ready',
        polyline: r.polyline,
        segments: r.segments,
        routeTimeMinutes: r.routeTimeMinutes,
        routeRealTimeMinutes: r.routeRealTimeMinutes,
        routeDelayMinutes: r.routeDelayMinutes,
        bbox: r.bbox,
      });
      setZoomToLocation(undefined);
      setRouteFitKey((k) => k + 1);
    } catch (e: any) {
      setRouteState({ status: 'error', message: e?.message ? String(e.message) : 'Failed to build route.' });
    }
  };

  const clearRoute = () => {
    setRouteFrom('');
    setRouteTo('');
    setRouteFromLL(null);
    setRouteToLL(null);
    setRouteState({ status: 'idle' });
    setZoomToLocation(undefined);
  };

  // Auto-select a meaningful incident after first load so the map shows something beyond center iso.
  const didAutoSelectRef = useRef(false);
  useEffect(() => {
    // In Area mode we want the map to stay fit to the radius bounds, not zoom into a single incident.
    if (mode === 'area') return;
    if (didAutoSelectRef.current) return;
    const candidates = listBase as any[];
    if (!candidates || candidates.length === 0) return;
    const best = candidates.find((i) => i.severity >= 3) || candidates[0];
    if (!best) return;
    didAutoSelectRef.current = true;
    setSelectedId(best.id);
    // With a route on screen the map is fit to the whole route; don't yank it to one incident.
    if (routeState.status !== 'ready') {
      setZoomToLocation({ lat: best.lat, lng: best.lng, zoom: 14 });
    }
  }, [listBase, mode, routeState.status]);

  return (
    <div
      className="prism-widget w-full flex flex-col"
      {...prismWidgetThemeProps(isDark)}
      style={{
        ...outerStyle,
        fontFamily: fontFamily || 'var(--brand-font)',
        borderRadius,
        ['--brand-primary' as any]: accentColor,
      } as React.CSSProperties}
      aria-label="Live traffic widget"
    >
      <WidgetHeader
        title="Live Traffic"
        variant="impressive"
        layout="inline"
        icon={<AlertTriangle className="w-4 h-4" />}
        subtitle={
          !hasSearched && mode === 'area'
            ? 'Search a location to view traffic'
            : lastUpdated
              ? `Last updated: ${minutesAgo(lastUpdated)}`
              : `Fetching latest conditions…`
        }
      />

      {/* Two-panel layout */}
      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        {/* Map (right on desktop) */}
        <div className="h-[380px] md:h-full md:flex-1 md:order-2 min-h-0 relative">
          {/* Map controls (bottom right) */}
          <div className="absolute bottom-3 right-3 z-[500] flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowFlow((v) => {
                  const next = !v;
                  if (!next) {
                    setFlowPolylines([]);
                    setFlowLoading(false);
                  } else if (hasSearched && lastMapBoundsRef.current) {
                    setFlowPolylines([]);
                    setFlowLoading(true);
                    void fetchHereFlow(lastMapBoundsRef.current);
                  }
                  return next;
                });
              }}
              className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold shadow-sm hover:opacity-80"
              style={{
                borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
                background: isDark ? 'rgba(30,41,59,0.9)' : 'rgba(255,255,255,0.92)',
                color: showFlow ? 'var(--text-main)' : 'var(--text-muted)',
                backdropFilter: 'blur(10px)',
              }}
              aria-label="Toggle traffic flow layer"
              title={showFlow ? 'Hide traffic layer' : 'Show traffic layer'}
            >
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Traffic
            </button>

            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium shadow-sm hover:opacity-80"
              style={{
                borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
                background: isDark ? 'rgba(30,41,59,0.9)' : 'rgba(255,255,255,0.92)',
                color: 'var(--text-main)',
                backdropFilter: 'blur(10px)',
              }}
              aria-label="Refresh traffic data"
            >
              <RefreshCw className={['h-3.5 w-3.5', refreshing ? 'animate-spin' : ''].join(' ')} aria-hidden="true" />
              Refresh
            </button>
          </div>

          {showFlow && mode === 'area' && hasSearched && flowLoading && showRoadFlowDetail && (
            <div
              className="absolute bottom-14 right-3 z-[500] inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium shadow-md"
              style={{
                borderColor: isDark ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.08)',
                background: isDark ? 'rgba(26,35,50,0.94)' : 'rgba(255,255,255,0.96)',
                color: 'var(--text-main)',
                backdropFilter: 'blur(10px)',
              }}
              role="status"
              aria-live="polite"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin shrink-0" aria-hidden="true" />
              Loading traffic…
            </div>
          )}

          <div className="w-full h-full">
            {/** Show all route corridor events on the map once a route is ready. */}
            {/** Otherwise (route not built yet), keep the map focused on the selected incident. */}
            {/** Area mode always shows incident markers. */}
            <MapQuestMap

              center={initialCenterRef.current}
              zoom={initialMapZoom}
              darkMode={isDark}
              mapType={mapType}
              height="100%"
              markers={[
                ...(exitPin ? [{
                  lat: exitPin.lat,
                  lng: exitPin.lng,
                  label: exitPin.label,
                  color: '#9333EA',
                  clusterable: false,
                  zIndexOffset: 3000,
                }] : []),
                ...(mode === 'area' ? trafficFog.bubbles : []),
                ...(mode === 'area'
                  ? areaIncidentMarkers
                  : routeState.status === 'ready'
                    ? [
                        ...(routeFromLL ? [{
                          lat: routeFromLL.lat,
                          lng: routeFromLL.lng,
                          label: 'Start',
                          color: '#16A34A',
                          clusterable: false,
                        }] : []),
                        ...(routeToLL ? [{
                          lat: routeToLL.lat,
                          lng: routeToLL.lng,
                          label: 'Destination',
                          color: '#DC2626',
                          clusterable: false,
                        }] : []),
                        ...incidentMarkers,
                      ]
                    : (selectedId ? selectedMapMarker : [])
                ),
              ]}
              clusterMarkers={mode === 'area'}
              clusterIcon={incidentClusterIconDataUri}
              circles={trafficFog.blobs}
              polygons={[]}
              polylines={trafficFlowMapLines}
              interactive={true}
              skipPolygonFitBounds
              zoomToLocation={zoomToLocation}
              fitBounds={
                mode === 'route' && routeState.status === 'ready' && routeState.bbox
                  ? {
                      north: routeState.bbox.lat2,
                      south: routeState.bbox.lat1,
                      east: routeState.bbox.lng2,
                      west: routeState.bbox.lng1,
                      padding: 60,
                      fitKey: routeFitKey,
                    }
                  : undefined
              }
              onBoundsChange={handleBoundsChange}
              routePolyline={routeState.status === 'ready' ? routeState.polyline : undefined}
              showRoute={routeState.status === 'ready'}
              showTraffic={false}
            />
          </div>
        </div>

        {/* Controls/List panel (left on desktop) */}
        <div
          className="w-full md:w-[420px] flex-shrink-0 flex flex-col overflow-hidden border-t md:border-t-0 md:border-r md:order-1"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Fixed controls header */}
          <div className="p-4" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
            {/* Area / Route picker (matches the Listing Tour / Multi-Stop segmented tabs) */}
            <div className="flex p-1 rounded-xl gap-0.5 mb-4" style={{ background: 'var(--bg-input)' }}>
              <button
                type="button"
                onClick={() => setMode('area')}
                className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium transition-colors hover:opacity-80"
                style={{
                  background: mode === 'area' ? `${accentColor}1F` : 'transparent',
                  color: mode === 'area' ? accentColor : 'var(--text-muted)',
                }}
                aria-label="Area mode"
              >
                <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                Area
              </button>
              <button
                type="button"
                onClick={() => setMode('route')}
                className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium transition-colors hover:opacity-80"
                style={{
                  background: mode === 'route' ? `${accentColor}1F` : 'transparent',
                  color: mode === 'route' ? accentColor : 'var(--text-muted)',
                }}
                aria-label="Route mode"
              >
                <Route className="w-3.5 h-3.5" aria-hidden="true" />
                Route
              </button>
            </div>

            {/* Status */}
            {(loading || error) && (
              <div className="mb-3">
                {loading ? (
                  <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-main)' }}>
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    Loading traffic…
                  </div>
                ) : (
                  <div
                    className="inline-flex items-center gap-2 rounded-lg border px-3 py-2 text-sm"
                    style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-main)', background: 'var(--bg-panel)' }}
                  >
                    <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
                    <span>{error}</span>
                  </div>
                )}
              </div>
            )}

            {/* Area search */}
            {mode === 'area' && (
              <div
                className="mb-4 rounded-xl border p-3"
                style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
              >
                <div className="text-xs font-semibold mb-1.5" style={{ color: 'var(--text-muted)' }}>
                  Search location
                </div>
                <div
                  className="rounded-xl flex items-center gap-2.5"
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-subtle)',
                    padding: '10px 12px',
                  }}
                >
                  <MapPin className="w-4 h-4 flex-shrink-0" style={{ color: accentColor }} />
                  <AddressAutocomplete
                    value={areaQuery}
                    onChange={setAreaQuery}
                    placeholder="Search address or place…"
                    darkMode={isDark}
                    className="flex-1"
                    hideIcon
                    onSelect={(a) => {
                      if (typeof a.lat === 'number' && typeof a.lng === 'number') {
                        setAreaCenter({ lat: a.lat, lng: a.lng });
                        setHasSearched(true);
                        // Land at an overview level: hotspots first, road detail on zoom-in.
                        setZoomToLocation({ lat: a.lat, lng: a.lng, zoom: 11 });
                        setSelectedId(null);
                        setTimeout(() => void load(), 0);
                      }
                    }}
                  />
                </div>
                {hasSearched && (
                  <p className="mt-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                    {showRoadFlowDetail
                      ? 'Pan or zoom the map to update road-level traffic in view.'
                      : 'Incident hotspots sized by activity — zoom in for road-by-road traffic flow.'}
                  </p>
                )}
              </div>
            )}

            {/* Exit / Mile Marker Search */}
            <div
              className="mb-4 rounded-xl border p-3"
              style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}
            >
              <div className="flex items-center gap-2 mb-2">
                <Milestone className="w-4 h-4" style={{ color: accentColor }} />
                <span className="text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
                  Exit &amp; Mile Marker Search
                </span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  searchExitOrMileMarker(exitQuery);
                }}
                className="flex items-center gap-2"
              >
                <div
                  className="flex-1 rounded-xl flex items-center gap-2"
                  style={{
                    background: 'var(--bg-input)',
                    border: '1px solid var(--border-subtle)',
                    padding: '8px 10px',
                  }}
                >
                  <Search className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <input
                    type="text"
                    value={exitQuery}
                    onChange={(e) => setExitQuery(e.target.value)}
                    placeholder='e.g. "Exit 9 I-405" or "I-95 mile marker 42"'
                    className="flex-1 bg-transparent text-xs outline-none"
                    style={{ color: 'var(--text-main)' }}
                  />
                </div>
                <button
                  type="submit"
                  disabled={exitSearching || !exitQuery.trim()}
                  className="rounded-xl px-3 py-2 text-xs font-semibold transition-colors flex items-center gap-1.5 hover:brightness-110 transition-all"
                  style={{
                    background: exitQuery.trim() ? accentColor : 'var(--bg-input)',
                    color: exitQuery.trim() ? 'white' : 'var(--text-muted)',
                    opacity: exitSearching ? 0.6 : 1,
                  }}
                >
                  {exitSearching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
                  Find
                </button>
              </form>

              {/* Error */}
              {exitError && (
                <div className="mt-2 text-[11px] px-1" style={{ color: 'var(--color-warning, #f59e0b)' }}>
                  {exitError}
                </div>
              )}

              {/* Results */}
              {exitResults.length > 0 && (
                <div className="mt-2 space-y-1.5 max-h-[200px] overflow-y-auto prism-scrollbar">
                  {exitResults.map((r, i) => (
                    <button
                      key={`${r.lat}-${r.lng}-${i}`}
                      onClick={() => selectExitResult(r)}
                      className="w-full flex items-start gap-2.5 p-2.5 rounded-xl transition-colors text-left hover:bg-[var(--bg-hover)]"
                      style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}
                      onMouseEnter={(e) => (e.currentTarget.style.background = `${accentColor}10`)}
                      onMouseLeave={(e) => (e.currentTarget.style.background = 'var(--bg-input)')}
                    >
                      <Navigation2 className="w-4 h-4 flex-shrink-0 mt-0.5" style={{ color: accentColor }} />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium truncate" style={{ color: 'var(--text-main)' }}>
                          {r.title}
                        </div>
                        <div className="text-[10px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                          {r.address}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Active pin indicator */}
              {exitPin && (
                <div
                  className="mt-2 flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl"
                  style={{ background: `${accentColor}10`, border: `1px solid ${accentColor}30` }}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <MapPin className="w-3.5 h-3.5 flex-shrink-0" style={{ color: accentColor }} />
                    <span className="text-[11px] font-medium truncate" style={{ color: accentColor }}>
                      {exitPin.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExitPin(null)}
                    className="p-0.5 rounded hover:bg-black/10 transition-colors"
                    title="Remove pin"
                  >
                    <X className="w-3 h-3" style={{ color: 'var(--text-muted)' }} />
                  </button>
                </div>
              )}
            </div>

            {/* Route inputs */}
            {mode === 'route' && (
              <div className="mb-4">
                <div className="text-xs font-semibold mb-2" style={{ color: 'var(--text-main)' }}>
                  Route
                </div>
                <div className="space-y-2">
                  <div
                    className="rounded-xl flex items-center gap-2.5"
                    style={{
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      padding: '10px 12px',
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 shadow-sm"
                      style={{ background: accentColor, color: 'white' }}
                    >
                      A
                    </div>
                    <AddressAutocomplete
                      value={routeFrom}
                      onChange={setRouteFrom}
                      placeholder="Start address…"
                      darkMode={isDark}
                      className="flex-1"
                      hideIcon
                      onSelect={(a) => {
                        setRouteFrom(a.displayString);
                        if (typeof a.lat === 'number' && typeof a.lng === 'number') setRouteFromLL({ lat: a.lat, lng: a.lng });
                      }}
                    />
                  </div>
                  <div
                    className="rounded-xl flex items-center gap-2.5"
                    style={{
                      background: 'var(--bg-input)',
                      border: '1px solid var(--border-subtle)',
                      padding: '10px 12px',
                    }}
                  >
                    <div
                      className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 shadow-sm"
                      style={{ background: accentColor, color: 'white' }}
                    >
                      B
                    </div>
                    <AddressAutocomplete
                      value={routeTo}
                      onChange={setRouteTo}
                      placeholder="End address…"
                      darkMode={isDark}
                      className="flex-1"
                      hideIcon
                      onSelect={(a) => {
                        setRouteTo(a.displayString);
                        if (typeof a.lat === 'number' && typeof a.lng === 'number') setRouteToLL({ lat: a.lat, lng: a.lng });
                      }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-3">
                    <label className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      Corridor (mi):{' '}
                      <input
                        type="number"
                        min={1}
                        max={50}
                        step={1}
                        value={corridorMiles}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          const n = Number.isFinite(v) ? v : 1;
                          setCorridorMiles(Math.max(1, Math.min(50, Math.round(n))));
                        }}
                        className="ml-2 w-20 rounded-md border px-2 py-1 text-xs"
                        style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-input)', color: 'var(--text-main)' }}
                      />
                    </label>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void calcRoute()}
                        className="flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-semibold hover:brightness-110 transition-all"
                        style={{
                          borderColor: 'transparent',
                          background: 'var(--brand-primary)',
                          color: 'white',
                        }}
                        disabled={routeState.status === 'loading'}
                      >
                        {routeState.status === 'loading' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                        Route
                      </button>
                      <button
                        type="button"
                        onClick={clearRoute}
                        className="rounded-lg border px-3 py-2 text-xs font-semibold hover:opacity-80"
                        style={{
                          borderColor: 'var(--border-subtle)',
                          background: 'transparent',
                          color: 'var(--text-muted)',
                        }}
                        aria-label="Clear route"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  {routeState.status === 'ready' && (
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {typeof routeState.routeRealTimeMinutes === 'number' && typeof routeState.routeTimeMinutes === 'number' ? (
                        <>
                          ETA: <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{routeState.routeRealTimeMinutes} min</span>
                          {' · '}
                          Delay vs typical:{' '}
                          <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>
                            +{routeState.routeDelayMinutes ?? 0} min
                          </span>
                        </>
                      ) : (
                        <>Route computed.</>
                      )}
                    </div>
                  )}
                  {routeState.status === 'error' && (
                    <div className="text-xs" style={{ color: 'var(--color-error)' }}>
                      {routeState.message}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Summary + Filter */}
            {(hasSearched || mode === 'route') && <div>
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Events:{' '}
                  <span style={{ color: 'var(--text-main)', fontWeight: 600 }}>{list.length}</span>
                  <span style={{ color: 'var(--text-muted)' }}> / {listBase.length}</span>
                </div>
                <select
                  value={
                    [1, 2, 3, 4].every((s) => severityFilter.has(s as Severity))
                      ? 'all'
                      : severityFilter.size === 1
                        ? String([...severityFilter][0])
                        : 'custom'
                  }
                  onChange={(e) => {
                    const v = e.target.value;
                    if (v === 'all') {
                      setSeverityFilter(new Set<Severity>([1, 2, 3, 4]));
                    } else if (v === 'critical') {
                      setSeverityFilter(new Set<Severity>([4]));
                    } else if (v === 'major') {
                      setSeverityFilter(new Set<Severity>([3, 4]));
                    } else if (v === 'minor') {
                      setSeverityFilter(new Set<Severity>([2, 3, 4]));
                    } else if (v === 'low') {
                      setSeverityFilter(new Set<Severity>([1, 2, 3, 4]));
                    }
                  }}
                  className="rounded-lg border px-2.5 py-1.5 text-xs font-semibold outline-none cursor-pointer"
                  style={{
                    borderColor: 'var(--border-subtle)',
                    background: 'var(--bg-input)',
                    color: 'var(--text-main)',
                  }}
                  aria-label="Filter events by severity"
                >
                  <option value="all">All severities ({listBase.length})</option>
                  <option value="critical">Critical only ({countsForListBase[4]})</option>
                  <option value="major">Major+ ({(countsForListBase[3] ?? 0) + (countsForListBase[4] ?? 0)})</option>
                  <option value="minor">Minor+ ({(countsForListBase[2] ?? 0) + (countsForListBase[3] ?? 0) + (countsForListBase[4] ?? 0)})</option>
                </select>
              </div>
            </div>}
          </div>

          {/* Scrollable events list */}
          <div className="flex-1 min-h-0 overflow-y-auto prism-scrollbar p-4">
            {(mode === 'area' && !hasSearched) ? (
              <div className="rounded-xl border px-5 py-6 text-center" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)' }}>
                <Search className="w-8 h-8 mx-auto mb-3" style={{ color: 'var(--text-muted)', opacity: 0.5 }} />
                <p className="text-sm font-medium" style={{ color: 'var(--text-main)' }}>Search for a location</p>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>Enter an address or city above to view nearby traffic conditions and incidents.</p>
              </div>
            ) : (!loading && !error && list.length === 0) ? (
              <div className="rounded-xl border px-4 py-3 text-sm" style={{ borderColor: 'var(--border-subtle)', background: 'var(--bg-panel)', color: 'var(--text-main)' }}>
                No events reported — traffic is clear!
              </div>
            ) : (
              <>
                <ul className="space-y-2" aria-label="Traffic events list">
                  {list.slice(0, 120).map((i: any) => {
                    const isSelected = selectedId === i.id;
                    const markerColor = kindMarkerColor(i.kind);
                    const iconUrl = incidentIconDataUri(i.kind, markerColor);

                    const locLine =
                      i.between
                        ? `${i.road ? i.road + ' ' : ''}between ${i.between}`
                        : i.road && i.crossStreet
                          ? `${i.road} @ ${i.crossStreet}`
                          : i.road
                            ? i.road
                            : i.crossStreet
                              ? i.crossStreet
                              : null;

                    const primaryLine = locLine || i.shortDesc;

                    // Event copy on every row: location as headline when known, then short + full details.
                    const descriptionLines: string[] = [];
                    if (locLine && i.shortDesc && i.shortDesc !== locLine) {
                      descriptionLines.push(i.shortDesc);
                    }
                    if (i.fullDesc?.trim()) {
                      const fd = i.fullDesc.trim();
                      if (fd !== primaryLine && !descriptionLines.includes(fd)) {
                        descriptionLines.push(fd);
                      }
                    }

                    const metaLineParts: string[] = [];
                    if (descriptionLines.length === 0 && i.direction) metaLineParts.push(i.direction);
                    if (mode === 'route' && typeof i.delayMinutes === 'number' && i.delayMinutes > 0) {
                      metaLineParts.push(`+${i.delayMinutes} min delay`);
                    }
                    const metaLine = metaLineParts.length > 0 ? metaLineParts.join(' · ') : null;

                    return (
                      <li
                        key={i.id}
                        onClick={() => {
                          setSelectedId(i.id);
                          setZoomToLocation({ lat: i.lat, lng: i.lng, zoom: 15 });
                        }}
                        className={[
                          'rounded-xl border p-2 cursor-pointer',
                          'transition-colors duration-150',
                          isSelected ? 'bg-[var(--bg-panel)]' : 'bg-[var(--bg-panel)] hover:bg-[var(--bg-hover)]',
                        ].join(' ')}
                        style={{
                          borderColor: isSelected ? 'rgba(59,130,246,0.35)' : 'var(--border-subtle)',
                          opacity: refreshing ? 0.85 : 1,
                          boxShadow: isSelected ? '0 0 0 2px rgba(59,130,246,0.25)' : 'none',
                        }}
                      >
                        <div className="flex items-start gap-2">
                          <img
                            src={iconUrl}
                            alt=""
                            className="mt-0.5 h-6 w-6 flex-shrink-0"
                            style={{ borderRadius: 999 }}
                          />
                          <div className="min-w-0">
                            <div className="text-sm font-semibold" style={{ color: 'var(--text-main)' }}>
                              {primaryLine}
                            </div>
                            {descriptionLines.map((line, idx) => (
                              <div
                                key={`${i.id}-desc-${idx}`}
                                className="mt-1 text-xs leading-snug break-words"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {line}
                                {idx === 0 && i.direction ? ` · ${i.direction}` : ''}
                              </div>
                            ))}
                            {metaLine && (
                              <div className="mt-1 text-xs leading-5" style={{ color: 'var(--text-muted)' }}>
                                {metaLine}
                              </div>
                            )}
                            {nearbyById[i.id] && (
                              <div className="mt-2 text-xs leading-snug break-words" style={{ color: 'var(--text-muted)' }}>
                                Nearby: {nearbyById[i.id]}
                              </div>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {list.length > 10 && (
                  <div className="mt-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                    Scroll to view more
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>

      {/* Footer */}
      <div className="prism-footer">
        <span aria-label="Powered by MapQuest">Powered by</span>
        <MapQuestPoweredLogo darkMode={isDark} />
      </div>
    </div>
  );
}

