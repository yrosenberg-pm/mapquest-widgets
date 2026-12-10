// components/widgets/SmartDispatch.tsx
'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Car,
  MapPin,
  CheckCircle2,
  Loader2,
  RotateCcw,
  AlertTriangle,
  Radar,
  Flag,
  Zap,
} from 'lucide-react';
import { geocode, getDirections, getRouteMatrix } from '@/lib/mapquest';
import {
  haversineMiles,
  bearingDeg,
  lerpAngle,
  cumulativeMiles,
  makePoseAt,
  fmtClock,
  prefersReducedMotion,
  type LatLng,
} from '@/lib/routeSim';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import WidgetHeader from './WidgetHeader';
import AddressAutocomplete from '../AddressAutocomplete';
import { type DemoMapProps } from '@/lib/demo/mapDefaults';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';

type RideStage = 'idle' | 'finding' | 'to_pickup' | 'arrived' | 'on_trip' | 'dropped';

interface SmartDispatchProps extends DemoMapProps {
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
}

const ARRIVED_PAUSE_MS = 3000;
const DROPPED_PAUSE_MS = 6000;
/** Compress each leg's real drive time into these demo windows. */
const PICKUP_LEG_MS: [number, number] = [20_000, 38_000];
const TRIP_LEG_MS: [number, number] = [28_000, 50_000];
/** DEMO fare formula — not a MapQuest pricing API. */
const FARE_BASE = 2.5;
const FARE_PER_MILE = 1.6;
const FARE_PER_MIN = 0.35;

const DRIVER_POOL = [
  { name: 'Maria', vehicle: 'Gray Toyota Prius', plate: '8KXL204', rating: 4.9 },
  { name: 'Alex', vehicle: 'Blue Honda Civic', plate: '7TRV881', rating: 4.8 },
  { name: 'Jordan', vehicle: 'White Kia Niro', plate: '6PLD339', rating: 5.0 },
  { name: 'Priya', vehicle: 'Silver Hyundai Ioniq', plate: '5QWM512', rating: 4.9 },
  { name: 'Diego', vehicle: 'Black Tesla Model 3', plate: '9HTB627', rating: 4.7 },
  { name: 'Nina', vehicle: 'Red Mazda 3', plate: '4ZKC098', rating: 4.8 },
  { name: 'Omar', vehicle: 'White Toyota Camry', plate: '3VRN415', rating: 4.9 },
  { name: 'Lena', vehicle: 'Blue Chevy Bolt', plate: '2JPX730', rating: 4.8 },
];

interface Scenario {
  name: string;
  city: string;
  pickupAddress: string;
  dropoffAddress: string;
  /** Verified coordinates for the preset addresses (skips geocoding drift). */
  pickupLatLng: { lat: number; lng: number };
  dropoffLatLng: { lat: number; lng: number };
  /**
   * Hand-placed on real roads and verified against the Route Matrix so the
   * straight-line-nearest driver is NOT the fastest by road (a river, park or
   * one-way grid separates it from the pickup).
   */
  drivers: LatLng[];
}

const SCENARIOS: Scenario[] = [
  {
    name: 'Los Angeles',
    city: 'Echo Park → LA Live',
    pickupAddress: 'Echo Park Lake, Los Angeles, CA 90026',
    dropoffAddress: '800 W Olympic Blvd, Los Angeles, CA 90015',
    pickupLatLng: { lat: 34.0782, lng: -118.2606 },
    dropoffLatLng: { lat: 34.0452, lng: -118.2673 },
    drivers: [
      { lat: 34.0827, lng: -118.2498 }, // Elysian Park side — nearest straight-line, slower by road
      { lat: 34.092, lng: -118.26 },
      { lat: 34.0885, lng: -118.273 },
      { lat: 34.0637, lng: -118.2683 },
      { lat: 34.086, lng: -118.282 },
      { lat: 34.0623, lng: -118.238 },
      { lat: 34.066, lng: -118.285 },
    ],
  },
  {
    name: 'New York',
    city: 'South Street Seaport → Midtown',
    pickupAddress: '89 South St, New York, NY 10038',
    dropoffAddress: '350 5th Ave, New York, NY 10118',
    pickupLatLng: { lat: 40.7063, lng: -74.0036 },
    dropoffLatLng: { lat: 40.7484, lng: -73.9857 },
    drivers: [
      { lat: 40.7023, lng: -73.9955 }, // DUMBO, across the East River — nearest straight-line
      { lat: 40.704, lng: -74.0155 },
      { lat: 40.7158, lng: -73.997 },
      { lat: 40.7093, lng: -74.0128 },
      { lat: 40.715, lng: -73.986 },
      { lat: 40.7163, lng: -74.0086 },
      { lat: 40.723, lng: -74.0 },
    ],
  },
  {
    name: 'Chicago',
    city: 'Michigan & Wacker → McCormick Place',
    pickupAddress: '151 E Wacker Dr, Chicago, IL 60601',
    dropoffAddress: '2301 S King Dr, Chicago, IL 60616',
    pickupLatLng: { lat: 41.8858, lng: -87.6229 },
    dropoffLatLng: { lat: 41.8512, lng: -87.6177 },
    drivers: [
      { lat: 41.8907, lng: -87.6153 }, // across the Chicago River at Ogden Slip — nearest straight-line
      { lat: 41.8867, lng: -87.635 },
      { lat: 41.8867, lng: -87.6118 },
      { lat: 41.872, lng: -87.6245 },
      { lat: 41.8737, lng: -87.629 },
      { lat: 41.9031, lng: -87.6287 },
      { lat: 41.8946, lng: -87.6362 },
      { lat: 41.8865, lng: -87.648 },
    ],
  },
];

