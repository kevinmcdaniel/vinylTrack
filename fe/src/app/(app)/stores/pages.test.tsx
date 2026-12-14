// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { stubAppEnv } from '@/tests/env';

const auth = vi.fn();
vi.mock('@/auth', () => ({ auth: () => auth() }));
vi.mock('next/navigation', () => ({
  redirect: vi.fn((url: string) => { throw new Error(`REDIRECT ${url}`); }),
  notFound: vi.fn(() => { throw new Error('NOT_FOUND'); }),
}));

const { default: StoresPage } = await import('./page');
const { default: EditStorePage } = await import('./[storeId]/edit/page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const vault = { id: 's-1', type: 'store', name: 'Vinyl Vault', city: 'Austin', state: 'TX' };

const signedIn = (isAdmin = false, stores: unknown[] = [vault]) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, { ...me, isAdmin });
    if (path.endsWith('/source')) return reply(200, stores);
    if (path.endsWith('/source/s-1')) return reply(200, vault);
    return reply(404);
  });
};
const list = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await StoresPage({ searchParams: Promise.resolve(query) }));
const edit = async (storeId = 's-1', query: Record<string, string> = {}) =>
  renderToStaticMarkup(await EditStorePage({ params: Promise.resolve({ storeId }), searchParams: Promise.resolve(query) }));

beforeEach(() => stubAppEnv());
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

// #151: the record stores the family has bought from.
describe('/stores', () => {
  it('sends a signed-out visitor to sign-in', async () => {
    auth.mockResolvedValue(null);
    await expect(list()).rejects.toThrow('REDIRECT /sign-in');
  });

  it('lists each store with where it is and an Edit link, and can add one', async () => {
    signedIn();
    const out = await list();
    expect(out).toContain('Vinyl Vault');
    expect(out).toContain('Austin, TX');
    expect(out).toContain('href="/stores/s-1/edit"');
    expect(out).toContain('Add store');
    for (const name of ['name', 'city', 'state']) expect(out).toContain(`name="${name}"`);
  });

  it('says so when there are none', async () => {
    signedIn(false, []);
    expect(await list()).toContain('No stores yet.');
  });

  it('explains a duplicate, and never echoes an unknown code', async () => {
    signedIn();
    expect(await list({ error: 'duplicate' })).toContain('already in the list');
    const out = await list({ error: '<b>x</b>' });
    expect(out).toContain('Something went wrong');
    expect(out).not.toMatch(/<b>x|&lt;b&gt;/);
  });
});

describe('/stores/[id]/edit', () => {
  it('fills in the store and hides Delete from a member', async () => {
    signedIn();
    const out = await edit();
    for (const value of ['Vinyl Vault', 'Austin', 'TX']) expect(out).toContain(`value="${value}"`);
    expect(out).not.toMatch(/>Delete</);
  });

  it('keeps an admin’s Delete inside a closed <details>', async () => {
    signedIn(true);
    const out = await edit();
    expect(out).toMatch(/<details>(?:(?!<\/details>)[\s\S])*>Delete<\/button>/);
  });

  it('explains a refused delete', async () => {
    signedIn(true);
    expect(await edit('s-1', { error: 'in-use' })).toMatch(/copies came from/);
  });

  it('404s a store that does not exist', async () => {
    signedIn();
    await expect(edit('nope')).rejects.toThrow('NOT_FOUND');
  });
});
