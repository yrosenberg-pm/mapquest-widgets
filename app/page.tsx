// app/page.tsx
'use client';

import { useState, useEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Settings, X, Check, Copy, Sun, Moon, Palette, Type, Square, Building2, Code, Link2, Loader2, Menu, ChevronDown, ChevronLeft, ChevronRight, Navigation, Route, Waypoints, Truck, AlertTriangle, CloudSun, Clock, Layers, MapPin, Package, ShoppingBag, BatteryCharging, Bike, Coffee, ShoppingCart, Train, ParkingCircle, Hammer, HardHat, BookOpen, LandPlot, DollarSign, User, House, LucideIcon } from 'lucide-react';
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

type MenuSection = 'routing' | 'other' | 'branded';

const WIDGETS: { id: WidgetId; name: string; description: string; section: MenuSection; isCustom?: boolean; menuIcon?: string; menuLucide?: LucideIcon }[] = [
  // — Routing & navigation ————————————————————————————————————
  { id: 'directions' as WidgetId, name: 'Directions Embed', description: 'Turn-by-turn directions between locations', section: 'routing', menuLucide: Navigation },
  { id: 'custom-route' as WidgetId, name: 'Custom Route', description: 'Build & embed forced waypoint routes', section: 'routing', menuLucide: Waypoints },
  { id: 'multistop' as WidgetId, name: 'Multi-Stop Planner', description: 'Optimize routes with multiple destinations', section: 'routing', menuLucide: Route },
  { id: 'listing-tour' as WidgetId, name: 'Listing Tour Planner', description: 'Multi-day open house routing for listing agents', section: 'routing', menuLucide: House },
  { id: 'truck' as WidgetId, name: 'Truck Safe Routing', description: 'Commercial vehicle route planning with restrictions', section: 'routing', menuLucide: Truck },
  { id: 'traffic' as WidgetId, name: 'Live Traffic', description: 'Real-time incidents and congestion', section: 'routing', menuLucide: AlertTriangle },
  { id: 'route-weather' as WidgetId, name: 'Route Weather Alerts', description: 'Forecast + severe alerts along a route', section: 'routing', menuLucide: CloudSun },
  { id: 'transit' as WidgetId, name: 'Public Transit Departures', description: 'Real-time station boards & departure times', section: 'routing', menuLucide: Train },
  { id: 'isoline' as WidgetId, name: 'Reachable Area', description: 'How far you can get in a set time', section: 'routing', menuLucide: Clock },
  { id: 'isoline-overlap' as WidgetId, name: 'Area Overlap', description: 'Where travel-time areas from multiple places meet', section: 'routing', menuLucide: Layers },
  // — Other widgets ———————————————————————————————————————————
  { id: 'map-styles' as WidgetId, name: 'Map Styles', description: 'Switch between MapQuest vector, satellite, and custom basemap styles on a live map', section: 'other', menuLucide: Layers },
  { id: 'here-cluster-route' as WidgetId, name: 'Cluster & Route Demo', description: 'Marker clustering with multi-stop routing', section: 'other', menuLucide: Layers },
  { id: 'zone-coverage' as WidgetId, name: 'Coverage Zone Builder', description: 'Multi-zone boundary visualization tool', section: 'other', menuLucide: Layers },
  { id: 'neighborhood' as WidgetId, name: 'Neighborhood Score', description: 'Walk score-style area analysis', section: 'other', menuLucide: MapPin },
  { id: 'streetview-showcase' as WidgetId, name: 'Street View', description: 'Street View Image Widget', section: 'other', menuLucide: User },
  { id: 'delivery' as WidgetId, name: 'Delivery ETA', description: 'Real-time delivery tracking and estimates', section: 'other', menuLucide: Package },
  { id: 'checkout' as WidgetId, name: 'Checkout Flow', description: 'Checkout demo with address validation + delivery map', section: 'other', menuLucide: ShoppingBag },
  { id: 'ev-charging' as WidgetId, name: 'EV Charging', description: 'Tesla-like trip planning with chargers + range checks', section: 'other', menuLucide: BatteryCharging },
  { id: 'parking' as WidgetId, name: 'Parking Finder', description: 'Find on-street and off-street parking near a destination', section: 'other', menuLucide: ParkingCircle },
  { id: 'coffee-shop' as WidgetId, name: 'Coffee Shop Finder', description: 'Find nearby coffee shops on a map', section: 'other', menuLucide: Coffee },
  { id: 'construction' as WidgetId, name: 'Construction Heatmap', description: 'Building permit activity heat map powered by Shovels.ai', section: 'other', menuLucide: Hammer },
  { id: 'contractor-finder' as WidgetId, name: 'Contractor Finder', description: 'Find contractors by specialty with coverage maps', section: 'other', menuLucide: HardHat },
  { id: 'property-intel' as WidgetId, name: 'Property Intelligence', description: 'Property data, valuations & AVM heat map powered by ATTOM', section: 'other', menuLucide: LandPlot },
  { id: 'neighborhood-profile' as WidgetId, name: 'Neighborhood Profile', description: 'Demographics, housing, amenities & walkability powered by ATTOM', section: 'other', menuLucide: Building2 },
  { id: 'comp-sales' as WidgetId, name: 'Comparable Sales', description: 'Recent sales near a property, color-coded on a map', section: 'other', menuLucide: DollarSign },
  // — Branded / partner demos ————————————————————————————————
  { id: 'nhl' as WidgetId, name: 'NHL Arena Explorer', description: 'Explore all 32 NHL arenas with nearby amenities', section: 'branded', isCustom: true, menuIcon: '/brand/nhl-shield.svg' },
  { id: 'starbucks' as WidgetId, name: 'Starbucks Finder', description: 'Find nearby Starbucks locations', section: 'branded', menuLucide: Coffee },
  { id: 'instacart' as WidgetId, name: 'Instacart Delivery', description: 'Grocery delivery tracking with Instacart branding', section: 'branded', menuIcon: '/brand/instacart-carrot.svg' },
  { id: 'citibike' as WidgetId, name: 'Citi Bike Finder', description: 'Find available bikes and docking stations', section: 'branded', menuIcon: '/brand/citibike-logo.svg' },
  { id: 'truck-route-planner' as WidgetId, name: 'Zonar Route Planner', description: 'School-bus truck routing demo for Zonar × MapQuest', section: 'branded', isCustom: true, menuIcon: '/brand/zonar-logo.png?v=5' },
];

