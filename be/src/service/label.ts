import { prisma } from '../database.js';
import { ConflictError } from '../common/errorHandler.js';
import { catalogKey } from '../common/catalog.js';
import { serializable } from '../common/transaction.js';

// Record labels (#164). Global and unscoped like `source` and `artist`, so the
// family shares one list. A label's own writes touch its name only; its
// catalog-number abbreviations are written through their own routes.

// Abbreviations always come back as { id, abbreviation }: the id is what
// deleting one takes.
const withAbbreviations = {
  abbreviations: { select: { id: true, abbreviation: true }, orderBy: { abbreviation: 'asc' } },
} as const;

export const listLabelsService = async () =>
  prisma.label.findMany({ include: withAbbreviations, orderBy: { name: 'asc' } });

// The labels an abbreviation of which starts this catalog number, compared by
// catalogKey, longest matching abbreviation first, then by name (#164). Only a
// suggestion: the label table is small, so this runs in JS over all of it.
export const suggestLabelsService = async (catalogNumber: string) => {
  const key = catalogKey(catalogNumber);
  if (!key) return [];
  const labels = await listLabelsService();
  return labels
    .map((label) => ({
      label,
      length: Math.max(0, ...label.abbreviations
        .map((a) => catalogKey(a.abbreviation))
        .filter((k): k is string => !!k && key.startsWith(k))
        .map((k) => k.length)),
    }))
    .filter((m) => m.length > 0)
    .sort((a, b) => b.length - a.length || a.label.name.localeCompare(b.label.name))
    .map((m) => m.label);
};

export const getLabelService = async (id: string) =>
  prisma.label.findUnique({ where: { id }, include: withAbbreviations });

const nameKey = (name: string) => name.trim().toLowerCase();

// Same name ignoring case. Compared here, not in SQL: Prisma's insensitive
// `equals` is ILIKE, where a `%` or `_` in a name is a wildcard.
const assertNotDuplicate = async (name: string, exceptId?: string) => {
  const key = nameKey(name);
  const rows = await prisma.label.findMany({ select: { id: true, name: true } });
  if (rows.some((row) => row.id !== exceptId && nameKey(row.name) === key)) {
    throw new ConflictError('That label is already in the list.');
  }
};

export const createLabelService = async (name: string) => {
  await assertNotDuplicate(name);
  return prisma.label.create({ data: { name }, include: withAbbreviations });
};

export const updateLabelService = async (id: string, name: string) => {
  await assertNotDuplicate(name, id);
  return prisma.label.update({ where: { id }, data: { name }, include: withAbbreviations });
};

// Refused while an album is on the label. The FK restricts it too; the count
// is here for the message. Its abbreviations cascade.
export const deleteLabelService = async (id: string) =>
  prisma.$transaction(async (tx) => {
    const albums = await tx.album.count({ where: { labelId: id } });
    if (albums) throw new ConflictError(`Label is still used by ${albums} ${albums === 1 ? 'album' : 'albums'}.`);
    return tx.label.delete({ where: { id } });
  });

// One abbreviation per call (#164). Kept as typed (trimmed); compared by
// catalogKey, so `bst` or `B-ST` is the same as `BST` on one label. Two labels
// may share one. The unique index is on the raw text, which `BST` and `b-st`
// both pass, so the check and the insert run serializably: of two look-alikes
// added at once, the loser retries, sees the winner and gets the 409.
export const addAbbreviationService = async (labelId: string, abbreviation: string) => {
  const key = catalogKey(abbreviation);
  return serializable(async (tx) => {
    const existing = await tx.label_abbreviation.findMany({ where: { labelId }, select: { abbreviation: true } });
    if (existing.some((row) => catalogKey(row.abbreviation) === key)) {
      throw new ConflictError(`That label already has ${abbreviation}.`);
    }
    return tx.label_abbreviation.create({ data: { labelId, abbreviation }, select: { id: true, abbreviation: true } });
  });
};

// Scoped to the label in the URL: another label's abbreviation is not found.
// Returns how many went, 0 or 1.
export const removeAbbreviationService = async (labelId: string, abbreviationId: string) =>
  (await prisma.label_abbreviation.deleteMany({ where: { id: abbreviationId, labelId } })).count;
