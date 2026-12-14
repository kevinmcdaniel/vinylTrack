import { prisma } from '../database.js';
import { ConflictError } from '../common/errorHandler.js';

// Where a copy came from: record stores, so far (#151). Global and unscoped
// like `artist`, so the family shares one list.

export type SourceFields = { name?: string; city?: string | null; state?: string | null };

export const listSourcesService = async () =>
  prisma.source.findMany({ orderBy: [{ name: 'asc' }, { city: 'asc' }] });

export const getSourceService = async (id: string) => prisma.source.findUnique({ where: { id } });

const placeKey = (s: SourceFields) =>
  JSON.stringify([s.name, s.city, s.state].map((v) => (v ?? '').trim().toLowerCase()));

// Same name, city and state, ignoring case. Compared here, not in SQL: Prisma's
// insensitive `equals` is ILIKE, where a `%` or `_` in a name is a wildcard.
const assertNotDuplicate = async (source: SourceFields, exceptId?: string) => {
  const key = placeKey(source);
  const rows = await prisma.source.findMany({ select: { id: true, name: true, city: true, state: true } });
  if (rows.some((row) => row.id !== exceptId && placeKey(row) === key)) {
    throw new ConflictError('That store is already in the list.');
  }
};

export const createSourceService = async (data: SourceFields & { name: string }) => {
  await assertNotDuplicate(data);
  return prisma.source.create({ data: { ...data, type: 'store' } });
};

export const updateSourceService = async (
  existing: { id: string; name: string; city: string | null; state: string | null },
  data: SourceFields,
) => {
  await assertNotDuplicate({
    name: data.name ?? existing.name,
    city: data.city === undefined ? existing.city : data.city,
    state: data.state === undefined ? existing.state : data.state,
  }, existing.id);
  return prisma.source.update({ where: { id: existing.id }, data });
};

// Refused while a copy came from there. The FK restricts it too; the count is
// here for the message.
export const deleteSourceService = async (id: string) => {
  return prisma.$transaction(async (tx) => {
    const copies = await tx.copy.count({ where: { sourceId: id } });
    if (copies) throw new ConflictError(`Source is still referenced by ${copies} ${copies === 1 ? 'copy' : 'copies'}.`);
    return tx.source.delete({ where: { id } });
  });
};
