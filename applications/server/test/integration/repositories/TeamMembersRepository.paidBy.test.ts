// Linked payer — Task 1 (the DB CHECK) and Task 3 (`TeamMembersRepository.setPaidBy` +
// `loadPayerGroup`). `.dev-loop/plan.md` § Test Specification, Task 1 #1 and Task 3 #2-#7.
//
// TDD: written BEFORE `setPaidBy` and `~/repositories/payerGroup.ts` exist. Until they land, this
// file does not compile (missing `setPaidBy` on the repository, missing `payerGroup.js` module).
// Case 1 only needs the migration (1795330000) and passes on its own.

import { describe, expect, it } from '@effect/vitest';
import type { TeamMember } from '@sideline/domain';
import { Effect, Layer, Option } from 'effect';
import { SqlClient } from 'effect/unstable/sql';
import { beforeEach } from 'vitest';
import { FeesRepository } from '~/repositories/FeesRepository.js';
import { loadPayerGroup } from '~/repositories/payerGroup.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import {
  createTeam,
  createTeamMember,
  createUser,
  linkPayer,
  nextDiscordId,
  seedPayerGroup,
} from '../bankSyncFixtures.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const TestLayer = Layer.mergeAll(
  TeamMembersRepository.Default,
  TeamsRepository.Default,
  UsersRepository.Default,
  FeesRepository.Default,
).pipe(Layer.provideMerge(TestPgClient));

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

const setPaidBy = (
  teamId: Parameters<typeof createTeamMember>[0],
  memberId: TeamMember.TeamMemberId,
  payerId: Option.Option<TeamMember.TeamMemberId>,
) =>
  TeamMembersRepository.asEffect().pipe(
    Effect.flatMap((r) => r.setPaidBy(teamId, memberId, payerId)),
  );

/** The failure, as `InvalidPayer.reason` or the error tag. */
const failureOf = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.flip(effect).pipe(
    Effect.map((e) => ('reason' in e ? (e as { reason: string }).reason : e._tag)),
  );

const groupOf = (memberId: TeamMember.TeamMemberId) =>
  SqlClient.SqlClient.asEffect().pipe(Effect.flatMap((sql) => loadPayerGroup(sql, memberId)));

