/**
 * P113 D4 — the build string the match was started with.
 *
 * `buildStampFrom` does not call git. Vite defines `__CONQUARROW_BUILD__`
 * at config load. Vitest defines the same sha so `BUILD_STAMP` is observable;
 * a missing define is `"dev"`.
 */

/** A non-blank string is kept; anything else is `"dev"`. */
export const buildStampFrom = (raw: unknown): string => {
  if (typeof raw !== 'string' || raw.trim().length === 0) return 'dev';
  return raw;
};

// Stryker disable next-line ConditionalExpression -- D4: Vite always injects a string, so forcing this check true still reads that string. Stryker cannot disable one replacement of this mutator, so this also ignores the paired false; `typeof !== 'string'` on this line is the same ignore-the-define outcome, and the sha assertion kills it.
const definedBuild = typeof __CONQUARROW_BUILD__ === 'string' ? __CONQUARROW_BUILD__ : undefined;

/** `buildStampFrom` of the Vite define. `"dev"` when that define is absent. */
export const BUILD_STAMP = buildStampFrom(definedBuild);
