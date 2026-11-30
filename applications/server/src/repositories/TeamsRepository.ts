import { Discord, Onboarding, Team } from '@sideline/domain';
import { LogicError } from '@sideline/effect-lib';
import { Effect, Layer, Option, Schema, ServiceMap } from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { catchSqlErrors } from '~/repositories/catchSqlErrors.js';

const TeamUpdateInput = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.OptionFromNullOr(Schema.String),
  sport: Schema.OptionFromNullOr(Schema.String),
  logo_url: Schema.OptionFromNullOr(Schema.String),
  welcome_channel_id: Schema.OptionFromNullOr(Schema.String),
  system_log_channel_id: Schema.OptionFromNullOr(Schema.String),
  welcome_message_template: Schema.OptionFromNullOr(Schema.String),
  rules_channel_id: Schema.OptionFromNullOr(Schema.String),
  onboarding_rules_role_id: Schema.OptionFromNullOr(Schema.String),
  onboarding_locale: Onboarding.OnboardingLocale,
  achievement_channel_id: Schema.OptionFromNullOr(Schema.String),
  verify_intro_template: Schema.OptionFromNullOr(Schema.String),
});

class PendingOnboardingSyncRow extends Schema.Class<PendingOnboardingSyncRow>(
  'PendingOnboardingSyncRow',
)({
  team_id: Team.TeamId,
  guild_id: Discord.Snowflake,
  team_name: Schema.String,
  onboarding_locale: Onboarding.OnboardingLocale,
  rules_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
  welcome_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
  onboarding_rules_role_id: Schema.OptionFromNullOr(Discord.Snowflake),
  onboarding_rules_prompt_id: Schema.OptionFromNullOr(Discord.Snowflake),
  verify_intro_template: Schema.OptionFromNullOr(Schema.String),
  is_community_enabled: Schema.Boolean,
}) {}

class TeamIdRow extends Schema.Class<TeamIdRow>('TeamIdRow')({
  id: Team.TeamId,
}) {}

