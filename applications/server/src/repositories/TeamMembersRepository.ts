import { Discord, FinanceApi, Role, Team, TeamMember, User } from '@sideline/domain';
import { LogicError, Schemas, SqlErrors } from '@sideline/effect-lib';
import { Data, Effect, Layer, Option, pipe, Schema, ServiceMap } from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { catchSqlErrors } from '~/repositories/catchSqlErrors.js';
import {
  effectivePermissionsAgg,
  effectiveRoleNamesAgg,
  effectiveRolesAggLateral,
  effectiveRolesFrom,
  holdsDefaultRoleWhere,
} from '~/repositories/effectiveRoles.js';

export class MemberAlreadyExistsError extends Schema.TaggedErrorClass<MemberAlreadyExistsError>()(
  'MemberAlreadyExistsError',
  {},
) {}

/** D3 — the leading-zero-stripped variable symbol is already taken by another member of this
 * team (`uq_team_members_team_variable_symbol`). Carries the current holder so `api/roster.ts`
 * can map this into `Roster.VariableSymbolTaken` for the client. */
export class VariableSymbolConflict extends Data.TaggedError('VariableSymbolConflict')<{
  readonly holderMemberId: TeamMember.TeamMemberId;
  readonly holderName: Option.Option<string>;
  /** The index deliberately has no `active` predicate: a departed member keeps their symbol so a
   * late transfer quoting it can never be attributed to whoever came after them. That makes
   * "taken by someone you don't recognise" a normal state, so the client says who left. */
  readonly holderActive: boolean;
}> {}

interface PaidByCheckRow {
  readonly member_active: boolean;
  readonly member_is_payer: boolean;
  readonly payer_ok: boolean;
  readonly payer_has_payer: boolean;
}

const VARIABLE_SYMBOL_UNIQUE_CONSTRAINT = 'uq_team_members_team_variable_symbol';

/** Internal-only marker caught immediately below and never observed by callers. */
class VsConflictMarker extends Data.TaggedError('VsConflictMarker')<{}> {}

/** Mirrors the partial unique index's own expression: `NULLIF(ltrim(vs, '0'), '')`. */
const normalizeVariableSymbol = (vs: Option.Option<string>): Option.Option<string> =>
  Option.flatMap(vs, (v) => {
    const stripped = v.replace(/^0+/, '');
    return stripped === '' ? Option.none() : Option.some(stripped);
  });

const MembershipQuery = Schema.Struct({
  team_id: Schema.String,
  user_id: Schema.String,
  include_inactive: Schema.Boolean,
});

const MembershipByDiscordQuery = Schema.Struct({
  team_id: Team.TeamId,
  discord_id: Discord.Snowflake,
});

const RosterMemberQuery = Schema.Struct({
  team_id: Schema.String,
  member_id: Schema.String,
  include_inactive: Schema.Boolean,
});

const FindRosterQuery = Schema.Struct({
  team_id: Schema.String,
  include_inactive: Schema.Boolean,
});

const DeactivateMemberQuery = Schema.Struct({
  team_id: Schema.String,
  member_id: Schema.String,
});

const MemberRoleInput = Schema.Struct({
  team_member_id: Schema.String,
  role_id: Schema.String,
});

export interface EventPreferencesChange {
  readonly showAttendeeList?: boolean | undefined;
  readonly rsvpDmsTraining?: boolean | undefined;
  readonly rsvpDmsTournament?: boolean | undefined;
  readonly rsvpDmsOther?: boolean | undefined;
  readonly personalChannelsSplit?: boolean | undefined;
}

export class MembershipWithRole extends Schema.Class<MembershipWithRole>('MembershipWithRole')({
  id: TeamMember.TeamMemberId,
  team_id: Team.TeamId,
  user_id: User.UserId,
  active: Schema.Boolean,
  role_names: Schemas.ArrayFromSplitString(),
  permissions: pipe(Schemas.ArrayFromSplitString(), Schema.decodeTo(Schema.Array(Role.Permission))),
  // Task 3 (`.work-plans/discord-full-onboarding.md`) — the profile-completeness gate
  // (`~/utils/requireCompleteProfile.ts`) reads both off this SELECT so gated writers add no
  // extra query. `require_complete_profile` comes from a `LEFT JOIN team_settings`; a team with
  // no `team_settings` row decodes as `None`, which the helper treats as "off".
  is_profile_complete: Schema.Boolean,
  require_complete_profile: Schema.OptionFromNullOr(Schema.Boolean),
}) {}

// PR-9 / CC-15: what `auth.myTeams` needs to derive `Auth.UserTeam.discordJoined` (the tri-state
// gate) — `findByUser`'s own result shape, since `MembershipWithRole` is shared by two other
// queries (`findMembershipByIds`, `findMembershipByDiscordAndTeam`) that have no need for either
// column and whose SQL was left untouched. `members_backfilled_at` is read off `bot_guilds` via
// the team's `guild_id` (`None` when the team has no guild linked at all — also `'unknown'`).
export class MembershipWithDiscordState extends Schema.Class<MembershipWithDiscordState>(
  'MembershipWithDiscordState',
)({
  id: TeamMember.TeamMemberId,
  team_id: Team.TeamId,
  user_id: User.UserId,
  active: Schema.Boolean,
  role_names: Schemas.ArrayFromSplitString(),
  permissions: pipe(Schemas.ArrayFromSplitString(), Schema.decodeTo(Schema.Array(Role.Permission))),
  discord_joined_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromDate),
  members_backfilled_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromDate),
}) {}

