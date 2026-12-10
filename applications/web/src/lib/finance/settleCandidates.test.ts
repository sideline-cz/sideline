// Linked payer — the Settle dialog sends the GROUP total (`.dev-loop/plan.md` Task 9 #1, D8).
//
// `settleCandidatesFor(rows, assignments, row)`: for the payer's row, the candidates are the open
// fees (in the row's currency) of the payer AND of every row whose `paidByMemberId` is the payer.
// A linked member's fee name gets the prefix "{memberName} · ". If the dialog sent only the
// payer's own fees, the server's stale check would fail forever.
//
// TDD: fails until `~/lib/finance/settleCandidates.ts` exports `settleCandidatesFor`. The
// location is this test's choice; the plan only says "export a pure helper". Move both together
// if the helper lives somewhere else.

import { Option } from 'effect';
import { describe, expect, it } from 'vitest';
import { settleCandidatesFor } from '~/lib/finance/settleCandidates.js';

const row = (teamMemberId: string, memberName: string, paidByMemberId: string | null) => ({
  teamMemberId,
  memberName,
  currency: 'CZK',
  totalDueMinor: 0,
  totalPaidMinor: 0,
  overdueCount: 0,
  pendingCount: 1,
  partialCount: 0,
  paidCount: 0,
  creditMinor: 0,
  paidByMemberId,
});

const assignment = (
  assignmentId: string,
  teamMemberId: string,
  memberName: string,
  status: string,
  currency = 'CZK',
) => ({
  assignmentId,
  feeId: `fee-${assignmentId}`,
  teamMemberId,
  memberName: Option.some(memberName),
  feeName: `Fee ${assignmentId}`,
  currency,
  dueMinor: 500,
  paidMinor: 0,
  status,
  effectiveDueAt: Option.none(),
  waivedReason: Option.none<string>(),
});

describe('settleCandidatesFor', () => {
  it("the payer's row gets the open fees of the whole group; linked fee names are prefixed", () => {
    const P = row('p', 'Petr', null);
    const L = row('l', 'Lenka', 'p');
    const O = row('o', 'Olga', null);
    const assignments = [
      assignment('p1', 'p', 'Petr', 'pending'),
      assignment('l1', 'l', 'Lenka', 'overdue'),
      assignment('l2', 'l', 'Lenka', 'paid'),
      assignment('l3', 'l', 'Lenka', 'pending', 'EUR'),
      assignment('o1', 'o', 'Olga', 'pending'),
    ];

    const candidates = settleCandidatesFor([P, L, O], assignments, P);

    expect(candidates.map((c) => c.assignmentId).sort()).toEqual(['l1', 'p1']);
    expect(candidates.find((c) => c.assignmentId === 'l1')?.feeName).toBe('Lenka · Fee l1');
    expect(candidates.find((c) => c.assignmentId === 'p1')?.feeName).toBe('Fee p1');
  });
});
