// @vitest-environment node
import { describe, it, expect, vi, afterEach } from 'vitest';
import { ApiError } from '@/lib/apiError';

// "Use this release" from add-copy's lookup (#16): add only the ticked label
// and artists we don't have, then open add-copy's New album prefilled.

vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
}));
const apiPost = vi.fn();
vi.mock('@/lib/api', () => ({ apiPost: (...a: unknown[]) => apiPost(...a) }));

const { chooseRelease } = await import('./actions');

const MB = '68cf83c9-3f68-4af2-9edd-37f22d5da600';
const NEXT = `REDIRECT /collection/c1/copy/new?mode=new&mbid=${MB}`;
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) f.append(k, one);
  return f;
};
const base = { collectionId: 'c1', musicbrainzReleaseId: MB, labelName: 'Blue Note' };

afterEach(() => { apiPost.mockReset(); });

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
});
