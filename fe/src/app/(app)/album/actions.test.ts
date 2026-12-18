// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiPost = vi.fn();
const apiPatch = vi.fn();
const apiDelete = vi.fn();
vi.mock('@/lib/api', () => ({
  apiPost: (...a: unknown[]) => apiPost(...a),
  apiPatch: (...a: unknown[]) => apiPatch(...a),
  apiDelete: (...a: unknown[]) => apiDelete(...a),
  apiGet: (...a: unknown[]) => apiGet(...a),
}));

const apiGet = vi.fn();
const { updateAlbum, deleteAlbum, createArtist, createLabelInline } = await import('./actions');

const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) f.append(k, one);
  return f;
};

afterEach(() => { apiPost.mockReset(); apiPatch.mockReset(); apiDelete.mockReset(); apiGet.mockReset(); });

describe('updateAlbum', () => {
  // Blank means "clear it": null, not omitted, or an edit could never remove a value.
  it('patches every field, nulling blanks, and replaces the artist list', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ id: 'a-1', title: 'Kind of Blue', format: '', year: '', genre: 'Jazz', notes: '' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPatch).toHaveBeenCalledWith('/album/a-1', {
      title: 'Kind of Blue', format: null, year: null, genre: 'Jazz', notes: null, artistIds: [],
    });
  });

  it('turns a 404 into the edit form with ?error=not-found', async () => {
    apiPatch.mockRejectedValue(new ApiError(404, 'gone'));
    await expect(updateAlbum(form({ id: 'a-x', title: 't' }))).rejects.toThrow('REDIRECT /album/a-x/edit?error=not-found');
  });
});

