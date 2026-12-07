import type { Map } from 'maplibre-gl';
import { applyLightBasemapSky } from '@/lib/mapStyles/basemapSky';
import { DYNAMIC_3D_STYLE_ID } from '@/lib/mapStyles/light3dBuildings';

export type Light3dPhaseId = 'dawn' | 'day' | 'dusk' | 'night';

export type Light3dPhasePalette = {
  id: Light3dPhaseId;
  hour: number;
  shadow: string;
  lightColor: string;
  lightIntensity: number;
  lightAzimuth: number;
  lightPolar: number;
  skyColor: string;
  horizonColor: string;
  fogColor: string;
  fogGroundBlend: number;
  atmosphereBlend: number;
  tint: string;
};

/** Moderate phase shifts — light, sky, subtle multiply tint, contact shadow only. */
export const LIGHT3D_PHASES: Record<Light3dPhaseId, Light3dPhasePalette> = {
  dawn: {
    id: 'dawn',
    hour: 6.5,
    shadow: 'rgba(70,45,40,0.20)',
    lightColor: '#FFF0E6',
    lightIntensity: 0.53,
    lightAzimuth: 118,
    lightPolar: 48,
    skyColor: '#CAD8EB',
    horizonColor: '#EAE6E4',
    fogColor: '#EEF0EF',
    fogGroundBlend: 0.52,
    atmosphereBlend: 0.14,
    tint: '#FAF6F2',
  },
  day: {
    id: 'day',
    hour: 12,
    shadow: 'rgba(40,35,30,0.22)',
    lightColor: '#FFF6E8',
    lightIntensity: 0.55,
    lightAzimuth: 210,
    lightPolar: 40,
    skyColor: '#C7DCF0',
    horizonColor: '#E8EFF5',
    fogColor: '#EEF1F0',
    fogGroundBlend: 0.55,
    atmosphereBlend: 0.15,
    tint: '#FFFFFF',
  },
  dusk: {
    id: 'dusk',
    hour: 18.5,
    shadow: 'rgba(60,30,40,0.24)',
    lightColor: '#FFE8D6',
    lightIntensity: 0.5,
    lightAzimuth: 255,
    lightPolar: 46,
    skyColor: '#B8C9E4',
    horizonColor: '#E8D4C4',
    fogColor: '#E4DAD4',
    fogGroundBlend: 0.58,
    atmosphereBlend: 0.13,
    tint: '#F5ECE6',
  },
  night: {
    id: 'night',
    hour: 22,
    shadow: 'rgba(0,0,16,0.38)',
    lightColor: '#9AADD8',
    lightIntensity: 0.32,
    lightAzimuth: 200,
    lightPolar: 48,
    skyColor: '#0B1224',
    horizonColor: '#1C2E4A',
    fogColor: '#121C30',
    fogGroundBlend: 0.82,
    atmosphereBlend: 0.06,
    tint: '#5C6B82',
  },
};

const hourByMap = new WeakMap<Map, number>();
const tintCallbacks = new WeakMap<Map, (color: string) => void>();
const activeDynamic3d = new WeakMap<Map, boolean>();

export function markDynamic3dTimeOfDayActive(map: Map, active: boolean): void {
  if (active) activeDynamic3d.set(map, true);
  else activeDynamic3d.delete(map);
}

function isDynamic3dTimeOfDayActive(map: Map): boolean {
  return activeDynamic3d.get(map) === true;
}

export function getLight3dHour(map: Map): number {
  return hourByMap.get(map) ?? LIGHT3D_PHASES.day.hour;
}

export function setLight3dHour(map: Map, hour: number): void {
  if (!isDynamic3dTimeOfDayActive(map)) return;
  hourByMap.set(map, hour);
  applyLight3dTimePalette(map, hour);
}

function smoothstep(t: number): number {
  const x = Math.max(0, Math.min(1, t));
  return x * x * (3 - 2 * x);
}

