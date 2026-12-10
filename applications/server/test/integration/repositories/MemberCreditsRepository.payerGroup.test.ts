// Linked payer — group-wide `settle` (`.dev-loop/plan.md` Task 4 #1-#6, decisions D2, D4, D5, D8).
//
// Shared fixture `seedPayerGroup`: P owes 500 (due D+20), L owes 300 (due D+10), L → P.
// `settle(P)` must lock and pay the GROUP's fees oldest-due first, and every payment row it
// writes names P (the source of the money). `settle(L)` stays L-only.
//
// TDD: cases 1-5 fail until `settle.lockAssignments` reads the payer group. Case 6 is a guard
// that passes today and must keep passing.

import { describe, expect, it } from '@effect/vitest';
import type { Fee, Team, TeamMember } from '@sideline/domain';
import { DateTime, Effect, Layer, Option } from 'effect';
import { SqlClient } from 'effect/unstable/sql';
import { beforeEach } from 'vitest';
import { FeesRepository } from '~/repositories/FeesRepository.js';
import { MemberCreditsRepository } from '~/repositories/MemberCreditsRepository.js';
import { PaymentsRepository } from '~/repositories/PaymentsRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { giveCredit, seedPayerGroup } from '../bankSyncFixtures.js';
import { assertCreditReconciles } from '../creditReconciliation.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const TestLayer = Layer.mergeAll(
  MemberCreditsRepository.Default,
  PaymentsRepository.Default,
  FeesRepository.Default,
  TeamMembersRepository.Default,
  TeamsRepository.Default,
  UsersRepository.Default,
).pipe(Layer.provideMerge(TestPgClient));

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

const CZK = 'CZK' as Fee.CurrencyCode;

const settle = (opts: {
  teamId: Team.TeamId;
  memberId: TeamMember.TeamMemberId;
  recordedByUserId: string;
  amountMinor: number;
  expectedOutstandingMinor: number;
  expectedCreditMinor: number;
}) =>
  MemberCreditsRepository.asEffect().pipe(
    Effect.flatMap((credits) =>
      credits.settle({
        teamId: opts.teamId,
        teamMemberId: opts.memberId,
        currency: CZK,
        amountMinor: opts.amountMinor,
        method: 'cash',
        paidAt: DateTime.nowUnsafe(),
        note: Option.none(),
        expectedOutstandingMinor: opts.expectedOutstandingMinor,
        expectedCreditMinor: opts.expectedCreditMinor,
        recordedByUserId: opts.recordedByUserId as never,
      }),
    ),
  );

const balanceOf = (memberId: string) =>
  SqlClient.SqlClient.asEffect().pipe(
    Effect.flatMap(
      (sql) => sql<{ balance_minor: string }>`
        SELECT balance_minor::text AS balance_minor FROM member_credit_accounts
         WHERE team_member_id = ${memberId} AND currency = ${CZK}
      `,
    ),
    Effect.map((rows) => Number(rows[0]?.balance_minor ?? 0)),
  );

const paidMinorOf = (assignmentId: string) =>
  SqlClient.SqlClient.asEffect().pipe(
    Effect.flatMap(
      (sql) => sql<{ paid_minor: string }>`
        SELECT paid_minor::text AS paid_minor FROM fee_assignments WHERE id = ${assignmentId}
      `,
    ),
    Effect.map((rows) => Number(rows[0]?.paid_minor ?? -1)),
  );

/** Every non-voided payment, as (fee owner, payment member, method, amount). */
const paymentRows = () =>
  SqlClient.SqlClient.asEffect().pipe(
    Effect.flatMap(
      (sql) => sql<{
        id: string;
        fee_owner: string;
        team_member_id: string;
        method: string;
        amount_minor: string;
      }>`
        SELECT p.id::text AS id, fa.team_member_id::text AS fee_owner,
               p.team_member_id::text AS team_member_id, p.method,
               p.amount_minor::text AS amount_minor
          FROM payments p JOIN fee_assignments fa ON fa.id = p.fee_assignment_id
         WHERE p.voided_at IS NULL
      `,
    ),
  );

