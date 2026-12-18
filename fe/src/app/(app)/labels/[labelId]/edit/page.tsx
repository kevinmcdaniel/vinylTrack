import Link from 'next/link';
import { notFound } from 'next/navigation';
import { apiGet, ApiError } from '@/lib/api';
import { requireActiveUser } from '@/lib/session';
import type { Label } from '@/lib/types';
import FormError from '@/ui/FormError';
import { LABEL_MESSAGES, LabelNameField, labelButton, labelField, labelInput } from '@/ui/LabelsList';
import { addAbbreviation, deleteLabel, removeAbbreviation, updateLabel } from '../../actions';

export const dynamic = 'force-dynamic';

type Props = {
  params: Promise<{ labelId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/**
 * Edit a label (#164): its name, then its abbreviations, each with its own
 * Remove form, and an Add form; every form is one BE call and works before JS.
 * Admins can delete the label, a second tap away in a closed <details>.
 */
export default async function EditLabelPage({ params, searchParams }: Props) {
  const [{ labelId }, { error }, user] = await Promise.all([params, searchParams, requireActiveUser()]);
  let label: Label;
  try {
    label = await apiGet<Label>(`/label/${encodeURIComponent(labelId)}`);
  } catch (e) {
    if (e instanceof ApiError && e.notFound) notFound();
    throw e;
  }
  return (
    <section className="flex flex-col gap-4">
      <div>
        <Link href="/labels" className="text-sm text-primary underline">← Labels</Link>
        <h1 className="mt-2 font-display text-lg font-semibold">Edit {label.name}</h1>
      </div>
      <FormError code={typeof error === 'string' ? error : undefined} messages={LABEL_MESSAGES} />
      <form action={updateLabel} className="flex flex-col gap-2">
        <input type="hidden" name="id" value={label.id} />
        <LabelNameField label={label} submitLabel="Save" />
      </form>

      <div className="flex flex-col gap-2">
        <h2 className="font-display text-base font-semibold">Abbreviations</h2>
        <p className="text-sm text-text-muted">
          What this label&rsquo;s catalog numbers start with. Typing a catalog number suggests the label; it never has to match.
        </p>
        {label.abbreviations.length === 0 ? (
          <p className="text-sm text-text-muted">No abbreviations yet.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {label.abbreviations.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                <span className="font-mono">{a.abbreviation}</span>
                <form action={removeAbbreviation}>
                  <input type="hidden" name="id" value={label.id} />
                  <input type="hidden" name="abbreviationId" value={a.id} />
                  <button type="submit" className="text-primary underline" aria-label={`Remove ${a.abbreviation}`}>Remove</button>
                </form>
              </li>
            ))}
          </ul>
        )}
        <form action={addAbbreviation} className="flex items-end gap-2">
          <input type="hidden" name="id" value={label.id} />
          <label className={labelField}>
            Abbreviation
            <input name="abbreviation" required placeholder="CS" className={labelInput} />
          </label>
          <button type="submit" className={labelButton}>Add abbreviation</button>
        </form>
      </div>

      {user.isAdmin && (
        <details>
          <summary className="cursor-pointer text-sm text-primary underline">Delete…</summary>
          <form action={deleteLabel} className="mt-2">
            <input type="hidden" name="id" value={label.id} />
            <button type="submit" className="text-sm text-primary underline" aria-label={`Delete ${label.name}`}>Delete</button>
          </form>
        </details>
      )}
    </section>
  );
}