describe('team_members.paid_by_member_id — DB rules (Task 1)', () => {
  it.effect('1. a self-link is rejected by the CHECK constraint', () =>
    Effect.gen(function* () {
      const { payer } = yield* seedPayerGroup({ link: false });
      const sql = yield* SqlClient.SqlClient;
      const error = yield* Effect.flip(
        sql`UPDATE team_members SET paid_by_member_id = id WHERE id = ${payer.id}`,
      );
      expect(error._tag).toBe('SqlError');
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect(
    '1b. a cross-team link is rejected by the composite FK; deleting the payer nulls only the link',
    () =>
      Effect.gen(function* () {
        const { team, payer, linked } = yield* seedPayerGroup({ link: false });
        const sql = yield* SqlClient.SqlClient;

        const otherOwner = yield* createUser('pg-other-owner');
        const otherTeam = yield* createTeam(nextDiscordId(), otherOwner.id, 'Other Team');
        const foreignUser = yield* createUser('pg-foreign');
        const foreign = yield* createTeamMember(otherTeam.id, foreignUser.id);

        const error = yield* Effect.flip(
          sql`UPDATE team_members SET paid_by_member_id = ${foreign.id} WHERE id = ${linked.id}`,
        );
        expect(error._tag).toBe('SqlError');

        yield* linkPayer(linked.id, payer.id);
        yield* sql`DELETE FROM fee_assignments WHERE team_member_id = ${payer.id}`;
        yield* sql`DELETE FROM team_members WHERE id = ${payer.id}`;
        const rows = yield* sql<{ team_id: string; paid_by_member_id: string | null }>`
        SELECT team_id::text, paid_by_member_id::text FROM team_members WHERE id = ${linked.id}
      `;
        expect(rows).toEqual([{ team_id: team.id, paid_by_member_id: null }]);
      }).pipe(Effect.provide(TestLayer)),
  );
});

describe('TeamMembersRepository.setPaidBy (Task 3)', () => {
  it.effect('2. set and clear — loadPayerGroup reflects both sides', () =>
    Effect.gen(function* () {
      const { team, payer, linked } = yield* seedPayerGroup({ link: false });

      yield* setPaidBy(team.id, linked.id, Option.some(payer.id));
      const linkedView = yield* groupOf(linked.id);
      const payerView = yield* groupOf(payer.id);
      expect(linkedView.payer?.memberId).toBe(payer.id);
      expect(linkedView.rootId).toBe(payer.id);
      expect(payerView.paysFor.map((m) => m.memberId)).toEqual([linked.id]);
      expect(payerView.payer).toBeNull();

      yield* setPaidBy(team.id, linked.id, Option.none());
      const linkedAfter = yield* groupOf(linked.id);
      const payerAfter = yield* groupOf(payer.id);
      expect(linkedAfter.payer).toBeNull();
      expect(linkedAfter.rootId).toBe(linked.id);
      expect(payerAfter.paysFor).toEqual([]);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('3. self → InvalidPayer(self)', () =>
    Effect.gen(function* () {
      const { team, linked } = yield* seedPayerGroup({ link: false });
      expect(yield* failureOf(setPaidBy(team.id, linked.id, Option.some(linked.id)))).toBe('self');
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('4. a payer in another team, or inactive → InvalidPayer(payer_not_found)', () =>
    Effect.gen(function* () {
      const { team, linked, outsider } = yield* seedPayerGroup({ link: false });
      const sql = yield* SqlClient.SqlClient;

      const otherOwner = yield* createUser('pg-other-owner');
      const otherTeam = yield* createTeam(nextDiscordId(), otherOwner.id, 'Other Team');
      const foreignUser = yield* createUser('pg-foreign');
      const foreign = yield* createTeamMember(otherTeam.id, foreignUser.id);

      yield* sql`UPDATE team_members SET active = false WHERE id = ${outsider.id}`;

      for (const payerId of [foreign.id, outsider.id]) {
        expect(yield* failureOf(setPaidBy(team.id, linked.id, Option.some(payerId)))).toBe(
          'payer_not_found',
        );
      }
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('5. chain — a payer that has a payer → InvalidPayer(payer_has_payer)', () =>
    Effect.gen(function* () {
      const { team, payer, linked, outsider } = yield* seedPayerGroup({ link: false });
      yield* linkPayer(linked.id, payer.id);
      expect(yield* failureOf(setPaidBy(team.id, outsider.id, Option.some(linked.id)))).toBe(
        'payer_has_payer',
      );
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('6. a payer cannot get a payer → InvalidPayer(member_is_payer)', () =>
    Effect.gen(function* () {
      const { team, payer, linked, outsider } = yield* seedPayerGroup({ link: false });
      yield* linkPayer(linked.id, payer.id);
      expect(yield* failureOf(setPaidBy(team.id, payer.id, Option.some(outsider.id)))).toBe(
        'member_is_payer',
      );
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('7. an inactive or foreign target → FinanceMemberNotFound', () =>
    Effect.gen(function* () {
      const { team, payer, linked } = yield* seedPayerGroup({ link: false });
      const sql = yield* SqlClient.SqlClient;

      const otherOwner = yield* createUser('pg-other-owner');
      const otherTeam = yield* createTeam(nextDiscordId(), otherOwner.id, 'Other Team');
      const foreignUser = yield* createUser('pg-foreign');
      const foreign = yield* createTeamMember(otherTeam.id, foreignUser.id);

      yield* sql`UPDATE team_members SET active = false WHERE id = ${linked.id}`;

      for (const memberId of [linked.id, foreign.id]) {
        expect(yield* failureOf(setPaidBy(team.id, memberId, Option.some(payer.id)))).toBe(
          'FinanceMemberNotFound',
        );
      }
    }).pipe(Effect.provide(TestLayer)),
  );
});
