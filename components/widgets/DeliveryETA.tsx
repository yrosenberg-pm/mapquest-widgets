// components/widgets/DeliveryETA.tsx
'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Package,
  Truck,
  MapPin,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  AlertTriangle,
  Star,
} from 'lucide-react';
import { geocode, optimizeRoute } from '@/lib/mapquest';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import WidgetHeader from './WidgetHeader';
import { resolveMapCenter, type DemoMapProps } from '@/lib/demo/mapDefaults';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';

type Stage = 'preparing' | 'in_transit' | 'nearby' | 'delivered';

interface DeliveryETAProps extends DemoMapProps {
  orderId?: string;
  destinationAddress: string;
  driverLocation?: { lat: number; lng: number };
  initialStatus?: Stage;
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
  simulateMovement?: boolean;
}

/** Prior layout 620×280; gallery/embed size +25%. */
const DELIVERY_MAP_HEIGHT_PX = 350;

const PREP_MS = 3000;
const STOP_PAUSE_MS = 3000;
const DELIVERED_PAUSE_MS = 6000;
/** Real-world minutes a driver spends at each earlier drop-off (folds into the ETA). */
const STOP_SERVICE_MIN = 2;
/** Compress the trip's real drive time into roughly this demo window (pauses add on top). */
const MIN_DRIVE_MS = 75_000;
const MAX_DRIVE_MS = 105_000;
/** Simulated demo event: the once-per-run traffic delay on the final leg, in minutes. */
const TRAFFIC_DELAY_MIN = 3;

interface Scenario {
  /** Store origin; omitted → a fixed offset from the customer (keeps the demo region's route). */
  storeAddress?: string;
  storeName: string;
  /** Earlier drop-off addresses; omitted → offsets from the customer (region-aware). */
  dropAddresses?: string[];
  /** Customer address; omitted → the widget's destinationAddress prop. */
  customerAddress?: string;
  order: { item: string; qty: string; thumb: string };
  driver: { name: string; initials: string; vehicle: string; plate: string };
  orderId: string;
}

/**
 * Demo scenarios the widget cycles through. The first keeps the demo region's
 * own delivery route (origin and drops are offsets from the destination, and
 * routing snaps every point to the road); the others are fixed LA-area trips.
 */
const SCENARIOS: Scenario[] = [
  {
    storeName: 'Fresh Fields Market',
    order: { item: 'Groceries', qty: '2 bags', thumb: '/demo/delivery/groceries.svg' },
    driver: { name: 'Maria', initials: 'M', vehicle: 'Gray Toyota Prius', plate: '8KXL204' },
    orderId: 'ORD-48213',
  },
  {
    storeAddress: '317 S Broadway, Los Angeles, CA 90013',
    storeName: 'Grand Central Market',
    dropAddresses: ['432 S Main St, Los Angeles, CA 90013', '1100 Wilshire Blvd, Los Angeles, CA 90017', '2005 W Sunset Blvd, Los Angeles, CA 90026'],
    customerAddress: '1342 Echo Park Ave, Los Angeles, CA 90026',
    order: { item: 'Large pepperoni pizza', qty: '1', thumb: '/demo/delivery/pizza.svg' },
    driver: { name: 'Alex', initials: 'A', vehicle: 'Blue Honda Civic', plate: '7TRV881' },
    orderId: 'ORD-51967',
  },
  {
    storeAddress: '419 N Fairfax Ave, Los Angeles, CA 90036',
    storeName: "Canter's Deli",
    dropAddresses: ['8383 Wilshire Blvd, Beverly Hills, CA 90211', '9500 Wilshire Blvd, Beverly Hills, CA 90212'],
    customerAddress: '10250 Santa Monica Blvd, Los Angeles, CA 90067',
    order: { item: 'Pastrami on rye combo', qty: '1', thumb: '/demo/delivery/deli.svg' },
    driver: { name: 'Jordan', initials: 'J', vehicle: 'White Kia Niro', plate: '6PLD339' },
    orderId: 'ORD-73305',
  },
];

/** Offsets (lat, lng) from the customer for scenario 1's store and drops. */
const REGION_STORE_OFFSET = { lat: 0.028, lng: 0.018 };
const REGION_DROP_OFFSETS = [
  { lat: 0.02, lng: 0.004 },
  { lat: 0.011, lng: 0.013 },
];

