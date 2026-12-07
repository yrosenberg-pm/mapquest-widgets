'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Clapperboard, Play, Square, Video } from 'lucide-react';
import type { Map as MaplibreMap } from 'maplibre-gl';
import type { RefObject } from 'react';
import { WidgetButton } from '@/components/widgets/WidgetShell';
import { createFlyoverPlayer, type FlyoverPlaybackState } from '@/lib/mapStyles/flyovers/flyoverPlayback';
import { getDynamic3dRouteNavigate } from '@/lib/mapStyles/dynamic3dNavigateRegistry';
import { LAS_VEGAS_FLYOVER_SHOTS } from '@/lib/mapStyles/flyovers/lasVegasShots';
import type { FlyoverShotDefinition } from '@/lib/mapStyles/flyovers/types';

type RecordingFrame = 'fit' | '1080p' | '4k';

type Props = {
  mapRef: RefObject<MaplibreMap | null>;
  mapReady: boolean;
  mapGeneration: number;
  darkMode: boolean;
  accentColor: string;
  recordingMode: boolean;
  onRecordingModeChange: (v: boolean) => void;
  onPlaybackActiveChange: (active: boolean) => void;
  onRecordingFrameChange?: (frame: RecordingFrame) => void;
  recordingFrame: RecordingFrame;
  variant?: 'overlay' | 'panel';
  className?: string;
};

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);
  return reduced;
}

