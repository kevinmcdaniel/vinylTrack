'use client';

import { useLinkStatus } from 'next/link';

/**
 * Inside a `<Link>` whose page waits on MusicBrainz or Discogs (#191): says
 * the tap was taken, since the old page stays put until the new one is ready.
 */
export default function LinkPending() {
  const { pending } = useLinkStatus();
  return <span role="status" className="text-xs text-text-muted">{pending ? ' Opening…' : ''}</span>;
}
