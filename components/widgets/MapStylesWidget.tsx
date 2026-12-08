'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Layers,
  Loader2,
  MapPin,
  Moon,
  Navigation,
  Pause,
  Play,
  Search,
  Settings,
  Square,
  Sun,
  Sunrise,
  Sunset,
  Tag,
} from 'lucide-react';
import MapStylesGetStylePanel from '@/components/gallery/MapStylesGetStylePanel';
import { DarkHorizonAtmosphere } from '@/components/mapStyles/DarkHorizonAtmosphere';
import AddressAutocomplete from '@/components/AddressAutocomplete';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import MapStylePickerThumbnail from './MapStylePickerThumbnail';
import WidgetHeader from './WidgetHeader';
import { WidgetButton } from './WidgetShell';
import {
  DEFAULT_MAP_STYLE_ID,
  getMapStyleEntry,
  mapStyleAddressSearchZoom,
  mapStyleUsesLightBackground,
  MAP_STYLE_ENTRIES,
  MAP_STYLE_SHOWCASE,
  type MapStyleConfigEntry,
} from '@/lib/mapStyles/config';
import { applyMapStyleBuildingPass } from '@/lib/mapStyles/buildingExtrusion';
import { applyMapStylePoiLabels } from '@/lib/mapStyles/poiLabels';
import { startLight3dDayNightSimulation } from '@/lib/mapStyles/light3dDayNightSim';
import {
  clearLight3dTimeOfDay,
  formatLight3dClock,
  LIGHT3D_PHASES,
  type Light3dPhaseId,
  onDynamic3dStyleActive,
  registerLight3dTintOverlay,
  setLight3dHour,
  unregisterLight3dTintOverlay,
} from '@/lib/mapStyles/light3dTimeOfDay';
import { DYNAMIC_3D_STYLE_ID } from '@/lib/mapStyles/light3dBuildings';
import { isMapStyleNavigateEnabled } from '@/lib/mapStyles/mapStyleNavigate';
import {
  createDynamic3dRouteNavigate,
  type Dynamic3dNavigatePhase,
} from '@/lib/mapStyles/dynamic3dRouteNavigate';
import { registerDynamic3dRouteNavigate } from '@/lib/mapStyles/dynamic3dNavigateRegistry';
import { attachPitchedRoadLabelSync, syncRoadLabelsForPitch } from '@/lib/mapStyles/pitchedRoadLabels';
import { onceIdleRuntimeRetry, runMapStyleRuntimePass } from '@/lib/mapStyles/styleRuntimePass';
import { mapQuestMapsReady } from '@/lib/mapquestResourceProxy';
import {
  auditStyleJson,
  createMapQuestTransformRequest,
  fetchFileStyleForAudit,
  mapStyleDocumentKey,
  mapStyleEntryKey,
  resolveStyleLoadTarget,
  type MapStyleLoadTarget,
} from '@/lib/mapStyles/styleLoader';
import { syncMapBasemapChrome } from '@/lib/maplibre/attribution';
import { injectMapQuestMapStyles } from '@/lib/maplibre/injectedStyles';
import { registerMaplibreWorker } from '@/lib/maplibre/registerWorker';
import { logMapAntialiasDev, MAP_WIDGET_MAP_ANTIALIAS } from '@/lib/maplibre/mapCanvasContext';
import { attachTrackpadPitchScroll } from '@/lib/maplibre/trackpadPitch';
import { geocode } from '@/lib/mapquest';
import { resolveMapCenter, type DemoMapProps } from '@/lib/demo/mapDefaults';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';
import { Map as MaplibreMap, NavigationControl, type ErrorEvent } from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { MapStylesRecordingFrame } from '@/lib/mapStyles/useMapStylesFlyoverBridge';

interface MapStylesWidgetProps extends DemoMapProps {
  apiKey?: string;
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
  onStyleSelectionChange?: (entry: MapStyleConfigEntry) => void;
  onMapInstance?: (map: MaplibreMap | null) => void;
  onMapReadyChange?: (ready: boolean) => void;
  /** Fired when flyover / navigate playback starts/stops (e.g. gallery chrome). */
  onPlaybackActiveChange?: (active: boolean) => void;
}

const STYLE_STRIP_SCROLL_PX = 172;

export function MapStylesTiltHint({
  hidden = false,
  className = '',
  darkMode = false,
}: {
  hidden?: boolean;
  className?: string;
  darkMode?: boolean;
}) {
  if (hidden) return null;
  return (
    <p
      className={`mt-1.5 w-full text-right text-[10px] leading-snug pointer-events-none select-none ${className}`.trim()}
      style={{ color: darkMode ? 'rgba(255,255,255,0.55)' : 'rgba(71,85,105,0.82)' }}
    >
      Tilt: ⌘ + two‑finger scroll · pinch to zoom
    </p>
  );
}

const LIGHT3D_TIME_PHASES: {
  id: Light3dPhaseId;
  label: string;
  Icon: typeof Sun;
}[] = [
  { id: 'dawn', label: 'Dawn', Icon: Sunrise },
  { id: 'day', label: 'Day', Icon: Sun },
  { id: 'dusk', label: 'Dusk', Icon: Sunset },
  { id: 'night', label: 'Night', Icon: Moon },
];

