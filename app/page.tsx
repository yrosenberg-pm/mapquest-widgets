// app/page.tsx
'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Suspense, type CSSProperties } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Settings, X, Check, Copy, Sun, Moon, Palette, Type, Square, Building2, Code, Link2, Loader2, Menu, ChevronDown, ChevronLeft, ChevronRight, Navigation, Route, Waypoints, Truck, AlertTriangle, CloudSun, Clock, MapPin, Package, ShoppingBag, BatteryCharging, Bike, Coffee, Train, ParkingCircle, Hammer, HardHat, BookOpen, LandPlot, DollarSign, House, Search, Combine, Hexagon, Paintbrush, Network, ScanEye, Store, RotateCcw, LucideIcon } from 'lucide-react';
import { GalleryChromeProvider } from '@/lib/gallery/GalleryChromeContext';
import { customRouteGalleryWaypoints } from '@/lib/gallery/customRouteGalleryDemo';
import {
  StarbucksFinder,
  CoffeeShopFinder,
  CitiBikeFinder,
  DirectionsEmbed,

  NeighborhoodScore,
  MultiStopPlanner,
  ListingTourPlanner,
  DeliveryETA,
  InstacartDeliveryETA,
  NHLArenaExplorer,
  HereIsolineWidget,
  HereClusterRouteDemo,
  IsolineOverlapWidget,
  TruckRouting,
  TruckRoutePlanner,
  RouteWeatherAlerts,
  CheckoutFlowWidget,
  EVChargingPlanner,
  LiveTrafficWidget,
  CustomRouteWidget,
  PublicTransitDepartures,
  ParkingFinder,
  ConstructionHeatmap,
  ContractorFinder,
  MultiZoneCoverage,
  PropertyIntelligence,
  NeighborhoodProfile,
  ComparableSalesMap,
  MapillaryStreetViewShowcase,
  MapStylesWidget,
} from '@/components/widgets';
import { encodeEmbedConfig } from '@/components/widgets/CustomRouteWidget';
import TruckRoutePlannerApiPanel from '@/components/gallery/TruckRoutePlannerApiPanel';
import MapStylesGetStylePanel from '@/components/gallery/MapStylesGetStylePanel';
import {
  type MapStyleConfigEntry,
  isMapStyleBasemapDark,
} from '@/lib/mapStyles/config';
import { useMapStylesFlyoverBridge } from '@/lib/mapStyles/useMapStylesFlyoverBridge';
import { ZONAR_BRAND, type TruckRouteTraceState } from '@/lib/truckRoutePlannerTrace';
import { streetViewShellMaxWidthClass } from '@/lib/streetViewLayout';
import { streetViewBorderRadius } from '@/lib/streetViewRadius';
import { DEMO_REGIONS, DEFAULT_DEMO_REGION_ID, getDemoRegion, REGION_LOCKED_WIDGETS } from '@/lib/demo/demoRegions';
import { searchCountryCodesForRegion } from '@/lib/demo/searchCountryBias';
import { getWidgetLocationProps } from '@/lib/demo/widgetLocationProps';
import type { DemoMapProps } from '@/lib/demo/mapDefaults';
import { setSearchContext } from '@/lib/mapquest';
import { getGalleryMapApiKey } from '@/lib/galleryMapApiKey';
import { prefetchMapQuestVectorStyles } from '@/lib/mapquestVectorPrefetch';
import {
  GalleryMapBasemapProvider,
  type GalleryMapBasemap,
} from '@/lib/gallery/mapBasemapContext';

const PUBLIC_MAPQUEST_KEY = process.env.NEXT_PUBLIC_MAPQUEST_API_KEY || '';
/** Gallery map tiles/styles: server key via proxy when enabled (not exposed in Network). */
const GALLERY_MAP_API_KEY = getGalleryMapApiKey();
const API_KEY = PUBLIC_MAPQUEST_KEY;

/** Zonar co-branding is scoped to the truck route planner widget only. */
function isZonarCompanyLogo(logo: string): boolean {
  return logo.includes('zonar-logo');
}

type WidgetId =
  | 'nhl'
  | 'starbucks'
  | 'coffee-shop'
  | 'citibike'
  | 'directions'
  | 'truck'
  | 'truck-route-planner'

  | 'neighborhood'
  | 'multistop'
  | 'listing-tour'
  | 'delivery'
  | 'instacart'
  | 'route-weather'
  | 'isoline'
  | 'isoline-overlap'
  | 'here-cluster-route'
  | 'checkout'
  | 'ev-charging'
  | 'traffic'
  | 'custom-route'
  | 'transit'
  | 'parking'
  | 'construction'
  | 'contractor-finder'
  | 'zone-coverage'
  | 'property-intel'
  | 'neighborhood-profile'
  | 'comp-sales'
  | 'streetview-showcase'
  | 'map-styles';

const BRANDED_IDS: ReadonlySet<WidgetId> = new Set(['nhl', 'starbucks', 'instacart', 'citibike', 'truck-route-planner']);
const INTERNAL_IDS: ReadonlySet<WidgetId> = new Set(['construction', 'contractor-finder', 'property-intel', 'neighborhood-profile', 'comp-sales', 'nhl', 'starbucks', 'instacart', 'citibike', 'truck-route-planner']);

/** Hidden from gallery sidebar/search; embed and `/[widget]` routes unchanged. */
const GALLERY_HIDDEN_IDS: ReadonlySet<WidgetId> = new Set(['streetview-showcase']);

function isWidgetListedInGallery(id: WidgetId, showInternal: boolean) {
  if (GALLERY_HIDDEN_IDS.has(id)) return false;
  return !INTERNAL_IDS.has(id) || showInternal;
}

type GallerySection = 'routing' | 'traffic-weather' | 'places-search' | 'delivery-commerce' | 'visualization';

const GALLERY_SECTION_ORDER: GallerySection[] = [
  'routing',
  'traffic-weather',
  'places-search',
  'delivery-commerce',
  'visualization',
];

const WIDGETS: { id: WidgetId; name: string; description: string; section: GallerySection; isCustom?: boolean; menuIcon?: string; menuLucide?: LucideIcon }[] = [
  { id: 'directions' as WidgetId, name: 'Directions Embed', description: 'Turn-by-turn directions between locations', section: 'routing', menuLucide: Navigation },
  { id: 'custom-route' as WidgetId, name: 'Custom Route', description: 'Build & embed forced waypoint routes', section: 'routing', menuLucide: Waypoints },
  { id: 'multistop' as WidgetId, name: 'Multi-Stop Planner', description: 'Optimize routes with multiple destinations', section: 'routing', menuLucide: Route },
  { id: 'listing-tour' as WidgetId, name: 'Listing Tour Planner', description: 'Multi-day open house routing for listing agents', section: 'routing', menuLucide: House },
  { id: 'truck' as WidgetId, name: 'Truck Safe Routing', description: 'Commercial vehicle route planning with restrictions', section: 'routing', menuLucide: Truck },
  { id: 'truck-route-planner' as WidgetId, name: 'Zonar Route Planner', description: 'School-bus truck routing demo for Zonar × MapQuest', section: 'routing', isCustom: true, menuIcon: '/brand/zonar-logo.png?v=5' },
  { id: 'transit' as WidgetId, name: 'Public Transit Departures', description: 'Real-time station boards & departure times', section: 'routing', menuLucide: Train },
  { id: 'isoline' as WidgetId, name: 'Reachable Area', description: 'How far you can get in a set time', section: 'routing', menuLucide: Clock },
  { id: 'isoline-overlap' as WidgetId, name: 'Area Overlap', description: 'Where travel-time areas from multiple places meet', section: 'routing', menuLucide: Combine },
  { id: 'traffic' as WidgetId, name: 'Live Traffic', description: 'Real-time incidents and congestion', section: 'traffic-weather', menuLucide: AlertTriangle },
  { id: 'route-weather' as WidgetId, name: 'Route Weather Alerts', description: 'Forecast + severe alerts along a route', section: 'traffic-weather', menuLucide: CloudSun },
  { id: 'neighborhood' as WidgetId, name: 'Neighborhood Score', description: 'Walk score-style area analysis', section: 'places-search', menuLucide: MapPin },
  { id: 'parking' as WidgetId, name: 'Parking Finder', description: 'Find on-street and off-street parking near a destination', section: 'places-search', menuLucide: ParkingCircle },
  { id: 'coffee-shop' as WidgetId, name: 'Coffee Shop Finder', description: 'Find nearby coffee shops on a map', section: 'places-search', menuLucide: Store },
  { id: 'starbucks' as WidgetId, name: 'Starbucks Finder', description: 'Find nearby Starbucks locations', section: 'places-search', menuLucide: Coffee },
  { id: 'citibike' as WidgetId, name: 'Citi Bike Finder', description: 'Find available bikes and docking stations', section: 'places-search', menuIcon: '/brand/citibike-logo.svg' },
  { id: 'contractor-finder' as WidgetId, name: 'Contractor Finder', description: 'Find contractors by specialty with coverage maps', section: 'places-search', menuLucide: HardHat },
  { id: 'construction' as WidgetId, name: 'Construction Heatmap', description: 'Building permit activity heat map powered by Shovels.ai', section: 'places-search', menuLucide: Hammer },
  { id: 'property-intel' as WidgetId, name: 'Property Intelligence', description: 'Property data, valuations & AVM heat map powered by ATTOM', section: 'places-search', menuLucide: LandPlot },
  { id: 'neighborhood-profile' as WidgetId, name: 'Neighborhood Profile', description: 'Demographics, housing, amenities & walkability powered by ATTOM', section: 'places-search', menuLucide: Building2 },
  { id: 'comp-sales' as WidgetId, name: 'Comparable Sales', description: 'Recent sales near a property, color-coded on a map', section: 'places-search', menuLucide: DollarSign },
  { id: 'zone-coverage' as WidgetId, name: 'Coverage Zone Builder', description: 'Multi-zone boundary visualization tool', section: 'places-search', menuLucide: Hexagon },
  { id: 'nhl' as WidgetId, name: 'NHL Arena Explorer', description: 'Explore all 32 NHL arenas with nearby amenities', section: 'places-search', isCustom: true, menuIcon: '/brand/nhl-shield.svg' },
  { id: 'delivery' as WidgetId, name: 'Delivery ETA', description: 'Real-time delivery tracking and estimates', section: 'delivery-commerce', menuLucide: Package },
  { id: 'instacart' as WidgetId, name: 'Instacart Delivery', description: 'Grocery delivery tracking with Instacart branding', section: 'delivery-commerce', menuIcon: '/brand/instacart-carrot.svg' },
  { id: 'checkout' as WidgetId, name: 'Checkout Flow', description: 'Checkout demo with address validation + delivery map', section: 'delivery-commerce', menuLucide: ShoppingBag },
  { id: 'ev-charging' as WidgetId, name: 'EV Charging', description: 'Tesla-like trip planning with chargers + range checks', section: 'delivery-commerce', menuLucide: BatteryCharging },
  { id: 'map-styles' as WidgetId, name: 'Map Styles', description: 'Switch between MapQuest vector, satellite, and custom basemap styles on a live map', section: 'visualization', menuLucide: Paintbrush },
  { id: 'streetview-showcase' as WidgetId, name: 'Street View', description: 'Street View Image Widget', section: 'visualization', menuLucide: ScanEye },
  { id: 'here-cluster-route' as WidgetId, name: 'Cluster & Route Demo', description: 'Marker clustering with multi-stop routing', section: 'visualization', menuLucide: Network },
];

