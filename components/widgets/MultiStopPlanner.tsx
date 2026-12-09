// components/widgets/MultiStopPlanner.tsx
'use client';

import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import {
  Plus, Trash2, GripVertical, Loader2, RotateCcw, Route,
  Sparkles, Clock, Check, AlertTriangle, XCircle,
  Download, Share2, Shuffle, Navigation, MoreHorizontal,
  MapPin, Timer, TrendingDown, List, ArrowRight,
  Edit3, CornerDownRight, Waypoints, Calendar
} from 'lucide-react';
import { geocode, getDirections, getMultiStopDirections, reverseGeocode, searchPlaces, optimizeRoute, postRouteMatrixAllToAll } from '@/lib/mapquest';
import { buildOfficialTrafficSegmentsFromDirectionsResult } from '@/lib/mapquestTrafficFlow';
import type { TrafficRouteSegment } from '@/lib/truckRouteTrafficSegments';
import { markerPinColorForIndex, numberedPinIconDataUri } from '@/lib/mapMarkerIcons';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import AddressAutocomplete from '../AddressAutocomplete';
import WidgetHeader from './WidgetHeader';
import { resolveMapCenter, type DemoMapProps } from '@/lib/demo/mapDefaults';
import { getFiftyStopDemo, getFiveStopDemo, type MultiStopDemoSeed } from '@/lib/demo/multiStopDemoStops';
import { DEFAULT_DEMO_REGION_ID } from '@/lib/demo/demoRegions';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';
import { replacePolylineSegment, spliceColoredRouteSegments } from '@/lib/maplibre/geo';

type SegmentRouteSettings = {
  routeType: 'fastest' | 'shortest';
  avoidHighways: boolean;
  avoidTolls: boolean;
};

const DEFAULT_SEGMENT_SETTINGS: SegmentRouteSettings = {
  routeType: 'fastest',
  avoidHighways: false,
  avoidTolls: false,
};

/** Use MapQuest Optimized Route API instead of local matrix search. */
const OPTIMIZE_API_THRESHOLD = 10;
const ROUTE_MATRIX_NODE_CAP = 25;

function parseAllToAllTimeMatrix(data: unknown, n: number): number[][] | null {
  const time = (data as { time?: unknown })?.time;
  if (Array.isArray(time) && time.length > 0 && Array.isArray(time[0])) {
    return time as number[][];
  }
  if (Array.isArray(time) && time.length === n * n) {
    const matrix: number[][] = [];
    for (let i = 0; i < n; i++) matrix.push((time as number[]).slice(i * n, (i + 1) * n));
    return matrix;
  }
  return null;
}

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3959;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Rough drive-time estimate when matrix API is unavailable (30 mph average). */
function haversineDriveMinutes(lat1: number, lng1: number, lat2: number, lng2: number): number {
  return (haversineMiles(lat1, lng1, lat2, lng2) / 30) * 60;
}

interface Stop {
  id: string;
  address: string;
  lat?: number;
  lng?: number;
  geocoded?: boolean;
  duration: number;
  eta?: Date;
  // Optional delivery window (local time)
  windowEnabled?: boolean;
  windowStart?: string; // HH:MM
  windowEnd?: string; // HH:MM
  // Computed scheduling fields (based on departure time + route travel + stop duration + wait)
  arrivalTime?: Date; // raw arrival before waiting
  departureAt?: Date; // when leaving this stop
  windowStatus?: 'on-time' | 'tight' | 'early-wait' | 'late' | 'no-window';
  buffer?: number; // minutes until window closes (from service start)
  waitTime?: number; // minutes waiting if early
  lateBy?: number; // minutes late if missed
}

interface LegInfo {
  from: string;
  to: string;
  distance: number;
  time: number;
  trafficCondition?: 'light' | 'moderate' | 'heavy';
  routeType?: 'fastest' | 'shortest';
  avoidHighways?: boolean;
  avoidTolls?: boolean;
}

interface RouteResult {
  totalDistance: number;
  totalTime: number;
  legs: LegInfo[];
  shapePoints?: { lat: number; lng: number }[];
  legIndexes?: number[];
  trafficSegments?: TrafficRouteSegment[];
}

function buildLegInfos(validStops: Stop[], apiLegs: { distance?: number; time?: number }[]): LegInfo[] {
  const legs: LegInfo[] = [];
  for (let i = 0; i < validStops.length - 1; i++) {
    const leg = apiLegs[i];
    const distance = leg?.distance ?? 0;
    const timeMin = (leg?.time ?? 0) / 60;
    const expectedTime = distance * 2;
    let trafficCondition: 'light' | 'moderate' | 'heavy' = 'light';
    if (timeMin > expectedTime * 1.3) trafficCondition = 'heavy';
    else if (timeMin > expectedTime * 1.1) trafficCondition = 'moderate';
    legs.push({
      from: validStops[i].address,
      to: validStops[i + 1].address,
      distance,
      time: timeMin,
      trafficCondition,
    });
  }
  return legs;
}

async function fetchRouteForStops(
  validStops: Stop[],
  routeType: 'fastest' | 'shortest',
  departureTime: Date,
): Promise<RouteResult | null> {
  const locations = validStops.map((s) => ({ lat: s.lat!, lng: s.lng! }));
  const directions = await getMultiStopDirections(locations, routeType, departureTime);
  if (!directions) return null;

  let legs = buildLegInfos(validStops, directions.legs || []);
  if (legs.length === 0 && validStops.length >= 2) {
    legs = [{
      from: validStops[0].address,
      to: validStops[validStops.length - 1].address,
      distance: directions.distance,
      time: directions.time,
    }];
  }

  const trafficSegments = buildOfficialTrafficSegmentsFromDirectionsResult({
    shapePoints: directions.shapePoints,
    maneuverIndexes: directions.maneuverIndexes,
    legIndexes: directions.legIndexes,
    legs: directions.legs,
    timeSeconds: directions.timeSeconds,
    realTimeSeconds: directions.realTimeSeconds,
  });

  return {
    totalDistance: directions.distance,
    totalTime: directions.time,
    legs,
    shapePoints: directions.shapePoints,
    legIndexes: directions.legIndexes,
    trafficSegments,
  };
}


interface MultiStopPlannerProps extends DemoMapProps {
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
  maxStops?: number;
  galleryAutoLoadDemo?: boolean;
  galleryDemoResetKey?: number;
}


/** 1-based index of a stop in the full planner list (matches sidebar order). */
function listStopSequenceNumber(allStops: Stop[], stop: Stop): number {
  const i = allStops.findIndex((s) => s.id === stop.id);
  return i >= 0 ? i + 1 : 0;
}

