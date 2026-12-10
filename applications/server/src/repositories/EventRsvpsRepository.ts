import { Discord, Event, EventRsvp, type Team, TeamMember, User } from '@sideline/domain';
import { Effect, Layer, Option, Schema, ServiceMap } from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { catchSqlErrors } from '~/repositories/catchSqlErrors.js';
import { effectiveRolesFrom, holdsRsvpEligibleRoleWhere } from '~/repositories/effectiveRoles.js';
import { eventBucketSql } from '~/repositories/personalChannelBucket.js';

class RsvpWithMemberName extends Schema.Class<RsvpWithMemberName>('RsvpWithMemberName')({
  id: EventRsvp.EventRsvpId,
  event_id: Event.EventId,
  team_member_id: TeamMember.TeamMemberId,
  response: EventRsvp.RsvpResponse,
  message: Schema.OptionFromNullOr(Schema.String),
  member_name: Schema.OptionFromNullOr(Schema.String),
  username: Schema.OptionFromNullOr(Schema.String),
  nickname: Schema.OptionFromNullOr(Schema.String),
  display_name: Schema.OptionFromNullOr(Schema.String),
  // The coach who set this answer for the member; all `None` when the member answered.
  set_by_name: Schema.OptionFromNullOr(Schema.String),
  set_by_nickname: Schema.OptionFromNullOr(Schema.String),
  set_by_display_name: Schema.OptionFromNullOr(Schema.String),
  set_by_username: Schema.OptionFromNullOr(Schema.String),
}) {}

class RsvpRow extends Schema.Class<RsvpRow>('RsvpRow')({
  id: EventRsvp.EventRsvpId,
  event_id: Event.EventId,
  team_member_id: TeamMember.TeamMemberId,
  response: EventRsvp.RsvpResponse,
  message: Schema.OptionFromNullOr(Schema.String),
}) {}

const UpsertInput = Schema.Struct({
  event_id: Schema.String,
  team_member_id: Schema.String,
  response: Schema.String,
  message: Schema.OptionFromNullOr(Schema.String),
  set_by: Schema.OptionFromNullOr(Schema.String),
});

const UpsertClearInput = Schema.Struct({
  event_id: Schema.String,
  team_member_id: Schema.String,
  response: Schema.String,
  set_by: Schema.OptionFromNullOr(Schema.String),
});

class RsvpWithDiscordInfo extends Schema.Class<RsvpWithDiscordInfo>('RsvpWithDiscordInfo')({
  discord_id: Schema.OptionFromNullOr(Discord.Snowflake),
  member_name: Schema.OptionFromNullOr(Schema.String),
  nickname: Schema.OptionFromNullOr(Schema.String),
  username: Schema.OptionFromNullOr(Schema.String),
  display_name: Schema.OptionFromNullOr(Schema.String),
  response: EventRsvp.RsvpResponse,
  message: Schema.OptionFromNullOr(Schema.String),
}) {}

class NonResponderRow extends Schema.Class<NonResponderRow>('NonResponderRow')({
  team_member_id: TeamMember.TeamMemberId,
  member_name: Schema.OptionFromNullOr(Schema.String),
  nickname: Schema.OptionFromNullOr(Schema.String),
  username: Schema.OptionFromNullOr(Schema.String),
  display_name: Schema.OptionFromNullOr(Schema.String),
  discord_id: Schema.OptionFromNullOr(Discord.Snowflake),
  // Nastavitelná docházka (plan §6.7): carried through so the reminder-DM handler
  // (and only that handler) can filter opt-outs. No filtering happens here — this
  // query is shared with the event:edit-gated organiser view. True when the member
  // allows reminder DMs for this event's bucket (see `findNonResponders`).
  reminder_dms_enabled: Schema.Boolean,
}) {}

class TotalCount extends Schema.Class<TotalCount>('TotalCount')({
  count: Schema.NumberFromString,
}) {}

class ResponseCount extends Schema.Class<ResponseCount>('ResponseCount')({
  response: EventRsvp.RsvpResponse,
  count: Schema.NumberFromString,
}) {}

