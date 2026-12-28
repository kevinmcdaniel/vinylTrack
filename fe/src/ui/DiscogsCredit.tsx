import { discogsReleaseUrl } from '@/lib/lookup';

/**
 * What Discogs' API terms ask for beside its data (#169): the credit, linking
 * the page it came from.
 */
export function DiscogsCredit({ releaseId }: { releaseId?: string }) {
  return (
    <p className="text-xs text-text-muted">
      <a href={releaseId ? discogsReleaseUrl(releaseId) : 'https://www.discogs.com'} className="underline">Data provided by Discogs.</a>
    </p>
  );
}

/** The terms' other half, on the lookup screens. */
export function DiscogsNotice() {
  return (
    <p className="text-xs text-text-muted">
      vinylTrack uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. Discogs is a trademark of Zink Media, LLC.
    </p>
  );
}
