export const MOODS = [
  { id: 'original', name: 'Original', filter: 'none' },
  { id: 'bw', name: 'B&W', filter: 'grayscale(1) contrast(1.04)' },
  { id: 'vintage', name: 'Vintage', filter: 'sepia(.4) contrast(.85) saturate(.8)' },
  { id: 'warm', name: 'Warm', filter: 'sepia(.14) saturate(1.08) brightness(1.04)' },
  { id: 'cool', name: 'Cool', filter: 'saturate(.84) hue-rotate(10deg) contrast(1.08)' },
  { id: 'soft', name: 'Soft', filter: 'brightness(1.13) contrast(.84) saturate(.72)' },
  { id: 'rose', name: 'Rose', filter: 'sepia(.12) saturate(1.16) hue-rotate(-35deg)' },
  { id: 'lavender', name: 'Lavender', filter: 'sepia(.14) hue-rotate(28deg) saturate(.82) brightness(1.09)' },
  { id: 'golden', name: 'Golden', filter: 'sepia(.36) saturate(1.38) contrast(1.05)' },
  { id: 'crisp', name: 'Crisp', filter: 'contrast(1.22) saturate(1.12)' },
  { id: 'y2k', name: 'Y2K', filter: 'saturate(1.55) contrast(1.07) hue-rotate(-15deg)' },
] as const;

export type Filter = typeof MOODS[number]['id'];

// The legacy restore point also reads the filter map.
export const filterCss: Readonly<Record<string, string>> = Object.fromEntries(MOODS.map(mood => [mood.id, mood.filter]));

export function getFilterCss(filter: Filter): string {
  return filterCss[filter] ?? 'none';
}

export function restoreMood(value: unknown): Filter {
  return MOODS.find(mood => mood.id === value)?.id ?? 'original';
}
