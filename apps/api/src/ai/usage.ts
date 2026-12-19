import { lt, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { aiUsageDaily } from '../db/schema';

export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/**
 * Reserves one call against a provider's daily cap, atomically. Returns false when the cap is reached.
 * Every attempt counts (failures too), because the provider counts them against the free quota.
 */
export async function reserveAiCall(
  db: Db,
  provider: string,
  now: Date,
  dailyLimit: number,
): Promise<boolean> {
  const rows = await db
    .insert(aiUsageDaily)
    .values({ day: utcDay(now), provider, calls: 1 })
    .onConflictDoUpdate({
      target: [aiUsageDaily.day, aiUsageDaily.provider],
      set: { calls: sql`${aiUsageDaily.calls} + 1` },
      setWhere: lt(aiUsageDaily.calls, dailyLimit),
    })
    .returning({ calls: aiUsageDaily.calls });
  return rows.length > 0;
}

/** Milliseconds until the next UTC midnight, when daily caps reset. */
export function msUntilNextUtcDay(now: Date): number {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return next - now.getTime();
}