const SECTION_LABELS: Record<MenuSection, string> = {
  routing: 'Routing & Navigation',
  other: 'Tools & Visualizations',
  branded: 'Branded Demos',
};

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
  const [collapsedSections, setCollapsedSections] = useState<Record<MenuSection, boolean>>({ routing: false, other: false, branded: false });
  const [iconTooltip, setIconTooltip] = useState<{ name: string; top: number; left: number } | null>(null);

  // iPad/tablet-friendly auto-scaling for widgets so they fit the available width.
  const widgetViewportRef = useRef<HTMLDivElement | null>(null);
  const widgetMeasureRef = useRef<HTMLDivElement | null>(null);
  const [widgetScale, setWidgetScale] = useState(1);
  const [scaledHeight, setScaledHeight] = useState<number | null>(null);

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
        if (!urlWidget && prefs.activeWidget) setActiveWidget(prefs.activeWidget);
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
    if (urlWidget && WIDGETS.some(w => w.id === urlWidget)) {
      setActiveWidget(urlWidget);
    }
  }, [urlWidget]);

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

  // Recompute widget scale to fit the available width (especially useful on iPad/tablet).
  useEffect(() => {
    const recompute = () => {
      const viewport = widgetViewportRef.current;
      const measured = widgetMeasureRef.current;
      if (!viewport || !measured) return;

      // Natural (unscaled) dimensions (offset* is not affected by CSS transforms)
      const naturalWidth = measured.offsetWidth;
      const naturalHeight = measured.offsetHeight;
      const availableWidth = viewport.clientWidth;
      if (!naturalWidth || !availableWidth) return;

      // Presentation sizing caps:
      // - Tablet/iPad: keep widgets significantly smaller for demos.
      // - Desktop: only cap the *largest* widgets so they always fit the frame, and don't grow when the menu is collapsed.
      const isTablet = window.matchMedia?.('(min-width: 768px) and (max-width: 1024px)').matches ?? false;
      const isLargeDesktop = window.matchMedia?.('(min-width: 1025px)').matches ?? true;
      const cap = isTablet ? 0.56 : isLargeDesktop ? 0.9 : 1;
      let nextScale = Math.min(cap, availableWidth / naturalWidth);
      if (activeWidget === 'map-styles') {
        setWidgetScale(1);
        setScaledHeight(null);
        return;
      }
      setWidgetScale(nextScale);
      setScaledHeight(Math.round(naturalHeight * nextScale));
    };

    // Run after layout
    const raf = window.requestAnimationFrame(recompute);
    window.addEventListener('resize', recompute);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(recompute) : null;
    if (ro && widgetViewportRef.current) ro.observe(widgetViewportRef.current);
    if (ro && widgetMeasureRef.current) ro.observe(widgetMeasureRef.current);

    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('resize', recompute);
      ro?.disconnect();
    };
  }, [activeWidget, sidebarHidden, darkMode, accentColor, fontFamily, borderRadius, brandingMode, companyName, companyLogo]);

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
    const widgetKey = `${activeWidget}-${demoRegionId}`;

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
        return <DirectionsEmbed key={widgetKey} {...commonProps} {...loc} />;
      case 'truck':
        return <TruckRouting key={widgetKey} {...commonProps} {...loc} />;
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
            waypoints={[]}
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
        return <MultiStopPlanner key={widgetKey} {...commonProps} {...loc} maxStops={50} />;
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
        <div className="w-full flex justify-center" ref={widgetViewportRef}>
          <div
            className="w-full relative"
            style={{
              height: scaledHeight != null ? `${scaledHeight}px` : undefined,
              transition: 'height 180ms ease',
            }}
          >
            <div
              className={
                activeWidget === 'streetview-showcase'
                  ? streetViewShellMaxWidthClass
                  : 'w-full md:w-auto'
              }
              ref={widgetMeasureRef}
              style={{
                position: 'absolute',
                top: 0,
                left: '50%',
                transform: widgetScale < 1 ? `translateX(-50%) scale(${widgetScale})` : 'translateX(-50%)',
                transformOrigin: 'top center',
                transition: 'transform 180ms ease',
                borderRadius:
                  activeWidget === 'streetview-showcase' ? streetViewBorderRadius(borderRadius) : borderRadius,
                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                overflow: 'hidden',
                width: activeWidget === 'streetview-showcase' ? '100%' : 'fit-content',
                maxWidth: activeWidget === 'streetview-showcase' ? undefined : '100%',
              }}
            >
              {renderWidget()}
            </div>
          </div>
        </div>
      </div>
      </GalleryMapBasemapProvider>
    );
  }

  return (
    <GalleryMapBasemapProvider value={galleryMapBasemap}>
    <div className="min-h-screen bg-gray-50 flex" style={{ minHeight: '100vh' }}>
      {/* Mobile overlay */}
      {sidebarMobileOpen && (
        <div className="fixed inset-0 bg-black/40 z-[60] md:hidden" onClick={() => setSidebarMobileOpen(false)} />
      )}

      {/* Sidebar (desktop) — expands to full width or collapses to icon rail */}
      <aside
        className={[
          'bg-white border-r border-gray-200 flex-shrink-0',
          'hidden md:flex md:flex-col',
          'h-screen sticky top-0',
          'transition-[width] duration-200 ease-in-out',
          sidebarHidden ? 'w-[60px]' : 'w-[280px]',
        ].join(' ')}
      >
        {/* Header */}
        <div className={`h-14 flex items-center border-b border-gray-200 ${sidebarHidden ? 'justify-center px-0' : 'justify-between px-3'}`}>
          {!sidebarHidden && (
            <div className="flex items-center gap-2 min-w-0">
              <img src="/brand/mq-directions-arrow.svg" alt="MapQuest" className="w-9 h-9 flex-shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-gray-900 truncate">Widgets</div>
                <div className="text-[11px] text-gray-500 truncate">Pick a widget</div>
              </div>
            </div>
          )}
          <button
            type="button"
            className="p-2 rounded-lg hover:bg-gray-100 text-gray-500 transition-colors"
            onClick={toggleSidebarHidden}
            title={sidebarHidden ? 'Expand menu' : 'Collapse menu'}
          >
            {sidebarHidden ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        {/* Nav — full labels or icon-only depending on collapsed state */}
        <nav className="flex-1 min-h-0 overflow-y-auto p-2 prism-scrollbar">
          {sidebarHidden ? (
            /* ——— Collapsed icon rail ——— */
            <div className="flex flex-col items-center gap-1 pt-1">
              {WIDGETS.filter((w) => !INTERNAL_IDS.has(w.id) || showInternal).map((w) => {
                const isActive = activeWidget === w.id;
                const href = `/?widget=${w.id}`;
                const isBranded = w.section === 'branded';
                return (
                  <Link
                    key={w.id}
                    href={href}
                    onClick={() => handleWidgetSelect(w.id)}
                    onMouseEnter={(e) => {
                      const rect = e.currentTarget.getBoundingClientRect();
                      setIconTooltip({ name: w.name, top: rect.top + rect.height / 2, left: rect.right });
                    }}
                    onMouseLeave={() => setIconTooltip(null)}
                    className={[
                      'relative w-10 h-10 flex items-center justify-center rounded-xl transition-all',
                      isActive ? 'bg-blue-50 ring-1 ring-blue-200' : 'hover:bg-gray-100',
                    ].join(' ')}
                  >
                    <WidgetMenuIcon widget={w} isActive={isActive} accentColor={accentColor} isBranded={isBranded} variant="rail" />
                    {isActive && (
                      <div className="absolute left-0 top-1/2 -translate-y-1/2 w-[3px] h-5 rounded-r-full" style={{ backgroundColor: accentColor }} />
                    )}
                  </Link>
                );
              })}
            </div>
          ) : (
            /* ——— Expanded full menu ——— */
            (['routing', 'other', 'branded'] as MenuSection[]).map((section) => {
              const sectionWidgets = WIDGETS.filter((w) => w.section === section && (!INTERNAL_IDS.has(w.id) || showInternal));
              if (sectionWidgets.length === 0) return null;
              const isCollapsed = collapsedSections[section];
              const hasActive = sectionWidgets.some((w) => w.id === activeWidget);
              return (
                <div key={section}>
                  <button
                    onClick={() => setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))}
                    className="w-full mx-1 mt-3 mb-1 px-2 flex items-center gap-2 group cursor-pointer"
                  >
                    <ChevronDown className={`w-3 h-3 text-gray-400 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 group-hover:text-gray-600 transition-colors">
                      {SECTION_LABELS[section]}
                    </span>
                    <div className="flex-1 h-px bg-gray-200" />
                    {isCollapsed && hasActive && (
                      <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: accentColor }} />
                    )}
                  </button>
                  {!isCollapsed && sectionWidgets.map((w) => {
                    const isActive = activeWidget === w.id;
                    const href = `/?widget=${w.id}`;
                    const isBranded = section === 'branded';
                    return (
                      <Link
                        key={w.id}
                        href={href}
                        onClick={() => handleWidgetSelect(w.id)}
                        className={[
                          'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all',
                          isActive ? 'bg-blue-50 border border-blue-200' : 'hover:bg-gray-50 border border-transparent',
                        ].join(' ')}
                      >
                        <WidgetMenuIcon widget={w} isActive={isActive} accentColor={accentColor} isBranded={isBranded} />
                        <div className="min-w-0 flex-1">
                          <div className={`text-sm font-medium truncate ${isActive ? 'text-blue-700' : 'text-gray-900'}`}>
                            {w.name}
                          </div>
                          <div className="text-xs text-gray-500 truncate">{w.description}</div>
                        </div>
                        {isActive && <Check className="w-4 h-4 text-blue-500 flex-shrink-0" />}
                      </Link>
                    );
                  })}
                </div>
              );
            })
          )}
        </nav>

        {/* Fixed tooltip for collapsed icon rail (rendered outside overflow container) */}
        {sidebarHidden && iconTooltip && (
          <div
            className="pointer-events-none fixed px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-xs font-medium whitespace-nowrap shadow-lg z-[9999]"
            style={{ top: iconTooltip.top, left: iconTooltip.left + 8, transform: 'translateY(-50%)' }}
          >
            {iconTooltip.name}
            <div className="absolute right-full top-1/2 -translate-y-1/2 border-[5px] border-transparent border-r-gray-900" />
          </div>
        )}
      </aside>

      {/* Mobile drawer */}
      <aside
        className={[
          'fixed top-0 bottom-0 left-0 bg-white border-r border-gray-200 z-[70] w-[280px] md:hidden',
          sidebarMobileOpen ? 'translate-x-0' : '-translate-x-full',
          'transition-transform',
        ].join(' ')}
      >
        <div className="h-14 px-4 flex items-center justify-between border-b border-gray-200">
          <div className="text-sm font-semibold text-gray-900">Widgets</div>
          <button className="p-2 rounded-lg hover:bg-gray-100 text-gray-600" onClick={() => setSidebarMobileOpen(false)}>
            <X className="w-4 h-4" />
          </button>
        </div>
        <nav className="h-[calc(100%-56px)] overflow-y-auto p-2 prism-scrollbar">
          {(['routing', 'other', 'branded'] as MenuSection[]).map((section) => {
            const sectionWidgets = WIDGETS.filter((w) => w.section === section && (!INTERNAL_IDS.has(w.id) || showInternal));
            if (sectionWidgets.length === 0) return null;
            const isCollapsed = collapsedSections[section];
            const hasActive = sectionWidgets.some((w) => w.id === activeWidget);
            return (
              <div key={section}>
                <button
                  onClick={() => setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }))}
                  className="w-full mx-1 mt-3 mb-1 px-2 flex items-center gap-2 group cursor-pointer"
                >
                  <ChevronDown className={`w-3 h-3 text-gray-400 transition-transform ${isCollapsed ? '-rotate-90' : ''}`} />
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 group-hover:text-gray-600 transition-colors">
                    {SECTION_LABELS[section]}
                  </span>
                  <div className="flex-1 h-px bg-gray-200" />
                  {isCollapsed && hasActive && (
                    <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ backgroundColor: accentColor }} />
                  )}
                </button>
                {!isCollapsed && sectionWidgets.map((w) => {
                  const isActive = activeWidget === w.id;
                  const href = `/?widget=${w.id}`;
                  const isBranded = section === 'branded';
                  return (
                    <Link
                      key={w.id}
                      href={href}
                      onClick={() => handleWidgetSelect(w.id)}
                      className={[
                        'w-full flex items-center gap-3 px-3 py-2.5 rounded-xl transition-all',
                        isActive ? 'bg-blue-50 border border-blue-200' : 'hover:bg-gray-50 border border-transparent',
                      ].join(' ')}
                    >
                      <WidgetMenuIcon widget={w} isActive={isActive} accentColor={accentColor} isBranded={isBranded} />
                      <div className="min-w-0 flex-1">
                        <div className={`text-sm font-medium truncate ${isActive ? 'text-blue-700' : 'text-gray-900'}`}>{w.name}</div>
                        <div className="text-xs text-gray-500 truncate">{w.description}</div>
                      </div>
                      {isActive && <Check className="w-4 h-4 text-blue-500 flex-shrink-0" />}
                    </Link>
                  );
                })}
              </div>
            );
          })}
        </nav>
      </aside>

      {/* Main */}
      <div className="flex-1 min-w-0">
        <div className="p-2 md:p-6">
          <div className="max-w-[min(100%,2400px)] mx-auto">
            {/* Header: toolbar only (no widget title in the canvas) */}
            <div className="mb-6 flex w-full items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <button
                  className="md:hidden p-2.5 rounded-xl bg-white text-gray-600 shadow-lg shadow-gray-200/80 hover:shadow-xl hover:bg-gray-50 transition-all"
                  onClick={() => setSidebarMobileOpen(true)}
                  title="Open widget menu"
                >
                  <Menu className="w-5 h-5" />
                </button>
              </div>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  onClick={copyPermalink}
                  className="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-white text-gray-600 shadow-lg shadow-gray-200/80 hover:shadow-xl hover:bg-gray-50 transition-all"
                  title="Copy shareable widget link"
                >
                  {copiedLink ? <Check className="w-4 h-4 text-green-500" /> : <Link2 className="w-4 h-4" />}
                  <span className="hidden sm:inline text-sm">{copiedLink ? 'Copied!' : 'Share'}</span>
                </button>
                <button
                  onClick={() => setDarkMode(!darkMode)}
                  className="p-2.5 rounded-xl bg-white text-gray-600 shadow-lg shadow-gray-200/80 hover:shadow-xl hover:bg-gray-50 transition-all"
                  title={darkMode ? 'Switch to light mode' : 'Switch to dark mode'}
                >
                  {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
                </button>
                <a
                  href="/embed-guide.html"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium bg-white text-gray-600 shadow-lg shadow-gray-200/80 hover:shadow-xl hover:bg-gray-50 transition-all no-underline"
                  title="Embedding guide for customers"
                >
                  <BookOpen className="w-4 h-4" />
                  <span className="hidden sm:inline">Embed Guide</span>
                </a>
                <button
                  onClick={() => setShowSettings(true)}
                  className="flex items-center gap-2 px-4 py-2.5 rounded-xl font-medium bg-white text-gray-600 shadow-lg shadow-gray-200/80 hover:shadow-xl hover:bg-gray-50 transition-all"
                >
                  <Settings className="w-4 h-4" />
                  <span className="hidden sm:inline">Customize</span>
                </button>
              </div>
            </div>

            {/* Widget Display (auto-scales on iPad/tablet to prevent clipping) */}
            <div
              className={`relative z-10 flex w-full justify-center ${isTruckRouteDemo ? 'px-2' : ''} ${isMapStylesDemo ? 'px-1' : ''} ${showSettings && settingsTab !== 'theme' ? 'invisible pointer-events-none' : ''}`}
              aria-hidden={showSettings}
              ref={widgetViewportRef}
            >
              <div
                className="relative w-full"
                style={{
                  height: !isMapStylesDemo
                    ? `${scaledHeight ?? 640}px`
                    : undefined,
                  minHeight: !isMapStylesDemo
                    ? `${scaledHeight ?? 640}px`
                    : undefined,
                  transition: 'height 180ms ease',
                }}
              >
                {isMapStylesDemo ? (
                  <div
                    ref={widgetMeasureRef}
                    className="mx-auto flex w-full min-w-0 max-w-[1560px] flex-col gap-5 xl:flex-row xl:items-start xl:justify-center"
                  >
                    <div
                      className="w-full min-w-0 xl:flex-1 xl:max-w-[1120px]"
                      style={{
                        borderRadius,
                        boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                        overflow: 'hidden',
                      }}
                    >
                      {renderWidget()}
                    </div>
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
                  <div
                    ref={widgetMeasureRef}
                    className="flex flex-col xl:flex-row gap-5 items-stretch xl:items-start"
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: '50%',
                      transform:
                        widgetScale < 1
                          ? `translateX(-50%) scale(${widgetScale})`
                          : 'translateX(-50%)',
                      transformOrigin: 'top center',
                      transition: 'transform 180ms ease',
                      width: 'fit-content',
                    }}
                  >
                    <div
                      className="flex-shrink-0"
                      style={{
                        borderRadius,
                        boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                        overflow: 'hidden',
                      }}
                    >
                      {renderWidget()}
                    </div>
                    <TruckRoutePlannerApiPanel
                      trace={truckRouteTrace}
                      darkMode={darkMode}
                      borderRadius={borderRadius}
                      className="w-full xl:w-[400px] xl:flex-shrink-0 xl:sticky xl:top-20 xl:self-start"
                    />
                  </div>
                ) : (
                  <div
                    ref={widgetMeasureRef}
                    className={
                      isStreetViewPlayground
                        ? streetViewShellMaxWidthClass
                        : 'w-full max-w-full md:w-auto'
                    }
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: '50%',
                      transform:
                        widgetScale < 1
                          ? `translateX(-50%) scale(${widgetScale})`
                          : 'translateX(-50%)',
                      transformOrigin: 'top center',
                      transition: 'transform 180ms ease',
                      borderRadius: isStreetViewPlayground ? streetViewBorderRadius(borderRadius) : borderRadius,
                      boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)',
                      overflow: 'hidden',
                      width: isStreetViewPlayground ? '100%' : 'fit-content',
                      maxWidth: isStreetViewPlayground ? undefined : '100%',
                    }}
                  >
                    {renderWidget()}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>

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