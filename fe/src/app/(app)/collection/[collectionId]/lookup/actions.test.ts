// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

// "Use this release" from add-copy's lookup (#16): add only the ticked label
// and artists we don't have, then open add-copy's New album prefilled.

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiPost = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api', () => ({ apiPost: (...a: unknown[]) => apiPost(...a), apiGet: (...a: unknown[]) => apiGet(...a) }));

const { chooseRelease } = await import('./actions');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const NEXT = `REDIRECT /collection/c1/copy/new?mode=new&mbid=${MB}`;
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) f.append(k, one);
  return f;
};
const base = { collectionId: 'c1', musicbrainzReleaseId: MB, labelName: 'Blue Note' };

beforeEach(() => { apiGet.mockResolvedValue([]); });
afterEach(() => { apiPost.mockReset(); apiGet.mockReset(); });

describe('chooseRelease', () => {
  it('adds nothing when nothing is ticked, and opens add-copy prefilled', async () => {
    await expect(chooseRelease(form(base))).rejects.toThrow(NEXT);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('adds the ticked label and artists, in order', async () => {
    apiPost.mockResolvedValue({ id: 'x' });
    await expect(chooseRelease(form({ ...base, addLabel: '1', addArtist: ['Lee Morgan', 'Bobby Timmons'] }))).rejects.toThrow(NEXT);
    expect(apiPost.mock.calls).toEqual([
      ['/label', { name: 'Blue Note' }],
      ['/artist', { name: 'Lee Morgan' }],
      ['/artist', { name: 'Bobby Timmons' }],
    ]);
  });

  it('carries on when the label is already there by now (409)', async () => {
    apiPost.mockRejectedValueOnce(new ApiError(409, 'exists')).mockResolvedValue({ id: 'x' });
    await expect(chooseRelease(form({ ...base, addLabel: '1', addArtist: 'Lee Morgan' }))).rejects.toThrow(NEXT);
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Lee Morgan' });
  });

  it('skips blank names', async () => {
    await expect(chooseRelease(form({ ...base, labelName: ' ', addLabel: '1', addArtist: [' '] }))).rejects.toThrow(NEXT);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('goes back to the confirm screen with a refusal', async () => {
    apiPost.mockRejectedValueOnce(new ApiError(406, 'bad'));
    await expect(chooseRelease(form({ ...base, addArtist: 'Lee Morgan' })))
      .rejects.toThrow(`REDIRECT /collection/c1/lookup/${MB}?error=invalid`);
  });

  // A retry after a refusal, or a double tap, must not add an artist twice:
  // the BE has no duplicate check for artists.
  it('skips a ticked artist that is already there, ignoring case', async () => {
    apiGet.mockResolvedValue([{ id: 'ar-1', name: 'lee morgan' }]);
    apiPost.mockResolvedValue({ id: 'x' });
    await expect(chooseRelease(form({ ...base, addArtist: ['Lee Morgan', 'Bobby Timmons'] }))).rejects.toThrow(NEXT);
    expect(apiGet).toHaveBeenCalledWith('/artist');
    expect(apiPost.mock.calls).toEqual([['/artist', { name: 'Bobby Timmons' }]]);
  });

  it('skips the same name ticked twice', async () => {
    apiPost.mockResolvedValue({ id: 'x' });
    await expect(chooseRelease(form({ ...base, addArtist: ['Lee Morgan', 'LEE MORGAN'] }))).rejects.toThrow(NEXT);
    expect(apiPost.mock.calls).toEqual([['/artist', { name: 'Lee Morgan' }]]);
  });

  it('asks for the artist list only when an artist is ticked', async () => {
    await expect(chooseRelease(form(base))).rejects.toThrow(NEXT);
    expect(apiGet).not.toHaveBeenCalled();
  });
});

describe('chooseRelease from Discogs (#169)', () => {
  it('hands add-copy the Discogs id', async () => {
    await expect(chooseRelease(form({ collectionId: 'c1', discogsReleaseId: '1234567', labelName: '' })))
      .rejects.toThrow('REDIRECT /collection/c1/copy/new?mode=new&discogs=1234567');
  });
});

// Both sources have the release (#169): the picks ride along to add-copy.
describe('chooseRelease from both', () => {
  const both = { ...base, discogsReleaseId: '1234567', dc_labelName: 'Blue Note Records' };
  const next = `${NEXT}&discogs=1234567`;

  it('names the fields to take from Discogs, and only those', async () => {
    await expect(chooseRelease(form({ ...both, from_genre: 'discogs', from_year: 'musicbrainz', from_tracks: 'discogs', from_nope: 'discogs' })))
      .rejects.toThrow(new RegExp(`${next.replaceAll('?', '\\?')}&from=genre,tracks$`));
  });

  it('adds nothing to the URL when Discogs wasn’t picked for anything', async () => {
    await expect(chooseRelease(form(both))).rejects.toThrow(new RegExp(`${next.replaceAll('?', '\\?')}$`));
  });

  it('adds the label and artists of the one picked', async () => {
    apiPost.mockResolvedValue({ id: 'x' });
    await expect(chooseRelease(form({
      ...both, addLabel: '1', addArtist: 'Art Blakey & The Jazz Messengers', dc_addLabel: '1', dc_addArtist: 'Art Blakey', from_label: 'discogs', from_artists: 'discogs',
    }))).rejects.toThrow(/&from=label,artists$/);
    expect(apiPost.mock.calls).toEqual([['/label', { name: 'Blue Note Records' }], ['/artist', { name: 'Art Blakey' }]]);
  });

  it('goes back to the MusicBrainz release on a refusal', async () => {
    apiPost.mockRejectedValueOnce(new ApiError(406, 'bad'));
    await expect(chooseRelease(form({ ...both, addLabel: '1' }))).rejects.toThrow(`REDIRECT /collection/c1/lookup/${MB}?error=invalid`);
  });
});
