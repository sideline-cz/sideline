import { type DateTime, Option } from 'effect';
import { ChevronRight, QrCode, Users } from 'lucide-react';
import React from 'react';
import { QrPaymentCode } from '~/components/atoms/QrPaymentCode.js';
import { PaymentStatusBadge } from '~/components/molecules/PaymentStatusBadge.js';
import { MyPaymentHistoryRow } from '~/components/organisms/MyPaymentHistoryRow.js';
import { Card, CardContent, CardHeader, CardTitle } from '~/components/ui/card';
import { formatLocalDate } from '~/lib/datetime';
import { computeKpis } from '~/lib/finance/computeKpis.js';
import { formatMoney } from '~/lib/finance/formatMoney.js';
import { sortAssignments } from '~/lib/finance/sortAssignments.js';
import { useQrObjectUrl } from '~/lib/finance/useQrObjectUrl.js';
import { tr } from '~/lib/translations.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type FeeAssignmentStatus = 'pending' | 'partial' | 'overdue' | 'paid' | 'waived';

type FeeAssignmentView = {
  assignmentId: string;
  feeId: string;
  teamMemberId: string;
  memberName: Option.Option<string>;
  feeName: string;
  currency: string;
  dueMinor: number;
  paidMinor: number;
  status: FeeAssignmentStatus;
  effectiveDueAt: Option.Option<DateTime.Utc>;
  waivedReason: Option.Option<string>;
};

type MyFinanceStatus = {
  currency: string;
  assignments: ReadonlyArray<FeeAssignmentView>;
  totalOutstandingMinor: number;
  creditMinor: number;
};

type FilterValue = 'all' | 'outstanding' | 'paid' | 'waived';

/** The caller's standing top-up details. `null` when the request failed outright; individual
 * fields are `null` when the club has not finished its bank setup or the member has no
 * variable symbol yet. */
type TopupDetails = {
  iban: string | null;
  variableSymbol: string | null;
  recipientName: string | null;
  qrPngDataUrl: string | null;
};

type PayerGroupMember = { memberId: string; name: string };

/** The caller's linked-payer group (`getPayerGroup`). `null` when it failed to load. */
export type PayerGroup = {
  payer: Option.Option<PayerGroupMember>;
  paysFor: ReadonlyArray<PayerGroupMember>;
};

