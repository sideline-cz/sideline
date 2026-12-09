import type { FinanceApi } from '@sideline/domain';
import { TeamMember } from '@sideline/domain';
import { Option, Schema } from 'effect';
import React from 'react';
import { PaymentStatusBadge } from '~/components/molecules/PaymentStatusBadge.js';
import { Button } from '~/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { tr } from '~/lib/translations.js';
import type { FeeView } from '../pages/FeeManagementPage.js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type AssignFeeDialogProps = {
  open: boolean;
  fee: FeeView;
  members: ReadonlyArray<{ teamMemberId: string; name: string }>;
  /** Members who already have this fee; they cannot be selected again. */
  assigned?: ReadonlyArray<FinanceApi.FeeAssignmentView>;
  onUnassign?: (assignment: FinanceApi.FeeAssignmentView) => void;
  onSubmit: (req: FinanceApi.AssignFeeRequest) => Promise<void> | void;
  onCancel: () => void;
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

const isUnpaid = (a: FinanceApi.FeeAssignmentView) => a.status !== 'paid' && a.status !== 'waived';

export function AssignFeeDialog({
  open,
  fee,
  members,
  assigned = [],
  onUnassign,
  onSubmit,
  onCancel,
}: AssignFeeDialogProps) {
  const [search, setSearch] = React.useState('');
  const [selected, setSelected] = React.useState<ReadonlyArray<string>>([]);
  const [submitting, setSubmitting] = React.useState(false);

  // Reset state when dialog opens
  React.useEffect(() => {
    if (open) {
      setSearch('');
      setSelected([]);
      setSubmitting(false);
    }
  }, [open]);

  const matches = (name: string) => name.toLowerCase().includes(search.toLowerCase());
  const assignedIds = new Set<string>(assigned.map((a) => a.teamMemberId));
  const filtered = members.filter((m) => !assignedIds.has(m.teamMemberId) && matches(m.name));
  // Unpaid first, so the treasurer sees who still owes at a glance.
  const assignedShown = assigned
    .filter((a) => matches(Option.getOrElse(a.memberName, () => '')))
    .sort((a, b) => Number(isUnpaid(b)) - Number(isUnpaid(a)));

  const toggleMember = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selected.length === 0) return;

    setSubmitting(true);
    try {
      const memberIds = selected.map((id) => Schema.decodeSync(TeamMember.TeamMemberId)(id));
      const req: FinanceApi.AssignFeeRequest = {
        memberIds,
        amountMinorOverride: Option.none(),
        dueAtOverride: Option.none(),
      };
      await onSubmit(req);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) onCancel();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {tr('assign_fee_dialog_title')} — {fee.name}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className='flex flex-col gap-4'>
          {/* Search */}
          <Input
            type='search'
            placeholder={tr('assign_fee_dialog_searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />

          {assignedShown.length > 0 && (
            <div className='flex flex-col gap-1'>
              <p className='text-xs font-medium text-muted-foreground'>
                {tr('assign_fee_dialog_alreadyAssigned', { count: assigned.length })}
              </p>
              <ul className='max-h-48 overflow-y-auto flex flex-col gap-1'>
                {assignedShown.map((a) => (
                  <li
                    key={a.assignmentId}
                    className={`flex items-center gap-2 text-sm rounded px-2 py-1 ${
                      isUnpaid(a) ? 'bg-amber-50 dark:bg-amber-950/40' : ''
                    }`}
                  >
                    <span className='flex-1'>{Option.getOrElse(a.memberName, () => '—')}</span>
                    <PaymentStatusBadge status={a.status} />
                    {onUnassign !== undefined && a.paidMinor === 0 && (
                      <Button type='button' variant='ghost' size='sm' onClick={() => onUnassign(a)}>
                        {tr('assign_fee_dialog_unassign')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Member list */}
          <div className='max-h-64 overflow-y-auto flex flex-col gap-1'>
            {filtered.length === 0 ? (
              <p className='text-sm text-muted-foreground py-2'>
                {tr('assign_fee_dialog_noMembers')}
              </p>
            ) : (
              filtered.map((member) => (
                <label
                  key={member.teamMemberId}
                  className='flex items-center gap-2 text-sm cursor-pointer rounded px-2 py-1 hover:bg-muted/50'
                >
                  <input
                    type='checkbox'
                    checked={selected.includes(member.teamMemberId)}
                    onChange={() => toggleMember(member.teamMemberId)}
                  />
                  {member.name}
                </label>
              ))
            )}
          </div>

          <DialogFooter>
            <Button type='button' variant='outline' onClick={onCancel}>
              {tr('assign_fee_dialog_cancel')}
            </Button>
            <Button type='submit' disabled={selected.length === 0 || submitting}>
              {tr('assign_fee_dialog_submit')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
