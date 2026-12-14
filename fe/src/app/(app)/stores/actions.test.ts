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
}));

const { createStore, updateStore, deleteStore } = await import('./actions');

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

afterEach(() => { apiPost.mockReset(); apiPatch.mockReset(); apiDelete.mockReset(); });

describe('createStore', () => {
  it('posts the trimmed fields, blanks as null, and goes back to the list', async () => {
    apiPost.mockResolvedValue({ id: 's-1' });
    await expect(createStore(form({ name: ' Vinyl Vault ', city: ' Austin ', state: '' }))).rejects.toThrow(/^REDIRECT \/stores$/);
    expect(apiPost).toHaveBeenCalledWith('/source', { name: 'Vinyl Vault', city: 'Austin', state: null });
  });

  it.each([[406, 'invalid'], [409, 'duplicate']])('turns a %i into ?error=%s', async (status, code) => {
    apiPost.mockRejectedValue(new ApiError(status, 'x'));
    await expect(createStore(form({ name: 'x' }))).rejects.toThrow(`REDIRECT /stores?error=${code}`);
  });

  it('lets an unexpected failure through to the error page', async () => {
    const boom = new ApiError(500, 'boom');
    apiPost.mockRejectedValue(boom);
    await expect(createStore(form({ name: 'x' }))).rejects.toBe(boom);
  });
});

describe('updateStore', () => {
  it('patches all three fields, so a blank clears, with the id escaped', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateStore(form({ id: '../user/x', name: 'Vault', city: '', state: 'TX' }))).rejects.toThrow(/^REDIRECT \/stores$/);
    expect(apiPatch).toHaveBeenCalledWith('/source/..%2Fuser%2Fx', { name: 'Vault', city: null, state: 'TX' });
  });

  it('sends a duplicate back to the edit page, and a missing store to the list', async () => {
    apiPatch.mockRejectedValue(new ApiError(409, 'x'));
    await expect(updateStore(form({ id: 's-1', name: 'Vault' }))).rejects.toThrow('REDIRECT /stores/s-1/edit?error=duplicate');
    apiPatch.mockRejectedValue(new ApiError(404, 'x'));
    await expect(updateStore(form({ id: 's-1', name: 'Vault' }))).rejects.toThrow('REDIRECT /stores?error=not-found');
  });
});

describe('deleteStore', () => {
  it('deletes and goes back to the list', async () => {
    apiDelete.mockResolvedValue(null);
    await expect(deleteStore(form({ id: 's-1' }))).rejects.toThrow(/^REDIRECT \/stores$/);
    expect(apiDelete).toHaveBeenCalledWith('/source/s-1');
  });

  it.each([[409, 'in-use'], [403, 'forbidden']])('turns a %i into ?error=%s on the edit page', async (status, code) => {
    apiDelete.mockRejectedValue(new ApiError(status, 'x'));
    await expect(deleteStore(form({ id: 's-1' }))).rejects.toThrow(`REDIRECT /stores/s-1/edit?error=${code}`);
  });
});
