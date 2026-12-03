/** Secondary floating chrome (Share, Embed Guide) — shared with gallery info panel expand tab. */
export function galleryChromeSecondaryIconButtonClass(darkMode: boolean): string {
  return [
    'inline-flex items-center justify-center h-8 w-8 rounded-xl transition-all',
    'shadow-lg hover:shadow-xl',
    'focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2',
    darkMode
      ? 'bg-gray-900/95 text-gray-200 shadow-black/40 hover:bg-gray-800 border border-gray-700 focus-visible:ring-offset-[#0c1018]'
      : 'bg-white text-gray-600 shadow-gray-200/80 hover:bg-gray-50 border border-transparent focus-visible:ring-offset-[#f1f5f9]',
  ].join(' ');
}