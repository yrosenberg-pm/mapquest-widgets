// components/widgets/NeighborhoodScore.tsx
'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  MapPin, Navigation, Loader2, ChevronRight, ChevronLeft, ChevronDown, ChevronUp,
  ShoppingCart, Utensils, Coffee, Trees, Dumbbell, GraduationCap, Pill, Building2,
  Bus, LucideIcon,
  HeartPulse, Baby, Dog, Store, Wine, Zap, Footprints, Briefcase, BatteryCharging, Bike, Car
} from 'lucide-react';
import { geocode, fetchNtpoisPlacePool, getDirections } from '@/lib/mapquest';
import { matchesMqCategoryFromNormalized } from '@/lib/mapquestPoiMatch';
import { decodeHereFlexiblePolyline } from '@/lib/hereFlexiblePolyline';
import MapQuestMap from './MapQuestMap';
import MapQuestPoweredLogo from './MapQuestPoweredLogo';
import AddressAutocomplete from '../AddressAutocomplete';
import WidgetHeader from './WidgetHeader';
import { resolveMapCenter, type DemoMapProps } from '@/lib/demo/mapDefaults';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';

interface Category {
  id: string;
  name: string;
  icon: LucideIcon;
  group: string;
  mqCategory: string;
  weight: number;
}

type ThresholdType = 'standard' | 'walkable';

interface CategoryConfig {
  idealCount: number;
  searchRadius: number;
  thresholdType: ThresholdType;
}

interface POI {
  distance: number;
  name: string;
  lat?: number;
  lng?: number;
}

interface CategoryScore {
  category: Category;
  score: number;
  description: string;
  places: POI[];
  poiCount: number;
  closestDistance: number;
  error?: boolean;
}

interface NeighborhoodScoreProps extends DemoMapProps {
  address?: string;
  lat?: number;
  lng?: number;
  categories?: Category[];
  accentColor?: string;
  darkMode?: boolean;
  showBranding?: boolean;
  companyName?: string;
  companyLogo?: string;
  fontFamily?: string;
  borderRadius?: string;
  onScoreCalculated?: (result: { overall: number; categories: CategoryScore[] }) => void;
}

const DEFAULT_CATEGORIES: Category[] = [
  { id: 'grocery', name: 'Groceries', icon: ShoppingCart, group: 'Amenities', mqCategory: 'multi:sic:541105,sic:541101,sic:541103,grocery store,supermarket', weight: 3 },
  { id: 'restaurant', name: 'Restaurants', icon: Utensils, group: 'Amenities', mqCategory: 'q:restaurant', weight: 2 },
  { id: 'coffee', name: 'Coffee Shops', icon: Coffee, group: 'Amenities', mqCategory: 'multi:sic:581214,sic:581228,q:coffee,q:coffee shop', weight: 1 },
  { id: 'shopping', name: 'Shopping', icon: Store, group: 'Amenities', mqCategory: 'multi:sic:531101,sic:531102,sic:531104,sic:533101,q:shopping mall,q:department store,q:retail store', weight: 1 },
  { id: 'pharmacy', name: 'Pharmacy', icon: Pill, group: 'Amenities', mqCategory: 'sic:591205', weight: 2 },
  { id: 'banks', name: 'Banks', icon: Building2, group: 'Amenities', mqCategory: 'multi:sic:602101,q:bank,q:credit union', weight: 1 },
  { id: 'parks', name: 'Parks', icon: Trees, group: 'Lifestyle', mqCategory: 'multi:sic:799601,sic:799604,sic:799951,sic:799971,q:playground,q:public park,q:recreation center', weight: 2 },
  { id: 'fitness', name: 'Fitness', icon: Dumbbell, group: 'Lifestyle', mqCategory: 'sic:799101', weight: 1 },
  { id: 'nightlife', name: 'Nightlife', icon: Wine, group: 'Lifestyle', mqCategory: 'multi:sic:581301,q:bar,q:nightclub,q:theater,q:entertainment venue', weight: 1 },
  { id: 'petFriendly', name: 'Pet-Friendly', icon: Dog, group: 'Lifestyle', mqCategory: 'multi:sic:074201,sic:074220,sic:599902,sic:599969,sic:599929,q:dog park,q:pet store,q:veterinary,q:pet supplies,q:animal hospital,q:pet grooming', weight: 1 },
  { id: 'healthcare', name: 'Healthcare', icon: HeartPulse, group: 'Healthcare', mqCategory: 'multi:sic:801101,sic:806201,hospital,urgent care,medical clinic', weight: 3 },
  { id: 'schools', name: 'Schools', icon: GraduationCap, group: 'Education', mqCategory: 'multi:sic:821101,sic:821102,sic:821103,sic:821104,sic:822101', weight: 2 },
  { id: 'daycare', name: 'Daycare', icon: Baby, group: 'Education', mqCategory: 'multi:sic:835101,sic:835071,sic:835999,q:preschool,q:daycare,q:child care,q:nursery school', weight: 2 },
  { id: 'publicTransit', name: 'Public Transit', icon: Bus, group: 'Transportation', mqCategory: 'multi:sic:411101,sic:411104,sic:411201,sic:401101,sic:413101,sic:448301,metro station,subway,train station,light rail,trolley,streetcar,ferry terminal,transit center,amtrak,commuter rail', weight: 2 },
  { id: 'evCharging', name: 'EV Charging', icon: Zap, group: 'Transportation', mqCategory: 'multi:sic:554112,q:ev charging,q:charging station', weight: 1 },
];

const GROCERY_NAME_BLOCKLIST = [
  'apple', 'microsoft', 'google', 'best buy', 'target mobile',
  'verizon', 'at&t', 't-mobile', 'sprint', 'gamestop',
  'foot locker', 'nike', 'adidas', 'lululemon', 'gap',
  'banana republic', 'old navy', 'h&m', 'zara', 'forever 21',
  'sephora', 'ulta', 'mac cosmetics', 'bath & body works',
  'victoria\'s secret', 'pink', 'american eagle', 'hollister',
  'abercrombie', 'express', 'buckle', 'zumiez', 'hot topic',
  'spencer\'s', 'build-a-bear', 'claire\'s', 'piercing pagoda',
  'kay jewelers', 'jared', 'zales', 'pandora', 'swarovski',
  'tesla', 'bmw', 'mercedes', 'lexus', 'audi', 'porsche',
];

const STANDARD_THRESHOLDS = [
  { maxDistance: 0.12, score: 5 },  // ~630 ft — strong walk / short drive
  { maxDistance: 0.32, score: 4 },
  { maxDistance: 0.72, score: 3 },
  { maxDistance: 1.25, score: 2 },
  { maxDistance: 2.0, score: 1 },
];