const SECTION_LABELS: Record<GallerySection, string> = {
  routing: 'Routing',
  'traffic-weather': 'Traffic & Weather',
  'places-search': 'Places & Search',
  'delivery-commerce': 'Delivery & Commerce',
  visualization: 'Visualization',
};

/** Gap between widget frame bottom and dimension label (px). */
const GALLERY_DIMENSION_GAP_PX = 10;

const PARTNER_WIDGET_IDS: ReadonlySet<WidgetId> = new Set([
  'nhl',
  'starbucks',
  'instacart',
  'citibike',
  'truck-route-planner',
]);

const ACCENT_COLORS = [
  { name: 'Blue', value: '#2563eb' },
  { name: 'Green', value: '#16a34a' },
  { name: 'Purple', value: '#9333ea' },
  { name: 'Orange', value: '#ea580c' },
  { name: 'Pink', value: '#db2777' },
  { name: 'Teal', value: '#0d9488' },
];

const FONT_OPTIONS = [
  { name: 'System', value: 'system-ui, -apple-system, sans-serif' },
  { name: 'Inter', value: 'Inter, sans-serif' },
  { name: 'Roboto', value: 'Roboto, sans-serif' },
  { name: 'Open Sans', value: '"Open Sans", sans-serif' },
  { name: 'Poppins', value: 'Poppins, sans-serif' },
];

const RADIUS_OPTIONS = [
  { name: 'None', value: '0' },
  { name: 'Small', value: '0.375rem' },
  { name: 'Medium', value: '0.5rem' },
  { name: 'Large', value: '0.75rem' },
  { name: 'XL', value: '1rem' },
  { name: 'Prism', value: '16px' },
];

type WidgetMenuEntry = (typeof WIDGETS)[number];

function WidgetMenuIcon({
  widget,
  isActive,
  accentColor,
  isBranded,
  variant = 'list',
}: {
  widget: Pick<WidgetMenuEntry, 'menuIcon' | 'menuLucide'>;
  isActive: boolean;
  accentColor: string;
  isBranded: boolean;
  variant?: 'list' | 'rail';
}) {
  const lucideClass = variant === 'rail' ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const imgClass = variant === 'rail' ? 'w-4 h-4' : 'w-5 h-5';
  const lucideColor = isActive ? accentColor : variant === 'rail' ? '#6b7280' : '#9ca3af';

  if (widget.menuIcon && widget.menuLucide) {
    const Lucide = widget.menuLucide;
    return (
      <span className={`flex items-center flex-shrink-0 ${variant === 'rail' ? 'gap-0.5' : 'gap-1.5'}`}>
        <Lucide className={`${lucideClass} flex-shrink-0`} style={{ color: lucideColor }} />
        <img src={widget.menuIcon} alt="" className={`${imgClass} object-contain flex-shrink-0`} />
      </span>
    );
  }
  if (widget.menuIcon) {
    return <img src={widget.menuIcon} alt="" className={`${imgClass} flex-shrink-0 object-contain`} />;
  }
  if (widget.menuLucide) {
    const Lucide = widget.menuLucide;
    return (
      <Lucide
        className={`${variant === 'rail' ? 'w-[18px] h-[18px]' : lucideClass} flex-shrink-0`}
        style={{ color: lucideColor }}
      />
    );
  }
  return (
    <div
      className="w-2.5 h-2.5 rounded-full flex-shrink-0"
      style={{ backgroundColor: isActive ? (isBranded ? '#f97316' : accentColor) : '#d1d5db' }}
    />
  );
}

