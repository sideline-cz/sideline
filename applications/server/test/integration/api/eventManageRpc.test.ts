// `Event/GetManageableEvents`, `Event/UpdateEvent`, `Event/CancelEvent` — the edit and cancel
// flows of the Discord `/menu`, against real repositories.

import { describe, expect, it } from '@effect/vitest';
import { type Discord, type Event, EventRpcGroup, type Team, type User } from '@sideline/domain';
import { DateTime, Effect, Layer, Option } from 'effect';
import { RpcTest } from 'effect/unstable/rpc';
import { SqlClient } from 'effect/unstable/sql';
import { beforeEach } from 'vitest';
import { ChannelEventDividersRepository } from '~/repositories/ChannelEventDividersRepository.js';
import { DiscordChannelMappingRepository } from '~/repositories/DiscordChannelMappingRepository.js';
import { EventRosterRequestsRepository } from '~/repositories/EventRosterRequestsRepository.js';
import { EventRostersRepository } from '~/repositories/EventRostersRepository.js';
import { EventRsvpsRepository } from '~/repositories/EventRsvpsRepository.js';
import { EventSyncEventsRepository } from '~/repositories/EventSyncEventsRepository.js';
import { EventsRepository } from '~/repositories/EventsRepository.js';
import { GroupsRepository } from '~/repositories/GroupsRepository.js';
import { RolesRepository } from '~/repositories/RolesRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamSettingsRepository } from '~/repositories/TeamSettingsRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { TrainingTypesRepository } from '~/repositories/TrainingTypesRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { EventsRpcLive } from '~/rpc/event/index.js';
import { EventRosterProvisioningService } from '~/services/EventRosterProvisioningService.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const Repos = Layer.mergeAll(
  UsersRepository.Default,
  RolesRepository.Default,
  EventsRepository.Default,
  EventRsvpsRepository.Default,
  EventSyncEventsRepository.Default,
  TeamMembersRepository.Default,
  GroupsRepository.Default,
  TrainingTypesRepository.Default,
  TeamsRepository.Default,
  TeamSettingsRepository.Default,
  ChannelEventDividersRepository.Default,
  DiscordChannelMappingRepository.Default,
);

const TestLayer = EventsRpcLive.pipe(
  Layer.provide(
    Layer.mergeAll(
      Layer.succeed(EventRostersRepository, {} as any),
      Layer.succeed(EventRosterRequestsRepository, {} as any),
      Layer.succeed(EventRosterProvisioningService, {} as any),
    ),
  ),
  Layer.provideMerge(Repos),
  Layer.provideMerge(TestPgClient),
);

const GUILD = '941300000000000101' as Discord.Snowflake;
const ADMIN = '941300000000000001' as Discord.Snowflake;
const PLAYER = '941300000000000002' as Discord.Snowflake;

const call = (name: string, payload: Record<string, unknown>) =>
  Effect.scoped(
    (RpcTest.makeClient(EventRpcGroup.EventRpcGroup) as Effect.Effect<any, never, any>).pipe(
      Effect.flatMap((rpc: any) => rpc[name](payload) as Effect.Effect<any, any, never>),
    ),
  );

const createUser = (discordId: Discord.Snowflake) =>
  UsersRepository.asEffect().pipe(
    Effect.andThen((repo) =>
      repo.upsertFromDiscord({
        discord_id: discordId,
        username: `user-${discordId}`,
        avatar: Option.none(),
        discord_nickname: Option.none(),
        discord_display_name: Option.none(),
      }),
    ),
  );