export default function MapStylesWidget({
  apiKey = '',
  accentColor = '#2563eb',
  darkMode = false,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  borderRadius = '16px',
  onStyleSelectionChange,
  onMapInstance,
  onMapReadyChange,
  defaultMapCenter,
  defaultMapZoom,
  onPlaybackActiveChange,
}: MapStylesWidgetProps) {
  const mapHostRef = useRef<HTMLDivElement>(null);
  const styleStripRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MaplibreMap | null>(null);
  const pendingStyleIdRef = useRef<string>(DEFAULT_MAP_STYLE_ID);
  const darkModeRef = useRef(darkMode);
  const showBrandingRef = useRef(showBranding);
  const attributionDarkRef = useRef(false);
  const lastStyleKeyRef = useRef<string | null>(null);
  const lastStyleDocumentKeyRef = useRef<string | null>(null);
  const skipNextStyleApplyRef = useRef(true);
  const [poiLabelsVisible, setPoiLabelsVisible] = useState(true);
  const [styleDetailsOpen, setStyleDetailsOpen] = useState(false);
  const [recordingMode, setRecordingMode] = useState(false);
  const [flyoverPlaying, setFlyoverPlaying] = useState(false);
  const [recordingFrame, setRecordingFrame] = useState<MapStylesRecordingFrame>('fit');
  const [mapGeneration, setMapGeneration] = useState(0);
  const poiLabelsVisibleRef = useRef(true);
  poiLabelsVisibleRef.current = poiLabelsVisible;
  const styleRuntimeCleanupRef = useRef<(() => void) | null>(null);
  const styleWatchdogRef = useRef(0);
  const prevSelectedStyleIdRef = useRef<string>(DEFAULT_MAP_STYLE_ID);
  const stopLight3dSimRef = useRef<(() => void) | null>(null);
  const navigateRef = useRef<ReturnType<typeof createDynamic3dRouteNavigate> | null>(null);
  const onPlaybackActiveChangeRef = useRef(onPlaybackActiveChange);
  onPlaybackActiveChangeRef.current = onPlaybackActiveChange;
  const [navigatePhase, setNavigatePhase] = useState<Dynamic3dNavigatePhase>('idle');
  const [navigateError, setNavigateError] = useState<string | null>(null);
  const [light3dPhase, setLight3dPhase] = useState<Light3dPhaseId>('day');
  const [light3dSimRunning, setLight3dSimRunning] = useState(false);
  const [light3dSimClock, setLight3dSimClock] = useState<string | null>(null);
  const [dynamic3dTint, setDynamic3dTint] = useState('#FFFFFF');
  darkModeRef.current = darkMode;
  showBrandingRef.current = showBranding;

  const [selectedId, setSelectedId] = useState(DEFAULT_MAP_STYLE_ID);
  const [mapReady, setMapReady] = useState(false);
  const [styleLoading, setStyleLoading] = useState(false);
  const [styleError, setStyleError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [canScrollStylesLeft, setCanScrollStylesLeft] = useState(false);
  const [canScrollStylesRight, setCanScrollStylesRight] = useState(false);

  const updateStyleStripScroll = useCallback(() => {
    const el = styleStripRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    const overflow = maxScroll > 4;
    setCanScrollStylesLeft(overflow && el.scrollLeft > 4);
    setCanScrollStylesRight(overflow && el.scrollLeft < maxScroll - 4);
  }, []);

  const scrollStyleStrip = useCallback((direction: 'left' | 'right') => {
    const el = styleStripRef.current;
    if (!el) return;
    const delta = direction === 'left' ? -STYLE_STRIP_SCROLL_PX : STYLE_STRIP_SCROLL_PX;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  }, []);

  useEffect(() => {
    if (!mapQuestMapsReady(apiKey)) return;
    for (const entry of MAP_STYLE_ENTRIES) {
      if (entry.styleRef.kind !== 'file') continue;
      const target = resolveStyleLoadTarget(entry, apiKey);
      if (typeof target === 'string') {
        fetch(target, { cache: 'force-cache' }).catch(() => undefined);
      }
    }
  }, [apiKey]);

  useEffect(() => {
    const el = styleStripRef.current;
    if (!el) return;

    updateStyleStripScroll();

    const onScroll = () => updateStyleStripScroll();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', updateStyleStripScroll);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateStyleStripScroll) : null;
    ro?.observe(el);

    return () => {
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', updateStyleStripScroll);
      ro?.disconnect();
    };
  }, [updateStyleStripScroll]);

  useEffect(() => {
    const strip = styleStripRef.current;
    if (!strip) return;
    const active = strip.querySelector<HTMLElement>(`[data-style-id="${selectedId}"]`);
    active?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    window.requestAnimationFrame(updateStyleStripScroll);
  }, [selectedId, updateStyleStripScroll]);

  const selectedEntry = useMemo(
    () => getMapStyleEntry(selectedId) ?? MAP_STYLE_ENTRIES[0],
    [selectedId],
  );

  attributionDarkRef.current = !mapStyleUsesLightBackground(selectedEntry);
  const mapAttributionDark = !mapStyleUsesLightBackground(selectedEntry);

  useEffect(() => {
    onStyleSelectionChange?.(selectedEntry);
  }, [selectedEntry, onStyleSelectionChange]);

  const enableMapInteractions = useCallback((map: MaplibreMap) => {
    try {
      map.dragPan.enable();
      map.scrollZoom.enable();
      map.boxZoom.enable();
      map.doubleClickZoom.enable();
      map.touchZoomRotate.enable();
      map.keyboard.enable();
      map.dragRotate.enable();
      const container = map.getCanvasContainer();
      if (container) {
        container.style.pointerEvents = 'auto';
        container.classList.add('maplibregl-interactive');
      }
      const canvas = map.getCanvas();
      if (canvas) canvas.style.pointerEvents = 'auto';
    } catch {
      /* style may still be loading */
    }
  }, []);

  const finishStyleApply = useCallback(
    async (
      map: MaplibreMap,
      entry: MapStyleConfigEntry,
      styleTarget: MapStyleLoadTarget,
    ) => {
      styleRuntimeCleanupRef.current?.();
      styleRuntimeCleanupRef.current = null;

      syncMapBasemapChrome(map, entry, { visible: showBrandingRef.current });
      enableMapInteractions(map);

      runMapStyleRuntimePass(map, entry, poiLabelsVisibleRef.current);
      styleRuntimeCleanupRef.current = onceIdleRuntimeRetry(
        map,
        entry,
        poiLabelsVisibleRef.current,
      );

      setStyleLoading(false);
      map.resize();
      syncRoadLabelsForPitch(map);

      if (entry.styleRef.kind === 'file' && typeof styleTarget === 'string') {
        const json = await fetchFileStyleForAudit(styleTarget);
        if (json) auditStyleJson(json, entry.name);
      }
    },
    [enableMapInteractions],
  );

  const applyStyle = useCallback(
    (map: MaplibreMap, styleId: string) => {
      const entry = getMapStyleEntry(styleId) ?? MAP_STYLE_ENTRIES[0];
      const needsMapQuestKey =
        entry.styleRef.kind === 'hosted' || entry.styleRef.kind === 'raster';
      if (needsMapQuestKey && !mapQuestMapsReady(apiKey)) {
        setStyleError('Add a MapQuest API key to load this basemap.');
        setStyleLoading(false);
        return;
      }
      setStyleError(null);
      pendingStyleIdRef.current = styleId;
      const styleKey = mapStyleEntryKey(entry);
      const documentKey = mapStyleDocumentKey(entry);
      const styleTarget = resolveStyleLoadTarget(entry, apiKey);

      if (lastStyleKeyRef.current === styleKey) {
        void finishStyleApply(map, entry, styleTarget);
        return;
      }
      lastStyleKeyRef.current = styleKey;

      const applyRuntimeOnly = lastStyleDocumentKeyRef.current === documentKey;
      if (styleWatchdogRef.current) {
        window.clearInterval(styleWatchdogRef.current);
        styleWatchdogRef.current = 0;
      }
      styleRuntimeCleanupRef.current?.();
      styleRuntimeCleanupRef.current = null;
      setStyleLoading(true);

      if (applyRuntimeOnly) {
        void finishStyleApply(map, entry, styleTarget);
        return;
      }

      lastStyleDocumentKeyRef.current = documentKey;

      let styleReadyHandled = false;

      const clearStyleWatchdog = () => {
        if (styleWatchdogRef.current) {
          window.clearInterval(styleWatchdogRef.current);
          styleWatchdogRef.current = 0;
        }
      };

      const styleDocumentReady = () => {
        if (!map.isStyleLoaded()) return false;
        if (entry.styleRef.kind === 'file' && entry.id === 'outdoors') {
          return Boolean(map.getLayer('background-base'));
        }
        return true;
      };

      const onStyleReady = () => {
        if (styleReadyHandled) return;
        if (pendingStyleIdRef.current !== styleId) return;
        if (!styleDocumentReady()) return;
        styleReadyHandled = true;
        clearStyleWatchdog();
        void finishStyleApply(map, entry, styleTarget);
      };

      map.once('style.load', onStyleReady);
      map.setStyle(styleTarget, { diff: false });

      const watchStart = Date.now();
      styleWatchdogRef.current = window.setInterval(() => {
        if (styleReadyHandled || pendingStyleIdRef.current !== styleId) {
          clearStyleWatchdog();
          return;
        }
        if (!styleDocumentReady()) {
          if (Date.now() - watchStart > 20_000) {
            clearStyleWatchdog();
            setStyleLoading(false);
            setStyleError(`Timed out loading ${entry.name}. Try again.`);
          }
          return;
        }
        onStyleReady();
      }, 100);
    },
    [apiKey, finishStyleApply],
  );

  useEffect(() => {
    const host = mapHostRef.current;
    if (!host) return;

    if (!mapQuestMapsReady(apiKey)) {
      setStyleError('MapQuest API key is required to load MapQuest basemaps.');
      setMapReady(false);
      setStyleLoading(false);
      return;
    }

    registerMaplibreWorker();
    injectMapQuestMapStyles();

    let disposed = false;
    const initial = getMapStyleEntry(DEFAULT_MAP_STYLE_ID) ?? MAP_STYLE_ENTRIES[0];
    const initialStyle = resolveStyleLoadTarget(initial, apiKey);
    const startCenter = resolveMapCenter(defaultMapCenter);
    const startZoom = defaultMapZoom ?? MAP_STYLE_SHOWCASE.zoom;
    lastStyleKeyRef.current = mapStyleEntryKey(initial);
    lastStyleDocumentKeyRef.current = mapStyleDocumentKey(initial);
    skipNextStyleApplyRef.current = true;

    const map = new MaplibreMap({
      container: host,
      style: initialStyle,
      center: [startCenter.lng, startCenter.lat],
      zoom: startZoom,
      pitch: 0,
      bearing: 0,
      fadeDuration: 0,
      attributionControl: false,
      interactive: true,
      dragPan: true,
      scrollZoom: true,
      boxZoom: true,
      doubleClickZoom: true,
      touchZoomRotate: true,
      dragRotate: true,
      pitchWithRotate: true,
      rollEnabled: false,
      maxPitch: 85,
      transformRequest: createMapQuestTransformRequest(apiKey),
      ...MAP_WIDGET_MAP_ANTIALIAS,
    });

    map.setMaxPitch(85);
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    enableMapInteractions(map);
    const onStyleLoad = () => {
      const entry = getMapStyleEntry(pendingStyleIdRef.current) ?? MAP_STYLE_ENTRIES[0];
      syncMapBasemapChrome(map, entry, { visible: showBrandingRef.current });
      enableMapInteractions(map);
      runMapStyleRuntimePass(map, entry, poiLabelsVisibleRef.current);
    };
    map.on('style.load', onStyleLoad);

    const detachTrackpadPitch = attachTrackpadPitchScroll(map, { mode: 'always' });
    const detachPitchedRoadLabels = attachPitchedRoadLabelSync(map);

    mapRef.current = map;
    setMapGeneration((g) => g + 1);
    onMapInstance?.(map);
    setMapReady(true);
    onMapReadyChange?.(true);

    const bumpResize = () => {
      window.requestAnimationFrame(() => {
        try {
          map.resize();
        } catch {
          /* ignore */
        }
      });
    };

    const onLoad = () => {
      if (disposed) return;
      logMapAntialiasDev(map);
      syncMapBasemapChrome(map, initial, { visible: showBrandingRef.current });
      runMapStyleRuntimePass(map, initial, poiLabelsVisibleRef.current);
      enableMapInteractions(map);
      setStyleLoading(false);
      setStyleError(null);
      bumpResize();
      window.setTimeout(bumpResize, 100);
      window.setTimeout(bumpResize, 400);
    };

    const onError = (e: ErrorEvent) => {
      if (disposed) return;
      const err = e.error;
      const msg =
        (err && 'message' in err && typeof err.message === 'string' && err.message) ||
        'Map failed to load tiles or style.';
      setStyleError(msg);
      setStyleLoading(false);
    };

    map.on('load', onLoad);
    map.on('error', onError);
    if (map.loaded()) onLoad();
    bumpResize();

    return () => {
      disposed = true;
      if (styleWatchdogRef.current) {
        window.clearInterval(styleWatchdogRef.current);
        styleWatchdogRef.current = 0;
      }
      styleRuntimeCleanupRef.current?.();
      styleRuntimeCleanupRef.current = null;
      map.off('style.load', onStyleLoad);
      map.off('load', onLoad);
      map.off('error', onError);
      detachTrackpadPitch();
      detachPitchedRoadLabels();
      stopLight3dSimRef.current?.();
      stopLight3dSimRef.current = null;
      try {
        map.remove();
      } catch {
        /* ignore */
      }
      mapRef.current = null;
      onMapInstance?.(null);
      setMapReady(false);
      onMapReadyChange?.(false);
    };
  }, [
    apiKey,
    defaultMapCenter,
    defaultMapZoom,
    enableMapInteractions,
    onMapInstance,
    onMapReadyChange,
  ]);

  const applyStyleRef = useRef(applyStyle);
  applyStyleRef.current = applyStyle;

  useEffect(() => {
    const host = mapHostRef.current;
    if (!host || !mapReady) return;
    const resize = () => mapRef.current?.resize();
    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(host);
    window.addEventListener('resize', resize);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const entry = getMapStyleEntry(selectedId) ?? MAP_STYLE_ENTRIES[0];
    if (entry.styleRef.kind === 'raster') return;
    applyMapStylePoiLabels(map, mapStyleUsesLightBackground(entry), poiLabelsVisible);
  }, [poiLabelsVisible, mapReady, selectedId]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (skipNextStyleApplyRef.current) {
      skipNextStyleApplyRef.current = false;
      return;
    }
    applyStyleRef.current(mapRef.current, selectedId);
  }, [selectedId, mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    attributionDarkRef.current = !mapStyleUsesLightBackground(selectedEntry);
    syncMapBasemapChrome(mapRef.current, selectedEntry, { visible: showBranding });
    mapHostRef.current?.setAttribute('data-map-basemap', selectedEntry.basemapTone);
  }, [selectedEntry, mapReady, showBranding]);

  useEffect(() => {
    if (!mapRef.current || !mapReady || !flyoverPlaying) return;
    mapRef.current.resize();
    const t = window.setTimeout(() => mapRef.current?.resize(), 80);
    return () => window.clearTimeout(t);
  }, [mapReady, flyoverPlaying, recordingFrame]);

  const stopLight3dSimulation = useCallback(() => {
    stopLight3dSimRef.current?.();
    stopLight3dSimRef.current = null;
    setLight3dSimRunning(false);
    setLight3dSimClock(null);
  }, []);

  const handleLight3dPhase = useCallback(
    (phaseId: Light3dPhaseId) => {
      stopLight3dSimulation();
      setLight3dPhase(phaseId);
      const map = mapRef.current;
      if (map && selectedId === DYNAMIC_3D_STYLE_ID) {
        setLight3dHour(map, LIGHT3D_PHASES[phaseId].hour);
      }
    },
    [selectedId, stopLight3dSimulation],
  );

  const handleLight3dDayNightSim = useCallback(() => {
    const map = mapRef.current;
    if (!map || selectedId !== DYNAMIC_3D_STYLE_ID) return;
    onDynamic3dStyleActive(map);
    if (light3dSimRunning) {
      stopLight3dSimulation();
      return;
    }
    setLight3dSimRunning(true);
    setLight3dSimClock(formatLight3dClock(LIGHT3D_PHASES.dawn.hour));
    setLight3dPhase('dawn');
    stopLight3dSimRef.current = startLight3dDayNightSimulation(map, {
      onFrame: (_hour, clockLabel, phaseId) => {
        setLight3dSimClock(clockLabel);
        setLight3dPhase(phaseId);
      },
      onComplete: () => {
        stopLight3dSimRef.current = null;
        setLight3dSimRunning(false);
        setLight3dSimClock(null);
        setLight3dPhase('dawn');
      },
    });
  }, [light3dSimRunning, selectedId, stopLight3dSimulation]);

  useEffect(() => {
    if (!mapReady || !mapRef.current) return;
    const map = mapRef.current;
    const prev = prevSelectedStyleIdRef.current;
    if (selectedId === DYNAMIC_3D_STYLE_ID && prev !== DYNAMIC_3D_STYLE_ID) {
      stopLight3dSimulation();
      setLight3dPhase('day');
      onDynamic3dStyleActive(map);
    }
    if (selectedId !== DYNAMIC_3D_STYLE_ID && prev === DYNAMIC_3D_STYLE_ID) {
      stopLight3dSimulation();
      clearLight3dTimeOfDay(map);
      setDynamic3dTint('#FFFFFF');
      navigateRef.current?.stop();
    }
    if (!isMapStyleNavigateEnabled(selectedId) && navigatePhase !== 'idle') {
      navigateRef.current?.stop();
    }
    prevSelectedStyleIdRef.current = selectedId;
  }, [selectedId, mapReady, stopLight3dSimulation]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isMapStyleNavigateEnabled(selectedId)) {
      navigateRef.current?.destroy();
      navigateRef.current = null;
      registerDynamic3dRouteNavigate(null);
      setNavigatePhase('idle');
      setNavigateError(null);
      return;
    }
    const controller = createDynamic3dRouteNavigate(map, {
      styleId: selectedId,
      onPhaseChange: setNavigatePhase,
      onPlaybackActiveChange: (active) => onPlaybackActiveChangeRef.current?.(active),
      onError: (message) => setNavigateError(message),
    });
    navigateRef.current = controller;
    registerDynamic3dRouteNavigate(controller);
    return () => {
      controller.destroy();
      if (navigateRef.current === controller) {
        navigateRef.current = null;
        registerDynamic3dRouteNavigate(null);
      }
    };
  }, [mapReady, selectedId]);

  const handleFlyoverPlaybackActive = useCallback(
    (active: boolean) => {
      setFlyoverPlaying(active);
      onPlaybackActiveChange?.(active);
    },
    [onPlaybackActiveChange],
  );

  const recordingCleanUi = recordingMode && flyoverPlaying;
  const showLight3dTimeUi = selectedId === DYNAMIC_3D_STYLE_ID && !recordingCleanUi;
  const showNavigateUi = isMapStyleNavigateEnabled(selectedId) && !recordingCleanUi;
  const navigateActive = navigatePhase === 'driving' || navigatePhase === 'paused' || navigatePhase === 'loading';

  const handleNavigate = useCallback(() => {
    const nav = navigateRef.current;
    if (!nav) return;
    setNavigateError(null);
    if (navigatePhase === 'idle') {
      void nav.start();
      return;
    }
    if (navigatePhase === 'driving') {
      nav.pause();
      return;
    }
    if (navigatePhase === 'paused') {
      nav.resume();
      return;
    }
  }, [navigatePhase]);

  const handleNavigateStop = useCallback(() => {
    navigateRef.current?.stop();
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    if (selectedId !== DYNAMIC_3D_STYLE_ID) return;
    registerLight3dTintOverlay(map, setDynamic3dTint);
    return () => unregisterLight3dTintOverlay(map);
  }, [selectedId, mapReady]);
  const recordingFrameSize =
    recordingFrame === '1080p'
      ? { width: 1920, height: 1080 }
      : recordingFrame === '4k'
        ? { width: 3840, height: 2160 }
        : null;

  const handleSearch = useCallback(async () => {
    const q = searchQuery.trim();
    if (!q) return;
    setSearchError(null);
    setSearching(true);
    try {
      const result = await geocode(q, 1);
      if (!result?.lat || !result?.lng) {
        setSearchError('No results for that address. Try a more specific search.');
        return;
      }
      const entry = getMapStyleEntry(selectedId) ?? MAP_STYLE_ENTRIES[0];
      mapRef.current?.flyTo({
        center: [result.lng, result.lat],
        zoom: mapStyleAddressSearchZoom(entry),
        duration: 1200,
        essential: false,
      });
    } catch {
      setSearchError('Search failed. Please try again.');
    } finally {
      setSearching(false);
    }
  }, [searchQuery, selectedId]);

  return (
    <div
      className="prism-widget w-full min-w-0 max-w-[1120px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{ fontFamily: fontFamily || 'var(--brand-font)', '--brand-primary': accentColor } as React.CSSProperties}
    >
      <WidgetHeader
        title="Map Styles"
        subtitle="Explore MapQuest vector basemap styles"
        variant="impressive"
        layout="inline"
        icon={<Layers className="w-4 h-4" />}
      />

      <div className="flex flex-col min-h-0 h-[clamp(310px,calc(min(58vh,62svh)+50px),850px)] max-h-[calc(100svh-7.5rem+50px)] sm:max-h-[calc(100svh-8.5rem+50px)]">
        <div
          className={`relative flex-1 min-h-[200px] sm:min-h-[240px] w-full isolate ${recordingCleanUi ? 'overflow-auto flex items-center justify-center bg-black/90' : 'overflow-hidden'}`}
        >
          <div
            className={`z-0 ${recordingCleanUi && recordingFrameSize ? 'relative shrink-0 h-full w-full' : 'absolute inset-0 h-full w-full'}`}
            style={
              recordingCleanUi && recordingFrameSize
                ? { width: recordingFrameSize.width, height: recordingFrameSize.height }
                : undefined
            }
          >
            <div
              ref={mapHostRef}
              data-map-basemap={selectedEntry.basemapTone}
              data-flyover-recording={recordingCleanUi ? 'true' : undefined}
              className={`[&_.maplibregl-canvas-container.maplibregl-interactive]:!cursor-grab active:[&_.maplibregl-canvas-container.maplibregl-interactive]:!cursor-grabbing ${recordingCleanUi && recordingFrameSize ? 'mapstyles-map-host-frame relative h-full w-full' : 'mapstyles-map-host absolute inset-0 h-full w-full'} ${recordingCleanUi ? '[&_.maplibregl-ctrl-top-right]:!hidden' : ''}`}
              style={{
                background: mapAttributionDark ? '#1a1a2e' : '#e8eaed',
                touchAction: 'none',
              }}
              aria-label="Map preview"
            />
            {selectedId === DYNAMIC_3D_STYLE_ID && (
              <div
                className="pointer-events-none absolute inset-0 z-[1]"
                style={{ backgroundColor: dynamic3dTint, mixBlendMode: 'multiply' }}
                aria-hidden
              />
            )}
            <DarkHorizonAtmosphere
              map={mapRef.current}
              mapReady={mapReady}
              enabled={selectedEntry.basemapTone === 'dark'}
            />
          </div>

          <div className="absolute inset-0 z-[1] pointer-events-none">
            {styleLoading && (
              <div
                className="absolute top-2 left-1/2 -translate-x-1/2 flex items-center gap-2 rounded-lg px-3 py-1.5 text-xs shadow-md"
                style={{
                  background: 'var(--bg-widget)',
                  border: '1px solid var(--border-subtle)',
                  color: 'var(--text-muted)',
                }}
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" style={{ color: accentColor }} aria-hidden />
                Loading style…
              </div>
            )}

            {!mapQuestMapsReady(apiKey) && (
              <div
                className="pointer-events-auto absolute inset-0 flex items-center justify-center p-6 text-center text-sm"
                style={{ color: 'var(--text-muted)', background: 'var(--bg-panel)' }}
                role="status"
              >
              </div>
            )}

            {/* Search */}
            <div
              className={`mapstyles-search-ui pointer-events-auto absolute top-3 left-3 right-3 md:right-auto md:w-[min(420px,92%)] ${recordingCleanUi ? 'hidden' : ''}`}
            >
          <div
            className="prism-panel-floating flex items-center gap-2 p-2"
            style={{ padding: '8px 10px' }}
          >
            <Search className="w-4 h-4 flex-shrink-0" style={{ color: accentColor }} aria-hidden />
            <AddressAutocomplete
              value={searchQuery}
              onChange={(v) => {
                setSearchQuery(v);
                setSearchError(null);
              }}
              onSelect={(r) => {
                setSearchQuery(r.displayString);
                if (r.lat != null && r.lng != null) {
                  mapRef.current?.flyTo({
                    center: [r.lng, r.lat],
                    zoom: mapStyleAddressSearchZoom(selectedEntry),
                    duration: 1200,
                    essential: false,
                  });
                }
              }}
              onEnter={handleSearch}
              placeholder="Search an address…"
              darkMode={darkMode}
              hideIcon
              className="flex-1 min-w-0"
            />
            <WidgetButton
              type="button"
              variant="primary"
              size="sm"
              onClick={handleSearch}
              disabled={searching || !searchQuery.trim()}
              aria-label="Go to address"
              icon
            >
              {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <MapPin className="w-4 h-4" />}
            </WidgetButton>
          </div>
          {searchError && (
            <p className="mt-1 text-xs px-2" style={{ color: 'var(--color-error)' }} role="alert">
              {searchError}
            </p>
          )}
        </div>

            <div className="pointer-events-auto absolute top-3 right-14 flex flex-col items-end gap-2 max-w-[min(240px,calc(100%-6rem))]">
          {styleError && (
            <div
              className="flex items-start gap-2 p-2 rounded-lg text-xs max-w-full"
              style={{ background: 'var(--color-error-bg)', color: 'var(--color-error)' }}
              role="alert"
            >
              <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" aria-hidden />
              <span>{styleError}</span>
            </div>
          )}
            </div>

            {!recordingCleanUi && (
              <div className="mapstyles-map-controls pointer-events-auto absolute bottom-2 sm:bottom-3 inset-x-2 sm:inset-x-3 z-[2] flex flex-wrap items-center justify-center gap-1 sm:gap-1.5">
                <button
                  type="button"
                  aria-pressed={poiLabelsVisible}
                  aria-label={poiLabelsVisible ? 'Hide place names on map' : 'Show place names on map'}
                  onClick={() => setPoiLabelsVisible((v) => !v)}
                  className="mapstyles-poi-labels-ui flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                  style={{
                    background: 'var(--bg-widget)',
                    border: '1px solid var(--border-subtle)',
                    color: poiLabelsVisible ? 'var(--text-main)' : 'var(--text-muted)',
                  }}
                >
                  <Tag className="w-3.5 h-3.5 flex-shrink-0" style={{ color: accentColor }} aria-hidden />
                  Place names
                </button>

                <button
                  type="button"
                  aria-pressed={styleDetailsOpen}
                  aria-label={styleDetailsOpen ? 'Close map settings' : 'Open map settings'}
                  onClick={() => setStyleDetailsOpen((v) => !v)}
                  className="flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                  style={{
                    background: 'var(--bg-widget)',
                    border: '1px solid var(--border-subtle)',
                    color: styleDetailsOpen ? 'var(--text-main)' : 'var(--text-muted)',
                  }}
                >
                  <Settings
                    className="w-3.5 h-3.5 flex-shrink-0"
                    style={{ color: styleDetailsOpen ? accentColor : 'currentColor' }}
                    aria-hidden
                  />
                  <span className="hidden min-[400px]:inline">Map Settings</span>
                  <span className="min-[400px]:hidden">Settings</span>
                </button>

                {showLight3dTimeUi && (
                  <>
                    <div
                      className="flex items-center rounded-lg p-0.5 shadow-md"
                      role="group"
                      aria-label="Time of day"
                      style={{
                        background: 'var(--bg-widget)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      {LIGHT3D_TIME_PHASES.map(({ id, label, Icon }) => {
                        const active = light3dPhase === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={active}
                            onClick={() => handleLight3dPhase(id)}
                            className="flex items-center gap-1 rounded-md px-1.5 sm:px-2 py-1.5 text-[11px] sm:text-xs font-medium transition-colors hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                            style={{
                              color: active ? 'var(--text-main)' : 'var(--text-muted)',
                              background: active ? 'var(--bg-panel)' : 'transparent',
                            }}
                          >
                            <Icon
                              className="h-3.5 w-3.5 flex-shrink-0"
                              style={{ color: active ? accentColor : 'currentColor' }}
                              aria-hidden
                            />
                            <span className="hidden min-[480px]:inline">{label}</span>
                          </button>
                        );
                      })}
                    </div>
                    <button
                      type="button"
                      onClick={handleLight3dDayNightSim}
                      className="flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                      style={{
                        background: 'var(--bg-widget)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-main)',
                      }}
                    >
                      {light3dSimRunning ? (
                        <>
                          <Square className="h-3.5 w-3.5 flex-shrink-0" style={{ color: accentColor }} aria-hidden />
                          Stop
                          {light3dSimClock && (
                            <span className="tabular-nums" style={{ color: 'var(--text-muted)' }}>
                              {light3dSimClock}
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="max-w-[11rem] sm:max-w-none truncate">Simulate dawn → night → dawn</span>
                      )}
                    </button>
                  </>
                )}

                {showNavigateUi &&
                  (navigateActive ? (
                    <>
                      <button
                        type="button"
                        onClick={handleNavigate}
                        disabled={navigatePhase === 'loading'}
                        className="flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] disabled:opacity-60"
                        style={{
                          background: 'var(--bg-widget)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-main)',
                        }}
                      >
                        {navigatePhase === 'loading' ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" style={{ color: accentColor }} aria-hidden />
                            Loading…
                          </>
                        ) : navigatePhase === 'paused' ? (
                          <>
                            <Play className="h-3.5 w-3.5" style={{ color: accentColor }} aria-hidden />
                            Resume
                          </>
                        ) : (
                          <>
                            <Pause className="h-3.5 w-3.5" style={{ color: accentColor }} aria-hidden />
                            Pause
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={handleNavigateStop}
                        className="flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
                        style={{
                          background: 'var(--bg-widget)',
                          border: '1px solid var(--border-subtle)',
                          color: 'var(--text-main)',
                        }}
                      >
                        <Square className="h-3.5 w-3.5" style={{ color: accentColor }} aria-hidden />
                        Stop
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={handleNavigate}
                      disabled={!mapQuestMapsReady(apiKey)}
                      className="flex items-center gap-1.5 rounded-lg px-2 sm:px-2.5 py-1.5 text-[11px] sm:text-xs font-medium shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)] disabled:opacity-60"
                      style={{
                        background: 'var(--bg-widget)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-main)',
                      }}
                    >
                      <Navigation className="h-3.5 w-3.5" style={{ color: accentColor }} aria-hidden />
                      Navigate
                    </button>
                  ))}
              </div>
            )}

            {navigateError && showNavigateUi && (
              <p
                className="pointer-events-none absolute bottom-12 sm:bottom-14 inset-x-2 sm:inset-x-3 z-[2] text-center text-[11px] leading-snug"
                style={{ color: 'var(--color-error)' }}
                role="alert"
              >
                {navigateError}
              </p>
            )}

            <MapStylesGetStylePanel
              open={styleDetailsOpen}
              onOpenChange={setStyleDetailsOpen}
              selection={selectedEntry}
              darkMode={darkMode}
              accentColor={accentColor}
              borderRadius={borderRadius}
              flyover={{
                mapRef,
                mapReady,
                mapGeneration,
                recordingMode,
                onRecordingModeChange: setRecordingMode,
                onPlaybackActiveChange: handleFlyoverPlaybackActive,
                recordingFrame,
                onRecordingFrameChange: setRecordingFrame,
              }}
            />
          </div>
        </div>

        {/* Style cards */}
        <div
          className="relative flex-shrink-0 z-20"
          style={{
            borderTop: `1px solid ${darkMode ? 'var(--border-default)' : 'var(--border-subtle)'}`,
            background: darkMode ? 'var(--bg-widget)' : 'rgba(255,255,255,0.95)',
          }}
        >
          {canScrollStylesLeft && (
            <button
              type="button"
              aria-label="Scroll styles left"
              onClick={() => scrollStyleStrip('left')}
              className="absolute left-1 top-1/2 z-10 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
              style={{
                background: 'var(--bg-widget)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-main)',
              }}
            >
              <ChevronLeft className="h-4 w-4" aria-hidden />
            </button>
          )}
          {canScrollStylesRight && (
            <button
              type="button"
              aria-label="Scroll styles right"
              onClick={() => scrollStyleStrip('right')}
              className="absolute right-1 top-1/2 z-10 -translate-y-1/2 flex h-8 w-8 items-center justify-center rounded-full shadow-md transition-opacity hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand-primary)]"
              style={{
                background: 'var(--bg-widget)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-main)',
              }}
            >
              <ChevronRight className="h-4 w-4" aria-hidden />
            </button>
          )}

          <div
            ref={styleStripRef}
            className="flex gap-1.5 sm:gap-2 overflow-x-auto scroll-smooth p-2 sm:p-3 prism-scrollbar"
            role="listbox"
            aria-label="Map styles"
            style={{
              paddingLeft: canScrollStylesLeft ? '2.25rem' : undefined,
              paddingRight: canScrollStylesRight ? '2.25rem' : undefined,
            }}
          >
            {MAP_STYLE_ENTRIES.map((entry) => {
              const active = entry.id === selectedId;
              return (
                <button
                  key={entry.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  data-style-id={entry.id}
                  onClick={() => setSelectedId(entry.id)}
                  className="flex-shrink-0 w-[min(128px,40vw)] sm:w-[min(148px,34vw)] text-left rounded-xl transition-all focus:outline-none focus-visible:ring-2"
                  style={{
                    border: `2px solid ${active ? accentColor : 'var(--border-subtle)'}`,
                    background: active ? `${accentColor}14` : 'var(--bg-panel)',
                    padding: '8px',
                  }}
                >
                  <div className="mb-2">
                    {entry.thumbnail ? (
                      <img
                        src={entry.thumbnail}
                        alt=""
                        className="w-full h-14 rounded-lg object-cover"
                        style={{
                          border: `1px solid ${active ? accentColor : 'var(--border-subtle)'}`,
                        }}
                      />
                    ) : (
                      <MapStylePickerThumbnail
                        entry={entry}

                        active={active}
                        accentColor={accentColor}
                      />
                    )}
                  </div>
                  <span
                    className="text-xs font-semibold block leading-snug"
                    style={{ color: 'var(--text-main)' }}
                  >
                    {entry.name}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
        <MapStylesTiltHint
          className="w-full px-2 pb-1 pr-0.5"
          darkMode={darkMode}
          hidden={recordingCleanUi}
        />
      </div>

      {showBranding && (
        <div
          className="prism-footer flex items-center justify-center gap-2 py-2 text-xs"
          style={{ color: 'var(--text-muted)' }}
        >
          {companyLogo && (
            <img src={companyLogo} alt="" className="h-5 object-contain" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }} />
          )}
          {companyName && <span style={{ fontWeight: 500 }}>{companyName} · </span>}
          <span>Powered by</span>
          <MapQuestPoweredLogo darkMode={darkMode} />
        </div>
      )}
    </div>
  );
}