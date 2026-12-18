import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LabelPicker from './LabelPicker';

const label = (id: string, name: string, abbreviations: string[]) =>
  ({ id, name, abbreviations: abbreviations.map((abbreviation, i) => ({ id: `${id}-${i}`, abbreviation })) });
const labels = [
  label('l-col', 'Columbia', ['CL', 'CS']),
  label('l-bn', 'Blue Note', ['BLP', 'BST']),
  label('l-b', 'B Records', ['B']),
  label('l-imp', 'Impulse!', ['A', 'AS']),
];
const catalog = () => screen.getByRole('textbox', { name: 'Catalog number' });
const search = () => screen.getByRole('searchbox', { name: 'Find a label' });
const radio = (name: string | RegExp) => screen.getByRole('radio', { name });
const posted = (container: HTMLElement) => [...new FormData(container.querySelector('form')!).entries()];
const radioOrder = () => screen.getAllByRole('radio').map((r) => r.getAttribute('value'));

describe('LabelPicker', () => {
  // Two separate real fields, so both post before JS loads (#164).
  it('posts catalogNumber and labelId as separate fields, starting blank on No label', () => {
    const { container } = render(<form><LabelPicker labels={labels} create={vi.fn()} /></form>);
    expect(radio('No label')).toBeChecked();
    expect(posted(container)).toEqual([['catalogNumber', ''], ['labelId', '']]);
  });

  it('starts on the album’s own label and catalog number', () => {
    render(<LabelPicker labels={labels} defaultLabelId="l-bn" defaultCatalogNumber="BST 84003" create={vi.fn()} />);
    expect(radio(/Blue Note/)).toBeChecked();
    expect(catalog()).toHaveValue('BST 84003');
  });

  it('picks the one label a typed catalog number suggests, when none is picked', async () => {
    render(<LabelPicker labels={labels} create={vi.fn()} />);
    await userEvent.type(catalog(), 'cs 9914');
    expect(radio(/Columbia/)).toBeChecked();
  });

  it('never overrides a label you picked, whatever the catalog number says', async () => {
    render(<LabelPicker labels={labels} create={vi.fn()} />);
    await userEvent.click(radio(/Impulse!/));
    await userEvent.type(catalog(), 'CS 9914');
    expect(radio(/Impulse!/)).toBeChecked();
  });

  it('never overrides the album’s own label either', async () => {
    render(<LabelPicker labels={labels} defaultLabelId="l-imp" create={vi.fn()} />);
    await userEvent.type(catalog(), 'CS 9914');
    expect(radio(/Impulse!/)).toBeChecked();
  });

  it('moves several suggestions to the top, longest first, without picking or hiding any', async () => {
    render(<LabelPicker labels={labels} create={vi.fn()} />);
    await userEvent.type(catalog(), 'BST 84003');
    expect(radio('No label')).toBeChecked();
    expect(radioOrder()).toEqual(['', 'l-bn', 'l-b', 'l-col', 'l-imp']);
    expect(screen.getAllByText('suggested')).toHaveLength(2);
  });

  it('follows the number while the pick is only its own suggestion', async () => {
    render(<LabelPicker labels={labels} create={vi.fn()} />);
    await userEvent.type(catalog(), 'CS 1');
    expect(radio(/Columbia/)).toBeChecked();
    await userEvent.clear(catalog());
    await userEvent.type(catalog(), 'AS 77');
    expect(radio(/Impulse!/)).toBeChecked();
    await userEvent.clear(catalog());
    await userEvent.type(catalog(), '84003');
    expect(radio('No label')).toBeChecked();
  });

  it('narrows the list as you type a name, keeping the picked one', async () => {
    render(<LabelPicker labels={labels} defaultLabelId="l-col" create={vi.fn()} />);
    await userEvent.type(search(), 'blue');
    expect(radio(/Blue Note/)).toBeInTheDocument();
    expect(radio(/Columbia/)).toBeChecked();
    expect(screen.queryByRole('radio', { name: /Impulse!/ })).toBeNull();
  });

  it('adds a new label with an abbreviation taken from the catalog number, and picks it', async () => {
    const create = vi.fn(async () => ({ label: label('l-new', 'Riverside', ['RLP']) }));
    const { container } = render(<form><LabelPicker labels={labels} create={create} /></form>);
    await userEvent.type(catalog(), 'RLP 12-226');
    await userEvent.type(search(), ' Riverside ');
    await userEvent.click(screen.getByRole('button', { name: /Add .Riverside./ }));
    expect(screen.getByRole('textbox', { name: 'Abbreviation (optional)' })).toHaveValue('RLP');
    await userEvent.click(screen.getByRole('button', { name: 'Add label' }));
    expect(create).toHaveBeenCalledWith({ name: 'Riverside', abbreviation: 'RLP' });
    await waitFor(() => expect(radio(/Riverside/)).toBeChecked());
    // The add boxes never post with the album.
    expect(posted(container)).toEqual([['catalogNumber', 'RLP 12-226'], ['labelId', 'l-new']]);
  });

  it('picks a label already in the list without listing it twice', async () => {
    const create = vi.fn(async () => ({ label: labels[0]! }));
    render(<LabelPicker labels={labels} create={create} />);
    await userEvent.type(search(), 'columbia');
    await userEvent.click(screen.getByRole('button', { name: /Add .columbia./ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add label' }));
    await waitFor(() => expect(radio(/Columbia/)).toBeChecked());
    expect(screen.getAllByRole('radio', { name: /Columbia/ })).toHaveLength(1);
  });

  it('says so when adding fails, and keeps the choice', async () => {
    render(<LabelPicker labels={labels} defaultLabelId="l-col" create={vi.fn(async () => ({ error: 'invalid' }))} />);
    await userEvent.type(search(), 'X');
    await userEvent.click(screen.getByRole('button', { name: /Add .X./ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add label' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/Couldn.t add that label/);
    expect(radio(/Columbia/)).toBeChecked();
  });
});
