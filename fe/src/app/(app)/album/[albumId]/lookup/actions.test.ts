// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

// Applying a confirmed MusicBrainz match (#16): only the ticked fields, a new
// label or artist only when its row is ticked, then one album PATCH.

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiPost = vi.fn();
const apiPatch = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api', () => ({
  apiPost: (...a: unknown[]) => apiPost(...a),
  apiPatch: (...a: unknown[]) => apiPatch(...a),
  apiGet: (...a: unknown[]) => apiGet(...a),
}));

const { applyLookup } = await import('./actions');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) f.append(k, one);
  return f;
};
const incoming = {
  albumId: 'a-1', musicbrainzReleaseId: MB,
  in_title: 'Moanin’', in_year: '1958', in_format: 'LP', in_genre: 'Jazz', in_barcode: '', in_catalogNumber: 'BLP 4003',
  in_coverImageUrl: `https://coverartarchive.org/release/${MB}/front-500`,
  in_labelName: 'Blue Note', in_labelId: 'l-bn',
  in_artistName: ['Art Blakey & The Jazz Messengers', 'Lee Morgan'], in_artistId: ['', 'ar-lm'],
};

afterEach(() => { apiPost.mockReset(); apiPatch.mockReset(); apiGet.mockReset(); });

describe('applyLookup', () => {
  it('patches only the ticked fields, always with the release id', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, apply: ['year', 'format', 'catalogNumber', 'coverImageUrl'] })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\?looked-up=1$/);
    expect(apiPost).not.toHaveBeenCalled();
    expect(apiPatch).toHaveBeenCalledWith('/album/a-1', {
      musicbrainzReleaseId: MB, year: 1958, format: 'LP', catalogNumber: 'BLP 4003',
      coverImageUrl: `https://coverartarchive.org/release/${MB}/front-500`,
    });
  });

  it('uses our matching label, and adds one only when there is none', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, apply: 'label' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, labelId: 'l-bn' });
    expect(apiPost).not.toHaveBeenCalled();

    apiPost.mockResolvedValueOnce({ id: 'l-new', name: 'Blue Note', abbreviations: [] });
    await expect(applyLookup(form({ ...incoming, in_labelId: '', apply: 'label' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPost).toHaveBeenCalledWith('/label', { name: 'Blue Note' });
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, labelId: 'l-new' });
  });

  it('takes the existing label when adding one 409s', async () => {
    apiPatch.mockResolvedValue({});
    apiPost.mockRejectedValueOnce(new ApiError(409, 'exists'));
    apiGet.mockResolvedValueOnce([{ id: 'l-old', name: 'blue note', abbreviations: [] }]);
    await expect(applyLookup(form({ ...incoming, in_labelId: '', apply: 'label' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, labelId: 'l-old' });
  });

  it('replaces the artists, adding the ones we don’t have, in order', async () => {
    apiPatch.mockResolvedValue({});
    apiPost.mockResolvedValueOnce({ id: 'ar-new', name: 'Art Blakey & The Jazz Messengers' });
    await expect(applyLookup(form({ ...incoming, apply: 'artists' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Art Blakey & The Jazz Messengers' });
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, artistIds: ['ar-new', 'ar-lm'] });
  });

  it('sends a ticked blank as null', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, apply: 'barcode' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, barcode: null });
  });

  it('ignores a field name it doesn’t know', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, apply: ['genre', 'collectionId'], in_collectionId: 'c-x' }))).rejects.toThrow(/REDIRECT/);
    expect(apiPatch).toHaveBeenLastCalledWith('/album/a-1', { musicbrainzReleaseId: MB, genre: 'Jazz' });
  });

  it('goes back to the confirm screen when nothing is ticked, writing nothing', async () => {
    await expect(applyLookup(form(incoming))).rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=nothing`);
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('goes back to the confirm screen with the refusal', async () => {
    apiPatch.mockRejectedValueOnce(new ApiError(406, 'bad'));
    await expect(applyLookup(form({ ...incoming, apply: 'title' }))).rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=invalid`);
  });

  // #167: the whole track list, in the same PATCH as the fields.
  it('replaces the tracks when ticked, in the same write', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, in_tracks: "A1 Moanin' 9:35\nB1 Blues March 6:17", apply: ['tracks', 'genre'] })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\?looked-up=1$/);
    expect(apiPatch).toHaveBeenCalledTimes(1);
    expect(apiPatch.mock.calls[0]![1]).toEqual({
      musicbrainzReleaseId: MB, genre: 'Jazz',
      tracks: [
        { disc: 1, side: 'A', position: 'A1', title: "Moanin'", lengthMs: 575000, notes: null },
        { disc: 1, side: 'B', position: 'B1', title: 'Blues March', lengthMs: 377000, notes: null },
      ],
    });
  });

  it('leaves the tracks alone unless ticked', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, in_tracks: 'A1 Moanin', apply: ['genre'] }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('tracks');
  });

  it('counts the tracks alone as something to apply', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...incoming, in_tracks: 'A1 Moanin', apply: ['tracks'] }))).rejects.toThrow(/looked-up=1/);
  });
});
