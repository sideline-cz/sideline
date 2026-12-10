// Linked payer — payment history follows the FEE (`.dev-loop/plan.md` Task 10 #1, #2; D3).
//
// The state is the one Task 4 case 2 leaves behind: a payment on L's fee that names P (the payer
// paid it). It is inserted directly here, so this read test does not depend on Task 4.
//
//   1. `listByTeam(T, { payerGroupOf: L })` — L's own history (My payments) shows the row,
//      because the fee is L's; an outsider's group sees nothing of it.
//   2. `listByTeam(T, { memberId: L })` — the treasurer's per-member filter matches the payment
//      member OR the fee owner, so L's page shows it too.
//
// TDD: fails until `listByTeam` takes `payerGroupOf` and widens `memberId`. `payerGroupOf` is a
// type error until then.

import { describe, expect, it } from '@effect/vitest';
import type { FeeAssignment } from '@sideline/domain';
import { DateTime, Effect, Layer, Option } from 'effect';
import { beforeEach } from 'vitest';
import { FeesRepository } from '~/repositories/FeesRepository.js';
import { PaymentsRepository } from '~/repositories/PaymentsRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { seedPayerGroup } from '../bankSyncFixtures.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const TestLayer = Layer.mergeAll(
  PaymentsRepository.Default,
  FeesRepository.Default,
  TeamMembersRepository.Default,
  TeamsRepository.Default,
  UsersRepository.Default,
).pipe(Layer.provideMerge(TestPgClient));

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

/** P pays L's fee: the payment names P, the fee is L's. */
const seedPayerPaidLinkedFee = Effect.gen(function* () {
  const fixture = yield* seedPayerGroup();
  const payments = yield* PaymentsRepository.asEffect();
  const payment = yield* payments.insert({
    feeAssignmentId: fixture.linkedFee.assignment.id as FeeAssignment.FeeAssignmentId,
    teamMemberId: fixture.payer.id,
    amountMinor: 300,
    method: 'cash',
    paidAt: DateTime.nowUnsafe(),
    note: Option.none(),
    recordedByUserId: fixture.treasurerId as never,
  });
  return { ...fixture, payments, paymentId: payment.id };
});

describe('PaymentsRepository.listByTeam — payer group', () => {
  it.effect("1. the linked member's group history contains the payer's payment on her fee", () =>
    Effect.gen(function* () {
      const { team, linked, outsider, payments, paymentId } = yield* seedPayerPaidLinkedFee;

      const mine = yield* payments.listByTeam(team.id, { payerGroupOf: Option.some(linked.id) });
      expect(mine.map((p) => p.id)).toContain(paymentId);

      const outsiders = yield* payments.listByTeam(team.id, {
        payerGroupOf: Option.some(outsider.id),
      });
      expect(outsiders).toEqual([]);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect("2. the treasurer's member filter matches the fee owner too", () =>
    Effect.gen(function* () {
      const { team, linked, payments, paymentId } = yield* seedPayerPaidLinkedFee;

      const rows = yield* payments.listByTeam(team.id, { memberId: Option.some(linked.id) });
      expect(rows.map((p) => p.id)).toContain(paymentId);
    }).pipe(Effect.provide(TestLayer)),
  );
});
