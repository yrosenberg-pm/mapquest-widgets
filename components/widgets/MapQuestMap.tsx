'use client';

import { easeInOutCubic, jitter } from '@/lib/gallery/jitter';
import { layoutMapQuestAttribution } from '@/lib/maplibre/attribution';
import { registerMaplibreWorker } from '@/lib/maplibre/registerWorker';
import { attachTrackpadPitchScroll } from '@/lib/maplibre/trackpadPitch';
import {
  containerPointToLatLng,
  coordsToBounds,
  computeLinearProgressWithPause,
  latLngBoundsToMapLibre,
  latLngsToLineString,
  safeFitBounds,
  slicePolylineBetweenStops,
  trimPolylineByFraction,
  type LatLngTuple,
} from '@/lib/maplibre/geo';
import {
  clearMapAnchoredMarkers,
  MQ_MAP_PIN_LAYER_ID,
  MAP_ANCHORED_WAYPOINT_ICON_PX,
  syncMapAnchoredMarkers,
  type MapAnchoredMarkerInput,
} from '@/lib/maplibre/mapAnchoredMarkers';
import { injectMapQuestMapStyles } from '@/lib/maplibre/injectedStyles';
import { moveLayerToTop, removeLayersAndSource, setGeoJsonSource } from '@/lib/maplibre/layers';
import {
  clearAllRouteLayers,
  clearRouteLayers,
  DEFAULT_ROUTE_BLUE,
  drawColoredLine,
  drawRouteRibbonCasing,
  drawRibbonRoute,
  drawSimpleRoutePolyline,
} from '@/lib/maplibre/routeDraw';
import { createMapQuestTransformRequest } from '@/lib/mapStyles/styleLoader';
import {
  applyMapQuestBasemapChange,
  mapQuestVectorBasemapEnabled,
} from '@/lib/mapquestBasemapEngine';
import { resolveMapWidgetApiKey } from '@/lib/galleryMapApiKey';
import { mapQuestMapsReady } from '@/lib/mapquestResourceProxy';
import { prefetchMapQuestVectorStyles } from '@/lib/mapquestVectorPrefetch';
import {
  MAPQUEST_RASTER_SOURCE_ID,
  resolveMapQuestBasemapType,
  resolveMapQuestMapStyle,
  type MapQuestTileType,
} from '@/lib/mapquestMaplibreStyle';
import {
  clusterPinMarkerLayout,
} from '@/lib/clusterMapMarkers';
import { useGalleryMapBasemap } from '@/lib/gallery/mapBasemapContext';
import { useGalleryChrome } from '@/lib/gallery/GalleryChromeContext';
import {
  buildOfficialTrafficSegmentsFromMapQuestRoute,
  buildRouteTrafficRibbonFromMapQuestFlow,
  MQ_TRAFFIC_FLOW_COLORS,
} from '@/lib/mapquestTrafficFlow';
import { circle } from '@turf/turf';
import {
  Map as MaplibreMap,
  Marker,
  NavigationControl,
  type ControlPosition,
  type MapLayerMouseEvent,
  type MapMouseEvent,
} from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { useEffect, useMemo, useRef, useState } from 'react';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function markerTooltipHtml(label: string): string {
  return `<div class="marker-tooltip-inner">${escapeHtml(label)}</div>`;
}

type ClusterBreakdownTooltip = {
  total: number;
  rows: Array<{ color: string; colorName: string; count: number }>;
};

type ClusterTooltipController = {
  hideTimer: ReturnType<typeof setTimeout> | null;
  card: HTMLElement | null;
  layer: HTMLElement | null;
  hoveredEl: HTMLElement | null;
  hoverKey: string;
  anchorLat: number;
  anchorLng: number;
  iconAnchor: [number, number];
  iconSize: [number, number];
};

function ensureClusterTooltipLayer(map: MaplibreMap): HTMLElement {
  const container = map.getContainer();
  let layer = container.querySelector(':scope > .map-cluster-tooltip-layer') as HTMLElement | null;
  if (!layer) {
    layer = document.createElement('div');
    layer.className = 'map-cluster-tooltip-layer';
    container.appendChild(layer);
  }
  return layer;
}

function ensureClusterTooltipDock(map: MaplibreMap): HTMLElement {
  const layer = ensureClusterTooltipLayer(map);
  let dock = layer.querySelector(':scope > .map-cluster-tooltip-dock') as HTMLElement | null;
  if (!dock) {
    dock = document.createElement('div');
    dock.className = 'map-cluster-tooltip-dock';
    dock.setAttribute('aria-live', 'polite');
    layer.appendChild(dock);
  }
  return dock;
}

const CLUSTER_HOVER_Z = 100_000;
/** Match hit overlay to rendered cluster icon diameter. */
const CLUSTER_HIT_SIZE_SCALE = 1;
function dismissClusterHover(state: ClusterTooltipController) {
  if (state.hideTimer) {
    clearTimeout(state.hideTimer);
    state.hideTimer = null;
  }
  hideClusterOverlayTooltip(state);
  if (state.hoveredEl) {
    restoreClusterMarker(state.hoveredEl);
    state.hoveredEl = null;
  }
}

function raiseClusterMarker(el: HTMLElement) {
  el.classList.add('cluster-marker-raised');
  el.style.zIndex = String(CLUSTER_HOVER_Z);
}

function restoreClusterMarker(el: HTMLElement) {
  el.classList.remove('cluster-marker-raised');
  el.style.zIndex = el.dataset.baseZIndex ?? '';
}

function hideClusterOverlayTooltip(state: ClusterTooltipController) {
  if (state.hideTimer) {
    clearTimeout(state.hideTimer);
    state.hideTimer = null;
  }
  if (state.card) {
    state.card.remove();
    state.card = null;
  }
  state.layer?.querySelector('.map-cluster-tooltip-dock')?.classList.remove('is-visible');
  state.hoverKey = '';
}

function buildClusterOverlayTooltipCard(data: ClusterBreakdownTooltip): HTMLElement {
  const card = document.createElement('div');
  card.className = 'map-cluster-tooltip-card';
  const rows = data.rows
    .map(
      (row) =>
        `<div class="map-cluster-tooltip-row"><span class="map-cluster-tooltip-dot" style="background:${escapeHtml(row.color)}"></span><span>${row.count.toLocaleString()} ${escapeHtml(row.colorName)}</span></div>`,
    )
    .join('');
  card.innerHTML = `<div class="map-cluster-tooltip-title">${data.total.toLocaleString()} stops</div>${rows}`;
  return card;
}

function clusterHoverKey(lat: number, lng: number) {
  return `${lat.toFixed(6)},${lng.toFixed(6)}`;
}

function showClusterOverlayTooltip(
  map: MaplibreMap,
  state: ClusterTooltipController,
  data: ClusterBreakdownTooltip,
  lat: number,
  lng: number,
  iconAnchor: [number, number],
  iconSize: [number, number],
  _markerEl: HTMLElement | null,
) {
  if (state.hideTimer) {
    clearTimeout(state.hideTimer);
    state.hideTimer = null;
  }

  const key = clusterHoverKey(lat, lng);
  const dock = ensureClusterTooltipDock(map);
  state.layer = dock.parentElement as HTMLElement;

  if (state.card && state.hoverKey === key) {
    state.anchorLat = lat;
    state.anchorLng = lng;
    state.iconAnchor = iconAnchor;
    state.iconSize = iconSize;
    state.card.classList.add('is-visible');
    dock.classList.add('is-visible');
    return;
  }

  hideClusterOverlayTooltip(state);
  const card = buildClusterOverlayTooltipCard(data);
  card.dataset.hoverKey = key;
  dock.appendChild(card);
  dock.classList.add('is-visible');
  state.card = card;
  state.hoverKey = key;
  state.anchorLat = lat;
  state.anchorLng = lng;
  state.iconAnchor = iconAnchor;
  state.iconSize = iconSize;
  card.classList.add('is-visible');
}

interface MapMarker {
  /** Stable DOM key for incremental marker updates (e.g. tour stop id). */
  id?: string;
  lat: number;
  lng: number;
  label?: string;
  tooltipHtml?: string;
  touchTooltipFirst?: boolean;
  clusterBreakdownTooltip?: ClusterBreakdownTooltip;
  color?: string;
  type?: 'home' | 'poi' | 'default';
  iconUrl?: string;
  iconHtml?: string;
  iconSize?: [number, number];
  iconAnchor?: [number, number];
  iconCircular?: boolean;
  clusterable?: boolean;
  pulse?: boolean;
  zIndexOffset?: number;
  iconOpacity?: number;
  onClick?: () => void;
  onContextMenu?: (lat: number, lng: number, meta?: { clientX: number; clientY: number }) => void;
  draggable?: boolean;
  onDragEnd?: (lat: number, lng: number) => void;
}

interface MapCircle {
  lat: number;
  lng: number;
  radius: number;
  color?: string;
  fillOpacity?: number;
  strokeWeight?: number;
  strokeOpacity?: number;
}

interface MapPolygon {
  coordinates: { lat: number; lng: number }[];
  color?: string;
  fillOpacity?: number;
  strokeWidth?: number;
  onClick?: (lat: number, lng: number) => void;
}

interface MapPolyline {
  coords: { lat: number; lng: number }[];
  color?: string;
  weight?: number;
  opacity?: number;
  smoothFactor?: number;
  dashed?: boolean;
  className?: string;
  onClick?: (lat: number, lng: number) => void;
}

interface TransitSegment {
  type: string;
  coords: { lat: number; lng: number }[];
}

interface RouteSegment {
  coords: { lat: number; lng: number }[];
  color: string;
  weight?: number;
  opacity?: number;
}

