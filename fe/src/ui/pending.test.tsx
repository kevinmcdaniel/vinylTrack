import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';

const link = vi.hoisted(() => ({ pending: false }));
vi.mock('next/link', () => ({ useLinkStatus: () => link }));

import LinkPending from './LinkPending';
import SearchButtons from './SearchButtons';
import SubmitButton from './SubmitButton';

// A tap that takes time says so, and a second one does nothing (#191).

describe('SubmitButton', () => {
  it('turns off and says so while the form is sent, then comes back', async () => {
    let finish = () => {};
    const action = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<form action={action}><SubmitButton pendingLabel="Saving…">Add copy</SubmitButton></form>);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Add copy' });
    await act(async () => { fireEvent.click(button); });
    expect(button.disabled).toBe(true);
    expect(button.textContent).toBe('Saving…');
    await act(async () => { fireEvent.click(button); });
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => { finish(); });
    expect(button.disabled).toBe(false);
    expect(button.textContent).toBe('Add copy');
  });

  // Two clicks can land before React has turned the button off.
  it('sends once for two clicks in the same instant, and again later', async () => {
    let finish = () => {};
    const action = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    render(<form action={action}><SubmitButton pendingLabel="Saving…">Add copy</SubmitButton></form>);
    const button = screen.getByRole<HTMLButtonElement>('button');
    await act(async () => { button.click(); button.click(); });
    await act(async () => { finish(); });
    expect(action).toHaveBeenCalledTimes(1);
    await act(async () => { await new Promise((r) => setTimeout(r, 550)); });
    await act(async () => { button.click(); });
    expect(action).toHaveBeenCalledTimes(2);
    await act(async () => { finish(); });
  });

  it('is a working submit button before scripts load', () => {
    const html = renderToString(<form><SubmitButton pendingLabel="Saving…">Add copy</SubmitButton></form>);
    expect(html).toMatch(/<button type="submit"[^>]*>Add copy<\/button>/);
    expect(html).not.toContain('disabled=""');
  });
});

describe('SearchButtons', () => {
  const buttons = [{ value: 'musicbrainz', label: 'Search MusicBrainz' }, { value: 'discogs', label: 'Search Discogs', primary: true }];
  // What the browser would send, read as it does: after the click's handlers.
  const sent: (string | null)[] = [];
  const renderIt = (list = buttons as { value?: string; label: string; primary?: boolean }[]) => render(
    <form onSubmit={(e) => {
      e.preventDefault();
      const by = (e.nativeEvent as SubmitEvent).submitter as HTMLButtonElement;
      sent.push(by.disabled ? null : by.value);
    }}><SearchButtons buttons={list} /></form>,
  );
  const get = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });
  beforeEach(() => { vi.useFakeTimers(); sent.length = 0; });
  afterEach(() => { vi.useRealTimers(); });

  it('sends the tapped source, then turns every button off', () => {
    renderIt();
    fireEvent.click(get('Search Discogs'));
    expect(sent).toEqual(['discogs']);
    act(() => { vi.runAllTimers(); });
    expect(get('Searching…').disabled).toBe(true);
    expect(get('Search MusicBrainz').disabled).toBe(true);
    fireEvent.click(get('Search MusicBrainz'));
    expect(sent).toHaveLength(1);
  });

  it('comes back when the back button restores the page', () => {
    renderIt();
    fireEvent.click(get('Search Discogs'));
    act(() => { vi.runAllTimers(); });
    act(() => { window.dispatchEvent(new Event('pageshow')); });
    expect(get('Search Discogs').disabled).toBe(false);
  });

  it('stays on when the browser refuses the form', () => {
    render(<form><input required aria-label="Title" /><SearchButtons buttons={buttons} /></form>);
    fireEvent.click(get('Search Discogs'));
    act(() => { vi.runAllTimers(); });
    expect(get('Search Discogs').disabled).toBe(false);
  });

  it('is one plain button when there is one source', () => {
    renderIt([{ label: 'Search', primary: true }]);
    expect(get('Search').hasAttribute('name')).toBe(false);
  });
});

describe('LinkPending', () => {
  it('speaks only while its link is opening', () => {
    link.pending = false;
    const { rerender } = render(<LinkPending />);
    expect(screen.getByRole('status').textContent).toBe('');
    link.pending = true;
    rerender(<LinkPending />);
    expect(screen.getByRole('status').textContent).toBe(' Opening…');
  });
});
