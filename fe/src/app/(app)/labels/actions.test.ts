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

const { createLabel, updateLabel, deleteLabel, addAbbreviation, removeAbbreviation } = await import('./actions');

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

afterEach(() => { apiPost.mockReset(); apiPatch.mockReset(); apiDelete.mockReset(); });

// #164: a label's name and its abbreviations are separate writes, one call each.
describe('createLabel', () => {
  it('posts the trimmed name only, then opens the new label to add abbreviations', async () => {
    apiPost.mockResolvedValue({ id: 'l/1' });
    await expect(createLabel(form({ name: ' Columbia ' }))).rejects.toThrow(/^REDIRECT \/labels\/l%2F1\/edit$/);
    expect(apiPost).toHaveBeenCalledWith('/label', { name: 'Columbia' });
  });

  it.each([[406, 'invalid'], [409, 'duplicate']])('turns a %i into ?error=%s on the list', async (status, code) => {
    apiPost.mockRejectedValue(new ApiError(status, 'x'));
    await expect(createLabel(form({ name: 'x' }))).rejects.toThrow(`REDIRECT /labels?error=${code}`);
  });

  it('lets an unexpected failure through to the error page', async () => {
    const boom = new ApiError(500, 'boom');
    apiPost.mockRejectedValue(boom);
    await expect(createLabel(form({ name: 'x' }))).rejects.toBe(boom);
  });
});

describe('updateLabel', () => {
  it('patches the name only, with the id escaped, and goes back to the list', async () => {
    apiPatch.mockResolvedValue({});
    await expect(updateLabel(form({ id: '../user/x', name: ' Columbia ' }))).rejects.toThrow(/^REDIRECT \/labels$/);
    expect(apiPatch).toHaveBeenCalledWith('/label/..%2Fuser%2Fx', { name: 'Columbia' });
  });

  it('sends a duplicate back to the edit page, and a missing label to the list', async () => {
    apiPatch.mockRejectedValue(new ApiError(409, 'x'));
    await expect(updateLabel(form({ id: 'l-1', name: 'x' }))).rejects.toThrow('REDIRECT /labels/l-1/edit?error=duplicate');
    apiPatch.mockRejectedValue(new ApiError(404, 'x'));
    await expect(updateLabel(form({ id: 'l-1', name: 'x' }))).rejects.toThrow('REDIRECT /labels?error=not-found');
  });
});

describe('deleteLabel', () => {
  it('deletes and goes back to the list', async () => {
    apiDelete.mockResolvedValue(null);
    await expect(deleteLabel(form({ id: 'l-1' }))).rejects.toThrow(/^REDIRECT \/labels$/);
    expect(apiDelete).toHaveBeenCalledWith('/label/l-1');
  });

  it.each([[409, 'in-use'], [403, 'forbidden']])('turns a %i into ?error=%s on the edit page', async (status, code) => {
    apiDelete.mockRejectedValue(new ApiError(status, 'x'));
    await expect(deleteLabel(form({ id: 'l-1' }))).rejects.toThrow(`REDIRECT /labels/l-1/edit?error=${code}`);
  });
});

describe('addAbbreviation', () => {
  it('posts one trimmed abbreviation to the label, and stays on its edit page', async () => {
    apiPost.mockResolvedValue({ id: 'a-1', abbreviation: 'CS' });
    await expect(addAbbreviation(form({ id: 'l-1', abbreviation: ' CS ' }))).rejects.toThrow(/^REDIRECT \/labels\/l-1\/edit$/);
    expect(apiPost).toHaveBeenCalledWith('/label/l-1/abbreviation', { abbreviation: 'CS' });
  });

  it.each([[406, 'abbreviation-invalid'], [409, 'abbreviation-duplicate']])('turns a %i into ?error=%s', async (status, code) => {
    apiPost.mockRejectedValue(new ApiError(status, 'x'));
    await expect(addAbbreviation(form({ id: 'l-1', abbreviation: 'x' }))).rejects.toThrow(`REDIRECT /labels/l-1/edit?error=${code}`);
  });

  it('sends a missing label to the list', async () => {
    apiPost.mockRejectedValue(new ApiError(404, 'x'));
    await expect(addAbbreviation(form({ id: 'l-1', abbreviation: 'x' }))).rejects.toThrow('REDIRECT /labels?error=not-found');
  });
});

describe('removeAbbreviation', () => {
  it('deletes that one, both ids escaped, and stays on the edit page', async () => {
    apiDelete.mockResolvedValue(null);
    await expect(removeAbbreviation(form({ id: 'l-1', abbreviationId: 'a/1' }))).rejects.toThrow(/^REDIRECT \/labels\/l-1\/edit$/);
    expect(apiDelete).toHaveBeenCalledWith('/label/l-1/abbreviation/a%2F1');
  });

  it('says so when it was already gone', async () => {
    apiDelete.mockRejectedValue(new ApiError(404, 'x'));
    await expect(removeAbbreviation(form({ id: 'l-1', abbreviationId: 'a-1' }))).rejects.toThrow('REDIRECT /labels/l-1/edit?error=abbreviation-gone');
  });
});
