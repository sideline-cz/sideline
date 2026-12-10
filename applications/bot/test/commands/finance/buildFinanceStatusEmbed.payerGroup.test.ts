// Linked payer — `/finance` embed (`.dev-loop/plan.md` Task 7 #5, #6; design §3).
//
// New inputs: `group: { payerName, paysFor }` and `AssignmentInput.memberName`. In a group each
// fee field reads "{member} · {fee}", fees sort by due date, and one group line follows the
// summary. Not in a group → output as today. Always: at most 25 fields (24 + "…and {n} more")
// and a field name cut to 250 chars + "…" (Discord limits: 25 fields, 256-char names).
//
// TDD: fails until `buildFinanceStatusEmbed` takes `group` and `memberName`.

import * as m from '@sideline/i18n/messages';
import { describe, expect, it } from 'vitest';
import {
  type AssignmentInput,
  buildFinanceStatusEmbed,
} from '~/commands/finance/buildFinanceStatusEmbed.js';

const fee = (
  feeName: string,
  memberName: string | null,
  effectiveDueAt: string,
): AssignmentInput => ({
  feeName,
  memberName,
  currency: 'CZK',
  dueMinor: 50000,
  paidMinor: 0,
  status: 'pending',
  effectiveDueAt,
});

const NO_GROUP = { payerName: null, paysFor: [] };

const fieldsOf = (result: ReturnType<typeof buildFinanceStatusEmbed>) =>
  result.embeds[0]?.fields ?? [];

describe('buildFinanceStatusEmbed — payer group', () => {
  it('in a group: "{member} · {fee}" names, sorted by due date, with the paid-by line', () => {
    const result = buildFinanceStatusEmbed({
      assignments: [
        fee('Later', 'Eva', '2030-02-01T00:00:00Z'),
        fee('Sooner', 'Jan', '2030-01-01T00:00:00Z'),
      ],
      group: { payerName: 'Jan', paysFor: [] },
      locale: 'en',
    });

    expect(fieldsOf(result).map((f) => f.name)).toEqual([
      m.bot_finance_status_feePending(
        { fee: m.bot_finance_status_feeMember({ member: 'Jan', fee: 'Sooner' }, { locale: 'en' }) },
        { locale: 'en' },
      ),
      m.bot_finance_status_feePending(
        { fee: m.bot_finance_status_feeMember({ member: 'Eva', fee: 'Later' }, { locale: 'en' }) },
        { locale: 'en' },
      ),
    ]);
    expect(result.embeds[0]?.description).toContain(
      m.bot_finance_status_paidBy({ payer: 'Jan' }, { locale: 'en' }),
    );
  });

  it("linked member: credit and the covered summary name the payer's credit", () => {
    const result = buildFinanceStatusEmbed({
      assignments: [fee('Annual', 'Eva', '2030-01-01T00:00:00Z')],
      credits: [{ currency: 'CZK', balanceMinor: 60000 }],
      group: { payerName: 'Jan', paysFor: [] },
      locale: 'en',
    });
    const description = result.embeds[0]?.description ?? '';

    expect(description).toContain(
      m.bot_finance_status_summaryCoveredPayer({ payer: 'Jan', count: '1' }, { locale: 'en' }),
    );
    expect(description).toContain('Jan has');
    expect(description).not.toContain(
      m.bot_finance_status_credit({ amount: '' }, { locale: 'en' }),
    );
    expect(description).not.toContain('your credit');
  });

  it('a payer keeps the own-credit wording', () => {
    const description =
      buildFinanceStatusEmbed({
        assignments: [fee('Annual', 'Jan', '2030-01-01T00:00:00Z')],
        credits: [{ currency: 'CZK', balanceMinor: 60000 }],
        group: { payerName: null, paysFor: ['Eva'] },
        locale: 'en',
      }).embeds[0]?.description ?? '';

    expect(description).toContain(
      m.bot_finance_status_summaryCovered({ count: '1' }, { locale: 'en' }),
    );
  });

  it('not in a group: plain fee names, no group line', () => {
    const result = buildFinanceStatusEmbed({
      assignments: [fee('Annual', 'Eva', '2030-01-01T00:00:00Z')],
      group: NO_GROUP,
      locale: 'en',
    });

    expect(fieldsOf(result).map((f) => f.name)).toEqual([
      m.bot_finance_status_feePending({ fee: 'Annual' }, { locale: 'en' }),
    ]);
    expect(result.embeds[0]?.description).not.toContain('👥');
  });

  it('30 open fees → 25 fields, the last one is "…and 6 more"', () => {
    const assignments = Array.from({ length: 30 }, (_, i) =>
      fee(`Fee ${i}`, null, `2030-01-${String(i + 1).padStart(2, '0')}T00:00:00Z`),
    );
    const fields = fieldsOf(
      buildFinanceStatusEmbed({ assignments, group: NO_GROUP, locale: 'en' }),
    );

    expect(fields).toHaveLength(25);
    expect(fields[24]?.name).toBe(m.bot_finance_status_moreFees({ n: 6 }, { locale: 'en' }));
  });

  it('a field name longer than Discord allows is cut to 250 chars + "…"', () => {
    const fields = fieldsOf(
      buildFinanceStatusEmbed({
        assignments: [fee('x'.repeat(300), null, '2030-01-01T00:00:00Z')],
        group: NO_GROUP,
        locale: 'en',
      }),
    );

    expect(fields[0]?.name.length).toBeLessThanOrEqual(256);
    expect(fields[0]?.name.endsWith('…')).toBe(true);
  });
});
