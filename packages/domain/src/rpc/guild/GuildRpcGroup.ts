import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/unstable/rpc';
import * as Discord from '~/models/Discord.js';
import { OnboardingLocale, OnboardingSyncErrorCode } from '~/models/Onboarding.js';
import { PersonalChannelBucket } from '~/models/PersonalEventChannel.js';
import { TeamId } from '~/models/Team.js';
import { TeamMemberId } from '~/models/TeamMember.js';
import * as User from '~/models/User.js';
import {
  GuildNotFound,
  RsvpMemberNotFound,
  UpcomingEventsForUserResult,
} from '../event/EventRpcModels.js';
import {
  CompleteProfileGuildNotFound,
  CompleteProfileInvalidInput,
  CompleteProfileNotMember,
  LoginLinkRateLimited,
  LoginLinkUserNotFound,
} from './GuildRpcModels.js';

export const PendingOnboardingSyncEntry = Schema.Struct({
  team_id: TeamId,
  guild_id: Discord.Snowflake,
  team_name: Schema.String,
  onboarding_locale: OnboardingLocale,
  rules_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
  welcome_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
  onboarding_rules_role_id: Schema.OptionFromNullOr(Discord.Snowflake),
  onboarding_rules_prompt_id: Schema.OptionFromNullOr(Discord.Snowflake),
  is_community_enabled: Schema.Boolean,
  // Drives the verify-channel intro reconcile in the bot's onboarding processor. Absent key
  // = an old server; None means "use the built-in copy", which is also the reconcile target.
  verify_intro_template: Schema.OptionFromOptionalKey(Schema.String),
});