interface MapQuestMapProps {
  apiKey?: string;
  center: { lat: number; lng: number };
  zoom?: number;
  minZoom?: number;
  darkMode?: boolean;
  accentColor?: string;
  markers?: MapMarker[];
  clusterMarkers?: boolean;
  /** Cluster pin color; defaults to accentColor. Pass a muted tone when clusters sit over colored overlays. */
  clusterPinColor?: string;
  /** Custom cluster icon (e.g. a themed marker with a count bubble); wins over clusterPinColor. */
  clusterIcon?: (count: number) => { iconUrl: string; iconSize: [number, number]; iconAnchor?: [number, number] };
  clusterRadiusPx?: number;
  circles?: MapCircle[];
  polygons?: MapPolygon[];
  polylines?: MapPolyline[];
  height?: string;
  showRoute?: boolean;
  routeStart?: { lat: number; lng: number };
  routeEnd?: { lat: number; lng: number };
  waypoints?: { lat: number; lng: number }[];
  routeType?: 'fastest' | 'pedestrian' | 'bicycle';
  routeColor?: string;
  routePolyline?: { lat: number; lng: number }[];
  /** Shape point indices for each leg start (MapQuest `legIndexes`); enables segment-only highlight. */
  routeLegIndexes?: number[];
  routeSegments?: RouteSegment[];
  transitSegments?: TransitSegment[];
  onClick?: (lat: number, lng: number) => void;
  onMapDrop?: (lat: number, lng: number) => void;
  onRightClick?: (lat: number, lng: number, meta?: { clientX: number; clientY: number }) => void;
  onRouteLineClick?: (lat: number, lng: number) => void;
  onRouteLineDrag?: (evt: { phase: 'start' | 'move' | 'end'; lat: number; lng: number }) => void;
  onBoundsChange?: (bounds: { north: number; south: number; east: number; west: number; zoom: number }) => void;
  showZoomControls?: boolean;
  zoomControlPosition?: ControlPosition;
  /** When false, map overlay controls are not clipped (e.g. gallery rounded frame). */
  clipMapChrome?: boolean;
  interactive?: boolean;
  className?: string;
  fitBounds?: {
    north: number;
    south: number;
    east: number;
    west: number;
    maxZoom?: number;
    padding?: number;
    durationMs?: number;
    fitKey?: number | string;
  };
  zoomToLocation?: { lat: number; lng: number; zoom?: number; key?: number | string };
  showTraffic?: boolean;
  /** When true (default), color driving routes from MapQuest Traffic v2 Flow. */
  trafficRibbon?: boolean;
  highlightedSegment?: number | null;
  stops?: { lat: number; lng: number }[];
  driverPosition?: { lat: number; lng: number };
  /** Heading in degrees (0 = north) for the car icon; only used with driverIcon 'car'. */
  driverBearing?: number;
  /** 'truck' (default): pulsing badge. 'car': top-down car that rotates with driverBearing. */
  driverIcon?: 'truck' | 'car';
  showTruckRestrictions?: boolean;
  skipPolygonFitBounds?: boolean;
  mapType?: 'map' | 'dark' | 'satellite' | 'hybrid';
  onMapReady?: () => void;
  tilesRaggedReveal?: boolean;
  animateRouteReveal?: boolean;
  routeRevealDurationMs?: number;
  onRouteRevealComplete?: () => void;
  suppressRouteAutoFit?: boolean;
  /**
   * When false, `center` / `zoom` apply only when the map is created; use `fitBounds` or `flyToView` to
   * move the camera afterward so pan/zoom is not reset on parent re-renders.
   */
  followPropView?: boolean;
  /** Symbol-layer pins (stay fixed to the basemap when zooming; use for tour/planner widgets). */
  mapAnchoredMarkers?: boolean;
  flyToView?: { lat: number; lng: number; zoom: number; durationMs?: number; key?: number | string };
  lockBasemap?: 'road';
  /** Hide the on-map MapQuest logo + Terms (use when footer branding is shown instead). */
  hideMapAttribution?: boolean;
}

function clearMarkers(markers: Marker[]) {
  for (const m of markers) {
    try {
      m.remove();
    } catch {
      /* ignore */
    }
  }
  markers.length = 0;
}

function markerStableKey(m: MapMarker): string {
  if (m.id) return `id:${m.id}`;
  return [
    m.lat.toFixed(5),
    m.lng.toFixed(5),
    m.iconUrl ?? '',
    m.iconHtml ? 'html' : '',
    m.type ?? 'default',
    m.label ?? '',
  ].join('|');
}

function markerPresentationSignature(m: MapMarker): string {
  return [m.pulse ? 1 : 0, m.zIndexOffset ?? '', m.iconOpacity ?? '', m.color ?? ''].join('|');
}

/** Hover / emphasis only — do not tear down the marker (avoids route layer flicker). */
function applyMarkerPresentation(el: HTMLDivElement, marker: MapMarker) {
  const type = marker.type || 'default';
  const withPulse = !!marker.pulse;
  if (marker.iconHtml) {
    el.className = withPulse
      ? 'modern-marker modern-marker-crisp pulse-marker'
      : 'modern-marker modern-marker-crisp';
  } else if (marker.iconUrl) {
    el.className = withPulse ? 'modern-marker pulse-marker' : 'modern-marker';
  } else if (type === 'home') {
    el.className = 'modern-marker modern-marker-with-shadow pulse-marker';
  } else {
    el.className = withPulse
      ? 'modern-marker modern-marker-with-shadow pulse-marker'
      : 'modern-marker modern-marker-with-shadow';
  }
  const z =
    typeof marker.zIndexOffset === 'number'
      ? marker.zIndexOffset
      : type === 'home'
        ? 1000
        : 500;
  el.style.zIndex = String(z);
  el.dataset.baseZIndex = String(z);
  const img = el.querySelector('img');
  if (img && typeof marker.iconOpacity === 'number') {
    (img as HTMLImageElement).style.opacity = String(marker.iconOpacity);
  } else if (img) {
    (img as HTMLImageElement).style.opacity = '1';
  }
}

function createMarkerElement(
  marker: MapMarker,
  accentColor: string,
): { el: HTMLDivElement; iconAnchor: [number, number] } {
  const color = marker.color || accentColor;
  const type = marker.type || 'default';
  let markerHtml: string;
  let iconSize: [number, number];
  let iconAnchor: [number, number];

  if (marker.iconHtml) {
    iconSize = (marker.iconSize || [48, 48]) as [number, number];
    iconAnchor = (marker.iconAnchor || [iconSize[0] / 2, iconSize[1] / 2]) as [number, number];
    markerHtml = marker.iconHtml;
  } else if (marker.iconUrl) {
    const size = marker.iconSize || [28, 28];
    const iconCircular = marker.iconCircular !== false;
    iconSize = size as [number, number];
    iconAnchor = (marker.iconAnchor || [size[0] / 2, size[1] / 2]) as [number, number];
    const iconOp = typeof marker.iconOpacity === 'number' ? marker.iconOpacity : 1;
    const imgHtml = `
          <img src="${marker.iconUrl}"
               width="${size[0]}"
               height="${size[1]}"
               style="${iconCircular ? 'border-radius: 50%;' : ''} opacity: ${iconOp};"
               alt=""
          />
        `;
    markerHtml = imgHtml;
  } else if (type === 'home') {
    iconSize = [40, 40];
    iconAnchor = [20, 20];
    markerHtml = `
          <div style="position: relative; width: 40px; height: 40px; display: flex; align-items: center; justify-content: center;">
            <div class="pulse-ring" style="width: 48px; height: 48px;"></div>
            <svg width="40" height="40" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="position: relative; z-index: 1; filter: drop-shadow(0 2px 4px rgba(0,0,0,0.3));">
              <circle cx="16" cy="16" r="14" fill="${color}" stroke="white" stroke-width="3"/>
              <path d="M16 10L12 14V22H20V14L16 10Z" fill="white"/>
              <rect x="14" y="18" width="4" height="4" fill="${color}"/>
            </svg>
          </div>
        `;
  } else if (type === 'poi') {
    iconSize = [22, 28];
    iconAnchor = [11, 28];
    markerHtml = `
          <svg width="22" height="28" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 1px 2px rgba(0,0,0,0.2));">
            <path d="M14 1C7.373 1 2 6.373 2 13c0 9 12 20 12 20s12-11 12-20c0-6.627-5.373-12-12-12z" fill="${color}" stroke="white" stroke-width="2"/>
          </svg>
        `;
  } else {
    iconSize = [28, 36];
    iconAnchor = [14, 36];
    markerHtml = `
          <svg width="28" height="36" viewBox="0 0 28 36" fill="none" xmlns="http://www.w3.org/2000/svg" style="filter: drop-shadow(0 2px 3px rgba(0,0,0,0.25));">
            <path d="M14 1C7.373 1 2 6.373 2 13c0 9 12 20 12 20s12-11 12-20c0-6.627-5.373-12-12-12z" fill="${color}" stroke="white" stroke-width="2.5"/>
          </svg>
        `;
  }

  const markerClassName = marker.iconHtml
    ? marker.pulse
      ? 'modern-marker modern-marker-crisp pulse-marker'
      : 'modern-marker modern-marker-crisp'
    : marker.iconUrl
      ? marker.pulse
        ? 'modern-marker pulse-marker'
        : 'modern-marker'
      : type === 'home'
        ? 'modern-marker modern-marker-with-shadow pulse-marker'
        : 'modern-marker modern-marker-with-shadow';

  // MapLibre positions this element via transform — no transform transitions here.
  // Anchor offset is applied through Marker({ anchor, offset }) so the pin keeps its size.
  const el = document.createElement('div');
  el.className = markerClassName;
  const body = document.createElement('div');
  body.className = 'modern-marker-body';
  body.innerHTML = markerHtml;
  el.appendChild(body);

  if (marker.clusterBreakdownTooltip) {
    el.classList.add('cluster-marker-interactive');
    const hitSize = marker.iconSize ?? [32, 32];
    const hitDim = Math.round(Math.min(hitSize[0], hitSize[1]) * CLUSTER_HIT_SIZE_SCALE);
    const hit = document.createElement('div');
    hit.className = 'cluster-marker-hit';
    hit.setAttribute('aria-hidden', 'true');
    hit.style.width = `${hitDim}px`;
    hit.style.height = `${hitDim}px`;
    el.appendChild(hit);
  }

  if ((marker.tooltipHtml || marker.label) && !marker.clusterBreakdownTooltip) {
    const tooltip = document.createElement('div');
    tooltip.className = 'marker-tooltip-popup';
    tooltip.innerHTML = marker.tooltipHtml ?? markerTooltipHtml(marker.label!);
    el.appendChild(tooltip);
  }

  const zIndexOffset =
    typeof marker.zIndexOffset === 'number'
      ? marker.zIndexOffset
      : type === 'home'
        ? 1000
        : marker.iconUrl || marker.iconHtml
          ? 500
          : type === 'poi'
            ? 0
            : 500;
  el.style.zIndex = String(zIndexOffset);
  el.dataset.baseZIndex = String(zIndexOffset);

  return { el, iconAnchor };
}

