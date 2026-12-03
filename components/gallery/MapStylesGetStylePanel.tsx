'use client';

import { useMemo, useState } from 'react';
import { Check, ChevronRight, Code, Copy } from 'lucide-react';
import GalleryCollapsibleInfoPanel from '@/components/gallery/GalleryCollapsibleInfoPanel';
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
  selection,
  darkMode = false,
  accentColor = '#2563eb',
  borderRadius = '16px',
  className = '',
  flyover,
  frameTopOffsetPx = 0,
  chromeDarkMode,
}: {
  selection: MapStyleConfigEntry | null;
  darkMode?: boolean;
  /** Gallery canvas chrome (top bar); defaults to `darkMode`. */
  chromeDarkMode?: boolean;
  accentColor?: string;
  borderRadius?: string;
  className?: string;
  flyover?: MapStylesFlyoverPanelProps;
  frameTopOffsetPx?: number;
}) {
  const toggleDarkMode = chromeDarkMode ?? darkMode;
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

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

  const header = (
    <button
      type="button"
      className="prism-header w-full flex items-center gap-2 text-left hover:brightness-[0.98] transition-colors"
      style={{ padding: '12px 16px' }}
      onClick={() => setCollapsed(true)}
      aria-expanded
      title="Collapse style panel"
    >
      <Code className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--brand-primary)' }} aria-hidden />
      <h3
        className="prism-header-title text-sm font-semibold flex-1 min-w-0 truncate"
        style={{ fontSize: '14px', lineHeight: '20px' }}
      >
        {entry.name}
      </h3>
      <ChevronRight className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--text-muted)' }} aria-hidden />
    </button>
  );

  return (
    <GalleryCollapsibleInfoPanel
      collapsed={collapsed}
      onExpand={() => setCollapsed(false)}
      frameTopOffsetPx={frameTopOffsetPx}
      darkMode={toggleDarkMode}
      wrapperClassName={className}
      ariaLabel={`Map style: ${entry.name}`}
      asideProps={prismWidgetThemeProps(darkMode)}
      asideClassName="prism-widget border overflow-hidden flex flex-col w-full min-w-0"
      asideStyle={{
        '--brand-primary': accentColor,
        borderRadius,
        minHeight: 520,
        maxHeight: 'min(960px, calc(100svh - 48px))',
        boxShadow: 'var(--elevation-high)',
      } as React.CSSProperties}
      header={header}
    >
      <div
        className="flex-1 overflow-y-auto p-4 prism-scrollbar"
        style={{ background: 'var(--bg-widget)', color: 'var(--text-main)' }}
      >
        {flyover && (
          <section className="mb-4 pb-4 border-b" style={{ borderColor: 'var(--border-subtle)' }} aria-label="Cinematic flyovers">
            <div
              className="text-[10px] font-semibold uppercase tracking-wide mb-2"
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
        <p className="text-xs mb-3 prism-text-muted" style={{ color: 'var(--text-muted)' }}>
          {entry.description}
        </p>
        <div
          className="text-[10px] font-semibold uppercase tracking-wide mb-1"
          style={{ color: 'var(--text-muted)' }}
        >
          Style URL
        </div>
        <code
          className="block text-[11px] leading-snug p-2 rounded-md break-all mb-3 font-mono"
          style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          {publicUrl}
        </code>
        <div className="flex flex-wrap gap-2 mb-4">
          <WidgetButton type="button" variant="secondary" size="sm" onClick={() => copyText(publicUrl, 'url')}>
            {copiedUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="ml-1.5">{copiedUrl ? 'Copied' : 'Copy URL'}</span>
          </WidgetButton>
          <WidgetButton type="button" variant="secondary" size="sm" onClick={() => copyText(codeSample, 'code')}>
            {copiedCode ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span className="ml-1.5">{copiedCode ? 'Copied' : 'Copy snippet'}</span>
          </WidgetButton>
        </div>
        <div
          className="text-[10px] font-semibold uppercase tracking-wide mb-1"
          style={{ color: 'var(--text-muted)' }}
        >
          MapLibre
        </div>
        <pre
          className="text-[10px] leading-snug p-3 rounded-md overflow-x-auto prism-scrollbar font-mono"
          style={{
            background: 'var(--bg-input)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
            maxHeight: 'min(440px, 42vh)',
          }}
        >
          {codeSample}
        </pre>
      </div>
    </GalleryCollapsibleInfoPanel>
  );
}