export default function MultiStopPlanner({
  accentColor = '#3B82F6',
  darkMode = false,
  mapType,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  maxStops = 25,
  defaultMapCenter,
  defaultMapZoom,
  demoRegionId = DEFAULT_DEMO_REGION_ID,
  galleryAutoLoadDemo = false,
  galleryDemoResetKey = 0,
}: MultiStopPlannerProps) {
  const [stops, setStops] = useState<Stop[]>([
    { id: '1', address: '', duration: 0 },
    { id: '2', address: '', duration: 0 },
  ]);
  const stopsRef = useRef(stops);
  stopsRef.current = stops;
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const dragNode = useRef<HTMLDivElement | null>(null);

  // UI State
  const [originalRoute, setOriginalRoute] = useState<{ distance: number; time: number } | null>(null);
  const [departureTime, setDepartureTime] = useState<Date>(new Date());
  const [showMoreMenu, setShowMoreMenu] = useState(false);
  const [copySuccess, setCopySuccess] = useState(false);
  const [selectedRouteType, setSelectedRouteType] = useState<'fastest' | 'shortest' | 'balanced'>('fastest');
  const [sidebarView, setSidebarView] = useState<'stops' | 'route' | 'segments'>('stops');
  const [segmentSettings, setSegmentSettings] = useState<Record<number, SegmentRouteSettings>>({});
  const [segmentRoutingIndex, setSegmentRoutingIndex] = useState<number | null>(null);
  const segmentRequestRef = useRef(0);
  const [highlightedSegment, setHighlightedSegment] = useState<number | null>(null);
  const [showDeparturePicker, setShowDeparturePicker] = useState(false);
  const [openWindowStopId, setOpenWindowStopId] = useState<string | null>(null);

  const moreMenuRef = useRef<HTMLDivElement | null>(null);
  const departurePickerRef = useRef<HTMLDivElement | null>(null);
  const mapPanelRef = useRef<HTMLDivElement | null>(null);
  const mapPinPromptRef = useRef<HTMLDivElement | null>(null);
  const [mapPinPrompt, setMapPinPrompt] = useState<null | { x: number; y: number; lat: number; lng: number }>(null);

  const inputBg = darkMode ? 'bg-gray-700' : 'bg-gray-50';
  const textColor = darkMode ? 'text-white' : 'text-gray-900';
  const mutedText = darkMode ? 'text-gray-200' : 'text-gray-500';
  // In dark mode the input bg is also gray-700, so we need a lighter border to keep fields visible.
  const borderColor = darkMode ? 'border-gray-500/60' : 'border-gray-200';
  const border = 'var(--border-subtle)';
  const textMain = darkMode ? '#F1F5F9' : 'var(--text-main)';
  const textMuted = darkMode ? '#A8B8CC' : 'var(--text-muted)';
  const buttonMuted = darkMode ? '#94A3B8' : 'var(--text-muted)';
  const bgWidget = 'var(--bg-widget)';

  const pad2 = (n: number) => n.toString().padStart(2, '0');
  const departureDateValue = `${departureTime.getFullYear()}-${pad2(departureTime.getMonth() + 1)}-${pad2(departureTime.getDate())}`;
  const departureTimeValue = `${pad2(departureTime.getHours())}:${pad2(departureTime.getMinutes())}`;
  const setDepartureFromParts = (dateStr: string, timeStr: string) => {
    if (!dateStr || !timeStr) return;
    const next = new Date(`${dateStr}T${timeStr}:00`);
    if (!isNaN(next.getTime())) setDepartureTime(next);
  };

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (showMoreMenu && moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setShowMoreMenu(false);
      }
      if (showDeparturePicker && departurePickerRef.current && !departurePickerRef.current.contains(target)) {
        setShowDeparturePicker(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [showMoreMenu, showDeparturePicker]);

  useEffect(() => {
    if (!mapPinPrompt) return;
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (mapPinPromptRef.current && mapPinPromptRef.current.contains(target)) return;
      setMapPinPrompt(null);
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, [mapPinPrompt]);

  const addStop = () => {
    if (stops.length < maxStops) {
      setStops([...stops, { id: Date.now().toString(), address: '', duration: 0 }]);
      setRouteResult(null);
    }
  };

  /** True if we can place a map pin: fill the next empty row, or append if there is room. */
  const canPlaceStopFromMap = useCallback(
    (list: Stop[]) =>
      list.some((s) => s.lat == null || s.lng == null) || list.length < maxStops,
    [maxStops]
  );

  const addStopAtLatLng = useCallback(
    async (lat: number, lng: number) => {
      if (!canPlaceStopFromMap(stopsRef.current)) {
        setError('Maximum number of stops reached.');
        return;
      }
      let useLat = lat;
      let useLng = lng;
      let address = '';
      try {
        const loc = await reverseGeocode(lat, lng);
        if (loc) {
          useLat = loc.lat ?? lat;
          useLng = loc.lng ?? lng;
          const street = String((loc as { street?: string }).street || '').trim();
          const city = String((loc as { adminArea5?: string }).adminArea5 || '').trim();
          const state = String((loc as { adminArea3?: string }).adminArea3 || '').trim();
          const line2 = [city, state].filter(Boolean).join(', ');
          address = [street, line2].filter(Boolean).join(', ').trim();
        }
      } catch {
        /* keep coordinates fallback */
      }
      if (!address) address = `${useLat.toFixed(5)}, ${useLng.toFixed(5)}`;
      setStops((prev) => {
        if (!canPlaceStopFromMap(prev)) return prev;
        const emptyIdx = prev.findIndex((s) => s.lat == null || s.lng == null);
        if (emptyIdx !== -1) {
          return prev.map((s, i) =>
            i === emptyIdx
              ? { ...s, address, lat: useLat, lng: useLng, geocoded: true }
              : s
          );
        }
        if (prev.length >= maxStops) return prev;
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        return [
          ...prev,
          { id, address, lat: useLat, lng: useLng, geocoded: true, duration: 0 },
        ];
      });
      setRouteResult(null);
      setError(null);
    },
    [maxStops, canPlaceStopFromMap]
  );

  const handleMapRightClick = useCallback(
    (lat: number, lng: number, meta?: { clientX: number; clientY: number }) => {
      if (!canPlaceStopFromMap(stopsRef.current)) {
        setError('Maximum number of stops reached.');
        return;
      }
      setError(null);
      const rect = mapPanelRef.current?.getBoundingClientRect();
      const x = rect ? (meta?.clientX ?? 0) - rect.left : 16;
      const y = rect ? (meta?.clientY ?? 0) - rect.top : 16;
      setMapPinPrompt({ x, y, lat, lng });
    },
    [canPlaceStopFromMap]
  );

  const removeStop = (id: string) => {
    if (stops.length > 2) {
      setStops(stops.filter(s => s.id !== id));
      setRouteResult(null);
    }
  };

  const clearAllStops = () => {
    setStops([
      { id: '1', address: '', duration: 0 },
      { id: '2', address: '', duration: 0 },
    ]);
    setRouteResult(null);
    setOriginalRoute(null);
    setShowMoreMenu(false);
    setSidebarView('stops');
    setSegmentSettings({});
    setOpenWindowStopId(null);
    setMapPinPrompt(null);
  };

  const updateStop = (id: string, address: string, lat?: number, lng?: number) => {
    setStops(stops.map(s => s.id === id ? { 
      ...s, 
      address, 
      geocoded: lat !== undefined && lng !== undefined,
      lat,
      lng,
    } : s));
    setRouteResult(null);
  };

  const updateStopDetails = (id: string, updates: Partial<Stop>) => {
    setStops(stops.map(s => s.id === id ? { ...s, ...updates } : s));
    if (routeResult) {
      calculateETAs(stops.map(s => s.id === id ? { ...s, ...updates } : s), routeResult);
    }
  };

  const parseTimeToMinutes = (t: string): number | null => {
    const parts = t.split(':').map(Number);
    if (parts.length < 2) return null;
    const [h, m] = parts;
    if (!Number.isFinite(h) || !Number.isFinite(m)) return null;
    if (h < 0 || h > 23 || m < 0 || m > 59) return null;
    return h * 60 + m;
  };

  const addMinutes = (d: Date, mins: number) => new Date(d.getTime() + mins * 60 * 1000);

  const timeOnDepartureDate = (minsFromMidnight: number): Date => {
    const base = new Date(departureTime);
    base.setHours(0, 0, 0, 0);
    return addMinutes(base, minsFromMidnight);
  };

  const calculateETAs = (stopsToCalc: Stop[], result: RouteResult) => {
    // Only compute ETAs for geocoded stops, in route order.
    const geocoded = stopsToCalc.filter(s => s.lat !== undefined && s.lng !== undefined);
    if (geocoded.length < 1) {
      setStops(stopsToCalc.map(s => ({ ...s, eta: undefined, arrivalTime: undefined, departureAt: undefined, windowStatus: undefined, buffer: undefined, waitTime: undefined, lateBy: undefined })));
      return;
    }

    let current = new Date(departureTime);
    const computedById = new Map<string, Partial<Stop>>();
    let legIdx = 0;

    for (let i = 0; i < geocoded.length; i++) {
      const stop = geocoded[i];
      if (i > 0 && result.legs[legIdx]) {
        current = addMinutes(current, result.legs[legIdx].time);
        legIdx += 1;
      }

      const arrivalTime = new Date(current);

      // Window logic
      let windowStatus: Stop['windowStatus'] = stop.windowEnabled ? 'on-time' : 'no-window';
      let waitTime = 0;
      let lateBy = 0;
      let buffer: number | undefined = undefined;

      let serviceStart = new Date(arrivalTime);

      if (stop.windowEnabled && stop.windowStart && stop.windowEnd) {
        const startMin = parseTimeToMinutes(stop.windowStart);
        const endMin = parseTimeToMinutes(stop.windowEnd);
        if (startMin !== null && endMin !== null) {
          const windowStart = timeOnDepartureDate(startMin);
          const windowEnd = timeOnDepartureDate(endMin);

          if (arrivalTime < windowStart) {
            waitTime = Math.round((windowStart.getTime() - arrivalTime.getTime()) / 60000);
            serviceStart = windowStart;
            windowStatus = 'early-wait';
          } else {
            serviceStart = arrivalTime;
          }

          if (serviceStart > windowEnd) {
            lateBy = Math.round((serviceStart.getTime() - windowEnd.getTime()) / 60000);
            windowStatus = 'late';
          } else {
            buffer = Math.round((windowEnd.getTime() - serviceStart.getTime()) / 60000);
            if (windowStatus !== 'early-wait') {
              windowStatus = buffer <= 10 ? 'tight' : 'on-time';
            }
          }
        }
      }

      const eta = new Date(serviceStart);
      const departureAt = addMinutes(serviceStart, stop.duration);
      current = new Date(departureAt);

      computedById.set(stop.id, {
        arrivalTime,
        eta,
        departureAt,
        windowStatus,
        buffer,
        waitTime: waitTime || undefined,
        lateBy: lateBy || undefined,
      });
    }

    const merged = stopsToCalc.map(s => {
      const computed = computedById.get(s.id);
      if (!computed) {
        return { ...s, eta: undefined, arrivalTime: undefined, departureAt: undefined, windowStatus: undefined, buffer: undefined, waitTime: undefined, lateBy: undefined };
      }
      return { ...s, ...computed };
    });

    setStops(merged);
  };


  // Drag handlers
  const handleDragStart = (e: React.DragEvent, index: number) => {
    setDraggedIndex(index);
    dragNode.current = e.target as HTMLDivElement;
    e.dataTransfer.effectAllowed = 'move';
    setTimeout(() => { if (dragNode.current) dragNode.current.style.opacity = '0.5'; }, 0);
  };

  const handleDragEnter = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    if (draggedIndex !== null && draggedIndex !== index) setDragOverIndex(index);
  };

  const handleDrop = (e: React.DragEvent, dropIndex: number) => {
    e.preventDefault();
    if (draggedIndex === null || draggedIndex === dropIndex) {
      resetDragState();
      return;
    }
    const newStops = [...stops];
    const [draggedStop] = newStops.splice(draggedIndex, 1);
    newStops.splice(dropIndex, 0, draggedStop);
    setStops(newStops);
    resetDragState();
    // Clear route result - user needs to click "Recalculate" or "Optimize" to update
    setRouteResult(null);
    setOriginalRoute(null);
    setOpenWindowStopId(null);
  };

  const resetDragState = () => {
    if (dragNode.current) dragNode.current.style.opacity = '1';
    setDraggedIndex(null);
    setDragOverIndex(null);
    dragNode.current = null;
  };

  const geocodeStops = async (stopsToGeocode: Stop[]): Promise<Stop[]> => {
    return Promise.all(stopsToGeocode.map(async (stop) => {
      if (stop.geocoded && stop.lat && stop.lng) return stop;
      if (!stop.address.trim()) return stop;
      try {
        const result = await geocode(stop.address);
        if (result?.lat && result?.lng) {
          return { ...stop, lat: result.lat, lng: result.lng, geocoded: true };
        }
      } catch (err) { console.error('Geocode error:', err); }
      return stop;
    }));
  };

  const calculateRouteForStops = async (stopsToCalc: Stop[], routeType: 'fastest' | 'shortest' = 'fastest') => {
    setLoading(true);
    setError(null);
    setHighlightedSegment(null);
    try {
      const geocodedStops = await geocodeStops(stopsToCalc);
      setStops(geocodedStops);
      const validStops = geocodedStops.filter(s => s.lat && s.lng);
      if (validStops.length < 2) throw new Error('Need at least 2 valid addresses');

      const result = await fetchRouteForStops(validStops, routeType, departureTime);
      if (!result) throw new Error('Could not calculate route');

      setRouteResult(result);
      setSegmentSettings({});
      if (!originalRoute) setOriginalRoute({ distance: result.totalDistance, time: result.totalTime });
      calculateETAs(geocodedStops, result);
      // Don't auto-switch tabs - let user control their view
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to calculate route');
    } finally {
      setLoading(false);
    }
  };

  const calculateRoute = () => calculateRouteForStops(stops, selectedRouteType === 'balanced' ? 'fastest' : selectedRouteType);

  // Build a travel-time matrix (single routematrix call for small sets; estimates for large sets).
  const buildDistanceMatrix = async (stopsForMatrix: Stop[]): Promise<number[][]> => {
    const n = stopsForMatrix.length;
    const locations = stopsForMatrix.map((s) => ({ lat: s.lat!, lng: s.lng! }));

    if (n <= ROUTE_MATRIX_NODE_CAP) {
      try {
        const data = await postRouteMatrixAllToAll(locations);
        const parsed = parseAllToAllTimeMatrix(data, n);
        if (parsed) return parsed;
      } catch (err) {
        console.warn('[MultiStopPlanner] Route matrix failed, using distance estimates.', err);
      }
    }

    const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        matrix[i][j] = haversineDriveMinutes(
          locations[i].lat,
          locations[i].lng,
          locations[j].lat,
          locations[j].lng,
        );
      }
    }
    return matrix;
  };

  // Optimize route using MapQuest API (large) or local search (small).
  const optimizeStopOrder = async (stopsToOptimize: Stop[]): Promise<Stop[]> => {
    if (stopsToOptimize.length <= 2) return stopsToOptimize;

    if (stopsToOptimize.length >= OPTIMIZE_API_THRESHOLD) {
      const locations = stopsToOptimize.map((s) => ({ lat: s.lat!, lng: s.lng! }));
      const optimized = await optimizeRoute(locations);
      const seq = optimized?.locationSequence;
      if (seq && seq.length === stopsToOptimize.length) {
        return seq.map((i) => stopsToOptimize[i]);
      }
      throw new Error('MapQuest could not optimize this route. Try fewer stops or click Get Route first.');
    }

    // Build distance matrix using routematrix (not thousands of direction calls).
    const distanceMatrix = await buildDistanceMatrix(stopsToOptimize);
    
    const scoreOrder = (indices: number[]) => {
      // Score includes travel + stop duration + wait + window penalties.
      let current = new Date(departureTime);
      let travel = 0;
      let stopTime = 0;
      let waitTotal = 0;
      let latePenalty = 0;
      let tightPenalty = 0;

      for (let i = 0; i < indices.length; i++) {
        const idx = indices[i];
        const stop = stopsToOptimize[idx];
        if (i > 0) {
          const prev = indices[i - 1];
          const legMins = distanceMatrix[prev][idx];
          travel += legMins;
          current = addMinutes(current, legMins);
        }

        const arrival = new Date(current);
        let serviceStart = new Date(arrival);
        let wait = 0;
        let lateBy = 0;
        let buffer: number | null = null;

        if (stop.windowEnabled && stop.windowStart && stop.windowEnd) {
          const startMin = parseTimeToMinutes(stop.windowStart);
          const endMin = parseTimeToMinutes(stop.windowEnd);
          if (startMin !== null && endMin !== null) {
            const ws = timeOnDepartureDate(startMin);
            const we = timeOnDepartureDate(endMin);
            if (arrival < ws) {
              wait = (ws.getTime() - arrival.getTime()) / 60000;
              serviceStart = ws;
            }
            if (serviceStart > we) {
              lateBy = (serviceStart.getTime() - we.getTime()) / 60000;
            } else {
              buffer = (we.getTime() - serviceStart.getTime()) / 60000;
            }
          }
        }

        waitTotal += wait;
        stopTime += stop.duration;
        if (lateBy > 0) latePenalty += lateBy;
        if (buffer !== null && buffer <= 10) tightPenalty += 1;

        current = addMinutes(serviceStart, stop.duration);
      }

      const score = travel + stopTime + waitTotal * 2 + latePenalty * 10000 + tightPenalty * 25;
      return { score, latePenalty, waitTotal, travel, stopTime, tightPenalty };
    };

    // Keep first stop fixed (starting point), optimize the rest
    const n = stopsToOptimize.length;
    const restIndices = Array.from({ length: n - 1 }, (_, i) => i + 1);
    
    // For small sets (up to 7 stops to permute), try all permutations
    if (restIndices.length <= 7) {
      const permute = (arr: number[]): number[][] => {
        if (arr.length <= 1) return [arr];
        const result: number[][] = [];
        for (let i = 0; i < arr.length; i++) {
          const current = arr[i];
          const remaining = [...arr.slice(0, i), ...arr.slice(i + 1)];
          const perms = permute(remaining);
          for (const perm of perms) {
            result.push([current, ...perm]);
          }
        }
        return result;
      };

      const allPermutations = permute(restIndices);
      let bestOrder = restIndices;
      let bestScore = Infinity;
      let bestLate = Infinity;

      for (const perm of allPermutations) {
        const fullRoute = [0, ...perm]; // 0 is the first stop (fixed)
        const s = scoreOrder(fullRoute);
        // Prefer feasible (no late) routes; otherwise pick least-late then best score.
        const late = s.latePenalty;
        if (late === 0 && (bestLate !== 0 || s.score < bestScore)) {
          bestLate = 0;
          bestScore = s.score;
          bestOrder = perm;
        } else if (late > 0 && bestLate !== 0) {
          if (late < bestLate || (late === bestLate && s.score < bestScore)) {
            bestLate = late;
            bestScore = s.score;
            bestOrder = perm;
          }
        }
      }

      console.log(`🔍 Checked ${allPermutations.length} permutations using real routes`);
      const optimalIndices = [0, ...bestOrder];
      return optimalIndices.map(i => stopsToOptimize[i]);
    }
    
    // For larger sets, use nearest neighbor with real distances
    const optimizedIndices: number[] = [0]; // Start with first stop
    const remaining = new Set(restIndices);
    
    while (remaining.size > 0) {
      const current = optimizedIndices[optimizedIndices.length - 1];
      let bestNext = -1;
      let bestScore = Infinity;
      
      for (const next of remaining) {
        // Greedy: evaluate immediate candidate using scoring (includes window pressure)
        const candidate = [...optimizedIndices, next];
        const s = scoreOrder(candidate);
        if (s.score < bestScore) {
          bestScore = s.score;
          bestNext = next;
        }
      }
      
      if (bestNext !== -1) {
        optimizedIndices.push(bestNext);
        remaining.delete(bestNext);
      } else {
        // Fallback: just add remaining in order
        for (const r of remaining) {
          optimizedIndices.push(r);
        }
        break;
      }
    }
    
    return optimizedIndices.map(i => stopsToOptimize[i]);
  };

  const handleOptimizeRoute = async () => {
    const currentValidStops = stops.filter(s => s.lat && s.lng);
    if (currentValidStops.length < 3) { 
      setError('Need at least 3 geocoded stops to optimize. Click "Get Route" first.'); 
      return; 
    }

    setOptimizing(true);
    setError(null);
    setHighlightedSegment(null);
    
    console.log('═══════════════════════════════════════════');
    console.log('🚀 ROUTE OPTIMIZATION STARTED');
    console.log('═══════════════════════════════════════════');
    console.log('📍 Original stop order:');
    currentValidStops.forEach((s, i) => console.log(`   ${i + 1}. ${s.address}`));
    
    try {
      // Save original route metrics if not already saved
      if (!originalRoute && routeResult) {
        setOriginalRoute({ distance: routeResult.totalDistance, time: routeResult.totalTime });
      } else if (!originalRoute) {
        const original = await fetchRouteForStops(currentValidStops, 'fastest', departureTime);
        if (original) {
          setOriginalRoute({ distance: original.totalDistance, time: original.totalTime });
          console.log(`📊 Original route: ${original.totalDistance.toFixed(1)} mi, ${Math.round(original.totalTime)} min`);
        }
      }

      let optimizedStops: Stop[];
      let optimizedRoute: RouteResult | null = null;

      if (currentValidStops.length >= OPTIMIZE_API_THRESHOLD) {
        console.log('🔄 Optimizing stop order via MapQuest Optimized Route API...');
        const locations = currentValidStops.map((s) => ({ lat: s.lat!, lng: s.lng! }));
        const optimized = await optimizeRoute(locations);
        const seq = optimized?.locationSequence;
        if (!seq || seq.length !== currentValidStops.length) {
          throw new Error('MapQuest could not optimize this route. Try fewer stops or click Get Route first.');
        }
        optimizedStops = seq.map((i) => currentValidStops[i]);
        optimizedRoute = {
          totalDistance: optimized!.distance,
          totalTime: optimized!.time,
          legs: buildLegInfos(optimizedStops, optimized!.legs || []),
          shapePoints: optimized!.shapePoints,
          legIndexes: optimized!.legIndexes,
        };
      } else {
        console.log('🔄 Optimizing stop order using local search...');
        optimizedStops = await optimizeStopOrder(currentValidStops);
      }
      
      // Check if order actually changed
      const orderChanged = optimizedStops.some((stop, i) => stop.id !== currentValidStops[i].id);
      
      console.log('📍 Optimized stop order:');
      optimizedStops.forEach((s, i) => {
        const originalIdx = currentValidStops.findIndex(v => v.id === s.id);
        const moved = originalIdx !== i ? ` (was #${originalIdx + 1})` : '';
        console.log(`   ${i + 1}. ${s.address}${moved}`);
      });
      
      if (!orderChanged) {
        console.log('ℹ️ Route order is already optimal!');
        setOptimizing(false);
        return;
      }
      
      // Apply the new order with fresh IDs to force React re-render
      const reorderedStops: Stop[] = optimizedStops.map((s, i) => ({ 
        ...s, 
        id: `opt-${Date.now()}-${i}`,
        geocoded: true,
      }));
      
      // Clear current route to force redraw
      setRouteResult(null);
      
      // Update stops state with new order
      setStops(reorderedStops);

      let result = optimizedRoute;
      if (!result) {
        setLoading(true);
        result = await fetchRouteForStops(reorderedStops, 'fastest', departureTime);
        setLoading(false);
        if (!result) throw new Error('Could not calculate optimized route');
      }

      setRouteResult(result);
      calculateETAs(reorderedStops, result);
      
      console.log(`✅ Optimized route: ${result.totalDistance.toFixed(1)} mi, ${Math.round(result.totalTime)} min`);
      console.log('═══════════════════════════════════════════');

    } catch (err) {
      console.error('❌ Optimization error:', err);
      setError(err instanceof Error ? err.message : 'Failed to optimize route');
    } finally {
      setOptimizing(false);
    }
  };


  const applyDemoStops = (seeds: MultiStopDemoSeed[]) => {
    const nextEight = new Date();
    nextEight.setHours(8, 0, 0, 0);
    if (nextEight.getTime() < Date.now()) {
      nextEight.setDate(nextEight.getDate() + 1);
    }
    setDepartureTime(nextEight);

    const demoStops: Stop[] = seeds.map((seed, idx) => ({
      id: `demo-${Date.now()}-${idx}`,
      address: seed.address,
      lat: seed.lat,
      lng: seed.lng,
      geocoded: true,
      duration: idx === 0 ? 0 : (seed.duration ?? 15),
      windowEnabled: false,
      windowStart: '',
      windowEnd: '',
    }));

    setStops(demoStops);
    setRouteResult(null);
    setOriginalRoute(null);
    setHighlightedSegment(null);
    setOpenWindowStopId(null);
    setSegmentSettings({});
    setError(null);
    setSidebarView('stops');
  };

  useEffect(() => {
    if (!galleryAutoLoadDemo) return;
    const seeds = getFiveStopDemo(demoRegionId);
    if (seeds.length < 2) return;
    const demoStops: Stop[] = seeds.map((seed, idx) => ({
      id: `gallery-${galleryDemoResetKey}-${idx}`,
      address: seed.address,
      lat: seed.lat,
      lng: seed.lng,
      geocoded: true,
      duration: idx === 0 ? 0 : (seed.duration ?? 15),
      windowEnabled: false,
      windowStart: '',
      windowEnd: '',
    }));
    applyDemoStops(seeds);
    void calculateRouteForStops(demoStops, 'fastest');
  }, [galleryAutoLoadDemo, galleryDemoResetKey, demoRegionId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addRandomStops = async () => {
    setLoading(true);
    setShowMoreMenu(false);
    setError(null);
    try {
      const seeds = getFiveStopDemo(demoRegionId);
      if (seeds.length < 2) {
        throw new Error(`No demo stops configured for region "${demoRegionId}"`);
      }
      applyDemoStops(seeds);
    } catch (err) {
      console.error('Failed to add 5-stop demo:', err);
      setError('Failed to add demo stops');
    } finally {
      setLoading(false);
    }
  };

  const addFiftyStopDemo = async () => {
    setLoading(true);
    setShowMoreMenu(false);
    try {
      applyDemoStops(getFiftyStopDemo(demoRegionId));
    } catch {
      setError('Failed to add 50-stop demo');
    } finally {
      setLoading(false);
    }
  };

  const generateShareUrl = async () => {
    const validStops = stops.filter(s => s.lat && s.lng);
    if (validStops.length < 2) return;
    const shareData = {
      stops: validStops.map(s => ({ address: s.address, lat: s.lat, lng: s.lng })),
      type: selectedRouteType,
      departureTime: departureTime.toISOString(),
      companyName: companyName,
    };
    // Use URL-safe base64 encoding (replace +/= with URL-safe chars)
    const data = btoa(JSON.stringify(shareData))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const url = `${window.location.origin}/share/${data}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopySuccess(true);
      setTimeout(() => setCopySuccess(false), 2000);
    } catch { console.error('Failed to copy'); }
    setShowMoreMenu(false);
  };

  const downloadRouteSheet = () => {
    if (!routeResult) return;
    const validStops = stops.filter(s => s.lat && s.lng);
    const content = `ROUTE SHEET - ${new Date().toLocaleDateString()}\n${'='.repeat(40)}\n\nTotal: ${routeResult.totalDistance.toFixed(1)} mi | ${formatTime(routeResult.totalTime)}\n\nSTOPS:\n${validStops.map((s) => {
      const n = listStopSequenceNumber(stops, s);
      return `${n}. ${s.address}${s.eta ? ` (ETA: ${s.eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})` : ''}`;
    }).join('\n')}\n\nLEGS:\n${routeResult.legs.map((l, i) => {
      const fromN = validStops[i] ? listStopSequenceNumber(stops, validStops[i]) : i + 1;
      const toN = validStops[i + 1] ? listStopSequenceNumber(stops, validStops[i + 1]) : i + 2;
      return `${i + 1}. Stop ${fromN} → Stop ${toN}: ${l.distance.toFixed(1)} mi, ${formatTime(l.time)}`;
    }).join('\n')}\n\nPowered by MapQuest`;
    const blob = new Blob([content], { type: 'text/plain' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `route-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setShowMoreMenu(false);
  };

  const resetRoute = () => {
    setRouteResult(null);
    setOriginalRoute(null);
    setHighlightedSegment(null);
    setError(null);
    setSidebarView('stops');
    setSegmentSettings({});
    setOpenWindowStopId(null);
    setMapPinPrompt(null);
  };

  const formatTime = (minutes: number) => {
    const hrs = Math.floor(minutes / 60);
    const mins = Math.round(minutes % 60);
    return hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`;
  };

  const validStops = stops.filter(s => s.lat && s.lng);

  const applySegmentRouteOption = async (index: number, next: SegmentRouteSettings) => {
    const current = { ...DEFAULT_SEGMENT_SETTINGS, ...segmentSettings[index] };
    if (
      current.routeType === next.routeType &&
      current.avoidHighways === next.avoidHighways &&
      current.avoidTolls === next.avoidTolls
    ) {
      return;
    }
    setSegmentSettings((prev) => ({ ...prev, [index]: next }));
    const from = validStops[index];
    const to = validStops[index + 1];
    const shape = routeResult?.shapePoints;
    if (!from?.lat || !from.lng || !to?.lat || !to.lng || !shape || shape.length < 2 || !routeResult) {
      return;
    }

    const requestId = ++segmentRequestRef.current;
    setSegmentRoutingIndex(index);
    setError(null);
    try {
      const directions = await getDirections(
        `${from.lat},${from.lng}`,
        `${to.lat},${to.lng}`,
        next.routeType,
        departureTime,
        { avoidTolls: next.avoidTolls, avoidHighways: next.avoidHighways },
      );
      if (requestId !== segmentRequestRef.current) return;
      if (!directions?.shapePoints || directions.shapePoints.length < 2) {
        setSegmentSettings((prev) => ({ ...prev, [index]: current }));
        setError('No route for those options. This segment was left unchanged.');
        return;
      }

      const stopPoints = validStops.map((s) => ({ lat: s.lat!, lng: s.lng! }));
      const shapePoints = replacePolylineSegment(
        shape,
        stopPoints,
        index,
        directions.shapePoints,
      );
      const expectedTime = directions.distance * 2;
      let trafficCondition: LegInfo['trafficCondition'] = 'light';
      if (directions.time > expectedTime * 1.3) trafficCondition = 'heavy';
      else if (directions.time > expectedTime * 1.1) trafficCondition = 'moderate';
      const legs = routeResult.legs.map((leg, i) =>
        i === index
          ? {
              ...leg,
              distance: directions.distance,
              time: directions.time,
              trafficCondition,
              routeType: next.routeType,
              avoidHighways: next.avoidHighways,
              avoidTolls: next.avoidTolls,
            }
          : leg,
      );
      const replacementTraffic = buildOfficialTrafficSegmentsFromDirectionsResult({
        shapePoints: directions.shapePoints,
        maneuverIndexes: directions.maneuverIndexes,
        legs: directions.legs,
        timeSeconds: directions.timeSeconds,
        realTimeSeconds: directions.realTimeSeconds,
      });
      const nextResult: RouteResult = {
        ...routeResult,
        legs,
        shapePoints,
        totalDistance: legs.reduce((sum, leg) => sum + leg.distance, 0),
        totalTime: legs.reduce((sum, leg) => sum + leg.time, 0),
        legIndexes: undefined,
        trafficSegments: spliceColoredRouteSegments(
          routeResult.trafficSegments ?? [],
          shape,
          stopPoints,
          index,
          replacementTraffic,
        ),
      };
      setRouteResult(nextResult);
      setHighlightedSegment(index);
      calculateETAs(stops, nextResult);
    } catch (err) {
      if (requestId !== segmentRequestRef.current) return;
      setSegmentSettings((prev) => ({ ...prev, [index]: current }));
      setError(err instanceof Error ? err.message : 'Could not update that segment');
    } finally {
      if (requestId === segmentRequestRef.current) setSegmentRoutingIndex(null);
    }
  };

  const stopCoordKey = validStops.map((s) => `${s.lat},${s.lng}`).join('|');
  const routeTotals = (() => {
    const driveTime = routeResult?.totalTime ?? 0;
    const stopTime = validStops.reduce((sum, s) => sum + (s.duration || 0), 0);
    const waitTime = validStops.reduce((sum, s) => sum + (s.waitTime || 0), 0);
    const total = driveTime + stopTime + waitTime;
    const conflicts = validStops.filter(s => s.windowStatus === 'late');
    return { driveTime, stopTime, waitTime, total, conflictCount: conflicts.length };
  })();
  const mapCenter = validStops.length > 0
    ? { lat: validStops.reduce((sum, s) => sum + s.lat!, 0) / validStops.length, lng: validStops.reduce((sum, s) => sum + s.lng!, 0) / validStops.length }
    : resolveMapCenter(null, defaultMapCenter);

  const markers = stops
    .map((stop, index) => ({ stop, index }))
    .filter(({ stop }) => stop.lat && stop.lng)
    .map(({ stop, index }) => {
      const pinColor = markerPinColorForIndex(index, stops.length);
      const seq = String(index + 1);
      return {
        lat: stop.lat!,
        lng: stop.lng!,
        label: stop.address?.trim() || `Stop ${seq}`,
        iconUrl: numberedPinIconDataUri({ label: seq, color: pinColor }),
        iconSize: [28, 36] as [number, number],
        iconAnchor: [14, 36] as [number, number],
        iconCircular: false,
        color: pinColor,
      };
    });

  const routeWaypoints = validStops.length > 2 
    ? validStops.slice(1, -1).map(s => ({ lat: s.lat!, lng: s.lng! }))
    : undefined;

  const routePolyline = routeResult?.shapePoints;
  const usePolylineRoute = !!(routePolyline && routePolyline.length >= 2);

  const mapRouteStart = useMemo(
    () => (!usePolylineRoute && routeResult && validStops.length >= 2
      ? { lat: validStops[0].lat!, lng: validStops[0].lng! }
      : undefined),
    [usePolylineRoute, routeResult, stopCoordKey, validStops.length],
  );
  const mapRouteEnd = useMemo(
    () => (!usePolylineRoute && routeResult && validStops.length >= 2
      ? { lat: validStops[validStops.length - 1].lat!, lng: validStops[validStops.length - 1].lng! }
      : undefined),
    [usePolylineRoute, routeResult, stopCoordKey, validStops.length],
  );
  const mapWaypoints = useMemo(
    () => (!usePolylineRoute && routeResult ? routeWaypoints : undefined),
    [usePolylineRoute, routeResult, stopCoordKey],
  );

  return (
    <div 
      className="prism-widget w-full md:w-[1100px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{ 
        fontFamily: fontFamily || 'var(--brand-font)',
        '--brand-primary': accentColor,
      } as React.CSSProperties}
    >
      <WidgetHeader
        title="Multi-Stop Planner"
        subtitle="Build, optimize, and share multi-stop routes. Right-click the map for the option to add a stop."
        variant="impressive"
        layout="inline"
        icon={<Route className="w-4.5 h-4.5" />}
      />
      <div className="flex flex-col md:flex-row md:h-[715px]">
        {/* Map - shown first on mobile */}
        <div className="relative h-[300px] md:h-auto md:flex-1 md:order-2" ref={mapPanelRef}>
          <MapQuestMap

            center={mapCenter}
            zoom={validStops.length > 0 ? 10 : 4}
            darkMode={darkMode}
            mapType={mapType}
            accentColor={accentColor}
            height="100%"
            markers={markers}
            showRoute={!!routeResult && validStops.length >= 2}
            routePolyline={routePolyline}
            routeLegIndexes={routeResult?.legIndexes}
            routeSegments={routeResult?.trafficSegments}
            routeStart={mapRouteStart}
            routeEnd={mapRouteEnd}
            waypoints={mapWaypoints}
            highlightedSegment={highlightedSegment}
            stops={validStops.map(s => ({ lat: s.lat!, lng: s.lng! }))}
            onRightClick={handleMapRightClick}
          />

          {mapPinPrompt ? (
            <div
              ref={mapPinPromptRef}
              className="absolute z-[650] rounded-xl border shadow-lg overflow-hidden max-w-[min(280px,calc(100%-16px))]"
              style={{
                left: Math.max(8, mapPinPrompt.x),
                top: Math.max(8, mapPinPrompt.y),
                borderColor: 'var(--border-subtle)',
                background: 'var(--bg-panel)',
                color: 'var(--text-main)',
              }}
            >
              <div className="px-3 py-2 text-xs font-semibold" style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                Add a stop here?
              </div>
              <div className="p-2 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  className="rounded-lg border px-3 py-2 text-xs font-semibold shadow-sm hover:opacity-80"
                  style={{ borderColor: 'var(--border-subtle)', background: 'transparent', color: 'var(--text-main)' }}
                  onClick={async () => {
                    if (!mapPinPrompt) return;
                    const { lat, lng } = mapPinPrompt;
                    setMapPinPrompt(null);
                    await addStopAtLatLng(lat, lng);
                  }}
                >
                  Add pin
                </button>
                <button
                  type="button"
                  className="rounded-lg px-3 py-2 text-xs font-semibold hover:opacity-80"
                  style={{ color: 'var(--text-muted)' }}
                  onClick={() => setMapPinPrompt(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
          
          {/* Optimizing Map Overlay */}
          {optimizing && (
            <div 
              className="absolute inset-0 flex items-center justify-center z-10"
              style={{ background: 'rgba(0,0,0,0.4)' }}
            >
              <div 
                className="px-6 py-4 rounded-2xl flex items-center gap-4 shadow-2xl"
                style={{ background: 'var(--bg-widget)' }}
              >
                <Loader2 className="w-6 h-6 animate-spin" style={{ color: accentColor }} />
                <span className="text-base font-medium" style={{ color: 'var(--text-main)' }}>Optimizing route...</span>
              </div>
            </div>
          )}
        </div>
        {/* Sidebar */}
        <div 
          className="w-full md:w-[420px] flex flex-col flex-shrink-0 border-t md:border-t-0 md:border-r flex-1 md:flex-initial min-h-[300px] md:min-h-0 md:order-1"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          
          {/* Optimizing Banner */}
          {optimizing && (
            <div 
              className="px-5 py-3 flex items-center gap-3"
              style={{ background: `${accentColor}10`, borderBottom: '1px solid var(--border-subtle)' }}
            >
              <Loader2 className="w-5 h-5 animate-spin" style={{ color: accentColor }} />
              <div>
                <p className="text-sm font-medium" style={{ color: 'var(--text-main)' }}>Optimizing route...</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Finding the most efficient order</p>
              </div>
            </div>
          )}

          {/* View Toggle Tabs + More Menu */}
          <div className="px-3 pt-3 pb-2 flex items-center gap-1.5">
            <div 
              className="flex p-1 rounded-xl gap-0.5 flex-1 min-w-0"
              style={{ background: 'var(--bg-input)' }}
            >
              <button
                onClick={() => setSidebarView('stops')}
                className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium transition-all hover:opacity-80"
                style={{ 
                  background: sidebarView === 'stops' ? bgWidget : 'transparent',
                  color: darkMode ? '#fff' : (sidebarView === 'stops' ? accentColor : textMuted),
                  boxShadow: sidebarView === 'stops' ? (darkMode ? '0 1px 3px rgba(0,0,0,0.3)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                }}
              >
                <List className="w-3.5 h-3.5" />
                Stops
              </button>
              <button
                onClick={() => setSidebarView('segments')}
                disabled={!routeResult}
                className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium transition-all hover:opacity-80 disabled:opacity-40"
                style={{ 
                  background: sidebarView === 'segments' ? bgWidget : 'transparent',
                  color: darkMode ? '#fff' : (sidebarView === 'segments' ? accentColor : textMuted),
                  boxShadow: sidebarView === 'segments' ? (darkMode ? '0 1px 3px rgba(0,0,0,0.3)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                }}
              >
                <Edit3 className="w-3.5 h-3.5" />
                Segments
              </button>
              <button
                onClick={() => {
                  setSidebarView('route');
                  setHighlightedSegment(null);
                }}
                disabled={!routeResult}
                className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium transition-all hover:opacity-80 disabled:opacity-40"
                style={{ 
                  background: sidebarView === 'route' ? bgWidget : 'transparent',
                  color: darkMode ? '#fff' : (sidebarView === 'route' ? accentColor : textMuted),
                  boxShadow: sidebarView === 'route' ? (darkMode ? '0 1px 3px rgba(0,0,0,0.3)' : '0 1px 3px rgba(0,0,0,0.1)') : 'none',
                }}
              >
                <Route className="w-3.5 h-3.5" />
                Summary
              </button>
            </div>

            <button
              type="button"
              onClick={clearAllStops}
              title="Clear all stops"
              aria-label="Clear all stops"
              className="p-2 rounded-lg transition-colors hover:bg-black/5 flex-shrink-0"
              style={{ color: 'var(--color-error)' }}
            >
              <Trash2 className="w-5 h-5" />
            </button>

            {/* More Menu */}
            <div className="relative flex-shrink-0" ref={moreMenuRef}>
              <button
                onClick={() => setShowMoreMenu(!showMoreMenu)}
                className="p-2 rounded-lg transition-colors hover:bg-black/5"
                style={{ color: textMuted }}
              >
                <MoreHorizontal className="w-5 h-5" />
              </button>
              
              {showMoreMenu && (
                <div 
                  className="absolute right-0 top-full mt-1 w-56 py-1 rounded-xl shadow-xl z-50"
                  style={{ background: bgWidget, border: `1px solid ${border}` }}
                >
                  <button onClick={addRandomStops} className="w-full px-4 py-2.5 text-left text-sm flex items-center gap-3 hover:bg-black/5" style={{ color: textMain }}>
                    <Shuffle className="w-4 h-4 flex-shrink-0" /> Add Demo Stops (5)
                  </button>
                  <button onClick={addFiftyStopDemo} className="w-full px-4 py-2.5 text-left text-sm flex items-center gap-3 hover:bg-black/5" style={{ color: textMain }}>
                    <Waypoints className="w-4 h-4 flex-shrink-0" /> Add 50-Stop Demo
                  </button>
                  {routeResult && (
                    <>
                      <button onClick={downloadRouteSheet} className="w-full px-4 py-2.5 text-left text-sm flex items-center gap-3 hover:bg-black/5" style={{ color: textMain }}>
                        <Download className="w-4 h-4" /> Download Route
                      </button>
                      <button onClick={generateShareUrl} className="w-full px-4 py-2.5 text-left text-sm flex items-center gap-3 hover:bg-black/5" style={{ color: copySuccess ? 'var(--color-success)' : textMain }}>
                        {copySuccess ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                        {copySuccess ? 'Copied!' : 'Copy Share Link'}
                      </button>
                    </>
                  )}
                  <div style={{ borderTop: `1px solid ${border}`, margin: '4px 0' }} />
                  <button onClick={clearAllStops} className="w-full px-4 py-2.5 text-left text-sm flex items-center gap-3 hover:bg-black/5" style={{ color: 'var(--color-error)' }}>
                    <Trash2 className="w-4 h-4" /> Clear All
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Content Area - Stops List or Route Details */}
          <div className="flex-1 overflow-y-auto px-3 py-2">
            {sidebarView === 'stops' ? (
              /* Stops List View - Drag to reorder */
              <>
                <div className="space-y-1.5">
                  {stops.map((stop, index) => (
                    <div 
                      key={stop.id}
                      draggable
                      onDragStart={(e) => handleDragStart(e, index)}
                      onDragEnter={(e) => handleDragEnter(e, index)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => handleDrop(e, index)}
                      onDragEnd={resetDragState}
                      className={`rounded-xl transition-all cursor-grab active:cursor-grabbing ${draggedIndex === index ? 'opacity-40 scale-95' : ''}`}
                      style={{
                        background: dragOverIndex === index 
                          ? `${accentColor}15` 
                          : 'var(--bg-input)',
                        border: dragOverIndex === index 
                          ? `2px dashed ${accentColor}` 
                          : '1px solid var(--border-subtle)',
                        padding: '10px 12px',
                        transform: dragOverIndex === index ? 'scale(1.02)' : 'scale(1)',
                      }}
                    >
                      {/* Main Row */}
                      <div className="flex items-center gap-2.5">
                        <GripVertical className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-muted)' }} />
                        
                        <div
                          className="w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0 shadow-sm"
                          style={{ background: accentColor, color: 'white' }}
                        >
                          {index + 1}
                        </div>

                        <div className="flex-1 min-w-0">
                          <AddressAutocomplete
                            value={stop.address}
                            onChange={(value) => updateStop(stop.id, value)}
                            onSelect={(result) => {
                              if (result.lat && result.lng) {
                                updateStop(stop.id, result.displayString, result.lat, result.lng);
                              }
                            }}
                            placeholder={index === 0 ? 'Start location' : index === stops.length - 1 ? 'End location' : `Stop ${index + 1}`}
                            darkMode={darkMode}
                            inputBg={inputBg}
                            textColor={textColor}
                            mutedText={mutedText}
                            borderColor={borderColor}
                            className="w-full"
                            readOnly={stop.geocoded}
                            hideIcon
                          />
                        </div>

                        {/* Actions */}
                        <div className="flex items-center gap-1 flex-shrink-0">
                          {stop.geocoded && (
                            <div className="w-2 h-2 rounded-full" style={{ background: 'var(--color-success)' }} title="Geocoded" />
                          )}
                          
                          {stops.length > 2 && (
                            <button 
                              onClick={() => removeStop(stop.id)} 
                              className="p-1 rounded-lg transition-colors hover:bg-black/10" 
                              style={{ color: 'var(--text-muted)' }}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Stop meta row (compact): duration, window, ETA */}
                      <div className="mt-1.5 pl-7 pr-1">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0 whitespace-nowrap">
                            <select
                              value={stop.duration}
                              onChange={(e) => updateStopDetails(stop.id, { duration: parseInt(e.target.value) })}
                              className="px-2 py-1 rounded-lg text-[11px] font-semibold"
                              style={{ background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)' }}
                              title="Duration at stop"
                            >
                              <option value={0}>Dwell 0m</option>
                              <option value={5}>Dwell 5m</option>
                              <option value={10}>Dwell 10m</option>
                              <option value={15}>Dwell 15m</option>
                              <option value={20}>Dwell 20m</option>
                              <option value={30}>Dwell 30m</option>
                              <option value={45}>Dwell 45m</option>
                              <option value={60}>Dwell 60m</option>
                            </select>

                            <button
                              type="button"
                              onClick={() => {
                                if (!stop.windowEnabled) {
                                  updateStopDetails(stop.id, {
                                    windowEnabled: true,
                                    windowStart: stop.windowStart || '09:00',
                                    windowEnd: stop.windowEnd || '11:00',
                                  });
                                  setOpenWindowStopId(stop.id);
                                } else {
                                  setOpenWindowStopId((prev) => (prev === stop.id ? null : stop.id));
                                }
                              }}
                              className="text-[11px] font-semibold px-2 py-1 rounded-lg transition-colors hover:opacity-80"
                              style={{
                                background: stop.windowEnabled ? `${accentColor}15` : 'var(--bg-panel)',
                                border: `1px solid ${stop.windowEnabled ? `${accentColor}35` : 'var(--border-subtle)'}`,
                                color: stop.windowEnabled ? accentColor : 'var(--text-muted)',
                              }}
                              title={stop.windowEnabled ? 'Edit delivery window' : 'Add delivery window'}
                            >
                              {stop.windowEnabled
                                ? `${stop.windowStart && stop.windowEnd ? `${stop.windowStart}–${stop.windowEnd}` : 'Set window'}`
                                : 'Add delivery window'}
                            </button>
                          </div>
                        </div>

                        {/* Delivery window dropdown */}
                        {stop.windowEnabled && openWindowStopId === stop.id && (
                          <div className="mt-2" onClick={(e) => e.stopPropagation()}>
                            <div
                              className="p-2 rounded-xl"
                              style={{
                                background: 'var(--bg-widget)',
                                border: '1px solid var(--border-subtle)',
                              }}
                            >
                              <div className="flex items-center justify-between gap-2 mb-2">
                                <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                  Delivery window
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      updateStopDetails(stop.id, { windowEnabled: false, windowStart: '', windowEnd: '' });
                                      setOpenWindowStopId(null);
                                    }}
                                    className="text-[10px] font-semibold px-2 py-1 rounded-lg hover:opacity-80"
                                    style={{ background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}
                                  >
                                    Remove
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setOpenWindowStopId(null)}
                                    className="text-[10px] font-semibold px-2 py-1 rounded-lg hover:brightness-110 transition-all"
                                    style={{ background: `${accentColor}12`, border: `1px solid ${accentColor}25`, color: accentColor }}
                                  >
                                    Done
                                  </button>
                                </div>
                              </div>

                              <div className="grid grid-cols-2 gap-2">
                                <div>
                                  <label className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                    Open
                                  </label>
                                  <input
                                    type="time"
                                    value={stop.windowStart || ''}
                                    onChange={(e) => updateStopDetails(stop.id, { windowStart: e.target.value })}
                                    className="w-full mt-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold"
                                    style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)' }}
                                  />
                                </div>
                                <div>
                                  <label className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                    Close
                                  </label>
                                  <input
                                    type="time"
                                    value={stop.windowEnd || ''}
                                    onChange={(e) => updateStopDetails(stop.id, { windowEnd: e.target.value })}
                                    className="w-full mt-1 px-2 py-1.5 rounded-lg text-[11px] font-semibold"
                                    style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', color: 'var(--text-main)' }}
                                  />
                                </div>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>

                {stops.length < maxStops && (
                  <button
                    onClick={addStop}
                    className="w-full mt-2 py-2 rounded-lg text-xs flex items-center justify-center gap-1.5 transition-colors hover:bg-black/5"
                    style={{ border: '1px dashed var(--border-default)', color: 'var(--text-muted)' }}
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Stop
                  </button>
                )}
              </>
            ) : sidebarView === 'segments' ? (
              /* Segments Editor View */
              <div className="space-y-3">
                {routeResult ? (
                  <>
                    {/* Segments Header */}
                    <div 
                      className="p-3 rounded-xl"
                      style={{ 
                        background: `linear-gradient(135deg, ${accentColor}12 0%, ${accentColor}05 100%)`,
                        border: `1px solid ${accentColor}20`,
                      }}
                    >
                      <div className="flex items-center gap-2 mb-1">
                        <Waypoints className="w-4 h-4" style={{ color: accentColor }} />
                        <span className="text-xs font-semibold" style={{ color: accentColor }}>Edit Route Segments</span>
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Customize routing options for each segment individually
                      </p>
                    </div>

                    {/* Editable Segments List */}
                    <div className="space-y-2">
                      {routeResult.legs.map((leg, index) => {
                        const fromStop = validStops[index];
                        const toStop = validStops[index + 1];
                        const fromSeq = fromStop ? listStopSequenceNumber(stops, fromStop) : index + 1;
                        const toSeq = toStop ? listStopSequenceNumber(stops, toStop) : index + 2;
                        const settings = { ...DEFAULT_SEGMENT_SETTINGS, ...segmentSettings[index] };
                        const segmentBusy = segmentRoutingIndex === index;
                        
                        const isHighlighted = highlightedSegment === index;
                        
                        return (
                          <div 
                            key={index}
                            className="rounded-xl overflow-hidden transition-all duration-200 cursor-pointer hover:opacity-80"
                            style={{ 
                              background: isHighlighted 
                                ? `linear-gradient(135deg, ${accentColor}15 0%, ${accentColor}08 100%)`
                                : 'var(--bg-input)',
                              border: isHighlighted 
                                ? `2px solid ${accentColor}` 
                                : '1px solid var(--border-subtle)',
                              boxShadow: isHighlighted 
                                ? `0 4px 20px ${accentColor}30, 0 0 0 3px ${accentColor}15` 
                                : 'none',
                              transform: isHighlighted ? 'scale(1.01)' : 'scale(1)',
                            }}
                            onClick={() => setHighlightedSegment(isHighlighted ? null : index)}
                          >
                            {/* Segment Header - Clickable to highlight */}
                            <div 
                              className="px-3 py-2.5"
                              style={{ 
                                borderBottom: isHighlighted ? `1px solid ${accentColor}30` : 'none',
                              }}
                            >
                              <div className="flex items-center gap-2 mb-2">
                                <div 
                                  className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold transition-transform"
                                  style={{ 
                                    background: accentColor, 
                                    color: 'white',
                                    transform: isHighlighted ? 'scale(1.1)' : 'scale(1)',
                                    boxShadow: isHighlighted ? `0 2px 8px ${accentColor}50` : 'none',
                                  }}
                                >
                                  {fromSeq}
                                </div>
                                <CornerDownRight className="w-3 h-3" style={{ color: isHighlighted ? accentColor : 'var(--text-muted)' }} />
                                <div 
                                  className="w-5 h-5 rounded-full flex items-center justify-center text-[9px] font-bold transition-transform"
                                  style={{ 
                                    background: accentColor, 
                                    color: 'white',
                                    transform: isHighlighted ? 'scale(1.1)' : 'scale(1)',
                                    boxShadow: isHighlighted ? `0 2px 8px ${accentColor}50` : 'none',
                                  }}
                                >
                                  {toSeq}
                                </div>
                                <span className="text-xs font-semibold" style={{ color: isHighlighted ? accentColor : 'var(--text-main)' }}>
                                  Stop {fromSeq} → {toSeq}
                                </span>
                                {isHighlighted && (
                                  <span 
                                    className="px-1.5 py-0.5 rounded text-[8px] font-bold uppercase"
                                    style={{ background: accentColor, color: 'white' }}
                                  >
                                    Viewing
                                  </span>
                                )}
                                <span className="ml-auto text-[10px] font-medium inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                                  {segmentBusy && <Loader2 className="w-3 h-3 animate-spin" aria-hidden />}
                                  {leg.distance.toFixed(1)} mi · {formatTime(leg.time)}
                                </span>
                              </div>
                              
                              {/* Destination Address */}
                              <div 
                                className="px-2.5 py-2 rounded-lg mb-3"
                                style={{ background: 'var(--bg-panel)' }}
                              >
                                <p className="text-[10px] font-medium mb-0.5" style={{ color: 'var(--text-muted)' }}>
                                  Destination (Stop {toSeq})
                                </p>
                                <p className="text-[11px] truncate" style={{ color: 'var(--text-main)' }} title={leg.to}>
                                  {leg.to}
                                </p>
                              </div>

                              {/* Arrival + buffer/wait/late (moved from Stops list) */}
                              {toStop?.eta && (
                                <div
                                  className="px-2.5 py-2 rounded-lg mb-3"
                                  style={{ background: 'var(--bg-widget)', border: '1px solid var(--border-subtle)' }}
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                                      Arrival
                                    </span>
                                    <span className="text-[10px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                                      {toStop.eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                    </span>
                                  </div>

                                  {toStop.windowEnabled && toStop.windowStart && toStop.windowEnd ? (
                                    toStop.windowStatus === 'late' ? (
                                      <div className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--color-error)' }}>
                                        ❌ {toStop.lateBy ? `${Math.round(toStop.lateBy)}m late` : 'Late'} · closes {toStop.windowEnd}
                                      </div>
                                    ) : toStop.windowStatus === 'early-wait' ? (
                                      <div className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                        ⏳ Arrive {toStop.arrivalTime?.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · wait {Math.round(toStop.waitTime || 0)}m · opens {toStop.windowStart}
                                      </div>
                                    ) : toStop.windowStatus === 'tight' ? (
                                      <div className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                        ⚠️ {toStop.buffer !== undefined ? `${toStop.buffer}m buffer` : 'Tight window'} · closes {toStop.windowEnd}
                                      </div>
                                    ) : (
                                      <div className="mt-1 text-[11px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
                                        ✅ {toStop.buffer !== undefined ? `${toStop.buffer}m buffer` : 'On time'} · closes {toStop.windowEnd}
                                      </div>
                                    )
                                  ) : (
                                    <div className="mt-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                      No delivery window
                                    </div>
                                  )}
                                </div>
                              )}

                              {/* Route Options */}
                              <div className="space-y-2" onClick={(e) => e.stopPropagation()}>
                                <label className="text-[10px] font-semibold uppercase tracking-wider block" style={{ color: accentColor }}>
                                  Route Options
                                </label>
                                
                                {/* Route Type */}
                                <div className="flex gap-1">
                                  <button
                                    disabled={segmentRoutingIndex !== null}
                                    onClick={() => applySegmentRouteOption(index, { ...settings, routeType: 'fastest' })}
                                    className="flex-1 px-2 py-1.5 rounded-lg text-[10px] font-medium transition-all hover:opacity-80 disabled:opacity-60"
                                    style={{
                                      background: settings.routeType === 'fastest' ? `${accentColor}15` : 'var(--bg-panel)',
                                      border: `1px solid ${settings.routeType === 'fastest' ? accentColor : 'var(--border-subtle)'}`,
                                      color: settings.routeType === 'fastest' ? accentColor : 'var(--text-muted)',
                                    }}
                                  >
                                    Fastest
                                  </button>
                                  <button
                                    disabled={segmentRoutingIndex !== null}
                                    onClick={() => applySegmentRouteOption(index, { ...settings, routeType: 'shortest' })}
                                    className="flex-1 px-2 py-1.5 rounded-lg text-[10px] font-medium transition-all hover:opacity-80 disabled:opacity-60"
                                    style={{
                                      background: settings.routeType === 'shortest' ? `${accentColor}15` : 'var(--bg-panel)',
                                      border: `1px solid ${settings.routeType === 'shortest' ? accentColor : 'var(--border-subtle)'}`,
                                      color: settings.routeType === 'shortest' ? accentColor : 'var(--text-muted)',
                                    }}
                                  >
                                    Shortest
                                  </button>
                                </div>

                                {/* Avoid Options */}
                                <div className="flex gap-2">
                                  <button
                                    disabled={segmentRoutingIndex !== null}
                                    onClick={() => applySegmentRouteOption(index, { ...settings, avoidHighways: !settings.avoidHighways })}
                                    className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[10px] font-medium transition-all hover:opacity-80 disabled:opacity-60"
                                    style={{
                                      background: settings.avoidHighways ? '#ef444415' : 'var(--bg-panel)',
                                      border: `1px solid ${settings.avoidHighways ? '#ef4444' : 'var(--border-subtle)'}`,
                                      color: settings.avoidHighways ? '#ef4444' : 'var(--text-muted)',
                                    }}
                                  >
                                    {settings.avoidHighways && <Check className="w-3 h-3" />}
                                    Avoid Highways
                                  </button>
                                  <button
                                    disabled={segmentRoutingIndex !== null}
                                    onClick={() => applySegmentRouteOption(index, { ...settings, avoidTolls: !settings.avoidTolls })}
                                    className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[10px] font-medium transition-all hover:opacity-80 disabled:opacity-60"
                                    style={{
                                      background: settings.avoidTolls ? '#f59e0b15' : 'var(--bg-panel)',
                                      border: `1px solid ${settings.avoidTolls ? '#f59e0b' : 'var(--border-subtle)'}`,
                                      color: settings.avoidTolls ? '#f59e0b' : 'var(--text-muted)',
                                    }}
                                  >
                                    {settings.avoidTolls && <Check className="w-3 h-3" />}
                                    Avoid Tolls
                                  </button>
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Edit3 className="w-10 h-10 mb-3" style={{ color: 'var(--text-muted)', opacity: 0.4 }} />
                    <p className="text-sm font-medium" style={{ color: 'var(--text-muted)' }}>No segments to edit</p>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-muted)', opacity: 0.7 }}>
                      Calculate a route first to edit segments
                    </p>
                  </div>
                )}
              </div>
            ) : (
              /* Route Summary View - Clean overview without list */
              <div className="space-y-3">
                {routeResult ? (
                  <>
                    {/* Hero Stats Card */}
                    <div 
                      className="p-4 rounded-2xl text-center"
                      style={{ 
                        background: `linear-gradient(135deg, ${accentColor}18 0%, ${accentColor}08 100%)`,
                        border: `1px solid ${accentColor}25`,
                      }}
                    >
                      {/* Main Stats - Side by Side */}
                      <div className="grid grid-cols-2 gap-3 mb-3">
                        <div 
                          className="p-3 rounded-xl"
                          style={{ background: 'var(--bg-widget)', border: '1px solid var(--border-subtle)' }}
                        >
                          <div className="flex items-center justify-center gap-2 mb-1.5">
                            <Route className="w-3.5 h-3.5" style={{ color: accentColor }} />
                            <span className="text-[9px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                              Distance
                            </span>
                          </div>
                          <p className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-main)' }}>
                            {routeResult.totalDistance.toFixed(1)}
                            <span className="text-xs font-medium ml-1" style={{ color: 'var(--text-muted)' }}>mi</span>
                          </p>
                        </div>
                        <div 
                          className="p-3 rounded-xl"
                          style={{ background: 'var(--bg-widget)', border: '1px solid var(--border-subtle)' }}
                        >
                          <div className="flex items-center justify-center gap-2 mb-1.5">
                            <Clock className="w-3.5 h-3.5" style={{ color: accentColor }} />
                            <span className="text-[9px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                              Duration
                            </span>
                          </div>
                          <p className="text-2xl font-bold tracking-tight" style={{ color: accentColor }}>
                            {formatTime(routeTotals.total)}
                          </p>
                        </div>
                      </div>
                      
                      {/* Stats Pills */}
                      <div className="flex items-center justify-center gap-2 flex-wrap">
                        <span 
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium"
                          style={{ background: 'var(--bg-widget)', color: 'var(--text-secondary)' }}
                        >
                          {validStops.length} stops
                        </span>
                        <span 
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium"
                          style={{ background: 'var(--bg-widget)', color: 'var(--text-secondary)' }}
                        >
                          {routeResult.legs.length} segments
                        </span>
                        {routeTotals.waitTime > 0 && (
                          <span
                            className="px-2.5 py-1 rounded-full text-[11px] font-medium"
                            style={{ background: 'var(--bg-widget)', color: '#3b82f6' }}
                          >
                            {Math.round(routeTotals.waitTime)}m waiting
                          </span>
                        )}
                        {routeTotals.conflictCount > 0 && (
                          <span
                            className="px-2.5 py-1 rounded-full text-[11px] font-medium"
                            style={{ background: '#ef444415', color: '#ef4444' }}
                          >
                            ⚠️ {routeTotals.conflictCount} conflict{routeTotals.conflictCount === 1 ? '' : 's'}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Departure & Arrival Card */}
                    <div 
                      className="p-4 rounded-xl"
                      style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}
                    >
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[10px] uppercase tracking-wider font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                            Departure
                          </p>
                          <p className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>
                            {departureTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </p>
                          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                            {departureTime.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                          </p>
                        </div>
                        
                        <div className="flex items-center gap-2">
                          <div className="h-px w-8" style={{ background: 'var(--border-default)' }} />
                          <ArrowRight className="w-4 h-4" style={{ color: accentColor }} />
                          <div className="h-px w-8" style={{ background: 'var(--border-default)' }} />
                        </div>
                        
                        <div className="text-right">
                          <p className="text-[10px] uppercase tracking-wider font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                            Arrival
                          </p>
                          {validStops.length > 0 && validStops[validStops.length - 1]?.eta ? (
                            <>
                              <p className="text-sm font-bold" style={{ color: accentColor }}>
                                {validStops[validStops.length - 1].eta!.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </p>
                              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {validStops[validStops.length - 1].eta!.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}
                              </p>
                            </>
                          ) : (
                            <p className="text-sm" style={{ color: 'var(--text-muted)' }}>--:--</p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Optimization Savings */}
                    {originalRoute && (routeResult.totalTime < originalRoute.time || routeResult.totalDistance < originalRoute.distance) && (
                      <div 
                        className="p-4 rounded-xl"
                        style={{ 
                          background: 'linear-gradient(135deg, #22c55e12 0%, #10b98108 100%)',
                          border: '1px solid #22c55e25',
                        }}
                      >
                        <div className="flex items-center gap-3">
                          <div 
                            className="w-10 h-10 rounded-xl flex items-center justify-center"
                            style={{ background: '#22c55e20' }}
                          >
                            <TrendingDown className="w-5 h-5" style={{ color: '#22c55e' }} />
                          </div>
                          <div className="flex-1">
                            <p className="text-sm font-semibold" style={{ color: '#22c55e' }}>Route Optimized!</p>
                            <div className="flex items-center gap-3 mt-1">
                              {routeResult.totalTime < originalRoute.time && (
                                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                  <strong style={{ color: '#22c55e' }}>{formatTime(originalRoute.time - routeResult.totalTime)}</strong> saved
                                </span>
                              )}
                              {routeResult.totalDistance < originalRoute.distance && (
                                <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                  <strong style={{ color: '#22c55e' }}>{(originalRoute.distance - routeResult.totalDistance).toFixed(1)} mi</strong> shorter
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>Original</p>
                            <p className="text-xs line-through" style={{ color: 'var(--text-muted)' }}>
                              {originalRoute.distance.toFixed(1)} mi · {formatTime(originalRoute.time)}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Quick Actions */}
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={downloadRouteSheet}
                        className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium transition-all hover:opacity-80"
                        style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', color: 'var(--text-secondary)' }}
                      >
                        <Download className="w-4 h-4" />
                        Export Route
                      </button>
                      <button
                        onClick={generateShareUrl}
                        className="flex items-center justify-center gap-2 px-3 py-2.5 rounded-xl text-xs font-medium transition-all hover:opacity-80"
                        style={{ 
                          background: copySuccess ? '#22c55e15' : 'var(--bg-input)', 
                          border: `1px solid ${copySuccess ? '#22c55e' : 'var(--border-subtle)'}`, 
                          color: copySuccess ? '#22c55e' : 'var(--text-secondary)' 
                        }}
                      >
                        {copySuccess ? <Check className="w-4 h-4" /> : <Share2 className="w-4 h-4" />}
                        {copySuccess ? 'Copied!' : 'Share Route'}
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center justify-center py-12 text-center">
                    <Route className="w-12 h-12 mb-3" style={{ color: 'var(--text-muted)', opacity: 0.3 }} />
                    <p className="text-sm font-medium" style={{ color: 'var(--text-muted)' }}>No route summary yet</p>
                    <p className="text-xs mt-1" style={{ color: 'var(--text-muted)', opacity: 0.7 }}>
                      Calculate a route to see the summary
                    </p>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Actions */}
          <div className="p-4 space-y-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            {sidebarView === 'stops' && (
              <div
                className="flex items-center gap-3 p-3 rounded-xl"
                style={{ background: 'var(--bg-panel)', border: '1px solid var(--border-subtle)' }}
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
                  style={{ background: `${accentColor}15`, border: `1px solid ${accentColor}25` }}
                  title="Departure time"
                >
                  <Clock className="w-4 h-4" style={{ color: accentColor }} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: 'var(--text-muted)' }}>
                      Depart
                    </span>
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {departureTime.toLocaleDateString([], { month: 'short', day: 'numeric' })}
                    </span>
                  </div>
                  <div className="relative mt-1" ref={departurePickerRef}>
                    <button
                      type="button"
                      onClick={() => setShowDeparturePicker(v => !v)}
                      className="w-full px-3 py-2 rounded-xl text-sm font-medium outline-none transition-all hover:opacity-80 flex items-center justify-between gap-2"
                      style={{
                        background: 'var(--bg-input)',
                        border: `1px solid ${showDeparturePicker ? `${accentColor}80` : 'var(--border-subtle)'}`,
                        color: 'var(--text-main)',
                        boxShadow: showDeparturePicker
                          ? `0 0 0 4px ${accentColor}20`
                          : '0 1px 0 rgba(255,255,255,0.06) inset',
                      }}
                    >
                      <span className="truncate">
                        {departureTime.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}{' '}
                        ·{' '}
                        {departureTime.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                      </span>
                      <Calendar className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-muted)' }} />
                    </button>

                    {showDeparturePicker && (
                      <div
                        className="absolute left-0 right-0 top-full mt-2 rounded-2xl p-3 z-50"
                        style={{
                          background: 'var(--bg-widget)',
                          border: '1px solid var(--border-subtle)',
                          boxShadow: '0 18px 50px rgba(0,0,0,0.22)',
                        }}
                      >
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                            Departure
                          </span>
                          <button
                            type="button"
                            onClick={() => setShowDeparturePicker(false)}
                            className="text-xs font-medium px-2 py-1 rounded-lg hover:opacity-80"
                            style={{
                              background: 'var(--bg-panel)',
                              color: 'var(--text-muted)',
                              border: '1px solid var(--border-subtle)',
                            }}
                          >
                            Done
                          </button>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                              Date
                            </label>
                            <input
                              type="date"
                              value={departureDateValue}
                              onChange={(e) => setDepartureFromParts(e.target.value, departureTimeValue)}
                              className="w-full mt-1 px-3 py-2 rounded-xl text-sm font-medium outline-none"
                              style={{
                                background: 'var(--bg-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--text-main)',
                              }}
                            />
                          </div>
                          <div>
                            <label className="text-[10px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                              Time
                            </label>
                            <input
                              type="time"
                              value={departureTimeValue}
                              onChange={(e) => setDepartureFromParts(departureDateValue, e.target.value)}
                              className="w-full mt-1 px-3 py-2 rounded-xl text-sm font-medium outline-none"
                              style={{
                                background: 'var(--bg-input)',
                                border: '1px solid var(--border-subtle)',
                                color: 'var(--text-main)',
                              }}
                            />
                          </div>
                        </div>

                        <div className="mt-3 grid grid-cols-4 gap-2">
                          <button
                            type="button"
                            onClick={() => { setDepartureTime(new Date()); setShowDeparturePicker(false); }}
                            className="px-2 py-2 rounded-xl text-[11px] font-semibold transition-all hover:opacity-80"
                            style={{
                              background: 'var(--bg-panel)',
                              border: '1px solid var(--border-subtle)',
                              color: 'var(--text-secondary)',
                            }}
                          >
                            Now
                          </button>
                          {[15, 30, 60].map((mins) => (
                            <button
                              key={mins}
                              type="button"
                              onClick={() => {
                                setDepartureTime(new Date(Date.now() + mins * 60 * 1000));
                                setShowDeparturePicker(false);
                              }}
                              className="px-2 py-2 rounded-xl text-[11px] font-semibold transition-all hover:brightness-110"
                              style={{
                                background: `${accentColor}12`,
                                border: `1px solid ${accentColor}25`,
                                color: accentColor,
                              }}
                            >
                              +{mins}m
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            
            <div className="flex gap-3">
              <div
                className={`h-11 min-w-0 flex-1 ${loading || optimizing || stops.filter(s => s.address.trim()).length < 2 ? 'opacity-50' : ''}`}
                style={{ position: 'relative' }}
              >
                <button
                  type="button"
                  onClick={calculateRoute}
                  disabled={loading || optimizing || stops.filter(s => s.address.trim()).length < 2}
                  className="rounded-[10px] hover:brightness-110 transition-all"
                  style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    background: accentColor,
                    border: 0,
                    padding: 0,
                    appearance: 'none',
                    WebkitAppearance: 'none',
                  }}
                  aria-label={loading ? 'Calculating' : routeResult ? 'Recalculate' : 'Get Route'}
                />
                <span
                  className="pointer-events-none text-sm font-semibold text-white"
                  style={{
                    position: 'absolute',
                    top: 0,
                    right: 0,
                    bottom: 0,
                    left: 0,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                  }}
                >
                  {loading ? <Loader2 className="w-4 h-4 shrink-0 animate-spin" /> : <Navigation className="w-4 h-4 shrink-0" />}
                  {loading ? 'Calculating...' : routeResult ? 'Recalculate' : 'Get Route'}
                </span>
              </div>
              
              {routeResult && validStops.length >= 3 && (
                <button
                  onClick={handleOptimizeRoute}
                  disabled={optimizing || loading}
                  className="px-4 py-3 rounded-xl text-sm font-medium transition-colors hover:brightness-110 flex items-center gap-2"
                  style={{ 
                    background: optimizing ? accentColor : `${accentColor}15`, 
                    color: optimizing ? 'white' : accentColor 
                  }}
                  title="Reorder stops for shortest route"
                >
                  {optimizing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  {optimizing ? 'Optimizing...' : 'Optimize Order'}
                </button>
              )}
              
              {routeResult && (
                <button onClick={resetRoute} className="px-4 py-3 rounded-xl transition-colors hover:opacity-80" style={{ border: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                  <RotateCcw className="w-4 h-4" />
                </button>
              )}
            </div>

            {error && (
              <div
                className="px-3 py-2 rounded-xl text-[12px] font-medium"
                style={{ background: 'var(--color-error-bg)', color: 'var(--color-error)' }}
              >
                {error}
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Footer */}
      {showBranding && (
        <div className="prism-footer">
          {companyLogo && (
            <img src={companyLogo} alt={companyName || 'Company logo'} className="prism-footer-logo" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          )}
          <span aria-label="Powered by MapQuest">
            {companyName && <span style={{ fontWeight: 600 }}>{companyName} · </span>}
            Powered by
          </span>
          <MapQuestPoweredLogo darkMode={darkMode} />
        </div>
      )}
    </div>
  );
}

