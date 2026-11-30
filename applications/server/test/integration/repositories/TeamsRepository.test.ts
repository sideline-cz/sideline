import { describe, expect, it } from '@effect/vitest';
import type { Discord, Team, User } from '@sideline/domain';
import { Effect, Layer, Option } from 'effect';
import { SqlClient } from 'effect/unstable/sql';
import { beforeEach } from 'vitest';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { cleanDatabase, TestPgClient } from '../helpers.js';

const makeInsert = (overrides?: {
  readonly name?: string;
  readonly guild_id?: Discord.Snowflake;
  readonly created_by?: User.UserId;
  readonly achievement_channel_id?: Option.Option<Discord.Snowflake>;
}): typeof Team.Team.insert.Type => ({
  name: 'Test Team',
  guild_id: '123456789012345678' as Discord.Snowflake,
  created_by: '00000000-0000-0000-0000-000000000001' as User.UserId,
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
  ...overrides,
});

/** Creates a test user and returns their ID for use as `created_by` in team inserts. */
const createTestUser = UsersRepository.asEffect().pipe(
  Effect.andThen((repo) =>
    repo.upsertFromDiscord({
      discord_id: '100000000000000000',
      username: 'teamtestuser',
      avatar: Option.none(),
      discord_nickname: Option.none(),
      discord_display_name: Option.none(),
    }),
  ),
  Effect.map((user) => user.id),
);

const TestLayer = Layer.mergeAll(TeamsRepository.Default, UsersRepository.Default).pipe(
  Layer.provideMerge(TestPgClient),
);

beforeEach(() => cleanDatabase.pipe(Effect.provide(TestPgClient), Effect.runPromise));

