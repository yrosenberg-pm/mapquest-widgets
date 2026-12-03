'use client';

import { createContext, useContext, type ReactNode } from 'react';

export type GalleryChromeValue = {
  hideWidgetHeader: boolean;
};

const GalleryChromeContext = createContext<GalleryChromeValue>({
  hideWidgetHeader: false,
});

export function GalleryChromeProvider({
  hideWidgetHeader,
  children,
}: {
  hideWidgetHeader: boolean;
  children: ReactNode;
}) {
  return (
    <GalleryChromeContext.Provider value={{ hideWidgetHeader }}>
      {children}
    </GalleryChromeContext.Provider>
  );
}

export function useGalleryChrome() {
  return useContext(GalleryChromeContext);
}