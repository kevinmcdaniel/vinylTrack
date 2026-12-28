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

// #168: the release's personnel, people matched or added, in the same PATCH.
describe('applyLookup — personnel', () => {
  const tr = (position: string, title: string) => ({ disc: 1, side: 'A', position, title, lengthMs: null });
  const release = {
    musicbrainzReleaseId: MB,
    tracks: [tr('A1', 'Moanin’'), tr('A2', 'Are You Real?')],
    people: [
      { musicbrainzId: 'mb-m', name: 'Lee Morgan', kind: 'person', match: { id: 'ar-m', name: 'Lee Morgan', by: 'musicbrainz' } },
      { musicbrainzId: 'mb-g', name: 'Benny Golson', kind: 'person', match: { id: 'ar-g', name: 'benny golson', kind: 'unknown', by: 'name' } },
      { musicbrainzId: 'mb-j', name: 'Jymie Merritt', kind: 'person', match: null },
    ],
    credits: [
      { musicbrainzId: 'mb-m', role: 'performer', detail: 'trumpet', creditedAs: null, track: 0 },
      { musicbrainzId: 'mb-g', role: 'composer', detail: null, creditedAs: 'B. Golson', track: 1 },
      { musicbrainzId: 'mb-j', role: 'performer', detail: 'double bass', creditedAs: null, track: null },
    ],
  };
  const ourTracks = [
    { id: 't1', disc: 1, side: 'A', position: 'A2', title: 'Are You Real?', lengthMs: null, notes: null },
    { id: 't2', disc: 1, side: 'A', position: 'A1', title: 'Moanin', lengthMs: null, notes: null },
  ];
  const backend = (over: { tracks?: unknown[]; artists?: unknown[] } = {}) => {
    apiGet.mockImplementation(async (path: string) => {
      if (path === `/lookup/musicbrainz/release/${MB}`) return release;
      if (path === '/album/a-1') return { id: 'a-1', tracks: over.tracks ?? ourTracks, credits: [] };
      if (path === '/artist') return over.artists ?? [];
      return null;
    });
    apiPatch.mockResolvedValue({});
    apiPost.mockImplementation(async (_path: string, body: { name: string }) => ({ id: `new-${body.name}` }));
  };
  const base = { albumId: 'a-1', musicbrainzReleaseId: MB, apply: ['credits', 'tracks'], in_tracks: 'A1 Moanin’\nA2 Are You Real?' };
  const albumPatch = () => apiPatch.mock.calls.find(([path]) => path === '/album/a-1')![1];

  it('credits ours, adopts a ticked name match, adds the rest, all in one album write', async () => {
    backend();
    await expect(applyLookup(form({ ...base, samePerson: 'mb-g' }))).rejects.toThrow(/^REDIRECT \/album\/a-1\?looked-up=1$/);
    expect(apiPatch).toHaveBeenCalledWith('/artist/ar-g', { musicbrainzId: 'mb-g', kind: 'person' });
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Jymie Merritt', musicbrainzId: 'mb-j', kind: 'person' });
    expect(albumPatch().credits).toEqual([
      { artistId: 'ar-m', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'musicbrainz', track: 0 },
      { artistId: 'ar-g', role: 'composer', detail: null, creditedAs: 'B. Golson', source: 'musicbrainz', track: 1 },
      { artistId: 'new-Jymie Merritt', role: 'performer', detail: 'double bass', creditedAs: null, source: 'musicbrainz', track: null },
    ]);
    expect(albumPatch().tracks).toHaveLength(2);
  });

  it('leaves the kind alone on a name match that has one', async () => {
    backend();
    release.people[1]!.match!.kind = 'group';
    try {
      await expect(applyLookup(form({ ...base, samePerson: 'mb-g' }))).rejects.toThrow(/looked-up=1/);
      expect(apiPatch).toHaveBeenCalledWith('/artist/ar-g', { musicbrainzId: 'mb-g' });
    } finally {
      release.people[1]!.match!.kind = 'unknown';
    }
  });

  it('adds an unticked name match as a new artist', async () => {
    backend();
    await expect(applyLookup(form(base))).rejects.toThrow('REDIRECT');
    expect(apiPatch).not.toHaveBeenCalledWith('/artist/ar-g', expect.anything());
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Benny Golson', musicbrainzId: 'mb-g', kind: 'person' });
  });

  it('uses the artist that already has the id when adding one 409s', async () => {
    backend({ artists: [{ id: 'ar-j', name: 'J. Merritt', musicbrainzId: 'mb-j' }] });
    apiPost.mockRejectedValue(new ApiError(409, 'taken'));
    await expect(applyLookup(form({ ...base, samePerson: 'mb-g' }))).rejects.toThrow(/looked-up=1/);
    expect(albumPatch().credits[2].artistId).toBe('ar-j');
  });

  it('places them on the album’s own tracks when Tracks isn’t ticked', async () => {
    backend();
    await expect(applyLookup(form({ ...base, apply: 'credits', samePerson: 'mb-g' }))).rejects.toThrow(/looked-up=1/);
    expect(albumPatch().credits.map((c: { track: number | null }) => c.track)).toEqual([1, 0, null]);
    expect(albumPatch()).not.toHaveProperty('tracks');
  });

  it('refuses, writing nothing, when the album lacks one of their tracks', async () => {
    backend({ tracks: [ourTracks[0]] });
    await expect(applyLookup(form({ ...base, apply: ['credits', 'title'], in_title: 'X' })))
      .rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=credits-tracks`);
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('refuses, writing nothing, when the second read came without personnel', async () => {
    backend();
    (release as { personnelSkipped?: boolean }).personnelSkipped = true;
    try {
      await expect(applyLookup(form({ ...base, apply: ['credits', 'title'], in_title: 'X' })))
        .rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=credits-skipped`);
      expect(apiPatch).not.toHaveBeenCalled();
      expect(apiPost).not.toHaveBeenCalled();
    } finally {
      delete (release as { personnelSkipped?: boolean }).personnelSkipped;
    }
  });

  it('gives a new album artist its MusicBrainz id', async () => {
    backend();
    await expect(applyLookup(form({ albumId: 'a-1', musicbrainzReleaseId: MB, apply: 'artists', in_artistName: 'Art Blakey', in_artistId: '', in_artistSourceId: 'mb-ab' })))
      .rejects.toThrow('REDIRECT');
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Art Blakey', musicbrainzId: 'mb-ab' });
  });
});

