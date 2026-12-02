import type { Map as MaplibreMap } from 'maplibre-gl';
import { cubicEaseInOut, smoothFlyoverCamera } from './easing';
import {
  FLYOVER_APPROACH_MS,
  FLYOVER_HOLD_MS,
  FLYOVER_OPENING_VIEW,
  type FlyoverCamera,
  type FlyoverShotDefinition,
} from './types';
import { createLasVegasStripPath, lasVegasStripPreloadSamples } from './lasVegasStripPath';

export type FlyoverPlaybackState = 'idle' | 'holding' | 'approach' | 'playing';

export type FlyoverPlayOptions = {
  preloadTiles?: boolean;
  /** Resume mid-shot (0–1). */
  fromT?: number;
  /** Skip hold, preload, and approach flyTo. */
  skipIntro?: boolean;
};

export type FlyoverPauseSnapshot = {
  shot: FlyoverShotDefinition;
  fromT: number;
};

export type FlyoverPlayer = {
  play: (shot: FlyoverShotDefinition, opts?: FlyoverPlayOptions) => void;
  stop: () => void;
  getPauseSnapshot: () => FlyoverPauseSnapshot | null;
  getState: () => FlyoverPlaybackState;
  isActive: () => boolean;
  destroy: () => void;
};

type PlayerCallbacks = {
  onStateChange?: (state: FlyoverPlaybackState) => void;
  onShotStart?: (shot: FlyoverShotDefinition) => void;
  onShotEnd?: (shot: FlyoverShotDefinition | null, reason: 'complete' | 'stop' | 'interrupt') => void;
};

function delay(ms: number, isCancelled: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const id = window.setTimeout(() => resolve(), ms);
    const check = window.setInterval(() => {
      if (isCancelled()) {
        window.clearTimeout(id);
        window.clearInterval(check);
        resolve();
      }
    }, 50);
    window.setTimeout(() => window.clearInterval(check), ms + 20);
  });
}

function waitForMoveEnd(map: MaplibreMap, isCancelled: () => boolean): Promise<void> {
  return new Promise((resolve) => {
    const done = () => {
      map.off('moveend', done);
      resolve();
    };
    map.on('moveend', done);
    if (isCancelled()) {
      map.off('moveend', done);
      resolve();
    }
  });
}

function waitForIdle(map: MaplibreMap, isCancelled: () => boolean, timeoutMs = 4000): Promise<void> {
  return new Promise((resolve) => {
  let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      map.off('idle', finish);
      resolve();
    };
    map.on('idle', finish);
    window.setTimeout(finish, timeoutMs);
    if (isCancelled()) finish();
  });
}

async function preloadAlongStrip(map: MaplibreMap, isCancelled: () => boolean): Promise<void> {
  const strip = createLasVegasStripPath();
  const samples = lasVegasStripPreloadSamples(strip, 10);
  const saved = {
    center: map.getCenter().toArray() as [number, number],
    zoom: map.getZoom(),
    pitch: map.getPitch(),
    bearing: map.getBearing(),
  };
  for (const center of samples) {
    if (isCancelled()) break;
    map.jumpTo({ center, zoom: 16.5, pitch: 45, bearing: 0 });
    await waitForIdle(map, isCancelled, 1200);
  }
  if (!isCancelled()) {
    map.jumpTo({
      center: saved.center,
      zoom: saved.zoom,
      pitch: saved.pitch,
      bearing: saved.bearing,
    });
  }
}

