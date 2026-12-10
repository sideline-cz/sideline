import { Team, TeamMember } from '@sideline/domain';
import { Link } from '@tanstack/react-router';
import { Effect, Option, Schema } from 'effect';
import React from 'react';
import { toast } from 'sonner';
import { SearchableSelect } from '~/components/atoms/SearchableSelect';
import { Button } from '~/components/ui/button';
import { ApiClient, useRun } from '~/lib/runtime';
import { tr } from '~/lib/translations.js';

type PayerGroupMember = { memberId: string; name: string };

interface MemberPayerRowProps {
  teamId: string;
  memberId: string;
  /** `getPayerGroup` for this member. */
  payerGroup: {
    payer: Option.Option<PayerGroupMember>;
    paysFor: ReadonlyArray<PayerGroupMember>;
  };
  /** `finance:manage_fees`: the "Paid by" row can be edited. */
  canManage: boolean;
  /** Active team members except this one. The server checks the depth-1 rules. */
  candidates: ReadonlyArray<{ value: string; label: string }>;
  onRefresh: () => void;
}

type SaveOutcome =
  | 'ok'
  | 'self'
  | 'payer_not_found'
  | 'payer_has_payer'
  | 'member_is_payer'
  | 'failed';

const errorMessage = (outcome: SaveOutcome, payerName: string): string => {
  switch (outcome) {
    case 'payer_has_payer':
      return tr('member_finance_paidBy_error_payerHasPayer', { name: payerName });
    case 'member_is_payer':
      return tr('member_finance_paidBy_error_memberIsPayer');
    case 'payer_not_found':
      return tr('member_finance_paidBy_error_inactive', { name: payerName });
    default:
      return tr('member_finance_paidBy_error_generic');
  }
};

function MemberLink({ teamId, member }: { teamId: string; member: PayerGroupMember }) {
  return (
    <Link
      to='/teams/$teamId/members/$memberId'
      params={{ teamId, memberId: member.memberId }}
      className='font-medium hover:underline'
    >
      {member.name}
    </Link>
  );
}