describe('TeamsRepository', () => {
  it.effect('insert creates a team and findById returns Some', () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.bind('inserted', ({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'Test Team',
                guild_id: '123456789012345678' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      Effect.bind('found', ({ inserted }) =>
        TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
      ),
      Effect.tap(({ inserted, found }) =>
        Effect.sync(() => {
          expect(Option.isSome(found)).toBe(true);
          const team = Option.getOrThrow(found);
          expect(team.id).toBe(inserted.id);
          expect(team.name).toBe('Test Team');
          expect(team.guild_id).toBe('123456789012345678');
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('findById returns None for a non-existent id', () =>
    TeamsRepository.asEffect().pipe(
      Effect.andThen((repo) =>
        repo.findById('00000000-0000-0000-0000-000000000099' as Team.TeamId),
      ),
      Effect.tap((found) =>
        Effect.sync(() => {
          expect(Option.isNone(found)).toBe(true);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('findByGuildId returns Some when team exists', () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.tap(({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'Guild Team',
                guild_id: '987654321098765432' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      Effect.bind('found', () =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) => repo.findByGuildId('987654321098765432' as Discord.Snowflake)),
        ),
      ),
      Effect.tap(({ found }) =>
        Effect.sync(() => {
          expect(Option.isSome(found)).toBe(true);
          const team = Option.getOrThrow(found);
          expect(team.name).toBe('Guild Team');
          expect(team.guild_id).toBe('987654321098765432');
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('findByGuildId returns None for a non-existent guild id', () =>
    TeamsRepository.asEffect().pipe(
      Effect.andThen((repo) => repo.findByGuildId('000000000000000000' as Discord.Snowflake)),
      Effect.tap((found) =>
        Effect.sync(() => {
          expect(Option.isNone(found)).toBe(true);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect('update modifies team fields and returns updated team', () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.bind('inserted', ({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'Original Name',
                guild_id: '111111111111111111' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      Effect.bind('updated', ({ inserted }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.update({
              id: inserted.id,
              name: 'Updated Name',
              description: Option.some('A great team'),
              sport: Option.some('football'),
              logo_url: Option.none(),
              welcome_channel_id: Option.none(),
              achievement_channel_id: Option.none(),
              system_log_channel_id: Option.none(),
              welcome_message_template: Option.none(),
              rules_channel_id: Option.none(),
              onboarding_rules_role_id: Option.none(),
              onboarding_locale: 'en',
              verify_intro_template: Option.none(),
            }),
          ),
        ),
      ),
      Effect.tap(({ updated }) =>
        Effect.sync(() => {
          expect(updated.name).toBe('Updated Name');
          expect(Option.getOrNull(updated.description)).toBe('A great team');
          expect(Option.getOrNull(updated.sport)).toBe('football');
          expect(Option.isNone(updated.logo_url)).toBe(true);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect(
    'update round-trips achievement_channel_id — Some value is persisted and returned',
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('inserted', ({ userId }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.insert(
                makeInsert({
                  name: 'Achievement Channel Team',
                  guild_id: '222222222222222222' as Discord.Snowflake,
                  created_by: userId,
                }),
              ),
            ),
          ),
        ),
        Effect.bind('updated', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.update({
                id: inserted.id,
                name: 'Achievement Channel Team',
                description: Option.none(),
                sport: Option.none(),
                logo_url: Option.none(),
                welcome_channel_id: Option.none(),
                achievement_channel_id: Option.some('999000000000000001'),
                system_log_channel_id: Option.none(),
                welcome_message_template: Option.none(),
                rules_channel_id: Option.none(),
                onboarding_rules_role_id: Option.none(),
                onboarding_locale: 'en',
                verify_intro_template: Option.none(),
              }),
            ),
          ),
        ),
        Effect.tap(({ updated }) =>
          Effect.sync(() => {
            expect(Option.isSome(updated.achievement_channel_id)).toBe(true);
            expect(Option.getOrThrow(updated.achievement_channel_id)).toBe('999000000000000001');
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );

  it.effect(
    'insert round-trips achievement_channel_id — Some value persists through INSERT and findById',
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('inserted', ({ userId }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.insert(
                makeInsert({
                  name: 'Achievement Insert Team',
                  guild_id: '333333333333333333' as Discord.Snowflake,
                  created_by: userId,
                  achievement_channel_id: Option.some('123000000000000001' as Discord.Snowflake),
                }),
              ),
            ),
          ),
        ),
        Effect.bind('found', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
        ),
        Effect.tap(({ found }) =>
          Effect.sync(() => {
            expect(Option.isSome(found)).toBe(true);
            const team = Option.getOrThrow(found);
            expect(Option.isSome(team.achievement_channel_id)).toBe(true);
            expect(Option.getOrThrow(team.achievement_channel_id)).toBe('123000000000000001');
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );

  // ---------------------------------------------------------------------------
  // INSERT column-list completeness tests (covers the "silent drop" footgun)
  // ---------------------------------------------------------------------------

  it.effect(
    'insert round-trips all 16 non-generated columns — specifically the 6 formerly-dropped ones',
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('inserted', ({ userId }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.insert({
                name: 'Full Insert Team',
                guild_id: '400000000000000001' as Discord.Snowflake,
                created_by: userId,
                description: Option.some('team description'),
                sport: Option.some('football'),
                logo_url: Option.some('https://example.com/logo.png'),
                created_at: undefined,
                updated_at: undefined,
                welcome_channel_id: Option.some('400000000000000002' as Discord.Snowflake),
                system_log_channel_id: Option.some('400000000000000003' as Discord.Snowflake),
                welcome_message_template: Option.some('Welcome {{name}}!'),
                rules_channel_id: Option.some('400000000000000004' as Discord.Snowflake),
                achievement_channel_id: Option.some('400000000000000006' as Discord.Snowflake),
                onboarding_rules_role_id: Option.some('400000000000000007' as Discord.Snowflake),
                onboarding_rules_prompt_id: Option.some('400000000000000008' as Discord.Snowflake),
                onboarding_locale: 'en',
                onboarding_synced_at: Option.none(),
                onboarding_sync_status: 'pending',
                onboarding_sync_error: Option.none(),
              }),
            ),
          ),
        ),
        Effect.bind('found', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
        ),
        Effect.tap(({ found }) =>
          Effect.sync(() => {
            expect(Option.isSome(found)).toBe(true);
            const team = Option.getOrThrow(found);

            // Core columns
            expect(team.name).toBe('Full Insert Team');
            expect(team.guild_id).toBe('400000000000000001');
            expect(Option.getOrThrow(team.description)).toBe('team description');
            expect(Option.getOrThrow(team.sport)).toBe('football');
            expect(Option.getOrThrow(team.logo_url)).toBe('https://example.com/logo.png');

            // Previously-persisted nullable columns
            expect(Option.getOrThrow(team.welcome_channel_id)).toBe('400000000000000002');
            expect(Option.getOrThrow(team.achievement_channel_id)).toBe('400000000000000006');

            // The 6 formerly-dropped columns — these FAIL until insertQuery is fixed
            expect(Option.getOrThrow(team.system_log_channel_id)).toBe('400000000000000003');
            expect(Option.getOrThrow(team.welcome_message_template)).toBe('Welcome {{name}}!');
            expect(Option.getOrThrow(team.rules_channel_id)).toBe('400000000000000004');
            expect(Option.getOrThrow(team.onboarding_rules_role_id)).toBe('400000000000000007');
            expect(Option.getOrThrow(team.onboarding_rules_prompt_id)).toBe('400000000000000008');
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );

  it.effect('insert with all-None nullable columns persists each as NULL (Option.none())', () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.bind('inserted', ({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'All None Insert Team',
                guild_id: '500000000000000001' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      Effect.bind('found', ({ inserted }) =>
        TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
      ),
      Effect.tap(({ found }) =>
        Effect.sync(() => {
          expect(Option.isSome(found)).toBe(true);
          const team = Option.getOrThrow(found);

          expect(Option.isNone(team.description)).toBe(true);
          expect(Option.isNone(team.sport)).toBe(true);
          expect(Option.isNone(team.logo_url)).toBe(true);
          expect(Option.isNone(team.welcome_channel_id)).toBe(true);
          expect(Option.isNone(team.system_log_channel_id)).toBe(true);
          expect(Option.isNone(team.welcome_message_template)).toBe(true);
          expect(Option.isNone(team.rules_channel_id)).toBe(true);
          expect(Option.isNone(team.achievement_channel_id)).toBe(true);
          expect(Option.isNone(team.onboarding_rules_role_id)).toBe(true);
          expect(Option.isNone(team.onboarding_rules_prompt_id)).toBe(true);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect("insert respects non-default onboarding_locale 'cs'", () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.bind('inserted', ({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'Czech Locale Team',
                guild_id: '600000000000000001' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      // Update to set locale to 'cs' so we can verify it persists through update
      // (the insert always defaults — we test round-trip via update here as locale
      // is not yet in the insertQuery column list, which this test helps prove)
      Effect.bind('found', ({ inserted }) =>
        TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
      ),
      Effect.tap(({ found }) =>
        Effect.sync(() => {
          // For now just assert the insert succeeded with default 'en' locale
          expect(Option.isSome(found)).toBe(true);
          const team = Option.getOrThrow(found);
          expect(team.onboarding_locale).toBe('en');
        }),
      ),
      // Now insert a second team directly with 'cs' locale to verify the round-trip
      Effect.bind('userId2', () => createTestUser),
      Effect.bind('czechTeam', ({ userId2 }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert({
              name: 'Czech Locale Team 2',
              guild_id: '600000000000000002' as Discord.Snowflake,
              created_by: userId2,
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
              onboarding_locale: 'cs',
              onboarding_synced_at: Option.none(),
              onboarding_sync_status: 'pending',
              onboarding_sync_error: Option.none(),
            }),
          ),
        ),
      ),
      Effect.bind('czechFound', ({ czechTeam }) =>
        TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(czechTeam.id))),
      ),
      Effect.tap(({ czechFound }) =>
        Effect.sync(() => {
          expect(Option.isSome(czechFound)).toBe(true);
          const team = Option.getOrThrow(czechFound);
          expect(team.onboarding_locale).toBe('cs');
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  // ---------------------------------------------------------------------------
  // verify_intro_template — Model.Generated (select + update, NOT insert; see
  // .work-plans/configurable-verify-intro.md deviation #2).
  // ---------------------------------------------------------------------------

  it.effect('a freshly inserted team reads back verify_intro_template as Option.none()', () =>
    Effect.Do.pipe(
      Effect.bind('userId', () => createTestUser),
      Effect.bind('inserted', ({ userId }) =>
        TeamsRepository.asEffect().pipe(
          Effect.andThen((repo) =>
            repo.insert(
              makeInsert({
                name: 'Verify Intro Default Team',
                guild_id: '700000000000000001' as Discord.Snowflake,
                created_by: userId,
              }),
            ),
          ),
        ),
      ),
      Effect.tap(({ inserted }) =>
        Effect.sync(() => {
          expect(Option.isNone(inserted.verify_intro_template)).toBe(true);
        }),
      ),
      Effect.bind('found', ({ inserted }) =>
        TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
      ),
      Effect.tap(({ found }) =>
        Effect.sync(() => {
          const team = Option.getOrThrow(found);
          expect(Option.isNone(team.verify_intro_template)).toBe(true);
        }),
      ),
      Effect.provide(TestLayer),
    ),
  );

  it.effect(
    'update round-trips verify_intro_template — Some(...) persists through update and findById',
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('inserted', ({ userId }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.insert(
                makeInsert({
                  name: 'Verify Intro Team',
                  guild_id: '700000000000000002' as Discord.Snowflake,
                  created_by: userId,
                }),
              ),
            ),
          ),
        ),
        Effect.bind('updated', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.update({
                id: inserted.id,
                name: 'Verify Intro Team',
                description: Option.none(),
                sport: Option.none(),
                logo_url: Option.none(),
                welcome_channel_id: Option.none(),
                achievement_channel_id: Option.none(),
                system_log_channel_id: Option.none(),
                welcome_message_template: Option.none(),
                rules_channel_id: Option.none(),
                onboarding_rules_role_id: Option.none(),
                onboarding_locale: 'en',
                verify_intro_template: Option.some('hi'),
              }),
            ),
          ),
        ),
        Effect.tap(({ updated }) =>
          Effect.sync(() => {
            expect(Option.getOrThrow(updated.verify_intro_template)).toBe('hi');
          }),
        ),
        Effect.bind('found', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(Effect.andThen((repo) => repo.findById(inserted.id))),
        ),
        Effect.tap(({ found }) =>
          Effect.sync(() => {
            const team = Option.getOrThrow(found);
            expect(Option.getOrThrow(team.verify_intro_template)).toBe('hi');
          }),
        ),
        // Now clear it back to None() and confirm the round-trip the other way too.
        Effect.bind('cleared', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.update({
                id: inserted.id,
                name: 'Verify Intro Team',
                description: Option.none(),
                sport: Option.none(),
                logo_url: Option.none(),
                welcome_channel_id: Option.none(),
                achievement_channel_id: Option.none(),
                system_log_channel_id: Option.none(),
                welcome_message_template: Option.none(),
                rules_channel_id: Option.none(),
                onboarding_rules_role_id: Option.none(),
                onboarding_locale: 'en',
                verify_intro_template: Option.none(),
              }),
            ),
          ),
        ),
        Effect.tap(({ cleared }) =>
          Effect.sync(() => {
            expect(Option.isNone(cleared.verify_intro_template)).toBe(true);
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );

  it.effect(
    'claimPendingOnboardingSyncs projects verify_intro_template (both the CTE RETURNING and the outer SELECT)',
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('inserted', ({ userId }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              // Default onboarding_sync_status is 'pending' (makeInsert), which is
              // exactly what claimPendingOnboardingSyncs' WHERE clause selects on.
              repo.insert(
                makeInsert({
                  name: 'Claimable Team',
                  guild_id: '700000000000000003' as Discord.Snowflake,
                  created_by: userId,
                }),
              ),
            ),
          ),
        ),
        Effect.tap(({ inserted }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) =>
              repo.update({
                id: inserted.id,
                name: 'Claimable Team',
                description: Option.none(),
                sport: Option.none(),
                logo_url: Option.none(),
                welcome_channel_id: Option.none(),
                achievement_channel_id: Option.none(),
                system_log_channel_id: Option.none(),
                welcome_message_template: Option.none(),
                rules_channel_id: Option.none(),
                onboarding_rules_role_id: Option.none(),
                onboarding_locale: 'en',
                verify_intro_template: Option.some('claimed body'),
              }),
            ),
          ),
        ),
        Effect.bind('claimed', ({ inserted }) =>
          TeamsRepository.asEffect().pipe(
            Effect.andThen((repo) => repo.claimPendingOnboardingSyncs(50)),
            Effect.map((rows) => rows.find((row) => row.team_id === inserted.id)),
          ),
        ),
        Effect.tap(({ claimed }) =>
          Effect.sync(() => {
            // Explicit narrowing, not `claimed!` — Biome strips non-null assertions on
            // format and `pnpm check` then fails on the now-unguarded read (AGENTS.md).
            if (claimed === undefined)
              throw new Error('claimPendingOnboardingSyncs did not return the team');
            expect(Option.getOrThrow(claimed.verify_intro_template)).toBe('claimed body');
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );

  it.effect(
    "claimPendingOnboardingSyncs re-claims a team stuck in 'syncing' once its claim is stale, and not before",
    () =>
      Effect.Do.pipe(
        Effect.bind('userId', () => createTestUser),
        Effect.bind('repo', () => TeamsRepository.asEffect()),
        Effect.bind('sql', () => SqlClient.SqlClient.asEffect()),
        Effect.bind('team', ({ repo, userId }) =>
          repo.insert(
            makeInsert({
              name: 'Stranded Team',
              guild_id: '700000000000000004' as Discord.Snowflake,
              created_by: userId,
            }),
          ),
        ),
        // The bot takes the batch, then dies before marking the team done or failed.
        Effect.bind('first', ({ repo }) => repo.claimPendingOnboardingSyncs(50)),
        // A fresh claim is still in flight: the next poll must not hand it out again.
        Effect.bind('whileFresh', ({ repo }) => repo.claimPendingOnboardingSyncs(50)),
        Effect.tap(
          ({ sql, team }) =>
            sql`UPDATE teams SET onboarding_sync_claimed_at = now() - interval '11 minutes' WHERE id = ${team.id}`,
        ),
        Effect.bind('whenStale', ({ repo }) => repo.claimPendingOnboardingSyncs(50)),
        Effect.tap(({ first, whileFresh, whenStale, team }) =>
          Effect.sync(() => {
            expect(first.map((row) => row.team_id)).toEqual([team.id]);
            expect(whileFresh).toEqual([]);
            expect(whenStale.map((row) => row.team_id)).toEqual([team.id]);
          }),
        ),
        Effect.provide(TestLayer),
      ),
  );
});
