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

const { default: LabelsPage } = await import('./page');
const { default: EditLabelPage } = await import('./[labelId]/edit/page');

const reply = (status: number, data: unknown = null) =>
  new Response(JSON.stringify({ data, status }), { status, headers: { 'content-type': 'application/json' } });
const me = { id: 'u-1', email: 'kevin@example.com', name: 'Kevin', avatar: null, status: 'active', isAdmin: false };
const columbia = { id: 'l-1', name: 'Columbia', abbreviations: [{ id: 'a-1', abbreviation: 'CL' }, { id: 'a-2', abbreviation: 'CS' }] };
const bare = { id: 'l-2', name: 'Bare Digits', abbreviations: [] };

const signedIn = (isAdmin = false, labels: unknown[] = [columbia, bare]) => {
  auth.mockResolvedValue({ user: { id: 'u-1' } });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const path = new URL(String(input)).pathname;
    if (path.endsWith('/auth/me')) return reply(200, { ...me, isAdmin });
    if (path.endsWith('/label')) return reply(200, labels);
    if (path.endsWith('/label/l-1')) return reply(200, columbia);
    if (path.endsWith('/label/l-2')) return reply(200, bare);
    return reply(404);
  });
};
const list = async (query: Record<string, string> = {}) =>
  renderToStaticMarkup(await LabelsPage({ searchParams: Promise.resolve(query) }));
const edit = async (labelId = 'l-1', query: Record<string, string> = {}) =>
  renderToStaticMarkup(await EditLabelPage({ params: Promise.resolve({ labelId }), searchParams: Promise.resolve(query) }));

beforeEach(() => stubAppEnv());
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); auth.mockReset(); });

// #164: the family's record labels and the abbreviations each uses in its catalog numbers.
describe('/labels', () => {
  it('sends a signed-out visitor to sign-in', async () => {
    auth.mockResolvedValue(null);
    await expect(list()).rejects.toThrow('REDIRECT /sign-in');
  });

  it('lists each label with its abbreviations and an Edit link, and can add one by name', async () => {
    signedIn();
    const out = await list();
    expect(out).toContain('Columbia');
    expect(out).toContain('CL, CS');
    expect(out).toContain('href="/labels/l-1/edit"');
    expect(out).toContain('Add label');
    expect(out).toContain('name="name"');
    expect(out).not.toContain('name="abbreviation"');
  });

  it('shows a label with no abbreviations without any', async () => {
    signedIn();
    const out = await list();
    expect(out).toContain('Bare Digits');
    expect(out).toContain('href="/labels/l-2/edit"');
  });

  it('says so when there are none', async () => {
    signedIn(false, []);
    expect(await list()).toContain('No labels yet.');
  });

  it('explains a duplicate, and never echoes an unknown code', async () => {
    signedIn();
    expect(await list({ error: 'duplicate' })).toContain('already in the list');
    const out = await list({ error: '<b>x</b>' });
    expect(out).toContain('Something went wrong');
    expect(out).not.toMatch(/<b>x|&lt;b&gt;/);
  });
});

describe('/labels/[id]/edit', () => {
  it('fills in the name, and hides Delete from a member', async () => {
    signedIn();
    const out = await edit();
    expect(out).toContain('value="Columbia"');
    expect(out).not.toMatch(/>Delete</);
  });

  it('lists each abbreviation with its own Remove form, and an Add abbreviation form', async () => {
    signedIn();
    const out = await edit();
    for (const [id, abbr] of [['a-1', 'CL'], ['a-2', 'CS']]) {
      expect(out).toContain(`aria-label="Remove ${abbr}"`);
      expect(out).toContain(`name="abbreviationId" value="${id}"`);
    }
    expect(out.match(/<form/g)).toHaveLength(4); // name, two removes, add
    expect(out).toContain('name="abbreviation"');
    expect(out).toContain('Add abbreviation');
  });

  it('says a label with none has none', async () => {
    signedIn();
    expect(await edit('l-2')).toContain('No abbreviations yet.');
  });

  it('keeps an admin’s Delete inside a closed <details>', async () => {
    signedIn(true);
    const out = await edit();
    expect(out).toMatch(/<details>(?:(?!<\/details>)[\s\S])*>Delete<\/button>/);
  });

  it.each([
    ['in-use', /albums are on that label/],
    ['abbreviation-duplicate', /already has that abbreviation/],
    ['abbreviation-invalid', /Type an abbreviation/],
    ['abbreviation-gone', /already removed/],
  ])('explains %s', async (code, message) => {
    signedIn(true);
    expect(await edit('l-1', { error: code })).toMatch(message);
  });

  it('404s a label that does not exist', async () => {
    signedIn();
    await expect(edit('nope')).rejects.toThrow('NOT_FOUND');
  });
});
