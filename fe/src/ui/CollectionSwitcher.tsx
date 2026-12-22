'use client';

import { useRouter } from 'next/navigation';
import type { Collection } from '@/lib/types';

/**
 * Picks which collection you're browsing (#14). Only shows collections the
 * caller owns or has been shared — the API already scopes the list, so there
 * is nothing to filter here.
 */
export default function CollectionSwitcher({
  collections,
  currentId,
}: {
  collections: Collection[];
  currentId: string;
}) {
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Collection"
        value={currentId}
        onChange={(e) => router.push(`/collection/${e.target.value}`)}
        className="w-full min-w-0 rounded-md border border-primary-border bg-primary-bg px-2 py-2 text-base font-semibold text-primary"
      >
        {collections.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name} ({c.albumCount})
          </option>
        ))}
      </select>
    </div>
  );
}
