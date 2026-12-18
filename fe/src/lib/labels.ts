import type { Label } from './types';

/**
 * A catalog number as compared (#164): lowercased, spaces and dashes dropped.
 * The same rule as the BE's `catalogKey` (be/src/common/catalog.ts).
 */
export const catalogKey = (value: string): string | null => value.toLowerCase().replace(/[\s\p{Pd}]+/gu, '') || null;

/**
 * The labels a catalog number suggests: those with an abbreviation it starts
 * with, longest match first, then by name. The BE's GET /api/label?catalogNumber=
 * rule, run on the list a form already has. Only ever a suggestion.
 */
export function suggestLabels(labels: Label[], catalogNumber: string): Label[] {
  const key = catalogKey(catalogNumber);
  if (!key) return [];
  return labels
    .map((label) => ({
      label,
      length: Math.max(0, ...label.abbreviations
        .map((a) => catalogKey(a.abbreviation))
        .filter((k): k is string => !!k && key.startsWith(k))
        .map((k) => k.length)),
    }))
    .filter((m) => m.length > 0)
    .sort((a, b) => b.length - a.length || a.label.name.localeCompare(b.label.name))
    .map((m) => m.label);
}

/** The letters a catalog number starts with (`CS 9914` → `CS`): a new label's likely abbreviation. */
export const leadingLetters = (catalogNumber: string) => /^\s*(\p{L}+)/u.exec(catalogNumber)?.[1]?.toUpperCase() ?? '';
