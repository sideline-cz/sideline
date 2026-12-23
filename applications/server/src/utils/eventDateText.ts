import { DateTime, Option } from 'effect';

/** An invalid stored zone falls back to the column default — same rule as `allDayRsvpWindow.ts`. */
const inZone = (
  instant: DateTime.Utc,
  timezone: string,
  options?: { readonly adjustForTimeZone: boolean },
): DateTime.Zoned =>
  Option.getOrElse(DateTime.setZoneNamed(instant, timezone, options), () =>
    DateTime.setZoneNamedUnsafe(instant, 'Europe/Prague', options),
  );

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** Parses what a member types into a Discord form, `YYYY-MM-DD HH:mm`, as the TEAM's wall clock. */
export const parseLocalDateTime = (
  input: string,
  timezone: string,
): Option.Option<DateTime.Utc> => {
  const match = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{2}):(\d{2})$/.exec(input.trim());
  if (!match) return Option.none();
  const [, year, month, day, hour, minute] = match.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  // `Date.UTC` rolls 31 Feb or 25:00 over instead of refusing it, so compare every part back.
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() + 1 !== month ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute
  )
    return Option.none();
  return Option.some(
    DateTime.toUtc(inZone(DateTime.fromDateUnsafe(date), timezone, { adjustForTimeZone: true })),
  );
};

/** `YYYY-MM-DD` as noon UTC — how an all-day date crosses into `mergeAllDayInstant`. */
export const parseDateOnly = (input: string): Option.Option<DateTime.Utc> =>
  parseLocalDateTime(`${input.trim()} 12:00`, 'UTC');

/** Inverse of `parseLocalDateTime`. */
export const formatLocalDateTime = (instant: DateTime.Utc, timezone: string): string => {
  const p = DateTime.toParts(inZone(instant, timezone));
  return `${pad(p.year, 4)}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`;
};
