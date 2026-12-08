'use client';

import { useEffect, useState } from 'react';
import type { Map as MaplibreMap } from 'maplibre-gl';
import { horizonAtmosphereStrength } from '@/lib/mapStyles/darkHorizonAtmosphere';

type DarkHorizonAtmosphereProps = {
  map: MaplibreMap | null;
  mapReady: boolean;
  enabled: boolean;
};

/**
 * Pale blue-gray wash toward the horizon only. No blur, no dark multiply.
 * Near the camera (bottom of a pitched view) stays clear.
 */
export function DarkHorizonAtmosphere({ map, mapReady, enabled }: DarkHorizonAtmosphereProps) {
  const [pitch, setPitch] = useState(0);

  useEffect(() => {
    if (!map || !mapReady) {
      setPitch(0);
      return;
    }
    const sync = () => setPitch(map.getPitch());
    map.on('move', sync);
    map.on('pitch', sync);
    map.on('pitchend', sync);
    sync();
    return () => {
      map.off('move', sync);
      map.off('pitch', sync);
      map.off('pitchend', sync);
    };
  }, [map, mapReady]);

  const strength = enabled ? horizonAtmosphereStrength(pitch) : 0;
  if (strength < 0.02) return null;

  return (
    <div
      className="pointer-events-none absolute inset-0 z-[2]"
      aria-hidden
      style={{
        opacity: 0.22 + strength * 0.5,
        background:
          'linear-gradient(to bottom, rgba(176, 196, 214, 0.72) 0%, rgba(176, 196, 214, 0.28) 10%, rgba(176, 196, 214, 0.08) 18%, rgba(176, 196, 214, 0) 28%)',
      }}
    />
  );
}