const createTeam = (createdBy: User.UserId) =>
  TeamsRepository.asEffect().pipe(
    Effect.andThen((repo) =>
      repo.insert({
        name: 'Event Manage RPC Team',
        guild_id: GUILD,
        created_by: createdBy,
        description: Option.none(),
        sport: Option.none(),
        logo_url: Option.none(),
        created_at: undefined,
        updated_at: undefined,
        welcome_channel_id: Option.none(),
        system_log_channel_id: Option.none(),
        welcome_message_template: Option.none(),
        rules_channel_id: Option.none(),
        achievement_channel_id: Option.none(),
        onboarding_rules_role_id: Option.none(),
        onboarding_rules_prompt_id: Option.none(),
        onboarding_locale: 'en',
        onboarding_synced_at: Option.none(),
        onboarding_sync_status: 'pending',
        onboarding_sync_error: Option.none(),
      }),
    ),
  );

const addMember = (teamId: Team.TeamId, userId: User.UserId, role: string) =>
  Effect.Do.pipe(
    Effect.bind('members', () => TeamMembersRepository.asEffect()),
    Effect.bind('roles', () => RolesRepository.asEffect()),
    Effect.bind('member', ({ members }) =>
      members.addMember({ team_id: teamId, user_id: userId, active: true, joined_at: undefined }),
    ),
    Effect.bind('role', ({ roles }) =>
      roles.findRoleByTeamAndName(teamId, role).pipe(Effect.map(Option.getOrThrow)),
    ),
    Effect.tap(({ members, member, role: found }) =>
      members.assignRole((member as any).id, found.id),
    ),
    Effect.map(({ member }) => (member as any).id),
  );

/** One future training (summer, 18:00 Prague) and one that already took place. */
const seed = Effect.Do.pipe(
  Effect.bind('admin', () => createUser(ADMIN)),
  Effect.bind('player', () => createUser(PLAYER)),
  Effect.bind('team', ({ admin }) => createTeam(admin.id)),
  Effect.bind('settings', () => TeamSettingsRepository.asEffect()),
  Effect.tap(({ settings, team }) =>
    settings.upsert({ teamId: team.id, eventHorizonDays: 30, minPlayersThreshold: 5 }),
  ),
  Effect.bind('roles', () => RolesRepository.asEffect()),
  Effect.tap(({ roles, team }) => roles.seedTeamRolesWithPermissions(team.id)),
  Effect.bind('adminMember', ({ team, admin }) => addMember(team.id, admin.id, 'Admin')),
  Effect.tap(({ team, player }) => addMember(team.id, player.id, 'Player')),
  Effect.bind('events', () => EventsRepository.asEffect()),
  Effect.bind('event', ({ events, team, adminMember }) =>
    events.insertEvent({
      teamId: team.id,
      trainingTypeId: Option.none(),
      eventType: 'training',
      title: 'Tuesday training',
      description: Option.some('Bring water'),
      startAt: DateTime.makeUnsafe('2099-07-07T16:00:00Z'),
      endAt: Option.some(DateTime.makeUnsafe('2099-07-07T18:00:00Z')),
      location: Option.some('Letná'),
      createdBy: adminMember,
    }),
  ),
  Effect.tap(({ events, team, adminMember }) =>
    events.insertEvent({
      teamId: team.id,
      trainingTypeId: Option.none(),
      eventType: 'training',
      title: 'Old training',
      description: Option.none(),
      startAt: DateTime.makeUnsafe('2020-07-07T16:00:00Z'),
      endAt: Option.none(),
      location: Option.none(),
      createdBy: adminMember,
    }),
  ),
  Effect.map(({ event }) => event.id),
);

const readEvent = (id: Event.EventId) =>
  SqlClient.SqlClient.asEffect().pipe(
    Effect.flatMap(
      (sql) =>
        sql<{
          title: string;
          status: string;
          start_at: Date;
          end_at: Date | null;
          location: string | null;
          description: string | null;
        }>`SELECT title, status, start_at, end_at, location, description FROM events WHERE id = ${id}`,
    ),
    Effect.map((rows) => rows[0]),
  );

const list = (discord_user_id: Discord.Snowflake, action: 'edit' | 'cancel') =>
  call('Event/GetManageableEvents', {
    guild_id: GUILD,
    discord_user_id,
    action,
    event_id: Option.none(),
  });

