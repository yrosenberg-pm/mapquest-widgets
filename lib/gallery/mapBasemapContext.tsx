'use client';

import { createContext, useContext, type ReactNode } from 'react';

export type GalleryMapBasemap = 'map' | 'dark' | 'satellite' | 'hybrid';

export const GalleryMapBasemapContext = createContext<GalleryMapBasemap | undefined>(undefined);

/** Updated every gallery provider render so maps still resolve basemap if context is missing. */
let galleryBasemapRenderFallback: GalleryMapBasemap | undefined;

export function useGalleryMapBasemap(): GalleryMapBasemap | undefined {
  const ctx = useContext(GalleryMapBasemapContext);
  return ctx ?? galleryBasemapRenderFallback;
}

/** Wrap gallery / embed shell so MapQuestMap can read the Customize → Theme basemap. */
export function GalleryMapBasemapProvider({
  value,
  children,
}: {
  value: GalleryMapBasemap;
  children: ReactNode;
}) {
  galleryBasemapRenderFallback = value;
  return (
    <GalleryMapBasemapContext.Provider value={value}>{children}</GalleryMapBasemapContext.Provider>
  );
}