// One row per (event, response, gender) group. Deliberately RAW: the attendance rule is
// NOT applied here. `event_rsvps.response` and `users.gender` come back unfiltered and
// unbucketed, and `utils/attendingGenderCounts.ts` folds them through the real
// `isAttendingRsvpResponse` predicate in TypeScript. Putting `response IN ('yes',
// 'coming_later')` in this SQL would make a third copy of a rule that is supposed to have
// exactly one definition.
class AttendingGenderCountRow extends Schema.Class<AttendingGenderCountRow>(
  'AttendingGenderCountRow',
)({
  event_id: Event.EventId,
  response: EventRsvp.RsvpResponse,
  // NULL `users.gender` (no profile, or profile with gender unset) and a missing `users`
  // row both arrive as `None` and fold into the `unknown` bucket.
  gender: Schema.OptionFromNullOr(User.Gender),
  count: Schema.NumberFromString,
}) {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const findByEventId = SqlSchema.findAll({
    Request: Event.EventId,
    Result: RsvpWithMemberName,
    execute: (eventId) => sql`
      SELECT r.id, r.event_id, r.team_member_id, r.response, r.message,
             u.name AS member_name, u.username,
             u.discord_nickname AS nickname, u.discord_display_name AS display_name,
             su.name AS set_by_name, su.discord_nickname AS set_by_nickname,
             su.discord_display_name AS set_by_display_name, su.username AS set_by_username
      FROM event_rsvps r
      JOIN team_members tm ON tm.id = r.team_member_id
      LEFT JOIN users u ON u.id = tm.user_id
      LEFT JOIN team_members stm ON stm.id = r.set_by
      LEFT JOIN users su ON su.id = stm.user_id
      WHERE r.event_id = ${eventId}
      ORDER BY r.created_at ASC
    `,
  });

  const findByEventAndMember = SqlSchema.findOneOption({
    Request: Schema.Struct({
      event_id: Schema.String,
      team_member_id: Schema.String,
    }),
    Result: RsvpRow,
    execute: (input) => sql`
      SELECT id, event_id, team_member_id, response, message
      FROM event_rsvps
      WHERE event_id = ${input.event_id}
        AND team_member_id = ${input.team_member_id}
    `,
  });

  const findMessageByEventAndDiscordUser = SqlSchema.findOneOption({
    Request: Schema.Struct({
      event_id: Schema.String,
      team_id: Schema.String,
      discord_user_id: Schema.String,
    }),
    Result: Schema.Struct({ message: Schema.OptionFromNullOr(Schema.String) }),
    execute: (input) => sql`
      SELECT r.message
      FROM event_rsvps r
      JOIN team_members tm ON tm.id = r.team_member_id
      JOIN users u ON u.id = tm.user_id
      WHERE r.event_id = ${input.event_id}
        AND tm.team_id = ${input.team_id}
        AND u.discord_id = ${input.discord_user_id}
    `,
  });

  class UpsertWithPriorResult extends Schema.Class<UpsertWithPriorResult>('UpsertWithPriorResult')({
    id: EventRsvp.EventRsvpId,
    event_id: Event.EventId,
    team_member_id: TeamMember.TeamMemberId,
    response: EventRsvp.RsvpResponse,
    message: Schema.OptionFromNullOr(Schema.String),
    prior_response: Schema.OptionFromNullOr(EventRsvp.RsvpResponse),
  }) {}

  const upsert = SqlSchema.findOne({
    Request: UpsertInput,
    Result: UpsertWithPriorResult,
    execute: (input) => sql`
      WITH prior AS (
        SELECT response AS prior_response
        FROM event_rsvps
        WHERE event_id = ${input.event_id} AND team_member_id = ${input.team_member_id}
      )
      INSERT INTO event_rsvps (event_id, team_member_id, response, message, set_by)
      VALUES (${input.event_id}, ${input.team_member_id}, ${input.response}, ${input.message}, ${input.set_by})
      ON CONFLICT (event_id, team_member_id)
      DO UPDATE SET response = ${input.response}, message = COALESCE(${input.message}, event_rsvps.message), set_by = ${input.set_by}, updated_at = now()
      RETURNING id, event_id, team_member_id, response, message,
                (SELECT prior_response FROM prior) AS prior_response
    `,
  });

  const upsertClearing = SqlSchema.findOne({
    Request: UpsertClearInput,
    Result: UpsertWithPriorResult,
    execute: (input) => sql`
      WITH prior AS (
        SELECT response AS prior_response
        FROM event_rsvps
        WHERE event_id = ${input.event_id} AND team_member_id = ${input.team_member_id}
      )
      INSERT INTO event_rsvps (event_id, team_member_id, response, message, set_by)
      VALUES (${input.event_id}, ${input.team_member_id}, ${input.response}, NULL, ${input.set_by})
      ON CONFLICT (event_id, team_member_id)
      DO UPDATE SET response = ${input.response}, message = NULL, set_by = ${input.set_by}, updated_at = now()
      RETURNING id, event_id, team_member_id, response, message,
                (SELECT prior_response FROM prior) AS prior_response
    `,
  });

  const countByEventId = SqlSchema.findAll({
    Request: Event.EventId,
    Result: ResponseCount,
    execute: (eventId) => sql`
      SELECT response, COUNT(*)::text AS count
      FROM event_rsvps
      WHERE event_id = ${eventId}
      GROUP BY response
    `,
  });

  const countGendersByEventIds = SqlSchema.findAll({
    Request: Schema.Struct({ event_ids: Schema.Array(Schema.String) }),
    Result: AttendingGenderCountRow,
    execute: (input) => sql`
      SELECT er.event_id, er.response, u.gender, COUNT(*)::text AS count
      FROM event_rsvps er
      JOIN team_members tm ON tm.id = er.team_member_id
      LEFT JOIN users u ON u.id = tm.user_id
      WHERE er.event_id = ANY(${input.event_ids}::uuid[])
      GROUP BY er.event_id, er.response, u.gender
    `,
  });

  const findAttendeesPage = SqlSchema.findAll({
    Request: Schema.Struct({
      event_id: Schema.String,
      limit: Schema.Number,
      offset: Schema.Number,
    }),
    Result: RsvpWithDiscordInfo,
    execute: (input) => sql`
      SELECT u.discord_id, u.name AS member_name, u.discord_nickname AS nickname, u.username, u.discord_display_name AS display_name, r.response, r.message
      FROM event_rsvps r
      JOIN team_members tm ON tm.id = r.team_member_id
      LEFT JOIN users u ON u.id = tm.user_id
      WHERE r.event_id = ${input.event_id}
      ORDER BY CASE r.response WHEN 'yes' THEN 1 WHEN 'coming_later' THEN 2 WHEN 'maybe' THEN 3 WHEN 'no' THEN 4 ELSE 99 END ASC, r.created_at ASC, r.id ASC
      LIMIT ${input.limit} OFFSET ${input.offset}
    `,
  });

  const countTotalByEventId = SqlSchema.findOneOption({
    Request: Event.EventId,
    Result: TotalCount,
    execute: (eventId) => sql`
      SELECT COUNT(*)::text AS count
      FROM event_rsvps
      WHERE event_id = ${eventId}
    `,
  });

  const findYesAttendeesWithLimit = SqlSchema.findAll({
    Request: Schema.Struct({
      event_id: Schema.String,
      limit: Schema.Number,
      member_group_id: Schema.OptionFromNullOr(Schema.String),
    }),
    Result: RsvpWithDiscordInfo,
    execute: (input) => sql`
      SELECT u.discord_id, u.name AS member_name, u.discord_nickname AS nickname, u.username, u.discord_display_name AS display_name, r.response, r.message
      FROM event_rsvps r
      JOIN team_members tm ON tm.id = r.team_member_id
      LEFT JOIN users u ON u.id = tm.user_id
      WHERE r.event_id = ${input.event_id}
        AND r.response IN ('yes', 'coming_later')
        -- The archived/team/depth guards live in the RECURSIVE term only, never the anchor.
        -- In the recursive term they SEVER the walk: an archived subgroup and everything under
        -- it drops out, which is what every other group-scoped surface already does
        -- (api/scoping.ts's getDescendantMemberIds). In the anchor they would instead mean
        -- "this event's own member group is archived, so remind NOBODY" -- a silent stop on a
        -- real, live event. The team-id match keeps a stray cross-team parent_id from pulling
        -- in another team, and the depth bound stops a parent_id cycle: nothing in the
        -- schema prevents one, and moveGroup's app-side check only stops NEW ones (see the
        -- comment on GroupsRepository.findAncestorsQuery), so rows predating it can still hang
        -- an unbounded walk.
        AND (
          ${input.member_group_id}::uuid IS NULL
          OR tm.id IN (
            WITH RECURSIVE descendant_groups AS (
              SELECT g.id, g.team_id, 0 AS depth FROM groups g
                WHERE g.id = ${input.member_group_id}::uuid
              UNION ALL
              SELECT g.id, g.team_id, dg.depth + 1 FROM groups g
                JOIN descendant_groups dg ON g.parent_id = dg.id
                WHERE g.is_archived = false AND g.team_id = dg.team_id AND dg.depth < 32
            )
            SELECT gm.team_member_id
            FROM group_members gm
            JOIN descendant_groups dg ON dg.id = gm.group_id
          )
        )
      ORDER BY r.created_at ASC
      LIMIT ${input.limit}
    `,
  });

  // `TrainingAutoLogCron` is the one caller — it reads this list, then inserts an activity-log
  // auto-entry per member, with no further consultation of `event_attendance`. The `NOT EXISTS`
  // below is evaluated AT INSERT TIME (the moment `event_attendance` gains a confirmed-absent
  // row), which is what closes the confirm-vs-cron race: the cron reads its member list once and
  // acts on it, so a flag stamped onto that snapshot could never retroactively stop an insert
  // already in flight, while a predicate on the read itself always sees the latest committed
  // state. A member a captain confirms ABSENT (`confirmed_at IS NOT NULL AND NOT present`)
  // therefore never gets auto-logged, no matter which order the RSVP, the confirm, and the cron
  // tick land in. A member with no attendance row, or one whose row is `present`, is unaffected.
  const findYesRsvpMemberIds = SqlSchema.findAll({
    Request: Event.EventId,
    Result: Schema.Struct({ team_member_id: TeamMember.TeamMemberId }),
    execute: (eventId) => sql`
      SELECT team_member_id
      FROM event_rsvps
      WHERE event_id = ${eventId}
        AND response IN ('yes', 'coming_later')
        AND NOT EXISTS (
          SELECT 1 FROM event_attendance ea
          WHERE ea.event_id = event_rsvps.event_id
            AND ea.team_member_id = event_rsvps.team_member_id
            AND ea.confirmed_at IS NOT NULL
            AND NOT ea.present
        )
    `,
  });

  // Deliberately NOT `findYesRsvpMemberIds`: that one carries attendance semantics (it drops
  // members a captain confirmed absent) because it feeds auto-logging. Telling someone their
  // event was cancelled has no such carve-out — they answered yes, so they get told.
  const findAttendingMemberIds = SqlSchema.findAll({
    Request: Event.EventId,
    Result: Schema.Struct({ team_member_id: TeamMember.TeamMemberId }),
    execute: (eventId) => sql`
      SELECT team_member_id
      FROM event_rsvps
      WHERE event_id = ${eventId} AND response IN ('yes', 'coming_later')
    `,
  });

  const findNonResponders = SqlSchema.findAll({
    Request: Schema.Struct({
      event_id: Schema.String,
      team_id: Schema.String,
      member_group_id: Schema.OptionFromNullOr(Schema.String),
      max_missed_rsvps: Schema.Number,
    }),
    Result: NonResponderRow,
    execute: (input) => sql`
      WITH eligible_members AS (
        SELECT tm.id AS team_member_id, tm.user_id,
          CASE (
            SELECT ${sql.unsafe(eventBucketSql('e'))} FROM events e WHERE e.id = ${input.event_id}
          )
            WHEN 'training' THEN tm.rsvp_dms_training
            WHEN 'tournament' THEN tm.rsvp_dms_tournament
            ELSE tm.rsvp_dms_other
          END AS reminder_dms_enabled
        FROM team_members tm
        WHERE tm.team_id = ${input.team_id}
          AND tm.active = true
          AND tm.missed_rsvps < ${input.max_missed_rsvps}
          AND (
            ${input.member_group_id}::uuid IS NULL
            OR tm.id IN (
              WITH RECURSIVE descendant_groups AS (
                SELECT g.id, g.team_id, 0 AS depth FROM groups g
                  WHERE g.id = ${input.member_group_id}::uuid
                UNION ALL
                SELECT g.id, g.team_id, dg.depth + 1 FROM groups g
                  JOIN descendant_groups dg ON g.parent_id = dg.id
                  WHERE g.is_archived = false AND g.team_id = dg.team_id AND dg.depth < 32
              )
              SELECT gm.team_member_id
              FROM group_members gm
              JOIN descendant_groups dg ON dg.id = gm.group_id
            )
          )
          AND EXISTS (
            SELECT 1 FROM ${sql.unsafe(effectiveRolesFrom('tm'))} eff
            WHERE eff.team_id = ${input.team_id}
              AND ${sql.unsafe(holdsRsvpEligibleRoleWhere('eff'))}
          )
      )
      SELECT em.team_member_id, u.name AS member_name, u.discord_nickname AS nickname, u.username, u.discord_display_name AS display_name, u.discord_id, em.reminder_dms_enabled
      FROM eligible_members em
      LEFT JOIN users u ON u.id = em.user_id
      LEFT JOIN event_rsvps er ON er.team_member_id = em.team_member_id AND er.event_id = ${input.event_id}
      WHERE er.id IS NULL
      ORDER BY u.name ASC
    `,
  });

  const incrementMissedForEventNonResponders = SqlSchema.void({
    Request: Schema.Struct({
      event_id: Schema.String,
      team_id: Schema.String,
      member_group_id: Schema.OptionFromNullOr(Schema.String),
    }),
    execute: (input) => sql`
      WITH RECURSIVE descendant_groups AS (
        SELECT g.id, g.team_id, 0 AS depth FROM groups g
          WHERE g.id = ${input.member_group_id}::uuid
        UNION ALL
        SELECT g.id, g.team_id, dg.depth + 1 FROM groups g
          JOIN descendant_groups dg ON g.parent_id = dg.id
          WHERE g.is_archived = false AND g.team_id = dg.team_id AND dg.depth < 32
      ),
      -- Lock the target rows in id order before the update. The deactivation cascade
      -- (TeamMembersRepository.deactivateMemberByIds) locks a member and its linked members in
      -- id order too; an unordered bulk UPDATE could hold one and wait for the other (40P01).
      targets AS MATERIALIZED (
        SELECT tm.id FROM team_members tm
          WHERE tm.team_id = ${input.team_id}
          AND tm.active = true
          AND (
            ${input.member_group_id}::uuid IS NULL
            OR tm.id IN (SELECT gm.team_member_id FROM group_members gm
                         JOIN descendant_groups dg ON dg.id = gm.group_id)
          )
          AND EXISTS (
            SELECT 1 FROM ${sql.unsafe(effectiveRolesFrom('tm'))} eff
            WHERE eff.team_id = ${input.team_id}
              AND ${sql.unsafe(holdsRsvpEligibleRoleWhere('eff'))}
          )
          AND NOT EXISTS (
            SELECT 1 FROM event_rsvps er
            WHERE er.team_member_id = tm.id AND er.event_id = ${input.event_id}
          )
          ORDER BY tm.id
          FOR NO KEY UPDATE OF tm
      )
      UPDATE team_members t
      SET missed_rsvps = t.missed_rsvps + 1
      FROM targets
      WHERE t.id = targets.id
    `,
  });

  const findRsvpsByEventId = (eventId: Event.EventId) =>
    findByEventId(eventId).pipe(catchSqlErrors);

  const findRsvpByEventAndMember = (
    eventId: Event.EventId,
    teamMemberId: TeamMember.TeamMemberId,
  ) =>
    findByEventAndMember({ event_id: eventId, team_member_id: teamMemberId }).pipe(catchSqlErrors);

  const findRsvpMessageByEventAndDiscordUser = (
    eventId: Event.EventId,
    teamId: Team.TeamId,
    discordUserId: Discord.Snowflake,
  ) =>
    findMessageByEventAndDiscordUser({
      event_id: eventId,
      team_id: teamId,
      discord_user_id: discordUserId,
    }).pipe(catchSqlErrors, Effect.map(Option.flatMap((row) => row.message)));

  const upsertRsvp = (
    eventId: Event.EventId,
    teamMemberId: TeamMember.TeamMemberId,
    response: EventRsvp.RsvpResponse,
    message: Option.Option<string>,
    clearMessage = false,
    // The coach answering for the member. `None` (every self-answer) resets it.
    setBy: Option.Option<TeamMember.TeamMemberId> = Option.none(),
  ) =>
    (clearMessage
      ? upsertClearing({
          event_id: eventId,
          team_member_id: teamMemberId,
          response,
          set_by: setBy,
        })
      : upsert({
          event_id: eventId,
          team_member_id: teamMemberId,
          response,
          message,
          set_by: setBy,
        })
    ).pipe(
      catchSqlErrors,
      Effect.map((row) => ({
        row: {
          id: row.id,
          event_id: row.event_id,
          team_member_id: row.team_member_id,
          response: row.response,
          message: row.message,
        },
        priorResponse: row.prior_response,
      })),
    );

  const countRsvpsByEventId = (eventId: Event.EventId) =>
    countByEventId(eventId).pipe(catchSqlErrors);

  // Batched on purpose: the Discord card renders a LIST of upcoming events, so a per-event
  // call would be N round trips. `ANY(…::uuid[])` returns no rows for an empty array, but
  // the short-circuit skips a pointless query entirely.
  const countAttendingGendersByEventIds = (eventIds: ReadonlyArray<string>) =>
    eventIds.length === 0
      ? Effect.succeed([] as ReadonlyArray<AttendingGenderCountRow>)
      : countGendersByEventIds({ event_ids: eventIds }).pipe(catchSqlErrors);

  const findRsvpAttendeesPage = (eventId: Event.EventId, offset: number, limit: number) =>
    findAttendeesPage({ event_id: eventId, limit, offset }).pipe(catchSqlErrors);

  const findNonRespondersByEventId = (
    eventId: Event.EventId,
    teamId: string,
    memberGroupId: Option.Option<string> = Option.none(),
    maxMissedRsvps = 4,
  ) =>
    findNonResponders({
      event_id: eventId,
      team_id: teamId,
      member_group_id: memberGroupId,
      max_missed_rsvps: maxMissedRsvps,
    }).pipe(catchSqlErrors);

  const incrementMissedForEventNonRespondersByEventId = (
    eventId: Event.EventId,
    teamId: string,
    memberGroupId: Option.Option<string>,
  ) =>
    incrementMissedForEventNonResponders({
      event_id: eventId,
      team_id: teamId,
      member_group_id: memberGroupId,
    }).pipe(catchSqlErrors);

  const countRsvpTotal = (eventId: Event.EventId) =>
    countTotalByEventId(eventId).pipe(
      Effect.map(Option.match({ onNone: () => 0, onSome: (r) => r.count })),
      catchSqlErrors,
    );

  const findYesAttendeesForEmbed = (
    eventId: Event.EventId,
    limit: number,
    memberGroupId: Option.Option<string> = Option.none(),
  ) =>
    findYesAttendeesWithLimit({
      event_id: eventId,
      limit,
      member_group_id: memberGroupId,
    }).pipe(catchSqlErrors);

  const findYesRsvpMemberIdsByEventId = (eventId: Event.EventId) =>
    findYesRsvpMemberIds(eventId).pipe(catchSqlErrors);

  const findAttendingMemberIdsByEventId = (eventId: Event.EventId) =>
    findAttendingMemberIds(eventId).pipe(
      Effect.map((rows) => rows.map((row) => row.team_member_id)),
      catchSqlErrors,
    );

  return {
    findRsvpsByEventId,
    findRsvpByEventAndMember,
    findRsvpMessageByEventAndDiscordUser,
    upsertRsvp,
    countRsvpsByEventId,
    countAttendingGendersByEventIds,
    findRsvpAttendeesPage,
    findNonRespondersByEventId,
    countRsvpTotal,
    findYesAttendeesForEmbed,
    findYesRsvpMemberIdsByEventId,
    findAttendingMemberIdsByEventId,
    incrementMissedForEventNonRespondersByEventId,
  };
});

export class EventRsvpsRepository extends ServiceMap.Service<
  EventRsvpsRepository,
  Effect.Success<typeof make>
>()('api/EventRsvpsRepository') {
  static readonly Default = Layer.effect(EventRsvpsRepository, make);
}
