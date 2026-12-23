/** Edit and cancel an event from Discord. Every guard and write lives in `services/EventWrites.ts`,
 *  shared with the HTTP handlers; this file only maps Discord ids and form text onto it. */
import { type Discord, type Event, type EventApi, EventRpcModels } from '@sideline/domain';
import { Options } from '@sideline/effect-lib';
import { Array, DateTime, Effect, Option, Order } from 'effect';
import { markPersonalMessagesDirtyBestEffort } from '~/api/event.js';
import { EventsRepository, type EventWithDetails } from '~/repositories/EventsRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import {
  cancelEventForMemberTx,
  checkEventCancellable,
  checkEventUpdatable,
  emitEventCancelledSideEffects,
  updateEventForMemberTx,
} from '~/services/EventWrites.js';
import { eventAcceptsRsvp } from '~/utils/allDayRsvpWindow.js';
import { formatLocalDateTime, parseDateOnly, parseLocalDateTime } from '~/utils/eventDateText.js';

/** Discord's ceiling for one select menu. */
const MAX_EVENTS = 25;

interface Caller {
  readonly guild_id: Discord.Snowflake;
  readonly discord_user_id: Discord.Snowflake;
}

const notMember = () => new EventRpcModels.ManageEventNotMember();

const findMembership = ({ guild_id, discord_user_id }: Caller) =>
  Effect.Do.pipe(
    Effect.bind('teams', () => TeamsRepository.asEffect()),
    Effect.bind('members', () => TeamMembersRepository.asEffect()),
    Effect.bind('team', ({ teams }) =>
      teams.findByGuildId(guild_id).pipe(Effect.flatMap(Options.toEffect(notMember))),
    ),
    Effect.bind('membership', ({ members, team }) =>
      members
        .findMembershipByDiscordAndTeam(discord_user_id, team.id)
        .pipe(Effect.flatMap(Options.toEffect(notMember))),
    ),
    Effect.map(({ team, membership }) => ({ teamId: team.id, membership })),
  );

const noChange: EventApi.UpdateEventRequest = {
  title: Option.none(),
  eventType: Option.none(),
  eventTypeId: Option.none(),
  trainingTypeId: Option.none(),
  description: Option.none(),
  imageUrl: Option.none(),
  startAt: Option.none(),
  endAt: Option.none(),
  allDay: Option.none(),
  location: Option.none(),
  locationUrl: Option.none(),
  ownerGroupId: Option.none(),
  memberGroupId: Option.none(),
};

const startText = (e: EventWithDetails) =>
  e.all_day ? e.start_date : formatLocalDateTime(e.start_at, e.timezone);

const endText = (e: EventWithDetails) =>
  Option.map(e.end_at, (end) => (e.all_day ? e.end_date : formatLocalDateTime(end, e.timezone)));

const toManageableEvent = (e: EventWithDetails) =>
  new EventRpcModels.ManageableEvent({
    event_id: e.id,
    title: e.title,
    start_at: startText(e),
    end_at: endText(e),
    location: e.location,
    description: e.description,
    all_day: e.all_day,
  });

const byStart = Order.mapInput(Order.Number, (e: EventWithDetails) =>
  Number(DateTime.toEpochMillis(e.start_at)),
);

export const getManageableEvents = (
  input: Caller & {
    readonly action: 'edit' | 'cancel';
    readonly event_id: Option.Option<Event.EventId>;
  },
) =>
  Effect.Do.pipe(
    Effect.bind('caller', () => findMembership(input)),
    Effect.bind('events', () => EventsRepository.asEffect()),
    Effect.bind('candidates', ({ caller, events }) => {
      const required = input.action === 'edit' ? 'event:edit' : 'event:cancel';
      if (!caller.membership.permissions.includes(required)) {
        return Effect.succeed<ReadonlyArray<EventWithDetails>>([]);
      }
      const now = DateTime.nowUnsafe();
      return events.findEventsByTeamId(caller.teamId).pipe(
        Effect.map((all) =>
          Array.sort(
            all.filter(
              (e) =>
                eventAcceptsRsvp(e, e.timezone, now) &&
                Option.getOrElse(input.event_id, () => e.id) === e.id,
            ),
            byStart,
          ),
        ),
      );
    }),
    // ponytail: runs the real write guard per upcoming event (a few queries each), so the list can
    // never disagree with the save. Replace with one set query if a team ever has hundreds.
    Effect.flatMap(({ caller, candidates }) =>
      Effect.filter(
        candidates,
        (e) =>
          (input.action === 'edit'
            ? checkEventUpdatable({ ...caller, eventId: e.id, payload: noChange })
            : checkEventCancellable({ ...caller, eventId: e.id })
          ).pipe(
            Effect.as(true),
            Effect.catchTag(['EventForbidden', 'EventNotFound', 'EventNotActive'], () =>
              Effect.succeed(false),
            ),
          ),
        { concurrency: 10 },
      ),
    ),
    Effect.map((allowed) => allowed.slice(0, MAX_EVENTS).map(toManageableEvent)),
  );