const WALKABLE_THRESHOLDS = [
  { maxDistance: 0.07, score: 5 },
  { maxDistance: 0.17, score: 4 },
  { maxDistance: 0.38, score: 3 },
  { maxDistance: 0.65, score: 2 },
  { maxDistance: 0.95, score: 1 },
];

function getClosestScore(distance: number, thresholdType: ThresholdType): number {
  const thresholds = thresholdType === 'walkable' ? WALKABLE_THRESHOLDS : STANDARD_THRESHOLDS;
  for (const t of thresholds) {
    if (distance <= t.maxDistance) return t.score;
  }
  return 0;
}

function haversineMiles(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 3959;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

const categoryConfigs: Record<string, CategoryConfig> = {
  grocery: { idealCount: 3, searchRadius: 2, thresholdType: 'standard' },
  restaurant: { idealCount: 10, searchRadius: 2, thresholdType: 'standard' },
  coffee: { idealCount: 5, searchRadius: 1, thresholdType: 'walkable' },
  shopping: { idealCount: 5, searchRadius: 2, thresholdType: 'standard' },
  pharmacy: { idealCount: 2, searchRadius: 2, thresholdType: 'standard' },
  banks: { idealCount: 2, searchRadius: 2, thresholdType: 'standard' },
  parks: { idealCount: 3, searchRadius: 1, thresholdType: 'walkable' },
  fitness: { idealCount: 3, searchRadius: 2, thresholdType: 'standard' },
  nightlife: { idealCount: 5, searchRadius: 2, thresholdType: 'standard' },
  petFriendly: { idealCount: 5, searchRadius: 3, thresholdType: 'standard' },
  healthcare: { idealCount: 3, searchRadius: 3, thresholdType: 'standard' },
  schools: { idealCount: 3, searchRadius: 2, thresholdType: 'standard' },
  daycare: { idealCount: 3, searchRadius: 2, thresholdType: 'standard' },
  publicTransit: { idealCount: 5, searchRadius: 2, thresholdType: 'walkable' },
  evCharging: { idealCount: 3, searchRadius: 3, thresholdType: 'standard' },
};

const categoryColors: Record<string, string> = {
  // One distinct hue per category (600-weight for white-icon contrast);
  // the four old near-identical purples are split across teal/indigo/violet/fuchsia.
  grocery: '#0d9488',
  restaurant: '#e11d48',
  coffee: '#b45309',
  shopping: '#ea580c',
  pharmacy: '#0891b2',
  banks: '#2563eb',
  parks: '#16a34a',
  fitness: '#db2777',
  nightlife: '#7c3aed',
  petFriendly: '#c026d3',
  healthcare: '#dc2626',
  schools: '#4f46e5',
  daycare: '#f472b6',
  publicTransit: '#0284c7',
  evCharging: '#65a30d',
};

const CATEGORY_ICON_SVG: Record<string, string> = {
  // Inner SVG of the matching lucide-react icon (24x24 viewBox), so map pins
  // show exactly the same glyph as the category rows in the panel.
  grocery: '<circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/>',
  restaurant: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  coffee: '<path d="M10 2v2"/><path d="M14 2v2"/><path d="M16 8a1 1 0 0 1 1 1v8a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V9a1 1 0 0 1 1-1h14a4 4 0 1 1 0 8h-1"/><path d="M6 2v2"/>',
  shopping: '<path d="M15 21v-5a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v5"/><path d="M17.774 10.31a1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.451 0 1.12 1.12 0 0 0-1.548 0 2.5 2.5 0 0 1-3.452 0 1.12 1.12 0 0 0-1.549 0 2.5 2.5 0 0 1-3.77-3.248l2.889-4.184A2 2 0 0 1 7 2h10a2 2 0 0 1 1.653.873l2.895 4.192a2.5 2.5 0 0 1-3.774 3.244"/><path d="M4 10.95V19a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8.05"/>',
  pharmacy: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
  banks: '<path d="M10 12h4"/><path d="M10 8h4"/><path d="M14 21v-3a2 2 0 0 0-4 0v3"/><path d="M6 10H4a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-2"/><path d="M6 21V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16"/>',
  parks: '<path d="M10 10v.2A3 3 0 0 1 8.9 16H5a3 3 0 0 1-1-5.8V10a3 3 0 0 1 6 0Z"/><path d="M7 16v6"/><path d="M13 19v3"/><path d="M12 19h8.3a1 1 0 0 0 .7-1.7L18 14h.3a1 1 0 0 0 .7-1.7L16 9h.2a1 1 0 0 0 .8-1.7L13 3l-1.4 1.5"/>',
  fitness: '<path d="M17.596 12.768a2 2 0 1 0 2.829-2.829l-1.768-1.767a2 2 0 0 0 2.828-2.829l-2.828-2.828a2 2 0 0 0-2.829 2.828l-1.767-1.768a2 2 0 1 0-2.829 2.829z"/><path d="m2.5 21.5 1.4-1.4"/><path d="m20.1 3.9 1.4-1.4"/><path d="M5.343 21.485a2 2 0 1 0 2.829-2.828l1.767 1.768a2 2 0 1 0 2.829-2.829l-6.364-6.364a2 2 0 1 0-2.829 2.829l1.768 1.767a2 2 0 0 0-2.828 2.829z"/><path d="m9.6 14.4 4.8-4.8"/>',
  nightlife: '<path d="M8 22h8"/><path d="M7 10h10"/><path d="M12 15v7"/><path d="M12 15a5 5 0 0 0 5-5c0-2-.5-4-2-8H9c-1.5 4-2 6-2 8a5 5 0 0 0 5 5Z"/>',
  petFriendly: '<path d="M11.25 16.25h1.5L12 17z"/><path d="M16 14v.5"/><path d="M4.42 11.247A13.152 13.152 0 0 0 4 14.556C4 18.728 7.582 21 12 21s8-2.272 8-6.444a11.702 11.702 0 0 0-.493-3.309"/><path d="M8 14v.5"/><path d="M8.5 8.5c-.384 1.05-1.083 2.028-2.344 2.5-1.931.722-3.576-.297-3.656-1-.113-.994 1.177-6.53 4-7 1.923-.321 3.651.845 3.651 2.235A7.497 7.497 0 0 1 14 5.277c0-1.39 1.844-2.598 3.767-2.277 2.823.47 4.113 6.006 4 7-.08.703-1.725 1.722-3.656 1-1.261-.472-1.855-1.45-2.239-2.5"/>',
  healthcare: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"/><path d="M3.22 13H9.5l.5-1 2 4.5 2-7 1.5 3.5h5.27"/>',
  schools: '<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0z"/><path d="M22 10v6"/><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"/>',
  daycare: '<path d="M10 16c.5.3 1.2.5 2 .5s1.5-.2 2-.5"/><path d="M15 12h.01"/><path d="M19.38 6.813A9 9 0 0 1 20.8 10.2a2 2 0 0 1 0 3.6 9 9 0 0 1-17.6 0 2 2 0 0 1 0-3.6A9 9 0 0 1 12 3c2 0 3.5 1.1 3.5 2.5s-.9 2.5-2 2.5c-.8 0-1.5-.4-1.5-1"/><path d="M9 12h.01"/>',
  publicTransit: '<path d="M8 6v6"/><path d="M15 6v6"/><path d="M2 12h19.6"/><path d="M18 18h3s.5-1.7.8-2.8c.1-.4.2-.8.2-1.2 0-.4-.1-.8-.2-1.2l-1.4-5C20.1 6.8 19.1 6 18 6H4a2 2 0 0 0-2 2v10h3"/><circle cx="7" cy="18" r="2"/><path d="M9 18h5"/><circle cx="16" cy="18" r="2"/>',
  evCharging: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"/>',
};

/** Circular map pins (same language as Coffee Shop Finder). */
/** Darken a #rrggbb color by the given factor (0-1) for the selected-pin emphasis. */
function darkenHex(hex: string, factor = 0.28): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const ch = (v: number) => Math.max(0, Math.round(v * (1 - factor)));
  return `#${[ch(n >> 16), ch((n >> 8) & 255), ch(n & 255)]
    .map((v) => v.toString(16).padStart(2, '0'))
    .join('')}`;
}

