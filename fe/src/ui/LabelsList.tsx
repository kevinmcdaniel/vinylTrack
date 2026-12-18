import Link from 'next/link';
import type { Label } from '@/lib/types';
import FormError from './FormError';
import ListRow from './ListRow';
import RowFilter from './RowFilter';

type Action = (formData: FormData) => Promise<void>;

export const LABEL_MESSAGES = {
  'invalid': 'Give the label a name.',
  'duplicate': 'That label is already in the list.',
  'in-use': 'Some albums are on that label. Change them first.',
  'forbidden': 'Only an admin can do that.',
  'not-found': 'That label no longer exists.',
  'abbreviation-invalid': 'Type an abbreviation, like CS.',
  'abbreviation-duplicate': 'That label already has that abbreviation.',
  'abbreviation-gone': 'That abbreviation was already removed.',
};

export const labelInput = 'w-full rounded-md border border-border bg-surface px-2 py-1 text-sm text-text';
export const labelField = 'flex min-w-0 flex-1 flex-col gap-1 text-sm text-text';
export const labelButton = 'self-start rounded-md bg-primary px-3 py-1 text-sm font-medium text-primary-text';

/** "CL, CS", or nothing for a label whose catalog numbers are bare digits. */
export const abbreviationList = (label: Label) => label.abbreviations.map((a) => a.abbreviation).join(', ');

/** The label's name, shared by the add form and the edit page (#164). */
export function LabelNameField({ label, submitLabel }: { label?: Label; submitLabel: string }) {
  return (
    <>
      <label className={labelField}>
        Name
        <input name="name" required defaultValue={label?.name} className={labelInput} />
      </label>
      <button type="submit" className={labelButton}>{submitLabel}</button>
    </>
  );
}

/** Add labels by name, and one line per label with its abbreviations and an Edit link (#164), like stores (#151). */
export default function LabelsList({ labels, error, actions }: {
  labels: Label[];
  error?: string;
  actions: { create: Action };
}) {
  return (
    <div className="flex flex-col gap-4">
      <FormError code={error} messages={LABEL_MESSAGES} />
      <form action={actions.create} className="flex flex-col gap-2">
        <LabelNameField submitLabel="Add label" />
      </form>
      {labels.length === 0 ? (
        <p className="text-sm text-text-muted">No labels yet.</p>
      ) : (
        <RowFilter label="Filter labels" count={labels.length}>
          <ul className="flex flex-col divide-y divide-border rounded-xl border border-border bg-surface">
            {labels.map((label) => (
              <ListRow
                key={label.id}
                filterText={`${label.name} ${abbreviationList(label)}`}
                meta={abbreviationList(label) || undefined}
                action={<Link href={`/labels/${encodeURIComponent(label.id)}/edit`} className="text-primary underline" aria-label={`Edit ${label.name}`}>Edit</Link>}
              >
                {label.name}
              </ListRow>
            ))}
          </ul>
        </RowFilter>
      )}
    </div>
  );
}
