// Linked payer — the chain race (`.dev-loop/plan.md` D7, Task 3 #10). FAILING-FIRST.
//
// The rule "depth 1" (a payer never has a payer) is a team-wide read-then-write check, so only
// the per-team advisory lock in `TeamMembersRepository.setPaidBy` keeps two concurrent calls from
// building a chain:
//
//   connection 2: setPaidBy(T, P, Some(O))   — P gets a payer; transaction held OPEN
//   connection 1: setPaidBy(T, L, Some(P))   — L picks P as payer
//
// Without the lock, connection 1 reads P.paid_by_member_id IS NULL (connection 2 has not
// committed), passes validation, writes L → P, and commits: L → P → O, a chain of depth 2. The two
// UPDATEs touch different rows, so no row lock serialises them. With the lock, connection 1 waits
// for connection 2 to commit, then its validation read sees P → O and fails `payer_has_payer`.
//
// HOW TO PROVE THIS TEST CAN FAIL: delete the `SELECT pg_advisory_xact_lock(hashtext(teamId))`
// line in `setPaidBy`, rebuild, and run this file alone. Connection 1 succeeds, the chain count is
// 1, and the test goes RED. Restore the line → GREEN. (Do this once when the task lands, and
// record the result in the PR.)
//
// Hygiene as `MemberCreditsConcurrency.test.ts`: the integration suite is serial
// (`fileParallelism: false`), so a hung transaction stalls the next file's `cleanDatabase`. The
// held transaction sets `lock_timeout = '5s'`; `setPaidBy` sets its own. `Effect.scoped` ties the
// forked fibers and the second connection to this test's scope.
//
// TDD: does not compile until `TeamMembersRepository.setPaidBy` exists.

import { describe, expect, it } from '@effect/vitest';
import { Deferred, Effect, Fiber, Layer, Option } from 'effect';
import * as TestClock from 'effect/testing/TestClock';
import { SqlClient } from 'effect/unstable/sql';
import { beforeEach } from 'vitest';
import { FeesRepository } from '~/repositories/FeesRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { seedPayerGroup } from './bankSyncFixtures.js';
import { cleanDatabase, secondTestPgClient, TestPgClient } from './helpers.js';

const TestLayer = Layer.mergeAll(
  TeamMembersRepository.Default,
  TeamsRepository.Default,
  UsersRepository.Default,
  FeesRepository.Default,
).pipe(Layer.provideMerge(TestPgClient));

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

describe('setPaidBy — the chain race is serialised by the per-team advisory lock', () => {
  it.effect('10. a concurrent link to a member who is just getting a payer fails, no chain', () =>
    Effect.scoped(
      TestClock.withLive(
        Effect.gen(function* () {
          const { team, payer, linked, outsider } = yield* seedPayerGroup({ link: false });
          const repo1 = yield* TeamMembersRepository.asEffect();

          const sql2 = yield* secondTestPgClient;
          const repo2 = yield* TeamMembersRepository.asEffect().pipe(
            Effect.provide(TeamMembersRepository.Default),
            Effect.provideService(SqlClient.SqlClient, sql2),
          );

          const reached = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();

          // Connection 2: P → O inside an outer transaction that stays open (and keeps the
          // advisory lock) until `release`.
          const fiber2 = yield* Effect.forkChild(
            Effect.result(
              sql2.withTransaction(
                sql2`SET LOCAL lock_timeout = '5s'`.pipe(
                  Effect.andThen(repo2.setPaidBy(team.id, payer.id, Option.some(outsider.id))),
                  Effect.andThen(Deferred.succeed(reached, undefined)),
                  Effect.andThen(Deferred.await(release)),
                ),
              ),
            ),
          );
          yield* Deferred.await(reached);

          // Connection 1: L → P while connection 2 has not committed.
          const fiber1 = yield* Effect.forkChild(
            Effect.result(repo1.setPaidBy(team.id, linked.id, Option.some(payer.id))),
          );
          yield* Effect.sleep('200 millis');
          yield* Deferred.succeed(release, undefined);

          const result2 = yield* Fiber.join(fiber2);
          const result1 = yield* Fiber.join(fiber1);

          expect(result2._tag).toBe('Success');
          expect(result1._tag).toBe('Failure');
          if (result1._tag === 'Failure') {
            const failure = (result1 as { failure: { _tag: string; reason?: string } }).failure;
            expect(failure._tag).toBe('InvalidPayer');
            expect(failure.reason).toBe('payer_has_payer');
          }

          const sql = yield* SqlClient.SqlClient;
          const chains = yield* sql<{ count: string }>`
            SELECT count(*)::text AS count
              FROM team_members a
              JOIN team_members b ON b.id = a.paid_by_member_id
             WHERE b.paid_by_member_id IS NOT NULL
          `;
          expect(Number(chains[0]?.count)).toBe(0);
        }),
      ),
    ).pipe(Effect.provide(TestLayer)),
  );
});