/** Chicago's pickup geocode sits on the river bank; nudge matrix anchor only via geocode result. */

interface RankedDriver {
  idx: number;
  name: string;
  vehicle: string;
  plate: string;
  rating: number;
  pos: LatLng;
  straightMiles: number;
  roadMinutes: number;
  roadMiles: number;
  rank: number;
}

interface DispatchData {
  pickup: LatLng;
  dropoff: LatLng;
  ranked: RankedDriver[];
  winner: RankedDriver;
  nearest: RankedDriver;
  matrixMs: number;
  pickupRoute: { shape: LatLng[]; cum: number[]; realMinutes: number; miles: number };
  tripRoute: { shape: LatLng[]; cum: number[]; realMinutes: number; miles: number };
  fare: number;
}

function idleCarIcon(color: string): string {
  return `<div style="width:26px;height:26px;filter:drop-shadow(0 1px 3px rgba(0,0,0,0.35));">
    <svg width="26" height="26" viewBox="0 0 24 24">
      <rect x="7" y="2.5" width="10" height="19" rx="3.6" fill="${color}" stroke="white" stroke-width="1.6"/>
      <rect x="8.5" y="6.4" width="7" height="3.4" rx="1.2" fill="white" opacity="0.85"/>
      <rect x="8.5" y="15.6" width="7" height="2.6" rx="1" fill="white" opacity="0.5"/>
    </svg>
  </div>`;
}

