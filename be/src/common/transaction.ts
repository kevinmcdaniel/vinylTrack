import { Prisma } from '../generated/client/client.js';
import { prisma } from '../database.js';

const MAX_ATTEMPTS = 5;

// A lost race: Prisma's P2034, or (through the pg driver adapter) a
// DriverAdapterError for TransactionWriteConflict; P2002 if both inserted the
// same row. All mean "retry and look again".
export function isWriteConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === 'P2034' || error.code === 'P2002';
  if (!(error instanceof Error)) return false;
  const kind = (error.cause as { kind?: unknown } | undefined)?.kind;
  return kind === 'TransactionWriteConflict' || /TransactionWriteConflict|could not serialize/i.test(error.message);
}

// A check-then-write the database can't enforce on its own, run serializably:
// a request that loses the race retries and sees the winner's row (#73, #164).
export async function serializable<T>(run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(run, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    } catch (error) {
      if (!isWriteConflict(error) || attempt >= MAX_ATTEMPTS) throw error;
      await new Promise((r) => setTimeout(r, Math.random() * 20 * attempt));
    }
  }
}
