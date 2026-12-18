import { apiGet } from '@/lib/api';
import { requireActiveUser } from '@/lib/session';
import type { Label } from '@/lib/types';
import LabelsList from '@/ui/LabelsList';
import { createLabel } from './actions';

export const dynamic = 'force-dynamic';

/** Record labels (#164): one shared list, each with the abbreviations its catalog numbers use. */
export default async function LabelsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireActiveUser();
  const [labels, { error }] = await Promise.all([apiGet<Label[]>('/label'), searchParams]);
  return (
    <section className="flex flex-col gap-4">
      <h1 className="font-display text-lg font-semibold">Labels</h1>
      <p className="text-sm text-text-muted">
        Record labels, and the abbreviations each uses at the start of its catalog numbers (Columbia: CL, CS).
        Pick one when you add an album.
      </p>
      <LabelsList labels={labels} error={typeof error === 'string' ? error : undefined} actions={{ create: createLabel }} />
    </section>
  );
}
