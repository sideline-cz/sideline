import {
  type Discord,
  type Event,
  EventRpcGroup,
  EventRpcModels,
  EventRsvp,
  type EventType,
  type GroupModel,
  type RosterModel,
  Team,
  TeamMember,
  type TrainingType,
  User,
} from '@sideline/domain';
import { LogicError, Options, Schemas } from '@sideline/effect-lib';
import {
  Array,
  Data,
  DateTime,
  Effect,
  flow,
  Layer,
  Metric,
  Option,
  Schema,
  ServiceMap,
} from 'effect';
import { SqlClient, SqlSchema } from 'effect/unstable/sql';
import { rsvpSubmissionsTotal } from '~/metrics.js';
import { ChannelEventDividersRepository } from '~/repositories/ChannelEventDividersRepository.js';
import { DiscordChannelMappingRepository } from '~/repositories/DiscordChannelMappingRepository.js';
import { EventRosterRequestsRepository } from '~/repositories/EventRosterRequestsRepository.js';
import { EventRostersRepository } from '~/repositories/EventRostersRepository.js';
import { EventRsvpsRepository } from '~/repositories/EventRsvpsRepository.js';
import { EventSyncEventsRepository } from '~/repositories/EventSyncEventsRepository.js';
import { EventsRepository } from '~/repositories/EventsRepository.js';
import { EventTypesRepository } from '~/repositories/EventTypesRepository.js';
import { eventDayOrder, eventVisibleNow } from '~/repositories/eventVisibility.js';
import { GroupsRepository } from '~/repositories/GroupsRepository.js';
import { resolvedLockHours } from '~/repositories/lockResolution.js';
import { NotificationsRepository } from '~/repositories/NotificationsRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamSettingsRepository } from '~/repositories/TeamSettingsRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { TrainingTypesRepository } from '~/repositories/TrainingTypesRepository.js';
import { EventRosterProvisioningService } from '~/services/EventRosterProvisioningService.js';
import { emitTrainingClaimRequestIfApplicable } from '~/services/TrainingClaimEmitter.js';
import { eventRsvpOpen, rsvpClosesAtOf } from '~/utils/allDayRsvpWindow.js';
import {
  attendingGenderCountsFor,
  foldAttendingGenderCounts,
} from '~/utils/attendingGenderCounts.js';
import { parseLocalDateTime } from '~/utils/eventDateText.js';
import { requireCompleteProfile } from '~/utils/requireCompleteProfile.js';
import {
  isLeavingRequiredNoteResponse,
  isRsvpMessageRequiredAndMissing,
} from '~/utils/rsvpMessageRequired.js';
import { constructEvent } from './events.js';
import { cancelEvent, getManageableEvents, updateEvent } from './manage.js';

class NoChanges extends Data.TaggedError('NoChanges')<{
  count: 0;
}> {
  static make = () => new NoChanges({ count: 0 });
}

class TeamMemberLookup extends Schema.Class<TeamMemberLookup>('TeamMemberLookup')({
  id: TeamMember.TeamMemberId,
  name: Schema.OptionFromNullOr(Schema.String),
  nickname: Schema.OptionFromNullOr(Schema.String),
  display_name: Schema.OptionFromNullOr(Schema.String),
  username: Schema.OptionFromNullOr(Schema.String),
  // Task 3 (`.work-plans/discord-full-onboarding.md`) — the profile-completeness gate reads both
  // off this same lookup, so gated writers (`Event/SubmitRsvp`, `Event/ClaimTraining`) add no
  // extra query. `require_complete_profile` comes from a `LEFT JOIN team_settings`; a team with
  // no `team_settings` row decodes as `None`, which the helper treats as "off". Every one of this
  // class's five SELECTs carries both columns — three of them (`UnclaimTraining`,
  // `Approve`/`DeclineRosterRequest`) are not gated and simply carry unread columns; that is the
  // price of one shared lookup class.
  is_profile_complete: Schema.Boolean,
  require_complete_profile: Schema.OptionFromNullOr(Schema.Boolean),
}) {}

const getRsvpCounts = (
  rsvps: ServiceMap.Service.Shape<typeof EventRsvpsRepository>,
  eventId: Event.EventId,
  events: ServiceMap.Service.Shape<typeof EventsRepository>,
) =>
  Effect.Do.pipe(
    Effect.bind('counts', () => rsvps.countRsvpsByEventId(eventId)),
    Effect.bind('event', () =>
      events.findEventByIdWithDetails(eventId).pipe(Effect.map(Option.getOrUndefined)),
    ),
    Effect.map(({ counts, event }) => {
      let yesCount = 0;
      let noCount = 0;
      let maybeCount = 0;
      for (const c of counts) {
        if (c.response === 'yes') yesCount = c.count;
        else if (c.response === 'no') noCount = c.count;
        // `maybe` only — NOT lumped with `coming_later`. The two are distinct user-visible
        // answers now, so a field named `maybeCount` must mean exactly `maybe` on every surface.
        else if (c.response === 'maybe') maybeCount = c.count;
      }
      const canRsvp =
        event !== undefined && eventRsvpOpen(event, event.timezone, DateTime.nowUnsafe());
      return new EventRpcModels.RsvpCountsResult({ yesCount, noCount, maybeCount, canRsvp });
    }),
  );

class TeamLookupResult extends Schema.Class<TeamLookupResult>('TeamLookupResult')({
  id: Team.TeamId,
}) {}

class UserLookupResult extends Schema.Class<UserLookupResult>('UserLookupResult')({
  id: User.UserId,
  team_member_id: TeamMember.TeamMemberId,
}) {}