// #167: the track list, as one-per-line text, replaces the album's whole list.
describe('updateAlbum — tracks', () => {
  const base = { id: 'a-1', title: 'Moanin' };

  it('sends the parsed tracks when the form has the field', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ ...base, tracks: "A1 Moanin' 9:35\nB1 Blues March" }))).rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPatch.mock.calls[0]![1].tracks).toEqual([
      { disc: 1, side: 'A', position: 'A1', title: "Moanin'", lengthMs: 575000, notes: null },
      { disc: 1, side: 'B', position: 'B1', title: 'Blues March', lengthMs: null, notes: null },
    ]);
  });

  it('clears them with empty text, and leaves them alone without the field', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ ...base, tracks: '  ' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1].tracks).toEqual([]);
    await expect(updateAlbum(form(base))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[1]![1]).not.toHaveProperty('tracks');
  });

  // Text rounds lengths to the second and can't hold every title, so saving
  // another field must not send the tracks back rewritten.
  it('sends no tracks when the text is what the form started with', async () => {
    apiPatch.mockResolvedValue({});
    const text = "A1 Moanin' 9:35\nB1 A | B";
    await expect(updateAlbum(form({ ...base, tracks: text, tracksOriginal: text }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('tracks');
  });

  it('ignores line-ending and trailing-space differences when comparing', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ ...base, tracks: "A1 Moanin' 9:35\r\nB1 Blues  \n", tracksOriginal: "A1 Moanin' 9:35\nB1 Blues" }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('tracks');
  });

  it('sends them when the text changed', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ ...base, tracks: "A1 Moanin' 9:36", tracksOriginal: "A1 Moanin' 9:35" }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1].tracks).toHaveLength(1);
  });

  it('sends a line with no title back to the form, naming the line, without saving', async () => {
    await expect(updateAlbum(form({ ...base, tracks: 'A1 Moanin\nA2 4:50' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\/edit\?error=tracks-no-title&line=2$/);
    expect(apiPatch).not.toHaveBeenCalled();
  });
});

// #168: the credits box, one line per person + role + detail.
describe('updateAlbum — credits', () => {
  const base = { id: 'a-1', title: 'Moanin' };
  const current = {
    tracks: [
      { id: 't1', disc: 1, side: 'A', position: 'A1', title: 'Moanin’', lengthMs: null, notes: null },
      { id: 't2', disc: 1, side: 'B', position: 'B1', title: 'Blues March', lengthMs: null, notes: null },
    ],
    credits: [{ id: 'c1', trackId: 't1', role: 'performer', detail: 'trumpet', creditedAs: 'L. Morgan', source: 'musicbrainz', artist: { id: 'm', name: 'Lee Morgan' } }],
  };
  const artists = [{ id: 'm', name: 'Lee Morgan' }, { id: 'l', name: 'Alfred Lion' }];
  const backend = () => {
    apiGet.mockImplementation(async (path: string) => (path === '/album/a-1' ? current : path === '/artist' ? artists : null));
    apiPatch.mockResolvedValue({});
  };

  it('sends nothing, and reads nothing, when the text is what the form started with', async () => {
    backend();
    const text = 'Lee Morgan | performer | trumpet | A1';
    await expect(updateAlbum(form({ ...base, credits: text, creditsOriginal: `${text}\n` }))).rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('credits');
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('sends the whole list when it changed, keeping what an unchanged line had', async () => {
    backend();
    await expect(updateAlbum(form({ ...base, credits: 'Lee Morgan | performer | trumpet | A1\nAlfred Lion | producer', creditsOriginal: 'Lee Morgan | performer | trumpet | A1' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPatch.mock.calls[0]![1].credits).toEqual([
      { artistId: 'm', role: 'performer', detail: 'trumpet', creditedAs: 'L. Morgan', source: 'musicbrainz', track: 0 },
      { artistId: 'l', role: 'producer', detail: null, creditedAs: null, source: 'manual', track: null },
    ]);
  });

  it('names tracks against the list this same save writes', async () => {
    backend();
    await expect(updateAlbum(form({ ...base, tracks: 'Disc 2\nC1 Late\nDisc 1\nA1 Early', tracksOriginal: 'A1 Moanin’', credits: 'Lee Morgan | performer | | C1', creditsOriginal: '' })))
      .rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1].credits[0].track).toBe(1);
  });

  it('clears them with empty text', async () => {
    backend();
    await expect(updateAlbum(form({ ...base, credits: ' ', creditsOriginal: 'Lee Morgan | performer' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1].credits).toEqual([]);
  });

  it('adds a + name as a new artist once, then credits it', async () => {
    backend();
    apiPost.mockResolvedValue({ id: 'cf', name: 'Curtis Fuller' });
    await expect(updateAlbum(form({ ...base, credits: '+Curtis Fuller | performer | trombone | B1\n+curtis fuller | arranger', creditsOriginal: '' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPost).toHaveBeenCalledTimes(1);
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Curtis Fuller' });
    expect(apiPatch.mock.calls[0]![1].credits.map((c: { artistId: string; track: number | null }) => [c.artistId, c.track])).toEqual([['cf', 1], ['cf', null]]);
  });

  it('sends a bad line back to the form, naming it, writing nothing', async () => {
    backend();
    await expect(updateAlbum(form({ ...base, credits: 'Lee Morgan | performer\nCurtis Fuller | performer', creditsOriginal: '' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\/edit\?error=credits-unknown-artist&line=2$/);
    expect(apiPatch).not.toHaveBeenCalled();
    expect(apiPost).not.toHaveBeenCalled();
  });
});

describe('deleteAlbum', () => {
  it('deletes and goes back to the collection', async () => {
    apiDelete.mockResolvedValue(null);
    await expect(deleteAlbum(form({ id: 'a-1', collectionId: 'c1' }))).rejects.toThrow(/^REDIRECT \/collection\/c1$/);
    expect(apiDelete).toHaveBeenCalledWith('/album/a-1');
  });

  it('stays on the edit form with ?error=in-use while copies or wants remain', async () => {
    apiDelete.mockRejectedValue(new ApiError(409, 'Album is still referenced by 1 copy.'));
    await expect(deleteAlbum(form({ id: 'a-1', collectionId: 'c1' }))).rejects.toThrow('REDIRECT /album/a-1/edit?error=in-use');
  });
});

// Called from ArtistPicker, so it answers instead of redirecting.
describe('createArtist', () => {
  it('creates the artist and hands it back', async () => {
    apiPost.mockResolvedValue({ id: 'ar-9', name: 'Bill Evans', sortName: null, notes: null });
    await expect(createArtist(' Bill Evans ')).resolves.toEqual({ artist: { id: 'ar-9', name: 'Bill Evans' } });
    expect(apiPost).toHaveBeenCalledWith('/artist', { name: 'Bill Evans' });
  });

  it('answers a refusal with its code, never the BE message', async () => {
    apiPost.mockRejectedValue(new ApiError(406, '<b>name</b> is required.'));
    await expect(createArtist('')).resolves.toEqual({ error: 'invalid' });
  });
});

// #164: label and catalog number are separate fields; a blank one clears just itself.
describe('updateAlbum — label and catalog number', () => {
  it.each([
    ['sends both', { labelId: 'l-1', catalogNumber: ' CS 9914 ' }, { labelId: 'l-1', catalogNumber: 'CS 9914' }],
    ['clears each on its own', { labelId: '', catalogNumber: 'CS 1' }, { labelId: null, catalogNumber: 'CS 1' }],
    ['clears the number alone', { labelId: 'l-1', catalogNumber: '' }, { labelId: 'l-1', catalogNumber: null }],
  ])('%s', async (_case, fields, expected) => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ id: 'a-1', title: 't', ...fields }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).toMatchObject(expected);
  });

  it('leaves both alone when the form has neither field', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateAlbum(form({ id: 'a-1', title: 't' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('labelId');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('catalogNumber');
  });
});

describe('createLabelInline', () => {
  const columbia = { id: 'l-1', name: 'Columbia', abbreviations: [] };

  it('creates the label, then adds its abbreviation, and answers with the label', async () => {
    apiPost.mockResolvedValueOnce(columbia).mockResolvedValueOnce({ id: 'ab-1', abbreviation: 'CS' });
    await expect(createLabelInline({ name: ' Columbia ', abbreviation: ' CS ' }))
      .resolves.toEqual({ label: { ...columbia, abbreviations: [{ id: 'ab-1', abbreviation: 'CS' }] } });
    expect(apiPost.mock.calls).toEqual([['/label', { name: 'Columbia' }], ['/label/l-1/abbreviation', { abbreviation: 'CS' }]]);
  });

  it('makes one call when no abbreviation is given', async () => {
    apiPost.mockResolvedValueOnce(columbia);
    await expect(createLabelInline({ name: 'Columbia', abbreviation: ' ' })).resolves.toEqual({ label: columbia });
    expect(apiPost).toHaveBeenCalledTimes(1);
  });

  it('hands back the label already in the list on a 409, keeping its abbreviations', async () => {
    const existing = { id: 'l-9', name: 'Columbia', abbreviations: [{ id: 'ab-9', abbreviation: 'CL' }] };
    apiPost.mockRejectedValueOnce(new ApiError(409, 'dup')).mockRejectedValueOnce(new ApiError(409, 'has it'));
    apiGet.mockResolvedValue([{ id: 'l-2', name: 'Capitol', abbreviations: [] }, existing]);
    await expect(createLabelInline({ name: 'columbia', abbreviation: 'CL' })).resolves.toEqual({ label: existing });
  });

  it('keeps the new label when only its abbreviation is refused', async () => {
    apiPost.mockResolvedValueOnce(columbia).mockRejectedValueOnce(new ApiError(406, 'blank'));
    await expect(createLabelInline({ name: 'Columbia', abbreviation: '-' })).resolves.toEqual({ label: columbia });
  });

  it('answers a refused name with its code', async () => {
    apiPost.mockRejectedValueOnce(new ApiError(406, 'x'));
    await expect(createLabelInline({ name: ' ', abbreviation: '' })).resolves.toEqual({ error: 'invalid' });
  });
});
