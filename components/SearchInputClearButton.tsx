'use client';

import { X } from 'lucide-react';

type Props = {
  onClear: () => void;
  ariaLabel?: string;
  className?: string;
  iconClassName?: string;
  mutedClassName?: string;
  style?: React.CSSProperties;
};

/** Clear (×) control for widget search / address fields — use onMouseDown in parent if needed. */
export default function SearchInputClearButton({
  onClear,
  ariaLabel = 'Clear search',
  className = '',
  iconClassName = 'w-4 h-4',
  mutedClassName = '',
  style,
}: Props) {
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      className={`flex items-center justify-center rounded-md p-0.5 transition-opacity hover:opacity-80 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 ${mutedClassName} ${className}`}
      style={style}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClear}
    >
      <X className={iconClassName} aria-hidden />
    </button>
  );
}