function categoryRoundPinSvg(categoryId: string, color: string, isHighlighted: boolean): string {
  const size = isHighlighted ? 45 : 35;
  const r = isHighlighted ? 19 : 15.5;
  const cx = size / 2;
  const cy = size / 2;
  const iconSvg = CATEGORY_ICON_SVG[categoryId] || '';
  const strokeW = isHighlighted ? 3 : 2.5;
  const iconBox = size * 0.52;
  const iconScale = iconBox / 24;
  const iconOffset = (size - iconBox) / 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" stroke="white" stroke-width="${strokeW}"/>
    <g transform="translate(${iconOffset}, ${iconOffset}) scale(${iconScale})" fill="none" stroke="white" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${iconSvg}</g>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}


/** 0–5: calibrated so suburbs with real walkable amenity spread (e.g. 0.3–0.6 mi) land ~3–4, strong urban higher, rural lower. */
function calculateCategoryScore(pois: POI[], config: CategoryConfig): number {
  if (pois.length === 0) return 0;

  const sorted = [...pois].sort((a, b) => a.distance - b.distance);
  const closestDistance = sorted[0].distance;
  const closestScore = getClosestScore(closestDistance, config.thresholdType);

  const kMed = Math.min(5, sorted.length);
  const medianIdx = Math.floor((kMed - 1) / 2);
  const medianDistance = sorted[medianIdx].distance;
  const medianProximityScore = getClosestScore(medianDistance, config.thresholdType);

  const effectiveCount = Math.min(sorted.length, config.idealCount * 3 + 4);
  const densityScore =
    (5 * effectiveCount) / (effectiveCount + config.idealCount * 1.15);

  const proximityBlend = closestScore * 0.45 + medianProximityScore * 0.22;
  const raw = proximityBlend + densityScore * 0.33;

  const rounded = Math.round(Math.min(5, Math.max(0, raw)) * 10) / 10;
  return rounded;
}

function calculateOverallScore(categoryScores: CategoryScore[]): number {
  let weightSum = 0;
  let weighted = 0;
  for (const cs of categoryScores) {
    if (cs.error) continue;
    const w = Math.max(1, cs.category.weight);
    weightSum += w;
    weighted += w * cs.score;
  }
  if (weightSum === 0) return 0;
  return Math.round((weighted / weightSum) * 10) / 10;
}

