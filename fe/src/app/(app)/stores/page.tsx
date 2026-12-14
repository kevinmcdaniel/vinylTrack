import { apiGet } from '@/lib/api';
import { requireActiveUser } from '@/lib/session';
import type { Source } from '@/lib/types';
import StoresList from '@/ui/StoresList';
import { createStore } from './actions';

export const dynamic = 'force-dynamic';

/** Stores (#151): where the family buys records. One shared list, like artists. */
export default async function StoresPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireActiveUser();
  const [stores, { error }] = await Promise.all([apiGet<Source[]>('/source'), searchParams]);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="font-display text-lg font-semibold">Stores</h1>
      <p className="text-sm text-text-muted">Record stores the family has bought from. Pick one when you add a copy.</p>
      <StoresList stores={stores} error={typeof error === 'string' ? error : undefined} actions={{ create: createStore }} />
    </section>
  );
}