function parseHex(hex: string): [number, number, number] {
  const h = hex.replace('#', '').trim();
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  const n = Number.parseInt(full, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpColor(a: string, b: string, t: number): string {
  const [ar, ag, ab] = parseHex(a);
  const [br, bg, bb] = parseHex(b);
  const r = Math.round(ar + (br - ar) * t);
  const g = Math.round(ag + (bg - ag) * t);
  const bl = Math.round(ab + (bb - ab) * t);
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${bl.toString(16).padStart(2, '0')}`;
}

function lerpNumber(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpAzimuth(a: number, b: number, t: number): number {
  const delta = ((b - a + 540) % 360) - 180;
  return (a + delta * t + 360) % 360;
}

type BlendSegment = { from: Light3dPhasePalette; to: Light3dPhasePalette; t: number };

function resolveBlend(hour: number): BlendSegment {
  const h = ((hour % 24) + 24) % 24;
  const { dawn, day, dusk, night } = LIGHT3D_PHASES;
  if (h >= dawn.hour && h < day.hour) {
    return { from: dawn, to: day, t: smoothstep((h - dawn.hour) / (day.hour - dawn.hour)) };
  }
  if (h >= day.hour && h < dusk.hour) {
    return { from: day, to: dusk, t: smoothstep((h - day.hour) / (dusk.hour - day.hour)) };
  }
  if (h >= dusk.hour && h < night.hour) {
    return { from: dusk, to: night, t: smoothstep((h - dusk.hour) / (night.hour - dusk.hour)) };
  }
  const span = 24 - night.hour + dawn.hour;
  const distFromNight = h >= night.hour ? h - night.hour : 24 - night.hour + h;
  return { from: night, to: dawn, t: smoothstep(distFromNight / span) };
}

export type BlendedLight3dPalette = Omit<Light3dPhasePalette, 'id' | 'hour'>;

function blendPalettes(a: Light3dPhasePalette, b: Light3dPhasePalette, t: number): BlendedLight3dPalette {
  return {
    shadow: t < 0.5 ? a.shadow : b.shadow,
    lightColor: lerpColor(a.lightColor, b.lightColor, t),
    lightIntensity: lerpNumber(a.lightIntensity, b.lightIntensity, t),
    lightAzimuth: lerpAzimuth(a.lightAzimuth, b.lightAzimuth, t),
    lightPolar: lerpNumber(a.lightPolar, b.lightPolar, t),
    skyColor: lerpColor(a.skyColor, b.skyColor, t),
    horizonColor: lerpColor(a.horizonColor, b.horizonColor, t),
    fogColor: lerpColor(a.fogColor, b.fogColor, t),
    fogGroundBlend: lerpNumber(a.fogGroundBlend, b.fogGroundBlend, t),
    atmosphereBlend: lerpNumber(a.atmosphereBlend, b.atmosphereBlend, t),
    tint: lerpColor(a.tint, b.tint, t),
  };
}

export function paletteForHour(hour: number): BlendedLight3dPalette {
  const { from, to, t } = resolveBlend(hour);
  return blendPalettes(from, to, t);
}

export function nearestLight3dPhase(hour: number): Light3dPhaseId {
  let best: Light3dPhaseId = 'day';
  let bestDist = Infinity;
  for (const phase of Object.values(LIGHT3D_PHASES)) {
    const d = Math.abs(((hour - phase.hour + 12) % 24) - 12);
    if (d < bestDist) {
      bestDist = d;
      best = phase.id;
    }
  }
  return best;
}

export function formatLight3dClock(hour: number): string {
  const h = ((hour % 24) + 24) % 24;
  const totalMinutes = Math.round(h * 60);
  let hrs = Math.floor(totalMinutes / 60) % 24;
  const mins = totalMinutes % 60;
  const am = hrs < 12;
  if (hrs === 0) hrs = 12;
  else if (hrs > 12) hrs -= 12;
  return `${hrs}:${mins.toString().padStart(2, '0')} ${am ? 'AM' : 'PM'}`;
}

function applyTint(map: Map, tint: string): void {
  tintCallbacks.get(map)?.(tint);
}

export function applyLight3dTimePalette(map: Map, hour: number): void {
  if (!isDynamic3dTimeOfDayActive(map)) return;

  const p = paletteForHour(hour);
  applyTint(map, p.tint);

  if (map.getLayer('building-contact-shadow')) {
    try {
      map.setPaintProperty('building-contact-shadow', 'line-color', p.shadow);
    } catch {
      /* ignore */
    }
  }

  const lightIntensity = Math.max(0.3, p.lightIntensity);

  try {
    map.setLight({
      anchor: 'map',
      color: p.lightColor,
      intensity: lightIntensity,
      position: [1.5, p.lightAzimuth, p.lightPolar],
    });
  } catch {
    /* ignore */
  }

  const h = ((hour % 24) + 24) % 24;
  const deepNight = h >= 20.25 || h < 5.5;

  try {
    map.setSky({
      'sky-color': p.skyColor,
      'horizon-color': p.horizonColor,
      'fog-color': p.fogColor,
      'sky-horizon-blend': deepNight ? 0.35 : 0.6,
      'horizon-fog-blend': deepNight ? 0.92 : 0.8,
      'fog-ground-blend': p.fogGroundBlend,
      'atmosphere-blend': p.atmosphereBlend,
    });
  } catch {
    /* ignore */
  }
}

export function reapplyLight3dTimeOfDay(map: Map): void {
  if (!isDynamic3dTimeOfDayActive(map)) return;
  applyLight3dTimePalette(map, getLight3dHour(map));
}

export function registerLight3dTintOverlay(map: Map, setTintColor: (color: string) => void): void {
  tintCallbacks.set(map, setTintColor);
  if (isDynamic3dTimeOfDayActive(map)) {
    applyTint(map, paletteForHour(getLight3dHour(map)).tint);
  }
}

export function unregisterLight3dTintOverlay(map: Map): void {
  tintCallbacks.delete(map);
}

/** Dynamic 3D only — called when entering the style. */
export function onDynamic3dStyleActive(map: Map): void {
  markDynamic3dTimeOfDayActive(map, true);
  hourByMap.set(map, LIGHT3D_PHASES.day.hour);
  reapplyLight3dTimeOfDay(map);
}

export function clearLight3dTimeOfDay(map: Map): void {
  markDynamic3dTimeOfDayActive(map, false);
  hourByMap.delete(map);
  applyTint(map, '#FFFFFF');

  try {
    applyLightBasemapSky(map);
    const d = LIGHT3D_PHASES.day;
    map.setLight({
      anchor: 'map',
      color: d.lightColor,
      intensity: d.lightIntensity,
      position: [1.5, d.lightAzimuth, d.lightPolar],
    });
  } catch {
    /* ignore */
  }
}

/** No-op — basemap ground recolor removed. */
export function invalidateLight3dBasemapSnapshot(_map: Map): void {}

/** Dawn → night → dawn (one continuous loop). */
export const LIGHT3D_SIM_FROM_HOUR = LIGHT3D_PHASES.dawn.hour;
export const LIGHT3D_SIM_TO_HOUR = LIGHT3D_PHASES.dawn.hour + 24;
export const LIGHT3D_DAY_NIGHT_SIM_DURATION_MS = 11_000;
export const LIGHT3D_PAINT_INTERVAL_MS = 1000 / 30;

/** @internal guard for style id checks in UI */
export function isDynamic3dStyleId(styleId: string): boolean {
  return styleId === DYNAMIC_3D_STYLE_ID;
}