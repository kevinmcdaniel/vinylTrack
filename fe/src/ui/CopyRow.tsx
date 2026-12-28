import Link from 'next/link';
import Avatar from './Avatar';
import ConditionTag from './ConditionTag';
import LocationPath from './LocationPath';
import { card, metaLine } from './styles';
import { locationPath, showsPhysicalDetail } from '@/lib/filters';
import { storeLabel } from '@/lib/stores';
import type { Copy } from '@/lib/types';

const formatAcquired = (copy: Copy): string | null => {
  const parts: string[] = [];
  if (copy.source) parts.push(storeLabel(copy.source));
  if (copy.dateAcquired) parts.push(new Date(copy.dateAcquired).toLocaleDateString());
  if (copy.price) parts.push(`$${Number(copy.price).toFixed(2)}`);
  return parts.length ? parts.join(' · ') : null;
};

/**
 * One owned instance. A title can have several (mine and my kid's, #13), so
 * these are always rendered as a list — never collapsed to "owned: yes".
 *
 * The owner sits next to the location because that is the question being
 * answered in a record store: not "is this owned" but "whose is it, and do I
 * still want a second one". It shows for digital copies too, where condition
 * and source are hidden. Owner comes off the copy, not the location it happens
 * to be sitting in (#53), so a record lent out still reads as its owner's.
 */
export default function CopyRow({ copy, collectionKind }: { copy: Copy; collectionKind: string }) {
  const physical = showsPhysicalDetail(collectionKind);
  const acquired = physical ? formatAcquired(copy) : null;
  const ownerName = copy.owner.name;
  return (
    <li className={`${card} flex items-start gap-3 p-3`}>
      <Avatar owner={copy.owner} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 truncate font-semibold text-text">{ownerName}</span>
          {physical && copy.condition && <ConditionTag condition={copy.condition} />}
        </div>
        <div className="text-sm"><LocationPath location={copy.location} /></div>
        {acquired && <div className={`mt-1 ${metaLine}`}>{acquired}</div>}
        {physical && copy.matrixRunout && <div className={`mt-1 whitespace-pre-line break-words ${metaLine}`}>{copy.matrixRunout}</div>}
        {copy.notes && <div className="mt-1 text-sm text-text-secondary">{copy.notes}</div>}
      </div>
      <Link
        href={`/copy/${encodeURIComponent(copy.id)}/edit`}
        aria-label={`Edit ${ownerName}'s copy in ${locationPath(copy.location)}`}
        className="shrink-0 text-sm text-primary underline"
      >
        Edit
      </Link>
    </li>
  );
}