describe('applyLookup from Discogs (#169)', () => {
  const { musicbrainzReleaseId: _mb, ...fields } = incoming;
  it('saves the Discogs id, never a MusicBrainz one, and says so', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...fields, discogsReleaseId: '1234567', apply: ['genre'] })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\?looked-up=discogs$/);
    expect(apiPatch).toHaveBeenCalledWith('/album/a-1', { discogsReleaseId: '1234567', genre: 'Jazz' });
  });

  describe('its personnel', () => {
    const release = {
      source: 'discogs', discogsReleaseId: '1234567', title: 'Moanin', artists: [], creditsLeftOut: 0,
      tracks: [{ disc: 1, side: 'A', position: 'A1', title: 'Moanin', lengthMs: null }],
      people: [
        { discogsId: '11', name: 'Lee Morgan', kind: 'unknown', match: { id: 'ar-m', name: 'Lee Morgan', kind: 'person', by: 'discogs' } },
        { discogsId: '12', name: 'Benny Golson', kind: 'unknown', match: { id: 'ar-g', name: 'Benny Golson', kind: 'unknown', by: 'name' } },
        { discogsId: '13', name: 'Jymie Merritt', kind: 'unknown', match: null },
      ],
      credits: [
        { discogsId: '11', role: 'performer', detail: 'trumpet', creditedAs: null, track: null },
        { discogsId: '12', role: 'composer', detail: 'writer', creditedAs: 'B. Golson', track: 0 },
        { discogsId: '13', role: 'performer', detail: 'bass', creditedAs: null, track: null },
      ],
    };
    const backend = (over: object = {}, artists: unknown[] = []) => {
      apiGet.mockImplementation(async (path: string) => {
        if (path === '/lookup/discogs/release/1234567') return { ...release, ...over };
        if (path === '/album/a-1') return { id: 'a-1', tracks: release.tracks, credits: [] };
        return path === '/artist' ? artists : null;
      });
      apiPatch.mockResolvedValue({});
      apiPost.mockImplementation(async (_path: string, body: { name: string }) => ({ id: `new-${body.name}` }));
    };
    const base = { albumId: 'a-1', discogsReleaseId: '1234567', apply: 'credits' };

    it('goes in with Discogs ids, credited to Discogs', async () => {
      backend();
      await expect(applyLookup(form({ ...base, samePerson: '12' }))).rejects.toThrow(/looked-up=discogs/);
      expect(apiPatch).toHaveBeenCalledWith('/artist/ar-g', { discogsId: '12' });
      expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Jymie Merritt', discogsId: '13' });
      expect(apiPatch).toHaveBeenCalledWith('/album/a-1', {
        discogsReleaseId: '1234567',
        credits: [
          { artistId: 'ar-m', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'discogs', track: null },
          { artistId: 'ar-g', role: 'composer', detail: 'writer', creditedAs: 'B. Golson', source: 'discogs', track: 0 },
          { artistId: 'new-Jymie Merritt', role: 'performer', detail: 'bass', creditedAs: null, source: 'discogs', track: null },
        ],
      });
    });

    it('uses the artist that already has the Discogs id when adding one 409s', async () => {
      backend({}, [{ id: 'ar-j', name: 'J. Merritt', discogsId: '13' }]);
      apiPost.mockRejectedValue(new ApiError(409, 'taken'));
      await expect(applyLookup(form({ ...base, samePerson: '12' }))).rejects.toThrow(/looked-up=discogs/);
      expect(apiPatch.mock.calls.find(([path]) => path === '/album/a-1')![1].credits[2].artistId).toBe('ar-j');
    });

    it('never clears the album’s when a second read brings none', async () => {
      backend({ people: [], credits: [] });
      await expect(applyLookup(form(base))).rejects.toThrow('REDIRECT /album/a-1/lookup/1234567?error=credits-skipped');
      expect(apiPatch).not.toHaveBeenCalled();
    });
  });

  it('gives a new album artist its Discogs id', async () => {
    apiPatch.mockResolvedValue({});
    apiPost.mockResolvedValue({ id: 'n' });
    await expect(applyLookup(form({ albumId: 'a-1', discogsReleaseId: '1234567', apply: 'artists', in_artistName: 'Art Blakey', in_artistId: '', in_artistSourceId: '29977' })))
      .rejects.toThrow('REDIRECT');
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Art Blakey', discogsId: '29977' });
  });

  it('goes back to the Discogs release on a refusal', async () => {
    await expect(applyLookup(form({ ...fields, discogsReleaseId: '1234567' }))).rejects.toThrow('REDIRECT /album/a-1/lookup/1234567?error=nothing');
  });
});