export default function NeighborhoodScore({
  address: initialAddress = '',
  lat: initialLat,
  lng: initialLng,
  categories = DEFAULT_CATEGORIES,
  accentColor = '#6366f1',
  darkMode = false,
  showBranding = true,
  companyName,
  companyLogo,
  fontFamily,
  onScoreCalculated,
  defaultMapCenter,
}: NeighborhoodScoreProps) {
  const [address, setAddress] = useState(initialAddress);
  const [location, setLocation] = useState<{ lat: number; lng: number } | null>(
    initialLat && initialLng ? { lat: initialLat, lng: initialLng } : null
  );
  const [scores, setScores] = useState<CategoryScore[]>([]);
  const [overallScore, setOverallScore] = useState<number | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<CategoryScore | null>(null);
  const [selectedPlace, setSelectedPlace] = useState<POI | null>(null);
  const [expandedCategories, setExpandedCategories] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mapFitBounds, setMapFitBounds] = useState<{ north: number; south: number; east: number; west: number } | undefined>(undefined);
  const [mapZoomToLocation, setMapZoomToLocation] = useState<{ lat: number; lng: number; zoom?: number } | undefined>(undefined);
  const [mapZoom, setMapZoom] = useState(14);
  const handleMapBoundsChange = useCallback((b: { zoom: number }) => setMapZoom(b.zoom), []);
  const placeItemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());

  // Walkability isoline state
  const [showWalkability, setShowWalkability] = useState(false);
  const [walkabilityPolygons, setWalkabilityPolygons] = useState<Array<{ coordinates: { lat: number; lng: number }[]; color: string; label: string }>>([]);
  const [walkabilityLoading, setWalkabilityLoading] = useState(false);

  // Commute time state
  const [workAddress, setWorkAddress] = useState('');
  const [workLocation, setWorkLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [commuteData, setCommuteData] = useState<{
    driveMinutes: number; transitMinutes: number | null;
    walkMinutes: number | null; bikeMinutes: number | null;
    distanceMiles: number;
  } | null>(null);
  const [commuteLoading, setCommuteLoading] = useState(false);

  const fetchWalkabilityIsolines = useCallback(async (loc: { lat: number; lng: number }) => {
    setWalkabilityLoading(true);
    try {
      const params = new URLSearchParams({
        endpoint: 'isoline',
        origin: `${loc.lat},${loc.lng}`,
        rangeType: 'time',
        rangeValues: '600,1200',
        transportMode: 'pedestrian',
      });
      const res = await fetch(`/api/here?${params}`);
      if (!res.ok) throw new Error('Isoline fetch failed');
      const data = await res.json();
      const polys: typeof walkabilityPolygons = [];
      const labels = ['10-min walk', '20-min walk'];
      const colors = ['#3b82f6', '#93c5fd'];
      if (data.isolines) {
        data.isolines.forEach((iso: any, idx: number) => {
          if (iso.polygons?.[0]?.outer) {
            const decoded = decodeHereFlexiblePolyline(iso.polygons[0].outer);
            polys.push({
              coordinates: decoded.points.map(p => ({ lat: p.lat, lng: p.lng })),
              color: colors[idx] || '#3b82f6',
              label: labels[idx] || `${(idx + 1) * 10}-min`,
            });
          }
        });
      }
      setWalkabilityPolygons(polys);
    } catch {
      setWalkabilityPolygons([]);
    } finally {
      setWalkabilityLoading(false);
    }
  }, []);

  const calculateCommute = useCallback(async () => {
    if (!location || !workLocation) return;
    setCommuteLoading(true);
    try {
      const fromStr = `${location.lat},${location.lng}`;
      const toStr = `${workLocation.lat},${workLocation.lng}`;

      const [driveResult, walkResult, bikeResult] = await Promise.all([
        getDirections(fromStr, toStr, 'fastest'),
        getDirections(fromStr, toStr, 'pedestrian').catch(() => null),
        getDirections(fromStr, toStr, 'bicycle').catch(() => null),
      ]);

      const driveSec = (driveResult?.time || 0) * 60;
      const driveDist = driveResult?.distance || 0;

      let transitMin: number | null = null;
      try {
        const transitParams = new URLSearchParams({
          endpoint: 'transit',
          origin: `${location.lat},${location.lng}`,
          destination: `${workLocation.lat},${workLocation.lng}`,
        });
        const transitRes = await fetch(`/api/here?${transitParams}`);
        const transitData = await transitRes.json();
        const transitRoute = transitData.routes?.[0];
        if (transitRoute) {
          const totalSec = transitRoute.sections?.reduce((sum: number, s: any) => sum + (s.travelSummary?.duration || 0), 0) || 0;
          transitMin = Math.round(totalSec / 60);
        }
      } catch { /* transit not always available */ }

      const walkMin = walkResult?.time ? Math.round((walkResult.time * 60) / 60) : null;
      const bikeMin = bikeResult?.time ? Math.round((bikeResult.time * 60) / 60) : null;

      setCommuteData({
        driveMinutes: Math.round(driveSec / 60),
        transitMinutes: transitMin,
        walkMinutes: walkMin,
        bikeMinutes: bikeMin,
        distanceMiles: Math.round(driveDist * 10) / 10,
      });
    } catch {
      setCommuteData(null);
    } finally {
      setCommuteLoading(false);
    }
  }, [location, workLocation]);


  // Keep Tailwind classes for AddressAutocomplete compatibility
  const inputBg = darkMode ? 'bg-gray-700' : 'bg-gray-50';
  const textColor = darkMode ? 'text-white' : 'text-gray-900';
  const mutedText = darkMode ? 'text-gray-200' : 'text-gray-500';
  const borderColor = darkMode ? 'border-gray-700' : 'border-gray-200';
  const border = 'var(--border-subtle)';
  const textMain = darkMode ? '#F1F5F9' : 'var(--text-main)';
  const textMuted = darkMode ? '#A8B8CC' : 'var(--text-muted)';
  const buttonMuted = darkMode ? '#94A3B8' : 'var(--text-muted)';
  const bgWidget = 'var(--bg-widget)';

  const calculateScores = async () => {
    let loc = location;

    if (!loc && address) {
      try {
        const result = await geocode(address);
        if (result && result.lat && result.lng) {
          loc = { lat: result.lat, lng: result.lng };
          setLocation(loc);
        } else {
          setError('Address not found');
          return;
        }
      } catch {
        setError('Could not find address');
        return;
      }
    }

    if (!loc) {
      setError('Please enter an address');
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const maxFallbackRadius = Math.max(
        ...categories
          .filter((c) => c.id !== 'publicTransit')
          .map((c) => (categoryConfigs[c.id] || { searchRadius: 2 }).searchRadius),
        2,
      );
      const radiusForApiAll = maxFallbackRadius;

      let ntpoisPool: Awaited<ReturnType<typeof fetchNtpoisPlacePool>> = [];
      if (categories.some((c) => c.id !== 'publicTransit')) {
        ntpoisPool = await fetchNtpoisPlacePool(loc.lat, loc.lng, radiusForApiAll, 2500);
      }

      const rawCategoryScores = await Promise.all(
        categories.map(async (category) => {
            try {
              const config = categoryConfigs[category.id] || { idealCount: 3, searchRadius: 2, thresholdType: 'standard' as ThresholdType };

              if (category.id === 'publicTransit') {
                const transitRadiusMi = Math.max(config.searchRadius, 2);
                const fetchRadius = Math.round(Math.max(transitRadiusMi, 2) * 1609.34);
                const inStr = `${loc.lat},${loc.lng};r=${fetchRadius}`;
                const res = await fetch(`/api/here?endpoint=stations&in=${encodeURIComponent(inStr)}&maxPlaces=50`);
                if (!res.ok) throw new Error('Station search failed');
                const data = await res.json();

                const RAIL_MODES = new Set(['subway', 'metro', 'lightRail', 'tram', 'monorail',
                  'regionalTrain', 'intercityTrain', 'highSpeedTrain', 'cityTrain', 'train', 'rail']);

                interface StationPOI extends POI { isRail: boolean }

                let allStations: StationPOI[] = (data.stations || []).map((s: any) => {
                  const sLat = s.place?.location?.lat ?? s.place?.lat ?? 0;
                  const sLng = s.place?.location?.lng ?? s.place?.lng ?? 0;
                  const dist = haversineMiles(loc!.lat, loc!.lng, sLat, sLng);
                  const transports: any[] = s.transports || s.place?.transports || [];
                  const modeNames = transports.map((t: any) => t.mode || t.name || '').filter(Boolean);
                  const uniqueModes = [...new Set(modeNames)];
                  const isRail = uniqueModes.some(m => RAIL_MODES.has(m));
                  const modeStr = uniqueModes.length > 0 ? ` (${uniqueModes.join(', ')})` : '';
                  return {
                    distance: Math.round(dist * 100) / 100,
                    name: (s.place?.name || s.name || 'Transit Stop') + modeStr,
                    lat: sLat || undefined,
                    lng: sLng || undefined,
                    isRail,
                  };
                }).filter((p: StationPOI) => p.distance > 0 && p.distance <= transitRadiusMi);

                const railStations = allStations.filter(s => s.isRail).sort((a, b) => a.distance - b.distance);
                const busStations = allStations.filter(s => !s.isRail).sort((a, b) => a.distance - b.distance);
                const stationPois: POI[] = [...railStations, ...busStations];

                const poiCount = stationPois.length;
                const closestDistance = poiCount > 0 ? Math.min(...stationPois.map(p => p.distance)) : Infinity;
                const score = calculateCategoryScore(stationPois, config);
                let description: string;
                const railCount = railStations.length;
                if (score >= 4) description = `Excellent transit access${railCount > 0 ? ` — ${railCount} subway/rail station${railCount > 1 ? 's' : ''}` : ''}`;
                else if (score >= 3) description = `Good transit options${railCount > 0 ? ` — ${railCount} subway/rail` : ''}`;
                else if (score >= 2) description = 'Some transit stops available';
                else if (score >= 1) description = 'Limited transit in this area';
                else description = 'No transit stops found nearby';
                return { category, score, description, places: stationPois, poiCount, closestDistance };
              }

              const places = ntpoisPool.filter((row) =>
                matchesMqCategoryFromNormalized(
                  {
                    name: row.name,
                    sic: row.sic,
                    sicName: row.sicName,
                    sicNameExt: row.sicNameExt,
                  },
                  category.mqCategory,
                ),
              );

              if (!places || places.length === 0) {
                return {
                  category,
                  score: 0,
                  description: 'None found nearby',
                  places: [],
                  poiCount: 0,
                  closestDistance: Infinity,
                };
              }

              const pois: POI[] = places
                .map(p => {
                  let lat: number | undefined;
                  let lng: number | undefined;

                  if (p.place?.geometry?.coordinates) {
                    const coords = p.place.geometry.coordinates;
                    if (coords && coords.length >= 2) {
                      lng = coords[0];
                      lat = coords[1];
                    }
                  }

                  const pl: any = p.place;
                  if (lat == null || lng == null) {
                    if (pl?.latLng?.lat != null && pl?.latLng?.lng != null) {
                      lat = pl.latLng.lat;
                      lng = pl.latLng.lng;
                    } else if (pl?.displayLatLng?.lat != null && pl?.displayLatLng?.lng != null) {
                      lat = pl.displayLatLng.lat;
                      lng = pl.displayLatLng.lng;
                    }
                  }

                  let distance = 0;
                  if (lat != null && lng != null) {
                    distance = haversineMiles(loc!.lat, loc!.lng, lat, lng);
                  } else if ((p as any).distanceKm) {
                    distance = (p as any).distanceKm * 0.621371;
                  } else if (p.distance != null && Number.isFinite(Number(p.distance))) {
                    distance = Number(p.distance);
                  }

                  return {
                    distance: Math.round(distance * 1000) / 1000,
                    name: p.name || 'Unknown',
                    lat,
                    lng,
                  };
                })
                .filter(p => p.lat != null && p.lng != null)
                .filter(p => p.distance >= 0 && p.distance <= config.searchRadius)
                .filter(p => {
                  if (category.id === 'grocery') {
                    const nameLower = p.name.toLowerCase();
                    return !GROCERY_NAME_BLOCKLIST.some(blocked => nameLower.includes(blocked));
                  }
                  return true;
                })
                .sort((a, b) => a.distance - b.distance);

              const poiCount = pois.length;
              const closestDistance = poiCount > 0 ? pois[0].distance : Infinity;
              const score = calculateCategoryScore(pois, config);

              let description: string;
              const areaPhrase = 'nearby';
              if (score >= 4) description = `Excellent ${category.name.toLowerCase()} options ${areaPhrase}`;
              else if (score >= 3) description = `Good variety ${areaPhrase}`;
              else if (score >= 2) description = `Some options ${areaPhrase}`;
              else if (score >= 1) description = `Limited options ${areaPhrase}`;
              else description = `None found ${areaPhrase}`;

              return { category, score, description, places: pois, poiCount, closestDistance };
            } catch {
              return {
                category,
                score: 0,
                description: 'Unable to load',
                places: [],
                poiCount: 0,
                closestDistance: Infinity,
                error: true,
              };
            }
          })
        );

      const categoryScores = rawCategoryScores;

      setScores(categoryScores);

      const overall = calculateOverallScore(categoryScores);
      setOverallScore(overall);

      if (loc) {
        setMapZoomToLocation({ lat: loc.lat, lng: loc.lng, zoom: 14 });
        setMapFitBounds(undefined);
        fetchWalkabilityIsolines(loc);
      }

      onScoreCalculated?.({ overall, categories: categoryScores });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setLoading(false);
    }
  };

  const getScoreColor = (score: number) => {
    if (score >= 4) return '#22c55e';
    if (score >= 3) return '#eab308';
    if (score >= 2) return '#f97316';
    return '#ef4444';
  };

  const ScoreRing = ({ score, size = 48 }: { score: number; size?: number }) => {
    const color = getScoreColor(score);
    const circumference = 2 * Math.PI * 18;
    const progress = (score / 5) * circumference;

    return (
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="transform -rotate-90">
          <circle 
            cx={size / 2} 
            cy={size / 2} 
            r={18} 
            fill="none" 
            stroke="var(--border-default)" 
            strokeWidth="4" 
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={18}
            fill="none"
            stroke={color}
            strokeWidth="4"
            strokeDasharray={circumference}
            strokeDashoffset={circumference - progress}
            strokeLinecap="round"
          />
        </svg>
        <div className="absolute inset-0 flex items-center justify-center">
          <span className="text-sm font-bold" style={{ color: 'var(--text-main)' }}>{score.toFixed(1)}</span>
        </div>
      </div>
    );
  };

  const CategoryIconBadge = ({
    icon: Icon,
    color,
    size = 'md',
  }: {
    icon: LucideIcon;
    color: string;
    size?: 'md' | 'lg';
  }) => {
    const dim = size === 'lg' ? 'w-10 h-10' : 'w-8 h-8';
    const iconClass = size === 'lg' ? 'w-5 h-5' : 'w-4 h-4';
    return (
      <div
        className={`${dim} rounded-full flex items-center justify-center flex-shrink-0`}
        style={{
          background: `${color}18`,
          border: `2px solid ${color}40`,
        }}
      >
        <Icon className={iconClass} style={{ color }} />
      </div>
    );
  };

  const groupedCategories = categories.reduce((groups, cat) => {
    if (!groups[cat.group]) groups[cat.group] = [];
    groups[cat.group].push(cat);
    return groups;
  }, {} as Record<string, Category[]>);

  const mapCenter = resolveMapCenter(location, defaultMapCenter);

  return (
    <div 
      className="prism-widget w-full md:w-[900px]"
      {...prismWidgetThemeProps(darkMode)}
      style={{ 
        fontFamily: fontFamily || 'var(--brand-font)',
        '--brand-primary': accentColor,
      } as React.CSSProperties}
    >
      <WidgetHeader
        title="Neighborhood Score"
        subtitle="Score an area based on nearby amenities."
        variant="impressive"
        layout="inline"
        icon={<MapPin className="w-4 h-4" />}
      />
      <div className="flex w-full min-w-0 flex-col md:h-[700px] md:flex-row">
        {/* Map + Chat overlay - shown first on mobile */}
        <div className="relative h-[300px] w-full min-w-0 md:h-auto md:flex-1 md:order-2">
          <MapQuestMap

            center={mapCenter}
            zoom={location ? 14 : 4}
            darkMode={darkMode}
            accentColor={accentColor}
            height="100%"
            markers={(() => {
              const markers: Array<{ lat: number; lng: number; label?: string; color?: string; type?: 'home' | 'poi'; iconUrl?: string; iconSize?: [number, number]; iconAnchor?: [number, number]; iconCircular?: boolean; zIndexOffset?: number; onClick?: () => void }> = [];
              
              if (location) {
                markers.push({ lat: location.lat, lng: location.lng, label: 'Home', color: accentColor, type: 'home' });
              }
              
              if (selectedCategory && selectedCategory.places.length > 0) {
                const catId = selectedCategory.category.id;
                const categoryColor = categoryColors[catId] || '#10b981';
                const highlightedColor = darkenHex(categoryColor);
                
                selectedCategory.places.forEach((poi) => {
                  if (poi.lat && poi.lng) {
                    const isHighlighted = selectedPlace?.name === poi.name && selectedPlace?.distance === poi.distance;
                    const pinColor = isHighlighted ? highlightedColor : categoryColor;
                    const pinSize = isHighlighted ? 45 : 35;
                    markers.push({
                      lat: poi.lat,
                      lng: poi.lng,
                      label: poi.name,
                      iconUrl: categoryRoundPinSvg(catId, pinColor, isHighlighted),
                      iconSize: [pinSize, pinSize],
                      iconAnchor: [pinSize / 2, pinSize / 2],
                      iconCircular: true,
                      zIndexOffset: isHighlighted ? 900 : 0,
                      onClick: () => {
                        const matchingPoi = selectedCategory.places.find(
                          p => p.lat === poi.lat && p.lng === poi.lng
                        );
                        if (matchingPoi) {
                          setSelectedPlace(matchingPoi);
                          setMapZoomToLocation({ lat: matchingPoi.lat!, lng: matchingPoi.lng!, zoom: 16 });
                          setMapFitBounds(undefined);
                          
                          const placeKey = `${matchingPoi.name}-${matchingPoi.distance}`;
                          const listItem = placeItemRefs.current.get(placeKey);
                          if (listItem) {
                            if (!expandedCategories.has(selectedCategory.category.id) && 
                                selectedCategory.places.indexOf(matchingPoi) >= 10) {
                              const newExpanded = new Set(expandedCategories);
                              newExpanded.add(selectedCategory.category.id);
                              setExpandedCategories(newExpanded);
                              setTimeout(() => {
                                listItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                              }, 100);
                            } else {
                              listItem.scrollIntoView({ behavior: 'smooth', block: 'center' });
                            }
                          }
                        }
                      },
                    });
                  }
                });
              }

              if (workLocation) {
                markers.push({ lat: workLocation.lat, lng: workLocation.lng, label: 'Work', color: '#f59e0b', type: 'home' });
              }

              return markers;
            })()}
            polygons={showWalkability ? walkabilityPolygons.map(p => ({
              coordinates: p.coordinates,
              color: p.color,
              fillOpacity: 0.12,
              strokeWidth: 2,
            })) : []}
            fitBounds={mapFitBounds}
            zoomToLocation={mapZoomToLocation}
            mapType={mapZoom >= 18 ? 'hybrid' : undefined}
            onBoundsChange={handleMapBoundsChange}
          />

          {/* Floating commute search bar — top-left of map */}
          {location && (
            <div className="absolute top-3 left-3 z-[1000]" style={{ pointerEvents: 'auto' }}>
              {commuteData ? (
                <div
                  className="flex items-center gap-2.5 px-3 py-2 rounded-xl shadow-lg"
                  style={{
                    background: 'var(--bg-widget)',
                    border: '1px solid var(--border-subtle)',
                    backdropFilter: 'blur(12px)',
                  }}
                >
                  <Briefcase className="w-3.5 h-3.5 flex-shrink-0" style={{ color: '#f59e0b' }} />
                  <div className="flex items-center gap-2.5">
                    <span className="flex items-center gap-1">
                      <Car className="w-3 h-3" style={{ color: accentColor }} />
                      <span className="text-xs font-bold" style={{ color: accentColor }}>{commuteData.driveMinutes}m</span>
                    </span>
                    {commuteData.transitMinutes != null && (
                      <span className="flex items-center gap-1">
                        <Bus className="w-3 h-3" style={{ color: '#0ea5e9' }} />
                        <span className="text-xs font-bold" style={{ color: '#0ea5e9' }}>{commuteData.transitMinutes}m</span>
                      </span>
                    )}
                    {commuteData.walkMinutes != null && (
                      <span className="flex items-center gap-1">
                        <Footprints className="w-3 h-3" style={{ color: '#16a34a' }} />
                        <span className="text-xs font-bold" style={{ color: '#16a34a' }}>{commuteData.walkMinutes}m</span>
                      </span>
                    )}
                    {commuteData.bikeMinutes != null && (
                      <span className="flex items-center gap-1">
                        <Bike className="w-3 h-3" style={{ color: '#9333ea' }} />
                        <span className="text-xs font-bold" style={{ color: '#9333ea' }}>{commuteData.bikeMinutes}m</span>
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => { setCommuteData(null); setWorkAddress(''); setWorkLocation(null); }}
                    className="p-0.5 rounded-md transition-colors hover:opacity-70"
                    style={{ color: 'var(--text-muted)' }}
                    aria-label="Clear commute"
                  >
                    <span className="block text-xs leading-none">✕</span>
                  </button>
                </div>
              ) : (
                <div
                  className="flex items-center gap-2 pl-3 pr-1.5 py-1.5 rounded-xl shadow-lg"
                  style={{
                    background: 'var(--bg-widget)',
                    border: '1px solid var(--border-subtle)',
                    backdropFilter: 'blur(12px)',
                    width: 260,
                  }}
                >
                  <Briefcase className="w-3.5 h-3.5 flex-shrink-0" style={{ color: 'var(--text-muted)' }} />
                  <AddressAutocomplete
                    value={workAddress}
                    onChange={(v) => { setWorkAddress(v); if (!v) { setWorkLocation(null); setCommuteData(null); } }}
                    onSelect={(result) => {
                      if (result.lat && result.lng) setWorkLocation({ lat: result.lat, lng: result.lng });
                    }}
                    placeholder="Commute to work address…"
                    darkMode={darkMode}
                    inputBg="transparent"
                    textColor={textColor}
                    mutedText={mutedText}
                    borderColor="transparent"
                    className="flex-1 min-w-0"
                    hideIcon
                  />
                  <button
                    onClick={calculateCommute}
                    disabled={commuteLoading || !workLocation}
                    className="flex-shrink-0 p-1.5 rounded-lg disabled:opacity-30 hover:brightness-110 transition-all"
                    style={{ background: accentColor, color: 'white' }}
                    aria-label="Calculate commute"
                  >
                    {commuteLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Floating scorecard — bottom-right of map */}
          {overallScore !== null && (
            <div
              className="absolute bottom-3 right-3 z-[1000] p-3 rounded-2xl shadow-lg"
              style={{
                background: 'var(--bg-widget)',
                border: '1px solid var(--border-subtle)',
                backdropFilter: 'blur(12px)',
                width: 210,
                pointerEvents: 'auto',
              }}
            >
              <div className="flex items-center gap-3">
                <ScoreRing score={overallScore} size={48} />
                <div className="flex-1 min-w-0">
                  <div className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
                    Neighborhood
                  </div>
                  <div className="flex items-baseline gap-1">
                    <span className="text-xl font-extrabold leading-tight" style={{ color: getScoreColor(overallScore) }}>
                      {overallScore.toFixed(1)}
                    </span>
                    <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>/ 5</span>
                    <span
                      className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded-full"
                      style={{
                        background: getScoreColor(overallScore) + '18',
                        color: getScoreColor(overallScore),
                      }}
                    >
                      {overallScore >= 4 ? 'Excellent' : overallScore >= 3 ? 'Good' : overallScore >= 2 ? 'Fair' : 'Limited'}
                    </span>
                  </div>
                </div>
              </div>
              {location && (
                <button
                  onClick={() => setShowWalkability(v => !v)}
                  className="w-full flex items-center gap-2 mt-2.5 pt-2.5 transition-colors hover:opacity-80"
                  style={{ borderTop: '1px solid var(--border-subtle)' }}
                >
                  <Footprints className="w-3.5 h-3.5" style={{ color: showWalkability ? accentColor : 'var(--text-muted)' }} />
                  <span className="text-[11px] font-semibold flex-1 text-left" style={{ color: 'var(--text-main)' }}>
                    Walk zones
                  </span>
                  {walkabilityLoading ? (
                    <Loader2 className="w-3 h-3 animate-spin" style={{ color: 'var(--text-muted)' }} />
                  ) : (
                    <span
                      className="w-7 h-4 rounded-full relative transition-colors flex-shrink-0"
                      style={{ background: showWalkability ? accentColor : 'var(--border-default)' }}
                    >
                      <span
                        className="w-3 h-3 rounded-full bg-white absolute top-[2px] transition-all shadow-sm"
                        style={{ left: showWalkability ? 14 : 2 }}
                      />
                    </span>
                  )}
                </button>
              )}
              {showWalkability && walkabilityPolygons.length > 0 && (
                <div className="flex gap-2 flex-wrap mt-1.5">
                  {walkabilityPolygons.map((p, i) => (
                    <div key={i} className="flex items-center gap-1">
                      <div className="w-2 h-2 rounded-sm" style={{ background: p.color, opacity: 0.7 }} />
                      <span className="text-[9px]" style={{ color: 'var(--text-muted)' }}>{p.label}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

        </div>
        {/* Sidebar */}
        <div 
          className="w-full md:w-[40%] flex flex-col overflow-hidden border-t md:border-t-0 md:border-r md:order-1"
          style={{ borderColor: 'var(--border-subtle)' }}
        >
          {/* Header with Input */}
          <div 
            className="p-4"
            style={{ 
              borderBottom: '1px solid var(--border-subtle)',
              background: 'var(--bg-panel)',
            }}
          >
            <div
              className="rounded-xl flex items-center gap-2.5"
              style={{ background: 'var(--bg-input)', border: '1px solid var(--border-subtle)', padding: '10px 12px' }}
            >
              <MapPin className="w-4 h-4 flex-shrink-0" style={{ color: accentColor }} />
              <AddressAutocomplete
                value={address}
                onChange={(newAddress) => {
                  setAddress(newAddress);
                  if ((scores.length > 0 || overallScore !== null) && newAddress !== address) {
                    setScores([]);
                    setOverallScore(null);
                    setSelectedCategory(null);
                    setSelectedPlace(null);
                    setLocation(null);
                    setError(null);
                  }
                }}
                onSelect={(result) => {
                  if (result.lat && result.lng) {
                    setLocation({ lat: result.lat, lng: result.lng });
                  }
                }}
                placeholder="Enter a city, zip code, or neighborhood to get started"
                darkMode={darkMode}
                inputBg={inputBg}
                textColor={textColor}
                mutedText={mutedText}
                borderColor={borderColor}
                className="flex-1"
                hideIcon
              />
            </div>
            <button
              onClick={calculateScores}
              disabled={loading || (!address && !location)}
              className="prism-btn prism-btn-primary w-full mt-2 hover:brightness-110 transition-all"
              style={{ 
                background: `linear-gradient(135deg, ${accentColor} 0%, ${accentColor}dd 100%)`,
                boxShadow: `0 4px 12px ${accentColor}40`,
              }}
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 prism-spinner" /> Analyzing...</>
              ) : (
                <><Navigation className="w-4 h-4" /> Calculate Scores</>
              )}
            </button>
            {error && (
              <p 
                className="mt-2 text-xs font-medium px-3 py-2 rounded-lg"
                style={{ 
                  color: 'var(--color-error)', 
                  background: 'var(--color-error-bg)' 
                }}
              >
                {error}
              </p>
            )}
          </div>

          {/* Scrollable content area */}
          <div className="flex-1 overflow-y-auto prism-scrollbar">

            {/* Category Scores */}
            {selectedCategory ? (
              <div className="p-3">
                <button
                  onClick={() => {
                    setSelectedCategory(null);
                    setSelectedPlace(null);
                  }}
                  className="flex items-center gap-1 text-sm mb-3 transition-colors hover:opacity-80"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <ChevronLeft className="w-4 h-4" /> Back
                </button>
                <div className="flex items-center gap-3 mb-3">
                  <CategoryIconBadge
                    icon={selectedCategory.category.icon}
                    color={getScoreColor(selectedCategory.score)}
                    size="lg"
                  />
                  <div className="flex-1">
                    <div 
                      className="font-medium"
                      style={{ color: 'var(--text-main)' }}
                    >
                      {selectedCategory.category.name}
                    </div>
                    <div 
                      className="text-xs"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {selectedCategory.description}
                    </div>
                  </div>
                  <ScoreRing score={selectedCategory.score} size={48} />
                </div>
                <div 
                  className="text-xs font-medium uppercase tracking-wide mb-1.5"
                  style={{ color: 'var(--text-muted)' }}
                >
                  Nearby Places ({selectedCategory.poiCount} found)
                </div>
                {selectedCategory.places.length > 0 ? (
                  <>
                    <div className="space-y-0.5">
                      {(expandedCategories.has(selectedCategory.category.id)
                        ? selectedCategory.places
                        : selectedCategory.places.slice(0, 10)
                      ).map((place, i) => {
                        const isSelected = selectedPlace?.name === place.name && selectedPlace?.distance === place.distance;
                        const placeKey = `${place.name}-${place.distance}`;
                        const catColor = categoryColors[selectedCategory.category.id] || accentColor;
                        const RowIcon = selectedCategory.category.icon;
                        return (
                          <button
                            key={i}
                            ref={(el) => {
                              if (el) {
                                placeItemRefs.current.set(placeKey, el);
                              } else {
                                placeItemRefs.current.delete(placeKey);
                              }
                            }}
                            onClick={() => {
                              setSelectedPlace(place);
                              if (place.lat && place.lng) {
                                setMapZoomToLocation({ lat: place.lat, lng: place.lng, zoom: 16 });
                                setMapFitBounds(undefined);
                              }
                            }}
                            className={`group w-full flex items-center gap-2.5 px-2.5 py-2 text-left rounded-xl transition-colors ${darkMode ? 'hover:bg-white/5' : 'hover:bg-black/[0.04]'}`}
                            style={{
                              background: isSelected ? `${accentColor}14` : undefined,
                              color: 'var(--text-main)',
                            }}
                          >
                            <span
                              className="flex-shrink-0 w-7 h-7 rounded-full flex items-center justify-center"
                              style={{ background: `${catColor}16` }}
                            >
                              <RowIcon className="w-3.5 h-3.5" style={{ color: catColor }} />
                            </span>
                            <span className="flex-1 min-w-0">
                              <span className={`block text-sm truncate leading-tight ${isSelected ? 'font-semibold' : 'font-medium'}`}>
                                {place.name}
                              </span>
                              <span
                                className="block text-[11px] tabular-nums leading-tight mt-0.5"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                {place.distance.toFixed(2)} mi away
                              </span>
                            </span>
                            <ChevronRight
                              className="flex-shrink-0 w-3.5 h-3.5 opacity-40 group-hover:opacity-70 transition-opacity"
                              style={{ color: isSelected ? accentColor : 'var(--text-muted)' }}
                            />
                          </button>
                        );
                      })}
                    </div>
                    {selectedCategory.places.length > 10 && (
                      <button
                        onClick={() => {
                          const newExpanded = new Set(expandedCategories);
                          if (newExpanded.has(selectedCategory.category.id)) {
                            newExpanded.delete(selectedCategory.category.id);
                          } else {
                            newExpanded.add(selectedCategory.category.id);
                          }
                          setExpandedCategories(newExpanded);
                        }}
                        className="w-full mt-2 flex items-center justify-center gap-1 text-xs transition-colors hover:opacity-80"
                        style={{ color: 'var(--text-muted)' }}
                      >
                        {expandedCategories.has(selectedCategory.category.id) ? (
                          <>
                            <ChevronUp className="w-3 h-3" /> Show less
                          </>
                        ) : (
                          <>
                            <ChevronDown className="w-3 h-3" /> Show all {selectedCategory.poiCount} results
                          </>
                        )}
                      </button>
                    )}
                  </>
                ) : (
                  <p 
                    className="text-sm"
                    style={{ color: 'var(--text-muted)' }}
                  >
                    {selectedCategory.error ? 'Unable to load places' : 'No places found nearby'}
                  </p>
                )}
              </div>
            ) : (
              <div className="p-3">
                {Object.entries(groupedCategories).map(([group, cats]) => (
                  <div key={group} className="mb-3">
                    <div 
                      className="text-xs font-medium uppercase tracking-wide mb-1.5"
                      style={{ color: 'var(--text-muted)' }}
                    >
                      {group}
                    </div>
                    <div className="space-y-1">
                      {cats.map((cat) => {
                        const catScore = scores.find(s => s.category.id === cat.id);
                        const Icon = cat.icon;
                        return (
                          <button
                            key={cat.id}
                            onClick={() => {
                              if (catScore) {
                                setSelectedCategory(catScore);
                                setSelectedPlace(null);
                                if (catScore.places.length > 0 && location) {
                                  const placesWithCoords = catScore.places.filter(p => p.lat && p.lng);
                                  if (placesWithCoords.length > 0) {
                                    const lats = [location.lat, ...placesWithCoords.map(p => p.lat!)];
                                    const lngs = [location.lng, ...placesWithCoords.map(p => p.lng!)];
                                    setMapFitBounds({
                                      north: Math.max(...lats),
                                      south: Math.min(...lats),
                                      east: Math.max(...lngs),
                                      west: Math.min(...lngs),
                                    });
                                    setMapZoomToLocation(undefined);
                                  }
                                }
                              }
                            }}
                            disabled={!catScore}
                            className="prism-list-item w-full flex items-center justify-between p-2 rounded-lg transition-colors disabled:opacity-50 hover:opacity-80 disabled:hover:opacity-50"
                            style={{ border: 'none' }}
                          >
                            <div className="flex items-center gap-3 flex-1 min-w-0">
                              {catScore ? (
                                <CategoryIconBadge icon={Icon} color={getScoreColor(catScore.score)} />
                              ) : (
                                <div
                                  className="w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0"
                                  style={{
                                    background: 'var(--bg-panel)',
                                    border: '2px solid var(--border-subtle)',
                                  }}
                                >
                                  <Icon className="w-4 h-4" style={{ color: 'var(--text-muted)' }} />
                                </div>
                              )}
                              <div className="flex-1 min-w-0 text-left">
                                <div 
                                  className="text-sm truncate"
                                  style={{ color: 'var(--text-main)' }}
                                >
                                  {cat.name}
                                </div>
                                {catScore && (
                                  <div 
                                    className="text-xs"
                                    style={{ color: 'var(--text-muted)' }}
                                  >
                                    {catScore.poiCount} found {catScore.closestDistance !== Infinity && `· closest ${catScore.closestDistance.toFixed(2)} mi`}
                                  </div>
                                )}
                              </div>
                            </div>
                            {catScore ? (
                              <div className="flex items-center gap-2 flex-shrink-0">
                                <span
                                  className="text-sm font-medium"
                                  style={{ color: getScoreColor(catScore.score) }}
                                >
                                  {catScore.score.toFixed(1)} / 5
                                </span>
                                <span style={{ color: 'var(--text-muted)' }}><ChevronRight className="w-4 h-4" /></span>
                              </div>
                            ) : (
                              <span 
                                className="text-xs flex-shrink-0"
                                style={{ color: 'var(--text-muted)' }}
                              >
                                —
                              </span>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

      </div>

      {/* Footer / Branding */}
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
