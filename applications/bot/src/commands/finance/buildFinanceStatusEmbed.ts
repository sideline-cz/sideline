import type { FeeAssignment } from '@sideline/domain';
import * as m from '@sideline/i18n/messages';
import type * as Discord from 'dfx/types';
import { Option } from 'effect';
import type { Locale } from '~/locale.js';
import { parseSpaydField } from '~/rcp/finance/parseSpaydField.js';
import { formatMoney } from '~/rest/finance/formatMoney.js';

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

const COLOR_GREEN = 0x2ecc71;
const COLOR_AMBER = 0xe67e22;
const COLOR_RED = 0xe74c3c;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** One currency's credit balance, as `Finance/GetMyStatus` reports it. */
export type CreditInput = {
  currency: string;
  balanceMinor: number;
};

/** The single standing code `/finance` shows. `spayd` is read only to tell the two QR states
 * apart: a payload carrying `AM` asks for a specific sum, one without it is the "any amount"
 * top-up code. The server decides which; the bot must not re-derive it from the fee list,
 * which does not know about credit the way the server does. */
export type StatusQrInput = {
  spayd: string;
  imageUrl: string;
};

export type AssignmentInput = {
  feeName: string;
  currency: string;
  dueMinor: number;
  paidMinor: number;
  status: FeeAssignment.FeeAssignmentStatus;
  effectiveDueAt: string | null;
  /** Fee owner. Shown as a prefix only inside a payer group. */
  memberName?: string | null;
};

/** Linked payer group of the caller. Both empty → not in a group, output as before. */
export type GroupInput = {
  payerName: string | null;
  paysFor: ReadonlyArray<string>;
};

const NO_GROUP: GroupInput = { payerName: null, paysFor: [] };

// Discord limits: 25 fields per embed, 256 chars per field name.
const MAX_FIELDS = 25;
const MAX_FIELD_NAME = 250;

// Cut by code point, so an emoji surrogate pair never splits.
const capName = (name: string): string => {
  const chars = Array.from(name);
  return chars.length > MAX_FIELD_NAME ? `${chars.slice(0, MAX_FIELD_NAME).join('')}…` : name;
};

const dueTime = (effectiveDueAt: string | null): number =>
  effectiveDueAt === null ? Number.POSITIVE_INFINITY : new Date(effectiveDueAt).getTime();

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const formatDueDate = (effectiveDueAt: string | null): string => {
  if (!effectiveDueAt) return '—';
  const date = new Date(effectiveDueAt);
  return date.toLocaleDateString('en-CA'); // YYYY-MM-DD
};

const overdueDays = (effectiveDueAt: string | null): number => {
  if (!effectiveDueAt) return 0;
  const due = new Date(effectiveDueAt);
  const now = new Date();
  return Math.max(0, Math.floor((now.getTime() - due.getTime()) / (1000 * 60 * 60 * 24)));
};

// ---------------------------------------------------------------------------
// Build embed fields for outstanding assignments
// ---------------------------------------------------------------------------

const buildFields = (
  outstanding: ReadonlyArray<AssignmentInput>,
  isGroup: boolean,
  locale: Locale,
): Array<Discord.RichEmbedField> => {
  // In a group, fees read in settlement order (oldest due first, no date last).
  const ordered = isGroup
    ? [...outstanding].sort((a, b) => dueTime(a.effectiveDueAt) - dueTime(b.effectiveDueAt))
    : outstanding;

  const fields = ordered.map((assignment): Discord.RichEmbedField => {
    const feeName =
      isGroup && assignment.memberName
        ? m.bot_finance_status_feeMember(
            { member: assignment.memberName, fee: assignment.feeName },
            { locale },
          )
        : assignment.feeName;
    const remaining = assignment.dueMinor - assignment.paidMinor;
    const amountStr = formatMoney(
      remaining > 0 ? remaining : assignment.dueMinor,
      assignment.currency,
      locale,
    );
    const dateStr = formatDueDate(assignment.effectiveDueAt);

    if (assignment.status === 'overdue') {
      const days = overdueDays(assignment.effectiveDueAt);
      return {
        name: capName(m.bot_finance_status_feeOverdue({ fee: feeName }, { locale })),
        value: m.bot_finance_status_feeOverdueValue(
          { amount: amountStr, date: dateStr, days: String(days) },
          { locale },
        ),
        inline: false,
      };
    }

    if (assignment.status === 'partial') {
      return {
        name: capName(m.bot_finance_status_feePartial({ fee: feeName }, { locale })),
        value: m.bot_finance_status_feePartialValue(
          { amount: amountStr, date: dateStr },
          { locale },
        ),
        inline: false,
      };
    }

    // pending
    return {
      name: capName(m.bot_finance_status_feePending({ fee: feeName }, { locale })),
      value: m.bot_finance_status_feePendingValue({ amount: amountStr, date: dateStr }, { locale }),
      inline: false,
    };
  });

  if (fields.length <= MAX_FIELDS) return fields;
  const shown = fields.slice(0, MAX_FIELDS - 1);
  return [
    ...shown,
    {
      name: m.bot_finance_status_moreFees({ n: fields.length - shown.length }, { locale }),
      value: '\u200b',
      inline: false,
    },
  ];
};

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export type FinanceStatusEmbedResult = {
  embeds: Array<Discord.RichEmbed>;
};

