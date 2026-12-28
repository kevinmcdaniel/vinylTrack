import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AlbumChoice from './AlbumChoice';

const artists = [{ id: 'ar-1', name: 'Miles Davis' }, { id: 'ar-2', name: 'Bill Evans' }];
const labels = [{ id: 'l-col', name: 'Columbia', abbreviations: [{ id: 'ab-1', abbreviation: 'CS' }] }];
const kindOfBlue = { id: 'a-1', title: 'Kind of Blue', year: 1959, artists: ['Miles Davis'] };

const renderIt = (props: Partial<Parameters<typeof AlbumChoice>[0]> = {}) => {
  const searchAlbums = vi.fn(async () => [kindOfBlue]);
  const findMatches = vi.fn(async () => [] as (typeof kindOfBlue & { copyCount: number })[]);
  render(
    <form>
      <AlbumChoice
        collectionName="Vinyl"
        artists={artists}
        labels={labels}
        createArtist={vi.fn()}
        createLabel={vi.fn()}
        searchAlbums={searchAlbums}
        findMatches={findMatches}
        {...props}
      />
    </form>,
  );
  return { searchAlbums, findMatches, ...props };
};
const mode = (name: 'Existing album' | 'New album') => screen.getByRole('radio', { name });

// #123: add a copy with an album already in the collection, or a new one.
describe('AlbumChoice', () => {
  it('starts on Existing album, or on New when asked', () => {
    const { unmount } = render(<form><AlbumChoice collectionName="Vinyl" artists={artists} labels={labels} createArtist={vi.fn()} createLabel={vi.fn()} searchAlbums={vi.fn()} findMatches={vi.fn()} /></form>);
    expect(mode('Existing album')).toBeChecked();
    expect(mode('Existing album')).toHaveAttribute('name', 'albumMode');
    unmount();
    renderIt({ mode: 'new' });
    expect(mode('New album')).toBeChecked();
  });

  // Without JS the search is a GET to this page: its fields belong to a form
  // outside the POST form (form="album-search"), so they never post with it.
  it('searches without JS through the album-search form', () => {
    renderIt({ query: 'kind' });
    expect(screen.getByRole('searchbox', { name: 'Find an album' })).toHaveAttribute('form', 'album-search');
    expect(screen.getByRole('searchbox', { name: 'Find an album' })).toHaveAttribute('name', 'q');
    expect(screen.getByRole('button', { name: 'Search' })).toHaveAttribute('form', 'album-search');
  });

  it('lists the server’s results as albumId choices', () => {
    renderIt({ query: 'kind', results: [kindOfBlue] });
    const pick = screen.getByRole('radio', { name: /Kind of Blue/ });
    expect(pick).toHaveAttribute('name', 'albumId');
    expect(pick).toHaveAttribute('value', 'a-1');
    expect(pick.closest('label')).toHaveTextContent('Kind of Blue · Miles Davis · 1959');
  });

  it('says when a search finds nothing', () => {
    renderIt({ query: 'zzz', results: [] });
    expect(screen.getByText(/No album in Vinyl matches/)).toBeInTheDocument();
  });

  it('searches as you type', async () => {
    const { searchAlbums } = renderIt();
    await userEvent.type(screen.getByRole('searchbox', { name: 'Find an album' }), 'kind');
    await waitFor(() => expect(searchAlbums).toHaveBeenLastCalledWith('kind'));
    expect(await screen.findByRole('radio', { name: /Kind of Blue/ })).toBeInTheDocument();
  });

  it('warns about a look-alike while you fill in a new album, and switches to it on request', async () => {
    const findMatches = vi.fn(async () => [{ ...kindOfBlue, copyCount: 2 }]);
    renderIt({ mode: 'new', findMatches });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Miles Davis' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Kind of blue');
    await waitFor(() => expect(findMatches).toHaveBeenLastCalledWith('Kind of blue', ['ar-1']));
    const warning = await screen.findByRole('status');
    expect(warning).toHaveTextContent('Already in Vinyl: Kind of Blue · Miles Davis · 1959 (2 copies)');

    await userEvent.click(within(warning).getByRole('button', { name: 'Use it instead' }));
    expect(mode('Existing album')).toBeChecked();
    expect(screen.getByRole('radio', { name: /Kind of Blue/ })).toBeChecked();
  });

  it('names an album with no copies as one with no copies yet', async () => {
    const findMatches = vi.fn(async () => [{ ...kindOfBlue, copyCount: 0 }]);
    renderIt({ mode: 'new', findMatches });
    await userEvent.type(screen.getByRole('textbox', { name: 'Title' }), 'Kind');
    expect(await screen.findByRole('status')).toHaveTextContent('(no copies yet)');
  });

  // The two halves post different names, so the action can read only one.
  it('keeps the album’s notes apart from the copy’s', () => {
    renderIt({ mode: 'new' });
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveAttribute('name', 'albumTitle');
    expect(screen.getByRole('textbox', { name: 'Album notes' })).toHaveAttribute('name', 'albumNotes');
  });

  // #164: a new album's label and catalog number, two fields in the new half.
  it('gives a new album its own catalog number and label fields', async () => {
    renderIt({ mode: 'new' });
    const fields = new FormData(document.querySelector('form')!);
    expect(fields.get('catalogNumber')).toBe('');
    expect(fields.get('labelId')).toBe('');
    await userEvent.type(screen.getByRole('textbox', { name: 'Catalog number' }), 'CS 9914');
    expect(screen.getByRole('radio', { name: /Columbia/ })).toBeChecked();
  });

  // #16: add-copy's New album, filled in from a MusicBrainz release.
  const prefill = {
    title: 'Kind of Blue', format: 'LP', year: 1959, genre: 'Jazz', artistIds: ['ar-1'], labelId: 'l-col', catalogNumber: 'CS 8163',
    release: { field: 'musicbrainzReleaseId' as const, id: '68cf83c9-3f68-4af2-9edd-37f22d5da600', from: 'MusicBrainz' }, barcode: '0777', coverImageUrl: 'https://coverartarchive.org/release/x/front-500',
    credit: 'Miles Davis',
    tracks: [{ disc: 1, position: 'A1', title: 'So What', lengthMs: 562000 }, { disc: 1, position: 'A2', title: 'Freddie Freeloader', lengthMs: null }],
  };

  it('fills in a new album from a lookup, carrying the release id, barcode and cover', () => {
    renderIt({ mode: 'new', prefill });
    const fields = new FormData(document.querySelector('form')!);
    expect(fields.get('albumTitle')).toBe('Kind of Blue');
    expect(fields.get('format')).toBe('LP');
    expect(fields.get('year')).toBe('1959');
    expect(fields.get('genre')).toBe('Jazz');
    expect(fields.getAll('artistIds')).toEqual(['ar-1']);
    expect(fields.get('labelId')).toBe('l-col');
    expect(fields.get('catalogNumber')).toBe('CS 8163');
    expect(fields.get('musicbrainzReleaseId')).toBe(prefill.release.id);
    expect(fields.get('barcode')).toBe('0777');
    expect(fields.get('coverImageUrl')).toBe(prefill.coverImageUrl);
    expect(screen.getByText(/Filled in from MusicBrainz/)).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'Cover of Kind of Blue' })).toHaveAttribute('src', prefill.coverImageUrl);
  });

  it('checks a prefilled album against the collection straight away', async () => {
    const { findMatches } = renderIt({ mode: 'new', prefill });
    await waitFor(() => expect(findMatches).toHaveBeenCalledWith('Kind of Blue', ['ar-1']));
  });

  it('links a new album to looking it up on MusicBrainz', () => {
    renderIt({ mode: 'new', lookupHref: '/collection/c1/lookup' });
    expect(screen.getByRole('link', { name: 'Look it up' })).toHaveAttribute('href', '/collection/c1/lookup');
  });

  it('gives a new album an empty Tracks box, or one filled from a lookup (#167)', () => {
    const { unmount } = render(<form><AlbumChoice collectionName="Vinyl" mode="new" artists={artists} labels={labels} createArtist={vi.fn()} createLabel={vi.fn()} searchAlbums={vi.fn()} findMatches={vi.fn(async () => [])} /></form>);
    expect(new FormData(document.querySelector('form')!).get('tracks')).toBe('');
    unmount();
    renderIt({ mode: 'new', prefill });
    expect(new FormData(document.querySelector('form')!).get('tracks')).toBe('A1 So What 9:22\nA2 Freddie Freeloader');
  });
});
