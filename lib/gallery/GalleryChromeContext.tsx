'use client';

import { createContext, useContext, type ReactNode } from 'react';

export type GalleryChromeValue = {
  hideWidgetHeader: boolean;
  /** Hide on-map MapQuest logo + Terms (gallery canvas). */
  hideMapAttribution: boolean;
};

const GalleryChromeContext = createContext<GalleryChromeValue>({
  hideWidgetHeader: false,
  hideMapAttribution: false,
});

export function GalleryChromeProvider({
  hideWidgetHeader,
  hideMapAttribution = false,
  children,
}: {
  hideWidgetHeader: boolean;
  hideMapAttribution?: boolean;
  children: ReactNode;
}) {
  return (
    <GalleryChromeContext.Provider value={{ hideWidgetHeader, hideMapAttribution }}>
      {children}
    </GalleryChromeContext.Provider>
  );
}

export function useGalleryChrome() {
  return useContext(GalleryChromeContext);
}