// One row of `effectiveRolesAggLateral`'s `effective_roles` jsonb array — see
// `effectiveRoles.ts`'s header.
// node-pg parses `jsonb` columns into plain JS values automatically, so this decodes
// the aggregate directly with no JSON string parsing (same precedent as
// `DashboardLayoutsRepository.ts`).
export class RosterEffectiveRoleRow extends Schema.Class<RosterEffectiveRoleRow>(
  'RosterEffectiveRoleRow',
)({
  role_id: Role.RoleId,
  name: Schema.String,
  is_built_in: Schema.Boolean,
  source: Schema.Literals(['direct', 'inherited', 'both']),
  group_names: Schema.Array(Schema.String),
}) {}

/**
 * The `group_names` source for `RosterEntry`. EVERY query decoding `RosterEntry` must splice
 * this in — `RostersRepository.findMemberEntries` as well as the two in this file — because the
 * column is required, and because `api/roster.ts` maps all three through `toRosterPlayer`.
 * Shared rather than copied for the same reason `effectiveRolesFrom` is: a second hand-written
 * copy is a second thing to get wrong. Requires the `team_members` row to be aliased `tm`.
 *
 * A SEPARATE lateral from `effectiveRolesAggLateral`, not a fourth aggregate inside it: direct
 * group membership is a plain join over `group_members`, while the effective-roles walk is the
 * recursive ancestor expression. Folding it in would make all ten of that fragment's call sites
 * pay for a column only the roster display needs.
 */
export const rosterGroupNamesLateral = `
      LEFT JOIN LATERAL (
        SELECT COALESCE(array_agg(g.name ORDER BY g.name), '{}') AS group_names
        FROM group_members gm
        JOIN groups g ON g.id = gm.group_id AND g.is_archived = false
        WHERE gm.team_member_id = tm.id
      ) grp ON true`;