// Both sources have the release (#169): each field says whose value to use.
describe('applyLookup from both', () => {
  const DC = '1234567';
  const both = {
    ...incoming, discogsReleaseId: DC, dc_title: 'Moanin', dc_year: '1959', dc_genre: 'Jazz / Hard Bop', dc_labelName: 'Blue Note Records', dc_labelId: '',
    dc_artistName: 'Art Blakey', dc_artistId: '', dc_artistSourceId: '29977',
  };
  const ids = { musicbrainzReleaseId: MB, discogsReleaseId: DC };
  const saved = () => apiPatch.mock.calls.find(([path]) => path === '/album/a-1')?.[1];

  it('takes each field from the one picked, keeps both ids, and leaves the rest', async () => {
    apiPatch.mockResolvedValue({});
    await expect(applyLookup(form({ ...both, from_title: '', from_year: 'musicbrainz', from_genre: 'discogs' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\?looked-up=both$/);
    expect(saved()).toEqual({ ...ids, year: 1958, genre: 'Jazz / Hard Bop' });
  });

  it('adds the label and artists of the one picked, with ids from there', async () => {
    apiPatch.mockResolvedValue({});
    apiPost.mockImplementation(async (path: string) => ({ id: `new${path}` }));
    await expect(applyLookup(form({ ...both, from_label: 'discogs', from_artists: 'discogs' }))).rejects.toThrow(/looked-up=both/);
    expect(apiPost.mock.calls).toEqual([['/label', { name: 'Blue Note Records' }], ['/artist', { name: 'Art Blakey', discogsId: '29977' }]]);
    expect(saved()).toEqual({ ...ids, labelId: 'new/label', artistIds: ['new/artist'] });
  });

  it('adds a new artist once when the artists and the personnel come from different places', async () => {
    apiPatch.mockResolvedValue({});
    apiPost.mockResolvedValue({ id: 'new-ab' });
    apiGet.mockResolvedValue({
      tracks: [], people: [{ discogsId: '29977', name: 'art blakey', kind: 'unknown', match: null }],
      credits: [{ discogsId: '29977', role: 'performer', detail: 'drums', creditedAs: null, track: null }],
    });
    await expect(applyLookup(form({
      ...both, in_artistName: 'Art Blakey', in_artistId: '', in_artistSourceId: 'mb-ab', from_artists: 'musicbrainz', from_credits: 'discogs',
    }))).rejects.toThrow(/looked-up=both/);
    expect(apiPost).toHaveBeenCalledExactlyOnceWith('/artist', { name: 'Art Blakey', musicbrainzId: 'mb-ab' });
    expect(apiPatch).toHaveBeenCalledWith('/artist/new-ab', { discogsId: '29977' });
    expect(saved()).toMatchObject({ artistIds: ['new-ab'], credits: [{ artistId: 'new-ab', source: 'discogs' }] });
  });

  it('ignores a source it doesn’t know', async () => {
    await expect(applyLookup(form({ ...both, from_genre: 'elsewhere' }))).rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=nothing`);
    expect(apiPatch).not.toHaveBeenCalled();
  });

  describe('tracks from one, personnel from the other', () => {
    const release = {
      source: 'discogs', discogsReleaseId: DC,
      tracks: [{ disc: 1, side: 'A', position: 'A1', title: 'Moanin', lengthMs: null }, { disc: 1, side: 'A', position: 'A2', title: 'Are You Real', lengthMs: null }],
      people: [{ discogsId: '11', name: 'Lee Morgan', kind: 'unknown', match: { id: 'ar-m', name: 'Lee Morgan', kind: 'person', by: 'discogs' } }],
      credits: [{ discogsId: '11', role: 'performer', detail: 'trumpet', creditedAs: null, track: 1 }],
    };
    const go = (in_tracks: string) => {
      apiPatch.mockResolvedValue({});
      apiGet.mockImplementation(async (path: string) => (path === `/lookup/discogs/release/${DC}` ? release : null));
      return applyLookup(form({ ...both, in_tracks, from_tracks: 'musicbrainz', from_credits: 'discogs' }));
    };

    it('places the personnel on the tracks picked', async () => {
      await expect(go('A2 Are You Real?\nA1 Moanin’')).rejects.toThrow(/looked-up=both/);
      expect(saved().credits).toEqual([{ artistId: 'ar-m', role: 'performer', detail: 'trumpet', creditedAs: null, source: 'discogs', track: 0 }]);
      expect(saved().tracks).toHaveLength(2);
    });

    it('refuses, writing nothing, when the picked tracks lack one', async () => {
      await expect(go('A1 Moanin’')).rejects.toThrow(`REDIRECT /album/a-1/lookup/${MB}?error=credits-tracks`);
      expect(apiPatch).not.toHaveBeenCalled();
    });
  });
});