export const GuildRpcGroup = RpcGroup.make(
  Rpc.make('RegisterGuild', {
    payload: {
      guild_id: Discord.Snowflake,
      guild_name: Schema.String,
      // Tolerate missing key from pre-0.12.0 bot replicas during deploy windows.
      is_community_enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(() => false)),
    },
  }),
  Rpc.make('UnregisterGuild', {
    payload: { guild_id: Discord.Snowflake },
  }),
  Rpc.make('IsGuildRegistered', {
    payload: { guild_id: Discord.Snowflake },
    success: Schema.Boolean,
  }),
  Rpc.make('SyncGuildChannels', {
    payload: {
      guild_id: Discord.Snowflake,
      channels: Schema.Array(
        Schema.Struct({
          channel_id: Discord.Snowflake,
          name: Schema.String,
          type: Schema.Number,
          parent_id: Schema.OptionFromNullOr(Discord.Snowflake),
        }),
      ),
    },
  }),
  Rpc.make('UpdateChannelName', {
    payload: {
      channel_id: Discord.Snowflake,
      name: Schema.String,
    },
  }),
  Rpc.make('UpsertChannel', {
    payload: {
      guild_id: Discord.Snowflake,
      channel_id: Discord.Snowflake,
      name: Schema.String,
      type: Schema.Number,
      parent_id: Schema.OptionFromNullOr(Discord.Snowflake),
    },
  }),
  Rpc.make('DeleteChannel', {
    payload: {
      guild_id: Discord.Snowflake,
      channel_id: Discord.Snowflake,
    },
  }),
  Rpc.make('ReconcileMembers', {
    payload: {
      guild_id: Discord.Snowflake,
      members: Schema.Array(
        Schema.Struct({
          discord_id: Schema.String,
          username: Schema.String,
          avatar: Schema.OptionFromNullOr(Schema.String),
          roles: Schema.Array(Schema.String),
          nickname: Schema.OptionFromNullOr(Schema.String),
          display_name: Schema.OptionFromNullOr(Schema.String),
        }),
      ),
      // PR-8 (CC-10 S6): whether `members` is the FULL guild member list. A bot older than PR-8
      // omits the key entirely, which is conservative — a missing key is treated as "possibly
      // truncated" so it never gates `discord_joined_at` / `bot_guilds.members_backfilled_at`
      // on an incomplete page. It does NOT gate the diff, which is per-member and safe on a
      // partial page.
      complete: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(() => false)),
    },
  }),
  Rpc.make('RegisterMember', {
    payload: {
      guild_id: Discord.Snowflake,
      discord_id: Schema.String,
      username: Schema.String,
      avatar: Schema.OptionFromNullOr(Schema.String),
      roles: Schema.Array(Schema.String),
      nickname: Schema.OptionFromNullOr(Schema.String),
      display_name: Schema.OptionFromNullOr(Schema.String),
      invite_code: Schema.OptionFromNullOr(Schema.String),
      // PR-8 (CC-10, blocker 7): tri-state provenance of this observation. `Option.none()` means
      // *unknown* — the key is entirely absent, which can only come from a bot older than PR-8.
      // On `None` the server must NOT set `discord_joined_at` and must NOT run the role diff (see
      // `rpc/guild/index.ts` `registerMember`). Do NOT default this to `'reconcile'` with
      // `withDecodingDefaultKey` — that is exactly what made a real join indistinguishable from a
      // reconcile pass and permanently stranded the member (blocker 7).
      //
      // Only two literals, not three (blocker "also fix" item, whole-series review of
      // `fix/discord-onboarding-webapp`): the bot only ever sends `'member_add'`
      // (`applications/bot/src/events/index.ts`) and the server only ever supplies `'reconcile'`
      // itself (`rpc/guild/index.ts`'s `Guild/ReconcileMembers`); `observeGuildMembership` only
      // branches on whether `source` is present at all, never on which literal it holds. A third,
      // never-produced `'interaction'` value was unproducible dead wire surface — dropped rather
      // than wired, since no interaction-driven caller of `RegisterMember` exists to produce it.
      source: Schema.OptionFromOptionalKey(Schema.Literals(['member_add', 'reconcile'])),
    },
    success: Schema.OptionFromNullOr(
      Schema.Struct({
        system_log_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
        welcome: Schema.OptionFromNullOr(
          Schema.Struct({
            welcome_channel_id: Schema.OptionFromNullOr(Discord.Snowflake),
            welcome_message_rendered: Schema.OptionFromNullOr(Schema.String),
            group_name: Schema.OptionFromNullOr(Schema.String),
            group_color_int: Schema.OptionFromNullOr(Schema.Number),
            inviter_discord_id: Schema.OptionFromNullOr(Discord.Snowflake),
          }),
        ),
        invite_code: Schema.OptionFromNullOr(Schema.String),
        // Top level, outside `welcome` — the profile-gate cohort (a plain Discord invite, no
        // Sideline invite context) gets `welcome: None` today, so the bot needs these fields to
        // act on a join with no welcome embed at all. Absent key = an old server. Safe direction
        // is "never nag", so default true.
        profile_complete: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(() => true)),
        // `team_settings.require_complete_profile`. Absent = off = the bot does nothing.
        profile_gate_enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(() => false)),
        // `teams.onboarding_locale`. `GuildMemberAdd` has no `guild_locale` to read, so the locale
        // for every string the bot posts at join time rides on the DTO.
        verify_locale: OnboardingLocale.pipe(Schema.withDecodingDefaultKey(() => 'en')),
        // `teams.verify_intro_template` — the create path for the verify channel needs it at
        // join time. Absent key = an old server (rolling deploy is bot -> server -> web), so
        // OptionFromOptionalKey rather than OptionFromNullOr: None falls back to the built-in copy.
        verify_intro_template: Schema.OptionFromOptionalKey(Schema.String),
      }),
    ),
  }),
  Rpc.make('RemoveMember', {
    payload: {
      guild_id: Discord.Snowflake,
      discord_id: Discord.Snowflake,
    },
  }),
  Rpc.make('PendingGuildJoins', {
    success: Schema.Array(
      Schema.Struct({
        id: Schema.String.pipe(Schema.check(Schema.isUUID())),
        guild_id: Discord.Snowflake,
        discord_id: Schema.String,
        access_token: Schema.String,
      }),
    ),
  }),
  Rpc.make('MarkGuildJoinDone', {
    payload: { id: Schema.String.pipe(Schema.check(Schema.isUUID())) },
  }),
  Rpc.make('MarkGuildJoinFailed', {
    payload: { id: Schema.String.pipe(Schema.check(Schema.isUUID())), error: Schema.String },
  }),
  Rpc.make('PendingOnboardingSyncs', {
    payload: { limit: Schema.Number },
    success: Schema.Array(PendingOnboardingSyncEntry),
  }),
  Rpc.make('MarkOnboardingSyncDone', {
    payload: {
      team_id: TeamId,
      prompt_id: Schema.OptionFromNullOr(Discord.Snowflake),
    },
    success: Schema.Struct({ updated: Schema.Boolean }),
  }),
  Rpc.make('MarkOnboardingSyncFailed', {
    payload: {
      team_id: TeamId,
      error_code: OnboardingSyncErrorCode,
      error_detail: Schema.String,
    },
    success: Schema.Struct({ updated: Schema.Boolean }),
  }),
  Rpc.make('RevertOnboardingSync', {
    payload: { team_id: TeamId },
  }),
  Rpc.make('MarkOnboardingSyncSkipped', {
    payload: { team_id: TeamId },
  }),
  Rpc.make('GetOnboardingRulesRoleId', {
    payload: { guild_id: Discord.Snowflake },
    success: Schema.OptionFromNullOr(Discord.Snowflake),
  }),
  Rpc.make('SyncCommunityFlags', {
    payload: {
      guilds: Schema.Array(
        Schema.Struct({
          guild_id: Discord.Snowflake,
          is_community_enabled: Schema.Boolean,
        }),
      ),
    },
  }),
  Rpc.make('ListGuildRoles', {
    payload: { guild_id: Discord.Snowflake },
    success: Schema.Array(
      Schema.Struct({
        id: Discord.Snowflake,
        name: Schema.String,
        color: Schema.Number,
        position: Schema.Number,
        managed: Schema.Boolean,
      }),
    ),
  }),
  Rpc.make('SyncGuildRoles', {
    payload: {
      guild_id: Discord.Snowflake,
      roles: Schema.Array(
        Schema.Struct({
          role_id: Discord.Snowflake,
          name: Schema.String,
          color: Schema.Number,
          position: Schema.Number,
          managed: Schema.Boolean,
        }),
      ),
    },
  }),
  Rpc.make('UpsertGuildRole', {
    payload: {
      guild_id: Discord.Snowflake,
      role_id: Discord.Snowflake,
      name: Schema.String,
      color: Schema.Number,
      position: Schema.Number,
      managed: Schema.Boolean,
    },
  }),
  Rpc.make('DeleteGuildRole', {
    payload: {
      guild_id: Discord.Snowflake,
      role_id: Discord.Snowflake,
    },
  }),
  // Personal event channel provisioning RPCs
  Rpc.make('GetGuildsNeedingPersonalProvisioning', {
    payload: { limit: Schema.Number },
    success: Schema.Array(Discord.Snowflake),
  }),
  Rpc.make('GetPersonalEventsCategory', {
    payload: { guild_id: Discord.Snowflake },
    success: Schema.OptionFromNullOr(Discord.Snowflake),
  }),
  Rpc.make('GetMembersNeedingPersonalChannel', {
    payload: { guild_id: Discord.Snowflake, limit: Schema.Number },
    success: Schema.Array(
      Schema.Struct({
        team_id: TeamId,
        team_member_id: TeamMemberId,
        discord_id: Discord.Snowflake,
        // Best-effort display name for the {name} channel-format placeholder.
        name: Schema.String,
        // The team's discord_personal_events_channel_format template.
        channel_format: Schema.String,
        // Nastavitelná docházka (plan §5.4): which bucket this member still needs.
        // Rolling-deploy default so an older server/bot decodes as the combined channel.
        bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
      }),
    ),
  }),
  // Members who currently have a personal channel but are no longer eligible
  // (excluded by the configured personal-events group). Used for de-provisioning.
  Rpc.make('GetPersonalChannelsToDeprovision', {
    payload: { guild_id: Discord.Snowflake, limit: Schema.Number },
    success: Schema.Array(
      Schema.Struct({
        team_id: TeamId,
        team_member_id: TeamMemberId,
        discord_channel_id: Discord.Snowflake,
        bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
      }),
    ),
  }),
  Rpc.make('ReservePersonalChannel', {
    payload: {
      team_id: TeamId,
      team_member_id: TeamMemberId,
      bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
    },
    success: Schema.Struct({ reserved: Schema.Boolean }),
  }),
  Rpc.make('SavePersonalChannelId', {
    payload: {
      team_id: TeamId,
      team_member_id: TeamMemberId,
      discord_channel_id: Discord.Snowflake,
      // The channel-name format applied when creating the channel.
      channel_format: Schema.String,
      bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
    },
  }),
  // Records the channel-name format last applied to a member's channel (after a
  // rename), so format-change drift can be detected.
  Rpc.make('SavePersonalChannelFormat', {
    payload: {
      team_id: TeamId,
      team_member_id: TeamMemberId,
      channel_format: Schema.String,
      bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
    },
  }),
  // Members whose personal channel name was rendered with a now-outdated format
  // (the team's channel-name format changed). Used to rename existing channels.
  Rpc.make('GetPersonalChannelsToRename', {
    payload: { guild_id: Discord.Snowflake, limit: Schema.Number },
    success: Schema.Array(
      Schema.Struct({
        team_id: TeamId,
        team_member_id: TeamMemberId,
        discord_id: Discord.Snowflake,
        discord_channel_id: Discord.Snowflake,
        name: Schema.String,
        channel_format: Schema.String,
        bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
      }),
    ),
  }),
  // Marks all of a team's active upcoming events dirty so the reconcile loop
  // backfills personal messages (e.g. into a freshly-provisioned channel).
  Rpc.make('MarkTeamPersonalEventsDirty', {
    payload: { team_id: TeamId },
  }),
  // Classifies a channel for the `/event refresh` command: a member's personal events
  // channel (with that member's identity), or neither — plus whether the caller is a
  // team admin (holds the `team:manage` permission). The `'global'` kind is a DEAD
  // literal kept only for schema compatibility; the handler never returns it, as the
  // shared events board was removed in #547. The bot compares `owner_discord_id` to the
  // caller to tell the caller's own personal channel apart from another member's (admin-only).
  Rpc.make('IdentifyEventsChannel', {
    payload: {
      guild_id: Discord.Snowflake,
      channel_id: Discord.Snowflake,
      discord_user_id: Discord.Snowflake,
    },
    success: Schema.Struct({
      kind: Schema.Literals(['global', 'personal', 'none']),
      team_id: Schema.OptionFromNullOr(TeamId),
      team_member_id: Schema.OptionFromNullOr(TeamMemberId),
      owner_discord_id: Schema.OptionFromNullOr(Discord.Snowflake),
      is_admin: Schema.Boolean,
    }),
  }),
  // Resolves the caller's team membership and whether they hold the `team:manage`
  // permission (team admin) for the given guild. Used by the `/sudo` command to
  // authorize admin-only actions without requiring a specific channel context.
  Rpc.make('CheckTeamAdmin', {
    payload: { guild_id: Discord.Snowflake, discord_user_id: Discord.Snowflake },
    success: Schema.Struct({
      team_id: Schema.OptionFromNullOr(TeamId),
      is_admin: Schema.Boolean,
      // The `/menu` command shows only the actions the caller may run. Optional: the bot ships
      // before the server. Plain strings, not `Role.Permission`: an old bot must not fail to
      // decode (and break `/sudo`) when a newer server knows one more permission.
      permissions: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  }),
  // Begins (or restarts) a `/sudo` session for a caller in a guild: persists the
  // audit-message location + start time so the session can later be closed by
  // `EndSudoSession` (via the "leave sudo" button or by re-running `/sudo`).
  Rpc.make('BeginSudoSession', {
    payload: {
      guild_id: Discord.Snowflake,
      discord_user_id: Discord.Snowflake,
      system_channel_id: Discord.Snowflake,
      audit_message_id: Discord.Snowflake,
      started_at: Schema.DateTimeUtc,
    },
    success: Schema.Struct({}),
  }),
  // Ends the caller's active `/sudo` session for a guild (if any), returning the
  // audit-message location + start time so the bot can close that message and
  // report the elapsed duration. Returns None if there was no active session.
  Rpc.make('EndSudoSession', {
    payload: { guild_id: Discord.Snowflake, discord_user_id: Discord.Snowflake },
    success: Schema.Struct({
      session: Schema.OptionFromNullOr(
        Schema.Struct({
          started_at: Schema.DateTimeUtc,
          system_channel_id: Discord.Snowflake,
          audit_message_id: Discord.Snowflake,
        }),
      ),
    }),
  }),
  Rpc.make('DeletePersonalChannel', {
    payload: {
      team_id: TeamId,
      team_member_id: TeamMemberId,
      bucket: PersonalChannelBucket.pipe(Schema.withDecodingDefaultKey(() => 'all')),
    },
    success: Schema.OptionFromNullOr(Discord.Snowflake),
  }),
  Rpc.make('ListPersonalChannelsForEvent', {
    payload: { event_id: Schema.String },
    success: Schema.Array(
      Schema.Struct({
        team_member_id: TeamMemberId,
        discord_id: Discord.Snowflake,
        personal_channel_id: Discord.Snowflake,
      }),
    ),
  }),
  Rpc.make('GetPersonalChannelTargetCategory', {
    payload: { team_id: TeamId },
    success: Schema.Struct({
      category_id: Schema.OptionFromNullOr(Discord.Snowflake),
      is_overflow: Schema.Boolean,
    }),
  }),
  Rpc.make('AllocatePersonalOverflowCategory', {
    payload: { team_id: TeamId },
    success: Schema.Struct({ sequence: Schema.Int, exists: Schema.Boolean }),
  }),
  Rpc.make('SavePersonalOverflowCategoryId', {
    payload: {
      team_id: TeamId,
      sequence: Schema.Int,
      discord_category_id: Discord.Snowflake,
    },
  }),
  Rpc.make('ListPersonalOverflowCategories', {
    payload: { team_id: TeamId },
    success: Schema.Array(
      Schema.Struct({
        sequence: Schema.Int,
        discord_category_id: Discord.Snowflake,
      }),
    ),
  }),
  // All upcoming events for a user — same result shape as GetUpcomingEventsForUser but without pagination
  Rpc.make('GetAllUpcomingEventsForUser', {
    payload: {
      guild_id: Discord.Snowflake,
      discord_user_id: Discord.Snowflake,
    },
    success: UpcomingEventsForUserResult,
    error: Schema.Union([GuildNotFound, RsvpMemberNotFound]),
  }),
  // Persists profile data captured by the bot's `/complete` command: name + birth date +
  // gender on the user, jersey number on the caller's membership in the guild's team. The
  // payload is intentionally permissive (plain strings/numbers) so the bot can always encode
  // it without risking a raw SchemaError — validation happens server-side.
  Rpc.make('CompleteMemberProfile', {
    payload: {
      guild_id: Discord.Snowflake,
      discord_user_id: Discord.Snowflake,
      name: Schema.String,
      birth_date: Schema.String,
      gender: User.Gender,
      jersey_number: Schema.OptionFromNullOr(Schema.Number),
    },
    success: Schema.Struct({
      name: Schema.String,
      birth_date: Schema.String,
      gender: User.Gender,
      jersey_number: Schema.OptionFromNullOr(Schema.Number),
    }),
    error: Schema.Union([
      CompleteProfileGuildNotFound,
      CompleteProfileNotMember,
      CompleteProfileInvalidInput,
    ]),
  }),
  // Mints a single-use exchange token for the bot's `/login` command and returns the
  // plaintext ONCE. Issuing revokes every outstanding unconsumed link for that user, so
  // at most one live token exists per user at any moment — that, not the rate limiter,
  // is what bounds a spammed command.
  //
  // The returned token is a credential. The bot may only ever put it into an interaction
  // response that was already deferred EPHEMERAL (see `commands/login/handler.ts`).
  Rpc.make('IssueLoginLink', {
    payload: {
      discord_user_id: Discord.Snowflake,
      guild_id: Schema.OptionFromNullOr(Discord.Snowflake),
    },
    success: Schema.Struct({ url: Schema.String, expires_at: Schema.DateTimeUtc }),
    error: Schema.Union([LoginLinkUserNotFound, LoginLinkRateLimited]),
  }),
).prefix('Guild/');
