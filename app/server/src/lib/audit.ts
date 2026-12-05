import type { Prisma } from '@prisma/client';
import { prisma } from './prisma.js';

/**
 * Runs a Prisma callback inside a transaction with transaction-local
 * `app.current_actor_id` set so PostgreSQL audit triggers attribute the actor.
 */
export async function withAuditActor<T>(
  actorId: bigint | null,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const actorValue = actorId !== null ? actorId.toString() : '';
    await tx.$executeRaw`SELECT set_config('app.current_actor_id', ${actorValue}, TRUE)`;
    return fn(tx);
  });
}