interface StopInfo {
  /** Index into the route shape where the car reaches this drop. */
  shapeIdx: number;
  /** Cumulative miles at the stop. */
  miles: number;
  lat: number;
  lng: number;
}

interface TripData {
  shape: { lat: number; lng: number }[];
  cum: number[];
  totalMiles: number;
  /** Traffic-adjusted drive minutes for the whole trip. */
  realMinutes: number;
  store: { lat: number; lng: number };
  customer: { lat: number; lng: number };
  stops: StopInfo[];
  /** Miles at which the final leg begins. */
  finalLegStartMiles: number;
}

function haversineMiles(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 3958.8;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

function bearingDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * toRad) * Math.cos(b.lat * toRad);
  const x =
    Math.cos(a.lat * toRad) * Math.sin(b.lat * toRad) -
    Math.sin(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.cos((b.lng - a.lng) * toRad);
  return (Math.atan2(y, x) * 180) / Math.PI;
}

/** Shortest-path angle lerp so the car eases into turns instead of snapping. */
function lerpAngle(from: number, to: number, t: number): number {
  const diff = ((to - from + 540) % 360) - 180;
  return from + diff * t;
}

function fmtClock(d: Date): string {
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function numberedStopIcon(n: number, done: boolean, accent: string): string {
  if (done) {
    return `<div style="width:22px;height:22px;border-radius:50%;background:#9ca3af;border:2.5px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;">
      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>
    </div>`;
  }
  return `<div style="width:22px;height:22px;border-radius:50%;background:#fff;border:2.5px solid ${accent};box-shadow:0 1px 4px rgba(0,0,0,0.3);display:flex;align-items:center;justify-content:center;font:700 11px system-ui;color:${accent};">${n}</div>`;
}

export default function DeliveryETA({
  orderId,
  destinationAddress,
  driverLocation,
  initialStatus,
  accentColor = '#6366f1',
  darkMode = false,
  mapType,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  simulateMovement = true,
  defaultMapCenter,
}: DeliveryETAProps) {
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [runKey, setRunKey] = useState(0); // bump to replay the current scenario
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [trip, setTrip] = useState<TripData | null>(null);
  const [stage, setStage] = useState<Stage>(initialStatus ?? 'preparing');
  const [carPose, setCarPose] = useState<{ lat: number; lng: number; bearing: number } | null>(null);
  const [drivenCoords, setDrivenCoords] = useState<{ lat: number; lng: number }[]>([]);
  const [stopsDone, setStopsDone] = useState(0);
  const [trafficDelay, setTrafficDelay] = useState<{ slice: { lat: number; lng: number }[] } | null>(null);
  const [stats, setStats] = useState<{
    remainMinutes: number;
    remainMiles: number;
    arrival: Date;
    updated: Date;
    progressPct: number;
  } | null>(null);
  const [deliveredAt, setDeliveredAt] = useState<Date | null>(null);
  const [rating, setRating] = useState(0);

  const rafRef = useRef<number>(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const tripCacheRef = useRef(new Map<string, TripData>());

  const scenario = SCENARIOS[scenarioIdx % SCENARIOS.length];

  const clearTimers = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  // ── load the optimized trip + run the simulation ──
  useEffect(() => {
    let cancelled = false;

    const load = async (): Promise<TripData | null> => {
      const custAddr = scenario.customerAddress ?? destinationAddress;
      const cacheKey = `${scenarioIdx}|${custAddr}`;
      const cached = tripCacheRef.current.get(cacheKey);
      if (cached) return cached;

      // Resolve every stop to coordinates (routing snaps them to roads).
      const custGeo = await geocode(custAddr);
      if (!custGeo) return null;
      const customer = { lat: custGeo.lat, lng: custGeo.lng };

      let store: { lat: number; lng: number };
      let drops: { lat: number; lng: number }[];
      if (scenario.storeAddress && scenario.dropAddresses) {
        const geos = await Promise.all([
          geocode(scenario.storeAddress),
          ...scenario.dropAddresses.map((a) => geocode(a)),
        ]);
        if (geos.some((g) => !g)) return null;
        store = { lat: geos[0]!.lat, lng: geos[0]!.lng };
        drops = geos.slice(1).map((g) => ({ lat: g!.lat, lng: g!.lng }));
      } else {
        store = driverLocation ?? {
          lat: customer.lat + REGION_STORE_OFFSET.lat,
          lng: customer.lng + REGION_STORE_OFFSET.lng,
        };
        drops = REGION_DROP_OFFSETS.map((o) => ({
          lat: customer.lat + o.lat,
          lng: customer.lng + o.lng,
        }));
      }

      // One optimized-route call per scenario (store first, customer last; the
      // API reorders the drops in between). Cached for replays.
      const result = await optimizeRoute([store, ...drops, customer]);
      if (!result?.shapePoints || result.shapePoints.length < 2) return null;

      const shape = result.shapePoints;
      const cum: number[] = [0];
      for (let i = 1; i < shape.length; i++) {
        cum.push(cum[i - 1] + haversineMiles(shape[i - 1], shape[i]));
      }
      const totalMiles = cum[cum.length - 1];

      // Earlier drops sit at the start of legs 2..n-1 (legIndexes[i] = shape
      // index where leg i begins, with a trailing end sentinel).
      const legIdx = result.legIndexes;
      const legCount = drops.length + 1;
      const stops: StopInfo[] = [];
      for (let leg = 1; leg < legCount; leg++) {
        let shapeIdx: number;
        if (legIdx && legIdx.length > leg) {
          shapeIdx = Math.min(legIdx[leg], shape.length - 1);
        } else {
          // Fallback: nearest shape point to the drop (visit order from locationSequence).
          const seq = result.locationSequence?.[leg] ?? leg;
          const drop = [store, ...drops, customer][seq];
          let best = 0;
          let bestD = Infinity;
          for (let i = 0; i < shape.length; i++) {
            const d = haversineMiles(shape[i], drop);
            if (d < bestD) {
              bestD = d;
              best = i;
            }
          }
          shapeIdx = best;
        }
        stops.push({ shapeIdx, miles: cum[shapeIdx], lat: shape[shapeIdx].lat, lng: shape[shapeIdx].lng });
      }
      stops.sort((a, b) => a.miles - b.miles);

      const data: TripData = {
        shape,
        cum,
        totalMiles,
        realMinutes: result.realTimeSeconds ? result.realTimeSeconds / 60 : result.time || 20,
        store: shape[0],
        customer: shape[shape.length - 1],
        stops,
        finalLegStartMiles: stops.length ? stops[stops.length - 1].miles : 0,
      };
      tripCacheRef.current.set(cacheKey, data);
      return data;
    };

    const run = (data: TripData) => {
      const reduceMotion =
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

      const driveMs = Math.min(MAX_DRIVE_MS, Math.max(MIN_DRIVE_MS, data.realMinutes * 5000));
      const total = data.cum[data.cum.length - 1] || 0.0001;
      const baseRealMin = () => data.realMinutes;

      setStage('preparing');
      setStopsDone(0);
      setTrafficDelay(null);
      setRating(0);
      setDeliveredAt(null);
      setDrivenCoords([]);
      setCarPose({ ...data.shape[0], bearing: bearingDeg(data.shape[0], data.shape[1]) });
      setStats({
        remainMinutes: Math.max(1, Math.ceil(baseRealMin() + STOP_SERVICE_MIN * data.stops.length)),
        remainMiles: data.totalMiles,
        arrival: new Date(Date.now() + (baseRealMin() + STOP_SERVICE_MIN * data.stops.length) * 60000),
        updated: new Date(),
        progressPct: 0,
      });

      if (!simulateMovement) return; // static view: car waits at the store

      let segIdx = 0;
      let smoothedBearing = bearingDeg(data.shape[0], data.shape[1]);
      let lastSplit = 0;
      let lastStats = 0;
      let stopPointer = 0;
      let pausedUntil = 0;
      let pausedTotal = 0;
      let pauseStart = 0;
      let delayTriggered = false;
      let delayMin = 0;
      // SIMULATED DEMO EVENT: where on the final leg the traffic delay fires.
      const delayAtMiles = data.finalLegStartMiles + (total - data.finalLegStartMiles) * 0.4;

      const poseAt = (miles: number) => {
        while (segIdx < data.cum.length - 2 && data.cum[segIdx + 1] < miles) segIdx++;
        while (segIdx > 0 && data.cum[segIdx] > miles) segIdx--;
        const a = data.shape[segIdx];
        const b = data.shape[Math.min(segIdx + 1, data.shape.length - 1)];
        const segLen = data.cum[segIdx + 1] - data.cum[segIdx] || 1e-9;
        const t = Math.min(1, Math.max(0, (miles - data.cum[segIdx]) / segLen));
        return {
          lat: a.lat + (b.lat - a.lat) * t,
          lng: a.lng + (b.lng - a.lng) * t,
          rawBearing: bearingDeg(a, b),
        };
      };

      const tick = (driveStart: number, now: number): number => {
        // Hold position while paused at a drop-off.
        if (pausedUntil > now) {
          setStats((prev) => (prev ? { ...prev, updated: new Date() } : prev));
          return -1;
        }
        if (pausedUntil > 0 && pauseStart > 0) {
          pausedTotal += pausedUntil - pauseStart;
          pausedUntil = 0;
          pauseStart = 0;
        }

        const effMs = now - driveStart - pausedTotal;
        const fraction = Math.min(1, effMs / driveMs);
        let miles = fraction * total;

        // Reached the next earlier drop: snap to it, pause, mark it done.
        if (stopPointer < data.stops.length && miles >= data.stops[stopPointer].miles) {
          miles = data.stops[stopPointer].miles;
          pauseStart = now;
          pausedUntil = now + STOP_PAUSE_MS;
          stopPointer++;
          setStopsDone(stopPointer);
        }

        // SIMULATED DEMO EVENT: one traffic slowdown on the final leg. The
        // arrival pushes out by TRAFFIC_DELAY_MIN and that stretch of road is
        // tinted with the traffic palette.
        if (!delayTriggered && stopPointer >= data.stops.length && miles >= delayAtMiles) {
          delayTriggered = true;
          delayMin = TRAFFIC_DELAY_MIN;
          const sliceEnd = Math.min(total, delayAtMiles + Math.max(0.3, (total - delayAtMiles) * 0.5));
          const sliceCoords = data.shape.filter((_, i) => data.cum[i] >= delayAtMiles - 0.02 && data.cum[i] <= sliceEnd);
          if (sliceCoords.length >= 2) setTrafficDelay({ slice: sliceCoords });
        }

        const pose = poseAt(miles);
        smoothedBearing = reduceMotion ? pose.rawBearing : lerpAngle(smoothedBearing, pose.rawBearing, 0.25);
        setCarPose({ lat: pose.lat, lng: pose.lng, bearing: smoothedBearing });

        if (now - lastSplit > 300 || fraction >= 1) {
          lastSplit = now;
          setDrivenCoords([...data.shape.slice(0, segIdx + 1), { lat: pose.lat, lng: pose.lng }]);
        }

        const remainMiles = Math.max(0, total - miles);
        const stopsLeft = data.stops.length - stopPointer;
        const remainRealMin =
          baseRealMin() * (remainMiles / total) + STOP_SERVICE_MIN * stopsLeft + delayMin;
        if (now - lastStats > 1000 || fraction >= 1) {
          lastStats = now;
          setStats({
            remainMinutes: remainMiles > 0.1 ? Math.max(1, Math.ceil(remainRealMin)) : 0,
            remainMiles,
            arrival: new Date(Date.now() + remainRealMin * 60000),
            updated: new Date(),
            progressPct: 8 + fraction * 84,
          });
        }
        if (fraction < 1) {
          setStage(
            stopsLeft === 0 && (remainMiles < 0.5 || remainRealMin < 2) ? 'nearby' : 'in_transit',
          );
        }
        return fraction;
      };

      const finish = () => {
        const at = new Date();
        setStage('delivered');
        setDeliveredAt(at);
        setCarPose({ ...data.customer, bearing: smoothedBearing });
        setDrivenCoords(data.shape);
        setStats({ remainMinutes: 0, remainMiles: 0, arrival: at, updated: at, progressPct: 100 });
        timersRef.current.push(
          setTimeout(() => setScenarioIdx((i) => (i + 1) % SCENARIOS.length), DELIVERED_PAUSE_MS),
        );
      };

      // Preparing stage fills the first sliver of the bar, then the drive starts.
      const prepStart = performance.now();
      const prepTimer = setInterval(() => {
        const pct = Math.min(1, (performance.now() - prepStart) / PREP_MS);
        setStats((prev) => (prev ? { ...prev, progressPct: pct * 8, updated: new Date() } : prev));
      }, 250);
      timersRef.current.push(prepTimer as unknown as ReturnType<typeof setTimeout>);

      timersRef.current.push(
        setTimeout(() => {
          clearInterval(prepTimer);
          setStage('in_transit');
          const driveStart = performance.now();

          if (reduceMotion) {
            const stepTimer = setInterval(() => {
              const f = tick(driveStart, performance.now());
              if (f >= 1) {
                clearInterval(stepTimer);
                finish();
              }
            }, 1000);
            timersRef.current.push(stepTimer as unknown as ReturnType<typeof setTimeout>);
          } else {
            const frame = (now: number) => {
              const f = tick(driveStart, now);
              if (f >= 1) {
                finish();
                return;
              }
              rafRef.current = requestAnimationFrame(frame);
            };
            rafRef.current = requestAnimationFrame(frame);
          }
        }, PREP_MS),
      );
    };

    (async () => {
      setLoading(true);
      setLoadError(null);
      try {
        const data = await load();
        if (cancelled) return;
        if (!data) {
          setLoadError('Could not load the delivery route. Check the connection and try again.');
          return;
        }
        setTrip(data);
        run(data);
      } catch (err) {
        console.error('Failed to initialize delivery:', err);
        if (!cancelled) setLoadError('Could not load the delivery route. Check the connection and try again.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      clearTimers();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenarioIdx, runKey, destinationAddress, simulateMovement]);

  const replay = useCallback(() => {
    clearTimers();
    setRunKey((k) => k + 1);
  }, [clearTimers]);

  // ── presentation ──
  const statusInfo = (() => {
    switch (stage) {
      case 'preparing':
        return { icon: Package, text: 'Preparing your order', color: '#f59e0b' };
      case 'in_transit':
        return { icon: Truck, text: `${scenario.driver.name} is on the way`, color: accentColor };
      case 'nearby':
        return { icon: MapPin, text: `${scenario.driver.name} is nearby`, color: '#22c55e' };
      case 'delivered':
        return { icon: CheckCircle2, text: 'Delivered!', color: '#22c55e' };
    }
  })();
  const StatusIcon = statusInfo.icon;
  const steps: Stage[] = ['preparing', 'in_transit', 'nearby', 'delivered'];
  const currentIndex = steps.indexOf(stage);
  const progressPercent = stats?.progressPct ?? 0;

  const stopsLeft = trip ? trip.stops.length - stopsDone : 0;
  const stopsLine =
    stage === 'delivered' || !trip || trip.stops.length === 0
      ? null
      : stopsLeft === 0
        ? "You're next"
        : `${stopsLeft} ${stopsLeft === 1 ? 'stop' : 'stops'} before you`;

  const markers = useMemo(() => {
    if (!trip) return [];
    const list: Array<{
      id?: string;
      lat: number;
      lng: number;
      label: string;
      color: string;
      type?: 'home' | 'poi' | 'default';
      iconHtml?: string;
      iconSize?: [number, number];
      iconAnchor?: [number, number];
      zIndexOffset?: number;
    }> = [];
    // Store pin at the route start (snapped to the road).
    list.push({
      lat: trip.store.lat,
      lng: trip.store.lng,
      label: scenario.storeName,
      color: '#f59e0b',
      type: 'poi',
    });
    // Numbered earlier drop-offs; done ones turn gray with a check.
    trip.stops.forEach((stop, i) => {
      list.push({
        // The done state is part of the id so the marker re-renders its icon.
        id: `drop-${i}-${i < stopsDone ? 'done' : 'todo'}`,
        lat: stop.lat,
        lng: stop.lng,
        label: `Drop-off ${i + 1}`,
        color: accentColor,
        iconHtml: numberedStopIcon(i + 1, i < stopsDone, accentColor),
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });
    });
    // Fixed home pin at the delivery address — never moves.
    list.push({
      lat: trip.customer.lat,
      lng: trip.customer.lng,
      label: 'Delivery Address',
      color: '#16A34A',
      type: 'home',
      zIndexOffset: 100,
    });
    return list;
  }, [trip, scenario.storeName, stopsDone, accentColor]);

  const fitBounds = useMemo(() => {
    if (!trip) return undefined;
    let north = -90, south = 90, east = -180, west = 180;
    for (const p of trip.shape) {
      if (p.lat > north) north = p.lat;
      if (p.lat < south) south = p.lat;
      if (p.lng > east) east = p.lng;
      if (p.lng < west) west = p.lng;
    }
    return { north, south, east, west, padding: 48, fitKey: `${scenarioIdx}-${runKey}` };
  }, [trip, scenarioIdx, runKey]);

  // Faded overlay covering the driven road, plus the simulated traffic stretch.
  const overlayPolylines = useMemo(() => {
    const lines: { coords: { lat: number; lng: number }[]; color: string; weight: number; opacity: number }[] = [];
    if (trafficDelay && stage !== 'delivered') {
      lines.push({ coords: trafficDelay.slice, color: '#ef4444', weight: 6, opacity: 0.85 });
    }
    if (drivenCoords.length >= 2) {
      lines.push({
        coords: drivenCoords,
        color: darkMode ? '#475569' : '#b6bcc7',
        weight: 5,
        opacity: 0.9,
      });
    }
    return lines;
  }, [drivenCoords, trafficDelay, stage, darkMode]);

  const mapCenter = resolveMapCenter(trip?.customer, defaultMapCenter);

  return (
    <div
      className="prism-widget w-full md:w-[775px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{
        fontFamily: fontFamily || 'var(--brand-font)',
        '--brand-primary': accentColor,
      } as React.CSSProperties}
    >
      <WidgetHeader
        title="Delivery ETA"
        subtitle="Estimate delivery status and arrival time to an address."
        variant="impressive"
        layout="inline"
        icon={<Package className="w-4 h-4" />}
      />
      {/* Header: order + driver + live updated time */}
      <div
        className="px-4 py-3 flex items-center justify-between gap-3"
        style={{ borderBottom: '1px solid var(--border-subtle)' }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
            style={{ background: `linear-gradient(135deg, ${accentColor}, ${accentColor}bb)` }}
            aria-hidden
          >
            {scenario.driver.initials}
          </div>
          <div className="min-w-0">
            <h3 className="font-semibold truncate" style={{ color: 'var(--text-main)' }}>
              {scenario.driver.name} · {scenario.driver.vehicle} · {scenario.driver.plate}
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Order {orderId ?? scenario.orderId} · Live tracking
            </p>
          </div>
        </div>
        <div className="flex items-center gap-3 flex-shrink-0">
          <div className="text-xs flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
            <RefreshCw className="w-3 h-3" />
            {stats && `Updated ${stats.updated.toLocaleTimeString()}`}
          </div>
          <button
            onClick={replay}
            className="text-xs flex items-center gap-1 px-2 py-1 rounded-md transition-colors hover:opacity-80"
            style={{ color: 'var(--text-muted)', border: '1px solid var(--border-subtle)' }}
            title="Replay the delivery"
          >
            <RotateCcw className="w-3 h-3" />
            Replay
          </button>
        </div>
      </div>

      {loading ? (
        <div className="h-80 flex items-center justify-center">
          <Loader2 className="w-8 h-8 prism-spinner" style={{ color: 'var(--text-muted)' }} />
        </div>
      ) : loadError ? (
        <div className="h-80 flex flex-col items-center justify-center gap-3 px-6 text-center">
          <AlertTriangle className="w-8 h-8" style={{ color: '#f59e0b' }} />
          <p className="text-sm" style={{ color: 'var(--text-muted)' }}>{loadError}</p>
          <button
            onClick={replay}
            className="text-sm px-3 py-1.5 rounded-lg text-white"
            style={{ backgroundColor: accentColor }}
          >
            Try again
          </button>
        </div>
      ) : (
        <>
          {/* Order card / delivered card */}
          <div
            className="px-4 py-2.5 flex items-center gap-3"
            style={{ borderBottom: '1px solid var(--border-subtle)' }}
          >
            {stage === 'delivered' ? (
              <>
                <img
                  src="/demo/delivery/doorstep.svg"
                  alt="Proof of delivery at the doorstep"
                  className="h-14 rounded-lg flex-shrink-0"
                />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium" style={{ color: 'var(--text-main)' }}>
                    Left at your door
                  </div>
                  <div className="flex items-center gap-1 mt-1" role="radiogroup" aria-label="Rate your driver">
                    <span className="text-xs mr-1" style={{ color: 'var(--text-muted)' }}>
                      Rate your driver
                    </span>
                    {[1, 2, 3, 4, 5].map((n) => (
                      <button key={n} onClick={() => setRating(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`}>
                        <Star
                          className="w-4 h-4"
                          style={{
                            color: n <= rating ? '#f59e0b' : 'var(--border-default)',
                            fill: n <= rating ? '#f59e0b' : 'none',
                          }}
                        />
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <>
                <img src={scenario.order.thumb} alt="" className="w-10 h-10 rounded-lg flex-shrink-0" />
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate" style={{ color: 'var(--text-main)' }}>
                    {scenario.order.item} · {scenario.order.qty}
                  </div>
                  <div className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                    {scenario.storeName}
                    {stage === 'preparing' && ' · Being prepared'}
                  </div>
                </div>
                {stopsLine && (
                  <div
                    className="text-xs font-medium px-2 py-1 rounded-full flex-shrink-0"
                    style={{
                      color: stopsLeft === 0 ? '#16a34a' : accentColor,
                      backgroundColor: (stopsLeft === 0 ? '#16a34a' : accentColor) + '15',
                    }}
                  >
                    {stopsLine}
                  </div>
                )}
              </>
            )}
          </div>

          {/* Traffic delay banner (simulated demo event) */}
          {trafficDelay && stage !== 'delivered' && (
            <div
              className="px-4 py-2 flex items-center gap-2 text-xs font-medium"
              style={{ backgroundColor: '#ef444415', color: '#dc2626' }}
            >
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
              Running {TRAFFIC_DELAY_MIN} min late due to traffic
              {stats && <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}> · now arriving {fmtClock(stats.arrival)}</span>}
            </div>
          )}

          {/* Status Banner */}
          <div
            className="px-4 py-3 flex items-center gap-3"
            style={{ backgroundColor: statusInfo.color + '15' }}
          >
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center"
              style={{ backgroundColor: statusInfo.color + '25' }}
            >
              <span style={{ color: statusInfo.color }}>
                <StatusIcon className="w-5 h-5" />
              </span>
            </div>
            <div className="flex-1">
              <div className="font-medium" style={{ color: 'var(--text-main)' }}>
                {statusInfo.text}
              </div>
              {stage === 'delivered' ? (
                <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  {deliveredAt && `Delivered at ${fmtClock(deliveredAt)}`}
                </div>
              ) : (
                stats && (
                  <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                    {stats.remainMinutes} min away · {stats.remainMiles.toFixed(1)} miles · Arriving{' '}
                    {fmtClock(stats.arrival)}
                  </div>
                )
              )}
            </div>
            {stage !== 'delivered' && stats && (
              <div className="text-right">
                <div className="text-2xl font-bold" style={{ color: statusInfo.color }}>
                  {stats.remainMinutes}
                </div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  min
                </div>
              </div>
            )}
          </div>

          {/* Progress Bar */}
          <div className="px-5 py-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <div className="relative h-3">
              <div
                className="absolute top-1/2 left-0 right-0 h-1 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: 'var(--border-default)' }}
              />
              <div
                className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full"
                style={{
                  backgroundColor: accentColor,
                  width: `${progressPercent}%`,
                  transition: 'width 1s linear',
                }}
              />
              <div className="absolute top-1/2 left-0 right-0 -translate-y-1/2 flex justify-between">
                {steps.map((step, index) => (
                  <div
                    key={step}
                    className="w-3 h-3 rounded-full"
                    style={{
                      backgroundColor: index <= currentIndex ? accentColor : 'var(--border-default)',
                      boxShadow: index === currentIndex ? `0 0 0 4px ${accentColor}30` : undefined,
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-between mt-2">
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Preparing</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>On the way</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Nearby</span>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Delivered</span>
            </div>
          </div>

          {/* Map */}
          <div style={{ borderTop: '1px solid var(--border-subtle)', height: `${DELIVERY_MAP_HEIGHT_PX}px` }}>
            <MapQuestMap
              center={mapCenter}
              zoom={13}
              darkMode={darkMode}
              mapType={mapType}
              accentColor={accentColor}
              markers={markers}
              height="100%"
              showRoute={!!trip}
              routeStart={trip?.store}
              routeEnd={trip?.customer}
              routePolyline={trip?.shape}
              polylines={overlayPolylines}
              driverPosition={carPose ? { lat: carPose.lat, lng: carPose.lng } : undefined}
              driverBearing={carPose?.bearing}
              driverIcon="car"
              fitBounds={fitBounds}
              suppressRouteAutoFit
              followPropView={false}
            />
          </div>
        </>
      )}

      {/* Footer */}
      {showBranding && (
        <div className="prism-footer">
          {companyLogo && (
            <img
              src={companyLogo}
              alt={companyName || 'Company logo'}
              className="prism-footer-logo"
              onError={(e) => {
                (e.target as HTMLImageElement).style.display = 'none';
              }}
            />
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
