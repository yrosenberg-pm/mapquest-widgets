'use client';

import type { CSSProperties, ReactNode } from 'react';
import { PanelRightOpen } from 'lucide-react';
import { galleryChromeSecondaryIconButtonClass } from '@/lib/gallery/galleryChrome';

type GalleryCollapsibleInfoPanelProps = {
  collapsed: boolean;
  onExpand: () => void;
  /** Top of widget frame relative to the gallery widget column (px). */
  frameTopOffsetPx?: number;
  darkMode: boolean;
  wrapperClassName?: string;
  asideClassName?: string;
  asideStyle?: CSSProperties;
  asideProps?: Record<string, string | undefined>;
  ariaLabel: string;
  header: ReactNode;
  children: ReactNode;
};

/** Collapsible gallery side panel: expanded `aside` + docked expand tab when collapsed. */
export default function GalleryCollapsibleInfoPanel({
  collapsed,
  onExpand,
  frameTopOffsetPx = 0,
  darkMode,
  wrapperClassName = '',
  asideClassName = '',
  asideStyle,
  asideProps,
  ariaLabel,
  header,
  children,
}: GalleryCollapsibleInfoPanelProps) {
  return (
    <div
      className={[
        'relative flex-shrink-0 self-start transition-[width,max-width,min-width] duration-200 ease-out',
        collapsed ? '!w-0 !min-w-0 !max-w-0 overflow-visible' : wrapperClassName,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {collapsed ? (
        <button
          type="button"
          onClick={onExpand}
          title="Show details"
          aria-label="Show widget details"
          className={[
            galleryChromeSecondaryIconButtonClass(darkMode),
            'absolute left-0 z-20 rounded-r-none border-r-0',
          ].join(' ')}
          style={{ top: frameTopOffsetPx, transform: 'translateX(-100%)' }}
        >
          <PanelRightOpen className="w-3.5 h-3.5" aria-hidden />
        </button>
      ) : (
        <aside {...asideProps} className={asideClassName} style={asideStyle} aria-label={ariaLabel}>
          {header}
          {children}
        </aside>
      )}
    </div>
  );
}