// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiPost = vi.fn();
const apiPatch = vi.fn();
const apiDelete = vi.fn();
const apiGet = vi.fn();
vi.mock('@/lib/api', () => ({
  apiGet: (...a: unknown[]) => apiGet(...a),
  apiPost: (...a: unknown[]) => apiPost(...a),
  apiPatch: (...a: unknown[]) => apiPatch(...a),
  apiDelete: (...a: unknown[]) => apiDelete(...a),
}));

const { createCopy, updateCopy, deleteCopy, createOwnerInline, createLocationInline, createStoreInline, addCopy, searchAlbums, findAlbumMatches } = await import('./actions');

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

afterEach(() => { apiPost.mockReset(); apiPatch.mockReset(); apiDelete.mockReset(); apiGet.mockReset(); });

describe('createCopy', () => {
  // The BE 500s a date-only string, so the day goes out as midnight UTC.
  it('posts the copy with a full ISO date and a numeric price, then opens the album', async () => {
    apiPost.mockResolvedValue({ id: 'cp-1' });
    await expect(createCopy(form({
      albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1', condition: 'VG+', dateAcquired: '2024-05-01', price: '24.99', notes: ' signed ',
    }))).rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPost).toHaveBeenCalledWith('/copy', {
      albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1', condition: 'VG+', dateAcquired: '2024-05-01T00:00:00.000Z', price: 24.99, notes: 'signed',
    });
  });

  it('leaves out blank optional fields and a bad price', async () => {
    apiPost.mockResolvedValue({ id: 'cp-2' });
    await expect(createCopy(form({ albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1', price: 'cheap', dateAcquired: '' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1]).toEqual({ albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1' });
  });

  it.each([
    [406, 'invalid'],
    [403, 'forbidden'],
    [409, 'in-use'],
  ])('turns a %i into the new-copy form with ?error=%s', async (status, code) => {
    apiPost.mockRejectedValue(new ApiError(status, 'x'));
    await expect(createCopy(form({ albumId: 'a/1', locationId: '', ownerId: '' })))
      .rejects.toThrow(`REDIRECT /album/a%2F1/copy/new?error=${code}`);
  });
});

describe('updateCopy', () => {
  it('patches location and owner, nulling blank optional fields, then opens the album', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateCopy(form({ id: 'cp-1', albumId: 'a-1', locationId: 'l-2', ownerId: 'o-2', condition: '', dateAcquired: '', price: '', notes: '' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiPatch).toHaveBeenCalledWith('/copy/cp-1', {
      locationId: 'l-2', ownerId: 'o-2', condition: null, dateAcquired: null, price: null, notes: null,
    });
  });

  it('turns a 406 (location in another collection) into the edit form', async () => {
    apiPatch.mockRejectedValue(new ApiError(406, 'x'));
    await expect(updateCopy(form({ id: 'cp-1', albumId: 'a-1', locationId: 'l-x', ownerId: 'o-1' })))
      .rejects.toThrow('REDIRECT /copy/cp-1/edit?error=invalid');
  });
});

// #151: the store picker posts sourceId, blank for "No store". A digital
// copy's form has no picker, so its save must not touch the store.
describe('the store a copy came from', () => {
  const ids = { albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1' };

  it('goes out on create when picked, and is left out for No store', async () => {
    apiPost.mockResolvedValue({ id: 'cp-1', albumId: 'a-1' });
    await expect(createCopy(form({ ...ids, sourceId: 's-1' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1]).toEqual({ ...ids, sourceId: 's-1' });
    await expect(createCopy(form({ ...ids, sourceId: '' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[1]![1]).not.toHaveProperty('sourceId');
    await expect(addCopy(form({ ...ids, collectionId: 'c-1', albumMode: 'existing', sourceId: 's-1' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[2]![1]).toMatchObject({ sourceId: 's-1' });
  });

  it.each([
    ['sets a picked store', { sourceId: 's-2' }, 's-2'],
    ['clears it for No store', { sourceId: '' }, null],
  ])('edit %s', async (_case, fields, expected) => {
    apiPatch.mockResolvedValue({});
    await expect(updateCopy(form({ id: 'cp-1', ...ids, ...fields }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).toHaveProperty('sourceId', expected);
  });

  it('edit leaves the store alone when the form has no store field', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateCopy(form({ id: 'cp-1', ...ids }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.calls[0]![1]).not.toHaveProperty('sourceId');
  });
});

describe('createStoreInline', () => {
  const vault = { id: 's-1', type: 'store', name: 'Vinyl Vault', city: 'Austin', state: 'TX' };

  it('creates the store, blanks as null, and hands back its full label', async () => {
    apiPost.mockResolvedValue({ ...vault, id: 's-9', name: 'Discogs', city: null, state: null });
    await expect(createStoreInline({ name: ' Discogs ', city: ' ', state: '' })).resolves.toEqual({ item: { id: 's-9', label: 'Discogs' } });
    expect(apiPost).toHaveBeenCalledWith('/source', { name: 'Discogs', city: null, state: null });
  });

  it('hands back the store already in the list on a 409, whatever the case', async () => {
    apiPost.mockRejectedValue(new ApiError(409, 'x'));
    apiGet.mockResolvedValue([{ ...vault, id: 's-0', city: 'Waco' }, vault]);
    await expect(createStoreInline({ name: 'vinyl vault', city: 'AUSTIN', state: 'tx' }))
      .resolves.toEqual({ item: { id: 's-1', label: 'Vinyl Vault, Austin, TX' } });
  });

  it('answers any other refusal with its code', async () => {
    apiPost.mockRejectedValue(new ApiError(406, 'x'));
    await expect(createStoreInline({ name: '', city: '', state: '' })).resolves.toEqual({ error: 'invalid' });
  });
});

describe('deleteCopy', () => {
  it('deletes and goes back to the album', async () => {
    apiDelete.mockResolvedValue(null);
    await expect(deleteCopy(form({ id: 'cp-1', albumId: 'a-1' }))).rejects.toThrow(/^REDIRECT \/album\/a-1$/);
    expect(apiDelete).toHaveBeenCalledWith('/copy/cp-1');
  });

  it('turns a 404 into the edit form with ?error=not-found', async () => {
    apiDelete.mockRejectedValue(new ApiError(404, 'gone'));
    await expect(deleteCopy(form({ id: 'cp-1', albumId: 'a-1' }))).rejects.toThrow('REDIRECT /copy/cp-1/edit?error=not-found');
  });
});

// For PickOrAdd: answer, don't redirect, so the copy form keeps its state.
describe('createOwnerInline', () => {
  it('creates by name only and hands back the option', async () => {
    apiPost.mockResolvedValue({ id: 'o-9', name: 'Cousin Pat', userId: null });
    await expect(createOwnerInline(' Cousin Pat ')).resolves.toEqual({ item: { id: 'o-9', label: 'Cousin Pat' } });
    expect(apiPost).toHaveBeenCalledWith('/owner', { name: 'Cousin Pat' });
  });

  it('answers a refusal with its code', async () => {
    apiPost.mockRejectedValue(new ApiError(406, 'x'));
    await expect(createOwnerInline('')).resolves.toEqual({ error: 'invalid' });
  });
});

describe('createLocationInline', () => {
  it('creates a top-level location of the collection’s kind and hands back the option', async () => {
    apiPost.mockResolvedValue({ id: 'l-9', name: 'Garage' });
    await expect(createLocationInline('c1', 'digital', ' Garage ')).resolves.toEqual({ item: { id: 'l-9', label: 'Garage' } });
    expect(apiPost).toHaveBeenCalledWith('/location', { collectionId: 'c1', name: 'Garage', kind: 'digital' });
  });

  it('answers a refusal with its code', async () => {
    apiPost.mockRejectedValue(new ApiError(403, 'x'));
    await expect(createLocationInline('c1', 'physical', 'x')).resolves.toEqual({ error: 'forbidden' });
  });
});

// #123: add a copy from the collection page, with an existing album or a new one.
describe('addCopy', () => {
  const copyFields = { collectionId: 'c-1', locationId: 'l-1', ownerId: 'o-1', notes: ' first press ' };

  it('posts an existing album by id and lands on it with the added notice', async () => {
    apiPost.mockResolvedValue({ id: 'cp-9', albumId: 'a-1' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'existing', albumId: 'a-1', albumTitle: 'ignored' })))
      .rejects.toThrow(/^REDIRECT \/album\/a-1\?added=cp-9$/);
    expect(apiPost).toHaveBeenCalledWith('/copy', { albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1', notes: 'first press' });
  });

  it('posts a new album with its own fields, reading only the new half', async () => {
    apiPost.mockResolvedValue({ id: 'cp-10', albumId: 'a-new' });
    const f = form({ ...copyFields, albumMode: 'new', albumId: 'a-1', albumTitle: ' Blue ', format: 'LP', year: '1971', genre: '', albumNotes: 'gatefold' });
    f.append('artistIds', 'ar-1');
    f.append('artistIds', 'ar-2');
    await expect(addCopy(f)).rejects.toThrow(/^REDIRECT \/album\/a-new\?added=cp-10$/);
    expect(apiPost).toHaveBeenCalledWith('/copy', {
      album: { collectionId: 'c-1', title: 'Blue', format: 'LP', year: 1971, notes: 'gatefold', artistIds: ['ar-1', 'ar-2'] },
      locationId: 'l-1', ownerId: 'o-1', notes: 'first press',
    });
  });

  it('sends a new album’s label and catalog number as two fields (#164)', async () => {
    apiPost.mockResolvedValue({ id: 'cp-11', albumId: 'a-new' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Blue', labelId: 'l-1', catalogNumber: ' CS 9914 ' })))
      .rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album).toMatchObject({ labelId: 'l-1', catalogNumber: 'CS 9914' });
  });

  it('sends a new album’s MusicBrainz release id, barcode and cover when the lookup filled them (#16)', async () => {
    apiPost.mockResolvedValue({ id: 'cp-13', albumId: 'a-new' });
    const mbid = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
    await expect(addCopy(form({
      ...copyFields, albumMode: 'new', albumTitle: 'Moanin', musicbrainzReleaseId: mbid, barcode: ' 0777 ',
      coverImageUrl: `https://coverartarchive.org/release/${mbid}/front-500`,
    }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album).toMatchObject({
      musicbrainzReleaseId: mbid, barcode: '0777', coverImageUrl: `https://coverartarchive.org/release/${mbid}/front-500`,
    });
  });

  it('leaves them out when blank, and never sends them with an existing album', async () => {
    apiPost.mockResolvedValue({ id: 'cp-14', albumId: 'a-new' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Blue', musicbrainzReleaseId: '', barcode: '' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album).not.toHaveProperty('musicbrainzReleaseId');
    expect(apiPost.mock.calls[0]![1].album).not.toHaveProperty('barcode');
    await expect(addCopy(form({ ...copyFields, albumMode: 'existing', albumId: 'a-1', musicbrainzReleaseId: 'x' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[1]![1]).not.toHaveProperty('musicbrainzReleaseId');
  });

  it('leaves out a blank label or catalog number on a new album', async () => {
    apiPost.mockResolvedValue({ id: 'cp-12', albumId: 'a-new' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Blue', labelId: '', catalogNumber: '' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album).not.toHaveProperty('labelId');
    expect(apiPost.mock.calls[0]![1].album).not.toHaveProperty('catalogNumber');
  });

  it('ignores the new half’s label and catalog number for an existing album', async () => {
    apiPost.mockResolvedValue({ id: 'cp-13', albumId: 'a-1' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'existing', albumId: 'a-1', labelId: 'l-1', catalogNumber: 'CS 1' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1]).not.toHaveProperty('labelId');
    expect(apiPost.mock.calls[0]![1]).not.toHaveProperty('catalogNumber');
  });

  it.each([
    ['existing with no album picked', { albumMode: 'existing' }, 'pick-album', ''],
    ['new with no title', { albumMode: 'new', albumTitle: '  ' }, 'title', '&mode=new'],
  ])('sends %s back with a fixed code and no request', async (_case, fields, code, mode) => {
    await expect(addCopy(form({ ...copyFields, collectionId: 'c/1', ...fields })))
      .rejects.toThrow(`REDIRECT /collection/c%2F1/copy/new?error=${code}${mode}`);
    expect(apiPost).not.toHaveBeenCalled();
  });

  it.each([[406, 'invalid'], [403, 'forbidden'], [409, 'in-use']])('turns a %i into ?error=%s, keeping the mode', async (status, code) => {
    apiPost.mockRejectedValue(new ApiError(status, 'x'));
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Blue' })))
      .rejects.toThrow(`REDIRECT /collection/c-1/copy/new?error=${code}&mode=new`);
  });

  // #16: a refused save of an album filled in from MusicBrainz reopens it filled in.
  it('keeps the MusicBrainz release on a refusal, new album only', async () => {
    const mbid = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
    apiPost.mockRejectedValue(new ApiError(406, 'x'));
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Moanin', musicbrainzReleaseId: mbid })))
      .rejects.toThrow(`REDIRECT /collection/c-1/copy/new?error=invalid&mode=new&mbid=${mbid}`);
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: ' ', musicbrainzReleaseId: mbid })))
      .rejects.toThrow(`REDIRECT /collection/c-1/copy/new?error=title&mode=new&mbid=${mbid}`);
    await expect(addCopy(form({ ...copyFields, albumMode: 'existing', musicbrainzReleaseId: mbid })))
      .rejects.toThrow(/^REDIRECT \/collection\/c-1\/copy\/new\?error=pick-album$/);
  });
});

// #167: a new album's track list, as one-per-line text.
describe('addCopy — tracks', () => {
  const copyFields = { collectionId: 'c-1', locationId: 'l-1', ownerId: 'o-1' };

  it('sends a new album’s parsed tracks', async () => {
    apiPost.mockResolvedValue({ id: 'cp-1', albumId: 'a-new' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Moanin', tracks: "A1 Moanin' 9:35" }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album.tracks).toEqual([
      { disc: 1, side: 'A', position: 'A1', title: "Moanin'", lengthMs: 575000, notes: null },
    ]);
  });

  it('sends no tracks for empty text, or with an existing album', async () => {
    apiPost.mockResolvedValue({ id: 'cp-1', albumId: 'a-1' });
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Blue', tracks: ' ' }))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.calls[0]![1].album).not.toHaveProperty('tracks');
    await expect(addCopy(form({ ...copyFields, albumMode: 'existing', albumId: 'a-1', tracks: 'A1 x' }))).rejects.toThrow('REDIRECT');
    expect(JSON.stringify(apiPost.mock.calls[1]![1])).not.toContain('tracks');
  });

  it('sends a line with no title back, naming the line, keeping the lookup', async () => {
    const mbid = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
    await expect(addCopy(form({ ...copyFields, albumMode: 'new', albumTitle: 'Moanin', musicbrainzReleaseId: mbid, tracks: 'A1 x\nA2 4:50' })))
      .rejects.toThrow(`REDIRECT /collection/c-1/copy/new?error=tracks-no-title&mode=new&mbid=${mbid}&line=2`);
    expect(apiPost).not.toHaveBeenCalled();
  });
});

describe('searchAlbums', () => {
  it('asks for this collection\'s albums by title, up to 20, as picker rows', async () => {
    apiGet.mockResolvedValue(Array.from({ length: 25 }, (_, i) => ({ id: `a-${i}`, title: `T${i}`, year: 1970, artists: [{ id: 'ar', name: 'Miles' }] })));
    const rows = await searchAlbums('c-1', ' kind ');
    expect(apiGet).toHaveBeenCalledWith('/album', { collectionId: 'c-1', q: 'kind' });
    expect(rows).toHaveLength(20);
    expect(rows[0]).toEqual({ id: 'a-0', title: 'T0', year: 1970, artists: ['Miles'] });
  });

  it('asks nothing for a blank query, and answers [] when the BE refuses', async () => {
    expect(await searchAlbums('c-1', '  ')).toEqual([]);
    expect(apiGet).not.toHaveBeenCalled();
    apiGet.mockRejectedValue(new ApiError(500, 'down'));
    expect(await searchAlbums('c-1', 'kind')).toEqual([]);
  });
});

describe('findAlbumMatches', () => {
  it('asks the BE for look-alikes with the artists joined', async () => {
    apiGet.mockResolvedValue([{ id: 'a-1', title: 'Blue', year: null, artists: [{ id: 'ar-1', name: 'Joni' }], copyCount: 2 }]);
    const rows = await findAlbumMatches('c-1', ' Blue ', ['ar-1', 'ar-2']);
    expect(apiGet).toHaveBeenCalledWith('/album/matches', { collectionId: 'c-1', title: 'Blue', artistIds: 'ar-1,ar-2' });
    expect(rows).toEqual([{ id: 'a-1', title: 'Blue', year: null, artists: ['Joni'], copyCount: 2 }]);
  });

  it('warns about nothing for a blank title or a BE refusal', async () => {
    expect(await findAlbumMatches('c-1', '', [])).toEqual([]);
    apiGet.mockRejectedValue(new ApiError(500, 'down'));
    expect(await findAlbumMatches('c-1', 'Blue', [])).toEqual([]);
  });
});

// #169: the etching is the copy's. Discogs' text is used only when ticked.
describe('matrix / runout', () => {
  const copy = { id: 'cp-1', albumId: 'a-1', locationId: 'l-1', ownerId: 'o-1' };
  it('is sent as typed, cleared when blank, and left alone when the form has no box', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateCopy(form({ ...copy, matrixRunout: ' A: XY-1\r\nB: XY-2 ' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1].matrixRunout).toBe('A: XY-1\nB: XY-2');
    await expect(updateCopy(form({ ...copy, matrixRunout: '' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1].matrixRunout).toBeNull();
    await expect(updateCopy(form(copy))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1]).not.toHaveProperty('matrixRunout');
  });

  it('takes only the suggested lines ticked, after what was typed', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateCopy(form({ ...copy, matrixRunout: 'mine' }))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1].matrixRunout).toBe('mine');
    const ticked = (typed: string, ...lines: string[]) => {
      const data = form({ ...copy, matrixRunout: typed });
      lines.forEach((line) => data.append('matrixLine', line));
      return data;
    };
    await expect(updateCopy(ticked('', 'Side A: X-1', 'Side B: X-2'))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1].matrixRunout).toBe('Side A: X-1\nSide B: X-2');
    await expect(updateCopy(ticked('mine\r\nSide A: X-1', 'Side A: X-1', 'Side B: X-2'))).rejects.toThrow('REDIRECT');
    expect(apiPatch.mock.lastCall![1].matrixRunout).toBe('mine\nSide A: X-1\nSide B: X-2');
  });

  it('goes out with a new copy, and a new album carries its Discogs id', async () => {
    apiPost.mockResolvedValue({ id: 'cp-2', albumId: 'a-2' });
    const fields = { collectionId: 'c1', albumMode: 'new', albumTitle: 'Moanin', discogsReleaseId: '1234567', locationId: 'l-1', ownerId: 'o-1', matrixRunout: 'XY-1' };
    await expect(addCopy(form(fields))).rejects.toThrow('REDIRECT');
    expect(apiPost.mock.lastCall![1]).toMatchObject({ matrixRunout: 'XY-1', album: { discogsReleaseId: '1234567' } });
    apiPost.mockRejectedValue(new ApiError(406, 'x'));
    await expect(addCopy(form(fields))).rejects.toThrow('REDIRECT /collection/c1/copy/new?error=invalid&mode=new&discogs=1234567');
  });

  it('keeps what was picked from each source through a refusal', async () => {
    apiPost.mockRejectedValue(new ApiError(406, 'x'));
    const mbid = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
    await expect(addCopy(form({
      collectionId: 'c1', albumMode: 'new', albumTitle: 'Moanin', musicbrainzReleaseId: mbid, discogsReleaseId: '1234567', lookupFrom: 'genre,label', locationId: 'l-1', ownerId: 'o-1',
    }))).rejects.toThrow(`REDIRECT /collection/c1/copy/new?error=invalid&mode=new&mbid=${mbid}&discogs=1234567&from=genre%2Clabel`);
  });
});