/** "Paid by" / "Also pays for" rows of the member detail Finance card (linked payer). */
export function MemberPayerRow({
  teamId,
  memberId,
  payerGroup,
  canManage,
  candidates,
  onRefresh,
}: MemberPayerRowProps) {
  const run = useRun();
  const { payer, paysFor } = payerGroup;
  const isPayer = paysFor.length > 0;
  const [editing, setEditing] = React.useState(false);
  const [picked, setPicked] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const pickerRef = React.useRef<HTMLButtonElement>(null);
  const firstButtonRef = React.useRef<HTMLButtonElement>(null);
  const returnFocus = React.useRef(false);
  const pickerId = React.useId();
  const helpId = React.useId();
  const errorId = React.useId();
  const payerId = Option.getOrNull(Option.map(payer, (p) => p.memberId));

  // Set payer → focus the picker. Save / Cancel / Remove → back to the row's first button.
  // biome-ignore lint/correctness/useExhaustiveDependencies: payerId re-runs it after the refresh swaps the button
  React.useEffect(() => {
    if (editing) {
      pickerRef.current?.focus();
    } else if (returnFocus.current) {
      // Not reset here: the refresh after Save / Remove swaps the button, so focus it again.
      firstButtonRef.current?.focus();
    }
  }, [editing, payerId]);

  const send = async (payerMemberId: string | null): Promise<SaveOutcome> => {
    const result = await ApiClient.asEffect().pipe(
      Effect.flatMap((api) =>
        api.finance.setMemberPayer({
          params: {
            teamId: Schema.decodeSync(Team.TeamId)(teamId),
            memberId: Schema.decodeSync(TeamMember.TeamMemberId)(memberId),
          },
          payload: {
            payerMemberId: Option.map(
              Option.fromNullOr(payerMemberId),
              Schema.decodeSync(TeamMember.TeamMemberId),
            ),
          },
        }),
      ),
      Effect.map((): SaveOutcome => 'ok'),
      Effect.catchTag('InvalidPayer', (e) => Effect.succeed<SaveOutcome>(e.reason)),
      Effect.catch(() => Effect.succeed<SaveOutcome>('failed')),
      run({}),
    );
    return Option.getOrElse(result, (): SaveOutcome => 'failed');
  };

  const startEdit = () => {
    returnFocus.current = false;
    setPicked(payerId ?? '');
    setError(null);
    setEditing(true);
  };

  const cancel = () => {
    returnFocus.current = true;
    setEditing(false);
    setError(null);
  };

  const save = async () => {
    setSaving(true);
    const outcome = await send(picked);
    setSaving(false);
    if (outcome !== 'ok') {
      setError(errorMessage(outcome, candidates.find((c) => c.value === picked)?.label ?? '—'));
      return;
    }
    toast.success(tr('member_finance_paidBy_saved'));
    returnFocus.current = true;
    setEditing(false);
    onRefresh();
  };

  const remove = async () => {
    setSaving(true);
    const outcome = await send(null);
    setSaving(false);
    if (outcome !== 'ok') {
      toast.error(tr('member_finance_paidBy_error_generic'));
      return;
    }
    toast.success(tr('member_finance_paidBy_removed'));
    returnFocus.current = true;
    onRefresh();
  };

  const showPaidBy = canManage || Option.isSome(payer);
  if (!showPaidBy && !isPayer) return null;

  return (
    <dl className='mb-4 grid grid-cols-1 items-center gap-x-3 gap-y-2 border-b pb-4 text-sm sm:grid-cols-[120px_1fr]'>
      {showPaidBy && (
        <>
          <dt className='text-muted-foreground'>
            {editing ? (
              <label htmlFor={pickerId}>{tr('member_finance_paidBy_label')}</label>
            ) : (
              tr('member_finance_paidBy_label')
            )}
          </dt>
          {editing ? (
            <dd
              className='flex flex-col gap-2'
              onKeyDown={(e) => {
                // Esc in the picker's popover (a portal) closes the popover only.
                if (
                  e.key === 'Escape' &&
                  !saving &&
                  e.target instanceof Node &&
                  e.currentTarget.contains(e.target)
                ) {
                  cancel();
                }
              }}
            >
              {candidates.length === 0 ? (
                <p className='text-muted-foreground'>{tr('member_finance_paidBy_noCandidates')}</p>
              ) : (
                <>
                  <SearchableSelect
                    id={pickerId}
                    ref={pickerRef}
                    options={candidates}
                    value={picked}
                    onValueChange={(v) => {
                      setPicked(v);
                      setError(null);
                    }}
                    placeholder={tr('member_finance_paidBy_placeholder')}
                    disabled={saving}
                    aria-describedby={error === null ? helpId : `${helpId} ${errorId}`}
                    aria-invalid={error !== null}
                  />
                  <p id={helpId} className='text-xs text-muted-foreground'>
                    {tr('member_finance_paidBy_help')}
                  </p>
                  {error !== null && (
                    <p id={errorId} role='alert' className='text-xs text-destructive'>
                      {error}
                    </p>
                  )}
                </>
              )}
              <div className='flex gap-2'>
                {candidates.length > 0 && (
                  <Button size='sm' onClick={save} disabled={saving || picked === ''}>
                    {saving ? tr('member_finance_paidBy_saving') : tr('member_finance_paidBy_save')}
                  </Button>
                )}
                <Button size='sm' variant='ghost' onClick={cancel} disabled={saving}>
                  {tr('common_cancel')}
                </Button>
              </div>
            </dd>
          ) : (
            <dd className='flex flex-wrap items-center gap-2'>
              {Option.match(payer, {
                onNone: () => (
                  <span className='mr-auto font-medium'>{tr('member_finance_paidBy_self')}</span>
                ),
                onSome: (p) => (
                  <span className='mr-auto'>
                    {canManage ? (
                      <MemberLink teamId={teamId} member={p} />
                    ) : (
                      <span className='font-medium'>{p.name}</span>
                    )}
                  </span>
                ),
              })}
              {canManage &&
                !isPayer &&
                Option.match(payer, {
                  onNone: () => (
                    <Button ref={firstButtonRef} size='sm' variant='outline' onClick={startEdit}>
                      {tr('member_finance_paidBy_set')}
                    </Button>
                  ),
                  onSome: () => (
                    <>
                      <Button
                        ref={firstButtonRef}
                        size='sm'
                        variant='outline'
                        onClick={startEdit}
                        disabled={saving}
                        aria-label={tr('member_finance_paidBy_changeAria')}
                      >
                        {tr('member_finance_paidBy_change')}
                      </Button>
                      <Button
                        size='sm'
                        variant='ghost'
                        onClick={remove}
                        disabled={saving}
                        aria-label={tr('member_finance_paidBy_removeAria')}
                      >
                        {tr('member_finance_paidBy_remove')}
                      </Button>
                    </>
                  ),
                })}
              {canManage && isPayer && (
                <p className='basis-full text-xs text-muted-foreground'>
                  {tr('member_finance_paidBy_isPayer')}
                </p>
              )}
            </dd>
          )}
        </>
      )}
      {isPayer && (
        <>
          <dt className='text-muted-foreground'>{tr('member_finance_alsoPaysFor_label')}</dt>
          <dd>
            {paysFor.map((m, i) => (
              <React.Fragment key={m.memberId}>
                {i > 0 && tr('common_listSeparator')}
                <MemberLink teamId={teamId} member={m} />
              </React.Fragment>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
}
