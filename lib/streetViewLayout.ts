/**
 * Street View shell width (25% narrower than the prior 75% / 2400px cap).
 * Must live on the same node as the gallery measure ref (absolute + width 100%);
 * a wrapper cannot constrain an absolutely positioned child.
 */
export const streetViewShellMaxWidth = 'min(1950px, calc(56.25% - 19px))';

export const streetViewShellMaxWidthClass =
  'streetview-gallery-shell w-full max-w-full overflow-hidden md:max-w-[min(1950px,calc(56.25%_-_19px))]';