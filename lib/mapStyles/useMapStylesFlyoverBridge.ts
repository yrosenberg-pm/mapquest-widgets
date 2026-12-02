'use client';

import { useCallback, useRef, useState, type RefObject } from 'react';
import type { Map as MaplibreMap } from 'maplibre-gl';

export type MapStylesRecordingFrame = 'fit' | '1080p' | '4k';

export function useMapStylesFlyoverBridge() {
  const mapRef = useRef<MaplibreMap | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapGeneration, setMapGeneration] = useState(0);
  const [recordingMode, setRecordingMode] = useState(false);
  const [flyoverPlaying, setFlyoverPlaying] = useState(false);
  const [recordingFrame, setRecordingFrame] = useState<MapStylesRecordingFrame>('fit');

  const onMapInstance = useCallback((map: MaplibreMap | null) => {
    mapRef.current = map;
    setMapGeneration((g) => g + 1);
    if (!map) setMapReady(false);
  }, []);

  return {
    mapRef,
    mapReady,
    setMapReady,
    mapGeneration,
    onMapInstance,
    recordingMode,
    setRecordingMode,
    flyoverPlaying,
    setFlyoverPlaying,
    recordingFrame,
    setRecordingFrame,
  };
}

export type MapStylesFlyoverPanelProps = {
  mapRef: RefObject<MaplibreMap | null>;
  mapReady: boolean;
  mapGeneration: number;
  recordingMode: boolean;
  onRecordingModeChange: (v: boolean) => void;
  onPlaybackActiveChange: (active: boolean) => void;
  recordingFrame: MapStylesRecordingFrame;
  onRecordingFrameChange: (frame: MapStylesRecordingFrame) => void;
};