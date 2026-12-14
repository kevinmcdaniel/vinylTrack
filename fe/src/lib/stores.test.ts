import { describe, it, expect } from 'vitest';
import { storeLabel, storeOptions, storePlace } from './stores';

const store = (name: string, city: string | null = null, state: string | null = null) =>
  ({ id: name, type: 'store', name, city, state });

describe('store labels', () => {
  it.each([
    [store('Vinyl Vault', 'Austin', 'TX'), 'Vinyl Vault, Austin, TX', 'Austin, TX'],
    [store('Vinyl Vault', null, 'TX'), 'Vinyl Vault, TX', 'TX'],
    [store('Discogs'), 'Discogs', ''],
  ])('leaves out what is not known', (s, label, place) => {
    expect(storeLabel(s)).toBe(label);
    expect(storePlace(s)).toBe(place);
  });

  it('sorts options by label', () => {
    expect(storeOptions([store('B'), store('A')])).toEqual([{ id: 'A', label: 'A' }, { id: 'B', label: 'B' }]);
  });
});