const createEvent = (
  sql: SqlClient.SqlClient,
  events: ServiceMap.Service.Shape<typeof EventsRepository>,
  members: ServiceMap.Service.Shape<typeof TeamMembersRepository>,
  trainingTypes: ServiceMap.Service.Shape<typeof TrainingTypesRepository>,
  teamSettings: ServiceMap.Service.Shape<typeof TeamSettingsRepository>,
  input: {
    readonly guild_id: Discord.Snowflake;
    readonly discord_user_id: Discord.Snowflake;
    readonly event_type: Event.EventType;
    readonly event_type_id: Option.Option<EventType.EventTypeId>;
    readonly title: string;
    readonly start_at: string;
    readonly end_at: Option.Option<string>;
    readonly location: Option.Option<string>;
    readonly location_url: Option.Option<string>;
    readonly description: Option.Option<string>;
    readonly training_type_id: Option.Option<TrainingType.TrainingTypeId>;
  },
) =>
  Effect.Do.pipe(
    Effect.bind('teamId', () =>
      SqlSchema.findOne({
        Request: Schema.String,
        Result: TeamLookupResult,
        execute: (guildId) => sql`SELECT id FROM teams WHERE guild_id = ${guildId}`,
      })(input.guild_id).pipe(
        Effect.catchTag(
          ['SqlError', 'SchemaError'],
          LogicError.withMessage(
            (e) => `Failed looking up team for guild ${input.guild_id}: ${e.message}`,
          ),
        ),
        Effect.catchTag('NoSuchElementError', () =>
          Effect.fail(new EventRpcModels.CreateEventNotMember()),
        ),
        Effect.map((result) => result.id),
      ),
    ),
    Effect.bind('userLookup', ({ teamId }) =>
      SqlSchema.findOne({
        Request: Schema.Struct({
          discord_user_id: Schema.String,
          team_id: Schema.String,
        }),
        Result: UserLookupResult,
        execute: (i) => sql`
          SELECT u.id, tm.id AS team_member_id FROM team_members tm
          JOIN users u ON u.id = tm.user_id
          WHERE u.discord_id = ${i.discord_user_id} AND tm.team_id = ${i.team_id}
        `,
      })({
        discord_user_id: input.discord_user_id,
        team_id: teamId,
      }).pipe(
        Effect.catchTag(
          ['SqlError', 'SchemaError'],
          LogicError.withMessage(
            (e) => `Failed looking up user ${input.discord_user_id} in team: ${e.message}`,
          ),
        ),
        Effect.catchTag('NoSuchElementError', () =>
          Effect.fail(new EventRpcModels.CreateEventNotMember()),
        ),
      ),
    ),
    Effect.bind('membership', ({ teamId, userLookup }) =>
      members
        .findMembershipByIds(teamId, userLookup.id)
        .pipe(Effect.flatMap(Options.toEffect(() => new EventRpcModels.CreateEventNotMember()))),
    ),
    Effect.tap(({ membership }) =>
      membership.permissions.includes('event:create')
        ? Effect.void
        : Effect.fail(new EventRpcModels.CreateEventForbidden()),
    ),
    // The form text is the team's wall clock, never UTC.
    Effect.bind('timezone', ({ teamId }) =>
      teamSettings.findByTeamId(teamId).pipe(
        Effect.map(
          Option.match({
            onNone: () => 'Europe/Prague',
            onSome: (settings) => settings.timezone,
          }),
        ),
      ),
    ),
    Effect.bind('parsedStartAt', ({ timezone }) =>
      Effect.fromOption(parseLocalDateTime(input.start_at, timezone)),
    ),
    Effect.catchTag('NoSuchElementError', () =>
      Effect.fail(new EventRpcModels.CreateEventInvalidDate()),
    ),
    Effect.bind('parsedEndAt', ({ timezone }) =>
      input.end_at.pipe(
        Option.map((text) => parseLocalDateTime(text, timezone)),
        Option.map(Option.map(Effect.succeed)),
        Option.map(
          Option.getOrElse(() => Effect.fail(new EventRpcModels.CreateEventInvalidDate())),
        ),
        Options.extractEffect,
      ),
    ),
    Effect.bind('validatedTrainingTypeId', ({ teamId }) =>
      input.event_type !== 'training'
        ? Effect.succeed(Option.none<TrainingType.TrainingTypeId>())
        : Option.match(input.training_type_id, {
            onNone: () => Effect.succeed(Option.none<TrainingType.TrainingTypeId>()),
            onSome: (ttId) =>
              trainingTypes.findTrainingTypeById(ttId).pipe(
                Effect.flatMap(
                  Option.match({
                    onNone: () => Effect.fail(new EventRpcModels.CreateEventForbidden()),
                    onSome: (tt) =>
                      tt.team_id === teamId
                        ? Effect.succeed(Option.some(ttId))
                        : Effect.fail(new EventRpcModels.CreateEventForbidden()),
                  }),
                ),
              ),
          }),
    ),
    // Inherit owner/member groups from the training type when not provided.
    Effect.bind('resolvedGroups', ({ validatedTrainingTypeId }) =>
      Option.match(validatedTrainingTypeId, {
        onNone: () =>
          Effect.succeed({
            ownerGroupId: Option.none<GroupModel.GroupId>(),
            memberGroupId: Option.none<GroupModel.GroupId>(),
          }),
        onSome: (ttId) =>
          trainingTypes.findTrainingTypeById(ttId).pipe(
            Effect.map(
              Option.match({
                onNone: () => ({
                  ownerGroupId: Option.none<GroupModel.GroupId>(),
                  memberGroupId: Option.none<GroupModel.GroupId>(),
                }),
                onSome: (tt) => ({
                  ownerGroupId: tt.owner_group_id,
                  memberGroupId: tt.member_group_id,
                }),
              }),
            ),
          ),
      }),
    ),
    Effect.bind(
      'event',
      ({
        teamId,
        userLookup,
        parsedStartAt,
        parsedEndAt,
        validatedTrainingTypeId,
        resolvedGroups,
      }) =>
        events
          .insertEvent({
            teamId,
            trainingTypeId: validatedTrainingTypeId,
            eventType: input.event_type,
            // Kept required on the wire (bot ships before server) — see
            // `EventRpcGroup.CreateEvent`'s doc comment. A foreign/deleted id is discarded by
            // the trigger regardless (AGENTS.md ownership statement), so no app-side
            // team-ownership re-check is needed here either.
            eventTypeId: input.event_type_id,
            title: input.title,
            description: input.description,
            startAt: parsedStartAt,
            endAt: parsedEndAt,
            location: input.location,
            locationUrl: input.location_url,
            createdBy: userLookup.team_member_id,
            ownerGroupId: resolvedGroups.ownerGroupId,
            memberGroupId: resolvedGroups.memberGroupId,
          })
          .pipe(
            Effect.catchTag(
              'NoSuchElementError',
              LogicError.withMessage(
                () => `Failed inserting event "${input.title}" — no row returned`,
              ),
            ),
          ),
    ),
    Effect.tap(({ teamId, event }) =>
      emitTrainingClaimRequestIfApplicable({
        teamId,
        eventId: event.id,
        eventType: event.event_type,
        ownerGroupId: event.owner_group_id,
        title: event.title,
        description: event.description,
        startAt: event.start_at,
        endAt: event.end_at,
        location: event.location,
        locationUrl: event.location_url,
        allDay: event.all_day,
      }),
    ),
    Effect.tap(({ event }) =>
      events
        .markEventPersonalMessagesDirty(event.id)
        .pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning('Failed to mark personal messages dirty after create', cause),
          ),
        ),
    ),
    Effect.map(
      ({ event }) =>
        new EventRpcModels.CreateEventResult({
          event_id: event.id,
          title: event.title,
        }),
    ),
  );

/** The repositories `./manage.ts` needs. Bound from the gathered services so the handlers' own
 *  requirements stay empty and nothing leaks into `run.ts`. */
const eventWriteServices = (svc: {
  readonly events: ServiceMap.Service.Shape<typeof EventsRepository>;
  readonly rsvps: ServiceMap.Service.Shape<typeof EventRsvpsRepository>;
  readonly members: ServiceMap.Service.Shape<typeof TeamMembersRepository>;
  readonly groups: ServiceMap.Service.Shape<typeof GroupsRepository>;
  readonly trainingTypesRepo: ServiceMap.Service.Shape<typeof TrainingTypesRepository>;
  readonly teamsRepo: ServiceMap.Service.Shape<typeof TeamsRepository>;
  readonly teamSettings: ServiceMap.Service.Shape<typeof TeamSettingsRepository>;
  readonly notifications: ServiceMap.Service.Shape<typeof NotificationsRepository>;
}) =>
  ServiceMap.make(EventsRepository, svc.events).pipe(
    ServiceMap.add(EventRsvpsRepository, svc.rsvps),
    ServiceMap.add(TeamMembersRepository, svc.members),
    ServiceMap.add(GroupsRepository, svc.groups),
    ServiceMap.add(TrainingTypesRepository, svc.trainingTypesRepo),
    ServiceMap.add(TeamsRepository, svc.teamsRepo),
    ServiceMap.add(TeamSettingsRepository, svc.teamSettings),
    ServiceMap.add(NotificationsRepository, svc.notifications),
  );

