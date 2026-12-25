// @vitest-environment node
import fs from 'fs';
import path from 'path';
import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import FilterBar from './FilterBar';
import LocationFields from './LocationFields';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => '/collection/c1',
  useSearchParams: () => new URLSearchParams(),
}));

// A flex item won't shrink below its content, and a <select>'s content is its
// longest option: one long artist name made the page scroll sideways (#18).
const flexItems = (html: string) => html.match(/class="[^"]*\bflex-1\b[^"]*"/g) ?? [];

describe('at phone width', () => {
  it('lets every filter shrink below its longest option', () => {
    const items = flexItems(renderToStaticMarkup(<FilterBar options={{ artists: [], formats: [], genres: [] }} />));
    expect(items).toHaveLength(3);
    for (const c of items) expect(c).toContain('min-w-0');
  });

  it('lets a location’s kind and parent shrink below their longest option', () => {
    const items = flexItems(renderToStaticMarkup(<LocationFields locations={[]} byId={new Map()} defaultKind="physical" />));
    expect(items).toHaveLength(2);
    for (const c of items) expect(c).toContain('min-w-0');
  });

  it('gives touch devices 16px form fields, so iOS doesn’t zoom in on focus', () => {
    const css = fs.readFileSync(path.resolve(import.meta.dirname, '../app/globals.css'), 'utf8');
    expect(css).toMatch(/@media \(pointer: coarse\) \{\s*input:not\([^{]*select[^{]*textarea[^{]*\{\s*font-size: 16px;/);
  });
});
