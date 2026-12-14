import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import StorePicker from './StorePicker';

const stores = [{ id: 's-1', label: 'Vinyl Vault, Austin, TX' }, { id: 's-2', label: 'Amoeba Music, Berkeley, CA' }];
const search = () => screen.getByRole('searchbox', { name: 'Find a store' });

describe('StorePicker', () => {
  // Real radios, so picking works before JS loads, like ArtistPicker.
  it('is optional: posts sourceId, starting on No store', () => {
    const { container } = render(<form><StorePicker stores={stores} create={vi.fn()} /></form>);
    expect(screen.getByRole('radio', { name: 'No store' })).toBeChecked();
    expect(new FormData(container.querySelector('form')!).get('sourceId')).toBe('');
  });

  it('starts on the copy’s own store', () => {
    render(<StorePicker stores={stores} defaultValue="s-2" create={vi.fn()} />);
    expect(screen.getByRole('radio', { name: 'Amoeba Music, Berkeley, CA' })).toBeChecked();
  });

  it('narrows as you type, by name or city, keeping the picked one', async () => {
    render(<StorePicker stores={stores} defaultValue="s-1" create={vi.fn()} />);
    await userEvent.type(search(), 'berk');
    expect(screen.getByRole('radio', { name: 'Amoeba Music, Berkeley, CA' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Vinyl Vault, Austin, TX' })).toBeChecked();
    await userEvent.clear(search());
    await userEvent.type(search(), 'zzz');
    expect(screen.queryByRole('radio', { name: 'Amoeba Music, Berkeley, CA' })).toBeNull();
  });

  it('adds a new store with its city and state, and picks it', async () => {
    const create = vi.fn(async () => ({ item: { id: 's-9', label: 'Waterloo Records, Austin, TX' } }));
    const { container } = render(<form><StorePicker stores={stores} create={create} /></form>);
    await userEvent.type(search(), ' Waterloo Records ');
    await userEvent.click(screen.getByRole('button', { name: /Add .Waterloo Records./ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'City' }), 'Austin');
    await userEvent.type(screen.getByRole('textbox', { name: 'State' }), 'TX');
    await userEvent.click(screen.getByRole('button', { name: 'Add store' }));
    expect(create).toHaveBeenCalledWith({ name: 'Waterloo Records', city: 'Austin', state: 'TX' });
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Waterloo Records, Austin, TX' })).toBeChecked());
    // The new store's own boxes never post with the copy.
    expect([...new FormData(container.querySelector('form')!).entries()]).toEqual([['sourceId', 's-9']]);
  });

  // The action hands back the existing row when the store is already there.
  it('picks a store already in the list without listing it twice', async () => {
    const create = vi.fn(async () => ({ item: stores[0]! }));
    render(<StorePicker stores={stores} create={create} />);
    await userEvent.type(search(), 'vinyl vault');
    await userEvent.click(screen.getByRole('button', { name: /Add .vinyl vault./ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add store' }));
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Vinyl Vault, Austin, TX' })).toBeChecked());
    expect(screen.getAllByRole('radio', { name: 'Vinyl Vault, Austin, TX' })).toHaveLength(1);
  });

  it('says so when adding fails, and keeps the choice', async () => {
    render(<StorePicker stores={stores} defaultValue="s-1" create={vi.fn(async () => ({ error: 'invalid' }))} />);
    await userEvent.type(search(), 'X');
    await userEvent.click(screen.getByRole('button', { name: /Add .X./ }));
    await userEvent.click(screen.getByRole('button', { name: 'Add store' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/couldn.t add/i);
    expect(screen.getByRole('radio', { name: 'Vinyl Vault, Austin, TX' })).toBeChecked();
  });

  // PR #112 review: Enter in a picker's box must not submit a half-filled copy form.
  it('never submits the copy form on Enter', async () => {
    const submit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const create = vi.fn();
    render(<form onSubmit={submit}><StorePicker stores={stores} create={create} /><button type="submit">Save</button></form>);
    await userEvent.type(search(), 'X{Enter}');
    await userEvent.click(screen.getByRole('button', { name: /Add .X./ }));
    await userEvent.type(screen.getByRole('textbox', { name: 'City' }), 'Waco{Enter}');
    expect(submit).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });
});