interface MyPaymentsPageProps {
  teamId: string;
  myStatus: ReadonlyArray<MyFinanceStatus>;
  topup?: TopupDetails | null;
  /** In a group, `myStatus` holds the whole group's fees (server side). */
  payerGroup?: PayerGroup | null;
  /** Another member's view (member detail): no title, top-up, QR codes or own payment history. */
  readOnly?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isOutstandingStatus(status: FeeAssignmentStatus): boolean {
  return status === 'pending' || status === 'partial' || status === 'overdue';
}

function matchesFilter(assignment: FeeAssignmentView, filter: FilterValue): boolean {
  if (filter === 'all') return true;
  if (filter === 'outstanding') return isOutstandingStatus(assignment.status);
  if (filter === 'paid') return assignment.status === 'paid';
  if (filter === 'waived') return assignment.status === 'waived';
  return true;
}

// ---------------------------------------------------------------------------
// KPI Cards
// ---------------------------------------------------------------------------

function KpiCard({
  label,
  value,
  showLabel = true,
}: {
  label: string;
  value: string;
  showLabel?: boolean;
}) {
  return (
    <Card className='py-4 gap-2' aria-label={label}>
      <CardContent className='px-4'>
        {showLabel && <p className='text-xs text-muted-foreground mb-1'>{label}</p>}
        <p className='text-xl font-bold tracking-tight'>{value}</p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Filter chips
// ---------------------------------------------------------------------------

const FILTER_CHIPS: ReadonlyArray<{ value: FilterValue; labelKey: string }> = [
  { value: 'all', labelKey: 'my_payments_filter_all' },
  { value: 'outstanding', labelKey: 'my_payments_filter_outstanding' },
  { value: 'paid', labelKey: 'my_payments_filter_paid' },
  { value: 'waived', labelKey: 'my_payments_filter_waived' },
];

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

/**
 * The standing top-up code: the club's account plus this member's variable symbol, with no
 * amount and no due date — scan it any time, send any amount.
 *
 * Reuses `QrPaymentCode` unchanged. Unlike the per-fee code there is no `useQrObjectUrl` blob
 * dance: the PNG rides along as a `data:` URI on the already-authenticated JSON response, and a
 * `data:` URI issues no request, so the "token lives in localStorage, not a cookie" problem that
 * hook exists to solve simply does not arise here.
 */
function TopupCard({ topup }: { topup: TopupDetails | null }) {
  if (topup === null) return null;

  const { iban, variableSymbol, recipientName, qrPngDataUrl } = topup;
  const ready = iban !== null && variableSymbol !== null;

  return (
    <Card>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-base'>
          <QrCode className='size-4' aria-hidden='true' />
          {tr('my_payments_topup_title')}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {ready ? (
          <div className='flex flex-col gap-4 sm:flex-row sm:items-start'>
            <QrPaymentCode
              url={qrPngDataUrl}
              state={qrPngDataUrl === null ? 'error' : 'ready'}
              alt={tr('my_payments_topup_qr_alt', { account: iban, vs: variableSymbol })}
              size={160}
            />
            <div className='flex min-w-0 flex-col gap-2 text-sm'>
              <p className='text-muted-foreground'>{tr('my_payments_topup_help')}</p>
              <p>
                <span className='text-muted-foreground'>{tr('my_payments_topup_vs')}: </span>
                <span className='font-mono font-medium'>{variableSymbol}</span>
              </p>
              <p className='break-all font-mono text-xs text-muted-foreground'>{iban}</p>
              {recipientName === null ? null : (
                <p className='text-xs text-muted-foreground'>{recipientName}</p>
              )}
            </div>
          </div>
        ) : (
          <p className='text-sm text-muted-foreground'>{tr('my_payments_topup_unavailable')}</p>
        )}
      </CardContent>
    </Card>
  );
}

export function MyPaymentsPage({
  teamId,
  myStatus,
  topup = null,
  payerGroup = null,
  readOnly = false,
}: MyPaymentsPageProps) {
  const payer = payerGroup === null ? Option.none() : payerGroup.payer;
  const paysFor = payerGroup?.paysFor ?? [];
  const isGroup = Option.isSome(payer) || paysFor.length > 0;
  const groupNote = Option.match(payer, {
    onSome: (p) => tr('my_payments_paidBy_note', { payer: p.name }),
    onNone: () =>
      paysFor.length > 0
        ? tr('my_payments_alsoPaysFor_note', {
            names: paysFor.map((m) => m.name).join(tr('common_listSeparator')),
          })
        : null,
  });

  const kpis = computeKpis(myStatus);
  const hasOutstanding = myStatus.some((g) =>
    g.assignments.some((a) => isOutstandingStatus(a.status)),
  );

  const [filter, setFilter] = React.useState<FilterValue>(() =>
    hasOutstanding ? 'outstanding' : 'all',
  );

  // Per-row expanded state: assignmentId → boolean
  const [expanded, setExpanded] = React.useState<Record<string, boolean>>({});
  const [qrExpanded, setQrExpanded] = React.useState<Record<string, boolean>>({});

  const toggleExpanded = (assignmentId: string) => {
    setExpanded((prev) => ({ ...prev, [assignmentId]: !prev[assignmentId] }));
  };

  const toggleQrExpanded = (assignmentId: string) => {
    setQrExpanded((prev) => ({ ...prev, [assignmentId]: !prev[assignmentId] }));
  };

  // KPI values
  const none = tr('my_payments_kpi_none');

  const outstandingValue =
    kpis.outstandingTotal.length === 0
      ? none
      : kpis.outstandingTotal
          .slice(0, 1)
          .map((e) => formatMoney(e.amountMinor, e.currency, 'en'))
          .join('') +
        (kpis.outstandingTotal.length > 1
          ? ` ${tr('my_payments_kpi_multiCurrencyMore').replace('{n}', String(kpis.outstandingTotal.length - 1))}`
          : '');

  const paidValue =
    kpis.paidTotal.length === 0
      ? none
      : kpis.paidTotal
          .slice(0, 1)
          .map((e) => formatMoney(e.amountMinor, e.currency, 'en'))
          .join('') +
        (kpis.paidTotal.length > 1
          ? ` ${tr('my_payments_kpi_multiCurrencyMore').replace('{n}', String(kpis.paidTotal.length - 1))}`
          : '');

  const nextDueValue = Option.match(kpis.nextDue, {
    onNone: () => none,
    onSome: (nd) =>
      `${formatMoney(nd.amountMinor, nd.currency, 'en')} · ${formatLocalDate(nd.effectiveDueAt)}`,
  });

  const isEmpty = myStatus.length === 0;

  // One line per currency holding credit — never a single summed figure (multi-currency
  // rule). Rendered before the KPI grid, which is otherwise unchanged (4 cards, 2x2 on phone).
  const creditGroups = myStatus.filter((g) => g.creditMinor > 0);

  return (
    <div className='space-y-6'>
      {!readOnly && <h1 className='text-2xl font-bold'>{tr('my_payments_pageTitle')}</h1>}

      {groupNote !== null && (
        <p className='flex items-center gap-2 text-sm text-muted-foreground'>
          <Users className='size-4 shrink-0' aria-hidden='true' />
          {groupNote}
        </p>
      )}

      {creditGroups.length > 0 && (
        <div className='flex flex-col gap-1'>
          {creditGroups.map((group) => (
            <p key={group.currency} className='text-sm text-emerald-700 dark:text-emerald-400'>
              {Option.match(payer, {
                // A linked member's group credit is the payer's credit.
                onSome: (p) =>
                  tr('my_payments_credit_summaryPayer', {
                    payer: p.name,
                    amount: formatMoney(group.creditMinor, group.currency, 'en'),
                  }),
                onNone: () =>
                  tr('my_payments_credit_summary', {
                    amount: formatMoney(group.creditMinor, group.currency, 'en'),
                  }),
              })}
            </p>
          ))}
        </div>
      )}

      {!readOnly && <TopupCard topup={topup} />}

      {/* KPI Cards */}
      <div className='grid grid-cols-2 gap-3 sm:grid-cols-4'>
        {/* showLabel=false: 'Outstanding' conflicts with the Outstanding filter chip */}
        <KpiCard label={tr('finance_kpi_outstanding')} value={outstandingValue} showLabel={false} />
        <KpiCard label={tr('finance_kpi_overdue')} value={String(kpis.overdueCount)} />
        <KpiCard label={tr('my_payments_kpi_paidTotal')} value={paidValue} />
        <KpiCard label={tr('my_payments_kpi_nextDue')} value={nextDueValue} />
      </div>

      {isEmpty ? (
        <p className='text-center text-muted-foreground py-12'>{tr('my_payments_empty')}</p>
      ) : (
        <>
          {/* Filter chips */}
          <div className='flex flex-wrap gap-1'>
            {FILTER_CHIPS.map((chip) => {
              const label = tr(chip.labelKey);
              return (
                <button
                  key={chip.value}
                  type='button'
                  aria-pressed={filter === chip.value}
                  onClick={() => setFilter(chip.value)}
                  className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    filter === chip.value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground hover:bg-muted'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          {/* Per-currency sections */}
          {myStatus.map((group) => {
            const sorted = sortAssignments(
              group.assignments as ReadonlyArray<
                FeeAssignmentView & { status: FeeAssignmentStatus }
              >,
            );
            const filtered = sorted.filter((a) => matchesFilter(a as FeeAssignmentView, filter));

            if (filtered.length === 0) {
              return null;
            }

            return (
              <section key={group.currency} data-currency={group.currency}>
                <Card>
                  <CardHeader>
                    <CardTitle className='text-base'>{group.currency}</CardTitle>
                  </CardHeader>
                  <CardContent className='p-0'>
                    <div className='overflow-x-auto'>
                      <table className='w-full text-sm'>
                        <thead>
                          <tr className='border-b text-muted-foreground text-xs'>
                            <th className='w-8 py-2 px-3' />
                            <th className='py-2 px-3 text-left'>{tr('finance_column_fee')}</th>
                            <th className='py-2 px-3 text-left'>{tr('finance_column_due')}</th>
                            {/* Use aria-label to avoid 'Paid' text conflicting with filter chip */}
                            <th
                              className='py-2 px-3 text-right'
                              aria-label={tr('finance_column_paid')}
                            />
                            <th className='py-2 px-3 text-right'>{tr('finance_column_status')}</th>
                            <th className='w-8 py-2 px-3'>
                              <span className='sr-only'>{tr('my_payments_qr_toggle')}</span>
                            </th>
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((assignment) => {
                            const a = assignment as FeeAssignmentView;
                            // The history endpoint is the caller's own, so it is hidden here.
                            const hasPayments = a.paidMinor > 0 && !readOnly;
                            const isExpanded = !!expanded[a.assignmentId];
                            const isQrExpanded = !!qrExpanded[a.assignmentId];
                            // No per-fee QR in a group: it would carry the payer's VS, and the
                            // server settles the group oldest-first, not this fee (plan D10).
                            const isOutstanding =
                              !readOnly &&
                              !isGroup &&
                              (a.status === 'pending' ||
                                a.status === 'partial' ||
                                a.status === 'overdue');
                            return (
                              <React.Fragment key={a.assignmentId}>
                                <tr className='border-b last:border-0'>
                                  <td className='py-2 px-3'>
                                    {hasPayments && (
                                      <button
                                        type='button'
                                        data-testid='payment-history-toggle'
                                        aria-label={tr('my_payments_history_toggle')}
                                        aria-expanded={isExpanded}
                                        aria-controls={`payment-history-${a.assignmentId}`}
                                        onClick={() => toggleExpanded(a.assignmentId)}
                                        className='flex items-center justify-center size-6 rounded hover:bg-muted transition-colors'
                                      >
                                        <ChevronRight
                                          className={`size-4 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                                          aria-hidden='true'
                                        />
                                      </button>
                                    )}
                                  </td>
                                  <td className='py-2 px-3 font-medium'>
                                    {isGroup && Option.isSome(a.memberName) && (
                                      <span className='block text-xs font-normal text-muted-foreground'>
                                        {a.memberName.value}
                                      </span>
                                    )}
                                    {a.feeName}
                                  </td>
                                  <td className='py-2 px-3 text-muted-foreground'>
                                    {Option.match(a.effectiveDueAt, {
                                      onNone: () => '—',
                                      onSome: (d) => formatLocalDate(d),
                                    })}
                                  </td>
                                  <td className='py-2 px-3 text-right'>
                                    {a.paidMinor > 0
                                      ? formatMoney(a.paidMinor, group.currency, 'en')
                                      : '—'}
                                  </td>
                                  <td className='py-2 px-3 text-right'>
                                    <PaymentStatusBadge
                                      status={
                                        a.status as import('@sideline/domain').FeeAssignment.FeeAssignmentStatus
                                      }
                                    />
                                  </td>
                                  <td className='py-2 px-3'>
                                    {isOutstanding && (
                                      <button
                                        type='button'
                                        aria-label={tr('my_payments_qr_toggleAria')}
                                        aria-expanded={isQrExpanded}
                                        aria-controls={`payment-qr-${a.assignmentId}`}
                                        onClick={() => toggleQrExpanded(a.assignmentId)}
                                        className='flex items-center justify-center size-6 rounded hover:bg-muted transition-colors'
                                      >
                                        <QrCode className='size-4' aria-hidden='true' />
                                      </button>
                                    )}
                                  </td>
                                </tr>
                                {isExpanded && (
                                  <tr id={`payment-history-${a.assignmentId}`}>
                                    <td colSpan={6} className='bg-muted/30'>
                                      <MyPaymentHistoryRow
                                        teamId={teamId}
                                        feeId={a.feeId}
                                        // Group members can share a fee: keep this row's payments.
                                        assignmentId={isGroup ? a.assignmentId : undefined}
                                        currency={group.currency}
                                      />
                                    </td>
                                  </tr>
                                )}
                                {isQrExpanded && (
                                  <tr id={`payment-qr-${a.assignmentId}`}>
                                    <td colSpan={6} className='bg-muted/30'>
                                      <PaymentQrExpander
                                        teamId={teamId}
                                        feeId={a.feeId}
                                        assignmentId={a.assignmentId}
                                        amountMinor={Math.max(0, a.dueMinor - a.paidMinor)}
                                        currency={group.currency}
                                      />
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </CardContent>
                </Card>
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// QR expander (design §6.6)
// ---------------------------------------------------------------------------

/**
 * `useQrObjectUrl` is the only correct way to render this — a plain `<img src=".../qr.png">`
 * would 401, because the app authenticates with a Bearer token held in `localStorage`, which an
 * image request never carries (design §9.2.1).
 *
 * Note on scope: the web's `qr.png` endpoint returns raw image bytes only (`Schema.Void`), with
 * no sibling endpoint exposing the account/VS/message text the design's "can't scan it? enter it
 * by hand" fallback block shows — that data currently only reaches the bot side, via
 * `Finance/GetPaymentQr`. This expander therefore renders the QR image and the instruction line;
 * the fallback text block is not built here for lack of a web data source.
 */
function PaymentQrExpander({
  teamId,
  feeId,
  assignmentId,
  amountMinor,
  currency,
}: {
  readonly teamId: string;
  readonly feeId: string;
  readonly assignmentId: string;
  readonly amountMinor: number;
  readonly currency: string;
}) {
  const { url, state } = useQrObjectUrl(teamId, feeId, assignmentId);

  return (
    <div className='flex flex-col sm:flex-row items-start gap-4 p-4'>
      <QrPaymentCode
        url={url}
        state={state}
        alt={tr('my_payments_qr_alt', { amount: formatMoney(amountMinor, currency, 'en'), vs: '' })}
        size={200}
      />
      <p className='text-sm text-muted-foreground'>{tr('my_payments_qr_instructions')}</p>
    </div>
  );
}
