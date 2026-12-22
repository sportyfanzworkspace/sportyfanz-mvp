/**
 * Return the earliest configured publication deadline.
 *
 * A missing deadline does not restrict the activity.
 * Invalid configured deadlines fail closed.
 */
export function getQuizPublicationDeadline(
  ...deadlines: Array<string | null | undefined>
): string | null {
  let earliest = Number.POSITIVE_INFINITY;

  for (const deadline of deadlines) {
    if (deadline === null || deadline === undefined) {
      continue;
    }

    const timestamp = Date.parse(deadline);

    if (!Number.isFinite(timestamp)) {
      throw new Error("TRIVIA_ACTIVITY_CLOSED");
    }

    earliest = Math.min(earliest, timestamp);
  }

  return Number.isFinite(earliest)
    ? new Date(earliest).toISOString()
    : null;
}