export function createFlyoverPlayer(map: MaplibreMap, callbacks: PlayerCallbacks = {}): FlyoverPlayer {
  let state: FlyoverPlaybackState = 'idle';
  let cancelled = false;
  let holdTimeout: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;
  let activeShot: FlyoverShotDefinition | null = null;
  let generation = 0;
  let loopProgressT = 0;
  let paused: FlyoverPauseSnapshot | null = null;

  const setState = (next: FlyoverPlaybackState) => {
    state = next;
    callbacks.onStateChange?.(next);
  };

  const clearTimers = () => {
    if (holdTimeout != null) {
      window.clearTimeout(holdTimeout);
      holdTimeout = null;
    }
    if (rafId != null) {
      window.cancelAnimationFrame(rafId);
      rafId = null;
    }
  };

  const abort = (notify: boolean, reason: 'stop' | 'interrupt') => {
    const shot = activeShot;
    const wasState = state;
    if (reason === 'stop' && shot) {
      const fromT = wasState === 'playing' ? loopProgressT : 0;
      paused = { shot, fromT };
    } else if (reason === 'interrupt') {
      paused = null;
    }
    cancelled = true;
    generation++;
    clearTimers();
    try {
      map.stop();
    } catch {
      /* ignore */
    }
    activeShot = null;
    setState('idle');
    if (notify && shot) {
      callbacks.onShotEnd?.(shot, reason);
    }
  };

  const stop = () => {
    if (state === 'idle' && !activeShot) return;
    abort(true, 'stop');
  };

  const applyCam = (cam: FlyoverCamera, easeToMs?: number) => {
    const opts = {
      center: cam.center,
      zoom: cam.zoom,
      pitch: cam.pitch,
      bearing: cam.bearing,
      essential: true,
    };
    if (easeToMs != null && easeToMs > 0) {
      try {
        map.stop();
      } catch {
        /* ignore */
      }
      map.easeTo({ ...opts, duration: easeToMs, easing: (t: number) => t });
    } else {
      map.jumpTo(opts);
    }
  };

  const playShotLoop = (shot: FlyoverShotDefinition, gen: number, startT = 0) => {
    const t0 = performance.now() - startT * shot.durationMs;
    const cameraEase = shot.playback?.cameraEase ?? 1;
    const bearingEase = shot.playback?.bearingEase ?? cameraEase;
    const easeToMs = shot.playback?.easeToMs;
    let displayed: FlyoverCamera = shot.cam(startT);
    loopProgressT = startT;

    const tick = (now: number) => {
      if (cancelled || gen !== generation) return;
      const elapsed = now - t0;
      const rawT = elapsed / shot.durationMs;
      const looping = shot.loop === true;
      const t = looping ? rawT : Math.min(1, rawT);
      loopProgressT = looping ? rawT % 1 : t;
      const target = shot.cam(t);
      displayed =
        cameraEase >= 1 && bearingEase >= 1
          ? target
          : smoothFlyoverCamera(displayed, target, cameraEase, bearingEase);
      applyCam(displayed, easeToMs);
      if (looping || t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = null;
        activeShot = null;
        paused = null;
        setState('idle');
        callbacks.onShotEnd?.(shot, 'complete');
      }
    };
    rafId = window.requestAnimationFrame(tick);
  };

  const play = (shot: FlyoverShotDefinition, opts?: FlyoverPlayOptions) => {
    const fromT = Math.max(0, Math.min(1, opts?.fromT ?? 0));
    const skipIntro = opts?.skipIntro ?? fromT > 0;

    if (activeShot) {
      abort(true, 'interrupt');
    } else {
      cancelled = false;
      clearTimers();
    }
    cancelled = false;
    const gen = ++generation;
    activeShot = shot;
    paused = null;
    loopProgressT = fromT;
    callbacks.onShotStart?.(shot);

    if (skipIntro) {
      setState('playing');
      try {
        map.stop();
      } catch {
        /* ignore */
      }
      applyCam(shot.cam(fromT));
      playShotLoop(shot, gen, fromT);
      return;
    }

    setState('holding');

    void (async () => {
      applyCam(FLYOVER_OPENING_VIEW);
      await delay(FLYOVER_HOLD_MS, () => cancelled || gen !== generation);
      if (cancelled || gen !== generation) return;

      if (opts?.preloadTiles) {
        await preloadAlongStrip(map, () => cancelled || gen !== generation);
        if (cancelled || gen !== generation) return;
      }

      setState('approach');
      const startCam = shot.cam(0);
      map.flyTo({
        ...startCam,
        duration: FLYOVER_APPROACH_MS,
        curve: 1.2,
        easing: cubicEaseInOut,
        essential: true,
      });
      await waitForMoveEnd(map, () => cancelled || gen !== generation);
      if (cancelled || gen !== generation) return;

      await waitForIdle(map, () => cancelled || gen !== generation, 3500);
      if (cancelled || gen !== generation) return;

      map.stop();
      applyCam(shot.cam(0));

      setState('playing');
      playShotLoop(shot, gen);
    })();
  };

  return {
    play,
    stop,
    getPauseSnapshot: () => paused,
    getState: () => state,
    isActive: () => state !== 'idle',
    destroy: () => stop(),
  };
}