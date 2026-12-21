// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiGet = vi.fn();
const apiPatch = vi.fn();
vi.mock('@/lib/api', () => ({
  apiGet: (...a: unknown[]) => apiGet(...a),
  apiPatch: (...a: unknown[]) => apiPatch(...a),
}));

const { updateArtist } = await import('./actions');

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries({ id: 'ar-g', name: 'Messengers', sortName: '', kind: 'group', notes: '', ...fields })) f.set(k, v);
  return f;
};
const backend = (members: unknown[] = []) => {
  apiGet.mockImplementation(async (path: string) =>
    path === '/artist' ? [{ id: 'ar-g', name: 'Messengers' }, { id: 'ar-lm', name: 'Lee Morgan' }] : { id: 'ar-g', members });
  apiPatch.mockResolvedValue({});
};
const sent = () => apiPatch.mock.calls[0]![1];

afterEach(() => { apiGet.mockReset(); apiPatch.mockReset(); });

describe('updateArtist (#170)', () => {
  it('patches the trimmed fields, clears blank ones, and goes back to the artist', async () => {
    backend();
    await expect(updateArtist(form({ id: '../user/x', name: ' The Messengers ', sortName: ' Messengers, The ' })))
      .rejects.toThrow(/^REDIRECT \/artist\/..%2Fuser%2Fx$/);
    expect(apiPatch).toHaveBeenCalledWith('/artist/..%2Fuser%2Fx', { name: 'The Messengers', sortName: 'Messengers, The', kind: 'group', notes: null });
  });

  it('refuses a blank name before writing', async () => {
    await expect(updateArtist(form({ name: '  ' }))).rejects.toThrow('REDIRECT /artist/ar-g/edit?error=name');
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('sends members only when the text changed, whatever the line endings', async () => {
    backend();
    await expect(updateArtist(form({ members: 'A\r\nB', membersOriginal: 'A\nB' }))).rejects.toThrow('REDIRECT /artist/ar-g');
    expect(sent()).not.toHaveProperty('members');
    expect(apiGet).not.toHaveBeenCalled();
  });

  it('reads a changed box into members, linking ours and keeping who a line was', async () => {
    backend([{ artist: null, memberName: 'Bobby Timmons', memberMusicbrainzId: 'mb-t', beginYear: 1958, endYear: null, detail: null, source: 'musicbrainz' }]);
    await expect(updateArtist(form({ members: 'Bobby Timmons | 1958–1961\nLee Morgan | 1958–', membersOriginal: 'Bobby Timmons | 1958–' })))
      .rejects.toThrow(/^REDIRECT \/artist\/ar-g$/);
    expect(sent().members).toEqual([
      { memberId: null, memberName: 'Bobby Timmons', memberMusicbrainzId: 'mb-t', beginYear: 1958, endYear: 1961, detail: null, source: 'manual' },
      { memberId: 'ar-lm', memberName: 'Lee Morgan', memberMusicbrainzId: null, beginYear: 1958, endYear: null, detail: null, source: 'manual' },
    ]);
  });

  it('clears them all when the box is emptied', async () => {
    backend();
    await expect(updateArtist(form({ members: '', membersOriginal: 'A' }))).rejects.toThrow('REDIRECT /artist/ar-g');
    expect(sent().members).toEqual([]);
  });

  it('sends a line it can’t read back with its number, writing nothing', async () => {
    backend();
    await expect(updateArtist(form({ members: 'A\nB | fifties', membersOriginal: '' })))
      .rejects.toThrow('REDIRECT /artist/ar-g/edit?error=members-bad-years&line=2');
    expect(apiPatch).not.toHaveBeenCalled();
  });

  it('refuses a person with members, changed or not, but not one whose box is emptied', async () => {
    backend();
    await expect(updateArtist(form({ kind: 'person', members: 'A', membersOriginal: 'A' })))
      .rejects.toThrow('REDIRECT /artist/ar-g/edit?error=members-person');
    expect(apiPatch).not.toHaveBeenCalled();
    await expect(updateArtist(form({ kind: 'person', members: ' ', membersOriginal: 'A' }))).rejects.toThrow(/^REDIRECT \/artist\/ar-g$/);
    expect(sent()).toMatchObject({ kind: 'person', members: [] });
  });

  it('treats an artist deleted meanwhile like any refusal, even when reading its members', async () => {
    apiGet.mockRejectedValue(new ApiError(404, 'x'));
    await expect(updateArtist(form({ members: 'A', membersOriginal: '' }))).rejects.toThrow('REDIRECT /artist/ar-g/edit?error=not-found');
    expect(apiPatch).not.toHaveBeenCalled();
    const boom = new ApiError(503, 'down');
    apiGet.mockRejectedValue(boom);
    await expect(updateArtist(form({ members: 'A', membersOriginal: '' }))).rejects.toBe(boom);
  });

  it('turns a refusal into ?error= and lets anything unexpected through', async () => {
    backend();
    apiPatch.mockRejectedValue(new ApiError(406, 'x'));
    await expect(updateArtist(form({}))).rejects.toThrow('REDIRECT /artist/ar-g/edit?error=invalid');
    const boom = new ApiError(500, 'boom');
    apiPatch.mockRejectedValue(boom);
    await expect(updateArtist(form({}))).rejects.toBe(boom);
  });
});