describe('MemberCreditsRepository.settle — payer group', () => {
  it.effect('1. oldest-due first across the group; every payment row names the payer', () =>
    Effect.gen(function* () {
      const { team, treasurerId, payer, payerFee, linkedFee } = yield* seedPayerGroup();

      const result = yield* settle({
        teamId: team.id,
        memberId: payer.id,
        recordedByUserId: treasurerId,
        amountMinor: 800,
        expectedOutstandingMinor: 800,
        expectedCreditMinor: 0,
      });

      // L's fee is due first (D+10), so it is allocated first.
      expect(result.allocations.map((a) => a.assignmentId)).toEqual([
        linkedFee.assignment.id,
        payerFee.assignment.id,
      ]);
      expect(yield* paidMinorOf(linkedFee.assignment.id)).toBe(300);
      expect(yield* paidMinorOf(payerFee.assignment.id)).toBe(500);
      const rows = yield* paymentRows();
      expect(rows).toHaveLength(2);
      expect(rows.every((r) => r.team_member_id === payer.id)).toBe(true);
      yield* assertCreditReconciles();
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("2-3. the payer's credit pays the linked fee; a void returns it to the payer", () =>
    Effect.gen(function* () {
      const { team, treasurerId, payer, linked, linkedFee } = yield* seedPayerGroup();
      yield* giveCredit(payer.id, treasurerId, 300);

      yield* settle({
        teamId: team.id,
        memberId: payer.id,
        recordedByUserId: treasurerId,
        amountMinor: 0,
        expectedOutstandingMinor: 800,
        expectedCreditMinor: 300,
      });

      expect(yield* paidMinorOf(linkedFee.assignment.id)).toBe(300);
      expect(yield* balanceOf(payer.id)).toBe(0);
      const creditRow = (yield* paymentRows()).find((r) => r.method === 'credit');
      expect(creditRow?.fee_owner).toBe(linked.id);
      expect(creditRow?.team_member_id).toBe(payer.id);
      yield* assertCreditReconciles();

      // 3. Void restores the credit to the payer — the member the payment row names.
      const payments = yield* PaymentsRepository.asEffect();
      yield* payments.void_(creditRow?.id as never, {
        voidedByUserId: treasurerId as never,
        voidReason: 'test',
        voidedAt: DateTime.nowUnsafe(),
      });
      expect(yield* balanceOf(payer.id)).toBe(300);
      expect(yield* paidMinorOf(linkedFee.assignment.id)).toBe(0);
      yield* assertCreditReconciles();
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('4. overpayment of the group total becomes credit on the payer', () =>
    Effect.gen(function* () {
      const { team, treasurerId, payer, linked } = yield* seedPayerGroup();

      yield* settle({
        teamId: team.id,
        memberId: payer.id,
        recordedByUserId: treasurerId,
        amountMinor: 1000,
        expectedOutstandingMinor: 800,
        expectedCreditMinor: 0,
      });

      expect(yield* balanceOf(payer.id)).toBe(200);
      expect(yield* balanceOf(linked.id)).toBe(0);
      yield* assertCreditReconciles();
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("5. the payer's own total is stale — SettlementStale(800), nothing written", () =>
    Effect.gen(function* () {
      const { team, treasurerId, payer } = yield* seedPayerGroup();

      const error = yield* Effect.flip(
        settle({
          teamId: team.id,
          memberId: payer.id,
          recordedByUserId: treasurerId,
          amountMinor: 500,
          expectedOutstandingMinor: 500,
          expectedCreditMinor: 0,
        }),
      );

      expect(error._tag).toBe('SettlementStale');
      expect((error as { outstandingMinor?: number }).outstandingMinor).toBe(800);
      expect(yield* paymentRows()).toHaveLength(0);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("6. the linked member's settle stays her own (guard — passes today)", () =>
    Effect.gen(function* () {
      const { team, treasurerId, linked, payerFee, linkedFee } = yield* seedPayerGroup();

      yield* settle({
        teamId: team.id,
        memberId: linked.id,
        recordedByUserId: treasurerId,
        amountMinor: 300,
        expectedOutstandingMinor: 300,
        expectedCreditMinor: 0,
      });

      expect(yield* paidMinorOf(linkedFee.assignment.id)).toBe(300);
      expect(yield* paidMinorOf(payerFee.assignment.id)).toBe(0);
      yield* assertCreditReconciles();
    }).pipe(Effect.provide(TestLayer)),
  );
});
