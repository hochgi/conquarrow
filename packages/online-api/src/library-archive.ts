/**
 * P112: which finished games the lobby shows as Archived.
 *
 * Pure. The policy comes from the Lambda environment (`entry-env.ts`) and the
 * clock from the deps; nothing here is written to the store.
 *
 * @see docs/spec/library-archive/library-archive.md
 */

import type { StartedGameRow } from '@conquarrow/contracts';

/** D1: how many of the newest finished games stay, and how many days of activity stay. */
export interface ArchivePolicy {
  readonly keepRecent: number;
  readonly archiveDays: number;
}

/** D1: the one place the numbers are written. */
export const DEFAULT_ARCHIVE_POLICY: ArchivePolicy = { keepRecent: 10, archiveDays: 30 };

const MS_PER_DAY = 86_400_000;

/** A string of decimal digits that is a safe integer; anything else is the fallback. */
const countFrom = (raw: string | undefined, fallback: number): number => {
  const text = raw ?? '';
  if (!/^\d+$/.test(text)) return fallback;
  const value = Number.parseInt(text, 10);
  return Number.isSafeInteger(value) ? value : fallback;
};

/** D1: `LIBRARY_KEEP_RECENT` and `LIBRARY_ARCHIVE_DAYS`, each defaulting alone. */
export const readArchivePolicy = (env: {
  readonly [key: string]: string | undefined;
}): ArchivePolicy => ({
  keepRecent: countFrom(env['LIBRARY_KEEP_RECENT'], DEFAULT_ARCHIVE_POLICY.keepRecent),
  archiveDays: countFrom(env['LIBRARY_ARCHIVE_DAYS'], DEFAULT_ARCHIVE_POLICY.archiveDays),
});

/** D2: `lastActivityAt`, else `startedAt`, as epoch ms; undefined when absent or not a date. */
const activityTime = (row: StartedGameRow): number | undefined => {
  const time = Date.parse(row.lastActivityAt ?? row.startedAt ?? '');
  return Number.isNaN(time) ? undefined : time;
};

/** D2: undated, or more than `archiveDays` days before `now` (exactly that is not older). */
const olderThanArchiveAge = (row: StartedGameRow, policy: ArchivePolicy, now: number): boolean => {
  const at = activityTime(row);
  return at === undefined || now - at > policy.archiveDays * MS_PER_DAY;
};

/**
 * D2: flags the archived rows. `rows` are the caller's rows in listing order
 * (newest activity first within a section). A finished, non-hidden row is
 * archived when `keepRecent` finished, non-hidden rows precede it and it is
 * older than the archive age; every other row is returned as it was.
 */
export const markArchived = (
  rows: readonly StartedGameRow[],
  policy: ArchivePolicy,
  now: number,
): readonly StartedGameRow[] => {
  let finishedBefore = 0;
  return rows.map((row) => {
    if (row.section !== 'finished' || row.hidden) return row;
    const rank = finishedBefore;
    finishedBefore += 1;
    return rank >= policy.keepRecent && olderThanArchiveAge(row, policy, now)
      ? { ...row, archived: true }
      : row;
  });
};