const forbidden = () => Effect.fail(new EventRpcModels.ManageEventForbidden());
const notOpen = () => Effect.fail(new EventRpcModels.ManageEventNotOpen());

/** `None` when the text is what the form was prefilled with: re-parsing an untouched value would
 *  drop its seconds and could pick the other instant of a repeated DST hour. */
const changedInstant = (
  text: string,
  current: Option.Option<string>,
  existing: EventWithDetails,
): Effect.Effect<Option.Option<DateTime.Utc>, EventRpcModels.ManageEventInvalidDate> => {
  if (Option.contains(current, text)) return Effect.succeed(Option.none());
  const parsed = existing.all_day
    ? parseDateOnly(text)
    : parseLocalDateTime(text, existing.timezone);
  return Option.isSome(parsed)
    ? Effect.succeed(parsed)
    : Effect.fail(new EventRpcModels.ManageEventInvalidDate());
};

export const updateEvent = (
  input: Caller & {
    readonly event_id: Event.EventId;
    readonly title: string;
    readonly start_at: string;
    readonly end_at: Option.Option<string>;
    readonly location: Option.Option<string>;
    readonly description: Option.Option<Option.Option<string>>;
  },
) =>
  Effect.Do.pipe(
    Effect.bind('caller', () => findMembership(input)),
    Effect.bind('events', () => EventsRepository.asEffect()),
    Effect.bind('existing', ({ caller }) =>
      checkEventUpdatable({ ...caller, eventId: input.event_id, payload: noChange }),
    ),
    Effect.let('start', () => input.start_at.trim().replace(/\s+/g, ' ')),
    Effect.let('end', () => Option.map(input.end_at, (t) => t.trim().replace(/\s+/g, ' '))),
    Effect.bind('startAt', ({ existing, start }) =>
      changedInstant(start, Option.some(startText(existing)), existing),
    ),
    Effect.bind('endAt', ({ existing, end }) =>
      Option.match(end, {
        onNone: () => Effect.succeed(Option.some(Option.none<DateTime.Utc>())),
        onSome: (text) =>
          changedInstant(text, endText(existing), existing).pipe(
            Effect.map(Option.map(Option.some)),
          ),
      }),
    ),
    // Both texts are zero-padded and share one format, so text order is time order.
    Effect.tap(({ start, end }) =>
      Option.exists(end, (text) => text < start)
        ? Effect.fail(new EventRpcModels.ManageEventInvalidDate())
        : Effect.void,
    ),
    Effect.bind('updated', ({ caller, startAt, endAt }) =>
      updateEventForMemberTx({
        ...caller,
        eventId: input.event_id,
        payload: {
          ...noChange,
          title: Option.some(input.title),
          startAt,
          endAt,
          location: Option.some(input.location),
          // A map link without a location text is refused, so clearing one clears both.
          locationUrl: Option.isNone(input.location) ? Option.some(Option.none()) : Option.none(),
          description: input.description,
        },
      }),
    ),
    Effect.tap(({ events, updated }) => markPersonalMessagesDirtyBestEffort(events, updated.id)),
    Effect.map(({ updated }) => ({ title: updated.title })),
    Effect.catchTags({
      EventForbidden: forbidden,
      EventNotFound: notOpen,
      EventNotActive: notOpen,
    }),
  );

export const cancelEvent = (input: Caller & { readonly event_id: Event.EventId }) =>
  Effect.Do.pipe(
    Effect.bind('caller', () => findMembership(input)),
    Effect.bind('existing', ({ caller }) =>
      cancelEventForMemberTx({ ...caller, eventId: input.event_id }),
    ),
    Effect.tap(({ caller, existing }) => emitEventCancelledSideEffects(caller.teamId, existing)),
    Effect.map(({ existing }) => ({ title: existing.title })),
    Effect.catchTags({
      EventForbidden: forbidden,
      EventNotFound: notOpen,
      EventNotActive: notOpen,
    }),
  );
