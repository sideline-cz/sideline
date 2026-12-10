import { type DateTime, Option } from 'effect';

type GroupRow = {
  teamMemberId: string;
  memberName: string | null;
  currency: string;
  paidByMemberId?: string | null;
};

type OpenAssignment = {
  assignmentId: string;
  feeId: string;
  teamMemberId: string;
  memberName: Option.Option<string>;
  feeName: string;
  currency: string;
  dueMinor: number;
  paidMinor: number;
  status: string;
  effectiveDueAt: Option.Option<DateTime.Utc>;
};

const isOpen = (status: string) =>
  status === 'pending' || status === 'partial' || status === 'overdue';

/** The rows of the members that `row`'s member pays for (linked payer), in `row`'s currency. */
export const linkedRowsOf = <R extends GroupRow>(rows: ReadonlyArray<R>, row: GroupRow) =>
  rows.filter((r) => r.paidByMemberId === row.teamMemberId && r.currency === row.currency);

/**
 * The open fees `MemberCreditsRepository.settle` locks for `row`: the member's own and, for a
 * payer, the fees of every member it pays for — in `row`'s currency. The server compares the
 * group total with `expectedOutstandingMinor`, so sending only the payer's own fees would fail
 * the stale check forever. Fees of other members read "{member} · {fee}".
 */
export const settleCandidatesFor = (
  rows: ReadonlyArray<GroupRow>,
  assignments: ReadonlyArray<OpenAssignment>,
  row: GroupRow,
) => {
  const linked = new Map(linkedRowsOf(rows, row).map((r) => [r.teamMemberId, r.memberName]));
  return assignments
    .filter(
      (a) =>
        (a.teamMemberId === row.teamMemberId || linked.has(a.teamMemberId)) &&
        a.currency === row.currency &&
        isOpen(a.status),
    )
    .map((a) => ({
      assignmentId: a.assignmentId,
      feeId: a.feeId,
      feeName:
        a.teamMemberId === row.teamMemberId
          ? a.feeName
          : `${Option.getOrElse(a.memberName, () => linked.get(a.teamMemberId) ?? '—')} · ${a.feeName}`,
      dueMinor: a.dueMinor,
      paidMinor: a.paidMinor,
      effectiveDueAt: a.effectiveDueAt,
    }));
};