class TeamCountRow extends Schema.Class<TeamCountRow>('TeamCountRow')({
  count: Schema.Number,
}) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const findByIdQuery = SqlSchema.findOneOption({
    Request: Team.TeamId,
    Result: Team.Team,
    execute: (id) => sql`SELECT * FROM teams WHERE id = ${id}`,
  });

  const insertQuery = SqlSchema.findOne({
    Request: Team.Team.insert,
    Result: Team.Team,
    execute: (input) => sql`
      INSERT INTO teams (
        name, guild_id, description, sport, logo_url, created_by,
        welcome_channel_id, system_log_channel_id, welcome_message_template,
        rules_channel_id, achievement_channel_id,
        onboarding_rules_role_id, onboarding_rules_prompt_id,
        onboarding_locale, onboarding_sync_status
      )
      VALUES (
        ${input.name}, ${input.guild_id}, ${input.description}, ${input.sport}, ${input.logo_url}, ${input.created_by},
        ${input.welcome_channel_id}, ${input.system_log_channel_id}, ${input.welcome_message_template},
        ${input.rules_channel_id}, ${input.achievement_channel_id},
        ${input.onboarding_rules_role_id}, ${input.onboarding_rules_prompt_id},
        ${input.onboarding_locale}, ${input.onboarding_sync_status}
      )
      RETURNING *
    `,
  });

  const findById = (id: Team.TeamId) => findByIdQuery(id).pipe(catchSqlErrors);

  const insert = (input: typeof Team.Team.insert.Type) =>
    insertQuery(input).pipe(
      catchSqlErrors,
      Effect.catchTag(
        'NoSuchElementError',
        LogicError.withMessage(() => 'Team insert returned no row'),
      ),
    );

  const findByGuildQuery = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: Team.Team,
    execute: (guildId) => sql`SELECT * FROM teams WHERE guild_id = ${guildId}`,
  });

  const findByGuildId = (guildId: Discord.Snowflake) =>
    findByGuildQuery(guildId).pipe(catchSqlErrors);

  const findByGuildIds = (guildIds: ReadonlyArray<typeof Discord.Snowflake.Type>) => {
    if (guildIds.length === 0) {
      return Effect.succeed<Team.Team[]>([]);
    }
    return sql`SELECT * FROM teams WHERE guild_id IN ${sql.in([...guildIds])}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(Team.Team))),
      catchSqlErrors,
    );
  };

  const updateTeamQuery = SqlSchema.findOne({
    Request: TeamUpdateInput,
    Result: Team.Team,
    execute: (input) => sql`
      UPDATE teams SET
        name = ${input.name},
        description = ${input.description},
        sport = ${input.sport},
        logo_url = ${input.logo_url},
        welcome_channel_id = ${input.welcome_channel_id},
        system_log_channel_id = ${input.system_log_channel_id},
        welcome_message_template = ${input.welcome_message_template},
        rules_channel_id = ${input.rules_channel_id},
        onboarding_rules_role_id = ${input.onboarding_rules_role_id},
        onboarding_locale = ${input.onboarding_locale},
        achievement_channel_id = ${input.achievement_channel_id},
        verify_intro_template = ${input.verify_intro_template},
        updated_at = now()
      WHERE id = ${input.id}
      RETURNING *
    `,
  });

  const update = (input: {
    readonly id: Team.TeamId;
    readonly name: string;
    readonly description: Option.Option<string>;
    readonly sport: Option.Option<string>;
    readonly logo_url: Option.Option<string>;
    readonly welcome_channel_id: Option.Option<string>;
    readonly system_log_channel_id: Option.Option<string>;
    readonly welcome_message_template: Option.Option<string>;
    readonly rules_channel_id: Option.Option<string>;
    readonly onboarding_rules_role_id: Option.Option<string>;
    readonly onboarding_locale: Onboarding.OnboardingLocale;
    readonly achievement_channel_id: Option.Option<string>;
    readonly verify_intro_template: Option.Option<string>;
  }) =>
    updateTeamQuery(input).pipe(
      catchSqlErrors,
      Effect.catchTag(
        'NoSuchElementError',
        LogicError.withMessage(() => 'Team update returned no row'),
      ),
    );

  // Also re-claims a row left in 'syncing': the bot takes the whole batch at once, so a bot
  // restart (every deploy) or a failed mark-done/mark-failed call used to strand it for good.
  // ponytail: one flat 10 minutes, far longer than a 20-team tick takes; a row whose marks
  // keep failing is retried at that pace forever. Add an attempts cap if one ever loops.
  const claimPendingOnboardingSyncs = (limit: number) =>
    sql`
      WITH claimed AS (
        UPDATE teams SET onboarding_sync_status = 'syncing',
                         onboarding_sync_claimed_at = now()
        WHERE id IN (
          SELECT id FROM teams
          WHERE onboarding_sync_status = 'pending'
             OR (onboarding_sync_status = 'syncing'
                 AND onboarding_sync_claimed_at < now() - interval '10 minutes')
          LIMIT ${limit}
          FOR UPDATE SKIP LOCKED
        )
        RETURNING id, guild_id, name, onboarding_locale,
                  rules_channel_id, welcome_channel_id,
                  onboarding_rules_role_id, onboarding_rules_prompt_id,
                  verify_intro_template
      )
      SELECT
        c.id AS team_id,
        c.guild_id,
        c.name AS team_name,
        c.onboarding_locale,
        c.rules_channel_id,
        c.welcome_channel_id,
        c.onboarding_rules_role_id,
        c.onboarding_rules_prompt_id,
        c.verify_intro_template,
        COALESCE(bg.is_community_enabled, false) AS is_community_enabled
      FROM claimed c
      LEFT JOIN bot_guilds bg ON bg.guild_id = c.guild_id
    `.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Schema.Array(PendingOnboardingSyncRow))),
      catchSqlErrors,
    );

  const markOnboardingSyncPending = (teamId: Team.TeamId) =>
    sql`
      UPDATE teams
      SET onboarding_sync_status = 'pending',
          onboarding_sync_error = NULL
      WHERE id = ${teamId}
    `.pipe(Effect.asVoid, catchSqlErrors);

  const markOnboardingSyncDoneIfSyncing = (
    teamId: Team.TeamId,
    promptId: Option.Option<string>,
  ) => {
    const promptValue = Option.getOrNull(promptId);
    return sql`
      UPDATE teams
      SET onboarding_sync_status = 'done',
          onboarding_synced_at = now(),
          onboarding_rules_prompt_id = COALESCE(${promptValue}, onboarding_rules_prompt_id)
      WHERE id = ${teamId}
        AND onboarding_sync_status = 'syncing'
      RETURNING id
    `.pipe(
      Effect.map((rows) => rows.length > 0),
      catchSqlErrors,
    );
  };

  const markOnboardingSyncFailedIfSyncing = (teamId: Team.TeamId, errorJson: string) =>
    sql`
      UPDATE teams
      SET onboarding_sync_status = 'failed',
          onboarding_sync_error = ${errorJson}
      WHERE id = ${teamId}
        AND onboarding_sync_status = 'syncing'
    `.pipe(Effect.asVoid, catchSqlErrors);

  const revertOnboardingSyncIfSyncing = (teamId: Team.TeamId) =>
    sql`
      UPDATE teams
      SET onboarding_sync_status = 'pending',
          onboarding_sync_error = NULL
      WHERE id = ${teamId}
        AND onboarding_sync_status = 'syncing'
    `.pipe(Effect.asVoid, catchSqlErrors);

  const markOnboardingSyncSkippedIfSyncing = (teamId: Team.TeamId) =>
    sql`
      UPDATE teams
      SET onboarding_sync_status = 'done',
          onboarding_sync_error = ${JSON.stringify({ code: 'community_disabled', detail: 'Community feature not enabled' })}
      WHERE id = ${teamId}
        AND onboarding_sync_status = 'syncing'
    `.pipe(Effect.asVoid, catchSqlErrors);

  const flipPendingOnboardingSyncForGuild = (guildId: Discord.Snowflake) =>
    sql`
      UPDATE teams
      SET onboarding_sync_status = 'pending',
          onboarding_sync_error = NULL
      WHERE guild_id = ${guildId}
        AND (
          (onboarding_sync_status = 'done' AND onboarding_sync_error::jsonb->>'code' = 'community_disabled')
          OR
          (onboarding_sync_status = 'failed' AND onboarding_sync_error::jsonb->>'code' = 'community_disabled')
        )
    `.pipe(Effect.asVoid, catchSqlErrors);

  const getOnboardingRulesRoleIdByGuildId = (guildId: Discord.Snowflake) =>
    sql`
      SELECT onboarding_rules_role_id FROM teams WHERE guild_id = ${guildId}
    `.pipe(
      Effect.flatMap(
        Schema.decodeUnknownEffect(
          Schema.Array(
            Schema.Struct({
              onboarding_rules_role_id: Schema.OptionFromNullOr(Discord.Snowflake),
            }),
          ),
        ),
      ),
      Effect.map((rows) =>
        rows.length > 0 ? rows[0].onboarding_rules_role_id : Option.none<Discord.Snowflake>(),
      ),
      catchSqlErrors,
    );

  // Keyset pagination over `(created_at, id)` for the global-admin group-role backfill
  // (Task 2.6): `after` is the last team id the operator was handed back as
  // `nextAfter`, resolved to its `(created_at, id)` pair via the correlated
  // subquery so the cursor stays an opaque `TeamId` on the wire. `None` starts from
  // the beginning. There is no persisted "already visited" cursor server-side — the
  // operator's next call carries it — so no migration is needed and no team is
  // skipped or revisited as long as no team is deleted mid-walk.
  const findTeamIdsAfterQuery = SqlSchema.findAll({
    Request: Schema.Struct({
      after: Schema.OptionFromNullOr(Team.TeamId),
      limit: Schema.Number,
    }),
    Result: TeamIdRow,
    execute: (input) => sql`
      SELECT t.id
      FROM teams t
      WHERE ${
        input.after === null
          ? sql`true`
          : sql`(t.created_at, t.id) > (SELECT created_at, id FROM teams WHERE id = ${input.after})`
      }
      ORDER BY t.created_at, t.id
      LIMIT ${input.limit}
    `,
  });

  const findTeamIdsAfter = (after: Option.Option<Team.TeamId>, limit: number) =>
    findTeamIdsAfterQuery({ after, limit }).pipe(
      Effect.map((rows) => rows.map((row) => row.id)),
      catchSqlErrors,
    );

  const countTeamsAfterQuery = SqlSchema.findAll({
    Request: Schema.OptionFromNullOr(Team.TeamId),
    Result: TeamCountRow,
    execute: (after) => sql`
      SELECT COUNT(*)::int AS count
      FROM teams t
      WHERE ${
        after === null
          ? sql`true`
          : sql`(t.created_at, t.id) > (SELECT created_at, id FROM teams WHERE id = ${after})`
      }
    `,
  });

  const countTeamsAfter = (after: Option.Option<Team.TeamId>) =>
    countTeamsAfterQuery(after).pipe(
      Effect.map((rows) => rows[0]?.count ?? 0),
      catchSqlErrors,
    );

  return {
    findById,
    insert,
    findByGuildId,
    findByGuildIds,
    update,
    claimPendingOnboardingSyncs,
    markOnboardingSyncPending,
    markOnboardingSyncDoneIfSyncing,
    markOnboardingSyncFailedIfSyncing,
    revertOnboardingSyncIfSyncing,
    markOnboardingSyncSkippedIfSyncing,
    flipPendingOnboardingSyncForGuild,
    getOnboardingRulesRoleIdByGuildId,
    findTeamIdsAfter,
    countTeamsAfter,
  };
});

export class TeamsRepository extends ServiceMap.Service<
  TeamsRepository,
  Effect.Success<typeof make>
>()('api/TeamsRepository') {
  static readonly Default = Layer.effect(TeamsRepository, make);
}