const form = (event_id: Event.EventId, discord_user_id = ADMIN) => ({
  guild_id: GUILD,
  discord_user_id,
  event_id,
  title: 'Tuesday training',
  start_at: '2099-07-07 18:00',
  end_at: Option.some('2099-07-07 20:00'),
  location: Option.some('Letná'),
  description: Option.some(Option.some('Bring water')),
});

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

describe('Integration — edit and cancel an event from Discord', () => {
  it.effect('lists only open events, in team time, and none for a player', () =>
    seed.pipe(
      Effect.flatMap(() =>
        Effect.all({
          edit: list(ADMIN, 'edit'),
          cancel: list(ADMIN, 'cancel'),
          player: list(PLAYER, 'edit'),
        }),
      ),
      Effect.tap(({ edit, cancel, player }) =>
        Effect.sync(() => {
          expect(edit).toHaveLength(1);
          expect(edit[0]).toMatchObject({
            title: 'Tuesday training',
            start_at: '2099-07-07 18:00',
            all_day: false,
          });
          expect(edit[0].end_at).toEqual(Option.some('2099-07-07 20:00'));
          expect(cancel).toHaveLength(1);
          expect(player).toEqual([]);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('saves new values, clears empty ones and keeps an omitted description', () =>
    seed.pipe(
      Effect.tap((id) =>
        call('Event/UpdateEvent', {
          ...form(id),
          title: 'Moved training',
          start_at: '2099-01-06 19:30',
          end_at: Option.none(),
          location: Option.none(),
          description: Option.none(),
        }),
      ),
      Effect.flatMap(readEvent),
      Effect.tap((row) =>
        Effect.sync(() => {
          expect(row).toMatchObject({
            title: 'Moved training',
            end_at: null,
            location: null,
            description: 'Bring water',
          });
          expect(new Date(row.start_at).toISOString()).toBe('2099-01-06T18:30:00.000Z');
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('refuses a player, bad dates and an end before the start', () =>
    seed.pipe(
      Effect.flatMap((id) =>
        Effect.all({
          player: Effect.flip(call('Event/UpdateEvent', form(id, PLAYER))),
          badDate: Effect.flip(
            call('Event/UpdateEvent', { ...form(id), start_at: '2099-02-31 18:00' }),
          ),
          endFirst: Effect.flip(
            call('Event/UpdateEvent', { ...form(id), end_at: Option.some('2099-07-07 17:00') }),
          ),
          cancelPlayer: Effect.flip(
            call('Event/CancelEvent', {
              guild_id: GUILD,
              discord_user_id: PLAYER,
              event_id: id,
            }),
          ),
          row: readEvent(id),
        }),
      ),
      Effect.tap(({ player, badDate, endFirst, cancelPlayer, row }) =>
        Effect.sync(() => {
          expect(player._tag).toBe('ManageEventForbidden');
          expect(badDate._tag).toBe('ManageEventInvalidDate');
          expect(endFirst._tag).toBe('ManageEventInvalidDate');
          expect(cancelPlayer._tag).toBe('ManageEventForbidden');
          expect(row).toMatchObject({ title: 'Tuesday training', status: 'active' });
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('cancels once; a second cancel says the event is not open', () =>
    seed.pipe(
      Effect.flatMap((id) => {
        const cancel = call('Event/CancelEvent', {
          guild_id: GUILD,
          discord_user_id: ADMIN,
          event_id: id,
        });
        return Effect.Do.pipe(
          Effect.bind('first', () => cancel),
          Effect.bind('second', () => Effect.flip(cancel)),
          Effect.bind('row', () => readEvent(id)),
        );
      }),
      Effect.tap(({ first, second, row }) =>
        Effect.sync(() => {
          expect(first.title).toBe('Tuesday training');
          expect(second._tag).toBe('ManageEventNotOpen');
          expect(row.status).toBe('cancelled');
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );
});