export default function SmartDispatch({
  accentColor = '#6366f1',
  darkMode = false,
  mapType,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  defaultMapCenter,
}: SmartDispatchProps) {
  const [scenarioIdx, setScenarioIdx] = useState(0);
  const [runKey, setRunKey] = useState(0);
  const [autoRun, setAutoRun] = useState(true);
  const [stage, setStage] = useState<RideStage>('idle');
  const [pickupQuery, setPickupQuery] = useState(SCENARIOS[0].pickupAddress);
  const [dropoffQuery, setDropoffQuery] = useState(SCENARIOS[0].dropoffAddress);
  const [data, setData] = useState<DispatchData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [carPose, setCarPose] = useState<{ lat: number; lng: number; bearing: number } | null>(null);
  const [drivenCoords, setDrivenCoords] = useState<LatLng[]>([]);
  const [activeLeg, setActiveLeg] = useState<'pickup' | 'trip'>('pickup');
  const [stats, setStats] = useState<{
    remainMinutes: number;
    remainMiles: number;
    arrival: Date;
    updated: Date;
    progressPct: number;
  } | null>(null);
  const [droppedAt, setDroppedAt] = useState<Date | null>(null);

  const rafRef = useRef<number>(0);
  const timersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const cacheRef = useRef(new Map<string, DispatchData>());
  const stageRef = useRef<RideStage>('idle');
  stageRef.current = stage;

  const scenario = SCENARIOS[scenarioIdx % SCENARIOS.length];

  const clearTimers = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    for (const t of timersRef.current) clearTimeout(t);
    timersRef.current = [];
  }, []);

  // Reset the inputs whenever the scenario changes.
  useEffect(() => {
    setPickupQuery(scenario.pickupAddress);
    setDropoffQuery(scenario.dropoffAddress);
  }, [scenario.pickupAddress, scenario.dropoffAddress]);

  const loadDispatch = useCallback(
    async (
      pickupAddr: string,
      dropoffAddr: string,
      drivers: LatLng[],
      pinned?: { pickup: LatLng; dropoff: LatLng },
    ): Promise<DispatchData | null> => {
      const cacheKey = `${pickupAddr}|${dropoffAddr}`;
      const cached = cacheRef.current.get(cacheKey);
      if (cached) return cached;

      let pickup: LatLng;
      let dropoff: LatLng;
      if (pinned) {
        pickup = pinned.pickup;
        dropoff = pinned.dropoff;
      } else {
        const [pickupGeo, dropGeo] = await Promise.all([geocode(pickupAddr), geocode(dropoffAddr)]);
        if (!pickupGeo || !dropGeo) return null;
        pickup = { lat: pickupGeo.lat, lng: pickupGeo.lng };
        dropoff = { lat: dropGeo.lat, lng: dropGeo.lng };
      }

      // ONE Route Matrix call: every driver as an origin, the pickup as the
      // single destination (manyToOne routes all locations to the first).
      const t0 = performance.now();
      const matrix = await getRouteMatrix([pickup, ...drivers], { manyToOne: true });
      const matrixMs = Math.round(performance.now() - t0);
      if (!matrix.time || matrix.time.length < drivers.length + 1) return null;

      const ranked: RankedDriver[] = drivers
        .map((pos, i) => ({
          idx: i,
          ...DRIVER_POOL[i % DRIVER_POOL.length],
          pos,
          straightMiles: haversineMiles(pos, pickup),
          roadMinutes: matrix.time[i + 1] / 60,
          roadMiles: matrix.distance[i + 1],
          rank: 0,
        }))
        .sort((a, b) => a.roadMinutes - b.roadMinutes)
        .map((d, i) => ({ ...d, rank: i + 1 }));

      const winner = ranked[0];
      const nearest = ranked.reduce((min, d) => (d.straightMiles < min.straightMiles ? d : min), ranked[0]);

      // Two Directions calls (fullShape raw, traffic) for the animation.
      const [toPickup, toDrop] = await Promise.all([
        getDirections(`${winner.pos.lat},${winner.pos.lng}`, `${pickup.lat},${pickup.lng}`),
        getDirections(`${pickup.lat},${pickup.lng}`, `${dropoff.lat},${dropoff.lng}`),
      ]);
      if (!toPickup?.shapePoints || toPickup.shapePoints.length < 2) return null;
      if (!toDrop?.shapePoints || toDrop.shapePoints.length < 2) return null;

      const mkLeg = (dir: typeof toPickup) => ({
        shape: dir!.shapePoints!,
        cum: cumulativeMiles(dir!.shapePoints!),
        realMinutes: dir!.realTimeSeconds ? dir!.realTimeSeconds / 60 : dir!.time || 10,
        miles: dir!.distance || 0,
      });
      const pickupRoute = mkLeg(toPickup);
      const tripRoute = mkLeg(toDrop);

      // DEMO fare formula (base + per mile + per minute) — not a MapQuest pricing API.
      const fare = FARE_BASE + FARE_PER_MILE * tripRoute.miles + FARE_PER_MIN * tripRoute.realMinutes;

      const result: DispatchData = {
        pickup,
        dropoff,
        ranked,
        winner,
        nearest,
        matrixMs,
        pickupRoute,
        tripRoute,
        fare,
      };
      cacheRef.current.set(cacheKey, result);
      return result;
    },
    [],
  );

  /** Animate one leg; resolves when the car reaches the end. */
  const animateLeg = useCallback(
    (
      leg: { shape: LatLng[]; cum: number[]; realMinutes: number },
      demoWindow: [number, number],
      onStats: (remainRealMin: number, remainMiles: number, fraction: number) => void,
    ): Promise<void> =>
      new Promise((resolve) => {
        const reduce = prefersReducedMotion();
        const total = leg.cum[leg.cum.length - 1] || 0.0001;
        const driveMs = Math.min(demoWindow[1], Math.max(demoWindow[0], leg.realMinutes * 5000));
        const poseAt = makePoseAt(leg.shape, leg.cum);
        let smoothed = bearingDeg(leg.shape[0], leg.shape[1]);
        let lastSplit = 0;
        let lastStats = 0;
        const start = performance.now();

        const step = (now: number): boolean => {
          const fraction = Math.min(1, (now - start) / driveMs);
          const miles = fraction * total;
          const pose = poseAt(miles);
          smoothed = reduce ? pose.rawBearing : lerpAngle(smoothed, pose.rawBearing, 0.25);
          setCarPose({ lat: pose.lat, lng: pose.lng, bearing: smoothed });
          if (now - lastSplit > 300 || fraction >= 1) {
            lastSplit = now;
            setDrivenCoords([...leg.shape.slice(0, pose.segIdx + 1), { lat: pose.lat, lng: pose.lng }]);
          }
          if (now - lastStats > 1000 || fraction >= 1) {
            lastStats = now;
            onStats(leg.realMinutes * (1 - fraction), total - miles, fraction);
          }
          return fraction >= 1;
        };

        if (reduce) {
          const timer = setInterval(() => {
            if (step(performance.now())) {
              clearInterval(timer);
              resolve();
            }
          }, 1000);
          timersRef.current.push(timer as unknown as ReturnType<typeof setTimeout>);
        } else {
          const frame = (now: number) => {
            if (step(now)) {
              resolve();
              return;
            }
            rafRef.current = requestAnimationFrame(frame);
          };
          rafRef.current = requestAnimationFrame(frame);
        }
      }),
    [],
  );

  /** A demo left running recovers from a transient API failure on its own. */
  const scheduleAutoRetry = useCallback(() => {
    if (!autoRunRef.current) return;
    timersRef.current.push(
      setTimeout(() => {
        setRunKey((k) => k + 1);
      }, 8000),
    );
  }, []);

  const requestRide = useCallback(async () => {
    clearTimers();
    setLoadError(null);
    setData(null);
    setCarPose(null);
    setDrivenCoords([]);
    setDroppedAt(null);
    setStats(null);
    setActiveLeg('pickup');
    setStage('finding');

    try {
      const usePresets =
        pickupQuery === scenario.pickupAddress && dropoffQuery === scenario.dropoffAddress;
      // A custom pickup reuses the LA driver layout as relative offsets.
      let drivers = scenario.drivers;
      if (!usePresets) {
        const geo = await geocode(pickupQuery);
        if (!geo) throw new Error('pickup');
        const base = SCENARIOS[0];
        const basePickup = base.pickupLatLng;
        drivers = base.drivers.map((d) => ({
          lat: geo.lat + (d.lat - basePickup.lat),
          lng: geo.lng + (d.lng - basePickup.lng),
        }));
      }

      const result = await loadDispatch(
        pickupQuery,
        dropoffQuery,
        drivers,
        usePresets ? { pickup: scenario.pickupLatLng, dropoff: scenario.dropoffLatLng } : undefined,
      );
      if (!result) {
        setStage('idle');
        setLoadError('Could not compare drivers. Check the connection and try again.');
        scheduleAutoRetry();
        return;
      }
      setData(result);
      setCarPose({
        ...result.winner.pos,
        bearing: bearingDeg(result.pickupRoute.shape[0], result.pickupRoute.shape[1]),
      });

      // Small pause so "Finding driver" reads before assignment.
      await new Promise<void>((r) => {
        timersRef.current.push(setTimeout(() => r(), 1400));
      });

      // Leg 1: assigned driver → pickup.
      setStage('to_pickup');
      setActiveLeg('pickup');
      setDrivenCoords([]);
      await animateLeg(result.pickupRoute, PICKUP_LEG_MS, (remainMin, remainMiles, fraction) => {
        setStats({
          remainMinutes: remainMiles > 0.1 ? Math.max(1, Math.ceil(remainMin)) : 0,
          remainMiles,
          arrival: new Date(Date.now() + remainMin * 60000),
          updated: new Date(),
          progressPct: 10 + fraction * 35,
        });
      });

      // Arrived at the pickup.
      setStage('arrived');
      setStats((prev) => (prev ? { ...prev, progressPct: 50, updated: new Date() } : prev));
      await new Promise<void>((r) => {
        timersRef.current.push(setTimeout(() => r(), ARRIVED_PAUSE_MS));
      });

      // Leg 2: pickup → drop-off.
      setStage('on_trip');
      setActiveLeg('trip');
      setDrivenCoords([]);
      setCarPose({
        ...result.tripRoute.shape[0],
        bearing: bearingDeg(result.tripRoute.shape[0], result.tripRoute.shape[1]),
      });
      await animateLeg(result.tripRoute, TRIP_LEG_MS, (remainMin, remainMiles, fraction) => {
        setStats({
          remainMinutes: remainMiles > 0.1 ? Math.max(1, Math.ceil(remainMin)) : 0,
          remainMiles,
          arrival: new Date(Date.now() + remainMin * 60000),
          updated: new Date(),
          progressPct: 55 + fraction * 45,
        });
      });

      // Dropped off; advance to the next scenario after a pause.
      const at = new Date();
      setStage('dropped');
      setDroppedAt(at);
      setStats({ remainMinutes: 0, remainMiles: 0, arrival: at, updated: at, progressPct: 100 });
      timersRef.current.push(
        setTimeout(() => {
          setScenarioIdx((i) => (i + 1) % SCENARIOS.length);
          setRunKey((k) => k + 1);
        }, DROPPED_PAUSE_MS),
      );
    } catch (err) {
      console.error('Smart Dispatch failed:', err);
      setStage('idle');
      setLoadError('Could not compare drivers. Check the connection and try again.');
      scheduleAutoRetry();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pickupQuery, dropoffQuery, scenario, loadDispatch, animateLeg, clearTimers]);

  const requestRideRef = useRef(requestRide);
  requestRideRef.current = requestRide;
  const autoRunRef = useRef(autoRun);
  autoRunRef.current = autoRun;

  // Auto-run the demo on mount and after each scenario advance.
  useEffect(() => {
    if (!autoRun) return;
    const t = setTimeout(() => {
      requestRideRef.current();
    }, 600);
    timersRef.current.push(t);
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scenarioIdx, runKey, autoRun]);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const replay = useCallback(() => {
    clearTimers();
    setAutoRun(true);
    setRunKey((k) => k + 1);
  }, [clearTimers]);

  // ── presentation ──
  const stageInfo = (() => {
    switch (stage) {
      case 'idle':
        return { icon: Car, text: 'Ready to request', color: accentColor };
      case 'finding':
        return { icon: Radar, text: 'Finding your driver…', color: '#f59e0b' };
      case 'to_pickup':
        return { icon: Car, text: `${data?.winner.name ?? 'Driver'} is on the way`, color: accentColor };
      case 'arrived':
        return { icon: MapPin, text: `${data?.winner.name ?? 'Driver'} has arrived`, color: '#22c55e' };
      case 'on_trip':
        return { icon: Car, text: 'On the trip', color: accentColor };
      case 'dropped':
        return { icon: CheckCircle2, text: 'Dropped off!', color: '#22c55e' };
    }
  })();
  const StageIcon = stageInfo.icon;
  const stageSteps: { id: RideStage; label: string }[] = [
    { id: 'finding', label: 'Finding driver' },
    { id: 'to_pickup', label: 'On the way' },
    { id: 'arrived', label: 'Arrived' },
    { id: 'on_trip', label: 'On trip' },
    { id: 'dropped', label: 'Dropped off' },
  ];
  const stageIdx = Math.max(0, stageSteps.findIndex((s) => s.id === stage));
  const progressPercent = stats?.progressPct ?? (stage === 'finding' ? 5 : 0);

  const trapFlagged = data && data.nearest.idx !== data.winner.idx;
  const trapDeltaMin = data ? data.nearest.roadMinutes - data.winner.roadMinutes : 0;

  const activeRoute = data ? (activeLeg === 'pickup' ? data.pickupRoute : data.tripRoute) : null;

  const markers = useMemo(() => {
    if (!data) return [];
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
    // Idle drivers (the assigned one is the animated car marker instead).
    const trapIdx = data.nearest.idx !== data.winner.idx ? data.nearest.idx : -1;
    for (const d of data.ranked) {
      if (d.idx === data.winner.idx) continue;
      const isTrap = d.idx === trapIdx;
      list.push({
        id: `driver-${d.idx}${isTrap ? '-trap' : ''}`,
        lat: d.pos.lat,
        lng: d.pos.lng,
        label: isTrap
          ? `${d.name} · nearest by distance, slower by road`
          : `${d.name} · ${Math.round(d.roadMinutes)} min away`,
        color: isTrap ? '#f59e0b' : '#64748b',
        iconHtml: idleCarIcon(isTrap ? '#f59e0b' : '#64748b'),
        iconSize: [26, 26],
        iconAnchor: [13, 13],
        zIndexOffset: isTrap ? 50 : undefined,
      });
    }
    list.push({
      id: 'pickup',
      lat: data.pickup.lat,
      lng: data.pickup.lng,
      label: 'Pickup',
      color: '#f59e0b',
      type: 'poi',
      zIndexOffset: 90,
    });
    list.push({
      id: 'dropoff',
      lat: data.dropoff.lat,
      lng: data.dropoff.lng,
      label: 'Drop-off',
      color: '#16A34A',
      type: 'home',
      zIndexOffset: 100,
    });
    return list;
  }, [data]);

  const fitBounds = useMemo(() => {
    if (!data) return undefined;
    const pts: LatLng[] =
      stage === 'finding' || stage === 'idle'
        ? [data.pickup, ...data.ranked.map((d) => d.pos)]
        : activeLeg === 'pickup'
          ? [...data.pickupRoute.shape, data.dropoff]
          : data.tripRoute.shape;
    let north = -90, south = 90, east = -180, west = 180;
    for (const p of pts) {
      if (p.lat > north) north = p.lat;
      if (p.lat < south) south = p.lat;
      if (p.lng > east) east = p.lng;
      if (p.lng < west) west = p.lng;
    }
    return {
      north,
      south,
      east,
      west,
      padding: 44,
      fitKey: `${scenarioIdx}-${runKey}-${stage === 'finding' || stage === 'idle' ? 'all' : activeLeg}`,
    };
  }, [data, stage === 'finding' || stage === 'idle', activeLeg, scenarioIdx, runKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const overlayPolylines = useMemo(() => {
    if (drivenCoords.length < 2) return [];
    return [
      {
        coords: drivenCoords,
        color: darkMode ? '#475569' : '#b6bcc7',
        weight: 5,
        opacity: 0.9,
      },
    ];
  }, [drivenCoords, darkMode]);

  const mapCenter = data?.pickup ?? defaultMapCenter ?? { lat: 34.0782, lng: -118.2606 };

  const inputBg = darkMode ? 'bg-slate-800' : 'bg-white';
  const textColor = darkMode ? 'text-slate-100' : 'text-gray-900';
  const mutedText = darkMode ? 'text-slate-400' : 'text-gray-500';
  const borderCls = darkMode ? 'border-slate-600' : 'border-gray-200';

  return (
    <div
      className="prism-widget w-full lg:w-[1150px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{
        fontFamily: fontFamily || 'var(--brand-font)',
        '--brand-primary': accentColor,
      } as React.CSSProperties}
    >
      <WidgetHeader
        title="Smart Dispatch"
        subtitle="One Route Matrix call assigns the driver who's truly fastest by road."
        variant="impressive"
        layout="inline"
        icon={<Zap className="w-4 h-4" />}
      />

      <div className="flex flex-col lg:flex-row">
        {/* ── Rider view ── */}
        <div
          className="w-full lg:w-[360px] flex-shrink-0 flex flex-col"
          style={{ borderRight: '1px solid var(--border-subtle)' }}
        >
          {/* Scenario presets */}
          <div className="px-4 pt-3 pb-2 flex items-center gap-1.5 flex-wrap">
            <span className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
              Demo scenarios
            </span>
            {SCENARIOS.map((s, i) => (
              <button
                key={s.name}
                onClick={() => {
                  clearTimers();
                  setAutoRun(true);
                  setScenarioIdx(i);
                  setRunKey((k) => k + 1);
                }}
                className="text-xs px-2 py-0.5 rounded-full transition-colors"
                style={{
                  backgroundColor: i === scenarioIdx % SCENARIOS.length ? accentColor : 'var(--bg-input)',
                  color: i === scenarioIdx % SCENARIOS.length ? '#fff' : 'var(--text-muted)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                {s.name}
              </button>
            ))}
          </div>

          {/* Pickup / drop-off inputs */}
          <div className="px-4 pb-3 space-y-2">
            <AddressAutocomplete
              value={pickupQuery}
              onChange={setPickupQuery}
              onSelect={(a) => setPickupQuery(a.displayString)}
              placeholder="Pickup location"
              darkMode={darkMode}
              inputBg={inputBg}
              textColor={textColor}
              mutedText={mutedText}
              borderColor={borderCls}
            />
            <AddressAutocomplete
              value={dropoffQuery}
              onChange={setDropoffQuery}
              onSelect={(a) => setDropoffQuery(a.displayString)}
              placeholder="Drop-off location"
              darkMode={darkMode}
              inputBg={inputBg}
              textColor={textColor}
              mutedText={mutedText}
              borderColor={borderCls}
            />
            <button
              onClick={() => {
                setAutoRun(false);
                requestRide();
              }}
              disabled={stage === 'finding'}
              className="w-full py-2 rounded-lg text-sm font-semibold text-white transition-opacity disabled:opacity-60"
              style={{ backgroundColor: accentColor }}
            >
              {stage === 'finding' ? 'Finding driver…' : 'Request ride'}
            </button>
            {loadError && (
              <p className="text-xs flex items-center gap-1.5" style={{ color: '#dc2626' }}>
                <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
                {loadError}
              </p>
            )}
          </div>

          {/* Status banner */}
          <div className="px-4 py-3 flex items-center gap-3" style={{ backgroundColor: stageInfo.color + '15' }}>
            <div
              className="w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0"
              style={{ backgroundColor: stageInfo.color + '25' }}
            >
              <span style={{ color: stageInfo.color }}>
                {stage === 'finding' ? (
                  <Loader2 className="w-5 h-5 prism-spinner" />
                ) : (
                  <StageIcon className="w-5 h-5" />
                )}
              </span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium" style={{ color: 'var(--text-main)' }}>
                {stageInfo.text}
              </div>
              {stage === 'dropped' ? (
                <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  {droppedAt && `Dropped off at ${fmtClock(droppedAt)}`}
                </div>
              ) : stage === 'arrived' ? (
                <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                  Waiting at the curb
                </div>
              ) : (
                (stage === 'to_pickup' || stage === 'on_trip') &&
                stats && (
                  <div className="text-xs whitespace-nowrap truncate" style={{ color: 'var(--text-muted)' }}>
                    {stats.remainMinutes} min · {stats.remainMiles.toFixed(1)} mi ·{' '}
                    {stage === 'to_pickup' ? 'Pickup' : 'Arriving'} {fmtClock(stats.arrival)}
                  </div>
                )
              )}
            </div>
            {(stage === 'to_pickup' || stage === 'on_trip') && stats && (
              <div className="text-right flex-shrink-0">
                <div className="text-2xl font-bold" style={{ color: stageInfo.color }}>
                  {stats.remainMinutes}
                </div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  min
                </div>
              </div>
            )}
          </div>

          {/* Driver card */}
          {data && stage !== 'idle' && stage !== 'finding' && (
            <div className="px-4 py-3 flex items-center gap-3" style={{ borderTop: '1px solid var(--border-subtle)' }}>
              <div
                className="w-9 h-9 rounded-full flex items-center justify-center text-sm font-bold text-white flex-shrink-0"
                style={{ background: `linear-gradient(135deg, ${accentColor}, ${accentColor}bb)` }}
                aria-hidden
              >
                {data.winner.name[0]}
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-semibold truncate" style={{ color: 'var(--text-main)' }}>
                  {data.winner.name} · {data.winner.vehicle}
                </div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {data.winner.plate} · ★ {data.winner.rating.toFixed(1)}
                </div>
              </div>
              <div
                className="text-[10px] font-semibold px-2 py-1 rounded-full flex-shrink-0"
                style={{ backgroundColor: accentColor + '15', color: accentColor }}
              >
                Fastest by road
              </div>
            </div>
          )}

          {/* Trip receipt */}
          {data && stage !== 'idle' && stage !== 'finding' && (
            <div
              className="mx-4 mb-3 grid grid-cols-3 rounded-xl overflow-hidden"
              style={{ border: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-input)' }}
            >
              {[
                { label: 'Pickup ETA', value: `${Math.ceil(data.pickupRoute.realMinutes)} min` },
                { label: 'Trip', value: `${data.tripRoute.miles.toFixed(1)} mi` },
                { label: 'Est. fare', value: `$${data.fare.toFixed(2)}` },
              ].map((stat, i) => (
                <div
                  key={stat.label}
                  className="px-3 py-2 text-center"
                  style={i > 0 ? { borderLeft: '1px solid var(--border-subtle)' } : undefined}
                >
                  <div className="text-[10px] uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                    {stat.label}
                  </div>
                  <div className="text-sm font-bold tabular-nums" style={{ color: 'var(--text-main)' }}>
                    {stat.value}
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Progress bar */}
          <div className="px-5 py-3 mt-auto" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <div className="relative h-3">
              <div
                className="absolute top-1/2 left-0 right-0 h-1 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: 'var(--border-default)' }}
              />
              <div
                className="absolute top-1/2 left-0 h-1 -translate-y-1/2 rounded-full"
                style={{ backgroundColor: accentColor, width: `${progressPercent}%`, transition: 'width 1s linear' }}
              />
              <div className="absolute top-1/2 left-0 right-0 -translate-y-1/2 flex justify-between">
                {stageSteps.map((step, index) => (
                  <div
                    key={step.id}
                    className="w-3 h-3 rounded-full"
                    style={{
                      backgroundColor: index <= stageIdx ? accentColor : 'var(--border-default)',
                      boxShadow: index === stageIdx ? `0 0 0 4px ${accentColor}30` : undefined,
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="flex justify-between mt-2">
              {stageSteps.map((step) => (
                <span key={step.id} className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  {step.label}
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* ── Operator view ── */}
        <div className="flex-1 min-w-0 flex flex-col">
          <div style={{ height: '320px' }}>
            <MapQuestMap
              center={mapCenter}
              zoom={13}
              darkMode={darkMode}
              mapType={mapType}
              accentColor={accentColor}
              markers={markers}
              height="100%"
              showRoute={!!activeRoute && stage !== 'finding' && stage !== 'idle'}
              routeStart={activeRoute?.shape[0]}
              routeEnd={activeRoute?.shape[activeRoute.shape.length - 1]}
              routePolyline={stage !== 'finding' && stage !== 'idle' ? activeRoute?.shape : undefined}
              polylines={overlayPolylines}
              driverPosition={carPose ? { lat: carPose.lat, lng: carPose.lng } : undefined}
              driverBearing={carPose?.bearing}
              driverIcon="car"
              fitBounds={fitBounds}
              suppressRouteAutoFit
              followPropView={false}
            />
          </div>

          {/* Ranked drivers table */}
          <div className="px-4 py-3 flex-1" style={{ borderTop: '1px solid var(--border-subtle)' }}>
            <div className="flex items-center justify-between mb-2">
              <span className="text-[10px] uppercase tracking-wider font-semibold" style={{ color: 'var(--text-muted)' }}>
                Dispatch ranking · real road ETA
              </span>
              <div className="flex items-center gap-3">
                {data && (
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    1 Route Matrix call · {data.ranked.length} drivers compared · {data.matrixMs} ms
                  </span>
                )}
                <button
                  onClick={replay}
                  className="text-xs flex items-center gap-1 px-2 py-1 rounded-md transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-muted)', border: '1px solid var(--border-subtle)' }}
                  title="Replay the demo"
                >
                  <RotateCcw className="w-3 h-3" />
                  Replay
                </button>
              </div>
            </div>

            {!data ? (
              <div className="h-32 flex items-center justify-center text-sm" style={{ color: 'var(--text-muted)' }}>
                {stage === 'finding' ? (
                  <span className="flex items-center gap-2">
                    <Loader2 className="w-4 h-4 prism-spinner" /> Comparing drivers against real roads…
                  </span>
                ) : loadError ? (
                  <span className="flex items-center gap-2" style={{ color: '#dc2626' }}>
                    <AlertTriangle className="w-4 h-4" /> {loadError}
                  </span>
                ) : (
                  'Request a ride to compare drivers.'
                )}
              </div>
            ) : (
              <div className="space-y-0.5">
                <div
                  className="grid grid-cols-[1.75rem_1fr_5rem_6.5rem_4.5rem] gap-2 px-2 py-1 text-[10px] uppercase tracking-wide font-semibold"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <span>#</span>
                  <span>Driver</span>
                  <span className="text-right">Straight-line</span>
                  <span className="text-right">Road time</span>
                  <span className="text-right">Road dist</span>
                </div>
                {data.ranked.map((d) => {
                  const isWinner = d.idx === data.winner.idx;
                  const isTrap = trapFlagged && d.idx === data.nearest.idx;
                  const slowest = data.ranked[data.ranked.length - 1].roadMinutes || 1;
                  const barColor = isWinner ? accentColor : isTrap ? '#f59e0b' : darkMode ? '#475569' : '#cbd5e1';
                  return (
                    <div
                      key={d.idx}
                      className="grid grid-cols-[1.75rem_1fr_5rem_6.5rem_4.5rem] gap-2 px-2 py-1.5 rounded-lg text-xs items-center"
                      style={{
                        backgroundColor: isWinner ? accentColor + '14' : isTrap ? '#f59e0b0d' : undefined,
                        border: isWinner
                          ? `1px solid ${accentColor}40`
                          : isTrap
                            ? '1px solid #f59e0b33'
                            : '1px solid transparent',
                        color: 'var(--text-main)',
                      }}
                    >
                      <span
                        className="w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-bold"
                        style={
                          isWinner
                            ? { backgroundColor: accentColor, color: '#fff' }
                            : {
                                backgroundColor: 'var(--bg-input)',
                                color: 'var(--text-muted)',
                                border: '1px solid var(--border-subtle)',
                              }
                        }
                      >
                        {d.rank}
                      </span>
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 min-w-0">
                          <span className="font-semibold flex-shrink-0">{d.name}</span>
                          <span className="truncate" style={{ color: 'var(--text-muted)' }}>
                            {d.vehicle}
                          </span>
                          {isWinner && (
                            <span
                              className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full flex-shrink-0"
                              style={{ backgroundColor: accentColor, color: '#fff' }}
                            >
                              Assigned
                            </span>
                          )}
                        </span>
                        {isTrap && (
                          <span
                            className="mt-0.5 text-[10px] font-semibold inline-flex items-center gap-1"
                            style={{ color: '#b45309' }}
                          >
                            <Flag className="w-2.5 h-2.5 flex-shrink-0" />
                            Nearest by distance · {trapDeltaMin.toFixed(1)} min slower by road
                          </span>
                        )}
                      </span>
                      <span
                        className="text-right tabular-nums"
                        style={{
                          color: isTrap ? '#b45309' : 'var(--text-muted)',
                          fontWeight: isTrap ? 600 : undefined,
                        }}
                      >
                        {d.straightMiles.toFixed(2)} mi
                      </span>
                      <span className="min-w-0">
                        <span className="block text-right font-semibold tabular-nums">
                          {d.roadMinutes.toFixed(1)} min
                        </span>
                        <span
                          className="block h-1 rounded-full mt-1"
                          style={{ backgroundColor: 'var(--border-subtle)' }}
                        >
                          <span
                            className="block h-1 rounded-full"
                            style={{
                              backgroundColor: barColor,
                              width: `${Math.min(100, Math.max(10, (d.roadMinutes / slowest) * 100))}%`,
                            }}
                          />
                        </span>
                      </span>
                      <span className="text-right tabular-nums" style={{ color: 'var(--text-muted)' }}>
                        {d.roadMiles.toFixed(2)} mi
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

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
