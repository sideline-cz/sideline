import { DateTime, Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { formatLocalDateTime, parseLocalDateTime } from '~/utils/eventDateText.js';

const iso = (text: string, zone: string) =>
  Option.getOrNull(Option.map(parseLocalDateTime(text, zone), DateTime.formatIso));

describe('eventDateText', () => {
  it("reads the text as the team's wall clock, in winter and in summer", () => {
    expect(iso('2030-01-15 18:00', 'Europe/Prague')).toBe('2030-01-15T17:00:00.000Z');
    expect(iso('2030-07-15 18:00', 'Europe/Prague')).toBe('2030-07-15T16:00:00.000Z');
    expect(iso('2030-07-15 18:00', 'Not/AZone')).toBe('2030-07-15T16:00:00.000Z');
  });

  it('refuses dates that do not exist', () => {
    for (const text of ['2030-02-31 18:00', '2030-01-15 25:00', '15.1.2030 18:00', '']) {
      expect(iso(text, 'Europe/Prague')).toBeNull();
    }
  });

  it('formats back to the same text', () => {
    const parsed = Option.getOrThrow(parseLocalDateTime('2030-07-05 08:05', 'Europe/Prague'));
    expect(formatLocalDateTime(parsed, 'Europe/Prague')).toBe('2030-07-05 08:05');
  });
});
