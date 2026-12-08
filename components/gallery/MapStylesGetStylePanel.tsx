'use client';

import { useMemo, useState } from 'react';
import { Check, Copy, Settings, X } from 'lucide-react';
import { WidgetButton } from '@/components/widgets/WidgetShell';
import {
  DEFAULT_MAP_STYLE_ID,
  getMapStyleEntry,
  type MapStyleConfigEntry,
} from '@/lib/mapStyles/config';
import { maplibreSnippet, publicStyleUrl } from '@/lib/mapStyles/styleLoader';
import type { MapStylesFlyoverPanelProps } from '@/lib/mapStyles/useMapStylesFlyoverBridge';
import { prismWidgetThemeProps } from '@/lib/widgetShellTheme';
import MapStylesFlyoverControls from '@/components/mapStyles/MapStylesFlyoverControls';

export default function MapStylesGetStylePanel({
  open,
  onOpenChange,
  selection,
  darkMode = false,
  accentColor = '#2563eb',
  borderRadius = '16px',
  flyover,
  className = '',
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selection: MapStyleConfigEntry | null;
  darkMode?: boolean;
  accentColor?: string;
  borderRadius?: string;
  className?: string;
  flyover?: MapStylesFlyoverPanelProps;
}) {
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);

  const entry = selection ?? getMapStyleEntry(DEFAULT_MAP_STYLE_ID)!;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://widgets.mapquest.com';
  const publicUrl = useMemo(() => publicStyleUrl(entry, origin), [entry, origin]);
  const codeSample = useMemo(() => maplibreSnippet(entry, publicUrl), [entry, publicUrl]);

  const copyText = async (text: string, which: 'url' | 'code') => {
    try {
      await navigator.clipboard.writeText(text);
      if (which === 'url') {
        setCopiedUrl(true);
        window.setTimeout(() => setCopiedUrl(false), 2000);
      } else {
        setCopiedCode(true);
        window.setTimeout(() => setCopiedCode(false), 2000);
      }
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className={`pointer-events-none absolute inset-0 z-[30] overflow-hidden ${className}`.trim()}
      aria-hidden={!open}
    >
      <button
        type="button"
        className={`absolute inset-0 bg-black/40 transition-opacity duration-200 pointer-events-auto ${
          open ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
        aria-label="Close map settings"
        onClick={() => onOpenChange(false)}
      />

      <aside
        {...prismWidgetThemeProps(darkMode)}
        className={`pointer-events-auto absolute top-2 bottom-2 right-0 flex w-[min(320px,calc(100%-12px))] flex-col border shadow-xl transition-transform duration-200 ease-out ${
          open ? 'translate-x-0' : 'translate-x-full'
        }`}
        style={{
          '--brand-primary': accentColor,
          borderRadius: `max(12px, calc(${borderRadius} - 4px))`,
          background: 'var(--bg-widget)',
          color: 'var(--text-main)',
          boxShadow: 'var(--elevation-high)',
        } as React.CSSProperties}
        aria-label="Map settings"
      >
        <div
          className="flex items-center gap-2 border-b flex-shrink-0"
          style={{ borderColor: 'var(--border-subtle)', padding: '10px 12px' }}
        >
          <Settings className="h-4 w-4 flex-shrink-0" style={{ color: 'var(--brand-primary)' }} aria-hidden />
          <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">Map Settings</h3>
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Close panel"
          >
            <X className="h-4 w-4" style={{ color: 'var(--text-muted)' }} />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-3 prism-scrollbar">
          {flyover && (
            <section className="mb-3 pb-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
              <div
                className="mb-2 text-[10px] font-semibold uppercase tracking-wide"
                style={{ color: 'var(--text-muted)' }}
              >
                Flyovers
              </div>
              <MapStylesFlyoverControls
                mapRef={flyover.mapRef}
                mapReady={flyover.mapReady}
                mapGeneration={flyover.mapGeneration}
                darkMode={darkMode}
                accentColor={accentColor}
                recordingMode={flyover.recordingMode}
                onRecordingModeChange={flyover.onRecordingModeChange}
                onPlaybackActiveChange={flyover.onPlaybackActiveChange}
                recordingFrame={flyover.recordingFrame}
                onRecordingFrameChange={flyover.onRecordingFrameChange}
                variant="panel"
                className="mapstyles-flyover-ui w-full"
              />
            </section>
          )}

          <p className="mb-1 text-xs font-semibold" style={{ color: 'var(--text-main)' }}>
            {entry.name}
          </p>
          <p className="mb-3 text-[11px] leading-snug line-clamp-3" style={{ color: 'var(--text-muted)' }}>
            {entry.description}
          </p>

          <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
            Style URL
          </div>
          <code
            className="mb-2 block break-all rounded-md p-2 font-mono text-[10px] leading-snug"
            style={{
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-secondary)',
            }}
          >
            {publicUrl}
          </code>
          <div className="mb-3 flex flex-wrap gap-1.5">
            <WidgetButton type="button" variant="secondary" size="sm" onClick={() => copyText(publicUrl, 'url')}>
              {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="ml-1">{copiedUrl ? 'Copied' : 'URL'}</span>
            </WidgetButton>
            <WidgetButton type="button" variant="secondary" size="sm" onClick={() => copyText(codeSample, 'code')}>
              {copiedCode ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span className="ml-1">{copiedCode ? 'Copied' : 'Snippet'}</span>
            </WidgetButton>
          </div>

          <details className="group">
            <summary
              className="cursor-pointer list-none text-[10px] font-semibold uppercase tracking-wide mb-1"
              style={{ color: 'var(--text-muted)' }}
            >
              MapLibre snippet
            </summary>
            <pre
              className="mt-2 max-h-[min(220px,28vh)] overflow-auto rounded-md p-2 font-mono text-[10px] leading-snug prism-scrollbar"
              style={{
                background: 'var(--bg-input)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-secondary)',
              }}
            >
              {codeSample}
            </pre>
          </details>
        </div>
      </aside>
    </div>
  );
}