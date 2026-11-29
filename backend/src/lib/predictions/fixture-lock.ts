import type {
  DbTransaction,
} from "@/lib/accounting/lock-fan-profile";

/**
 * Serialize fixture creation for the same sport.
 *
 * All fixture creation paths must acquire this lock
 * before checking for duplicates or creating matches.
 *
 * The lock is released when the surrounding
 * transaction commits or rolls back.
 */
export async function lockPredictionSport(
  tx: DbTransaction,
  sportId: number
) {
  if (
    !Number.isSafeInteger(sportId) ||
    sportId <= 0 ||
    sportId > 2147483647
  ) {
    throw new Error("INVALID_SPORT_ID");
  }

  const sport = await tx.orm.public.Sport
    .where({ id: sportId })
    .first();

  if (!sport?.isActive) {
    return null;
  }

  const lockedSport = await tx.orm.public.Sport
    .where({ id: sportId })
    .update({
      id: sportId,
      updatedAt: sport.updatedAt,
    });

  if (!lockedSport?.isActive) {
    return null;
  }

  return lockedSport;
}