function isEditableTarget(el: EventTarget | null): boolean {
  if (!el || !(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export default function MapStylesFlyoverControls({
  mapRef,
  mapReady,
  mapGeneration,
  darkMode,
  accentColor,
  recordingMode,
  onRecordingModeChange,
  onPlaybackActiveChange,
  recordingFrame,
  onRecordingFrameChange,
  variant = 'panel',
  className,
}: Props) {
  const playerRef = useRef<ReturnType<typeof createFlyoverPlayer> | null>(null);
  const [playbackState, setPlaybackState] = useState<FlyoverPlaybackState>('idle');
  const [activeShotId, setActiveShotId] = useState<string | null>(null);
  const [pausedShotId, setPausedShotId] = useState<string | null>(null);
  const [motionNotice, setMotionNotice] = useState(false);
  const prefersReducedMotion = usePrefersReducedMotion();
  const shots = LAS_VEGAS_FLYOVER_SHOTS;
  const [routeDriveActive, setRouteDriveActive] = useState(false);
  const playing = playbackState !== 'idle' || routeDriveActive;

  useEffect(() => {
    onPlaybackActiveChange(playing);
  }, [playing, onPlaybackActiveChange]);

  useEffect(() => {
    const sync = () => {
      const nav = getDynamic3dRouteNavigate();
      setRouteDriveActive(nav?.getPhase() === 'driving');
    };
    sync();
    const id = window.setInterval(sync, 350);
    return () => window.clearInterval(id);
  }, [mapGeneration]);

  const bindPlayer = useCallback(
    (map: MaplibreMap) => {
      playerRef.current?.destroy();
      const player = createFlyoverPlayer(map, {
        onStateChange: setPlaybackState,
        onShotStart: (shot) => {
          setActiveShotId(shot.id);
          setPausedShotId(null);
        },
        onShotEnd: (shot, reason) => {
          setActiveShotId(null);
          if (reason === 'stop' && shot) setPausedShotId(shot.id);
          else setPausedShotId(null);
        },
      });
      playerRef.current = player;
      return player;
    },
    [],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) {
      playerRef.current?.destroy();
      playerRef.current = null;
      return;
    }
    bindPlayer(map);
    return () => {
      playerRef.current?.destroy();
      playerRef.current = null;
    };
  }, [mapRef, mapReady, mapGeneration, bindPlayer]);

  const ensurePlayer = useCallback(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return null;
    if (!playerRef.current) return bindPlayer(map);
    return playerRef.current;
  }, [mapRef, mapReady, bindPlayer]);

  const stopShot = useCallback(() => {
    playerRef.current?.stop();
    getDynamic3dRouteNavigate()?.stop();
    setRouteDriveActive(false);
    setMotionNotice(false);
  }, []);

  const toggleRouteDrive = useCallback(() => {
    const nav = getDynamic3dRouteNavigate();
    if (!nav) return;
    const phase = nav.getPhase();
    if (phase === 'idle') {
      playerRef.current?.stop();
      void nav.start().then(() => setRouteDriveActive(nav.getPhase() !== 'idle'));
      return;
    }
    if (phase === 'driving') {
      nav.pause();
      setRouteDriveActive(false);
      return;
    }
    if (phase === 'paused') {
      nav.resume();
      setRouteDriveActive(true);
      return;
    }
  }, []);

  const playShot = useCallback(
    (shot: FlyoverShotDefinition) => {
      const player = ensurePlayer();
      if (!player) return;
      if (prefersReducedMotion && !recordingMode) {
        setMotionNotice(true);
        return;
      }
      setMotionNotice(false);
      getDynamic3dRouteNavigate()?.stop();
      setRouteDriveActive(false);
      player.play(shot, { preloadTiles: recordingMode });
    },
    [ensurePlayer, prefersReducedMotion, recordingMode],
  );

  const resumeShot = useCallback(
    (shot: FlyoverShotDefinition) => {
      const player = ensurePlayer();
      if (!player) return;
      if (prefersReducedMotion && !recordingMode) {
        setMotionNotice(true);
        return;
      }
      setMotionNotice(false);
      const snap = player.getPauseSnapshot();
      const fromT = snap?.shot.id === shot.id ? snap.fromT : 0;
      player.play(shot, { fromT, skipIntro: true, preloadTiles: recordingMode });
    },
    [ensurePlayer, prefersReducedMotion, recordingMode],
  );

  const toggleShot = useCallback(
    (shot: FlyoverShotDefinition, index: number) => {
      const isActive = activeShotId === shot.id && playing;
      const isPaused = pausedShotId === shot.id && !playing;
      if (isActive) {
        stopShot();
        return;
      }
      if (isPaused) {
        resumeShot(shot);
        return;
      }
      playShot(shot);
    },
    [activeShotId, pausedShotId, playing, stopShot, resumeShot, playShot],
  );

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !playing) return;
    const canvas = map.getCanvas();
    const stopOnGesture = () => stopShot();
    canvas.addEventListener('mousedown', stopOnGesture);
    canvas.addEventListener('wheel', stopOnGesture, { passive: true });
    canvas.addEventListener('touchstart', stopOnGesture, { passive: true });
    return () => {
      canvas.removeEventListener('mousedown', stopOnGesture);
      canvas.removeEventListener('wheel', stopOnGesture);
      canvas.removeEventListener('touchstart', stopOnGesture);
    };
  }, [mapRef, playing, stopShot]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (isEditableTarget(e.target)) return;
      if (e.key === 's' || e.key === 'S') {
        if (playing) {
          e.preventDefault();
          stopShot();
        }
        return;
      }
      const n = Number(e.key);
      if (n === 7) {
        e.preventDefault();
        toggleRouteDrive();
        return;
      }
      if (n >= 1 && n <= shots.length) {
        e.preventDefault();
        toggleShot(shots[n - 1], n - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [toggleShot, toggleRouteDrive, shots, playing, stopShot]);

  const shellStyle = useMemo(
    () =>
      variant === 'panel'
        ? undefined
        : {
            background: darkMode ? 'rgba(17,24,39,0.92)' : 'rgba(255,255,255,0.94)',
            border: `1px solid ${darkMode ? 'rgba(255,255,255,0.12)' : 'var(--border-subtle)'}`,
            borderRadius: 12,
            padding: 8,
          },
    [darkMode, variant],
  );

  const recordingClean = recordingMode && playing;

  if (recordingClean && variant === 'overlay') return null;

  if (recordingClean && variant === 'panel') {
    const recShot = shots.find((s) => s.id === activeShotId);
    return (
      <div className={className}>
        <p className="text-xs mb-3" style={{ color: 'var(--text-muted)' }}>
          Recording flyover… Map UI hidden. Press <kbd className="font-mono">S</kbd> to stop.
        </p>
        {recShot && (
          <WidgetButton
            type="button"
            variant="primary"
            size="sm"
            onClick={() => toggleShot(recShot, shots.indexOf(recShot))}
            className="w-full"
          >
            <Square className="w-3.5 h-3.5" />
            <span className="ml-1.5 truncate">{recShot.name} · Playing · Stop</span>
          </WidgetButton>
        )}
      </div>
    );
  }

  return (
    <div className={className} style={shellStyle}>
      <div className="flex flex-wrap gap-2 mb-3">
        <WidgetButton
          type="button"
          variant={recordingMode ? 'primary' : 'secondary'}
          size="sm"
          onClick={() => onRecordingModeChange(!recordingMode)}
          aria-pressed={recordingMode}
        >
          <Video className="w-3.5 h-3.5" />
          <span className="ml-1.5">Recording</span>
        </WidgetButton>

        {recordingMode &&
          onRecordingFrameChange &&
          (
            [
              ['fit', 'Fit'],
              ['1080p', '1080p'],
              ['4k', '4K'],
            ] as const
          ).map(([id, label]) => (
            <WidgetButton
              key={id}
              type="button"
              variant={recordingFrame === id ? 'primary' : 'secondary'}
              size="sm"
              onClick={() => onRecordingFrameChange(id)}
              aria-pressed={recordingFrame === id}
            >
              {label}
            </WidgetButton>
          ))}
      </div>

      {motionNotice && (
        <p className="text-xs mb-3 leading-snug" style={{ color: 'var(--text-muted)' }} role="status">
          Reduced motion is on — enable Recording mode or adjust system settings to play flyovers.
        </p>
      )}

      <div className="grid grid-cols-2 gap-2 mb-3">
        <WidgetButton
          type="button"
          variant={routeDriveActive ? 'primary' : 'secondary'}
          size="sm"
          title="I-15 Las Vegas Strip demo drive on Dynamic 3D or Graphite (shortcut 7)"
          onClick={() => {
            const nav = getDynamic3dRouteNavigate();
            if (!nav) return;
            if (routeDriveActive || nav.getPhase() === 'driving' || nav.getPhase() === 'paused') {
              stopShot();
            } else {
              toggleRouteDrive();
            }
          }}
          disabled={!mapReady || !getDynamic3dRouteNavigate()}
          className="!justify-start w-full text-left col-span-2"
          aria-pressed={routeDriveActive}
        >
          <span className="opacity-70 tabular-nums">7.</span>
          <span className="ml-1.5 truncate">
            {routeDriveActive ? 'Route drive · Playing · Stop' : 'Route drive'}
          </span>
        </WidgetButton>

        {shots.map((shot, i) => {
          const isActive = activeShotId === shot.id && playing;
          const isPaused = pausedShotId === shot.id && !playing;
          const title = isActive
            ? `Stop ${shot.name} (shortcut S)`
            : isPaused
              ? `Resume ${shot.name}`
              : `${shot.name} (${shot.loop ? 'loops until stop' : `${Math.round(shot.durationMs / 1000)}s`}) · shortcut ${i + 1}`;
          return (
            <WidgetButton
              key={shot.id}
              type="button"
              variant={isActive || isPaused ? 'primary' : 'secondary'}
              size="sm"
              title={title}
              onClick={() => toggleShot(shot, i)}
              disabled={!mapReady}
              className="!justify-start w-full text-left"
              aria-pressed={isActive}
            >
              {isActive ? (
                <>
                  <Square className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
                  <span className="ml-1.5 truncate">Playing · Stop</span>
                </>
              ) : isPaused ? (
                <>
                  <Play className="w-3.5 h-3.5 flex-shrink-0" aria-hidden />
                  <span className="ml-1.5 truncate">Resume</span>
                </>
              ) : (
                <>
                  <span className="opacity-70 tabular-nums">{i + 1}.</span>
                  <span className="ml-1.5 truncate">{shot.name}</span>
                </>
              )}
            </WidgetButton>
          );
        })}
      </div>

      {recordingMode && !playing && (
        <p className="text-xs mt-3 leading-snug flex items-start gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <Clapperboard className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" aria-hidden />
          UI hides during playback. Keys <span className="font-mono">1–7</span> start a shot.
        </p>
      )}
    </div>
  );
}