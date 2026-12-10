// Linked payer — `/finance` over the RPC (`.dev-loop/plan.md` Task 7 #3, #4; decisions D10, D11).
//
// `Finance/GetMyStatus` and `Finance/GetPaymentQr` are raw SQL inside the RPC handler, so they
// need a real database. Pattern: `UpcomingEventsLock.test.ts` (`RpcTest` + the live RPC layer
// over real repositories).
//
//   3. Called as the LINKED member: the one QR uses the PAYER's VS and the group total net of the
//      PAYER's credit (800 - 100 = 7.00 CZK); `payer_name` is the payer; every row carries
//      `member_name`.
//   4. The per-fee QR is refused for a fee whose owner is in a group (P pays for L), and still
//      works for an outsider.
//
// TDD: fails until Task 7 lands (group rows, root VS / credit, `payer_name`, the `in_group` gate).
// The integration suite is SERIAL — run this file on its own.

import { it } from '@effect/vitest';
import type { Discord, FeeAssignment, FinanceRpcModels } from '@sideline/domain';
import { FinanceRpcGroup } from '@sideline/domain';
import { Effect, Exit, Layer } from 'effect';
import { RpcTest } from 'effect/unstable/rpc';
import { beforeEach, describe, expect } from 'vitest';
import { BankSyncConfigRepository } from '~/repositories/BankSyncConfigRepository.js';
import { BankTokenExpiryEventsRepository } from '~/repositories/BankTokenExpiryEventsRepository.js';
import { FeesRepository } from '~/repositories/FeesRepository.js';
import { FinanceOverviewRepository } from '~/repositories/FinanceOverviewRepository.js';
import { PaymentReminderSyncEventsRepository } from '~/repositories/PaymentReminderSyncEventsRepository.js';
import { PaymentRemindersSentRepository } from '~/repositories/PaymentRemindersSentRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { FinanceRpcLive } from '~/rpc/finance/index.js';
import { enableBankSync, giveCredit, seedPayerGroup } from '../bankSyncFixtures.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const Repositories = Layer.mergeAll(
  TeamsRepository.Default,
  UsersRepository.Default,
  TeamMembersRepository.Default,
  FinanceOverviewRepository.Default,
  PaymentReminderSyncEventsRepository.Default,
  PaymentRemindersSentRepository.Default,
  BankTokenExpiryEventsRepository.Default,
  BankSyncConfigRepository.Default,
  FeesRepository.Default,
);

const FixtureLayer = Repositories.pipe(Layer.provideMerge(TestPgClient));

const RpcLayer = FinanceRpcLive.pipe(Layer.provide(Repositories), Layer.provideMerge(TestPgClient));

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

const callRpc = <A>(name: string, payload: unknown) =>
  Effect.scoped(
    (RpcTest.makeClient(FinanceRpcGroup.FinanceRpcGroup) as Effect.Effect<any, never, any>).pipe(
      Effect.flatMap((rpc: any) => rpc[name](payload) as Effect.Effect<A, unknown, never>),
      Effect.exit,
    ),
  ).pipe(Effect.provide(RpcLayer));

/** Assertion message: the cause on failure, never the (large) PNG payload on success. */
const describeExit = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit) ? 'Success' : String(exit);

describe('Finance RPC — payer group', () => {
  it.effect("3. the linked member's QR uses the payer's VS, net of the payer's credit", () =>
    Effect.gen(function* () {
      const { team, treasurerId, payer, linkedUser } = yield* seedPayerGroup();
      yield* enableBankSync(team.id, treasurerId);
      yield* giveCredit(payer.id, treasurerId, 100);

      const exit = yield* callRpc<FinanceRpcModels.GetMyStatusResult>('Finance/GetMyStatus', {
        guild_id: team.guild_id as Discord.Snowflake,
        discord_user_id: linkedUser.discord_id as Discord.Snowflake,
      });

      expect(Exit.isSuccess(exit), describeExit(exit)).toBe(true);
      if (!Exit.isSuccess(exit)) return;
      const result = exit.value;
      expect(result.qr?.spayd).toContain('X-VS:111');
      expect(result.qr?.spayd).toContain('AM:7.00');
      expect(result.payer_name).toBe('pg-payer');
      const names = result.groups.flatMap((g) => g.assignments.map((a) => a.member_name)).sort();
      expect(names).toEqual(['pg-linked', 'pg-payer']);
    }).pipe(Effect.provide(FixtureLayer)),
  );

  it.effect('4. the per-fee QR is refused inside a group, and still served outside it', () =>
    Effect.gen(function* () {
      const { team, treasurerId, payerFee, outsiderFee } = yield* seedPayerGroup();
      yield* enableBankSync(team.id, treasurerId);

      const inGroup = yield* callRpc('Finance/GetPaymentQr', {
        assignment_id: payerFee.assignment.id as FeeAssignment.FeeAssignmentId,
      });
      expect(Exit.isFailure(inGroup), describeExit(inGroup)).toBe(true);
      expect(JSON.stringify(inGroup)).toContain('FinanceQrUnavailable');

      const outside = yield* callRpc('Finance/GetPaymentQr', {
        assignment_id: outsiderFee.assignment.id as FeeAssignment.FeeAssignmentId,
      });
      expect(Exit.isSuccess(outside), describeExit(outside)).toBe(true);
    }).pipe(Effect.provide(FixtureLayer)),
  );
});
