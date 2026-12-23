// `Settings/*` — the "My settings" topic of the Discord `/menu`, against real repositories.

import { describe, expect, it } from '@effect/vitest';
import { type Discord, SettingsRpcGroup, type Team, type User } from '@sideline/domain';
import { DateTime, Effect, Layer, Option } from 'effect';
import { RpcTest } from 'effect/unstable/rpc';
import { beforeEach } from 'vitest';
import { EventsRepository } from '~/repositories/EventsRepository.js';
import { ICalTokensRepository } from '~/repositories/ICalTokensRepository.js';
import { RolesRepository } from '~/repositories/RolesRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { SettingsRpcLive } from '~/rpc/settings/index.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const TestLayer = SettingsRpcLive.pipe(
  Layer.provideMerge(
    Layer.mergeAll(
      UsersRepository.Default,
      RolesRepository.Default,
      EventsRepository.Default,
      TeamMembersRepository.Default,
      TeamsRepository.Default,
      ICalTokensRepository.Default,
    ),
  ),
  Layer.provideMerge(TestPgClient),
);

const GUILD = '941400000000000101' as Discord.Snowflake;
const ME = '941400000000000001' as Discord.Snowflake;
const OTHER = '941400000000000002' as Discord.Snowflake;
const STRANGER = '941400000000000003' as Discord.Snowflake;

const call = (name: string, discord_user_id: Discord.Snowflake, extra = {}) =>
  Effect.scoped(
    (RpcTest.makeClient(SettingsRpcGroup.SettingsRpcGroup) as Effect.Effect<any, never, any>).pipe(
      Effect.flatMap(
        (rpc: any) =>
          rpc[`Settings/${name}`]({ guild_id: GUILD, discord_user_id, ...extra }) as Effect.Effect<
            any,
            any,
            never
          >,
      ),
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
        name: 'Settings RPC Team',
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

const addMember = (teamId: Team.TeamId, userId: User.UserId) =>
  Effect.Do.pipe(
    Effect.bind('members', () => TeamMembersRepository.asEffect()),
    Effect.bind('roles', () => RolesRepository.asEffect()),
    Effect.bind('member', ({ members }) =>
      members.addMember({ team_id: teamId, user_id: userId, active: true, joined_at: undefined }),
    ),
    Effect.bind('role', ({ roles }) =>
      roles.findRoleByTeamAndName(teamId, 'Player').pipe(Effect.map(Option.getOrThrow)),
    ),
    Effect.tap(({ members, member, role }) => members.assignRole((member as any).id, role.id)),
  );

const seed = Effect.Do.pipe(
  Effect.bind('me', () => createUser(ME)),
  Effect.bind('other', () => createUser(OTHER)),
  Effect.tap(() => createUser(STRANGER)),
  Effect.bind('team', ({ me }) => createTeam(me.id)),
  Effect.bind('roles', () => RolesRepository.asEffect()),
  Effect.tap(({ roles, team }) => roles.seedTeamRolesWithPermissions(team.id)),
  Effect.tap(({ team, me }) => addMember(team.id, me.id)),
  Effect.tap(({ team, other }) => addMember(team.id, other.id)),
);

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

describe('Settings RPCs', () => {
  it.effect('changes only the given keys, and only for the caller', () =>
    Effect.gen(function* () {
      yield* seed;
      const before = yield* call('GetMySettings', OTHER);

      const saved = yield* call('UpdateMySettings', ME, { rsvp_dms_other: false });
      expect(saved).toMatchObject({
        rsvp_dms_training: true,
        rsvp_dms_tournament: true,
        rsvp_dms_other: false,
        show_attendee_list: true,
        personal_channels_split: false,
        personal_channels_available: false,
        locale: 'en',
      });

      yield* call('UpdateMySettings', ME, { personal_channels_split: true, locale: 'cs' });
      expect(yield* call('GetMySettings', ME)).toMatchObject({
        rsvp_dms_other: false,
        personal_channels_split: true,
        locale: 'cs',
      });
      expect(yield* call('GetMySettings', OTHER)).toEqual(before);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('reads the profile back for the form', () =>
    Effect.gen(function* () {
      const { me } = yield* seed;
      const users = yield* UsersRepository.asEffect();
      yield* users.completeProfile({
        id: me.id,
        name: Option.some('Jana Nováková'),
        birth_date: Option.some(DateTime.makeUnsafe('2000-02-03')),
        gender: Option.some('female'),
      });
      const settings = yield* call('GetMySettings', ME);
      expect(settings.name).toEqual(Option.some('Jana Nováková'));
      expect(settings.birth_date).toEqual(Option.some('2000-02-03'));
      expect(settings.gender).toEqual(Option.some('female'));
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('keeps the calendar address until the member asks for a new one', () =>
    Effect.gen(function* () {
      yield* seed;
      const link = (user: Discord.Snowflake, renew: boolean) =>
        call('GetMyCalendarLink', user, { renew }).pipe(Effect.map(({ url }) => url as string));
      const first = yield* link(ME, false);
      expect(first).toMatch(/^webcal:\/\/.+\/ical\/[0-9a-f-]{36}$/);
      expect(yield* link(ME, false)).toBe(first);
      const others = yield* link(OTHER, false);
      expect(others).not.toBe(first);
      const renewed = yield* link(ME, true);
      expect(renewed).not.toBe(first);
      expect(yield* link(ME, false)).toBe(renewed);
      expect(yield* link(OTHER, false)).toBe(others);
    }).pipe(Effect.provide(TestLayer)),
  );

  it.effect('refuses someone who is not a member', () =>
    Effect.gen(function* () {
      yield* seed;
      for (const [name, extra] of [
        ['GetMySettings', {}],
        ['UpdateMySettings', { locale: 'cs' }],
        ['GetMyCalendarLink', { renew: true }],
      ] as const) {
        const error = yield* Effect.flip(call(name, STRANGER, extra));
        expect(error._tag).toBe('SettingsNotMember');
      }
    }).pipe(Effect.provide(TestLayer)),
  );
});