export class RosterEntry extends Schema.Class<RosterEntry>('RosterEntry')({
  member_id: TeamMember.TeamMemberId,
  user_id: User.UserId,
  discord_id: Discord.Snowflake,
  role_names: Schemas.ArrayFromSplitString(),
  permissions: pipe(Schemas.ArrayFromSplitString(), Schema.decodeTo(Schema.Array(Role.Permission))),
  // `withConstructorDefault` (not `withDecodingDefaultKey`) — the real SQL row always
  // carries this column (the aggregate COALESCEs to `'[]'::jsonb`), so decode
  // never needs a default; the default exists purely so hand-built test fixtures that
  // predate this field (`new RosterEntry({...})`) keep constructing without it.
  effective_roles: Schema.Array(RosterEffectiveRoleRow).pipe(
    Schema.withConstructorDefault(() => Option.some([])),
  ),
  // Direct group membership, name-sorted, archived groups excluded. NOT derivable from
  // `effective_roles[].group_names`, which only names the groups that GRANT a role -- a member
  // of a role-less group appears here and nowhere there. `withConstructorDefault` for the same
  // reason as `effective_roles` above: the SQL row always has the column (the aggregate
  // COALESCEs), the default only keeps hand-built test fixtures constructing.
  group_names: Schema.Array(Schema.String).pipe(
    Schema.withConstructorDefault(() => Option.some([])),
  ),
  name: Schema.OptionFromNullOr(Schema.String),
  birth_date: Schema.OptionFromNullOr(Schema.String),
  gender: Schema.OptionFromNullOr(User.Gender),
  jersey_number: Schema.OptionFromNullOr(Schema.Number),
  // D3 / T2 — the member's Fio variable symbol. `withConstructorDefault` (not required), so
  // hand-built `new RosterEntry({...})` fixtures elsewhere in this test suite that predate this
  // field keep constructing without it (mirrors `effective_roles`'s own default above).
  variable_symbol: Schema.OptionFromNullOr(Schema.String).pipe(
    Schema.withConstructorDefault(() => Option.some(Option.none())),
  ),
  username: Schema.String,
  avatar: Schema.OptionFromNullOr(Schema.String),
  discord_nickname: Schema.OptionFromNullOr(Schema.String),
  discord_display_name: Schema.OptionFromNullOr(Schema.String),
  joined_at: Schema.String,
  active: Schema.Boolean,
}) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const addMemberQuery = SqlSchema.findOne({
    Request: TeamMember.TeamMember.insert,
    Result: TeamMember.TeamMember,
    execute: (input) => sql`
      INSERT INTO team_members (team_id, user_id, active)
      VALUES (${input.team_id}, ${input.user_id}, ${input.active})
      RETURNING *
    `,
  });

  // `team_settings.auto_assign_variable_symbols`. Read with a LEFT JOIN from `teams` so a team
  // that has never written a settings row still answers `false` rather than no row at all.
  const autoAssignVariableSymbolsEnabledQuery = SqlSchema.findOne({
    Request: Team.TeamId,
    Result: Schema.Struct({ enabled: Schema.Boolean }),
    execute: (teamId) => sql`
      SELECT COALESCE(ts.auto_assign_variable_symbols, false) AS enabled
      FROM teams t
      LEFT JOIN team_settings ts ON ts.team_id = t.id
      WHERE t.id = ${teamId}
    `,
  });

  // Picks the lowest free `{year}{seq3}` and writes it in ONE statement, so there is no
  // read-then-write gap to lose inside a single connection. The NOT EXISTS compares through the
  // same `NULLIF(ltrim(...,'0'),'')` the unique index uses — raw string equality would hand out
  // `2026001` to a team that already has `02026001`.
  //
  // `lpad(s::text, 3, '0')` reproduces `String(seq).padStart(3, '0')` exactly, including rolling
  // to four digits past 999, so on-join symbols and the bulk dialog's suggestions stay the same
  // scheme.
  //
  // `tm.variable_symbol IS NULL` makes this a no-op for a member who already has one.
  //
  // ponytail: the candidate scan is a 9999-row generate_series per assignment. Fine for club
  // rosters; if a team ever outgrows that, carry a per-team counter instead of rescanning.
  const autoAssignVariableSymbolQuery = SqlSchema.void({
    Request: Schema.Struct({
      member_id: TeamMember.TeamMemberId,
      team_id: Team.TeamId,
      year: Schema.String,
    }),
    execute: (input) => sql`
      UPDATE team_members tm
      SET variable_symbol = candidate.vs
      FROM (
        SELECT ${input.year} || lpad(s::text, 3, '0') AS vs
        FROM generate_series(1, 9999) s
        WHERE NOT EXISTS (
          SELECT 1 FROM team_members other
          WHERE other.team_id = ${input.team_id}
            AND other.variable_symbol IS NOT NULL
            AND NULLIF(ltrim(other.variable_symbol, '0'), '')
                = NULLIF(ltrim(${input.year} || lpad(s::text, 3, '0'), '0'), '')
        )
        ORDER BY s
        LIMIT 1
      ) candidate
      WHERE tm.id = ${input.member_id}
        AND tm.variable_symbol IS NULL
    `,
  });

  /**
   * Hands the new member the next free variable symbol, if the team asked for that. Called from
   * `addMember` rather than from the four join paths (invite accept, Discord auto-join, guild
   * registration, new-team provisioning) so none of them can drift.
   *
   * Two things this must never do:
   *
   * - **Fail the join.** A member who joined without a symbol is a treasurer's five-second fix;
   *   a member who could not join at all is not. Every failure is logged and swallowed.
   * - **Poison the caller's transaction.** `provisionNewTeam` and the invite path call
   *   `addMember` inside `sql.withTransaction`, and two people joining at once can race onto the
   *   same candidate — the unique index rejects the loser and Postgres aborts the whole
   *   transaction with it. The savepoint confines that to this statement so the retry, and the
   *   join itself, survive. Same mechanism as `setVariableSymbol`.
   */
  const autoAssignVariableSymbol = (teamId: Team.TeamId, memberId: TeamMember.TeamMemberId) =>
    autoAssignVariableSymbolsEnabledQuery(teamId).pipe(
      Effect.flatMap((row) =>
        row.enabled
          ? sql
              .withTransaction(
                autoAssignVariableSymbolQuery({
                  member_id: memberId,
                  team_id: teamId,
                  year: String(new Date().getFullYear()),
                }),
              )
              // Only the race loses here, and only to another member taking the candidate — so
              // the retry recomputes against a roster that now includes them.
              .pipe(Effect.retry({ times: 3 }))
          : Effect.void,
      ),
      Effect.catchCause((cause) =>
        Effect.logWarning('Auto-assigning a variable symbol on join failed', {
          teamId,
          memberId,
          cause,
        }),
      ),
    );

  const addMember = (input: typeof TeamMember.TeamMember.insert.Type) =>
    addMemberQuery(input).pipe(
      SqlErrors.catchUniqueViolation(() => new MemberAlreadyExistsError()),
      catchSqlErrors,
      Effect.tap((member) => autoAssignVariableSymbol(member.team_id, member.id)),
    );

  const assignRoleToMemberQuery = SqlSchema.void({
    Request: MemberRoleInput,
    execute: (input) => sql`
      INSERT INTO member_roles (team_member_id, role_id)
      VALUES (${input.team_member_id}, ${input.role_id})
      ON CONFLICT DO NOTHING
    `,
  });

  const unassignRoleFromMemberQuery = SqlSchema.void({
    Request: MemberRoleInput,
    execute: (input) => sql`
      DELETE FROM member_roles
      WHERE team_member_id = ${input.team_member_id} AND role_id = ${input.role_id}
    `,
  });

  const findMembershipQuery = SqlSchema.findOneOption({
    Request: MembershipQuery,
    Result: MembershipWithRole,
    execute: (input) =>
      sql`SELECT tm.id, tm.team_id, tm.user_id, tm.active, u.is_profile_complete,
                   ts.require_complete_profile,
                   ${sql.unsafe(effectiveRoleNamesAgg('tm'))} AS role_names,
                   ${sql.unsafe(effectivePermissionsAgg('tm'))} AS permissions
            FROM team_members tm
            JOIN users u ON u.id = tm.user_id
            LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
            WHERE tm.team_id = ${input.team_id}
              AND tm.user_id = ${input.user_id}
              AND (${input.include_inactive} OR tm.active = true)`,
  });

  const findMembershipByDiscordQuery = SqlSchema.findOneOption({
    Request: MembershipByDiscordQuery,
    Result: MembershipWithRole,
    execute: (input) =>
      sql`SELECT tm.id, tm.team_id, tm.user_id, tm.active, u.is_profile_complete,
                   ts.require_complete_profile,
                   ${sql.unsafe(effectiveRoleNamesAgg('tm'))} AS role_names,
                   ${sql.unsafe(effectivePermissionsAgg('tm'))} AS permissions
            FROM team_members tm
            JOIN users u ON u.id = tm.user_id
            LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
            WHERE tm.team_id = ${input.team_id}
              AND u.discord_id = ${input.discord_id}
              AND tm.active = true`,
  });

  const findByTeamQuery = SqlSchema.findAll({
    Request: Schema.String,
    Result: TeamMember.TeamMember,
    execute: (teamId) =>
      sql`SELECT * FROM team_members WHERE team_id = ${teamId} AND active = true`,
  });

  const findByTeam = (teamId: string) => findByTeamQuery(teamId).pipe(catchSqlErrors);

  const TeamMemberWithNameRow = Schema.Struct({
    member_id: TeamMember.TeamMemberId,
    name: Schema.OptionFromNullOr(Schema.String),
    discord_nickname: Schema.OptionFromNullOr(Schema.String),
    discord_display_name: Schema.OptionFromNullOr(Schema.String),
    username: Schema.String,
  });

  const findTeamMembersWithNamesQuery = SqlSchema.findAll({
    Request: Schema.String,
    Result: TeamMemberWithNameRow,
    execute: (teamId) => sql`
      SELECT tm.id AS member_id, u.name, u.discord_nickname, u.discord_display_name, u.username
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ${teamId} AND tm.active = true
    `,
  });

  const findTeamMembersWithNames = (teamId: string) =>
    findTeamMembersWithNamesQuery(teamId).pipe(catchSqlErrors);

  const EffectiveRoleRow = Schema.Struct({
    role_id: Role.RoleId,
    role_name: Schema.String,
  });

  // Built directly on `effectiveRolesFrom` (see that file's header) — the same shared
  // fragment `findMembershipQuery`'s `role_names`/`permissions` aggregates use, just
  // projected as one (role_id, role_name) row per effective role instead of a
  // string_agg. This used to be a hand-rolled ancestor walk with none of the fragment's
  // `is_archived` / `team_id` / depth-guard filters — that divergence is exactly what let
  // an archived group keep granting a role here after the roster and the "still held?"
  // guard in `api/role.ts`'s `unassignRole` (both on the fragment) had already revoked
  // it. Used by `unassignRole`'s post-delete re-check.
  const findEffectiveRoleIdsForMemberQuery = SqlSchema.findAll({
    Request: Schema.String,
    Result: EffectiveRoleRow,
    execute: (teamMemberId) => sql`
      SELECT er.role_id AS role_id, er.name AS role_name
      FROM team_members tm
      JOIN LATERAL ${sql.unsafe(effectiveRolesFrom('tm'))} er ON true
      WHERE tm.id = ${teamMemberId}
    `,
  });

  const findEffectiveRoleIdsForMember = (teamMemberId: TeamMember.TeamMemberId) =>
    findEffectiveRoleIdsForMemberQuery(teamMemberId).pipe(catchSqlErrors);

  const findByUserQuery = SqlSchema.findAll({
    Request: Schema.String,
    Result: MembershipWithDiscordState,
    execute: (userId) =>
      sql`SELECT tm.id, tm.team_id, tm.user_id, tm.active, tm.discord_joined_at,
                   bg.members_backfilled_at,
                   ${sql.unsafe(effectiveRoleNamesAgg('tm'))} AS role_names,
                   ${sql.unsafe(effectivePermissionsAgg('tm'))} AS permissions
            FROM team_members tm
            LEFT JOIN teams t ON t.id = tm.team_id
            LEFT JOIN bot_guilds bg ON bg.guild_id = t.guild_id
            WHERE tm.user_id = ${userId} AND tm.active = true`,
  });

  const findByUser = (userId: string) => findByUserQuery(userId).pipe(catchSqlErrors);

  // `effectiveRolesAggLateral` (see `effectiveRoles.ts`'s header) evaluates the
  // recursive ancestor walk ONCE per roster row via a single `LEFT JOIN LATERAL`,
  // instead of splicing its three aggregates (`role_names` / `permissions` /
  // `effective_roles`) as separate correlated scalar subqueries (each its own
  // `WITH RECURSIVE` materialization) for the same `tm` row.

  const findRosterByTeamQuery = SqlSchema.findAll({
    Request: FindRosterQuery,
    Result: RosterEntry,
    execute: ({ team_id: teamId, include_inactive: includeInactive }) => sql`
      SELECT tm.id as member_id, tm.user_id, u.discord_id,
             eff.role_names, eff.permissions, eff.effective_roles,
             grp.group_names,
             u.name, u.birth_date::text AS birth_date, u.gender, tm.jersey_number,
             tm.variable_symbol,
             u.username, u.avatar, u.discord_nickname, u.discord_display_name,
             to_char(tm.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS joined_at,
             tm.active AS active
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      ${sql.unsafe(effectiveRolesAggLateral('tm'))}
      ${sql.unsafe(rosterGroupNamesLateral)}
      WHERE tm.team_id = ${teamId} AND (${includeInactive} OR tm.active = true)
    `,
  });

  /**
   * `includeInactive` defaults to FALSE on purpose. Only the members PAGE (`listMembers`) asks
   * for departed members, so it can offer a "show all / only active" toggle. The other callers
   * must keep seeing active members only: `api/bank-sync.ts` would otherwise start suggesting
   * variable symbols held by members who have left (the regression PR 756 fixed), and the AI
   * read tools and player-rating endpoints would describe people who are no longer on the team.
   */
  const findRosterByTeam = (teamId: string, includeInactive = false) =>
    findRosterByTeamQuery({ team_id: teamId, include_inactive: includeInactive }).pipe(
      catchSqlErrors,
    );

  const findRosterMemberQuery = SqlSchema.findOneOption({
    Request: RosterMemberQuery,
    Result: RosterEntry,
    execute: (input) => sql`
      SELECT tm.id as member_id, tm.user_id, u.discord_id,
             eff.role_names, eff.permissions, eff.effective_roles,
             grp.group_names,
             u.name, u.birth_date::text AS birth_date, u.gender, tm.jersey_number,
             tm.variable_symbol,
             u.username, u.avatar, u.discord_nickname, u.discord_display_name,
             to_char(tm.joined_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS joined_at,
             tm.active AS active
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      ${sql.unsafe(effectiveRolesAggLateral('tm'))}
      ${sql.unsafe(rosterGroupNamesLateral)}
      WHERE tm.team_id = ${input.team_id} AND tm.id = ${input.member_id}
        AND (${input.include_inactive} OR tm.active = true)
    `,
  });

  const deactivateMemberQuery = SqlSchema.findOne({
    Request: DeactivateMemberQuery,
    Result: TeamMember.TeamMember,
    execute: (input) => sql`
      UPDATE team_members SET active = false
      WHERE id = ${input.member_id} AND team_id = ${input.team_id}
      RETURNING *
    `,
  });

  const reactivateMemberQuery = SqlSchema.findOne({
    Request: Schema.Struct({ member_id: TeamMember.TeamMemberId }),
    Result: TeamMember.TeamMember,
    execute: (input) => sql`
      UPDATE team_members SET active = true
      WHERE id = ${input.member_id}
      RETURNING *
    `,
  });

  const updateJerseyNumberQuery = SqlSchema.void({
    Request: Schema.Struct({
      member_id: TeamMember.TeamMemberId,
      jersey_number: Schema.OptionFromNullOr(Schema.Number),
    }),
    execute: (input) => sql`
      UPDATE team_members SET jersey_number = ${input.jersey_number}
      WHERE id = ${input.member_id}
    `,
  });

  const updateVariableSymbolQuery = SqlSchema.void({
    Request: Schema.Struct({
      member_id: TeamMember.TeamMemberId,
      variable_symbol: Schema.OptionFromNullOr(Schema.String),
    }),
    execute: (input) => sql`
      UPDATE team_members SET variable_symbol = ${input.variable_symbol}
      WHERE id = ${input.member_id}
    `,
  });

  // Every variable symbol the unique index will reject, mirroring
  // `uq_team_members_team_variable_symbol` exactly — team-wide, normalised, and deliberately NOT
  // filtered on `active`. A departed member keeps their symbol (see `VariableSymbolConflict`), so
  // anything that PICKS a free number must see them. The roster cannot answer this: it is
  // `WHERE tm.active = true`, which is correct for a roster and wrong for "what is taken".
  const findTakenVariableSymbolsQuery = SqlSchema.findAll({
    Request: Team.TeamId,
    Result: Schema.Struct({ vs_norm: Schema.String }),
    execute: (teamId) => sql`
      SELECT NULLIF(ltrim(variable_symbol, '0'), '') AS vs_norm
      FROM team_members
      WHERE team_id = ${teamId}
        AND variable_symbol IS NOT NULL
        AND NULLIF(ltrim(variable_symbol, '0'), '') IS NOT NULL
    `,
  });

  const findTakenVariableSymbols = (teamId: Team.TeamId) =>
    findTakenVariableSymbolsQuery(teamId).pipe(
      Effect.map((rows) => rows.map((r) => r.vs_norm)),
      catchSqlErrors,
    );

  const findByTeamAndVariableSymbolQuery = SqlSchema.findOneOption({
    Request: Schema.Struct({ team_id: Team.TeamId, vs_norm: Schema.String }),
    Result: Schema.Struct({
      member_id: TeamMember.TeamMemberId,
      name: Schema.OptionFromNullOr(Schema.String),
      active: Schema.Boolean,
    }),
    execute: (input) => sql`
      SELECT tm.id AS member_id, tm.active,
             COALESCE(u.name, u.discord_display_name, u.discord_nickname, u.username) AS name
      FROM team_members tm
      JOIN users u ON u.id = tm.user_id
      WHERE tm.team_id = ${input.team_id}
        AND NULLIF(ltrim(tm.variable_symbol, '0'), '') = ${input.vs_norm}
    `,
  });

  // THE resolve expression. Five consumers: invite accept (`api/invite.ts`), `autoJoinTeams`
  // (`api/auth.ts`), Discord guild registration (`rpc/guild/index.ts`), and — so the UI can never
  // drift from the joiner — `api/role.ts`'s `listRoles` and `getRole`. Fix here, never in a caller,
  // and never hand-roll a second copy to answer "what is this team's default".
  //
  // The fallback is folded into the query, not the app: a team with no `is_default` row (never
  // configured one, or archived the one it had) still gets the built-in Player rather than a
  // role-less member. `is_default DESC` makes a configured default beat that fallback.
  //
  // Shares `holdsDefaultRoleWhere` with the two RSVP-eligibility queries — see that fragment's
  // header for why they must not drift. This query PICKS ONE by priority; those two test SET
  // MEMBERSHIP over the union. Same predicate, different consumption.
  //
  // `name` is returned because the invite / auto-join responses echo the role actually assigned.
  const findDefaultRoleQuery = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Schema.Struct({ id: Role.RoleId, name: Schema.String }),
    execute: (teamId) => sql`
      SELECT r.id, r.name
      FROM roles r
      WHERE r.team_id = ${teamId}
        AND r.is_archived = false
        AND ${sql.unsafe(holdsDefaultRoleWhere('r'))}
      ORDER BY r.is_default DESC
      LIMIT 1
    `,
  });

  const findByIdQuery = SqlSchema.findOneOption({
    Request: TeamMember.TeamMemberId,
    Result: TeamMember.TeamMember,
    execute: (id) => sql`SELECT * FROM team_members WHERE id = ${id}`,
  });

  const findById = (id: TeamMember.TeamMemberId) => findByIdQuery(id).pipe(catchSqlErrors);

  const findMembershipByIds = (
    teamId: Team.TeamId,
    userId: User.UserId,
    options?: { includeInactive?: boolean },
  ) =>
    findMembershipQuery({
      team_id: teamId,
      user_id: userId,
      include_inactive: options?.includeInactive === true,
    }).pipe(catchSqlErrors);

  const findMembershipByDiscordAndTeam = (discordId: Discord.Snowflake, teamId: Team.TeamId) =>
    findMembershipByDiscordQuery({
      team_id: teamId,
      discord_id: discordId,
    }).pipe(catchSqlErrors);

  const findRosterMemberByIds = (
    teamId: Team.TeamId,
    memberId: TeamMember.TeamMemberId,
    options?: { includeInactive?: boolean },
  ) =>
    findRosterMemberQuery({
      team_id: teamId,
      member_id: memberId,
      include_inactive: options?.includeInactive === true,
    }).pipe(catchSqlErrors);

  // Linked payer: deactivation clears the member's own payer link AND the links of the members it
  // pays for. The only caller is the cascade, which already holds the per-team advisory lock and
  // the transaction; the withTransaction below is a savepoint there. Rows are locked in ONE
  // ordered statement (FOR NO KEY UPDATE, ORDER BY id) before the clear. That prevents a deadlock
  // only against writers that also lock team_members rows in id order (the missed_rsvps bulk
  // update in EventRsvpsRepository does); a new multi-row writer must do the same. Separate
  // statements, not a data-modifying CTE:
  // team_members_plan_recompute_trg uses transition tables.
  const deactivateMemberByIds = (teamId: Team.TeamId, memberId: TeamMember.TeamMemberId) =>
    sql
      .withTransaction(
        sql`
          SELECT 1 FROM team_members
           WHERE team_id = ${teamId} AND (id = ${memberId} OR paid_by_member_id = ${memberId})
           ORDER BY id
           FOR NO KEY UPDATE
        `.pipe(
          Effect.andThen(
            sql`
              UPDATE team_members SET paid_by_member_id = NULL
               WHERE team_id = ${teamId}
                 AND (id = ${memberId} OR paid_by_member_id = ${memberId})
                 AND paid_by_member_id IS NOT NULL
            `,
          ),
          Effect.andThen(deactivateMemberQuery({ team_id: teamId, member_id: memberId })),
        ),
      )
      .pipe(catchSqlErrors);

  // Linked payer — set or clear the member's payer. Depth 1: a payer never has a payer, and a
  // member who pays for someone never gets a payer. That check reads team-wide state, so the
  // read-then-write below is safe ONLY because every writer of paid_by_member_id holds the
  // per-team advisory lock (this method and the deactivation cascade). lock_timeout first: an
  // interactive endpoint must not pin a pool connection while parked on the lock (AGENTS.md
  // "Per-Team Advisory Lock Guarding an Invariant Check").
  const setPaidBy = (
    teamId: Team.TeamId,
    memberId: TeamMember.TeamMemberId,
    payerId: Option.Option<TeamMember.TeamMemberId>,
  ): Effect.Effect<void, FinanceApi.FinanceMemberNotFound | FinanceApi.InvalidPayer> => {
    const payerIdOrNull = Option.getOrNull(payerId);
    const validate = (
      rows: ReadonlyArray<PaidByCheckRow>,
    ): Effect.Effect<void, FinanceApi.FinanceMemberNotFound | FinanceApi.InvalidPayer> => {
      const row = rows[0];
      if (row === undefined || !row.member_active)
        return Effect.fail(new FinanceApi.FinanceMemberNotFound());
      if (payerIdOrNull === null) return Effect.void;
      if (payerIdOrNull === memberId)
        return Effect.fail(new FinanceApi.InvalidPayer({ reason: 'self' }));
      if (!row.payer_ok)
        return Effect.fail(new FinanceApi.InvalidPayer({ reason: 'payer_not_found' }));
      if (row.payer_has_payer)
        return Effect.fail(new FinanceApi.InvalidPayer({ reason: 'payer_has_payer' }));
      if (row.member_is_payer)
        return Effect.fail(new FinanceApi.InvalidPayer({ reason: 'member_is_payer' }));
      return Effect.void;
    };
    return sql
      .withTransaction(
        sql`SET LOCAL lock_timeout = '5s'`.pipe(
          Effect.andThen(sql`SELECT pg_advisory_xact_lock(hashtext(${teamId}))`),
          Effect.andThen(
            sql<PaidByCheckRow>`
              SELECT m.active AS member_active,
                     EXISTS (SELECT 1 FROM team_members c
                              WHERE c.paid_by_member_id = m.id AND c.active) AS member_is_payer,
                     (p.id IS NOT NULL AND p.active) AS payer_ok,
                     (p.paid_by_member_id IS NOT NULL) AS payer_has_payer
                FROM team_members m
                LEFT JOIN team_members p ON p.id = ${payerIdOrNull} AND p.team_id = m.team_id
               WHERE m.id = ${memberId} AND m.team_id = ${teamId}
            `,
          ),
          Effect.flatMap(validate),
          Effect.andThen(
            sql`
              UPDATE team_members SET paid_by_member_id = ${payerIdOrNull}
               WHERE id = ${memberId} AND team_id = ${teamId}
            `,
          ),
        ),
      )
      .pipe(catchSqlErrors, Effect.asVoid);
  };

  const reactivateMember = (memberId: TeamMember.TeamMemberId) =>
    reactivateMemberQuery({ member_id: memberId }).pipe(catchSqlErrors);

  const getDefaultRoleId = (teamId: Team.TeamId) =>
    findDefaultRoleQuery(teamId).pipe(catchSqlErrors);

  const assignRole = (teamMemberId: TeamMember.TeamMemberId, roleId: Role.RoleId) =>
    assignRoleToMemberQuery({ team_member_id: teamMemberId, role_id: roleId }).pipe(catchSqlErrors);

  const unassignRole = (teamMemberId: TeamMember.TeamMemberId, roleId: Role.RoleId) =>
    unassignRoleFromMemberQuery({ team_member_id: teamMemberId, role_id: roleId }).pipe(
      catchSqlErrors,
    );

  // PR-8 (CC-10): idempotent by construction — a repeated `member_add`/`reconcile` observation
  // never overwrites an earlier timestamp, which is what makes this safe to call unconditionally
  // and structurally impossible to "consume" (see blocker 7 in the plan).
  const markDiscordJoinedQuery = SqlSchema.void({
    Request: Schema.Struct({ member_id: TeamMember.TeamMemberId }),
    execute: (input) => sql`
      UPDATE team_members SET discord_joined_at = COALESCE(discord_joined_at, now())
      WHERE id = ${input.member_id}
    `,
  });

  const markDiscordJoined = (memberId: TeamMember.TeamMemberId) =>
    markDiscordJoinedQuery({ member_id: memberId }).pipe(catchSqlErrors);

  const clearDiscordJoinedQuery = SqlSchema.void({
    Request: Schema.Struct({ member_id: TeamMember.TeamMemberId }),
    execute: (input) => sql`
      UPDATE team_members SET discord_joined_at = NULL WHERE id = ${input.member_id}
    `,
  });

  const clearDiscordJoined = (memberId: TeamMember.TeamMemberId) =>
    clearDiscordJoinedQuery({ member_id: memberId }).pipe(catchSqlErrors);

  // PR-9 / CC-15: the ONLY question `getJoinStatus` / `getMyPendingDiscordJoin` /
  // `regenerateMyDiscordInvite` need answered to derive `JoinStatus.state = 'joined'` — is this
  // (team, user) pair's membership currently marked as having observed guild membership. Scoped
  // to `active = true` for the same reason `findByUser` is: a deactivated membership has no
  // business reporting a live join status.
  const findDiscordJoinedAtQuery = SqlSchema.findOneOption({
    Request: Schema.Struct({ team_id: Team.TeamId, user_id: User.UserId }),
    Result: Schema.Struct({
      discord_joined_at: Schema.OptionFromNullOr(Schema.DateTimeUtcFromDate),
    }),
    execute: (input) => sql`
      SELECT discord_joined_at FROM team_members
      WHERE team_id = ${input.team_id} AND user_id = ${input.user_id} AND active = true
    `,
  });

  const findDiscordJoinedAt = (teamId: Team.TeamId, userId: User.UserId) =>
    findDiscordJoinedAtQuery({ team_id: teamId, user_id: userId }).pipe(
      Effect.map(Option.flatMap((row) => row.discord_joined_at)),
      catchSqlErrors,
    );

  const setJerseyNumber = (
    memberId: TeamMember.TeamMemberId,
    jerseyNumber: Option.Option<number>,
  ) =>
    updateJerseyNumberQuery({ member_id: memberId, jersey_number: jerseyNumber }).pipe(
      catchSqlErrors,
    );

  const findByTeamAndVariableSymbol = (
    teamId: Team.TeamId,
    variableSymbol: Option.Option<string>,
  ): Effect.Effect<
    Option.Option<{
      readonly member_id: TeamMember.TeamMemberId;
      readonly name: Option.Option<string>;
      readonly active: boolean;
    }>
  > => {
    const vsNorm = normalizeVariableSymbol(variableSymbol);
    return Option.match(vsNorm, {
      onNone: () => Effect.succeed(Option.none()),
      onSome: (norm) =>
        findByTeamAndVariableSymbolQuery({ team_id: teamId, vs_norm: norm }).pipe(catchSqlErrors),
    });
  };

  // D3 — mirrors `setJerseyNumber`, plus the 409 `VariableSymbolConflict` the unique partial
  // index (`uq_team_members_team_variable_symbol`) can raise. Order matters: the unique-violation
  // catch must run BEFORE `catchSqlErrors`, which would otherwise turn the raw `SqlError` into an
  // untyped defect and mask the conflict.
  //
  // The UPDATE is wrapped in its OWN `withTransaction` so the holder lookup below can run. Callers
  // may already be inside a transaction (`assignVariableSymbols` loops over the whole batch in
  // one), and Postgres aborts a transaction the moment a statement raises — the recovery SELECT
  // would then be rejected with `current transaction is aborted` and 500 instead of 409. Nested,
  // this emits SAVEPOINT / ROLLBACK TO SAVEPOINT, which un-aborts the outer transaction before the
  // lookup. Un-nested it is a plain BEGIN/ROLLBACK around one UPDATE, so both call sites behave
  // identically.
  const setVariableSymbol = (
    memberId: TeamMember.TeamMemberId,
    teamId: Team.TeamId,
    variableSymbol: Option.Option<string>,
  ) =>
    sql
      .withTransaction(
        updateVariableSymbolQuery({ member_id: memberId, variable_symbol: variableSymbol }).pipe(
          SqlErrors.catchUniqueViolationOn(
            VARIABLE_SYMBOL_UNIQUE_CONSTRAINT,
            () => new VsConflictMarker(),
          ),
        ),
      )
      .pipe(
        catchSqlErrors,
        Effect.catchTag('VsConflictMarker', () =>
          findByTeamAndVariableSymbol(teamId, variableSymbol).pipe(
            Effect.flatMap(
              Option.match({
                onNone: () =>
                  Effect.fail(
                    new VariableSymbolConflict({
                      holderMemberId: memberId,
                      holderName: Option.none(),
                      holderActive: true,
                    }),
                  ),
                onSome: (holder) =>
                  Effect.fail(
                    new VariableSymbolConflict({
                      holderMemberId: holder.member_id,
                      holderName: holder.name,
                      holderActive: holder.active,
                    }),
                  ),
              }),
            ),
          ),
        ),
      );

  // Last-active-manager guard consulted by `deactivateMemberAndCascade` — built on
  // `effectiveRolesFrom` (see that file's header) rather than a second hand-rolled
  // ancestor walk, so it agrees with the roster on which members effectively hold
  // `team:manage` (archived-group holders excluded, cycle-guarded). Before this it was
  // its own ad hoc walk that never joined `groups` on the group-inherited path at all,
  // so an archived group could still count as an active manager here — the exact
  // failure this guard exists to prevent.
  const hasOtherActiveManagerQuery = SqlSchema.findOne({
    Request: Schema.Struct({
      team_id: Schema.String,
      exclude_member_id: Schema.String,
    }),
    Result: Schema.Struct({ has_manager: Schema.Boolean }),
    execute: (input) => sql`
      SELECT EXISTS (
        SELECT 1
        FROM team_members tm
        WHERE tm.team_id = ${input.team_id}
          AND tm.active = true
          AND tm.id != ${input.exclude_member_id}::uuid
          AND EXISTS (
            SELECT 1
            FROM ${sql.unsafe(effectiveRolesFrom('tm'))} er
            JOIN role_permissions rp ON rp.role_id = er.role_id
            WHERE rp.permission = 'team:manage'
          )
      ) AS has_manager
    `,
  });

  const hasOtherActiveManager = (teamId: Team.TeamId, excludeMemberId: TeamMember.TeamMemberId) =>
    hasOtherActiveManagerQuery({
      team_id: teamId,
      exclude_member_id: excludeMemberId,
    }).pipe(
      catchSqlErrors,
      // EXISTS always returns exactly one row; NoSuchElementError is impossible here.
      Effect.catchTag('NoSuchElementError', () =>
        LogicError.die('hasOtherActiveManager: EXISTS query returned no row — impossible'),
      ),
      Effect.map((r) => r.has_manager),
    );

  const resetMissedRsvpsQuery = SqlSchema.void({
    Request: TeamMember.TeamMemberId,
    execute: (id) => sql`UPDATE team_members SET missed_rsvps = 0 WHERE id = ${id}`,
  });

  const resetMissedRsvps = (teamMemberId: TeamMember.TeamMemberId) =>
    resetMissedRsvpsQuery(teamMemberId).pipe(catchSqlErrors);

  // Nastavitelná docházka (plan §6.4). `personal_channels_available` is advisory only
  // (`ts.discord_personal_events_category_id IS NOT NULL` via a LEFT JOIN — one extra
  // expression, no extra round trip) — it must NOT reject a `personal_channels_split`
  // write for a team with no personal-events category configured (plan §6.5).
  const findEventPreferencesQuery = SqlSchema.findOneOption({
    Request: Schema.Struct({ member_id: Schema.String }),
    Result: Schema.Struct({
      show_attendee_list: Schema.Boolean,
      rsvp_dms_training: Schema.Boolean,
      rsvp_dms_tournament: Schema.Boolean,
      rsvp_dms_other: Schema.Boolean,
      personal_channels_split: Schema.Boolean,
      personal_channels_available: Schema.Boolean,
    }),
    execute: (input) => sql`
      SELECT tm.show_attendee_list, tm.rsvp_dms_training, tm.rsvp_dms_tournament,
        tm.rsvp_dms_other, tm.personal_channels_split,
        (ts.discord_personal_events_category_id IS NOT NULL) AS personal_channels_available
      FROM team_members tm
      LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
      WHERE tm.id = ${input.member_id}
    `,
  });

  const findEventPreferences = (teamMemberId: TeamMember.TeamMemberId) =>
    findEventPreferencesQuery({ member_id: teamMemberId }).pipe(catchSqlErrors);

  // A missing key keeps its value.
  const updateEventPreferencesQuery = SqlSchema.void({
    Request: Schema.Struct({
      member_id: Schema.String,
      show_attendee_list: Schema.NullOr(Schema.Boolean),
      rsvp_dms_training: Schema.NullOr(Schema.Boolean),
      rsvp_dms_tournament: Schema.NullOr(Schema.Boolean),
      rsvp_dms_other: Schema.NullOr(Schema.Boolean),
      personal_channels_split: Schema.NullOr(Schema.Boolean),
    }),
    execute: (input) => sql`
      UPDATE team_members
      SET show_attendee_list = COALESCE(${input.show_attendee_list}::boolean, show_attendee_list),
          rsvp_dms_training = COALESCE(${input.rsvp_dms_training}::boolean, rsvp_dms_training),
          rsvp_dms_tournament = COALESCE(${input.rsvp_dms_tournament}::boolean, rsvp_dms_tournament),
          rsvp_dms_other = COALESCE(${input.rsvp_dms_other}::boolean, rsvp_dms_other),
          personal_channels_split = COALESCE(${input.personal_channels_split}::boolean, personal_channels_split)
      WHERE id = ${input.member_id}
    `,
  });

  const updateEventPreferences = (
    teamMemberId: TeamMember.TeamMemberId,
    change: EventPreferencesChange,
  ) =>
    updateEventPreferencesQuery({
      member_id: teamMemberId,
      show_attendee_list: change.showAttendeeList ?? null,
      rsvp_dms_training: change.rsvpDmsTraining ?? null,
      rsvp_dms_tournament: change.rsvpDmsTournament ?? null,
      rsvp_dms_other: change.rsvpDmsOther ?? null,
      personal_channels_split: change.personalChannelsSplit ?? null,
    }).pipe(catchSqlErrors);

  // Test helper — bypasses soft-delete to exercise FK constraints.
  // Intentionally does NOT use catchSqlErrors so FK violations propagate as Effect failures.
  const hardDelete = (id: TeamMember.TeamMemberId) =>
    SqlSchema.void({
      Request: TeamMember.TeamMemberId,
      execute: (memberId) => sql`DELETE FROM team_members WHERE id = ${memberId}`,
    })(id);

  return {
    addMember,
    findById,
    findByTeam,
    findByUser,
    findRosterByTeam,
    findTeamMembersWithNames,
    findEffectiveRoleIdsForMember,
    findMembershipByIds,
    findMembershipByDiscordAndTeam,
    findRosterMemberByIds,
    deactivateMemberByIds,
    setPaidBy,
    reactivateMember,
    getDefaultRoleId,
    assignRole,
    unassignRole,
    markDiscordJoined,
    clearDiscordJoined,
    findDiscordJoinedAt,
    setJerseyNumber,
    setVariableSymbol,
    findByTeamAndVariableSymbol,
    findTakenVariableSymbols,
    resetMissedRsvps,
    hasOtherActiveManager,
    findEventPreferences,
    updateEventPreferences,
    // test helper
    hardDelete,
  };
});

export class TeamMembersRepository extends ServiceMap.Service<
  TeamMembersRepository,
  Effect.Success<typeof make>
>()('api/TeamMembersRepository') {
  static readonly Default = Layer.effect(TeamMembersRepository, make);
}
