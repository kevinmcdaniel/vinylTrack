// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiGet = vi.fn();
const apiPatch = vi.fn();
const apiPost = vi.fn();
vi.mock('@/lib/api', () => ({
  apiGet: (...a: unknown[]) => apiGet(...a),
  apiPatch: (...a: unknown[]) => apiPatch(...a),
  apiPost: (...a: unknown[]) => apiPost(...a),
}));

const { importMembers } = await import('./actions');

const refused = (status: number) => new ApiError(status, 'refused');
const member = (over: object) => ({ musicbrainzId: 'mb-1', name: 'Someone', kind: 'person', beginYear: null, endYear: null, detail: null, match: null, ...over });
const byName = (over: object = {}) => ({ id: 'ar-lm', name: 'lee morgan', kind: 'unknown', by: 'name', ...over });
const lee = member({ musicbrainzId: 'mb-lm', name: 'Lee Morgan', beginYear: 1958, endYear: 1961, detail: 'trumpet', match: byName() });
const wayne = member({ musicbrainzId: 'mb-ws', name: 'Wayne Shorter', beginYear: 1959 });

const backend = (members: unknown[], artist: object = {}) => {
  apiGet.mockImplementation(async (path: string) =>
    path === '/lookup/musicbrainz/artist/mb-group' ? { musicbrainzId: 'mb-group', name: 'Messengers', members }
      : { id: 'ar-g', name: 'Messengers', kind: 'group', musicbrainzId: 'mb-group', ...artist });
  apiPatch.mockResolvedValue({});
};
const submit = (samePerson: string[] = [], id = 'ar-g') => {
  const f = new FormData();
  f.set('id', id);
  for (const s of samePerson) f.append('samePerson', s);
  return importMembers(f);
};
const row = (over: object) => ({ memberId: null, beginYear: null, endYear: null, detail: null, source: 'musicbrainz', ...over });
const rows = [
  row({ memberName: 'Lee Morgan', memberMusicbrainzId: 'mb-lm', beginYear: 1958, endYear: 1961, detail: 'trumpet' }),
  row({ memberName: 'Wayne Shorter', memberMusicbrainzId: 'mb-ws', beginYear: 1959 }),
];

describe('importMembers (#170)', () => {
  beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => undefined); });
  afterEach(() => { vi.restoreAllMocks(); apiGet.mockReset(); apiPatch.mockReset(); apiPost.mockReset(); });

  it('replaces the members with MusicBrainz’s, and never adds an artist', async () => {
    backend([lee, wayne]);
    await expect(submit()).rejects.toThrow(/^REDIRECT \/artist\/ar-g$/);
    expect(apiPatch).toHaveBeenCalledExactlyOnceWith('/artist/ar-g', { members: rows });
    expect(apiPost).not.toHaveBeenCalled();
  });

  it('saves the group, then gives a ticked name match its id, which links the waiting rows', async () => {
    backend([lee, { ...lee, beginYear: 1964, endYear: 1965 }, wayne]);
    await expect(submit(['mb-lm', 'mb-ws', 'mb-forged'])).rejects.toThrow('REDIRECT /artist/ar-g');
    expect(apiPatch.mock.calls.map(([path]) => path)).toEqual(['/artist/ar-g', '/artist/ar-lm']);
    expect(apiPatch.mock.calls[1]![1]).toEqual({ musicbrainzId: 'mb-lm', kind: 'person' });
  });

  it('leaves a kind someone set alone', async () => {
    backend([{ ...lee, match: byName({ kind: 'group' }) }]);
    await expect(submit(['mb-lm'])).rejects.toThrow('REDIRECT /artist/ar-g');
    expect(apiPatch.mock.calls[1]![1]).toEqual({ musicbrainzId: 'mb-lm' });
  });

  it('marks an artist with no kind a group, now that it has members', async () => {
    backend([wayne], { kind: 'unknown' });
    await expect(submit()).rejects.toThrow('REDIRECT /artist/ar-g');
    expect(apiPatch).toHaveBeenCalledWith('/artist/ar-g', { kind: 'group', members: [rows[1]] });
  });

  // Someone else has that id by now (the write linked them), the artist is gone
  // (the row stays a name), or it can't take the kind: the members are saved.
  it.each([409, 404, 406])('carries on when a name match can’t take its id (%i)', async (status) => {
    backend([lee]);
    apiPatch.mockResolvedValueOnce({}).mockRejectedValueOnce(refused(status));
    await expect(submit(['mb-lm'])).rejects.toThrow(/^REDIRECT \/artist\/ar-g$/);
    expect(apiPatch).toHaveBeenNthCalledWith(1, '/artist/ar-g', { members: [rows[0]] });
    expect(console.warn).toHaveBeenCalled();
  });

  it('never clears the list with an empty answer', async () => {
    backend([]);
    await expect(submit()).rejects.toThrow('REDIRECT /artist/ar-g/lookup?error=nothing');
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('saves nothing when MusicBrainz is busy', async () => {
    backend([lee]);
    const read = apiGet.getMockImplementation()!;
    apiGet.mockImplementation(async (path: string) => { if (path.startsWith('/lookup')) throw refused(503); return read(path); });
    await expect(submit(['mb-lm'])).rejects.toThrow('REDIRECT /artist/ar-g/lookup?error=busy');
    expect(apiPatch).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it('touches no other artist when the group’s write is refused', async () => {
    backend([lee]);
    apiPatch.mockRejectedValueOnce(refused(406));
    await expect(submit(['mb-lm'])).rejects.toThrow('REDIRECT /artist/ar-g/lookup?error=invalid');
    expect(apiPatch.mock.calls.map(([path]) => path)).toEqual(['/artist/ar-g']);
  });

  it('goes back with the code when the write is refused, or the group is gone', async () => {
    backend([wayne]);
    apiPatch.mockRejectedValueOnce(refused(406));
    await expect(submit()).rejects.toThrow('REDIRECT /artist/ar-g/lookup?error=invalid');
    apiGet.mockRejectedValue(refused(404));
    await expect(submit([], '../x')).rejects.toThrow('REDIRECT /artist/..%2Fx/lookup?error=not-found');
  });

  it('refuses an artist MusicBrainz has no id for', async () => {
    backend([wayne], { musicbrainzId: null });
    await expect(submit()).rejects.toThrow('REDIRECT /artist/ar-g/lookup?error=not-found');
    expect(apiPatch).not.toHaveBeenCalled();
  });
});