export const buildFinanceStatusEmbed = (opts: {
  assignments: ReadonlyArray<AssignmentInput>;
  credits?: ReadonlyArray<CreditInput>;
  qr?: Option.Option<StatusQrInput>;
  group?: GroupInput;
  locale: Locale;
}): FinanceStatusEmbedResult => {
  const { assignments, credits = [], qr = Option.none(), group = NO_GROUP, locale } = opts;
  const isGroup = group.payerName !== null || group.paysFor.length > 0;

  const outstanding = assignments.filter(
    (a) => a.status === 'pending' || a.status === 'partial' || a.status === 'overdue',
  );

  // Net, per currency: credit is a real balance the server will spend on these very fees (the
  // auto-apply cron does it unattended), so a member holding 100 CZK against a 100 CZK fee owes
  // nothing and must not be told otherwise. The per-fee fields below stay GROSS — they are the
  // fees themselves, and credit belongs to the member, not to any one fee.
  const creditByCurrency = new Map(credits.map((c) => [c.currency, c.balanceMinor]));
  const netTotals = new Map<string, number>();
  for (const a of outstanding) {
    netTotals.set(a.currency, (netTotals.get(a.currency) ?? 0) + (a.dueMinor - a.paidMinor));
  }
  for (const [currency, gross] of netTotals) {
    netTotals.set(currency, Math.max(0, gross - (creditByCurrency.get(currency) ?? 0)));
  }

  const owedEntries = Array.from(netTotals.entries()).filter(([, minor]) => minor > 0);
  const isAllClear = outstanding.length === 0;
  // Open fees that credit already covers in full. Green like "all paid", because that is what it
  // means for the member — but the fee list stays, so they can still see what the credit went on.
  const isCoveredByCredit = !isAllClear && owedEntries.length === 0;

  const hasOverdue = outstanding.some((a) => a.status === 'overdue');
  const hasPartialOrPending = outstanding.some(
    (a) => a.status === 'partial' || a.status === 'pending',
  );

  const color =
    isAllClear || isCoveredByCredit
      ? COLOR_GREEN
      : hasOverdue
        ? COLOR_RED
        : hasPartialOrPending
          ? COLOR_AMBER
          : COLOR_GREEN;

  const title = m.bot_finance_status_title({}, { locale });
  const nowStr = new Date().toLocaleDateString(locale === 'cs' ? 'cs-CZ' : 'en-US');
  const footer: Discord.RichEmbedFooter = {
    text: m.bot_finance_status_footer({ date: nowStr }, { locale }),
  };

  // Which of the two codes the server sent, read off the payload rather than re-derived: `AM`
  // present means "pay exactly this", absent means "send whatever you like".
  const qrHint = Option.map(qr, ({ spayd }) =>
    Option.isSome(parseSpaydField(spayd, 'AM'))
      ? m.bot_finance_status_qrHint({}, { locale })
      : m.bot_finance_status_qrHintOpen({}, { locale }),
  );

  // A linked member's `credits` are the payer's (the server reads the group root's accounts).
  const { payerName } = group;
  const creditLines = credits
    .filter((c) => c.balanceMinor > 0)
    .map((c) => {
      const amount = formatMoney(c.balanceMinor, c.currency, locale);
      return payerName !== null
        ? m.bot_finance_status_creditPayer({ payer: payerName, amount }, { locale })
        : m.bot_finance_status_credit({ amount }, { locale });
    });

  const count = String(outstanding.length);
  const summary = isAllClear
    ? m.bot_finance_status_summaryClear({}, { locale })
    : isCoveredByCredit
      ? payerName !== null
        ? m.bot_finance_status_summaryCoveredPayer({ payer: payerName, count }, { locale })
        : m.bot_finance_status_summaryCovered({ count }, { locale })
      : (isGroup ? m.bot_finance_status_summaryGroup : m.bot_finance_status_summary)(
          {
            amount: owedEntries
              .map(([currency, minor]) => formatMoney(minor, currency, locale))
              .join(' + '),
            count: String(outstanding.length),
          },
          { locale },
        );

  // One group line after the summary, also on all-clear, so a linked member still sees who pays.
  const groupLines =
    group.payerName !== null
      ? [m.bot_finance_status_paidBy({ payer: group.payerName }, { locale })]
      : group.paysFor.length > 0
        ? [
            m.bot_finance_status_alsoPaysFor(
              { names: group.paysFor.join(m.common_listSeparator({}, { locale })) },
              { locale },
            ),
          ]
        : [];

  const description = [summary, ...groupLines, ...creditLines, ...Option.toArray(qrHint)].join(
    '\n\n',
  );

  const embed: Discord.RichEmbed = {
    title,
    color,
    description,
    // No fields when there is nothing open — the all-clear embed stays a one-liner.
    ...(isAllClear ? {} : { fields: buildFields(outstanding, isGroup, locale) }),
    ...Option.match(qr, {
      onNone: () => ({}),
      onSome: ({ imageUrl }) => ({ image: { url: imageUrl } }),
    }),
    footer,
  };

  return { embeds: [embed] };
};