// ---------------------------------------------------------------------------
// All services gathered upfront; handlers are built in a single Effect.map step
// to avoid TypeScript's TS2589 "type instantiation excessively deep" error that
// occurs when Effect.Do.pipe accumulates 30+ sequential Effect.let steps.
// ---------------------------------------------------------------------------
export const EventsRpcLive = EventRpcGroup.EventRpcGroup.toLayer(
  Effect.all({
    events: EventsRepository.asEffect(),
    rsvps: EventRsvpsRepository.asEffect(),
    syncEvents: EventSyncEventsRepository.asEffect(),
    members: TeamMembersRepository.asEffect(),
    groups: GroupsRepository.asEffect(),
    sql: SqlClient.SqlClient.asEffect(),
    trainingTypesRepo: TrainingTypesRepository.asEffect(),
    eventTypesRepo: EventTypesRepository.asEffect(),
    teamsRepo: TeamsRepository.asEffect(),
    teamSettings: TeamSettingsRepository.asEffect(),
    channelDividers: ChannelEventDividersRepository.asEffect(),
    mappingRepo: DiscordChannelMappingRepository.asEffect(),
    eventRosters: EventRostersRepository.asEffect(),
    rosterRequests: EventRosterRequestsRepository.asEffect(),
    provisioning: EventRosterProvisioningService.asEffect(),
    notifications: NotificationsRepository.asEffect(),
  }).pipe(
    Effect.map((svc) => ({
      'Event/GetUnprocessedEvents': ({ limit }: { readonly limit: number }) =>
        svc.syncEvents.findUnprocessed(limit).pipe(
          Effect.map(Array.map(flow(constructEvent))),
          Effect.tap((events) =>
            Array.isArrayEmpty(events) ? Effect.fail(NoChanges.make()) : Effect.void,
          ),
          Effect.tap((events) =>
            Effect.logInfo(`Collected ${events.length} event sync events from database.`),
          ),
          Effect.flatMap(Effect.all),
          Effect.tap((events) =>
            Effect.logInfo(`Successfully mapped ${events.length} event sync events from database.`),
          ),
          Effect.catchTag('NoChanges', () => Effect.succeed(Array.empty())),
        ),

      'Event/MarkEventProcessed': ({ id }: { readonly id: string }) =>
        svc.syncEvents.markProcessed(id),

      'Event/MarkEventFailed': ({ id, error }: { readonly id: string; readonly error: string }) =>
        svc.syncEvents.markFailed(id, error),

      'Event/SaveDiscordMessageId': ({
        event_id,
        discord_channel_id,
        discord_message_id,
      }: {
        readonly event_id: Event.EventId;
        readonly discord_channel_id: Discord.Snowflake;
        readonly discord_message_id: Discord.Snowflake;
      }) => svc.events.saveDiscordMessageId(event_id, discord_channel_id, discord_message_id),

      'Event/GetDiscordMessageId': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.events.getDiscordMessageId(event_id).pipe(
          Effect.map(
            Option.flatMap((row) =>
              Option.all({
                discord_channel_id: row.discord_channel_id,
                discord_message_id: row.discord_message_id,
              }).pipe(Option.map((ids) => new EventRpcModels.EventDiscordMessage(ids))),
            ),
          ),
        ),

      'Event/GetChannelsWithStoredMessages': () => svc.events.findAllChannelsWithStoredMessages(),

      'Event/GetUnpostedUpcomingByChannel': ({
        discord_channel_id,
      }: {
        readonly discord_channel_id: Discord.Snowflake;
      }) =>
        svc.events
          .findUnpostedUpcomingByChannel(discord_channel_id)
          .pipe(Effect.map(Array.map((row) => row.event_id))),

      'Event/SubmitRsvp': ({
        event_id,
        team_id,
        discord_user_id,
        response,
        message,
        clearMessage,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly discord_user_id: Discord.Snowflake;
        readonly response: EventRsvp.RsvpResponse;
        readonly message: Option.Option<string>;
        readonly clearMessage: boolean;
      }) =>
        Effect.Do.pipe(
          Effect.tap(() =>
            Effect.logInfo('Submitting Rsvp Info', {
              event_id,
              team_id,
              discord_user_id,
              response,
              message,
            }),
          ),
          // Task 2 (`.work-plans/discord-full-onboarding.md`) — `member` is bound BEFORE `event`
          // and the deadline tap below, not after. The profile gate (Task 3) reads off `member`
          // and must report before any other precondition, so an incomplete profile is reported
          // as itself rather than as `RsvpEventNotFound` / `RsvpDeadlinePassed`. This also matches
          // `Event/ClaimTraining`'s existing order in this same file (it already binds `member`
          // first). Behaviour change: a non-member now fails `RsvpMemberNotFound` where they
          // previously failed `RsvpEventNotFound` (deleted event) or `RsvpDeadlinePassed` (closed
          // event) — strictly more accurate.
          Effect.bind('member', () =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                discord_user_id: Schema.String,
                team_id: Schema.String,
              }),
              Result: TeamMemberLookup,
              execute: (input) => svc.sql`
                SELECT tm.id,
                       u.name,
                       u.discord_nickname AS nickname,
                       u.discord_display_name AS display_name,
                       u.username,
                       u.is_profile_complete,
                       ts.require_complete_profile
                FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
              `,
            })({
              discord_user_id,
              team_id,
            }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.RsvpMemberNotFound()),
              ),
              Effect.mapError(() => new EventRpcModels.RsvpMemberNotFound()),
            ),
          ),
          Effect.tap(({ member }) =>
            requireCompleteProfile({
              requiredByTeam: Option.getOrElse(member.require_complete_profile, () => false),
              isProfileComplete: member.is_profile_complete,
              incomplete: new EventRpcModels.RsvpProfileIncomplete(),
            }),
          ),
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(
              Effect.tap((event) => Effect.logInfo('Found event by id', event)),
              Effect.flatMap(Options.toEffect(() => new EventRpcModels.RsvpEventNotFound())),
            ),
          ),
          // This site used to reject EVERY non-'active' status. Now
          // `!eventRsvpOpen(...)` is what stops a CANCELLED all-day event
          // from becoming RSVP-able here — the status guard inside
          // `allDayStillRsvpable` is mandatory (plan §4.5(a)), and
          // `eventRsvpOpen` still carries it, being a conjunction with
          // `eventAcceptsRsvp`. It additionally enforces the team's
          // configurable RSVP deadline. The error vocabulary for this surface
          // is unchanged (`RsvpDeadlinePassed`).
          Effect.tap(({ event }) =>
            !eventRsvpOpen(event, event.timezone, DateTime.nowUnsafe())
              ? Effect.fail(new EventRpcModels.RsvpDeadlinePassed())
              : Effect.void,
          ),
          Effect.tap(({ event, member }) =>
            Option.match(event.member_group_id, {
              onNone: () => Effect.void,
              onSome: (groupId) =>
                svc.groups
                  .getDescendantMemberIds(groupId)
                  .pipe(
                    Effect.flatMap((memberIds) =>
                      Array.contains(memberIds, member.id)
                        ? Effect.void
                        : Effect.fail(new EventRpcModels.RsvpNotGroupMember()),
                    ),
                  ),
            }),
          ),
          Effect.bind('priorRsvp', ({ member }) =>
            svc.rsvps.findRsvpByEventAndMember(event_id, member.id),
          ),
          // Leaving a note-requiring response (`coming_later` / `maybe`) for a different one must
          // not drag its mandatory note along — otherwise "Nevím" renders with a stale
          // "dorazím v 19:00" nobody wrote for it. Shared with the HTTP `submitRsvp` handler so
          // both surfaces agree on the transition.
          // MUST be derived BEFORE the required-note guard below, which consumes it: switching
          // between two note-requiring responses without a new note has to be rejected, not
          // silently blanked. See `rsvpMessageRequired.ts` for the full argument.
          Effect.let(
            'effectiveClear',
            ({ priorRsvp }) =>
              clearMessage ||
              isLeavingRequiredNoteResponse(
                response,
                message,
                Option.map(priorRsvp, (r) => r.response),
              ),
          ),
          Effect.tap(({ priorRsvp, effectiveClear }) =>
            isRsvpMessageRequiredAndMissing(
              response,
              effectiveClear,
              message,
              Option.flatMap(priorRsvp, (r) => r.message),
            )
              ? Effect.fail(new EventRpcModels.RsvpMessageRequired())
              : Effect.void,
          ),
          Effect.bind('upsertResult', ({ member, effectiveClear }) =>
            svc.rsvps.upsertRsvp(event_id, member.id, response, message, effectiveClear).pipe(
              Effect.catchTag(
                'NoSuchElementError',
                LogicError.withMessage(
                  () => `Failed upserting RSVP for event ${event_id} — no row returned`,
                ),
              ),
              Effect.tap(() =>
                Metric.update(Metric.withAttributes(rsvpSubmissionsTotal, { response }), 1),
              ),
            ),
          ),
          // Best-effort: reset missed RSVP streak on any response
          Effect.tap(({ member }) =>
            svc.members
              .resetMissedRsvps(member.id)
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning('Failed to reset missed RSVPs, continuing', cause),
                ),
              ),
          ),
          // Mark personal messages dirty for all surfaces to reconcile after RSVP
          Effect.tap(() =>
            svc.events
              .markEventPersonalMessagesDirty(event_id)
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning('Failed to mark personal messages dirty after RSVP', cause),
                ),
              ),
          ),
          // Best-effort: call provisioning after RSVP — failure must NOT fail the write
          Effect.tap(({ event, member, upsertResult }) =>
            svc.provisioning
              .onRsvp({
                teamId: team_id,
                event: {
                  id: event.id,
                  owner_group_id: event.owner_group_id,
                  member_group_id: event.member_group_id,
                  title: event.title,
                  start_at: event.start_at,
                  all_day: event.all_day,
                },
                memberId: member.id,
                discordUserId: Option.some(discord_user_id),
                priorResponse: upsertResult.priorResponse,
                newResponse: response,
                displayName: member.name,
              })
              .pipe(
                Effect.catchCause((cause) =>
                  Effect.logWarning(
                    'EventRosterProvisioningService.onRsvp best-effort error in SubmitRsvp RPC',
                    cause,
                  ),
                ),
              ),
          ),
          Effect.bind('counts', () => getRsvpCounts(svc.rsvps, event_id, svc.events)),
          Effect.let(
            'isLateRsvp',
            ({ event, upsertResult }) =>
              Option.isSome(event.reminder_sent_at) &&
              (Option.isNone(upsertResult.priorResponse) ||
                Option.exists(upsertResult.priorResponse, (r) => r !== response)),
          ),
          // The channel post announces CHANGED answers only — a first answer after the reminder
          // is not a change, it is the answer the reminder asked for. `isLateRsvp` keeps the
          // wider meaning for the ephemeral hint. `maybe` and `coming_later` are now distinct,
          // genuinely user-visible responses ("Nevím" vs "Přijdu později"), so switching between
          // them SHOULD announce to the late-RSVP channel like any other change.
          Effect.let(
            'isLateRsvpChange',
            ({ event, upsertResult }) =>
              Option.isSome(event.reminder_sent_at) &&
              Option.exists(upsertResult.priorResponse, (r) => r !== response),
          ),
          // `Some` ⇔ channel configured AND this was a real change. Gating here rather than on a
          // new wire field means the fix lands with the server deploy, not the bot.
          Effect.bind('lateRsvpChannelId', ({ isLateRsvpChange }) =>
            isLateRsvpChange
              ? svc.teamSettings.findLateRsvpChannelId(team_id)
              : Effect.succeed(Option.none<Discord.Snowflake>()),
          ),
          Effect.map(
            ({ counts, isLateRsvp, lateRsvpChannelId, upsertResult, member }) =>
              new EventRpcModels.SubmitRsvpResult({
                yesCount: counts.yesCount,
                noCount: counts.noCount,
                maybeCount: counts.maybeCount,
                canRsvp: counts.canRsvp,
                isLateRsvp,
                lateRsvpChannelId,
                previousResponse: Option.filter(
                  upsertResult.priorResponse,
                  Schema.is(EventRsvp.RsvpResponse),
                ),
                message: upsertResult.row.message,
                userName: member.name,
                userNickname: member.nickname,
                userDisplayName: member.display_name,
                userUsername: member.username,
              }),
          ),
        ),

      'Event/GetRsvpMessage': ({
        event_id,
        team_id,
        discord_user_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly discord_user_id: Discord.Snowflake;
      }) => svc.rsvps.findRsvpMessageByEventAndDiscordUser(event_id, team_id, discord_user_id),

      'Event/GetRsvpCounts': ({ event_id }: { readonly event_id: Event.EventId }) =>
        getRsvpCounts(svc.rsvps, event_id, svc.events),

      'Event/GetEventEmbedInfo': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.events.findEventByIdWithDetails(event_id).pipe(
          Effect.map(
            Option.map(
              (row) =>
                new EventRpcModels.EventEmbedInfo({
                  title: row.title,
                  description: row.description,
                  image_url: row.image_url,
                  start_at: row.start_at,
                  end_at: row.end_at,
                  location: row.location,
                  location_url: row.location_url,
                  event_type: row.event_type,
                  all_day: row.all_day,
                  status: row.status,
                  event_type_name: Option.map(row.event_type_id, () => row.event_type_name),
                  event_type_color: row.event_type_color,
                }),
            ),
          ),
        ),

      'Event/GetChannelEvents': ({
        discord_channel_id,
      }: {
        readonly discord_channel_id: Discord.Snowflake;
      }) =>
        svc.events.findEventsByChannelId(discord_channel_id).pipe(
          Effect.map(
            Array.map(
              (row) =>
                new EventRpcModels.ChannelEventEntry({
                  event_id: row.event_id,
                  team_id: row.team_id,
                  title: row.title,
                  description: row.description,
                  image_url: row.image_url,
                  start_at: row.start_at,
                  end_at: row.end_at,
                  location: row.location,
                  location_url: row.location_url,
                  event_type: row.event_type,
                  status: row.status,
                  discord_message_id: row.discord_message_id,
                  all_day: row.all_day,
                  event_type_name: Option.map(row.event_type_id, () => row.event_type_name),
                  event_type_color: row.event_type_color,
                }),
            ),
          ),
        ),

      'Event/RepointChannelEvents': ({
        team_id,
        old_channel_id,
        new_channel_id,
      }: {
        readonly team_id: Team.TeamId;
        readonly old_channel_id: Option.Option<Discord.Snowflake>;
        readonly new_channel_id: Option.Option<Discord.Snowflake>;
      }) =>
        svc.events.repointChannelEvents(team_id, old_channel_id, new_channel_id).pipe(
          Effect.map(
            Array.map(
              (row) =>
                new EventRpcModels.MovedEventRow({
                  event_id: row.event_id,
                  old_message_id: row.old_message_id,
                }),
            ),
          ),
        ),

      'Event/GetRsvpAttendees': ({
        event_id,
        offset,
        limit,
      }: {
        readonly event_id: Event.EventId;
        readonly offset: number;
        readonly limit: number;
      }) =>
        Effect.Do.pipe(
          Effect.bind('attendees', () => svc.rsvps.findRsvpAttendeesPage(event_id, offset, limit)),
          Effect.bind('total', () => svc.rsvps.countRsvpTotal(event_id)),
          Effect.map(
            ({ attendees, total }) =>
              new EventRpcModels.RsvpAttendeesResult({
                attendees: Array.map(
                  attendees,
                  (row) =>
                    new EventRpcModels.RsvpAttendeeEntry({
                      discord_id: row.discord_id,
                      name: row.member_name,
                      nickname: row.nickname,
                      username: row.username,
                      display_name: row.display_name,
                      response: row.response,
                      message: row.message,
                    }),
                ),
                total,
              }),
          ),
        ),

      'Event/GetRsvpReminderSummary': ({ event_id }: { readonly event_id: Event.EventId }) =>
        Effect.Do.pipe(
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(Effect.map(Option.getOrUndefined)),
          ),
          Effect.bind('settings', ({ event }) =>
            event ? svc.teamSettings.findByTeamId(event.team_id) : Effect.succeed(Option.none()),
          ),
          Effect.bind('counts', () => svc.rsvps.countRsvpsByEventId(event_id)),
          Effect.bind('nonResponders', ({ event, settings }) =>
            event
              ? svc.rsvps
                  .findNonRespondersByEventId(
                    event_id,
                    event.team_id,
                    event.member_group_id,
                    Option.match(settings, { onNone: () => 4, onSome: (s) => s.max_missed_rsvps }),
                  )
                  // Setting 2: this RPC exists solely to drive the reminder DM
                  // (handleRsvpReminder.ts is its only consumer). Members who opted out
                  // of reminder DMs (for this event's bucket) are dropped HERE, not in
                  // findNonResponders — the admin-facing getNonResponders endpoint and the
                  // missed-RSVP accounting must keep seeing them. See plan §6.7.
                  .pipe(Effect.map(Array.filter((nr) => nr.reminder_dms_enabled)))
              : Effect.succeed([]),
          ),
          Effect.bind('yesAttendees', ({ event }) =>
            svc.rsvps.findYesAttendeesForEmbed(
              event_id,
              50,
              event ? event.member_group_id : Option.none(),
            ),
          ),
          Effect.map(({ counts, nonResponders, yesAttendees }) => {
            let yesCount = 0;
            let noCount = 0;
            let maybeCount = 0;
            for (const c of counts) {
              if (c.response === 'yes') yesCount = c.count;
              else if (c.response === 'no') noCount = c.count;
              // `maybe` only — see the note in `getRsvpCounts` above.
              else if (c.response === 'maybe') maybeCount = c.count;
            }
            return new EventRpcModels.RsvpReminderSummary({
              yesCount,
              noCount,
              maybeCount,
              nonResponders: Array.map(
                nonResponders,
                (nr) =>
                  new EventRpcModels.NonResponderRpcEntry({
                    discord_id: nr.discord_id,
                    name: nr.member_name,
                    nickname: nr.nickname,
                    username: nr.username,
                    display_name: nr.display_name,
                  }),
              ),
              yesAttendees: Array.map(
                yesAttendees,
                (a) =>
                  new EventRpcModels.NonResponderRpcEntry({
                    discord_id: a.discord_id,
                    name: a.member_name,
                    nickname: a.nickname,
                    username: a.username,
                    display_name: a.display_name,
                  }),
              ),
            });
          }),
        ),

      'Event/GetUpcomingGuildEvents': ({
        guild_id,
        offset,
        limit,
      }: {
        readonly guild_id: Discord.Snowflake;
        readonly offset: number;
        readonly limit: number;
      }) =>
        Effect.Do.pipe(
          Effect.bind('teamId', () =>
            SqlSchema.findOne({
              Request: Schema.String,
              Result: TeamLookupResult,
              execute: (guildId) => svc.sql`SELECT id FROM teams WHERE guild_id = ${guildId}`,
            })(guild_id).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.GuildNotFound()),
              ),
              Effect.mapError(() => new EventRpcModels.GuildNotFound()),
              Effect.map((r) => r.id),
            ),
          ),
          Effect.bind('rows', () => svc.events.findUpcomingByGuildId(guild_id, offset, limit)),
          Effect.bind('total', () => svc.events.countUpcomingByGuildId(guild_id)),
          Effect.map(
            ({ teamId, rows, total }) =>
              new EventRpcModels.GuildEventListResult({
                events: Array.map(
                  rows,
                  (row) =>
                    new EventRpcModels.GuildEventListEntry({
                      event_id: row.event_id,
                      title: row.title,
                      start_at: row.start_at,
                      end_at: row.end_at,
                      location: row.location,
                      location_url: row.location_url,
                      event_type: row.event_type,
                      yes_count: row.yes_count,
                      no_count: row.no_count,
                      maybe_count: row.maybe_count,
                      all_day: row.all_day,
                      event_type_name: Option.map(row.event_type_id, () => row.event_type_name),
                      event_type_color: row.event_type_color,
                    }),
                ),
                total,
                team_id: teamId,
              }),
          ),
        ),

      'Event/GetLoggableTrainingEvents': ({ guild_id }: { readonly guild_id: Discord.Snowflake }) =>
        SqlSchema.findOne({
          Request: Schema.String,
          Result: TeamLookupResult,
          execute: (guildId) => svc.sql`SELECT id FROM teams WHERE guild_id = ${guildId}`,
        })(guild_id).pipe(
          Effect.catchTag('NoSuchElementError', () =>
            Effect.fail(new EventRpcModels.GuildNotFound()),
          ),
          Effect.mapError(() => new EventRpcModels.GuildNotFound()),
          Effect.flatMap(() => svc.events.findLoggableTrainingsByGuildId(guild_id)),
          Effect.map(
            Array.map(
              (row) =>
                new EventRpcModels.GuildEventListEntry({
                  event_id: row.event_id,
                  title: row.title,
                  start_at: row.start_at,
                  end_at: row.end_at,
                  location: row.location,
                  location_url: row.location_url,
                  event_type: row.event_type,
                  yes_count: row.yes_count,
                  no_count: row.no_count,
                  maybe_count: row.maybe_count,
                  all_day: row.all_day,
                  // `findLoggableTrainingsByGuild` already gates `event_type = 'training'` and
                  // is kind-routed behaviour, not rendering — deliberately left unjoined (see
                  // AGENTS.md ownership statement).
                  event_type_name: Option.none(),
                  event_type_color: Option.none(),
                }),
            ),
          ),
        ),

      'Event/GetUpcomingEventsForUser': ({
        guild_id,
        discord_user_id,
        offset,
        limit,
      }: {
        readonly guild_id: Discord.Snowflake;
        readonly discord_user_id: Discord.Snowflake;
        readonly offset: number;
        readonly limit: number;
      }) =>
        Effect.Do.pipe(
          Effect.bind('teamId', () =>
            SqlSchema.findOne({
              Request: Schema.String,
              Result: TeamLookupResult,
              execute: (guildId) => svc.sql`SELECT id FROM teams WHERE guild_id = ${guildId}`,
            })(guild_id).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.GuildNotFound()),
              ),
              Effect.tapError((err) => Effect.logWarning('Guild lookup failed', err)),
              Effect.mapError(() => new EventRpcModels.GuildNotFound()),
              Effect.map((r) => r.id),
            ),
          ),
          Effect.bind('member', ({ teamId }) =>
            SqlSchema.findOne({
              Request: Schema.Struct({ discord_user_id: Schema.String, team_id: Schema.String }),
              Result: Schema.Struct({
                id: TeamMember.TeamMemberId,
                show_attendee_list: Schema.Boolean,
              }),
              execute: (input) => svc.sql`
                SELECT tm.id, tm.show_attendee_list FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
                  AND tm.active = true
              `,
            })({ discord_user_id, team_id: teamId }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.RsvpMemberNotFound()),
              ),
              Effect.tapError((err) => Effect.logWarning('Member lookup failed', err)),
              Effect.mapError(() => new EventRpcModels.RsvpMemberNotFound()),
            ),
          ),
          Effect.bind('rows', ({ teamId, member }) =>
            SqlSchema.findAll({
              Request: Schema.Struct({
                team_id: Schema.String,
                team_member_id: Schema.String,
                offset: Schema.Number,
                limit: Schema.Number,
              }),
              Result: Schema.Struct({
                event_id: Schema.String,
                team_id: Schema.String,
                title: Schema.String,
                description: Schema.OptionFromNullOr(Schema.String),
                image_url: Schema.OptionFromNullOr(Schema.String),
                start_at: Schemas.DateTimeFromDate,
                end_at: Schema.OptionFromNullOr(Schemas.DateTimeFromDate),
                location: Schema.OptionFromNullOr(Schema.String),
                location_url: Schema.OptionFromNullOr(Schema.String),
                event_type: Schema.String,
                yes_count: Schema.Number,
                no_count: Schema.Number,
                maybe_count: Schema.Number,
                coming_later_count: Schema.Number,
                my_response: Schema.OptionFromNullOr(EventRsvp.RsvpResponse),
                my_message: Schema.OptionFromNullOr(Schema.String),
                all_day: Schema.Boolean,
                status: Schema.String,
                start_date: Schema.String,
                end_date: Schema.String,
                rsvp_lock_hours_before: Schema.OptionFromNullOr(Schema.Int),
              }),
              execute: (input) => svc.sql`
                SELECT
                  e.id AS event_id,
                  e.team_id,
                  e.title,
                  e.description,
                  e.image_url,
                  e.start_at,
                  e.end_at,
                  e.location,
                  e.location_url,
                  e.event_type,
                  e.all_day,
                  e.status,
                  COALESCE(SUM(CASE WHEN er.response = 'yes' THEN 1 ELSE 0 END), 0)::int AS yes_count,
                  COALESCE(SUM(CASE WHEN er.response = 'no' THEN 1 ELSE 0 END), 0)::int AS no_count,
                  COALESCE(SUM(CASE WHEN er.response = 'maybe' THEN 1 ELSE 0 END), 0)::int AS maybe_count,
                  COALESCE(SUM(CASE WHEN er.response = 'coming_later' THEN 1 ELSE 0 END), 0)::int AS coming_later_count,
                  my_rsvp.response AS my_response,
                  my_rsvp.message AS my_message,
                  (e.start_at AT TIME ZONE COALESCE(ts.timezone, 'Europe/Prague'))::date::text
                      AS start_date,
                  (COALESCE(e.end_at, e.start_at)
                      AT TIME ZONE COALESCE(ts.timezone, 'Europe/Prague'))::date::text
                      AS end_date,
                  ${svc.sql.unsafe(resolvedLockHours('e', 'ts'))} AS rsvp_lock_hours_before
                FROM events e
                LEFT JOIN event_rsvps er ON er.event_id = e.id
                LEFT JOIN event_rsvps my_rsvp ON my_rsvp.event_id = e.id
                  AND my_rsvp.team_member_id = ${input.team_member_id}
                LEFT JOIN team_settings ts ON ts.team_id = e.team_id
                WHERE e.team_id = ${input.team_id}
                  AND ${svc.sql.unsafe(eventVisibleNow('e', "COALESCE(ts.timezone, 'Europe/Prague')"))}
                  AND (
                    e.member_group_id IS NULL
                    OR EXISTS (
                      WITH RECURSIVE descendant_groups AS (
                        SELECT id, 0 AS depth FROM groups WHERE id = e.member_group_id AND team_id = ${input.team_id}
                        UNION ALL
                        SELECT g.id, dg.depth + 1 FROM groups g JOIN descendant_groups dg ON g.parent_id = dg.id WHERE g.team_id = ${input.team_id} AND dg.depth < 32
                      )
                      SELECT 1 FROM group_members gm
                      WHERE gm.group_id IN (SELECT id FROM descendant_groups)
                        AND gm.team_member_id = ${input.team_member_id}
                    )
                  )
                GROUP BY e.id, my_rsvp.response, my_rsvp.message, ts.timezone,
                         ts.rsvp_lock_hours_before, ts.rsvp_lock_hours_before_overrides
                ORDER BY ${svc.sql.unsafe(eventDayOrder('e', "COALESCE(ts.timezone, 'Europe/Prague')"))}
                LIMIT ${input.limit} OFFSET ${input.offset}
              `,
            })({
              team_id: teamId,
              team_member_id: member.id,
              offset,
              limit,
            }).pipe(
              Effect.catchTag(
                ['SqlError', 'SchemaError'],
                LogicError.withMessage(
                  (e) => `Failed querying upcoming events for user: ${e.message}`,
                ),
              ),
            ),
          ),
          Effect.bind('total', ({ teamId, member }) =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                team_id: Schema.String,
                team_member_id: Schema.String,
              }),
              Result: Schema.Struct({ count: Schema.Number }),
              execute: (input) => svc.sql`
                SELECT COUNT(DISTINCT e.id)::int AS count
                FROM events e
                LEFT JOIN team_settings ts ON ts.team_id = e.team_id
                WHERE e.team_id = ${input.team_id}
                  AND ${svc.sql.unsafe(eventVisibleNow('e', "COALESCE(ts.timezone, 'Europe/Prague')"))}
                  AND (
                    e.member_group_id IS NULL
                    OR EXISTS (
                      WITH RECURSIVE descendant_groups AS (
                        SELECT id, 0 AS depth FROM groups WHERE id = e.member_group_id AND team_id = ${input.team_id}
                        UNION ALL
                        SELECT g.id, dg.depth + 1 FROM groups g JOIN descendant_groups dg ON g.parent_id = dg.id WHERE g.team_id = ${input.team_id} AND dg.depth < 32
                      )
                      SELECT 1 FROM group_members gm
                      WHERE gm.group_id IN (SELECT id FROM descendant_groups)
                        AND gm.team_member_id = ${input.team_member_id}
                    )
                  )
              `,
            })({
              team_id: teamId,
              team_member_id: member.id,
            }).pipe(
              Effect.catchTag(
                ['SqlError', 'SchemaError'],
                LogicError.withMessage(
                  (e) => `Failed counting upcoming events for user: ${e.message}`,
                ),
              ),
              Effect.catchTag(
                'NoSuchElementError',
                LogicError.withMessage(() => 'Count query returned no row'),
              ),
              Effect.map((r) => r.count),
            ),
          ),
          // First of the TWO producers of `UpcomingEventForUserEntry` (the other is
          // `rpc/guild/index.ts`'s `Guild/GetAllUpcomingEventsForUser`). Batched across every
          // row so the card list costs one extra query, not one per event.
          Effect.bind('genderCounts', ({ rows }) =>
            svc.rsvps
              .countAttendingGendersByEventIds(rows.map((r) => r.event_id))
              .pipe(Effect.map(foldAttendingGenderCounts)),
          ),
          Effect.map(
            ({ rows, total, teamId, member, genderCounts }) =>
              new EventRpcModels.UpcomingEventsForUserResult({
                events: Array.map(
                  rows,
                  (row) =>
                    new EventRpcModels.UpcomingEventForUserEntry({
                      event_id: row.event_id,
                      team_id: row.team_id,
                      title: row.title,
                      description: row.description,
                      image_url: row.image_url,
                      start_at: row.start_at,
                      end_at: row.end_at,
                      location: row.location,
                      location_url: row.location_url,
                      event_type: row.event_type,
                      yes_count: row.yes_count,
                      no_count: row.no_count,
                      maybe_count: row.maybe_count,
                      coming_later_count: row.coming_later_count,
                      my_response: row.my_response,
                      my_message: row.my_message,
                      all_day: row.all_day,
                      status: row.status,
                      start_date: Option.some(row.start_date),
                      end_date: Option.some(row.end_date),
                      // Computed in TYPESCRIPT, never in SQL: the `resolvedLockHours` fragment
                      // in the query above resolves only WHICH number applies (see
                      // `repositories/lockResolution.ts`); the arithmetic and every comparison
                      // against `now` live in `utils/allDayRsvpWindow.ts`.
                      rsvp_closes_at: rsvpClosesAtOf(row),
                      attending_gender_counts: attendingGenderCountsFor(genderCounts, row.event_id),
                      // ponytail: this raw inline query isn't one of task 3's six
                      // render-feeding `EventsRepository` queries and isn't joined to
                      // `event_types` — add the join here if this surface needs the name/color.
                      event_type_name: Option.none(),
                      event_type_color: Option.none(),
                    }),
                ),
                total,
                team_id: teamId,
                show_attendee_list: member.show_attendee_list,
              }),
          ),
        ),

      'Event/GetTrainingTypesByGuild': ({ guild_id }: { readonly guild_id: Discord.Snowflake }) =>
        svc.teamsRepo.findByGuildId(guild_id).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Array.empty<EventRpcModels.TrainingTypeChoice>()),
              onSome: (team) =>
                svc.trainingTypesRepo.findTrainingTypesByTeamId(team.id).pipe(
                  Effect.map(
                    Array.map(
                      (tt) =>
                        new EventRpcModels.TrainingTypeChoice({
                          id: tt.id,
                          name: tt.name,
                        }),
                    ),
                  ),
                ),
            }),
          ),
          Effect.catchDefect((defect) =>
            Effect.logError(defect).pipe(
              Effect.as(Array.empty<EventRpcModels.TrainingTypeChoice>()),
            ),
          ),
        ),

      'Event/GetEventTypesByGuild': ({ guild_id }: { readonly guild_id: Discord.Snowflake }) =>
        svc.teamsRepo.findByGuildId(guild_id).pipe(
          Effect.flatMap(
            Option.match({
              onNone: () => Effect.succeed(Array.empty<EventRpcModels.EventTypeChoice>()),
              onSome: (team) =>
                svc.eventTypesRepo.findEventTypesByTeamId(team.id).pipe(
                  Effect.map(
                    Array.map(
                      (et) =>
                        new EventRpcModels.EventTypeChoice({
                          id: et.id,
                          kind: et.kind,
                          name: et.name,
                        }),
                    ),
                  ),
                ),
            }),
          ),
          // An autocomplete must never fail the interaction.
          Effect.catchDefect((defect) =>
            Effect.logError(defect).pipe(Effect.as(Array.empty<EventRpcModels.EventTypeChoice>())),
          ),
        ),

      'Event/GetYesAttendeesForEmbed': ({
        event_id,
        limit,
        member_group_id,
      }: {
        readonly event_id: Event.EventId;
        readonly limit: number;
        readonly member_group_id: Option.Option<GroupModel.GroupId>;
      }) =>
        svc.rsvps.findYesAttendeesForEmbed(event_id, limit, member_group_id).pipe(
          Effect.map(
            Array.map(
              (row) =>
                new EventRpcModels.RsvpAttendeeEntry({
                  discord_id: row.discord_id,
                  name: row.member_name,
                  nickname: row.nickname,
                  username: row.username,
                  display_name: row.display_name,
                  response: row.response,
                  message: row.message,
                }),
            ),
          ),
        ),

      'Event/CreateEvent': (input: {
        readonly guild_id: Discord.Snowflake;
        readonly discord_user_id: Discord.Snowflake;
        readonly event_type: Event.EventType;
        readonly event_type_id: Option.Option<EventType.EventTypeId>;
        readonly title: string;
        readonly start_at: string;
        readonly end_at: Option.Option<string>;
        readonly location: Option.Option<string>;
        readonly location_url: Option.Option<string>;
        readonly description: Option.Option<string>;
        readonly training_type_id: Option.Option<TrainingType.TrainingTypeId>;
      }) =>
        createEvent(
          svc.sql,
          svc.events,
          svc.members,
          svc.trainingTypesRepo,
          svc.teamSettings,
          input,
        ),

      'Event/GetManageableEvents': (input: Parameters<typeof getManageableEvents>[0]) =>
        getManageableEvents(input).pipe(Effect.provide(eventWriteServices(svc))),

      'Event/UpdateEvent': (input: Parameters<typeof updateEvent>[0]) =>
        updateEvent(input).pipe(Effect.provide(eventWriteServices(svc))),

      'Event/CancelEvent': (input: Parameters<typeof cancelEvent>[0]) =>
        cancelEvent(input).pipe(Effect.provide(eventWriteServices(svc))),

      'Event/GetChannelDivider': ({
        discord_channel_id,
      }: {
        readonly discord_channel_id: Discord.Snowflake;
      }) => svc.channelDividers.findByChannelId(discord_channel_id),
      'Event/SaveChannelDivider': ({
        discord_channel_id,
        discord_message_id,
      }: {
        readonly discord_channel_id: Discord.Snowflake;
        readonly discord_message_id: Discord.Snowflake;
      }) => svc.channelDividers.upsert(discord_channel_id, discord_message_id),

      'Event/DeleteChannelDivider': ({
        discord_channel_id,
      }: {
        readonly discord_channel_id: Discord.Snowflake;
      }) => svc.channelDividers.deleteByChannelId(discord_channel_id),

      'Event/ClaimTraining': ({
        event_id,
        team_id,
        discord_user_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly discord_user_id: Discord.Snowflake;
      }) =>
        Effect.Do.pipe(
          Effect.bind('member', () =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                discord_user_id: Schema.String,
                team_id: Schema.String,
              }),
              Result: TeamMemberLookup,
              execute: (input) => svc.sql`
                SELECT tm.id,
                       u.name,
                       u.discord_nickname AS nickname,
                       u.discord_display_name AS display_name,
                       u.username,
                       u.is_profile_complete,
                       ts.require_complete_profile
                FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
              `,
            })({
              discord_user_id,
              team_id,
            }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.ClaimNotOwnerGroupMember()),
              ),
              Effect.mapError(() => new EventRpcModels.ClaimNotOwnerGroupMember()),
            ),
          ),
          // Task 3 (`.work-plans/discord-full-onboarding.md`) — reads off the `member` bind
          // above, immediately, before any other precondition.
          Effect.tap(({ member }) =>
            requireCompleteProfile({
              requiredByTeam: Option.getOrElse(member.require_complete_profile, () => false),
              isProfileComplete: member.is_profile_complete,
              incomplete: new EventRpcModels.ClaimProfileIncomplete(),
            }),
          ),
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(new EventRpcModels.ClaimEventNotFound()),
                  onSome: Effect.succeed,
                }),
              ),
            ),
          ),
          Effect.tap(({ event }) =>
            event.event_type !== 'training'
              ? Effect.fail(new EventRpcModels.ClaimNotTraining())
              : Effect.void,
          ),
          Effect.tap(({ event }) =>
            event.status !== 'active'
              ? Effect.fail(new EventRpcModels.ClaimEventInactive())
              : Effect.void,
          ),
          Effect.tap(({ event }) =>
            Option.isNone(event.owner_group_id)
              ? Effect.fail(new EventRpcModels.ClaimNotOwnerGroupMember())
              : Effect.void,
          ),
          Effect.tap(({ event, member }) =>
            Option.match(event.owner_group_id, {
              onNone: () => Effect.fail(new EventRpcModels.ClaimNotOwnerGroupMember()),
              onSome: (ownerGroupId) =>
                svc.groups
                  .getDescendantMemberIds(ownerGroupId)
                  .pipe(
                    Effect.flatMap((memberIds) =>
                      Array.contains(memberIds, member.id)
                        ? Effect.void
                        : Effect.fail(new EventRpcModels.ClaimNotOwnerGroupMember()),
                    ),
                  ),
            }),
          ),
          Effect.tap(({ event }) =>
            Option.isSome(event.claimed_by)
              ? Effect.fail(
                  new EventRpcModels.ClaimAlreadyClaimed({
                    claimer_display: event.claimer_name,
                  }),
                )
              : Effect.void,
          ),
          Effect.bind('claimResult', ({ member }) => svc.events.claimTraining(event_id, member.id)),
          Effect.bind(
            'claimInfo',
            ({
              claimResult,
            }): Effect.Effect<
              EventRpcModels.EventClaimInfo,
              | EventRpcModels.ClaimEventNotFound
              | EventRpcModels.ClaimAlreadyClaimed
              | EventRpcModels.ClaimEventInactive,
              never
            > =>
              Option.isNone(claimResult)
                ? svc.events.findEventByIdWithDetails(event_id).pipe(
                    Effect.flatMap(
                      (
                        reloaded,
                      ): Effect.Effect<
                        never,
                        | EventRpcModels.ClaimEventNotFound
                        | EventRpcModels.ClaimAlreadyClaimed
                        | EventRpcModels.ClaimEventInactive,
                        never
                      > => {
                        if (Option.isNone(reloaded)) {
                          return Effect.fail(new EventRpcModels.ClaimEventNotFound());
                        }
                        if (Option.isSome(reloaded.value.claimed_by)) {
                          return Effect.fail(
                            new EventRpcModels.ClaimAlreadyClaimed({
                              claimer_display: reloaded.value.claimer_name,
                            }),
                          );
                        }
                        return Effect.fail(new EventRpcModels.ClaimEventInactive());
                      },
                    ),
                  )
                : svc.events
                    .findClaimInfo(event_id)
                    .pipe(
                      Effect.flatMap(
                        Options.toEffect(() => new EventRpcModels.ClaimEventNotFound()),
                      ),
                    ),
          ),
          Effect.tap(({ event, claimInfo }) =>
            svc.syncEvents.emitTrainingClaimUpdate(
              team_id,
              event_id,
              event.title,
              event.start_at,
              event.end_at,
              event.location,
              event.description,
              claimInfo.claim_discord_channel_id,
              claimInfo.claim_discord_message_id,
              claimInfo.claimed_by_member_id,
              claimInfo.claimed_by_display_name,
              claimInfo.status,
              event.all_day,
            ),
          ),
          Effect.map(({ claimInfo }) => claimInfo),
        ),

      'Event/UnclaimTraining': ({
        event_id,
        team_id,
        discord_user_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly discord_user_id: Discord.Snowflake;
      }) =>
        Effect.Do.pipe(
          Effect.bind('member', () =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                discord_user_id: Schema.String,
                team_id: Schema.String,
              }),
              Result: TeamMemberLookup,
              execute: (input) => svc.sql`
                SELECT tm.id,
                       u.name,
                       u.discord_nickname AS nickname,
                       u.discord_display_name AS display_name,
                       u.username,
                       u.is_profile_complete,
                       ts.require_complete_profile
                FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
              `,
            })({
              discord_user_id,
              team_id,
            }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.ClaimNotClaimer()),
              ),
              Effect.mapError(() => new EventRpcModels.ClaimNotClaimer()),
            ),
          ),
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(new EventRpcModels.ClaimEventNotFound()),
                  onSome: Effect.succeed,
                }),
              ),
            ),
          ),
          Effect.tap(({ event }) =>
            event.status !== 'active'
              ? Effect.fail(new EventRpcModels.ClaimEventInactive())
              : Effect.void,
          ),
          Effect.bind('unclaimResult', ({ member }) =>
            svc.events.unclaimTraining(event_id, member.id),
          ),
          Effect.bind(
            'claimInfo',
            ({
              unclaimResult,
            }): Effect.Effect<
              EventRpcModels.EventClaimInfo,
              EventRpcModels.ClaimEventNotFound | EventRpcModels.ClaimNotClaimer,
              never
            > =>
              Option.isNone(unclaimResult)
                ? Effect.fail(new EventRpcModels.ClaimNotClaimer())
                : svc.events
                    .findClaimInfo(event_id)
                    .pipe(
                      Effect.flatMap(
                        Options.toEffect(() => new EventRpcModels.ClaimEventNotFound()),
                      ),
                    ),
          ),
          Effect.tap(({ event, claimInfo }) =>
            svc.syncEvents.emitTrainingClaimUpdate(
              team_id,
              event_id,
              event.title,
              event.start_at,
              event.end_at,
              event.location,
              event.description,
              claimInfo.claim_discord_channel_id,
              claimInfo.claim_discord_message_id,
              claimInfo.claimed_by_member_id,
              claimInfo.claimed_by_display_name,
              claimInfo.status,
              event.all_day,
            ),
          ),
          Effect.map(({ claimInfo }) => claimInfo),
        ),

      'Event/SaveClaimDiscordMessageId': ({
        event_id,
        channel_id,
        message_id,
      }: {
        readonly event_id: Event.EventId;
        readonly channel_id: Discord.Snowflake;
        readonly message_id: Discord.Snowflake;
      }) => svc.events.saveClaimDiscordMessage(event_id, channel_id, message_id),

      'Event/SaveClaimThreadId': ({
        event_id,
        thread_id,
      }: {
        readonly event_id: Event.EventId;
        readonly thread_id: Discord.Snowflake;
      }) => svc.events.saveClaimThread(event_id, thread_id),

      'Event/GetClaimInfo': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.events.findClaimInfo(event_id),

      'Event/GetOwnerClaimThread': ({
        team_id,
        owner_group_id,
      }: {
        readonly team_id: Team.TeamId;
        readonly owner_group_id: GroupModel.GroupId;
      }) => svc.mappingRepo.findClaimThread(team_id, owner_group_id),

      'Event/SaveOwnerClaimThread': ({
        team_id,
        owner_group_id,
        thread_id,
      }: {
        readonly team_id: Team.TeamId;
        readonly owner_group_id: GroupModel.GroupId;
        readonly thread_id: Discord.Snowflake;
      }) => svc.mappingRepo.saveClaimThreadIfAbsent(team_id, owner_group_id, thread_id),

      'Event/ClearOwnerClaimThread': ({
        team_id,
        owner_group_id,
      }: {
        readonly team_id: Team.TeamId;
        readonly owner_group_id: GroupModel.GroupId;
      }) => svc.mappingRepo.clearClaimThread(team_id, owner_group_id),

      // ---------------------------------------------------------------------------
      // Event roster handlers
      // ---------------------------------------------------------------------------

      'Event/LinkEventRoster': ({
        event_id,
        roster_id,
        auto_approve,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly roster_id: RosterModel.RosterId;
        readonly auto_approve: boolean;
      }) =>
        svc.eventRosters
          .link({ eventId: event_id, rosterId: roster_id, autoApprove: auto_approve })
          .pipe(
            Effect.catchTag('EventRosterAlreadyLinked', () =>
              Effect.fail(new EventRpcModels.EventRosterAlreadyLinked()),
            ),
            Effect.map((row) => ({
              id: row.id,
              event_id: row.event_id,
              roster_id: row.roster_id,
              auto_approve: row.auto_approve,
              owners_thread_id: row.owners_thread_id,
              created_at: row.created_at,
              updated_at: row.updated_at,
            })),
          ),

      'Event/UnlinkEventRoster': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.eventRosters.unlink(event_id),

      'Event/GetEventRoster': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.eventRosters.findByEventId(event_id).pipe(
          Effect.map((opt) =>
            Option.map(opt, (link) => ({
              id: link.id,
              event_id: link.event_id,
              roster_id: link.roster_id,
              auto_approve: link.auto_approve,
              owners_thread_id: link.owners_thread_id,
              created_at: link.created_at,
              updated_at: link.updated_at,
            })),
          ),
        ),

      'Event/SetEventRosterAutoApprove': ({
        event_id,
        team_id,
        auto_approve,
      }: {
        readonly event_id: Event.EventId;
        readonly team_id: Team.TeamId;
        readonly auto_approve: boolean;
      }) =>
        svc.eventRosters.findByEventId(event_id).pipe(
          Effect.tap(() => svc.eventRosters.setAutoApprove(event_id, auto_approve)),
          Effect.flatMap((linkOpt) => {
            // Run backfill only when toggling ON AND currently OFF
            if (!auto_approve) {
              return Effect.succeed(
                new EventRpcModels.SetAutoApproveResult({ added: 0, cancelled: 0 }),
              );
            }
            if (!Option.isSome(linkOpt)) {
              return Effect.succeed(
                new EventRpcModels.SetAutoApproveResult({ added: 0, cancelled: 0 }),
              );
            }
            const link = linkOpt.value;
            if (link.auto_approve) {
              // Was already ON — no backfill needed
              return Effect.succeed(
                new EventRpcModels.SetAutoApproveResult({ added: 0, cancelled: 0 }),
              );
            }
            return svc.rsvps.findRsvpsByEventId(event_id).pipe(
              Effect.flatMap((allRsvps) => {
                const responders = allRsvps.map((r) => ({
                  team_member_id: r.team_member_id,
                  response: r.response,
                  discord_user_id: Option.none<Discord.Snowflake>(),
                  display_name: r.display_name,
                }));
                return svc.provisioning
                  .backfill({
                    eventId: event_id,
                    teamId: team_id,
                    rosterId: link.roster_id,
                    responders,
                  })
                  .pipe(
                    Effect.map(
                      (result) =>
                        new EventRpcModels.SetAutoApproveResult({
                          added: result.added,
                          cancelled: result.cancelled,
                        }),
                    ),
                  );
              }),
            );
          }),
        ),

      'Event/SaveEventRosterThreadIfAbsent': ({
        event_id,
        thread_id,
      }: {
        readonly event_id: Event.EventId;
        readonly thread_id: Discord.Snowflake;
      }) => svc.eventRosters.saveThreadIfAbsent(event_id, thread_id),

      'Event/ClearEventRosterThread': ({ event_id }: { readonly event_id: Event.EventId }) =>
        svc.eventRosters.clearThread(event_id),

      'Event/SaveApprovalRequestMessageId': ({
        event_id,
        team_member_id,
        message_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_member_id: TeamMember.TeamMemberId;
        readonly message_id: Discord.Snowflake;
      }) => svc.rosterRequests.saveMessageId(event_id, team_member_id, message_id),

      'Event/ApproveRosterRequest': ({
        event_id,
        team_member_id,
        decided_by_discord_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_member_id: TeamMember.TeamMemberId;
        readonly decided_by_discord_id: Discord.Snowflake;
      }) =>
        Effect.Do.pipe(
          // Resolve the event to get team_id and owner_group_id
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(new EventRpcModels.EventRosterEventNotFound()),
                  onSome: Effect.succeed,
                }),
              ),
            ),
          ),
          // Resolve the decider's team member record from their discord id
          Effect.bind('decider', ({ event }) =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                discord_user_id: Schema.String,
                team_id: Schema.String,
              }),
              Result: TeamMemberLookup,
              execute: (input) => svc.sql`
                SELECT tm.id,
                       u.name,
                       u.discord_nickname AS nickname,
                       u.discord_display_name AS display_name,
                       u.username,
                       u.is_profile_complete,
                       ts.require_complete_profile
                FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
              `,
            })({ discord_user_id: decided_by_discord_id, team_id: event.team_id }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
              ),
              Effect.mapError(() => new EventRpcModels.NotOwnerGroupMember()),
            ),
          ),
          // Verify the decider is a member of the event's owner group
          Effect.tap(({ event, decider }) =>
            Option.match(event.owner_group_id, {
              onNone: () => Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
              onSome: (ownerGroupId) =>
                svc.groups
                  .getDescendantMemberIds(ownerGroupId)
                  .pipe(
                    Effect.flatMap((memberIds) =>
                      Array.contains(memberIds, decider.id)
                        ? Effect.void
                        : Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
                    ),
                  ),
            }),
          ),
          Effect.flatMap(({ event, decider }) =>
            svc.provisioning
              .approve({
                eventId: event_id,
                teamId: event.team_id,
                memberId: team_member_id,
                deciderMemberId: decider.id,
              })
              .pipe(
                Effect.catchTag('EventRosterNotFound', () =>
                  Effect.fail(new EventRpcModels.EventRosterEventNotFound()),
                ),
              ),
          ),
        ),

      'Event/DeclineRosterRequest': ({
        event_id,
        team_member_id,
        decided_by_discord_id,
      }: {
        readonly event_id: Event.EventId;
        readonly team_member_id: TeamMember.TeamMemberId;
        readonly decided_by_discord_id: Discord.Snowflake;
      }) =>
        Effect.Do.pipe(
          // Resolve the event to get team_id and owner_group_id
          Effect.bind('event', () =>
            svc.events.findEventByIdWithDetails(event_id).pipe(
              Effect.flatMap(
                Option.match({
                  onNone: () => Effect.fail(new EventRpcModels.EventRosterEventNotFound()),
                  onSome: Effect.succeed,
                }),
              ),
            ),
          ),
          // Resolve the decider's team member record from their discord id
          Effect.bind('decider', ({ event }) =>
            SqlSchema.findOne({
              Request: Schema.Struct({
                discord_user_id: Schema.String,
                team_id: Schema.String,
              }),
              Result: TeamMemberLookup,
              execute: (input) => svc.sql`
                SELECT tm.id,
                       u.name,
                       u.discord_nickname AS nickname,
                       u.discord_display_name AS display_name,
                       u.username,
                       u.is_profile_complete,
                       ts.require_complete_profile
                FROM team_members tm
                JOIN users u ON u.id = tm.user_id
                LEFT JOIN team_settings ts ON ts.team_id = tm.team_id
                WHERE u.discord_id = ${input.discord_user_id} AND tm.team_id = ${input.team_id}
              `,
            })({ discord_user_id: decided_by_discord_id, team_id: event.team_id }).pipe(
              Effect.catchTag('NoSuchElementError', () =>
                Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
              ),
              Effect.mapError(() => new EventRpcModels.NotOwnerGroupMember()),
            ),
          ),
          // Verify the decider is a member of the event's owner group
          Effect.tap(({ event, decider }) =>
            Option.match(event.owner_group_id, {
              onNone: () => Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
              onSome: (ownerGroupId) =>
                svc.groups
                  .getDescendantMemberIds(ownerGroupId)
                  .pipe(
                    Effect.flatMap((memberIds) =>
                      Array.contains(memberIds, decider.id)
                        ? Effect.void
                        : Effect.fail(new EventRpcModels.NotOwnerGroupMember()),
                    ),
                  ),
            }),
          ),
          Effect.flatMap(({ event, decider }) =>
            svc.provisioning
              .decline({
                eventId: event_id,
                teamId: event.team_id,
                memberId: team_member_id,
                deciderMemberId: decider.id,
              })
              .pipe(
                Effect.catchTag('EventRosterNotFound', () =>
                  Effect.fail(new EventRpcModels.EventRosterEventNotFound()),
                ),
              ),
          ),
        ),
    })),
  ),
  // Provided internally (never listed as an external `AppLive` dependency of this RPC group)
  // so existing tests that build a custom layer stack for `EventsRpcLive` don't all need a new
  // `EventTypesRepository` mock just because one new handler (`GetEventTypesByGuild`) needs it.
  // `NotificationsRepository` (`CancelEvent`) is provided here for the same reason.
).pipe(
  Layer.provide(Layer.mergeAll(EventTypesRepository.Default, NotificationsRepository.Default)),
);