function HomeContent() {
  const searchParams = useSearchParams();
  
  // Check for embed mode and widget from URL
  const embedMode = searchParams.get('embed') === 'true';
  const urlWidget = searchParams.get('widget') as WidgetId | null;
  
  const [activeWidget, setActiveWidget] = useState<WidgetId>('nhl');
  const [showSettings, setShowSettings] = useState(false);
  const [settingsTab, setSettingsTab] = useState('theme');
  const [copied, setCopied] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  const [sidebarMobileOpen, setSidebarMobileOpen] = useState(false);
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [widgetSearch, setWidgetSearch] = useState('');
  const [collapsedSections, setCollapsedSections] = useState<Record<GallerySection, boolean>>(() =>
    Object.fromEntries(GALLERY_SECTION_ORDER.map((s) => [s, false])) as Record<GallerySection, boolean>,
  );
  const [iconTooltip, setIconTooltip] = useState<{ name: string; description?: string; top: number; left: number } | null>(null);
  const [widgetRenderedSize, setWidgetRenderedSize] = useState<{ width: number; height: number } | null>(null);
  const [galleryDemoResetKey, setGalleryDemoResetKey] = useState(0);

  const widgetMeasureRef = useRef<HTMLDivElement | null>(null);
  const gallerySearchRef = useRef<HTMLInputElement | null>(null);

  // Customization state
  const [darkMode, setDarkMode] = useState(false);
  const [galleryMapBasemap, setGalleryMapBasemap] = useState<GalleryMapBasemap>('map');
  const [accentColor, setAccentColor] = useState('#2563eb');
  const [customColor, setCustomColor] = useState('#2563eb');
  const [fontFamily, setFontFamily] = useState('system-ui, -apple-system, sans-serif');
  /* Default matches --widget-radius (16px) so widgets align with prism-widget unless Shape is changed. */
  const [borderRadius, setBorderRadius] = useState('16px');
  const [brandingMode, setBrandingMode] = useState<'mapquest' | 'cobranded' | 'whitelabel'>('mapquest');
  const [companyName, setCompanyName] = useState('');
  const [companyLogo, setCompanyLogo] = useState('');
  const [demoRegionId, setDemoRegionId] = useState(DEFAULT_DEMO_REGION_ID);
  const [showInternal, setShowInternal] = useState(false);
  const [internalPassInput, setInternalPassInput] = useState('');
  const [internalPassError, setInternalPassError] = useState(false);

  // Custom Route: keep the latest builder config so the Customize → Embed Code tab can generate a real embed.
  const [customRouteConfig, setCustomRouteConfig] = useState<any>(null);
  const [truckRouteTrace, setTruckRouteTrace] = useState<TruckRouteTraceState>({
    loading: false,
    result: null,
    error: null,
  });
  const [mapStylesSelection, setMapStylesSelection] = useState<MapStyleConfigEntry | null>(null);
  const handleMapStyleSelection = useCallback((entry: MapStyleConfigEntry) => {
    setMapStylesSelection(entry);
  }, []);

  const mapStylesFlyover = useMapStylesFlyoverBridge();

  // Load preferences from localStorage on mount
  useEffect(() => {
    try {
      const savedPrefs = localStorage.getItem('widgetPreferences');
      if (savedPrefs) {
        const prefs = JSON.parse(savedPrefs);
        if (prefs.darkMode !== undefined) setDarkMode(prefs.darkMode);
        const basemap = prefs.galleryMapBasemap;
        if (basemap === 'map' || basemap === 'dark' || basemap === 'satellite' || basemap === 'hybrid') {
          setGalleryMapBasemap(basemap);
        }
        if (prefs.fontFamily) setFontFamily(prefs.fontFamily);
        if (prefs.borderRadius) setBorderRadius(prefs.borderRadius);
        if (prefs.brandingMode) {
          const logo = typeof prefs.companyLogo === 'string' ? prefs.companyLogo : '';
          setBrandingMode(isZonarCompanyLogo(logo) ? 'mapquest' : prefs.brandingMode);
        }
        if (prefs.companyName) setCompanyName(prefs.companyName);
        if (prefs.companyLogo && !isZonarCompanyLogo(prefs.companyLogo)) {
          setCompanyLogo(prefs.companyLogo);
        }
        if (prefs.accentColor && prefs.accentColor !== ZONAR_BRAND.accentColor) {
          setAccentColor(prefs.accentColor);
        }
        if (prefs.customColor && prefs.customColor !== ZONAR_BRAND.accentColor) {
          setCustomColor(prefs.customColor);
        }
        if (prefs.sidebarHidden !== undefined) setSidebarHidden(!!prefs.sidebarHidden);
        if (prefs.demoRegionId && DEMO_REGIONS.some((r) => r.id === prefs.demoRegionId)) {
          setDemoRegionId(prefs.demoRegionId);
        }
        // Only use saved widget if no URL parameter
        if (
          !urlWidget &&
          prefs.activeWidget &&
          isWidgetListedInGallery(prefs.activeWidget, localStorage.getItem('mq_internal_unlocked') === '1')
        ) {
          setActiveWidget(prefs.activeWidget);
        }
      }
    } catch (e) {
      console.error('Failed to load preferences:', e);
    }
    if (localStorage.getItem('mq_internal_unlocked') === '1') {
      setShowInternal(true);
    }
    setPrefsLoaded(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    prefetchMapQuestVectorStyles(GALLERY_MAP_API_KEY);
  }, []);

  // MapLibre may not repaint basemap tiles while the customize modal hid the preview.
  useEffect(() => {
    if (showSettings && settingsTab === 'theme') return;
    const id = window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => window.cancelAnimationFrame(id);
  }, [galleryMapBasemap, showSettings, settingsTab]);

  // Set widget from URL parameter (takes priority)
  useEffect(() => {
    if (urlWidget && WIDGETS.some((w) => w.id === urlWidget)) {
      setActiveWidget(urlWidget);
    }
  }, [urlWidget]);

  useEffect(() => {
    if (urlWidget && GALLERY_HIDDEN_IDS.has(urlWidget)) return;
    if (!isWidgetListedInGallery(activeWidget, showInternal)) {
      setActiveWidget('directions');
    }
  }, [activeWidget, showInternal, urlWidget]);

  // Save preferences to localStorage when they change
  useEffect(() => {
    if (!prefsLoaded) return; // Don't save until initial load is complete
    try {
      const zonarScopedToTruckRoute =
        activeWidget === 'truck-route-planner' &&
        (isZonarCompanyLogo(companyLogo) ||
          accentColor === ZONAR_BRAND.accentColor ||
          borderRadius === ZONAR_BRAND.borderRadius);
      const prefs = {
        darkMode,
        galleryMapBasemap,
        accentColor: zonarScopedToTruckRoute && accentColor === ZONAR_BRAND.accentColor ? '#2563eb' : accentColor,
        customColor: zonarScopedToTruckRoute && customColor === ZONAR_BRAND.accentColor ? '#2563eb' : customColor,
        fontFamily,
        borderRadius: zonarScopedToTruckRoute && borderRadius === ZONAR_BRAND.borderRadius ? '16px' : borderRadius,
        brandingMode: zonarScopedToTruckRoute && isZonarCompanyLogo(companyLogo) ? 'mapquest' : brandingMode,
        companyName: zonarScopedToTruckRoute ? '' : companyName,
        companyLogo: zonarScopedToTruckRoute && isZonarCompanyLogo(companyLogo) ? '' : companyLogo,
        demoRegionId,
        activeWidget,
        sidebarHidden,
      };
      localStorage.setItem('widgetPreferences', JSON.stringify(prefs));
    } catch (e) {
      console.error('Failed to save preferences:', e);
    }
  }, [prefsLoaded, darkMode, galleryMapBasemap, accentColor, customColor, fontFamily, borderRadius, brandingMode, companyName, companyLogo, demoRegionId, activeWidget, sidebarHidden]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (!sidebarHidden) {
          gallerySearchRef.current?.focus();
        } else {
          setSidebarHidden(false);
          window.requestAnimationFrame(() => gallerySearchRef.current?.focus());
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sidebarHidden]);

  useEffect(() => {
    const recompute = () => {
      const measured = widgetMeasureRef.current;
      if (!measured) return;

      const layoutWidth = measured.offsetWidth;
      const layoutHeight = measured.offsetHeight;
      if (layoutWidth > 0 && layoutHeight > 0) {
        setWidgetRenderedSize({ width: layoutWidth, height: layoutHeight });
      }
    };

    const raf = window.requestAnimationFrame(recompute);
    window.addEventListener('resize', recompute);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recompute) : null;
    if (ro && widgetMeasureRef.current) ro.observe(widgetMeasureRef.current);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', recompute);
      ro?.disconnect();
    };
  }, [
    activeWidget,
    sidebarHidden,
    darkMode,
    accentColor,
    fontFamily,
    borderRadius,
    brandingMode,
    companyName,
    companyLogo,
    galleryDemoResetKey,
  ]);

  useEffect(() => {
    const id = window.requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
    return () => window.cancelAnimationFrame(id);
  }, [activeWidget, galleryDemoResetKey]);

  const handleWidgetSelect = (widgetId: WidgetId) => {
    if (activeWidget === 'truck-route-planner' && widgetId !== 'truck-route-planner') {
      setBrandingMode('mapquest');
      setCompanyName('');
      if (isZonarCompanyLogo(companyLogo)) setCompanyLogo('');
      if (accentColor === ZONAR_BRAND.accentColor) {
        setAccentColor('#2563eb');
        setCustomColor('#2563eb');
      }
      if (borderRadius === ZONAR_BRAND.borderRadius) setBorderRadius('16px');
    }
    setActiveWidget(widgetId);
    setSidebarMobileOpen(false);
    if (widgetId === 'truck-route-planner') {
      setTruckRouteTrace({ loading: false, result: null, error: null });
    }
  };

  const toggleSidebarHidden = () => {
    setSidebarHidden((v) => !v);
    setSidebarMobileOpen(false);
  };

  const renderSidebarSections = (opts: { collapsedRail: boolean; onSelect?: () => void }) => {
    const sectionMuted = darkMode ? 'text-gray-500 group-hover:text-gray-300' : 'text-gray-400 group-hover:text-gray-600';
    const sectionRule = darkMode ? 'bg-gray-700' : 'bg-gray-200';
    const itemActive = darkMode
      ? 'bg-blue-950/60 border border-blue-800 text-blue-200'
      : 'bg-blue-50 border border-blue-200';
    const itemIdle = darkMode ? 'hover:bg-gray-800/80 border border-transparent' : 'hover:bg-gray-50 border border-transparent';
    const nameActive = darkMode ? 'text-blue-300' : 'text-blue-700';
    const nameIdle = darkMode ? 'text-gray-100' : 'text-gray-900';

    if (opts.collapsedRail) {
      return (
        <div className="flex flex-col items-center gap-1 pt-1 pb-2">
          {visibleWidgets.map((w) => {
            const isActive = activeWidget === w.id;
            const href = `/?widget=${w.id}`;
            const isPartner = PARTNER_WIDGET_IDS.has(w.id);
            return (
              <Link
                key={w.id}
                href={href}
                onClick={() => {
                  handleWidgetSelect(w.id);
                  opts.onSelect?.();
                }}
                onMouseEnter={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  setIconTooltip({
                    name: w.name,
                    description: w.description,
                    top: rect.top + rect.height / 2,
                    left: rect.right,
                  });
                }}
                onMouseLeave={() => setIconTooltip(null)}
                className={[
                  'w-10 h-10 flex items-center justify-center rounded-xl transition-all',
                  isActive
                    ? darkMode
                      ? 'bg-blue-950/70 ring-1 ring-blue-700'
                      : 'bg-blue-50 ring-1 ring-blue-200'
                    : darkMode
                      ? 'hover:bg-gray-800'
                      : 'hover:bg-gray-100',
                ].join(' ')}
              >
                <WidgetMenuIcon widget={w} isActive={isActive} accentColor={accentColor} isBranded={isPartner} variant="rail" />
              </Link>
            );
          })}
        </div>
      );
    }

    return GALLERY_SECTION_ORDER.map((section) => {
      const sectionWidgets = visibleWidgets.filter((w) => w.section === section);
      if (sectionWidgets.length === 0) return null;
      const isCollapsed = collapsedSections[section];
      const hasActive = sectionWidgets.some((w) => w.id === activeWidget);
      return (
        <div key={section}>
          <button
            type="button"
            onClick={() => setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))}
            className="w-full mx-1 mt-2 mb-0.5 px-2 flex items-center gap-2 group cursor-pointer"
          >
            <ChevronDown className={`w-3 h-3 text-gray-400 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
            <span className={`text-[10px] font-semibold uppercase tracking-wider transition-colors ${sectionMuted}`}>
              {SECTION_LABELS[section]}
            </span>
            <div className={`flex-1 h-px ${sectionRule}`} />
            {isCollapsed && hasActive && (
              <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: accentColor }} />
            )}
          </button>
          {!isCollapsed &&
            sectionWidgets.map((w) => {
              const isActive = activeWidget === w.id;
              const href = `/?widget=${w.id}`;
              const isPartner = PARTNER_WIDGET_IDS.has(w.id);
              return (
                <Link
                  key={w.id}
                  href={href}
                  onClick={() => {
                    handleWidgetSelect(w.id);
                    opts.onSelect?.();
                  }}
                  onMouseEnter={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    setIconTooltip({
                      name: w.name,
                      description: w.description,
                      top: rect.top + rect.height / 2,
                      left: rect.right,
                    });
                  }}
                  onMouseLeave={() => setIconTooltip(null)}
                  className={['w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg transition-all', isActive ? itemActive : itemIdle].join(' ')}
                >
                  <WidgetMenuIcon widget={w} isActive={isActive} accentColor={accentColor} isBranded={isPartner} />
                  <span className={`text-sm font-medium flex-1 min-w-0 leading-snug ${isActive ? nameActive : nameIdle}`}>
                    {w.name}
                  </span>
                </Link>
              );
            })}
        </div>
      );
    });
  };

  const buildEmbedTarget = useCallback(
    (forPreview = false) => {
      if (typeof window === 'undefined') return null;

      const baseUrl = window.location.origin;
      const apiKeyParam = forPreview ? API_KEY || 'YOUR_MAPQUEST_API_KEY' : 'YOUR_MAPQUEST_API_KEY';

      if (activeWidget === 'custom-route') {
        const cfg = customRouteConfig || {
          apiKey: API_KEY,
          title: 'Custom Route',
          description: '',
          waypoints: [],
          routeType: 'fastest',
          unit: 'm',
          theme: darkMode ? 'dark' : 'light',
          darkMode,
          accentColor,
          fontFamily,
          borderRadius,
          showBranding: brandingMode !== 'whitelabel',
          companyName: brandingMode === 'cobranded' ? companyName : undefined,
          companyLogo:
            brandingMode === 'cobranded' && companyLogo && !isZonarCompanyLogo(companyLogo)
              ? companyLogo
              : undefined,
          lineColor: '#2563EB',
          lineWeight: 4,
          markerStyle: 'lettered',
          showManeuvers: true,
          showLegBreakdown: true,
          width: 1120,
          height: 820,
          mapType: 'map' as const,
        };

        cfg.theme = darkMode ? 'dark' : 'light';
        cfg.darkMode = darkMode;
        cfg.accentColor = accentColor;
        cfg.fontFamily = fontFamily;
        cfg.borderRadius = borderRadius;
        cfg.showBranding = brandingMode !== 'whitelabel';
        cfg.companyName = brandingMode === 'cobranded' ? companyName : undefined;
        cfg.companyLogo =
          brandingMode === 'cobranded' && companyLogo && !isZonarCompanyLogo(companyLogo)
            ? companyLogo
            : undefined;
        if (forPreview) cfg.apiKey = API_KEY;

        const url = new URL(`${baseUrl}/embed/route`);
        url.searchParams.set('apiKey', apiKeyParam);
        url.searchParams.set('config', encodeEmbedConfig(cfg));
        const height = 820;
        return { src: url.toString(), height, previewHeight: Math.min(460, Math.round(height * 0.56)) };
      }

      const url = new URL(`${baseUrl}/${activeWidget}`);
      url.searchParams.set('apiKey', apiKeyParam);
      url.searchParams.set('darkMode', darkMode ? '1' : '0');
      if (accentColor) url.searchParams.set('accentColor', accentColor);
      if (fontFamily) url.searchParams.set('fontFamily', fontFamily);
      if (borderRadius) url.searchParams.set('borderRadius', borderRadius);
      url.searchParams.set('demoRegion', demoRegionId);

      if (activeWidget === 'truck-route-planner') {
        url.searchParams.set('showBranding', '1');
        url.searchParams.set('companyLogo', ZONAR_BRAND.companyLogo);
        url.searchParams.set('accentColor', ZONAR_BRAND.accentColor);
        url.searchParams.set('borderRadius', ZONAR_BRAND.borderRadius);
      } else if (brandingMode === 'whitelabel') {
        url.searchParams.set('showBranding', '0');
      } else {
        url.searchParams.set('showBranding', '1');
        if (brandingMode === 'cobranded') {
          if (companyName) url.searchParams.set('companyName', companyName);
          if (companyLogo && !isZonarCompanyLogo(companyLogo)) {
            url.searchParams.set('companyLogo', companyLogo);
          }
        }
      }

      const height =
        activeWidget === 'isoline-overlap'
          ? 895
          : activeWidget === 'isoline'
            ? 774
            : activeWidget === 'transit'
              ? 704
              : activeWidget === 'listing-tour'
                ? 920
                : activeWidget === 'truck-route-planner'
                  ? 920
                  : activeWidget === 'map-styles'
                    ? 820
                    : activeWidget === 'delivery' || activeWidget === 'coffee-shop'
                      ? 800
                      : 640;

      return {
        src: url.toString(),
        height,
        previewHeight: Math.min(480, Math.round(height * 0.55)),
      };
    },
    [
      activeWidget,
      customRouteConfig,
      darkMode,
      accentColor,
      fontFamily,
      borderRadius,
      brandingMode,
      companyName,
      companyLogo,
      demoRegionId,
    ],
  );

  const embedTarget = useMemo(() => buildEmbedTarget(true), [buildEmbedTarget]);

  const generateEmbedCode = () => {
    const target = buildEmbedTarget(false);
    if (!target) return '';
    const radius = borderRadius || '12px';
    return [
      `<iframe`,
      `  src="${target.src}"`,
      `  width="100%"`,
      `  height="${target.height}"`,
      `  style="border:0;border-radius:${radius};overflow:hidden;display:block"`,
      `  loading="lazy"`,
      `  allow="geolocation"`,
      `></iframe>`,
    ].join('\n');
  };

  useEffect(() => {
    if (!showSettings) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [showSettings]);

  const copyEmbedCode = () => {
    navigator.clipboard.writeText(generateEmbedCode());
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getWidgetPermalink = () => {
    const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
    return `${baseUrl}/${activeWidget}`;
  };

  const copyPermalink = () => {
    navigator.clipboard.writeText(getWidgetPermalink());
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  const sharedCompanyLogo =
    brandingMode === 'cobranded' && companyLogo && !isZonarCompanyLogo(companyLogo)
      ? companyLogo
      : undefined;

  const demoRegion = useMemo(() => getDemoRegion(demoRegionId), [demoRegionId]);

  useEffect(() => {
    setSearchContext({
      countryCode: searchCountryCodesForRegion(demoRegion),
      near: demoRegion.center,
    });
  }, [demoRegion.countryCode, demoRegion.center]);

  const locationProps = useMemo(
    () => getWidgetLocationProps(activeWidget, demoRegionId),
    [activeWidget, demoRegionId],
  );
  const regionLockedNote = REGION_LOCKED_WIDGETS[activeWidget];

  const visibleWidgets = useMemo(() => {
    const q = widgetSearch.trim().toLowerCase();
    return WIDGETS.filter(
      (w) => isWidgetListedInGallery(w.id, showInternal) && (!q || w.name.toLowerCase().includes(q)),
    );
  }, [widgetSearch, showInternal]);

  const activeWidgetMeta = useMemo(() => WIDGETS.find((w) => w.id === activeWidget), [activeWidget]);

  const navigableWidgets = useMemo(
    () => GALLERY_SECTION_ORDER.flatMap((section) => visibleWidgets.filter((w) => w.section === section)),
    [visibleWidgets],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const idx = navigableWidgets.findIndex((w) => w.id === activeWidget);
      if (idx < 0) return;
      if (e.key === 'j' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = navigableWidgets[idx + 1];
        if (next) handleWidgetSelect(next.id);
      } else if (e.key === 'k' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = navigableWidgets[idx - 1];
        if (prev) handleWidgetSelect(prev.id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [navigableWidgets, activeWidget]); // eslint-disable-line react-hooks/exhaustive-deps

  const stagingDotGrid = darkMode
    ? 'radial-gradient(circle, rgba(255,255,255,0.07) 1px, transparent 1px)'
    : 'radial-gradient(circle, rgba(15,23,42,0.08) 1px, transparent 1px)';

  const floatingChromeSecondary = [
    'inline-flex items-center justify-center gap-1.5 h-8 px-2.5 rounded-xl text-xs font-medium transition-all',
    'shadow-lg hover:shadow-xl',
    darkMode
      ? 'bg-gray-900/95 text-gray-200 shadow-black/40 hover:bg-gray-800 border border-gray-700'
      : 'bg-white text-gray-600 shadow-gray-200/80 hover:bg-gray-50 border border-transparent',
  ].join(' ');

  const floatingToolbarBtnPrimary = [
    floatingChromeSecondary,
    'text-white hover:brightness-105',
    darkMode ? 'hover:bg-gray-800' : 'hover:opacity-95',
  ].join(' ');

  /** Frame chrome (elevation, border) lives in globals.css `[data-mq-gallery] .gallery-widget-frame`. */
  const galleryFrameStyle: CSSProperties = {
    borderRadius,
  };

  const renderGalleryTitleBlock = () => {
    if (!activeWidgetMeta) return null;
    const sectionLabel = SECTION_LABELS[activeWidgetMeta.section];
    const muted = darkMode ? 'text-gray-400' : 'text-gray-600';
    return (
      <div className="mb-3 w-full min-w-0 box-border">
        <span className={`mb-1.5 block text-left text-[10px] font-semibold uppercase tracking-wider ${muted}`}>
          {sectionLabel}
        </span>
        <h2
          className={`text-left text-[26px] font-semibold leading-tight ${darkMode ? 'text-gray-50' : 'text-gray-900'}`}
        >
          {activeWidgetMeta.name}
        </h2>
        <p className={`mt-1.5 text-left text-sm leading-snug line-clamp-2 break-words ${muted}`}>
          {activeWidgetMeta.description}
        </p>
      </div>
    );
  };

  const renderGalleryDimensionLabel = () => {
    if (!widgetRenderedSize) return null;
    return (
      <div
        data-gallery-dimension
        className="w-full flex flex-shrink-0 justify-center text-center"
        style={{
          marginTop: GALLERY_DIMENSION_GAP_PX,
          paddingBottom: 2,
        }}
      >
        <span
          className={`font-mono text-sm font-semibold tabular-nums ${
            darkMode ? 'text-gray-300' : 'text-gray-700'
          }`}
        >
          {widgetRenderedSize.width} × {widgetRenderedSize.height}
        </span>
      </div>
    );
  };

  const renderGalleryWidgetStack = (frame: React.ReactNode) => (
    <div
      data-gallery-widget-unit
      className="flex flex-col items-stretch w-fit max-w-full box-border"
    >
      {renderGalleryTitleBlock()}
      {frame}
      {renderGalleryDimensionLabel()}
    </div>
  );

  const galleryFrameProps = (extraClassName = ''): { className: string; style: CSSProperties } => ({
    className: [extraClassName, 'gallery-widget-frame'].filter(Boolean).join(' '),
    style: galleryFrameStyle,
  });

  const renderGalleryFramedWidget = (widget: React.ReactNode, extraClassName = '') => {
    const frame = galleryFrameProps(extraClassName);
    return (
      <div
        ref={widgetMeasureRef}
        className={
          isStreetViewPlayground
            ? `${streetViewShellMaxWidthClass} w-fit max-w-full ${frame.className}`
            : `w-fit max-w-full flex-shrink-0 ${frame.className}`
        }
        style={{
          ...frame.style,
          borderRadius: isStreetViewPlayground ? streetViewBorderRadius(borderRadius) : borderRadius,
        }}
      >
        {widget}
      </div>
    );
  };

  const regionsByCountry = useMemo(() => {
    const map = new Map<string, typeof DEMO_REGIONS>();
    for (const region of DEMO_REGIONS) {
      const list = map.get(region.country) ?? [];
      list.push(region);
      map.set(region.country, list);
    }
    return [...map.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, []);

  const widgetCommonProps: DemoMapProps & {
    apiKey: string;
    darkMode: boolean;
    accentColor: string;
    fontFamily: string;
    borderRadius: string;
    showBranding: boolean;
    companyName: string | undefined;
    companyLogo: string | undefined;
  } = {
    apiKey: GALLERY_MAP_API_KEY,
    mapType: galleryMapBasemap,
    darkMode,
    accentColor,
    fontFamily,
    borderRadius,
    showBranding: brandingMode !== 'whitelabel',
    companyName: brandingMode === 'cobranded' ? companyName : undefined,
    companyLogo: sharedCompanyLogo,
    defaultMapCenter: demoRegion.center,
    defaultMapZoom: demoRegion.zoom,
  };

  const renderWidget = () => {
    const commonProps = widgetCommonProps;
    const loc = locationProps;
    const widgetKey = `${activeWidget}-${demoRegionId}-${galleryDemoResetKey}`;
    const galleryDemoProps = { galleryAutoLoadDemo: true, galleryDemoResetKey };

    switch (activeWidget) {
      case 'nhl':
        return <NHLArenaExplorer key={widgetKey} {...commonProps} />;
      case 'starbucks':
        return <StarbucksFinder key={widgetKey} {...commonProps} {...loc} />;
      case 'coffee-shop':
        return <CoffeeShopFinder key={widgetKey} {...commonProps} {...loc} />;
      case 'citibike':
        return <CitiBikeFinder key={widgetKey} {...commonProps} {...loc} />;
      case 'directions':
        return <DirectionsEmbed key={widgetKey} {...commonProps} {...loc} {...galleryDemoProps} />;
      case 'truck':
        return <TruckRouting key={widgetKey} {...commonProps} {...loc} {...galleryDemoProps} />;
      case 'truck-route-planner':
        return (
          <TruckRoutePlanner
            key={widgetKey}
            {...commonProps}
            accentColor={ZONAR_BRAND.accentColor}
            borderRadius={ZONAR_BRAND.borderRadius}
            showBranding
            companyName={undefined}
            companyLogo={ZONAR_BRAND.companyLogo}
            onRouteTrace={setTruckRouteTrace}
          />
        );
      case 'route-weather':
        return <RouteWeatherAlerts key={widgetKey} {...commonProps} {...loc} />;
      case 'checkout':
        return <CheckoutFlowWidget key={widgetKey} {...commonProps} />;
      case 'ev-charging':
        return <EVChargingPlanner key={widgetKey} {...commonProps} {...loc} />;

      case 'traffic':
        return (
          <LiveTrafficWidget
            key={widgetKey}
            apiKey={API_KEY}
            center={(loc.center as { lat: number; lng: number }) ?? demoRegion.center}
            title={(loc.title as string) ?? demoRegion.trafficTitle}
            theme={darkMode ? 'dark' : 'light'}
            accentColor={accentColor}
            fontFamily={fontFamily}
            borderRadius={borderRadius}
            refreshInterval={120}
            zoom={(loc.zoom as number) ?? demoRegion.zoom}
            mapType={galleryMapBasemap}
            height={860}
            width={1120}
          />
        );
      case 'custom-route':
        return (
          <CustomRouteWidget
            key={widgetKey}
            mode="builder"
            apiKey={API_KEY}
            theme={darkMode ? 'dark' : 'light'}
            darkMode={darkMode}
            accentColor={accentColor}
            fontFamily={fontFamily}
            borderRadius={borderRadius}
            showBranding={brandingMode !== 'whitelabel'}
            companyName={brandingMode === 'cobranded' ? companyName : undefined}
            companyLogo={sharedCompanyLogo}
            onBuilderConfigChange={setCustomRouteConfig}
            width={1120}
            height={920}
            title="Coastal Delivery Route"
            description="Prepared for Acme Logistics"
            waypoints={customRouteGalleryWaypoints(demoRegionId)}
            routeType="fastest"
            unit="m"
            markerStyle="lettered"
            showManeuvers={true}
            showLegBreakdown={true}
            lineColor="#2563EB"
            lineWeight={4}
            mapType={galleryMapBasemap}
            defaultMapCenter={demoRegion.center}
            defaultMapZoom={demoRegion.zoom}
          />
        );
      case 'neighborhood':
        return <NeighborhoodScore key={widgetKey} {...commonProps} {...loc} />;
      case 'streetview-showcase':
        return (
          <MapillaryStreetViewShowcase
            key={widgetKey}
            mapquestApiKey={API_KEY}
            darkMode={darkMode}
            accentColor={accentColor}
            fontFamily={fontFamily}
            borderRadius={borderRadius}
            showBranding={brandingMode !== 'whitelabel'}
            companyName={brandingMode === 'cobranded' ? companyName : undefined}
            companyLogo={sharedCompanyLogo}
            {...loc}
          />
        );
      case 'multistop':
        return <MultiStopPlanner key={widgetKey} {...commonProps} {...loc} {...galleryDemoProps} maxStops={50} />;
      case 'listing-tour':
        return <ListingTourPlanner key={widgetKey} {...commonProps} />;
      case 'delivery':
        return <DeliveryETA key={widgetKey} {...commonProps} {...loc} destinationAddress={demoRegion.deliveryDestination} />;
      case 'instacart':
        return <InstacartDeliveryETA key={widgetKey} {...commonProps} {...loc} destinationAddress={demoRegion.deliveryDestination} />;
      case 'isoline':
        return <HereIsolineWidget key={widgetKey} {...commonProps} defaultTimeMinutes={15} {...loc} />;
      case 'isoline-overlap':
        return <IsolineOverlapWidget key={widgetKey} {...commonProps} />;
      case 'here-cluster-route':
        return <HereClusterRouteDemo key={widgetKey} {...commonProps} />;
      case 'transit':
        return <PublicTransitDepartures key={widgetKey} {...commonProps} {...loc} />;
      case 'parking':
        return <ParkingFinder key={widgetKey} {...commonProps} {...loc} />;
      case 'construction':
        return <ConstructionHeatmap key={widgetKey} {...commonProps} {...loc} />;
      case 'contractor-finder':
        return <ContractorFinder key={widgetKey} {...commonProps} {...loc} />;
      case 'zone-coverage':
        return <MultiZoneCoverage key={widgetKey} {...commonProps} />;
      case 'property-intel':
        return <PropertyIntelligence key={widgetKey} {...commonProps} {...loc} />;
      case 'neighborhood-profile':
        return <NeighborhoodProfile key={widgetKey} {...commonProps} {...loc} />;
      case 'comp-sales':
        return <ComparableSalesMap key={widgetKey} {...commonProps} {...loc} />;
      case 'map-styles':
        return (
          <MapStylesWidget
            key={widgetKey}
            {...commonProps}
            darkMode={mapStylesShellDark}
            onStyleSelectionChange={handleMapStyleSelection}
            onMapInstance={mapStylesFlyover.onMapInstance}
            onMapReadyChange={mapStylesFlyover.setMapReady}
            recordingMode={mapStylesFlyover.recordingMode}
            flyoverPlaying={mapStylesFlyover.flyoverPlaying}
            recordingFrame={mapStylesFlyover.recordingFrame}
          />
        );
      default:
        return null;
    }
  };

  // Street View is the only widget that should use a full-width measure box; others keep fit-content (intrinsic size).
  const isTruckRouteDemo = activeWidget === 'truck-route-planner';
  const isMapStylesDemo = activeWidget === 'map-styles';
  const isStreetViewPlayground = activeWidget === 'streetview-showcase';
  const mapStylesShellDark = isMapStylesDemo && isMapStyleBasemapDark(mapStylesSelection);

  // Embed mode: show only the widget without header/menu
  if (embedMode) {
    return (
      <GalleryMapBasemapProvider value={galleryMapBasemap}>
      <div className="min-h-screen flex items-center justify-center bg-gray-100 p-2 md:p-4">
        <div
          className={
            activeWidget === 'streetview-showcase' ? streetViewShellMaxWidthClass : 'w-full md:w-auto'
          }
          ref={widgetMeasureRef}
          style={{
            borderRadius:
              activeWidget === 'streetview-showcase' ? streetViewBorderRadius(borderRadius) : borderRadius,
            overflow: 'hidden',
            width: activeWidget === 'streetview-showcase' ? '100%' : 'fit-content',
            maxWidth: activeWidget === 'streetview-showcase' ? undefined : '100%',
          }}
        >
          {renderWidget()}
        </div>
      </div>
      </GalleryMapBasemapProvider>
    );
  }

  return (
    <GalleryMapBasemapProvider value={galleryMapBasemap}>
    <GalleryChromeProvider hideWidgetHeader hideMapAttribution>
    <div className={`h-screen min-h-screen flex overflow-hidden ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>
      {/* Mobile overlay */}
      {sidebarMobileOpen && (
        <div className="fixed inset-0 bg-black/40 z-[60] md:hidden" onClick={() => setSidebarMobileOpen(false)} />
      )}

      {/* Sidebar (desktop) — expands to full width or collapses to icon rail */}
      <aside
        className={[
          'flex-shrink-0 hidden md:flex md:flex-col h-screen sticky top-0 z-30',
          'transition-[width] duration-200 ease-in-out border-r',
          darkMode ? 'bg-gray-900 border-gray-800' : 'bg-white border-gray-200',
          sidebarHidden ? 'w-[60px]' : 'w-[280px]',
        ].join(' ')}
      >
        <div
          className={[
            'flex items-center border-b flex-shrink-0',
            darkMode ? 'border-gray-800' : 'border-gray-200',
            sidebarHidden ? 'h-14 justify-center px-0' : 'h-[4.25rem] justify-between gap-2 px-3',
          ].join(' ')}
        >
          {!sidebarHidden && (
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <img src="/brand/mq-directions-arrow.svg" alt="MapQuest" className="w-9 h-9 flex-shrink-0" />
              <div className="min-w-0">
                <div
                  className={`text-sm font-semibold leading-tight ${darkMode ? 'text-white' : 'text-gray-900'}`}
                  title="⌘K search · J/K or ↑↓ switch widgets"
                >
                  Widget Gallery
                </div>
              </div>
            </div>
          )}
          <button
            type="button"
            className={`p-2 rounded-lg transition-colors ${darkMode ? 'hover:bg-gray-800 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}
            onClick={toggleSidebarHidden}
            title={sidebarHidden ? 'Expand menu' : 'Collapse menu'}
          >
            {sidebarHidden ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {!sidebarHidden && (
          <div className={`px-3 py-2.5 flex-shrink-0 border-b ${darkMode ? 'border-gray-800' : 'border-gray-200'}`}>
            <label
              className="sr-only"
              htmlFor="gallery-widget-search"
              title="⌘K search · J/K or ↑↓ switch widgets"
            >
              Search widgets
            </label>
            <div className="relative">
              <Search
                className={`absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}
                aria-hidden
              />
              <input
                ref={gallerySearchRef}
                id="gallery-widget-search"
                type="search"
                value={widgetSearch}
                onChange={(e) => setWidgetSearch(e.target.value)}
                placeholder="Search widgets…"
                className={[
                  'w-full h-9 pl-9 pr-14 rounded-lg text-sm outline-none transition-colors',
                  darkMode
                    ? 'bg-gray-800 border border-gray-700 text-gray-100 placeholder:text-gray-500 focus:border-blue-600'
                    : 'bg-gray-50 border border-gray-200 text-gray-900 placeholder:text-gray-400 focus:border-blue-400',
                ].join(' ')}
              />
              <kbd
                className={[
                  'absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none rounded px-1.5 py-0.5 text-xs font-bold tracking-tight',
                  darkMode ? 'bg-gray-700 text-gray-100 border border-gray-500' : 'bg-white text-gray-700 border border-gray-400',
                ].join(' ')}
                title="Focus search (⌘K on Mac, Ctrl K on Windows). J/K or arrow keys switch widgets when not typing."
              >
                {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
              </kbd>
            </div>
          </div>
        )}

        <nav className="flex-1 min-h-0 overflow-y-auto p-2 prism-scrollbar pb-3 max-md:pb-16">
          {renderSidebarSections({ collapsedRail: sidebarHidden })}
        </nav>

        <div
          className={[
            'flex-shrink-0 h-14 px-3 flex items-center gap-2',
            darkMode ? 'bg-gray-900' : 'bg-white',
          ].join(' ')}
        >
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-medium truncate ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>MapQuest Demo</p>
            <p className={`text-[11px] truncate ${darkMode ? 'text-gray-500' : 'text-gray-500'}`}>Widget gallery</p>
          </div>
          <button
            type="button"
            className={`p-1.5 rounded-lg ${darkMode ? 'hover:bg-gray-800 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}
            onClick={() => setShowSettings(true)}
            title="Gallery settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>

        {iconTooltip && (
          <div
            className="pointer-events-none fixed z-[9999] max-w-[240px] rounded-lg bg-gray-900 text-white text-xs shadow-lg"
            style={{ top: iconTooltip.top, left: iconTooltip.left + 8, transform: 'translateY(-50%)' }}
          >
            {sidebarHidden ? (
              <div className="px-2.5 py-1.5 font-medium leading-snug">{iconTooltip.name}</div>
            ) : null}
            {iconTooltip.description ? (
              <div
                className={[
                  'px-2.5 py-2 text-[11px] leading-snug text-gray-200',
                  sidebarHidden && iconTooltip.description ? 'border-t border-gray-700' : '',
                ].join(' ')}
              >
                {iconTooltip.description}
              </div>
            ) : null}
            <div className="absolute right-full top-1/2 -translate-y-1/2 border-[5px] border-transparent border-r-gray-900" />
          </div>
        )}
      </aside>

      {/* Mobile drawer */}
      <aside
        className={[
          'fixed top-0 bottom-0 left-0 z-[70] w-[280px] md:hidden flex flex-col',
          'border-r transition-transform',
          darkMode ? 'bg-gray-900 border-gray-800' : 'bg-white border-gray-200',
          sidebarMobileOpen ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        <div
          className={`h-14 px-3 flex items-center justify-between border-b flex-shrink-0 ${darkMode ? 'border-gray-800' : 'border-gray-200'}`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <img src="/brand/mq-directions-arrow.svg" alt="" className="w-8 h-8 flex-shrink-0" />
            <span className={`text-sm font-semibold ${darkMode ? 'text-white' : 'text-gray-900'}`}>Widget Gallery</span>
          </div>
          <button
            type="button"
            className={`p-2 rounded-lg ${darkMode ? 'hover:bg-gray-800 text-gray-400' : 'hover:bg-gray-100 text-gray-600'}`}
            onClick={() => setSidebarMobileOpen(false)}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className={`px-3 py-2 flex-shrink-0 border-b ${darkMode ? 'border-gray-800' : 'border-gray-200'}`}>
          <div className="relative">
            <Search
              className={`absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none ${darkMode ? 'text-gray-500' : 'text-gray-400'}`}
              aria-hidden
            />
            <input
              type="search"
              value={widgetSearch}
              onChange={(e) => setWidgetSearch(e.target.value)}
              placeholder="Search widgets…"
              title="⌘K search · J/K or ↑↓ switch widgets"
              className={[
                'w-full h-9 pl-9 pr-14 rounded-lg text-sm outline-none',
                darkMode
                  ? 'bg-gray-800 border border-gray-700 text-gray-100 placeholder:text-gray-500'
                  : 'bg-gray-50 border border-gray-200 text-gray-900 placeholder:text-gray-400',
              ].join(' ')}
            />
            <kbd
              className={[
                'absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none rounded px-1.5 py-0.5 text-xs font-bold tracking-tight',
                darkMode ? 'bg-gray-700 text-gray-100 border border-gray-500' : 'bg-white text-gray-700 border border-gray-400',
              ].join(' ')}
              title="Focus search (⌘K on Mac, Ctrl K on Windows). J/K or arrow keys switch widgets when not typing."
            >
              {typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘K' : 'Ctrl K'}
            </kbd>
          </div>
        </div>
        <nav className="flex-1 min-h-0 overflow-y-auto p-2 prism-scrollbar">{renderSidebarSections({ collapsedRail: false, onSelect: () => setSidebarMobileOpen(false) })}</nav>
        <div
          className={[
            'flex-shrink-0 h-14 px-3 flex items-center gap-2',
            darkMode ? 'bg-gray-900' : 'bg-white',
          ].join(' ')}
        >
          <div className="min-w-0 flex-1">
            <p className={`text-sm font-medium truncate ${darkMode ? 'text-gray-100' : 'text-gray-900'}`}>MapQuest Demo</p>
          </div>
          <button
            type="button"
            className={`p-1.5 rounded-lg ${darkMode ? 'hover:bg-gray-800 text-gray-400' : 'hover:bg-gray-100 text-gray-500'}`}
            onClick={() => {
              setSidebarMobileOpen(false);
              setShowSettings(true);
            }}
            title="Gallery settings"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Canvas — dot grid edge-to-edge */}
      <main
        data-mq-gallery
        className={[
          'relative flex-1 min-w-0 min-h-0 flex flex-col',
          showSettings && settingsTab !== 'theme' ? 'invisible pointer-events-none' : '',
        ].join(' ')}
        style={{
          backgroundColor: darkMode ? '#0c1018' : '#f1f5f9',
          backgroundImage: stagingDotGrid,
          backgroundSize: '20px 20px',
        }}
        aria-hidden={showSettings && settingsTab !== 'theme'}
      >
        <div className="pointer-events-none absolute inset-x-0 top-0 z-50 flex items-start justify-end gap-2 p-3">
          <button
            type="button"
            className={`md:hidden pointer-events-auto fixed left-3 top-3 z-50 h-8 w-8 items-center justify-center ${floatingChromeSecondary}`}
            onClick={() => setSidebarMobileOpen(true)}
            title="Open widget menu"
          >
            <Menu className="w-3.5 h-3.5" />
          </button>
          <div className="pointer-events-auto flex items-center gap-1.5 flex-shrink-0">
            <button
              type="button"
              onClick={() => setGalleryDemoResetKey((k) => k + 1)}
              className={floatingChromeSecondary}
              title="Reset demo to initial state"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Reset demo</span>
            </button>
            <button
              type="button"
              onClick={copyPermalink}
              className={floatingChromeSecondary}
              title="Copy shareable widget link"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Link2 className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{copiedLink ? 'Copied!' : 'Share'}</span>
            </button>
            <button
              type="button"
              onClick={() => setDarkMode(!darkMode)}
              className={floatingChromeSecondary}
              title="Toggle dark mode"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
            </button>
            <a
              href="/embed-guide.html"
              target="_blank"
              rel="noopener noreferrer"
              className={`${floatingChromeSecondary} no-underline`}
              title="Embedding guide for customers"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Embed Guide</span>
            </a>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className={`${floatingToolbarBtnPrimary} !text-white`}
              style={{ backgroundColor: accentColor, borderColor: 'transparent' }}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Customize</span>
            </button>
          </div>
        </div>

        <div className="relative z-10 flex-1 min-h-0 overflow-auto">
          <div className="relative flex w-full min-h-full justify-center items-start px-12 pb-12 pt-[124px] box-border">
            <div className="min-w-0 max-w-full">
              {isMapStylesDemo ? (
                <div className="mx-auto flex w-full min-w-0 max-w-[1560px] flex-col gap-5 xl:flex-row xl:items-start xl:justify-center">
                  {renderGalleryWidgetStack(
                    renderGalleryFramedWidget(renderWidget(), 'w-full min-w-0 xl:flex-1 xl:max-w-[1120px]'),
                  )}
                  <MapStylesGetStylePanel
                    selection={mapStylesSelection}
                    darkMode={mapStylesShellDark}
                    accentColor={accentColor}
                    borderRadius={borderRadius}
                    className="w-full min-w-0 xl:w-[400px] xl:flex-shrink-0 xl:sticky xl:top-20 xl:self-start"
                    flyover={{
                      mapRef: mapStylesFlyover.mapRef,
                      mapReady: mapStylesFlyover.mapReady,
                      mapGeneration: mapStylesFlyover.mapGeneration,
                      recordingMode: mapStylesFlyover.recordingMode,
                      onRecordingModeChange: mapStylesFlyover.setRecordingMode,
                      onPlaybackActiveChange: mapStylesFlyover.setFlyoverPlaying,
                      recordingFrame: mapStylesFlyover.recordingFrame,
                      onRecordingFrameChange: mapStylesFlyover.setRecordingFrame,
                    }}
                  />
                </div>
              ) : isTruckRouteDemo ? (
                <div className="flex flex-col xl:flex-row gap-5 items-stretch xl:items-start max-w-full w-fit">
                  {renderGalleryWidgetStack(
                    renderGalleryFramedWidget(renderWidget(), 'flex-shrink-0 w-fit max-w-full'),
                  )}
                  <TruckRoutePlannerApiPanel
                    trace={truckRouteTrace}
                    darkMode={darkMode}
                    borderRadius={borderRadius}
                    className="w-full xl:w-[400px] xl:flex-shrink-0 xl:sticky xl:top-20 xl:self-start"
                  />
                </div>
              ) : (
                renderGalleryWidgetStack(renderGalleryFramedWidget(renderWidget()))
              )}
            </div>
          </div>
        </div>
      </main>

      {/* Settings Modal */}
      {showSettings && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[9999] p-4 overflow-hidden">
          <div
            className={`w-full max-w-[800px] max-h-[min(90vh,920px)] rounded-2xl shadow-2xl overflow-hidden flex flex-col ${darkMode ? 'bg-gray-900' : 'bg-white'}`}
          >
            {/* Modal Header */}
            <div className={`flex items-center justify-between p-4 border-b ${darkMode ? 'border-gray-700' : 'border-gray-200'}`}>
              <h2 className={`text-lg font-semibold ${darkMode ? 'text-white' : 'text-gray-900'}`}>
                Customize Widget
              </h2>
              <button onClick={() => setShowSettings(false)} className={darkMode ? 'text-gray-400' : 'text-gray-500'}>
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-1 min-h-0 overflow-hidden">
              {/* Sidebar */}
              <div className={`w-48 flex-shrink-0 p-2 border-r overflow-y-auto ${darkMode ? 'border-gray-700' : 'border-gray-200'}`}>
                {[
                  { id: 'theme', icon: Sun, label: 'Theme' },
                  { id: 'location', icon: MapPin, label: 'Location' },
                  { id: 'colors', icon: Palette, label: 'Colors' },
                  { id: 'typography', icon: Type, label: 'Typography' },
                  { id: 'shape', icon: Square, label: 'Shape' },
                  { id: 'branding', icon: Building2, label: 'Branding' },
                  { id: 'embed', icon: Code, label: 'Embed Code' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSettingsTab(tab.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-colors ${
                      settingsTab === tab.id
                        ? darkMode ? 'bg-gray-800 text-white' : 'bg-gray-100 text-gray-900'
                        : darkMode ? 'text-gray-400 hover:text-white' : 'text-gray-600 hover:text-gray-900'
                    }`}
                  >
                    <tab.icon className="w-4 h-4" />
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0 p-6 overflow-y-auto">
                {settingsTab === 'theme' && (
                  <div>
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Appearance</h3>
                    <div className="flex gap-4">
                      <button
                        onClick={() => setDarkMode(false)}
                        className={`flex-1 p-4 rounded-xl border-2 transition-all ${
                          !darkMode ? 'border-blue-500 bg-blue-50' : darkMode ? 'border-gray-700 bg-gray-800' : 'border-gray-200'
                        }`}
                      >
                        <Sun className={`w-6 h-6 mx-auto mb-2 ${!darkMode ? 'text-blue-500' : darkMode ? 'text-gray-400' : 'text-gray-400'}`} />
                        <p className={`text-sm font-medium ${darkMode ? 'text-white' : 'text-gray-900'}`}>Light</p>
                      </button>
                      <button
                        onClick={() => setDarkMode(true)}
                        className={`flex-1 p-4 rounded-xl border-2 transition-all ${
                          darkMode ? 'border-blue-500 bg-blue-500/10' : 'border-gray-200'
                        }`}
                      >
                        <Moon className={`w-6 h-6 mx-auto mb-2 ${darkMode ? 'text-blue-400' : 'text-gray-400'}`} />
                        <p className={`text-sm font-medium ${darkMode ? 'text-white' : 'text-gray-900'}`}>Dark</p>
                      </button>
                    </div>

                    {activeWidget !== 'map-styles' ? (
                      <div className={`mt-6 pt-6 border-t ${darkMode ? 'border-gray-700' : 'border-gray-200'}`}>
                        <h3 className={`font-medium mb-3 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Map basemap</h3>
                        <p className={`text-xs mb-3 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                          {activeWidget === 'custom-route'
                            ? 'Updates the Custom Route map (and Route options stay in sync).'
                            : 'Road, dark, satellite, or hybrid tiles behind map widgets.'}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {(
                            [
                              { id: 'map' as const, label: 'Road' },
                              { id: 'dark' as const, label: 'Dark' },
                              { id: 'satellite' as const, label: 'Satellite' },
                              { id: 'hybrid' as const, label: 'Hybrid' },
                            ] as const
                          ).map((opt) => (
                            <button
                              key={opt.id}
                              type="button"
                              onClick={() => setGalleryMapBasemap(opt.id)}
                              className={`px-3 py-2.5 rounded-lg border-2 text-sm font-medium transition-all ${
                                galleryMapBasemap === opt.id
                                  ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                                  : darkMode
                                    ? 'border-gray-700 bg-gray-800 text-gray-200 hover:border-gray-600'
                                    : 'border-gray-200 bg-white text-gray-700 hover:border-gray-300'
                              }`}
                            >
                              {opt.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div className={`mt-6 pt-6 border-t ${darkMode ? 'border-gray-700' : 'border-gray-200'}`}>
                      <h3 className={`font-medium mb-3 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Internal Widgets</h3>
                      {showInternal ? (
                        <label className="flex items-center justify-between cursor-pointer">
                          <span className={`text-sm ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}>Show internal widgets</span>
                          <button
                            onClick={() => { setShowInternal(false); setInternalPassInput(''); localStorage.removeItem('mq_internal_unlocked'); }}
                            className="relative w-10 h-5 rounded-full transition-colors bg-blue-500"
                          >
                            <div className="absolute top-0.5 w-4 h-4 rounded-full bg-white shadow translate-x-5 transition-transform" />
                          </button>
                        </label>
                      ) : (
                        <div>
                          <p className={`text-xs mb-2 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                            Enter the password to unlock internal widgets.
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="password"
                              value={internalPassInput}
                              onChange={(e) => { setInternalPassInput(e.target.value); setInternalPassError(false); }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  if (internalPassInput === 'mapquest2026') { setShowInternal(true); setInternalPassError(false); localStorage.setItem('mq_internal_unlocked', '1'); }
                                  else setInternalPassError(true);
                                }
                              }}
                              placeholder="Password"
                              className={`flex-1 px-3 py-1.5 text-sm rounded-lg border ${
                                internalPassError
                                  ? 'border-red-400 bg-red-50 dark:bg-red-900/20'
                                  : darkMode ? 'border-gray-600 bg-gray-800 text-white' : 'border-gray-300 bg-white'
                              }`}
                            />
                            <button
                              onClick={() => {
                                if (internalPassInput === 'mapquest2026') { setShowInternal(true); setInternalPassError(false); localStorage.setItem('mq_internal_unlocked', '1'); }
                                else setInternalPassError(true);
                              }}
                              className={`px-3 py-1.5 text-sm rounded-lg font-medium ${darkMode ? 'bg-gray-700 text-white hover:bg-gray-600' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'} transition-colors`}
                            >
                              Unlock
                            </button>
                          </div>
                          {internalPassError && (
                            <p className="text-xs text-red-500 mt-1.5">Incorrect password</p>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {settingsTab === 'location' && (
                  <div>
                    <h3 className={`font-medium mb-2 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Demo Location</h3>
                    <p className={`text-sm mb-5 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Choose a city to localize sample addresses, map centers, and routes for your demo.
                    </p>
                    {regionLockedNote && (
                      <div
                        className={`mb-5 rounded-xl border px-4 py-3 text-sm ${
                          darkMode ? 'border-amber-500/30 bg-amber-500/10 text-amber-200' : 'border-amber-200 bg-amber-50 text-amber-900'
                        }`}
                      >
                        {regionLockedNote}
                      </div>
                    )}
                    <label
                      htmlFor="demo-region-select"
                      className={`block text-sm font-medium mb-2 ${darkMode ? 'text-gray-300' : 'text-gray-700'}`}
                    >
                      City
                    </label>
                    <select
                      id="demo-region-select"
                      value={demoRegionId}
                      onChange={(e) => setDemoRegionId(e.target.value)}
                      className={`w-full px-4 py-3 rounded-xl border text-sm transition-colors appearance-none bg-no-repeat bg-[length:1rem] bg-[right_0.75rem_center] ${
                        darkMode
                          ? 'border-gray-700 bg-gray-800 text-white bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2716%27 height=%2716%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%239ca3af%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")]'
                          : 'border-gray-200 bg-white text-gray-900 bg-[url("data:image/svg+xml,%3Csvg xmlns=%27http://www.w3.org/2000/svg%27 width=%2716%27 height=%2716%27 viewBox=%270 0 24 24%27 fill=%27none%27 stroke=%27%236b7280%27 stroke-width=%272%27%3E%3Cpath d=%27m6 9 6 6 6-6%27/%3E%3C/svg%3E")]'
                      }`}
                    >
                      {regionsByCountry.map(([country, regions]) => (
                        <optgroup key={country} label={country}>
                          {regions.map((region) => (
                            <option key={region.id} value={region.id}>
                              {region.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                    <p className={`text-xs mt-2 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      {demoRegion.sampleAddress}
                    </p>
                  </div>
                )}

                {settingsTab === 'colors' && (
                  <div>
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Accent Color</h3>
                    <div className="grid grid-cols-6 gap-3 mb-6">
                      {ACCENT_COLORS.map((color) => (
                        <button
                          key={color.value}
                          onClick={() => setAccentColor(color.value)}
                          className={`w-10 h-10 rounded-full border-2 transition-transform hover:scale-110 ${
                            accentColor === color.value ? 'border-gray-900 dark:border-white scale-110' : 'border-transparent'
                          }`}
                          style={{ backgroundColor: color.value }}
                          title={color.name}
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-3">
                      <label className={`text-sm ${darkMode ? 'text-gray-400' : 'text-gray-600'}`}>Custom:</label>
                      <input
                        type="color"
                        value={customColor}
                        onChange={(e) => {
                          setCustomColor(e.target.value);
                          setAccentColor(e.target.value);
                        }}
                        className="w-10 h-10 rounded cursor-pointer"
                      />
                      <input
                        type="text"
                        value={accentColor}
                        onChange={(e) => setAccentColor(e.target.value)}
                        className={`flex-1 px-3 py-2 rounded-lg border text-sm font-mono ${
                          darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200'
                        }`}
                        placeholder="#2563eb"
                      />
                    </div>
                  </div>
                )}

                {settingsTab === 'typography' && (
                  <div>
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Font Family</h3>
                    <div className="space-y-2">
                      {FONT_OPTIONS.map((font) => (
                        <button
                          key={font.name}
                          onClick={() => setFontFamily(font.value)}
                          className={`w-full flex items-center justify-between px-4 py-3 rounded-lg border transition-colors ${
                            fontFamily === font.value
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                              : darkMode ? 'border-gray-700 hover:border-gray-600' : 'border-gray-200 hover:border-gray-300'
                          }`}
                        >
                          <span className={darkMode ? 'text-white' : 'text-gray-900'} style={{ fontFamily: font.value }}>
                            {font.name}
                          </span>
                          <span className={`text-sm ${darkMode ? 'text-gray-400' : 'text-gray-500'}`} style={{ fontFamily: font.value }}>
                            Aa Bb Cc 123
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {settingsTab === 'shape' && (
                  <div>
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Border Radius</h3>
                    <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                      {RADIUS_OPTIONS.map((radius) => (
                        <button
                          key={radius.name}
                          onClick={() => setBorderRadius(radius.value)}
                          className={`p-4 rounded-lg border-2 transition-all ${
                            borderRadius === radius.value
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                              : darkMode ? 'border-gray-700' : 'border-gray-200'
                          }`}
                        >
                          <div
                            className={`w-8 h-8 mx-auto mb-2 ${darkMode ? 'bg-gray-600' : 'bg-gray-300'}`}
                            style={{ borderRadius: radius.value }}
                          />
                          <p className={`text-xs font-medium ${darkMode ? 'text-white' : 'text-gray-900'}`}>{radius.name}</p>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {settingsTab === 'branding' && (
                  <div>
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Branding Options</h3>
                    <div className="space-y-3 mb-6">
                      {[
                        { id: 'mapquest', label: 'MapQuest Branded', desc: 'Shows "Powered by MapQuest"' },
                        { id: 'cobranded', label: 'Co-branded', desc: 'Your logo + MapQuest' },
                        { id: 'whitelabel', label: 'White Label', desc: 'No MapQuest branding' },
                      ].map((option) => (
                        <button
                          key={option.id}
                          onClick={() => setBrandingMode(option.id as typeof brandingMode)}
                          className={`w-full flex items-center justify-between px-4 py-3 rounded-lg border transition-colors ${
                            brandingMode === option.id
                              ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                              : darkMode ? 'border-gray-700' : 'border-gray-200'
                          }`}
                        >
                          <div className="text-left">
                            <p className={`font-medium ${darkMode ? 'text-white' : 'text-gray-900'}`}>{option.label}</p>
                            <p className={`text-sm ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>{option.desc}</p>
                          </div>
                          {brandingMode === option.id && <Check className="w-5 h-5 text-blue-500" />}
                        </button>
                      ))}
                    </div>

                    {brandingMode === 'cobranded' && (
                      <div className="space-y-4 pt-4 border-t border-gray-200 dark:border-gray-700">
                        <div>
                          <label className={`block text-sm font-medium mb-2 ${darkMode ? 'text-white' : 'text-gray-700'}`}>
                            Company Name
                          </label>
                          <input
                            type="text"
                            value={companyName}
                            onChange={(e) => setCompanyName(e.target.value)}
                            placeholder="Your Company"
                            className={`w-full px-3 py-2 rounded-lg border ${
                              darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200'
                            }`}
                          />
                        </div>
                        <div>
                          <label className={`block text-sm font-medium mb-2 ${darkMode ? 'text-white' : 'text-gray-700'}`}>
                            Logo
                          </label>
                          <div className="space-y-2">
                            <input
                              type="file"
                              accept="image/*"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                if (file) {
                                  console.log('File selected:', file.name, file.type, file.size);
                                  const reader = new FileReader();
                                  reader.onloadend = () => {
                                    const result = reader.result as string;
                                    console.log('File read complete, data URL length:', result.length);
                                    setCompanyLogo(result);
                                    console.log('Company logo set to:', result.substring(0, 50) + '...');
                                  };
                                  reader.onerror = (error) => {
                                    console.error('Error reading file:', error);
                                  };
                                  reader.readAsDataURL(file);
                                } else {
                                  console.log('No file selected');
                                }
                              }}
                              className={`w-full px-3 py-2 rounded-lg border text-sm ${
                                darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200'
                              }`}
                            />
                            <input
                              type="text"
                              value={companyLogo}
                              onChange={(e) => setCompanyLogo(e.target.value)}
                              placeholder="Or enter logo URL: https://example.com/logo.png"
                              className={`w-full px-3 py-2 rounded-lg border ${
                                darkMode ? 'bg-gray-800 border-gray-700 text-white' : 'bg-white border-gray-200'
                              }`}
                            />
                            {companyLogo && (
                              <div className="mt-2 p-3 border border-gray-200 dark:border-gray-700 rounded-lg bg-gray-50 dark:bg-gray-800">
                                <div className="flex items-center justify-between mb-2">
                                  <p className={`text-xs font-medium ${darkMode ? 'text-gray-200' : 'text-gray-700'}`}>Logo Preview:</p>
                                  <button
                                    onClick={() => {
                                      setCompanyLogo('');
                                      // Reset file input
                                      const fileInput = document.querySelector('input[type="file"]') as HTMLInputElement;
                                      if (fileInput) fileInput.value = '';
                                    }}
                                    className="text-xs text-red-500 hover:text-red-600"
                                  >
                                    Remove
                                  </button>
                                </div>
                                <div className="flex items-center justify-center min-h-[80px] bg-white dark:bg-gray-900 rounded p-3 border border-gray-200 dark:border-gray-700 relative">
                                  <img 
                                    src={companyLogo} 
                                    alt="Company logo preview" 
                                    className="max-h-20 max-w-full object-contain"
                                    onError={(e) => {
                                      console.error('Image load error:', e);
                                      const target = e.target as HTMLImageElement;
                                      target.style.display = 'none';
                                      const parent = target.parentElement;
                                      if (parent) {
                                        let errorMsg = parent.querySelector('.error-msg');
                                        if (!errorMsg) {
                                          errorMsg = document.createElement('div');
                                          errorMsg.className = 'error-msg text-xs text-red-500 text-center';
                                          errorMsg.textContent = 'Failed to load image. Please check the URL or try a different image.';
                                          parent.appendChild(errorMsg);
                                        }
                                        (errorMsg as HTMLElement).style.display = 'block';
                                      }
                                    }}
                                    onLoad={(e) => {
                                      console.log('Image loaded successfully');
                                      const target = e.target as HTMLImageElement;
                                      target.style.display = 'block';
                                      const parent = target.parentElement;
                                      if (parent) {
                                        const errorMsg = parent.querySelector('.error-msg');
                                        if (errorMsg) {
                                          (errorMsg as HTMLElement).style.display = 'none';
                                        }
                                      }
                                    }}
                                  />
                                </div>
                                <p className={`text-xs mt-2 ${darkMode ? 'text-gray-300' : 'text-gray-600'}`}>
                                  {companyLogo.startsWith('data:') 
                                    ? `Uploaded image (${Math.round(companyLogo.length / 1024)}KB)` 
                                    : `Image URL: ${companyLogo.substring(0, 50)}${companyLogo.length > 50 ? '...' : ''}`}
                                </p>
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {settingsTab === 'embed' && (
                  <div className="min-w-0">
                    <h3 className={`font-medium mb-4 ${darkMode ? 'text-white' : 'text-gray-900'}`}>Embed Code</h3>
                    {embedTarget && (
                      <div className="mb-4 min-w-0">
                        <p className={`text-xs font-semibold uppercase tracking-wide mb-2 ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                          Preview
                        </p>
                        <div
                          className="overflow-hidden border bg-gray-100 isolate"
                          style={{
                            borderRadius: borderRadius || '12px',
                            borderColor: darkMode ? '#374151' : '#e5e7eb',
                          }}
                        >
                          <iframe
                            key={embedTarget.src}
                            src={embedTarget.src}
                            title="Widget embed preview"
                            className="w-full block border-0"
                            style={{ height: embedTarget.previewHeight }}
                            loading="lazy"
                            allow="geolocation"
                          />
                        </div>
                      </div>
                    )}
                    <div className="relative rounded-lg overflow-hidden bg-gray-900 min-w-0">
                      <pre className="p-4 text-sm text-gray-300 whitespace-pre-wrap break-all overflow-x-auto max-w-full">
                        <code>{generateEmbedCode()}</code>
                      </pre>
                      <button
                        onClick={copyEmbedCode}
                        className="absolute top-2 right-2 flex items-center gap-1 px-3 py-1.5 rounded bg-gray-700 hover:bg-gray-600 text-white text-sm"
                      >
                        {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                        {copied ? 'Copied!' : 'Copy'}
                      </button>
                    </div>
                    <p className={`mt-3 text-xs leading-relaxed ${darkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                      Replace <code className="px-1 py-0.5 rounded bg-gray-200 dark:bg-gray-700 text-xs font-mono">YOUR_MAPQUEST_API_KEY</code> with
                      your own key from{' '}
                      <a
                        href="https://developer.mapquest.com"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="underline hover:text-blue-500"
                      >
                        developer.mapquest.com
                      </a>. All MapQuest API calls (geocoding, directions, map tiles, etc.) will be billed to the provided key.
                    </p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
    </GalleryChromeProvider>
    </GalleryMapBasemapProvider>
  );
}

// Loading fallback for Suspense
function LoadingFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50">
      <div className="flex flex-col items-center gap-4">
        <Loader2 className="w-8 h-8 animate-spin text-blue-500" />
        <p className="text-gray-500 text-sm">Loading widgets...</p>
      </div>
    </div>
  );
}

// Main export wrapped in Suspense for useSearchParams
export default function Home() {
  return (
    <Suspense fallback={<LoadingFallback />}>
      <HomeContent />
    </Suspense>
  );
}