function addHtmlMarker(
  map: MaplibreMap,
  lat: number,
  lng: number,
  el: HTMLDivElement,
  iconAnchor: [number, number],
  draggable = false,
): Marker {
  return new Marker({
    element: el,
    anchor: 'top-left',
    offset: [-iconAnchor[0], -iconAnchor[1]],
    draggable,
    subpixelPositioning: true,
  })
    .setLngLat([lng, lat])
    .addTo(map);
}

export default function MapQuestMap({
  apiKey,
  center,
  zoom = 12,
  minZoom,
  darkMode = false,
  accentColor = '#2563eb',
  markers = [],
  clusterMarkers = false,
  clusterPinColor,
  clusterIcon,
  clusterRadiusPx = 56,
  circles = [],
  polygons = [],
  polylines = [],
  height = '400px',
  showRoute = false,
  routeStart,
  routeEnd,
  waypoints,
  routeType = 'fastest',
  routeColor,
  routePolyline,
  routeLegIndexes,
  routeSegments,
  transitSegments,
  onClick,
  onMapDrop,
  onRightClick,
  onRouteLineClick,
  onRouteLineDrag,
  onBoundsChange,
  showZoomControls = true,
  zoomControlPosition = 'top-right',
  clipMapChrome = true,
  interactive = true,
  className = '',
  fitBounds,
  zoomToLocation,
  showTraffic = false,
  trafficRibbon = true,
  highlightedSegment = null,
  stops = [],
  driverPosition,
  driverBearing,
  driverIcon = 'truck',
  showTruckRestrictions = false,
  skipPolygonFitBounds = false,
  mapType: mapTypeProp,
  onMapReady,
  tilesRaggedReveal = false,
  animateRouteReveal = false,
  routeRevealDurationMs = 1450,
  onRouteRevealComplete,
  suppressRouteAutoFit = false,
  followPropView = true,
  mapAnchoredMarkers = false,
  flyToView,
  lockBasemap,
  hideMapAttribution = false,
}: MapQuestMapProps) {
  const { hideMapAttribution: galleryHideAttribution } = useGalleryChrome();
  const attributionHidden = hideMapAttribution || galleryHideAttribution;
  const galleryMapType = useGalleryMapBasemap();
  const mapType = mapTypeProp ?? galleryMapType;
  const mapApiKey = resolveMapWidgetApiKey(apiKey);
  const safeMarkers = markers ?? [];
  const safeCircles = circles ?? [];
  const safePolygons = polygons ?? [];
  const safePolylines = polylines ?? [];
  const safeStops = stops ?? [];

  const containerRef = useRef<HTMLDivElement>(null);
  const onMapReadyRef = useRef(onMapReady);
  onMapReadyRef.current = onMapReady;
  const mapReadyNotifiedRef = useRef(false);
  const mapRef = useRef<MaplibreMap | null>(null);
  const htmlMarkersRef = useRef<Marker[]>([]);
  const driverMarkerRef = useRef<Marker | null>(null);
  const truckMarkersRef = useRef<Marker[]>([]);
  const polygonAutoFitKeyRef = useRef<string>('');
  const userAdjustedViewRef = useRef(false);
  const lastAppliedFitKeyRef = useRef<string | number | null>(null);
  const anchoredMarkerHandlersRef = useRef(new Map<string, MapMarker>());
  const onRightClickRef = useRef(onRightClick);
  onRightClickRef.current = onRightClick;
  const onMapDropRef = useRef(onMapDrop);
  onMapDropRef.current = onMapDrop;
  const polylineClickRef = useRef<MapPolyline[]>([]);
  const polygonClickRef = useRef<MapPolygon[]>([]);
  const routePolylineRef = useRef(routePolyline);
  routePolylineRef.current = routePolyline;
  const routeLegIndexesRef = useRef(routeLegIndexes);
  routeLegIndexesRef.current = routeLegIndexes;
  const [internalFlowSegments, setInternalFlowSegments] = useState<RouteSegment[]>([]);
  const [directionsRibbonSegments, setDirectionsRibbonSegments] = useState<RouteSegment[]>([]);
  const [flowRibbonLoading, setFlowRibbonLoading] = useState(false);
  const [apiRoutePolyline, setApiRoutePolyline] = useState<{ lat: number; lng: number }[]>([]);

  const flowRibbonEnabled =
    trafficRibbon !== false &&
    routeType !== 'pedestrian' &&
    routeType !== 'bicycle' &&
    !(transitSegments && transitSegments.length > 0);

  const resolvedRoutePolyline = useMemo(() => {
    if (routePolyline && routePolyline.length >= 2) return routePolyline;
    if (apiRoutePolyline.length >= 2) return apiRoutePolyline;
    return undefined;
  }, [routePolyline, apiRoutePolyline]);

  const activeRouteSegments = useMemo(() => {
    if (routeSegments && routeSegments.length > 0) return routeSegments;
    if (directionsRibbonSegments.length > 0) return directionsRibbonSegments;
    if (flowRibbonEnabled && internalFlowSegments.length > 0) return internalFlowSegments;
    return undefined;
  }, [routeSegments, directionsRibbonSegments, internalFlowSegments, flowRibbonEnabled]);

  const routeSegmentsRef = useRef(activeRouteSegments);
  routeSegmentsRef.current = activeRouteSegments;
  const [mapReady, setMapReady] = useState(false);
  const [basemapEpoch, setBasemapEpoch] = useState(0);
  const vectorBasemap = mapQuestVectorBasemapEnabled();
  const [viewRevision, setViewRevision] = useState(0);
  const basemapTypeRef = useRef<MapQuestTileType>('map');
  const lastRouteDrawSigRef = useRef('');
  const clusterTooltipRef = useRef<ClusterTooltipController>({
    hideTimer: null,
    card: null,
    layer: null,
    hoveredEl: null,
    hoverKey: '',
    anchorLat: 0,
    anchorLng: 0,
    iconAnchor: [14, 14],
    iconSize: [32, 32],
  });
  const onBoundsChangeRef = useRef(onBoundsChange);
  onBoundsChangeRef.current = onBoundsChange;

  const routeLocationKey = useMemo(() => {
    if (!routeStart || !routeEnd) return '';
    return [
      routeStart.lat,
      routeStart.lng,
      routeEnd.lat,
      routeEnd.lng,
      ...(waypoints ?? []).flatMap((w) => [w.lat, w.lng]),
    ].join('|');
  }, [routeStart, routeEnd, waypoints]);

  useEffect(() => {
    if (routePolyline && routePolyline.length >= 2) {
      setApiRoutePolyline([]);
    }
  }, [routePolyline]);

  useEffect(() => {
    if (!showRoute) setApiRoutePolyline([]);
  }, [showRoute, routeLocationKey]);

  useEffect(() => {
    setDirectionsRibbonSegments([]);
  }, [routeLocationKey, routePolyline]);

  useEffect(() => {
    if (!flowRibbonEnabled) {
      setInternalFlowSegments([]);
      setFlowRibbonLoading(false);
      return;
    }
    if (routeSegments && routeSegments.length > 0) {
      setInternalFlowSegments([]);
      setFlowRibbonLoading(false);
      return;
    }
    if (directionsRibbonSegments.length > 0) {
      setInternalFlowSegments([]);
      setFlowRibbonLoading(false);
      return;
    }
    const poly = resolvedRoutePolyline;
    if (!poly || poly.length < 2) {
      setInternalFlowSegments([]);
      setFlowRibbonLoading(false);
      return;
    }
    const ac = new AbortController();
    setInternalFlowSegments([]);
    setFlowRibbonLoading(true);
    void buildRouteTrafficRibbonFromMapQuestFlow(poly, { signal: ac.signal })
      .then((segs) => {
        if (!ac.signal.aborted) setInternalFlowSegments(segs);
      })
      .catch(() => {
        if (!ac.signal.aborted) setInternalFlowSegments([]);
      })
      .finally(() => {
        if (!ac.signal.aborted) setFlowRibbonLoading(false);
      });
    return () => {
      ac.abort();
      setFlowRibbonLoading(false);
    };
  }, [flowRibbonEnabled, resolvedRoutePolyline, routeSegments, directionsRibbonSegments]);

  useEffect(() => {
    injectMapQuestMapStyles();
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !mapRef.current || !mapReady) return;

    let raf = 0;
    const resize = () => {
      if (!mapRef.current) return;
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        try {
          mapRef.current?.resize();
        } catch {
          /* ignore */
        }
      });
    };

    resize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    ro?.observe(el);
    window.addEventListener('resize', resize);
    return () => {
      window.removeEventListener('resize', resize);
      ro?.disconnect();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [mapReady]);

  useEffect(() => {
    if (!containerRef.current || !mapQuestMapsReady(mapApiKey)) return;

    registerMaplibreWorker();

    let isMounted = true;
    const container = containerRef.current;
    const safeCenter =
      center && Number.isFinite(center.lat) && Number.isFinite(center.lng)
        ? center
        : { lat: 40.7128, lng: -74.006 };
    const initialBasemap = resolveMapQuestBasemapType({ mapType, darkMode, lockBasemap });
    basemapTypeRef.current = initialBasemap;

    if (darkMode) container.classList.add('dark-map');
    else container.classList.remove('dark-map');

    if (vectorBasemap) {
      prefetchMapQuestVectorStyles(mapApiKey);
    }

    const map = new MaplibreMap({
      container,
      style: resolveMapQuestMapStyle(mapApiKey, initialBasemap, vectorBasemap),
      center: [safeCenter.lng, safeCenter.lat],
      zoom,
      minZoom,
      fadeDuration: 0,
      attributionControl: false,
      interactive,
      dragPan: interactive,
      scrollZoom: interactive,
      boxZoom: interactive,
      doubleClickZoom: interactive,
      touchZoomRotate: interactive,
      refreshExpiredTiles: true,
      maxTileCacheSize: null,
      transformRequest: createMapQuestTransformRequest(mapApiKey),
      dragRotate: interactive,
      pitchWithRotate: interactive,
      keyboard: interactive,
    });

    const detachTrackpadPitch = interactive
      ? attachTrackpadPitchScroll(map, { mode: 'when-pitched' })
      : () => {};

    if (showZoomControls) {
      map.addControl(new NavigationControl({ showCompass: false }), zoomControlPosition);
    }

    mapRef.current = map;
    userAdjustedViewRef.current = false;

    const markUserAdjustedView = (e: { originalEvent?: Event }) => {
      if (e.originalEvent) userAdjustedViewRef.current = true;
    };
    map.on('dragstart', markUserAdjustedView);
    map.on('zoomstart', markUserAdjustedView);
    map.on('rotatestart', markUserAdjustedView);
    map.on('pitchstart', markUserAdjustedView);

    const handleReady = () => {
      if (!isMounted) return;
      layoutMapQuestAttribution(map, darkMode, { visible: !attributionHidden });
      setMapReady(true);
      if (!mapReadyNotifiedRef.current) {
        mapReadyNotifiedRef.current = true;
        onMapReadyRef.current?.();
      }
    };

    const bumpResize = () => {
      window.requestAnimationFrame(() => {
        try {
          map.resize();
        } catch {
          /* ignore */
        }
      });
    };

    map.on('load', () => {
      handleReady();
      bumpResize();
    });
    if (map.loaded()) {
      handleReady();
      bumpResize();
    }

    return () => {
      isMounted = false;
      mapReadyNotifiedRef.current = false;
      clearMarkers(htmlMarkersRef.current);
      clearMarkers(truckMarkersRef.current);
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      detachTrackpadPitch();
      map.off('dragstart', markUserAdjustedView);
      map.off('zoomstart', markUserAdjustedView);
      map.off('rotatestart', markUserAdjustedView);
      map.off('pitchstart', markUserAdjustedView);
      try {
        map.remove();
      } catch {
        /* ignore */
      }
      mapRef.current = null;
      setMapReady(false);
    };
    // Basemap light/dark and mapType are applied in the dedicated basemap effect below.
    // Do not list darkMode/mapType here — recreating the map on theme toggle leaves mapReady
    // true for one effect flush and overlay effects throw against an unloaded map instance.
  }, [mapApiKey, vectorBasemap]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const clickHandler = onClick
      ? (e: MapMouseEvent) => onClick(e.lngLat.lat, e.lngLat.lng)
      : null;
    const contextHandler = (e: MapMouseEvent) => {
      const fn = onRightClickRef.current;
      if (!fn) return;
      e.preventDefault();
      fn(e.lngLat.lat, e.lngLat.lng, {
        clientX: e.originalEvent.clientX,
        clientY: e.originalEvent.clientY,
      });
    };

    if (clickHandler) map.on('click', clickHandler);
    map.on('contextmenu', contextHandler);
    return () => {
      if (clickHandler) map.off('click', clickHandler);
      map.off('contextmenu', contextHandler);
    };
  }, [mapReady, onClick]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const el = map.getContainer();

    const onDragOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (e: DragEvent) => {
      const fn = onMapDropRef.current;
      if (!fn) return;
      e.preventDefault();
      e.stopPropagation();
      try {
        const rect = el.getBoundingClientRect();
        const { lat, lng } = containerPointToLatLng(map, e.clientX - rect.left, e.clientY - rect.top);
        fn(lat, lng);
      } catch {
        /* ignore */
      }
    };

    el.addEventListener('dragover', onDragOver);
    el.addEventListener('drop', onDrop);
    return () => {
      el.removeEventListener('dragover', onDragOver);
      el.removeEventListener('drop', onDrop);
    };
  }, [mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const notifyBounds = () => {
      const fn = onBoundsChangeRef.current;
      if (!fn) return;
      const bounds = map.getBounds();
      fn({
        north: bounds.getNorth(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        west: bounds.getWest(),
        zoom: map.getZoom(),
      });
    };
    map.on('moveend', notifyBounds);
    map.on('zoomend', notifyBounds);
    const t = window.setTimeout(notifyBounds, 100);
    return () => {
      window.clearTimeout(t);
      map.off('moveend', notifyBounds);
      map.off('zoomend', notifyBounds);
    };
  }, [mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const container = map.getContainer();
    const tileType = resolveMapQuestBasemapType({ mapType, darkMode, lockBasemap });
    if (tileType === basemapTypeRef.current) {
      if (darkMode) container.classList.add('dark-map');
      else container.classList.remove('dark-map');
      layoutMapQuestAttribution(map, darkMode, { visible: !attributionHidden });
      return;
    }
    basemapTypeRef.current = tileType;
    if (darkMode) container.classList.add('dark-map');
    else container.classList.remove('dark-map');

    const styleReplaced = applyMapQuestBasemapChange(map, mapApiKey, tileType, vectorBasemap);
    const afterBasemap = () => {
      map.resize();
      layoutMapQuestAttribution(map, darkMode, { visible: !attributionHidden });
    };
    if (styleReplaced) {
      map.once('style.load', () => {
        afterBasemap();
        setBasemapEpoch((e) => e + 1);
      });
    } else {
      window.setTimeout(() => {
        afterBasemap();
        try {
          map.triggerRepaint();
        } catch {
          /* ignore */
        }
      }, 100);
    }
  }, [darkMode, mapReady, mapType, lockBasemap, mapApiKey, attributionHidden, vectorBasemap]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    layoutMapQuestAttribution(mapRef.current, darkMode, { visible: !attributionHidden });
  }, [mapReady, darkMode, mapType, attributionHidden]);

  useEffect(() => {
    if (!mapRef.current || !mapReady || !flyToView) return;
    const { lat, lng, zoom: z, durationMs = 1000 } = flyToView;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    mapRef.current.flyTo({ center: [lng, lat], zoom: z, duration: durationMs });
  }, [flyToView?.lat, flyToView?.lng, flyToView?.zoom, flyToView?.durationMs, flyToView?.key, mapReady]);

  useEffect(() => {
    if (!followPropView) return;
    if (!mapRef.current || !mapReady) return;
    if (!center || !Number.isFinite(center.lat) || !Number.isFinite(center.lng)) return;
    if (fitBounds) return;
    if (transitSegments && transitSegments.length > 0) return;
    if (flyToView) return;
    if (safePolygons.length > 0) return;
    if (userAdjustedViewRef.current) return;
    mapRef.current.jumpTo({ center: [center.lng, center.lat], zoom });
  }, [
    followPropView,
    center?.lat,
    center?.lng,
    zoom,
    mapReady,
    fitBounds,
    transitSegments,
    flyToView,
    safePolygons.length,
  ]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (!fitBounds) {
      lastAppliedFitKeyRef.current = null;
      return;
    }
    const key =
      fitBounds.fitKey ??
      `${fitBounds.north}|${fitBounds.south}|${fitBounds.east}|${fitBounds.west}|${fitBounds.maxZoom ?? ''}`;
    if (lastAppliedFitKeyRef.current === key) return;
    lastAppliedFitKeyRef.current = key;
    safeFitBounds(mapRef.current, latLngBoundsToMapLibre(fitBounds), {
      padding: fitBounds.padding ?? 50,
      maxZoom: fitBounds.maxZoom,
      duration: fitBounds.durationMs ?? 1000,
    });
  }, [
    mapReady,
    fitBounds,
    fitBounds?.fitKey,
    fitBounds?.north,
    fitBounds?.south,
    fitBounds?.east,
    fitBounds?.west,
    fitBounds?.maxZoom,
    fitBounds?.padding,
    fitBounds?.durationMs,
  ]);

  useEffect(() => {
    if (!mapRef.current || !mapReady || !zoomToLocation) return;
    mapRef.current.jumpTo({
      center: [zoomToLocation.lng, zoomToLocation.lat],
      zoom: zoomToLocation.zoom || 16,
    });
  }, [zoomToLocation?.lat, zoomToLocation?.lng, zoomToLocation?.zoom, zoomToLocation?.key, mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const dismissClusterTooltip = () => {
      const state = clusterTooltipRef.current;
      if (state.hideTimer) {
        clearTimeout(state.hideTimer);
        state.hideTimer = null;
      }
      hideClusterOverlayTooltip(state);
      if (state.hoveredEl) {
        restoreClusterMarker(state.hoveredEl);
        state.hoveredEl = null;
      }
      map.getContainer().querySelectorAll('.cluster-marker-raised').forEach((node) => {
        restoreClusterMarker(node as HTMLElement);
      });
      map.getContainer().querySelectorAll('.cluster-tooltip-active').forEach((node) => {
        node.classList.remove('cluster-tooltip-active');
      });
    };
    map.on('movestart', dismissClusterTooltip);
    map.on('zoomstart', dismissClusterTooltip);
    map.on('dragstart', dismissClusterTooltip);
    return () => {
      map.off('movestart', dismissClusterTooltip);
      map.off('zoomstart', dismissClusterTooltip);
      map.off('dragstart', dismissClusterTooltip);
    };
  }, [mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady || !mapAnchoredMarkers) return;
    const map = mapRef.current;

    const onLayerClick = (e: MapLayerMouseEvent) => {
      const key = e.features?.[0]?.properties?.mqKey;
      if (typeof key !== 'string') return;
      e.originalEvent.stopPropagation();
      anchoredMarkerHandlersRef.current.get(key)?.onClick?.();
    };

    const onLayerContextMenu = (e: MapLayerMouseEvent) => {
      const key = e.features?.[0]?.properties?.mqKey;
      if (typeof key !== 'string') return;
      const handler = anchoredMarkerHandlersRef.current.get(key)?.onContextMenu;
      if (!handler) return;
      e.preventDefault();
      e.originalEvent.stopPropagation();
      const coords = e.features?.[0]?.geometry;
      const lngLat =
        coords && coords.type === 'Point' && Array.isArray(coords.coordinates)
          ? { lng: coords.coordinates[0] as number, lat: coords.coordinates[1] as number }
          : { lat: e.lngLat.lat, lng: e.lngLat.lng };
      handler(lngLat.lat, lngLat.lng, {
        clientX: e.originalEvent.clientX,
        clientY: e.originalEvent.clientY,
      });
    };

    const onEnter = () => {
      map.getCanvas().style.cursor = 'pointer';
    };
    const onLeave = () => {
      map.getCanvas().style.cursor = '';
    };

    map.on('click', MQ_MAP_PIN_LAYER_ID, onLayerClick);
    map.on('contextmenu', MQ_MAP_PIN_LAYER_ID, onLayerContextMenu);
    map.on('mouseenter', MQ_MAP_PIN_LAYER_ID, onEnter);
    map.on('mouseleave', MQ_MAP_PIN_LAYER_ID, onLeave);

    return () => {
      map.off('click', MQ_MAP_PIN_LAYER_ID, onLayerClick);
      map.off('contextmenu', MQ_MAP_PIN_LAYER_ID, onLayerContextMenu);
      map.off('mouseenter', MQ_MAP_PIN_LAYER_ID, onEnter);
      map.off('mouseleave', MQ_MAP_PIN_LAYER_ID, onLeave);
      map.getCanvas().style.cursor = '';
    };
  }, [mapReady, mapAnchoredMarkers]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    const tooltipState = clusterTooltipRef.current;
    if (tooltipState.hideTimer) {
      clearTimeout(tooltipState.hideTimer);
      tooltipState.hideTimer = null;
    }
    dismissClusterHover(tooltipState);

    const sortedMarkers = [...safeMarkers].sort((a, b) => {
      const za = a.zIndexOffset ?? 500;
      const zb = b.zIndexOffset ?? 500;
      if (za !== zb) return za - zb;
      const typeOrder = { poi: 0, default: 1, home: 2 };
      return (typeOrder[a.type || 'default'] || 1) - (typeOrder[b.type || 'default'] || 1);
    });

    const renderMarkers: MapMarker[] = (() => {
      if (!clusterMarkers) return sortedMarkers;
      const radius = Math.max(24, Math.min(120, clusterRadiusPx));
      const z = map.getZoom();
      const fixed = sortedMarkers.filter((m) => m.clusterable === false);
      const clusterable = sortedMarkers.filter((m) => m.clusterable !== false);
      const buckets = new Map<string, { sumX: number; sumY: number; members: MapMarker[] }>();

      for (const m of clusterable) {
        const p = map.project([m.lng, m.lat]);
        const key = `${Math.floor(p.x / radius)}:${Math.floor(p.y / radius)}`;
        const b = buckets.get(key);
        if (b) {
          b.sumX += p.x;
          b.sumY += p.y;
          b.members.push(m);
        } else {
          buckets.set(key, { sumX: p.x, sumY: p.y, members: [m] });
        }
      }

      const out: MapMarker[] = [...fixed];
      for (const b of buckets.values()) {
        if (b.members.length === 1) {
          out.push(b.members[0]);
          continue;
        }
        const cx = b.sumX / b.members.length;
        const cy = b.sumY / b.members.length;
        const ll = map.unproject([cx, cy]);
        const pinColor = clusterPinColor || accentColor;
        const clusterLayout = clusterIcon
          ? { iconAnchor: undefined, ...clusterIcon(b.members.length) }
          : clusterPinMarkerLayout(b.members.length, pinColor);
        out.push({
          lat: ll.lat,
          lng: ll.lng,
          type: 'default',
          color: pinColor,
          label: `${b.members.length} events`,
          iconUrl: clusterLayout.iconUrl,
          iconCircular: false,
          iconSize: clusterLayout.iconSize,
          iconAnchor: clusterLayout.iconAnchor,
          zIndexOffset: 9500,
          clusterable: false,
          onClick: () => {
            let west = Infinity;
            let south = Infinity;
            let east = -Infinity;
            let north = -Infinity;
            for (const m of b.members) {
              west = Math.min(west, m.lng);
              south = Math.min(south, m.lat);
              east = Math.max(east, m.lng);
              north = Math.max(north, m.lat);
            }
            if (
              !safeFitBounds(
                map,
                [
                  [west, south],
                  [east, north],
                ],
                { padding: 50 },
              )
            ) {
              map.easeTo({ center: [ll.lng, ll.lat], zoom: Math.min(19, z + 2) });
            }
          },
        });
      }
      return out;
    })();

  const attachMarkerHandlers = (
    marker: MapMarker,
    el: HTMLDivElement,
    m: Marker,
    iconAnchor: [number, number],
    iconSize: [number, number],
  ) => {
    if (marker.clusterBreakdownTooltip && !marker.touchTooltipFirst) {
      el.addEventListener('mouseenter', () => {
        const state = clusterTooltipRef.current;
        if (state.hoveredEl && state.hoveredEl !== el) {
          restoreClusterMarker(state.hoveredEl);
        }
        state.hoveredEl = el;
        raiseClusterMarker(el);
        requestAnimationFrame(() => {
          if (clusterTooltipRef.current.hoveredEl !== el) return;
          showClusterOverlayTooltip(
            map,
            clusterTooltipRef.current,
            marker.clusterBreakdownTooltip!,
            marker.lat,
            marker.lng,
            iconAnchor,
            iconSize,
            el,
          );
        });
      });
      el.addEventListener('mouseleave', () => {
        const state = clusterTooltipRef.current;
        if (state.hoveredEl !== el) return;
        dismissClusterHover(state);
      });
    }

    if (marker.onClick) {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (marker.touchTooltipFirst) {
          if (el.classList.contains('cluster-tooltip-active')) {
            el.classList.remove('cluster-tooltip-active');
            dismissClusterHover(clusterTooltipRef.current);
            marker.onClick!();
          } else {
            map.getContainer().querySelectorAll('.cluster-tooltip-active').forEach((node) => {
              node.classList.remove('cluster-tooltip-active');
            });
            el.classList.add('cluster-tooltip-active');
            clusterTooltipRef.current.hoveredEl = el;
            raiseClusterMarker(el);
            if (marker.clusterBreakdownTooltip) {
              showClusterOverlayTooltip(
                map,
                clusterTooltipRef.current,
                marker.clusterBreakdownTooltip,
                marker.lat,
                marker.lng,
                iconAnchor,
                iconSize,
                el,
              );
            }
          }
          return;
        }
        dismissClusterHover(clusterTooltipRef.current);
        marker.onClick!();
      });
    }

    if (marker.onContextMenu) {
      el.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        marker.onContextMenu!(marker.lat, marker.lng, { clientX: e.clientX, clientY: e.clientY });
      });
    }

    if (marker.onDragEnd) {
      m.on('dragend', () => {
        const ll = m.getLngLat();
        marker.onDragEnd?.(ll.lat, ll.lng);
      });
    }
  };

    if (mapAnchoredMarkers && !clusterMarkers) {
      clearMarkers(htmlMarkersRef.current);
      htmlMarkersRef.current = [];

      const handlers = new Map<string, MapMarker>();
      const inputs: MapAnchoredMarkerInput[] = [];
      for (const marker of sortedMarkers) {
        if (
          marker.lat == null ||
          marker.lng == null ||
          !Number.isFinite(marker.lat) ||
          !Number.isFinite(marker.lng) ||
          !marker.iconUrl
        ) {
          continue;
        }
        const key = markerStableKey(marker);
        handlers.set(key, marker);
        const displayPx = marker.iconSize?.[0] ?? MAP_ANCHORED_WAYPOINT_ICON_PX;
        inputs.push({
          key,
          lat: marker.lat,
          lng: marker.lng,
          iconUrl: marker.iconUrl,
          iconOpacity: marker.iconOpacity,
          sortKey: marker.zIndexOffset,
          iconScale: displayPx / MAP_ANCHORED_WAYPOINT_ICON_PX,
        });
      }
      anchoredMarkerHandlersRef.current = handlers;

      let cancelled = false;
      void syncMapAnchoredMarkers(map, inputs).catch(() => {
        /* style may still be loading */
      });

      return () => {
        cancelled = true;
        void cancelled;
        clearMapAnchoredMarkers(map);
      };
    }

    clearMapAnchoredMarkers(map);

    if (!clusterMarkers) {
      const byKey = new Map<string, MapMarker>();
      for (const marker of renderMarkers) {
        if (
          marker.lat == null ||
          marker.lng == null ||
          !Number.isFinite(marker.lat) ||
          !Number.isFinite(marker.lng)
        ) {
          continue;
        }
        byKey.set(markerStableKey(marker), marker);
      }

      const kept: Marker[] = [];
      for (const mapMarker of htmlMarkersRef.current) {
        const el = mapMarker.getElement() as HTMLDivElement | undefined;
        const key = el?.dataset.mqMarkerKey;
        const spec = key ? byKey.get(key) : undefined;
        if (!el || !spec) {
          mapMarker.remove();
          continue;
        }
        const sig = markerPresentationSignature(spec);
        if (el.dataset.mqMarkerSig !== sig) {
          applyMarkerPresentation(el, spec);
          el.dataset.mqMarkerSig = sig;
        }
        mapMarker.setLngLat([spec.lng, spec.lat]);
        if (key) byKey.delete(key);
        kept.push(mapMarker);
      }
      htmlMarkersRef.current = kept;

      for (const [key, marker] of byKey) {
        const { el, iconAnchor } = createMarkerElement(marker, accentColor);
        el.dataset.mqMarkerKey = key;
        el.dataset.mqMarkerSig = markerPresentationSignature(marker);
        const m = addHtmlMarker(map, marker.lat, marker.lng, el, iconAnchor, !!marker.draggable);
        const iconSize = (marker.iconSize || [28, 28]) as [number, number];
        attachMarkerHandlers(marker, el, m, iconAnchor, iconSize);
        htmlMarkersRef.current.push(m);
      }
      return;
    }

    clearMarkers(htmlMarkersRef.current);

    for (const marker of renderMarkers) {
      if (
        marker.lat == null ||
        marker.lng == null ||
        !Number.isFinite(marker.lat) ||
        !Number.isFinite(marker.lng)
      ) {
        continue;
      }

      const { el, iconAnchor } = createMarkerElement(marker, accentColor);
      el.dataset.mqMarkerKey = markerStableKey(marker);
      el.dataset.mqMarkerSig = markerPresentationSignature(marker);
      const m = addHtmlMarker(map, marker.lat, marker.lng, el, iconAnchor, !!marker.draggable);
      const iconSize = (marker.iconSize || [28, 28]) as [number, number];
      attachMarkerHandlers(marker, el, m, iconAnchor, iconSize);
      htmlMarkersRef.current.push(m);
    }

  }, [
    safeMarkers,
    accentColor,
    mapReady,
    basemapEpoch,
    clusterMarkers,
    clusterPinColor,
    clusterIcon,
    clusterRadiusPx,
    mapAnchoredMarkers,
    clusterMarkers ? viewRevision : 0,
  ]);

  useEffect(() => {
    if (!mapRef.current || !mapReady || !clusterMarkers) return;
    const map = mapRef.current;
    let raf = 0;
    const bump = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setViewRevision((v) => v + 1));
    };
    map.on('moveend', bump);
    map.on('zoomend', bump);
    return () => {
      map.off('moveend', bump);
      map.off('zoomend', bump);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [mapReady, clusterMarkers]);

  const driverMarkerKeyRef = useRef('');
  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (!driverPosition) {
      driverMarkerRef.current?.remove();
      driverMarkerRef.current = null;
      driverMarkerKeyRef.current = '';
      return;
    }

    const key = `${accentColor}|${driverIcon}|${basemapEpoch}`;
    if (!driverMarkerRef.current || driverMarkerKeyRef.current !== key) {
      driverMarkerRef.current?.remove();
      const el = document.createElement('div');
      el.className = 'modern-marker';
      if (driverIcon === 'car') {
        el.innerHTML = `
          <div class="mq-driver-rot" style="width:34px;height:34px;will-change:transform;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.35));">
            <svg width="34" height="34" viewBox="0 0 24 24">
              <rect x="7" y="2.5" width="10" height="19" rx="3.6" fill="${accentColor}" stroke="white" stroke-width="1.6"/>
              <rect x="8.5" y="6.4" width="7" height="3.4" rx="1.2" fill="white" opacity="0.9"/>
              <rect x="8.5" y="15.6" width="7" height="2.6" rx="1" fill="white" opacity="0.55"/>
            </svg>
          </div>`;
        driverMarkerRef.current = addHtmlMarker(
          mapRef.current,
          driverPosition.lat,
          driverPosition.lng,
          el,
          [17, 17],
        );
      } else {
        el.innerHTML = `
          <div class="modern-marker-body" style="position: relative; width: 48px; height: 48px; display: flex; align-items: center; justify-content: center;">
            <div style="position:absolute;width:48px;height:48px;border-radius:50%;background:${accentColor}30;animation:driver-pulse 2s ease-in-out infinite;"></div>
            <div style="position:relative;width:36px;height:36px;border-radius:50%;background:linear-gradient(135deg, ${accentColor} 0%, #1e40af 100%);border:3px solid white;display:flex;align-items:center;justify-content:center;box-shadow:0 2px 8px rgba(0,0,0,0.3);">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"><path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2"/><circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/></svg>
            </div>
          </div>`;
        const tooltip = document.createElement('div');
        tooltip.className = 'marker-tooltip-popup';
        tooltip.innerHTML = markerTooltipHtml('Driver Location (Simulated)');
        el.appendChild(tooltip);
        driverMarkerRef.current = addHtmlMarker(
          mapRef.current,
          driverPosition.lat,
          driverPosition.lng,
          el,
          [24, 24],
        );
      }
      driverMarkerKeyRef.current = key;
    } else {
      driverMarkerRef.current.setLngLat([driverPosition.lng, driverPosition.lat]);
    }

    if (driverIcon === 'car' && typeof driverBearing === 'number') {
      const rot = driverMarkerRef.current
        .getElement()
        .querySelector('.mq-driver-rot') as HTMLElement | null;
      if (rot) rot.style.transform = `rotate(${driverBearing}deg)`;
    }
  }, [driverPosition, driverBearing, driverIcon, accentColor, mapReady, basemapEpoch]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    removeLayersAndSource(map, 'mq-circles-');
    if (!safeCircles.length) return;

    const features: GeoJSON.Feature[] = safeCircles
      .filter((c) => Number.isFinite(c.lat) && Number.isFinite(c.lng))
      .map((c, idx) => {
        const poly = circle([c.lng, c.lat], c.radius / 1000, { steps: 64, units: 'kilometers' });
        poly.properties = {
          idx,
          fill: c.color || accentColor,
          fillOpacity: c.fillOpacity ?? 0.15,
          stroke: c.color || accentColor,
          strokeOpacity: c.strokeOpacity ?? 0.5,
          strokeWeight: c.strokeWeight ?? 2,
        };
        return poly;
      });

    setGeoJsonSource(map, 'mq-circles-src', { type: 'FeatureCollection', features });
    if (!map.getLayer('mq-circles-fill')) {
      map.addLayer({
        id: 'mq-circles-fill',
        type: 'fill',
        source: 'mq-circles-src',
        paint: {
          'fill-color': ['get', 'fill'],
          'fill-opacity': ['get', 'fillOpacity'],
        },
      });
      map.addLayer({
        id: 'mq-circles-line',
        type: 'line',
        source: 'mq-circles-src',
        paint: {
          'line-color': ['get', 'stroke'],
          'line-opacity': ['get', 'strokeOpacity'],
          'line-width': ['case', ['<=', ['get', 'strokeWeight'], 0], 0, ['get', 'strokeWeight']],
        },
      });
    } else {
      map.setPaintProperty('mq-circles-fill', 'fill-color', ['get', 'fill']);
      map.setPaintProperty('mq-circles-fill', 'fill-opacity', ['get', 'fillOpacity']);
      map.setPaintProperty('mq-circles-line', 'line-opacity', ['get', 'strokeOpacity']);
      map.setPaintProperty('mq-circles-line', 'line-width', [
        'case',
        ['<=', ['get', 'strokeWeight'], 0],
        0,
        ['get', 'strokeWeight'],
      ]);
    }
  }, [safeCircles, accentColor, mapReady, basemapEpoch]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;

    const paintPolygons = () => {
      removeLayersAndSource(map, 'mq-polygons-');
      polygonClickRef.current = safePolygons;

      const features: GeoJSON.Feature[] = [];
      let west = Infinity;
      let south = Infinity;
      let east = -Infinity;
      let north = -Infinity;

      safePolygons.forEach((polygon, idx) => {
        const ring = polygon.coordinates.map((c) => [c.lng, c.lat] as GeoJSON.Position);
        if (ring.length < 3) return;
        if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
          ring.push(ring[0]);
        }
        for (const [lng, lat] of ring) {
          west = Math.min(west, lng);
          south = Math.min(south, lat);
          east = Math.max(east, lng);
          north = Math.max(north, lat);
        }
        features.push({
          type: 'Feature',
          properties: {
            idx,
            fill: polygon.color || accentColor,
            fillOpacity: polygon.fillOpacity ?? 0.2,
            stroke: polygon.color || accentColor,
            strokeWidth: polygon.strokeWidth ?? 2,
          },
          geometry: { type: 'Polygon', coordinates: [ring] },
        });
      });

      if (!features.length) {
        polygonAutoFitKeyRef.current = '';
        return;
      }

      if (!setGeoJsonSource(map, 'mq-polygons-src', { type: 'FeatureCollection', features })) {
        return;
      }

      if (!map.getLayer('mq-polygons-fill')) {
        try {
          map.addLayer({
            id: 'mq-polygons-fill',
            type: 'fill',
            source: 'mq-polygons-src',
            paint: {
              'fill-color': ['get', 'fill'],
              'fill-opacity': ['get', 'fillOpacity'],
            },
          });
          map.addLayer({
            id: 'mq-polygons-line',
            type: 'line',
            source: 'mq-polygons-src',
            paint: {
              'line-color': ['get', 'stroke'],
              'line-width': ['get', 'strokeWidth'],
              'line-opacity': 0.85,
            },
          });
          map.on('click', 'mq-polygons-fill', (e) => {
            const idx = e.features?.[0]?.properties?.idx;
            const poly = polygonClickRef.current[idx as number];
            if (poly?.onClick) poly.onClick(e.lngLat.lat, e.lngLat.lng);
          });
        } catch (err) {
          console.warn('[MapQuestMap] Failed to add polygon layers', err);
          return;
        }
      }

      try {
        moveLayerToTop(map, 'mq-polygons-fill');
        moveLayerToTop(map, 'mq-polygons-line');
      } catch {
        /* ignore */
      }

      if (!fitBounds && !skipPolygonFitBounds) {
        const key = `${safePolygons.length}|${south.toFixed(6)},${west.toFixed(6)},${north.toFixed(6)},${east.toFixed(6)}`;
        if (key !== polygonAutoFitKeyRef.current) {
          polygonAutoFitKeyRef.current = key;
          safeFitBounds(
            map,
            [
              [west, south],
              [east, north],
            ],
            { padding: 40 },
          );
        }
      }
    };

    if (map.isStyleLoaded()) {
      paintPolygons();
      return;
    }

    const onStyle = () => paintPolygons();
    map.once('style.load', onStyle);
    return () => {
      map.off('style.load', onStyle);
    };
  }, [safePolygons, accentColor, mapReady, basemapEpoch, skipPolygonFitBounds, fitBounds]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    polylineClickRef.current = safePolylines;

    const features: GeoJSON.Feature[] = safePolylines
      .filter((pl) => pl?.coords && pl.coords.length >= 2)
      .map((pl, idx) => ({
        type: 'Feature',
        properties: {
          idx,
          color: pl.color || '#F97316',
          weight: pl.weight ?? 6,
          opacity: pl.opacity ?? 0.9,
          dashed: pl.dashed ? 1 : 0,
        },
        geometry: {
          type: 'LineString',
          coordinates: pl.coords.map((c) => [c.lng, c.lat]),
        },
      }));

    if (!features.length) {
      // Only tear the layer down when it empties: updating the source in place
      // avoids a one-frame gap that flashed the route under the overlay.
      removeLayersAndSource(map, 'mq-polylines-');
      return;
    }

    setGeoJsonSource(map, 'mq-polylines-src', { type: 'FeatureCollection', features });
    if (!map.getLayer('mq-polylines-main')) {
      map.addLayer({
        id: 'mq-polylines-main',
        type: 'line',
        source: 'mq-polylines-src',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['get', 'weight'],
          'line-opacity': ['get', 'opacity'],
          'line-dasharray': ['case', ['==', ['get', 'dashed'], 1], ['literal', [10, 10]], ['literal', [1, 0]]],
        },
      });
      map.on('click', 'mq-polylines-main', (e) => {
        const idx = e.features?.[0]?.properties?.idx;
        const pl = polylineClickRef.current[idx as number];
        if (pl?.onClick) pl.onClick(e.lngLat.lat, e.lngLat.lng);
      });
    }
    // Keep overlays above a route line that may have been (re)drawn after them.
    moveLayerToTop(map, 'mq-polylines-main');
  }, [safePolylines, mapReady, basemapEpoch]);

  useEffect(() => {
    if (!mapReady || !showTraffic) return;
    console.warn('[MapQuestMap] Native MapQuest traffic overlay is not available with MapLibre; route styling only.');
  }, [showTraffic, mapReady]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    clearMarkers(truckMarkersRef.current);

    if (!showTruckRestrictions) return;

    const fetchRestrictions = async () => {
      const bounds = map.getBounds();
      const bbox = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;
      try {
        const response = await fetch(`/api/here?endpoint=truckrestrictions&bbox=${bbox}`);
        if (!response.ok) return;
        const data = await response.json();
        clearMarkers(truckMarkersRef.current);

        const restrictions = data.overlays || data.OVERLAY || [];
        for (const overlay of restrictions) {
          const shapes = overlay.SHAPE || overlay.shapes || [];
          const attrs = overlay.TRUCK_RESTRICTION || overlay.attributes || {};
          for (const shape of shapes) {
            let lat: number | undefined;
            let lng: number | undefined;
            if (shape.LAT !== undefined && shape.LON !== undefined) {
              lat = shape.LAT;
              lng = shape.LON;
            } else if (Array.isArray(shape) && shape.length >= 2) {
              lat = shape[0];
              lng = shape[1];
            } else if (shape.lat !== undefined && shape.lng !== undefined) {
              lat = shape.lat;
              lng = shape.lng;
            }
            if (lat === undefined || lng === undefined) continue;

            const labels: string[] = [];
            if (attrs.HEIGHT_RESTRICTION || attrs.height) {
              labels.push(`🚧 ${((attrs.HEIGHT_RESTRICTION || attrs.height) / 30.48).toFixed(1)} ft`);
            }
            if (attrs.WEIGHT_RESTRICTION || attrs.weight) {
              labels.push(`⚖️ ${((attrs.WEIGHT_RESTRICTION || attrs.weight) / 907.185).toFixed(1)} tons`);
            }
            if (attrs.LENGTH_RESTRICTION || attrs.length) {
              labels.push(`📏 ${((attrs.LENGTH_RESTRICTION || attrs.length) / 30.48).toFixed(0)} ft`);
            }
            if (attrs.WIDTH_RESTRICTION || attrs.width) {
              labels.push(`↔️ ${((attrs.WIDTH_RESTRICTION || attrs.width) / 30.48).toFixed(1)} ft`);
            }
            if (attrs.SINGLE_AXLE_WEIGHT || attrs.axleWeight) {
              labels.push(`🛞 ${((attrs.SINGLE_AXLE_WEIGHT || attrs.axleWeight) / 907.185).toFixed(1)}t/axle`);
            }
            if (attrs.NO_THROUGH_TRUCKS || attrs.noTrucks) labels.push('🚫 No Trucks');
            if (attrs.HAZMAT_RESTRICTION || attrs.hazmat) labels.push('☢️ No Hazmat');
            if (!labels.length) labels.push('⚠️ Restriction');

            const el = document.createElement('div');
            el.innerHTML = `<div style="background:linear-gradient(135deg,#F97316 0%,#EA580C 100%);color:white;padding:4px 8px;border-radius:6px;font-size:11px;font-weight:600;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,0.3);border:2px solid white;display:flex;flex-direction:column;align-items:center;gap:2px;transform:translate(-40px,-20px);">${labels.map((r) => `<span>${r}</span>`).join('')}</div>`;
            truckMarkersRef.current.push(
              new Marker({ element: el }).setLngLat([lng, lat]).addTo(map),
            );
          }
        }
      } catch (err) {
        console.error('[MapQuestMap] Error fetching truck restrictions:', err);
      }
    };

    fetchRestrictions();
    const onMoveEnd = () => {
      if (map.getZoom() >= 10) fetchRestrictions();
      else clearMarkers(truckMarkersRef.current);
    };
    map.on('moveend', onMoveEnd);
    return () => {
      map.off('moveend', onMoveEnd);
    };
  }, [showTruckRestrictions, mapReady, basemapEpoch]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;
    removeLayersAndSource(map, 'mq-highlight-');

    if (highlightedSegment === null || safeStops.length < 2) return;
    if (highlightedSegment < 0 || highlightedSegment >= safeStops.length - 1) return;

    // Precomputed multi-stop shape — polyline effect draws the stop-to-stop slice.
    const poly = routePolylineRef.current;
    if (poly && poly.length >= 2) {
      const sliced = slicePolylineBetweenStops(poly, safeStops, highlightedSegment);
      if (sliced.length >= 2) return;
    }

    const segmentStart = safeStops[highlightedSegment];
    const segmentEnd = safeStops[highlightedSegment + 1];

    const fetchSegmentRoute = async () => {
      try {
        const qs = new URLSearchParams({ endpoint: 'directions' });
        const response = await fetch(`/api/mapquest?${qs}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            locations: [
              `${segmentStart.lat},${segmentStart.lng}`,
              `${segmentEnd.lat},${segmentEnd.lng}`,
            ],
            options: { routeType: 'fastest', doReverseGeocode: false, generalize: 0 },
          }),
        });
        const data = await response.json();
        if (data.route?.shape?.shapePoints) {
          const points = data.route.shape.shapePoints;
          const coords: LatLngTuple[] = [];
          for (let i = 0; i < points.length; i += 2) coords.push([points[i], points[i + 1]]);
          drawRibbonRoute(map, 'mq-highlight-', coords, accentColor, 6, 1);
          safeFitBounds(map, coordsToBounds(coords), { padding: 80, maxZoom: 15 });
        }
      } catch (error) {
        console.error('Error fetching highlighted segment route:', error);
      }
    };

    fetchSegmentRoute();
  }, [highlightedSegment, safeStops, apiKey, mapReady, basemapEpoch, accentColor]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    if (transitSegments && transitSegments.length > 0) return;
    if (!routeStart || !routeEnd) return;

    const map = mapRef.current;
    if (!showRoute) {
      removeLayersAndSource(map, 'mq-route-api-');
      return;
    }

    const hasPrecomputedGeometry = () => {
      const poly = routePolylineRef.current;
      const segs = routeSegmentsRef.current;
      return (poly && poly.length >= 2) || (segs && segs.length > 0);
    };

    // Parent supplied full geometry (truck route, multi-stop shape, etc.) — skip car directions fetch.
    if (hasPrecomputedGeometry()) {
      removeLayersAndSource(map, 'mq-route-api-');
      return;
    }

    const abortController = new AbortController();
    const fetchRoute = async () => {
      try {
        const locations = [routeStart, ...(waypoints ?? []), routeEnd];
        const from = `${locations[0].lat},${locations[0].lng}`;
        const toParams = locations.slice(1).map((l) => `to=${l.lat},${l.lng}`).join('&');
        const url = `/api/mapquest?endpoint=directions&from=${from}&${toParams}&routeType=${routeType}&fullShape=true&useTraffic=true`;
        const res = await fetch(url, { signal: abortController.signal });
        const data = await res.json();
        if (abortController.signal.aborted) return;
        if (hasPrecomputedGeometry()) {
          removeLayersAndSource(map, 'mq-route-api-');
          return;
        }

        if (data?.route?.shape?.shapePoints) {
          const points = data.route.shape.shapePoints;
          const latLngs: LatLngTuple[] = [];
          const poly: { lat: number; lng: number }[] = [];
          for (let i = 0; i < points.length; i += 2) {
            latLngs.push([points[i], points[i + 1]]);
            poly.push({ lat: points[i], lng: points[i + 1] });
          }

          removeLayersAndSource(map, 'mq-route-api-');
          setApiRoutePolyline(poly);

          if (flowRibbonEnabled && data.route) {
            const trafficSegs = buildOfficialTrafficSegmentsFromMapQuestRoute(data.route);
            setDirectionsRibbonSegments(trafficSegs.length > 0 ? trafficSegs : []);
          } else {
            setDirectionsRibbonSegments([]);
          }

          if (!flowRibbonEnabled) {
            const isSegmentHighlighted = highlightedSegment !== null;
            const mainRouteColor = isSegmentHighlighted
              ? '#9CA3AF'
              : routeColor || accentColor || DEFAULT_ROUTE_BLUE;
            const mainRouteOpacity = isSegmentHighlighted ? 0.5 : 0.9;
            drawRibbonRoute(
              map,
              'mq-route-api-',
              latLngs,
              mainRouteColor,
              isSegmentHighlighted ? 4 : 5,
              mainRouteOpacity,
            );
          }

          if (highlightedSegment === null && !fitBounds && !suppressRouteAutoFit) {
            safeFitBounds(map, coordsToBounds(latLngs), { padding: 50 });
          }
        }
      } catch (err: unknown) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        console.error('Failed to fetch route:', err);
      }
    };

    fetchRoute();
    return () => abortController.abort();
  }, [
    showRoute,
    routeLocationKey,
    routeStart,
    routeEnd,
    waypoints,
    routeType,
    routeColor,
    accentColor,
    mapReady,
    basemapEpoch,
    transitSegments,
    highlightedSegment,
    fitBounds,
    routePolyline,
    routeSegments,
    flowRibbonEnabled,
    suppressRouteAutoFit,
  ]);

  useEffect(() => {
    if (!mapRef.current || !mapReady) return;
    const map = mapRef.current;

    if (!showRoute) {
      lastRouteDrawSigRef.current = '';
      clearAllRouteLayers(map);
      return;
    }

    const displayPolyline = resolvedRoutePolyline;
    let polylineFingerprint = displayPolyline?.length ?? 0;
    if (displayPolyline && displayPolyline.length > 0) {
      const step = Math.max(1, Math.floor(displayPolyline.length / 16));
      for (let i = 0; i < displayPolyline.length; i += step) {
        polylineFingerprint =
          (Math.imul(polylineFingerprint, 31) +
            Math.round(displayPolyline[i].lat * 1e4) +
            Math.round(displayPolyline[i].lng * 1e4)) |
          0;
      }
    }
    const routeLayerSignature = [
      showRoute ? 1 : 0,
      // A basemap swap (light/dark toggle) replaces the style and wipes our
      // layers, so the same route must redraw on the new epoch.
      basemapEpoch,
      activeRouteSegments?.map((s) => `${s.color}:${s.coords?.length ?? 0}`).join(';') ?? 'none',
      polylineFingerprint,
      transitSegments?.length ?? 0,
      highlightedSegment ?? 'n',
      flowRibbonLoading ? 1 : 0,
      animateRouteReveal ? 1 : 0,
    ].join('|');
    if (routeLayerSignature === lastRouteDrawSigRef.current) {
      return;
    }
    lastRouteDrawSigRef.current = routeLayerSignature;

    if (animateRouteReveal && displayPolyline && displayPolyline.length >= 2) {
      removeLayersAndSource(map, 'mq-route-api-');
      return;
    }

    const legCount = safeStops.length >= 2 ? safeStops.length - 1 : 0;
    const isLegHighlight =
      highlightedSegment !== null &&
      legCount > 0 &&
      highlightedSegment >= 0 &&
      highlightedSegment < legCount;
    const showSingleLeg =
      isLegHighlight && displayPolyline != null && displayPolyline.length >= 2;

    // Selected segment replaces the full route and follows the two stops, not shape indexes.
    if (isLegHighlight) {
      clearAllRouteLayers(map);
      removeLayersAndSource(map, 'mq-highlight-');
      if (showSingleLeg) {
        const pointsToDraw = slicePolylineBetweenStops(
          displayPolyline,
          safeStops,
          highlightedSegment!,
        );
        const latLngs = pointsToDraw
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
          .map((p) => [p.lat, p.lng] as LatLngTuple);
        if (latLngs.length >= 2) {
          drawSimpleRoutePolyline(map, latLngs, {
            showTraffic: false,
            routeColor: accentColor || routeColor,
            accentColor,
            onRouteLineClick,
            onRouteLineDrag,
            map,
          });
          if (!suppressRouteAutoFit && !fitBounds) {
            safeFitBounds(map, coordsToBounds(latLngs), { padding: 80, maxZoom: 15 });
          }
        }
      }
      return;
    }

    if (transitSegments && transitSegments.length > 0) {
      clearAllRouteLayers(map);
      const allLatLngs: LatLngTuple[] = [];
      const segmentColors: Record<string, string> = {
        pedestrian: '#6B7280',
        subway: '#8B5CF6',
        metro: '#8B5CF6',
        bus: '#F59E0B',
        train: '#3B82F6',
        rail: '#3B82F6',
        regionalTrain: '#3B82F6',
        intercityTrain: '#1D4ED8',
        highSpeedTrain: '#1D4ED8',
        lightRail: '#10B981',
        tram: '#10B981',
        ferry: '#0EA5E9',
        monorail: '#8B5CF6',
      };

      transitSegments.forEach((segment, i) => {
        if (segment.coords.length < 2) return;
        const latLngs = segment.coords.map((p) => [p.lat, p.lng] as LatLngTuple);
        allLatLngs.push(...latLngs);
        const segmentType = segment.type.toLowerCase();
        const color = segmentColors[segmentType] || routeColor || DEFAULT_ROUTE_BLUE;
        const isDotted = segmentType === 'pedestrian' || segmentType === 'subway';
        drawColoredLine(map, `mq-transit-${i}-`, latLngs, color, isDotted ? 4 : 5, 0.9, isDotted);
      });

      if (allLatLngs.length > 1 && !fitBounds) {
        safeFitBounds(map, coordsToBounds(allLatLngs), { padding: 50 });
      }
      return;
    }

    if (activeRouteSegments && activeRouteSegments.length > 0) {
      clearAllRouteLayers(map);
      const allLatLngs: LatLngTuple[] = [];
      activeRouteSegments.forEach((seg) => {
        seg.coords?.forEach((p) => allLatLngs.push([p.lat, p.lng]));
      });

      const ribbonLatLngs =
        displayPolyline && displayPolyline.length >= 2
          ? displayPolyline
              .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
              .map((p) => [p.lat, p.lng] as LatLngTuple)
          : allLatLngs;
      if (ribbonLatLngs.length >= 2) {
        drawRouteRibbonCasing(map, ribbonLatLngs, 7);
      }

      activeRouteSegments.forEach((seg, i) => {
        if (!seg.coords || seg.coords.length < 2) return;
        const latLngs = seg.coords.map((p) => [p.lat, p.lng] as LatLngTuple);
        drawColoredLine(map, `mq-route-seg-${i}-`, latLngs, seg.color, seg.weight ?? 6, seg.opacity ?? 0.95, false, {
          skipCasing: true,
          lineCap: 'butt',
        });
      });

      if (allLatLngs.length > 1 && !suppressRouteAutoFit && !fitBounds) {
        safeFitBounds(map, coordsToBounds(allLatLngs), { padding: 50 });
      }
      return;
    }

    if (displayPolyline && displayPolyline.length >= 2) {
      const awaitingFlowRibbon =
        flowRibbonEnabled &&
        !(routeSegments && routeSegments.length > 0) &&
        flowRibbonLoading &&
        !(activeRouteSegments && activeRouteSegments.length > 0);

      if (awaitingFlowRibbon) {
        clearAllRouteLayers(map);
        const latLngs = displayPolyline
          .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
          .map((p) => [p.lat, p.lng] as LatLngTuple);
        if (latLngs.length >= 2) {
          drawSimpleRoutePolyline(map, latLngs, {
            showTraffic: false,
            routeColor: MQ_TRAFFIC_FLOW_COLORS.green,
            accentColor: MQ_TRAFFIC_FLOW_COLORS.green,
          });
        }
        return;
      }

      clearAllRouteLayers(map);
      removeLayersAndSource(map, 'mq-highlight-');

      const legCount = safeStops.length >= 2 ? safeStops.length - 1 : 0;
      const isLegHighlight =
        highlightedSegment !== null &&
        legCount > 0 &&
        highlightedSegment >= 0 &&
        highlightedSegment < legCount;
      const showSingleLeg = isLegHighlight;

      if (isLegHighlight && (!displayPolyline || displayPolyline.length < 2)) {
        clearAllRouteLayers(map);
        return;
      }

      const pointsToDraw = showSingleLeg
        ? slicePolylineBetweenStops(displayPolyline, safeStops, highlightedSegment!)
        : displayPolyline;

      const latLngs = pointsToDraw
        .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng))
        .map((p) => [p.lat, p.lng] as LatLngTuple);
      if (latLngs.length >= 2) {
        try {
          drawSimpleRoutePolyline(map, latLngs, {
            showTraffic: showSingleLeg ? false : showTraffic,
            routeColor: showSingleLeg ? accentColor || routeColor : routeColor,
            accentColor,
            onRouteLineClick,
            onRouteLineDrag,
            map,
          });

          if (!suppressRouteAutoFit && !fitBounds) {
            safeFitBounds(map, coordsToBounds(latLngs), {
              padding: showSingleLeg ? 80 : 50,
              maxZoom: showSingleLeg ? 15 : undefined,
            });
          }
        } catch (error) {
          console.error('[MapQuestMap] failed drawing route polyline:', error);
        }
      }
      return;
    }

    clearAllRouteLayers(map);
  }, [
    resolvedRoutePolyline,
    routeLegIndexes,
    activeRouteSegments,
    transitSegments,
    routeColor,
    accentColor,
    showRoute,
    showTraffic,
    routeStart,
    routeEnd,
    mapReady,
    basemapEpoch,
    onRouteLineClick,
    onRouteLineDrag,
    animateRouteReveal,
    suppressRouteAutoFit,
    fitBounds,
    highlightedSegment,
    safeStops.length,
    flowRibbonEnabled,
    flowRibbonLoading,
    routeSegments,
  ]);

  useEffect(() => {
    if (!animateRouteReveal || !mapReady || !mapRef.current) return;
    const revealPoly = resolvedRoutePolyline;
    if (!showRoute || !revealPoly || revealPoly.length < 2) {
      if (animateRouteReveal && showRoute) onRouteRevealComplete?.();
      return;
    }
    if (transitSegments?.length || activeRouteSegments?.length) return;

    const map = mapRef.current;
    clearAllRouteLayers(map);
    const fullLatLngs = revealPoly.map((p) => [p.lat, p.lng] as LatLngTuple);
    const durationMs = routeRevealDurationMs;
    const pauseLinearAt = 0.38 + Math.random() * 0.12;
    const pauseMs = jitter(275, 0.35);

    let raf = 0;
    let startTs = 0;
    let cancelled = false;

    const drawFrame = (fraction: number) => {
      clearRouteLayers(map);
      const partial = trimPolylineByFraction(fullLatLngs, fraction);
      if (partial.length >= 2) {
        drawSimpleRoutePolyline(map, partial, {
          showTraffic,
          routeColor,
          accentColor,
          interactive: false,
        });
      }
    };

    const finish = () => {
      if (cancelled) return;
      clearRouteLayers(map);
      drawSimpleRoutePolyline(map, fullLatLngs, {
        showTraffic,
        routeColor,
        accentColor,
        onRouteLineClick,
        onRouteLineDrag,
        map,
      });
      if (!suppressRouteAutoFit && !fitBounds) {
        safeFitBounds(map, coordsToBounds(fullLatLngs), { padding: 50 });
      }
      onRouteRevealComplete?.();
    };

    const tick = (ts: number) => {
      if (cancelled) return;
      if (!startTs) startTs = ts;
      const elapsed = ts - startTs;
      const linear = computeLinearProgressWithPause(elapsed, durationMs, pauseLinearAt, pauseMs);
      drawFrame(easeInOutCubic(linear));
      if (linear < 1) raf = requestAnimationFrame(tick);
      else finish();
    };

    raf = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
    };
  }, [
    animateRouteReveal,
    resolvedRoutePolyline,
    routeRevealDurationMs,
    mapReady,
    basemapEpoch,
    showRoute,
    showTraffic,
    routeColor,
    accentColor,
    activeRouteSegments,
    transitSegments,
    onRouteLineClick,
    onRouteLineDrag,
    suppressRouteAutoFit,
    fitBounds,
    onRouteRevealComplete,
  ]);

  const containerClass = [
    'mapquest-map',
    className,
    tilesRaggedReveal ? 'mq-tiles-ragged-reveal' : '',
    clipMapChrome ? '' : 'mapquest-map--chrome-visible',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      ref={containerRef}
      className={containerClass}
      style={{
        width: '100%',
        height,
        borderRadius: 'inherit',
        overflow: clipMapChrome ? 'hidden' : 'visible',
        background: darkMode ? '#1a1a2e' : '#e8eaed',
      }}
    />
  );
}
