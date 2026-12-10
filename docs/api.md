# API Documentation

Sideline exposes a JSON REST API built with [`@effect/platform`](https://github.com/Effect-TS/effect/tree/main/packages/platform) `HttpApi`. Each endpoint is declared with fully typed request schemas, response schemas, error schemas, and middleware, making the source of truth the domain package at `packages/domain/src/api/`.

---

## Table of Contents

1. [General Information](#general-information)
2. [Authentication Flow](#authentication-flow)
3. [API Groups](#api-groups)
   - [Auth](#1-auth)
   - [Team](#2-team)
   - [Team Settings](#3-team-settings)
   - [Dashboard](#4-dashboard)
   - [Roster](#5-roster)
   - [Role](#6-role)
   - [Group](#7-group)
   - [Event](#8-event)
   - [Event RSVP](#9-event-rsvp)
   - [Event Series](#10-event-series)
   - [Training Type](#11-training-type)
   - [Age Threshold](#12-age-threshold)
   - [Activity Log](#13-activity-log)
   - [Activity Type](#14-activity-type)
   - [Activity Stats](#15-activity-stats)
   - [Leaderboard](#16-leaderboard)
   - [Invite](#17-invite)
   - [Notification](#18-notification)
   - [iCal](#19-ical)
   - [Achievement](#20-achievement)
   - [Weekly Summary](#21-weekly-summary)
   - [Translations](#22-translations)
   - [Finance](#23-finance)
   - [Version](#24-version)
   - [Expenses](#25-expenses)
   - [Team Onboarding](#26-team-onboarding)
   - [Weekly Challenge](#27-weekly-challenge)
   - [Dashboard Layout](#28-dashboard-layout)
   - [Channel](#29-channel)
   - [Email Forwarding](#30-email-forwarding)
   - [Event Roster](#31-event-roster)
   - [Global Admin](#32-global-admin)
   - [Player Rating](#33-player-rating)
   - [Team Generation](#34-team-generation)
   - [Rules Trainer](#35-rules-trainer)
   - [AI Assistant](#36-ai-assistant)
   - [Bank Sync](#37-bank-sync)
   - [Event Type](#38-event-type)
   - [Membership Plan](#39-membership-plan)
4. [RPC API](#rpc-api)
5. [Error Reference](#error-reference)

---

## General Information

| Property | Value |
|---|---|
| Base path | Configurable via `API_PREFIX` env var (default: `/api` in production) |
| Content-Type | `application/json` for all request and response bodies |
| Authentication | Bearer token in `Authorization: Bearer <token>` header |
| Error format | JSON object with a `_tag` field identifying the error type |
| Nullable fields | Fields that may be absent are sent as `null` in JSON (mapped to `Option` in the type system) |
| ID types | All IDs are branded strings (UUIDs) unless specified otherwise |
| DateTime format | ISO 8601 strings (e.g. `2024-06-15T14:30:00.000Z`) |

### HTTP Status Codes

| Code | Meaning |
|---|---|
| 200 | Success with response body |
| 201 | Resource created |
| 204 | Success with no body |
| 302 | Redirect |
| 400 | Bad request / validation error / business rule violation |
| 401 | Unauthenticated |
| 403 | Authenticated but forbidden |
| 404 | Resource not found |
| 409 | Conflict (duplicate, resource in use, etc.) |
| 410 | Gone (resource expired or permanently revoked) |

### Authorization Model

Most team-scoped endpoints require the caller to be a member of the target team. There are two helpers used by handlers:

- **`requireMembership`** — verifies the caller is a team member. Used by write handlers (create/update/delete). Global admins who are not members of the team are rejected with `403`.
- **`requireReadAccess`** — used by read-only handlers. If the caller is a team member, it behaves like `requireMembership`. If the caller is **not** a member but has `isGlobalAdmin = true`, it synthesises a read-only membership with the `VIEW_PERMISSIONS` set (`roster:view`, `member:view`, `role:view`, `finance:view`). This allows global admins to inspect any team's data without being enrolled as a member.

Endpoints using `requireReadAccess`:

| Group | Endpoints |
|---|---|
| Roster | `GET /teams/:teamId/members`, `GET /teams/:teamId/members/:memberId`, `GET /teams/:teamId/rosters`, `GET /teams/:teamId/rosters/:rosterId` |
| Role | `GET /teams/:teamId/roles`, `GET /teams/:teamId/roles/:roleId` |
| Finance | `GET /teams/:teamId/finance/fees`, `GET /teams/:teamId/finance/fees/:feeId`, `GET /teams/:teamId/finance/assignments`, `GET /teams/:teamId/finance/members/:memberId/assignments`, `GET /teams/:teamId/finance/payments`, `GET /teams/:teamId/finances/overview`, `GET /teams/:teamId/finance/payer-group`, `PUT /teams/:teamId/members/:memberId/payer` |
| Activity Stats | `GET /teams/:teamId/members/:memberId/activity-stats` |
| Team | `GET /teams/:teamId` |

Write handlers on all these resources continue to use `requireMembership`, so global admins cannot mutate team data.

---

## Authentication Flow

Authentication uses Discord OAuth 2.0. The typical flow is:

1. Call `GET /auth/login/url` to obtain the Discord authorization URL.
2. Redirect the user to that URL.
3. Discord redirects back to `GET /auth/callback?code=...&state=...`.
4. The server exchanges the code for tokens, creates or updates the user record, and issues a session cookie.
5. All subsequent authenticated requests use the session cookie or a `Authorization: Bearer <token>` header.

---

## API Groups

### 1. Auth

**Source:** `packages/domain/src/api/Auth.ts`
**Prefix:** `/auth`

The auth group handles Discord OAuth, user profile management, and team creation. Most endpoints require `AuthMiddleware` (Bearer token), except the three OAuth flow endpoints.

---

#### `GET /auth/login/url`

Returns the Discord OAuth authorization URL to redirect the user to.

**Auth:** None

**Response:** `200 OK`
```
string (URL)
```

---

#### `GET /auth/login`

Initiates the OAuth flow by redirecting the browser to Discord.

**Auth:** None

**Response:** `302 Redirect` — redirects to Discord OAuth page

---

#### `GET /auth/callback`

OAuth callback endpoint. Discord redirects here with the authorization code.

**Auth:** None

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `code` | `string` | No | Authorization code from Discord |
| `state` | `string` | No | CSRF state token |
| `error` | `string` | No | Error code from Discord if authorization was denied |

**Response:** `302 Redirect` — redirects to the frontend application after handling the code exchange

---

#### `GET /auth/me`

Returns the currently authenticated user's profile.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `CurrentUser`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `UserId` (string) | No | Internal user ID |
| `discordId` | `string` | No | Discord user snowflake |
| `username` | `string` | No | Discord username |
| `avatar` | `string \| null` | Yes | Discord avatar hash |
| `isProfileComplete` | `boolean` | No | Whether the user has completed their profile |
| `name` | `string \| null` | Yes | Display name from profile |
| `birthDate` | `string \| null` | Yes | Birth date (ISO 8601 date string) |
| `gender` | `"male" \| "female" \| "other" \| null` | Yes | Gender |
| `locale` | `"en" \| "cs"` | No | Preferred locale |
| `isGlobalAdmin` | `boolean` | No | Whether the user is a global admin. `true` when the user's `users.is_global_admin` DB flag is set **or** their Discord ID is in `APP_GLOBAL_ADMIN_DISCORD_IDS`. Global admins can manage translation overrides, mint team onboarding tokens, manage the global-admin roster (`/admin/global-admins`), and read data from any team regardless of membership. |
| `displayName` | `string` | No | Server-resolved display name. Precedence: profile name → Discord nickname → Discord display name → Discord username. Always non-empty. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `POST /auth/profile`

Completes a user's profile for the first time. Required after first login before joining teams.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** `CompleteProfileRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `string` | Yes | Non-empty | Display name |
| `birthDate` | `string` | Yes | Strict `YYYY-MM-DD` format; must be a real calendar date after 1900-01-01; user must be at least 6 years old | Birth date (ISO 8601 date string) |
| `gender` | `"male" \| "female" \| "other"` | Yes | One of the enum values | Gender |

**Response:** `200 OK` — `CurrentUser` (see `GET /auth/me` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `PATCH /auth/me/locale`

Updates the authenticated user's preferred locale.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** `UpdateLocaleRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `locale` | `"en" \| "cs"` | Yes | One of the enum values | New locale preference |

**Response:** `200 OK` — `CurrentUser` (see `GET /auth/me` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `PATCH /auth/me`

Updates the authenticated user's profile fields. All fields are optional; only provided fields are changed.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** `UpdateProfileRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `string \| null` | No | — | Display name (null clears the field) |
| `birthDate` | `string \| null` | No | Strict `YYYY-MM-DD` format; must be a real calendar date after 1900-01-01; user must be at least 6 years old | Birth date (null clears the field) |
| `gender` | `"male" \| "female" \| "other" \| null` | No | — | Gender (null clears the field) |

**Response:** `200 OK` — `CurrentUser` (see `GET /auth/me` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `GET /auth/me/teams`

Lists all teams the authenticated user is a member of, including their roles and permissions in each team.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `UserTeam[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` (string) | No | Team ID |
| `teamName` | `string` | No | Team display name |
| `roleNames` | `string[]` | No | Names of roles assigned to the user in this team |
| `permissions` | `Permission[]` | No | Aggregated permissions from all assigned roles |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `GET /auth/me/guilds`

Lists all Discord guilds where the authenticated user is a member, with information about whether the Sideline bot is present.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `DiscordGuild[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `Snowflake` (string) | No | Discord guild (server) ID |
| `name` | `string` | No | Guild name |
| `icon` | `string \| null` | Yes | Guild icon hash |
| `owner` | `boolean` | No | Whether the user is the guild owner |
| `botPresent` | `boolean` | No | Whether the Sideline bot is in this guild |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

#### `POST /auth/me/teams`

Creates a new team linked to a Discord guild.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** `CreateTeamRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `string` | Yes | 1–100 characters | Team name |
| `guildId` | `Snowflake` (string) | Yes | Valid Discord snowflake | Discord guild to link the team to |

**Response:** `200 OK` — `UserTeam` (see `GET /auth/me/teams` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |

---

### 2. Team

**Source:** `packages/domain/src/api/TeamApi.ts`

Manages team profile information.

---

#### `GET /teams/:teamId`

Returns the team's public profile information.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `TeamInfo`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Team name |
| `description` | `string \| null` | Yes | Team description |
| `sport` | `string \| null` | Yes | Sport or activity type |
| `logoUrl` | `string \| null` | Yes | URL to team logo |
| `guildId` | `Snowflake` | No | Linked Discord guild ID |
| `welcomeChannelId` | `Snowflake \| null` | Yes | Discord channel where the bot posts welcome embeds for new members |
| `achievementChannelId` | `Snowflake \| null` | Yes | Discord channel where the bot posts achievement congratulatory embeds; null means notifications are disabled |
| `systemLogChannelId` | `Snowflake \| null` | Yes | Private Discord channel where the bot logs every member join |
| `welcomeMessageTemplate` | `string \| null` | Yes | Template string for the welcome embed description (max 500 characters; supports `{memberMention}`, `{memberName}`, `{inviterMention}`, `{inviterName}`, `{groupName}`, `{teamName}`) |
| `verifyIntroTemplate` | `string \| null` | Yes | Body text override for the pinned intro embed in the bot-created verify channel (`nez-zacnes`/`start-here`); no placeholders; null uses the built-in copy |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

#### `PATCH /teams/:teamId`

Updates the team's profile information. All fields are optional.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpdateTeamRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `string` | No | 1–100 characters | New team name |
| `description` | `string \| null` | No | Max 500 characters; null clears the field | Team description |
| `sport` | `string \| null` | No | Max 50 characters; null clears the field | Sport or activity type |
| `logoUrl` | `string \| null` | No | Max 2048 characters; null clears the field | URL to team logo |
| `welcomeChannelId` | `Snowflake \| null` | No | null clears the field | Discord channel for welcome embeds |
| `achievementChannelId` | `Snowflake \| null` | No | null disables achievement notifications | Discord channel for achievement congratulatory embeds |
| `systemLogChannelId` | `Snowflake \| null` | No | null clears the field | Private Discord channel for join logs |
| `welcomeMessageTemplate` | `string \| null` | No | Max 500 characters; null clears the field | Template for welcome embed description |
| `verifyIntroTemplate` | `string \| null` | No | 1–2000 characters; null clears the field (falls back to the built-in copy) | Body text for the verify channel's pinned intro embed |

**Response:** `200 OK` — `TeamInfo` (see `GET /teams/:teamId` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `team:manage` permission |

---

#### `GET /teams/:teamId/me/event-preferences`

Returns the calling member's own event preferences for this team (Nastavitelná docházka / configurable attendance).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `MemberEventPreferences`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `showAttendeeList` | `boolean` | No | When `false`, hides the "Going" attendee-name list on the member's own event card (personal-channel embed and `/event list`); RSVP counts and the Attendees button are unaffected |
| `rsvpDmsTraining` | `boolean` | No | When `false`, no RSVP reminder DM for `training` events. Buckets match the personal-channel split; none of them affect the organiser-facing non-responders view or `missed_rsvps` accounting |
| `rsvpDmsTournament` | `boolean` | No | Same, for `tournament` and `match` events |
| `rsvpDmsOther` | `boolean` | No | Same, for `meeting`, `social` and `other` events |
| `personalChannelsSplit` | `boolean` | No | When `true`, the member's personal Discord events channel is split into three (training / tournament / other) instead of one combined channel |
| `personalChannelsAvailable` | `boolean` | No | `true` when the team has a `discord_personal_events_category_id` configured (i.e. personal channels exist at all for this team); response-only, advisory — a `PATCH` with `personalChannelsSplit` set is accepted even when this is `false` |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

#### `PATCH /teams/:teamId/me/event-preferences`

Updates the calling member's own event preferences for this team. All fields are required. The legacy `rsvpReminderDms` field is no longer accepted: a payload without the three buckets is rejected with `400`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpdateMemberEventPreferences`

| Field | Type | Required | Description |
|---|---|---|---|
| `showAttendeeList` | `boolean` | Yes | See `GET` above |
| `rsvpDmsTraining` | `boolean` | Yes | See `GET` above |
| `rsvpDmsTournament` | `boolean` | Yes | See `GET` above |
| `rsvpDmsOther` | `boolean` | Yes | See `GET` above |
| `personalChannelsSplit` | `boolean` | Yes | See `GET` above. Toggling this destroys the member's now-undesired personal channel(s) — and anything written in them — once the newly-desired channel(s) are provisioned; see `docs/discord-bot.md`'s Personal Events Provisioning Worker section |

**Response:** `200 OK` — `MemberEventPreferences` (see `GET` above for field descriptions)

Only a change to `showAttendeeList` marks the team's upcoming events' personal-channel messages dirty (`markTeamUpcomingEventsPersonalMessagesDirty`) so open event cards re-render without their attendee list; the reminder buckets and `personalChannelsSplit` take effect on the next reminder send / provisioning tick respectively, with no dirty-mark needed.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

### 3. Team Settings

**Source:** `packages/domain/src/api/TeamSettingsApi.ts`

Manages operational settings for a team, including event horizon, RSVP reminders, and Discord channel routing.

---

#### `GET /teams/:teamId/settings`

Returns the team's current settings.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `TeamSettingsInfo`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` | No | Team ID |
| `eventHorizonDays` | `integer` | No | How many days ahead to generate events from active series |
| `minPlayersThreshold` | `integer` | No | Minimum players for an event to show a warning |
| `rsvpRemindersEnabled` | `boolean` | No | Whether RSVP reminders are enabled for this team |
| `requireCompleteProfile` | `boolean` | No | Captain's opt-in for the profile-completeness gate: when `true`, a member with an incomplete profile (missing name/birth date/gender) is blocked from RSVPing, claiming a training, or reserving/adding a carpool car (see `RsvpProfileIncomplete`/`ClaimProfileIncomplete`/`CarpoolProfileIncomplete` below). Default `false`; also short-circuited server-wide by the `PROFILE_GATE_ENABLED` env var (see `docs/deployment.md`) |
| `membershipBillingEnabled` | `boolean` | No | Boolean projection of `team_settings.membership_billing_by_user_id` (`docs/database.md` § 12): when `true`, `MembershipBillingCron` bills every active member their membership plan's price once per season. `false` (the default, and what an old server that omits the key decodes to) means billing never runs for this team. Set via `PATCH /teams/:teamId/settings` below, which also records the saving caller as the user every credit deposit the cron writes is attributed to — removing that user from Sideline clears this back to `false` |
| `rsvpReminderDaysBefore` | `integer` | No | Days before an event the RSVP reminder is sent |
| `maxMissedRsvps` | `integer` | No | Consecutive missed-RSVP threshold; members holding the default role (built-in `Player` or the team's configured default, see `PUT /teams/:teamId/default-role`) whose `missed_rsvps` counter reaches this value stop receiving reminder DMs and are excluded from the non-responder list (range 1–50; default 4) |
| `claimRequestDaysBefore` | `integer` | No | Days before a training the coach claim-board message is posted (0 = on the training day; range 0–30) |
| `rsvpReminderTime` | `string` | No | Time of day the RSVP reminder fires (HH:MM in the team's timezone, e.g. `18:00`) |
| `remindersChannelId` | `Snowflake \| null` | Yes | Discord channel used as the fallback deep-link target in reminder DMs; reminders themselves are DM-only and nothing is posted when an event starts |
| `timezone` | `string` | No | IANA timezone name used for scheduling reminders and cron jobs (e.g. `Europe/Prague`) |
| `discordChannelTraining` | `Snowflake \| null` | Yes | Default Discord channel for training events |
| `discordChannelMatch` | `Snowflake \| null` | Yes | Default Discord channel for match events |
| `discordChannelTournament` | `Snowflake \| null` | Yes | Default Discord channel for tournament events |
| `discordChannelMeeting` | `Snowflake \| null` | Yes | Default Discord channel for meeting events |
| `discordChannelSocial` | `Snowflake \| null` | Yes | Default Discord channel for social events |
| `discordChannelOther` | `Snowflake \| null` | Yes | Default Discord channel for other events |
| `discordChannelLateRsvp` | `Snowflake \| null` | Yes | Discord channel where late-RSVP notifications are posted |
| `createDiscordChannelOnGroup` | `boolean` | No | Auto-create Discord channel when a group is created |
| `createDiscordChannelOnRoster` | `boolean` | No | Auto-create Discord channel when a roster is created |
| `discordArchiveCategoryId` | `Snowflake \| null` | Yes | Discord category channel used when cleanup mode is `archive` |
| `discordRosterCategoryId` | `Snowflake \| null` | Yes | Discord category under which new roster channels are created; `null` means guild-root placement |
| `discordPersonalEventsCategoryId` | `Snowflake \| null` | Yes | Discord category under which the bot creates private per-member event channels; `null` disables the personal-channel feature for this team |
| `discordPersonalEventsGroupId` | `GroupId \| null` | Yes | When set, only members of this group (and its descendant groups) receive a personal channel; `null` means all active members qualify |
| `discordPersonalEventsChannelFormat` | `string` | No | Template string for personal channel names; must contain `{name}` or `{discord_id}` (default `events-{discord_id}`) |
| `discordEventsChannelId` | `Snowflake \| null` | Yes | **Deprecated** (remove-global-events-board Release A): the shared "global" events board no longer exists, so this field is no longer read by the bot or shown in the web UI. Kept on the wire for compatibility until Release B removes it. |
| `discordChannelCleanupOnGroupDelete` | `'nothing' \| 'delete' \| 'archive'` | No | What to do with the Discord channel when a group is deleted: keep it (`nothing`), delete it (`delete`), or move it to the archive category (`archive`) |
| `discordChannelCleanupOnRosterDeactivate` | `'nothing' \| 'delete' \| 'archive'` | No | What to do with the Discord channel when a roster is deactivated: keep it (`nothing`), delete it (`delete`), or move it to the archive category (`archive`) |
| `discordRoleFormat` | `string` | No | Template string for Discord role names (must contain `{name}`; may contain `{emoji}`) |
| `discordChannelFormat` | `string` | No | Template string for Discord channel names (must contain `{name}`; may contain `{emoji}`) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

#### `PATCH /teams/:teamId/settings`

Updates the team's settings. All fields are optional; only provided fields are changed.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpdateTeamSettingsRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `eventHorizonDays` | `integer` | No | 1–365 | Days ahead to generate scheduled events |
| `minPlayersThreshold` | `integer` | No | 0–100 | Minimum player threshold |
| `rsvpRemindersEnabled` | `boolean` | No | — | Enable or disable RSVP reminders |
| `requireCompleteProfile` | `boolean` | No | — | Enable or disable the profile-completeness gate for this team (default `false`) |
| `membershipBillingEnabled` | `boolean` | No | — | Turn per-season membership-plan billing on or off. `true` stores the **saving caller's** user id into `membership_billing_by_user_id` (the recorder every cron-issued credit deposit is attributed to); `false` clears it to `NULL`. Absent key leaves the stored value unchanged |
| `rsvpReminderDaysBefore` | `integer` | No | 0–14 | Days before the event the reminder fires |
| `maxMissedRsvps` | `integer` | No | 1–50 | Consecutive missed-RSVP threshold above which a default-role member stops receiving reminders (default 4) |
| `claimRequestDaysBefore` | `integer` | No | 0–30 | Days before a training the coach claim-board message is posted; 0 posts on the training day |
| `rsvpReminderTime` | `string` | No | Valid HH:MM, max `23:54` | Time of day the reminder fires in the team's timezone |
| `remindersChannelId` | `Snowflake \| null` | No | — | Channel for reminders; null clears the field |
| `timezone` | `string` | No | Valid IANA timezone | Team timezone (e.g. `Europe/Prague`). Changing it re-anchors future, active, not-hand-edited series-generated `events` rows so their `start_time`/`end_time` (team-local wall clock, see [Event Series](#10-event-series)) keep resolving to the same clock reading under the new zone, instead of silently drifting to whatever instant the old zone's offset produced. |
| `discordChannelTraining` | `Snowflake \| null` | No | — | Channel for training events |
| `discordChannelMatch` | `Snowflake \| null` | No | — | Channel for match events |
| `discordChannelTournament` | `Snowflake \| null` | No | — | Channel for tournament events |
| `discordChannelMeeting` | `Snowflake \| null` | No | — | Channel for meeting events |
| `discordChannelSocial` | `Snowflake \| null` | No | — | Channel for social events |
| `discordChannelOther` | `Snowflake \| null` | No | — | Channel for other events |
| `discordChannelLateRsvp` | `Snowflake \| null` | No | — | Channel for late-RSVP notifications |
| `discordArchiveCategoryId` | `Snowflake \| null` | No | — | Discord category used when cleanup mode is `archive` |
| `discordRosterCategoryId` | `Snowflake \| null` | No | — | Discord category under which new roster channels are created; `null` clears the setting (guild-root placement) |
| `discordPersonalEventsCategoryId` | `Snowflake \| null` | No | — | Discord category for per-member private event channels; `null` disables the feature |
| `discordPersonalEventsGroupId` | `GroupId \| null` | No | — | Group restriction for personal channels; `null` clears any restriction (all active members qualify) |
| `discordPersonalEventsChannelFormat` | `string` | No | Must contain `{name}` or `{discord_id}` | Template string for personal channel names; default `events-{discord_id}` |
| `discordEventsChannelId` | `Snowflake \| null` | No | — | **Deprecated** (remove-global-events-board Release A): accepted and stored for backward compatibility, but no longer read by the bot; the web UI no longer sends it |
| `discordChannelCleanupOnGroupDelete` | `'nothing' \| 'delete' \| 'archive'` | No | — | Cleanup mode applied when a group is deleted |
| `discordChannelCleanupOnRosterDeactivate` | `'nothing' \| 'delete' \| 'archive'` | No | — | Cleanup mode applied when a roster is deactivated |
| `discordRoleFormat` | `string` | No | Must contain `{name}` | Template string for Discord role names |
| `discordChannelFormat` | `string` | No | Must contain `{name}` | Template string for Discord channel names |

**Response:** `200 OK` — `TeamSettingsInfo` (see `GET /teams/:teamId/settings` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `team:manage` permission |

---

### 4. Dashboard

**Source:** `packages/domain/src/api/DashboardApi.ts`

---

#### `GET /teams/:teamId/dashboard`

Returns a summary view for the authenticated user within a team: upcoming events, events awaiting their RSVP, and their activity stats.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `DashboardResponse`

| Field | Type | Description |
|---|---|---|
| `upcomingEvents` | `DashboardUpcomingEvent[]` | Next upcoming events for the team |
| `awaitingRsvp` | `DashboardUpcomingEvent[]` | Events the user has not responded to yet |
| `activitySummary` | `DashboardActivitySummary` | Activity stats for the user |
| `myMemberId` | `TeamMemberId` | The user's team member ID in this team |

`DashboardUpcomingEvent`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `eventId` | `EventId` | No | Event ID |
| `title` | `string` | No | Event title |
| `eventType` | `EventType` | No | Type of event |
| `startAt` | `string` (ISO 8601) | No | Start date/time |
| `endAt` | `string \| null` | Yes | End date/time |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | Yes | Optional location URL (public `https://`, max 2048 chars) |
| `myRsvp` | `"yes" \| "no" \| "maybe" \| "coming_later" \| null` | Yes | User's current RSVP response |

`DashboardActivitySummary`:

| Field | Type | Description |
|---|---|---|
| `currentStreak` | `integer` | Current consecutive-day activity streak |
| `longestStreak` | `integer` | Longest streak ever achieved |
| `totalActivities` | `integer` | Number of activity log entries in the current season |
| `totalDurationMinutes` | `integer` | Total time logged across all activities |
| `leaderboardRank` | `integer \| null` | Current rank on the team leaderboard |
| `leaderboardTotal` | `integer` | Total number of members on the leaderboard |
| `recentActivityCount` | `integer` | Activity count in a recent window |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `DashboardForbidden` | 403 | Not a member of this team |

---

### 5. Roster

**Source:** `packages/domain/src/api/Roster.ts`

Manages team members (players) and named roster lists.

#### Member Sub-group

---

#### `GET /teams/:teamId/members`

Lists all active members of a team with their profile and role information.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:view` or `member:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `RosterPlayer[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | No | Team member ID |
| `userId` | `UserId` | No | User ID |
| `discordId` | `string` | No | Discord user snowflake |
| `roleNames` | `string[]` | No | Effective role names — direct `member_roles` grants plus roles inherited from the member's group(s) and their ancestor groups |
| `effectiveRoles` | `EffectiveRole[]` | No | Per-role provenance for `roleNames`: `{ roleId, name, isBuiltIn, source, groupNames }` where `source` is `'direct'`, `'inherited'`, or `'both'`, and `groupNames` lists the granting group(s) (empty for `'direct'`). Defaults to `[]` when absent, so older producers stay compatible. |
| `permissions` | `Permission[]` | No | Aggregated permissions from all effective roles (direct and group-inherited) |
| `name` | `string \| null` | Yes | Display name |
| `birthDate` | `string \| null` | Yes | Birth date |
| `gender` | `"male" \| "female" \| "other" \| null` | Yes | Gender |
| `jerseyNumber` | `number \| null` | Yes | Jersey number |
| `variableSymbol` | `string \| null` | Yes | Bank payment variable symbol (1–10 digits), unique per team on its leading-zero-stripped form. Used to auto-match incoming Fio bank transfers to this member's fee assignments (see [Bank Sync](#38-bank-sync)) and to build their payment QR codes. `null` means the member cannot yet be auto-matched. |
| `username` | `string` | No | Discord username |
| `avatar` | `string \| null` | Yes | Discord avatar hash |
| `displayName` | `string` | No | Server-resolved display name. Precedence: profile name → Discord nickname → Discord display name → Discord username. Always non-empty. |
| `joinedAt` | `string` | No | ISO 8601 UTC timestamp of when the member joined the team (`team_members.joined_at`) |
| `active` | `boolean` | No | Whether the member is active (`false` for deactivated members) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing required permission |

---

#### `GET /teams/:teamId/members/:memberId`

Returns a single member's details. Returns both active and inactive (deactivated) members.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:view` or `member:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `RosterPlayer` (see `GET /teams/:teamId/members` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing required permission |
| `PlayerNotFound` | 404 | Member does not exist in this team |

---

#### `PATCH /teams/:teamId/members/:memberId`

Updates a member's profile fields. All fields are optional.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Request Body:** `UpdatePlayerRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string \| null` | No | Display name (null clears) |
| `birthDate` | `string \| null` | No | Birth date ISO string (null clears) |
| `gender` | `"male" \| "female" \| "other" \| null` | No | Gender (null clears) |
| `jerseyNumber` | `number \| null` | No | Jersey number (null clears) |
| `variableSymbol` | `string \| null` | No | Bank payment variable symbol, 1–10 digits (null clears). Must be unique within the team on its leading-zero-stripped form — `"007"` and `"7"` collide. |

**Response:** `200 OK` — `RosterPlayer`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `member:edit` permission |
| `PlayerNotFound` | 404 | Member does not exist |
| `VariableSymbolTaken` | 409 | `variableSymbol` (leading-zero-stripped) is already held by another active member of this team. The error carries `holderMemberId` and `holderName` so the client can name the conflicting member. |

---

#### `DELETE /teams/:teamId/members/:memberId`

Deactivates a team member (removes them from active roster). Uses `deactivateMemberAndCascade` in a single transaction: emits `member_removed` channel-sync events for every roster and group the member belongs to (including ancestor groups), deactivates the `team_members` row, and hard-deletes all group and roster memberships.

**Last-admin guard:** if the member holds `team:manage` and is the last active manager of the team, deactivation is blocked and `403 Forbidden` is returned. This prevents the team from becoming unmanageable.

**Rejoin behaviour:** reactivating the member later (via `POST /reactivate`) restores the member row and their event/attendance history, but does **not** restore prior group or roster memberships — a captain must re-add them manually.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:remove`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `member:remove` permission, or the member is the last active `team:manage` holder |
| `PlayerNotFound` | 404 | Member does not exist |

---

#### `POST /teams/:teamId/members/:memberId/reactivate`

Reactivates a previously deactivated team member. Restores the member row and their event/attendance history, but — since deactivation hard-deletes all group and roster memberships (see `DELETE /teams/:teamId/members/:memberId` above) — there is no group or roster membership left to restore Discord role/channel access for. A captain must re-add the member to groups/rosters manually; each add emits the normal `member_added` channel-sync event for that group or roster.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:remove`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `member:remove` permission |
| `PlayerNotFound` | 404 | Member does not exist (active or inactive) in this team |

---

#### `GET /teams/:teamId/members/:memberId/rosters`

Lists the rosters that a member belongs to.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `RosterInfo[]` (see `GET /teams/:teamId/rosters` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `member:view` permission |
| `PlayerNotFound` | 404 | Member does not exist (active or inactive) in this team |

---

#### Roster Sub-group

---

#### `GET /teams/:teamId/rosters`

Lists all rosters for a team with member counts.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `RosterListResponse`

| Field | Type | Description |
|---|---|---|
| `canManage` | `boolean` | Whether the authenticated user can manage rosters |
| `rosters` | `RosterInfo[]` | List of rosters |

`RosterInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `rosterId` | `RosterId` | No | Roster ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Roster name |
| `active` | `boolean` | No | Whether the roster is active |
| `memberCount` | `number` | No | Number of members on this roster |
| `createdAt` | `string` | No | Creation timestamp |
| `color` | `string \| null` | Yes | Hex colour string (e.g. `#3498db`), used for Discord role colour |
| `emoji` | `string \| null` | Yes | Optional emoji for display |
| `discordChannelId` | `string` | Yes | Linked Discord channel ID |
| `discordChannelName` | `string` | Yes | Resolved Discord channel name |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:view` permission |

---

#### `POST /teams/:teamId/rosters`

Creates a new roster.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateRosterRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Roster name |
| `color` | `string \| null` | Yes | Hex colour string (null for none) |
| `emoji` | `string \| null` | Yes | Optional emoji (null for none) |

**Response:** `201 Created` — `RosterInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission |

---

#### `GET /teams/:teamId/rosters/:rosterId`

Returns full roster details including the member list.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |

**Response:** `200 OK` — `RosterDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `rosterId` | `RosterId` | No | Roster ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Roster name |
| `active` | `boolean` | No | Whether the roster is active |
| `createdAt` | `string` | No | Creation timestamp |
| `color` | `string \| null` | Yes | Hex colour string (e.g. `#3498db`) |
| `emoji` | `string \| null` | Yes | Optional emoji for display |
| `members` | `RosterPlayer[]` | No | Members on this roster |
| `canManage` | `boolean` | No | Whether the user can manage this roster |
| `discordChannelId` | `string` | Yes | Linked Discord channel ID |
| `discordChannelName` | `string` | Yes | Resolved Discord channel name |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:view` permission |
| `RosterNotFound` | 404 | Roster does not exist |

---

#### `PATCH /teams/:teamId/rosters/:rosterId`

Updates a roster's name, active status, or linked Discord channel.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |

**Request Body:** `UpdateRosterRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string \| null` | No | New name (null keeps current) |
| `active` | `boolean \| null` | No | Active status (null keeps current) |
| `color` | `string \| null` | No | Hex colour string (null clears) |
| `emoji` | `string \| null` | No | Emoji (null clears) |
| `discordChannelId` | `string \| null` | No | Discord channel ID (null clears, omit to keep current) |

**Response:** `200 OK` — `RosterInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission |
| `RosterNotFound` | 404 | Roster does not exist |

---

#### `DELETE /teams/:teamId/rosters/:rosterId`

Deletes a roster.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission |
| `RosterNotFound` | 404 | Roster does not exist |

---

#### `POST /teams/:teamId/rosters/:rosterId/members`

Adds a team member to a roster.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |

**Request Body:** `AddRosterMemberRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | Yes | Team member ID to add |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission |
| `RosterNotFound` | 404 | Roster does not exist, or belongs to another team |
| `PlayerNotFound` | 404 | Member does not exist in this team |

---

#### `DELETE /teams/:teamId/rosters/:rosterId/members/:memberId`

Removes a member from a roster.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |
| `memberId` | `TeamMemberId` (string) | Member ID to remove |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission |
| `RosterNotFound` | 404 | Roster does not exist, or belongs to another team |
| `PlayerNotFound` | 404 | Member does not exist |

---

#### `POST /teams/:teamId/rosters/:rosterId/sync-role-members`

Triggers a Discord role member sync for a roster. Emits a `roster_channel_created` outbox event; the bot's idempotent handler then ensures a role exists for the roster and adds all current roster members to that Discord role. If a role mapping already exists it is reused rather than recreated.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `rosterId` | `RosterId` (string) | Roster ID |

**Request Body:** None

**Response:** `200 OK` — `SyncRoleMembersResult`

| Field | Type | Description |
|---|---|---|
| `addedCount` | `number` | Number of members queued to be added to the Discord role (equals the current roster member count) |
| `removedCount` | `number` | Always `0` in this release — pruning stale role-holders is a planned follow-up |
| `skippedCount` | `number` | Always `0` in this release |

**Notes:** The sync is asynchronous — the endpoint returns immediately after emitting the outbox event. The bot processes adds with per-member failure isolation: a single failed add is logged as a warning and does not abort the rest of the sync. Permanent Discord errors (403/404) are not retried.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission or not a member of this team |
| `RosterNotFound` | 404 | Roster does not exist or belongs to a different team |

---

#### `POST /teams/:teamId/rosters/backfill-role-members`

Team-wide, on-demand tool that re-emits the idempotent `roster_channel_created` event for every active roster in the team that already has a Discord role, causing the bot to re-add any missing members. Useful when role membership has drifted across multiple rosters at once (e.g. after a Discord outage or a bulk membership change).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** None

**Response:** `200 OK` — `BackfillRosterRolesResult`

| Field | Type | Description |
|---|---|---|
| `processedCount` | `number` | Number of rosters whose sync event was emitted in this call (capped at 50 per call) |
| `remainingCount` | `number` | Number of eligible rosters not yet processed (non-zero when more than 50 rosters qualify) |

**Notes:** The backfill is batched — a maximum of 50 rosters are processed per call. When `remainingCount > 0`, call the endpoint again to process the next batch. Only rosters that already have a Discord role are eligible; rosters with no role are skipped (this endpoint does not create missing roles). Rosters that have an unprocessed channel sync event already queued are also excluded to avoid duplicate work. The sync runs asynchronously — the endpoint returns immediately after enqueuing.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `roster:manage` permission or not a member of this team |

---

### 6. Role

**Source:** `packages/domain/src/api/RoleApi.ts`

Manages roles and their permission assignments. Roles control what members can do within a team.

#### Permission Reference

| Permission | Description |
|---|---|
| `team:manage` | Edit team profile and settings |
| `team:invite` | Manage invite links |
| `roster:view` | View rosters and roster members |
| `roster:manage` | Create, edit, and delete rosters; add/remove roster members |
| `member:view` | View member profiles |
| `member:edit` | Edit member profiles |
| `member:remove` | Deactivate and reactivate members |
| `role:view` | View roles and their permissions |
| `role:manage` | Create, edit, and delete custom roles; assign/unassign roles |
| `activity-type:create` | Create team-specific activity types |
| `activity-type:delete` | Delete team-specific activity types |
| `training-type:create` | Create training types |
| `training-type:delete` | Delete training types |
| `event:create` | Create events |
| `event:edit` | Edit events |
| `event:cancel` | Cancel events |

#### Built-in Roles

Four roles are automatically created for every new team and cannot be deleted or renamed:

| Role | Default Permissions |
|---|---|
| **Admin** | All permissions |
| **Captain** | `roster:view`, `roster:manage`, `member:view`, `member:edit`, `role:view`, `activity-type:create`, `activity-type:delete`, `training-type:create`, `event:create`, `event:edit`, `event:cancel`, `group:manage`, `finance:view` |
| **Player** | `roster:view`, `member:view` |
| **Treasurer** | `finance:view`, `finance:manage_fees`, `finance:record_payments` |

Roles are a permissions construct only — assigning or unassigning one, built-in or custom, never creates or changes a Discord guild role. Discord roles are granted through **groups** and **rosters** (and achievements). There is no endpoint to sync a member's Sideline roles into Discord; the `sync-discord-roles` endpoint and the outbox tables/RPC group behind it have been removed.

`Player` is also the built-in fallback: every new team starts with `Player` as the default role assigned to newly-joining members (invite accept, `autoJoinTeams`, Discord guild registration), but a team with `role:manage` can point the default at any of its roles via `PUT /teams/:teamId/default-role` — see that endpoint below.

---

#### `GET /teams/:teamId/roles`

Lists all roles for a team.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `RoleListResponse`

| Field | Type | Description |
|---|---|---|
| `canManage` | `boolean` | Whether the user can manage roles |
| `roles` | `RoleInfo[]` | List of roles |
| `defaultRoleId` | `RoleId \| null` | Role newly-joining members are assigned, resolved server-side (configured default, falling back to the built-in `Player` role if none is configured). `null` means no role would be assigned — every invite/join is currently failing until an admin picks one |
| `defaultRoleGrantsManage` | `boolean` | Whether the resolved default role holds `team:manage`, `role:manage`, or `member:remove` — a warning signal that new members get elevated permissions automatically |

`RoleInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `roleId` | `RoleId` | No | Role ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Role name |
| `isBuiltIn` | `boolean` | No | Whether this is a built-in role |
| `permissionCount` | `number` | No | Number of permissions granted |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:view` permission |

---

#### `POST /teams/:teamId/roles`

Creates a new custom role.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateRoleRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty role name (must be unique) |
| `permissions` | `Permission[]` | Yes | List of permissions to grant |

**Response:** `201 Created` — `RoleDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `roleId` | `RoleId` | No | Role ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Role name |
| `isBuiltIn` | `boolean` | No | Always `false` for custom roles |
| `permissions` | `Permission[]` | No | Granted permissions |
| `canManage` | `boolean` | No | Whether the user can manage this role |
| `isDefaultForNewMembers` | `boolean` | No | Whether this is the role newly-joining members are assigned (resolved, same rule as `RoleListResponse.defaultRoleId`); always `false` for a role fresh off `POST` |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `RoleNameAlreadyTaken` | 409 | A role with this name already exists |

---

#### `GET /teams/:teamId/roles/:roleId`

Returns full details for a specific role.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `roleId` | `RoleId` (string) | Role ID |

**Response:** `200 OK` — `RoleDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:view` permission |
| `RoleNotFound` | 404 | Role does not exist |

---

#### `PATCH /teams/:teamId/roles/:roleId`

Updates a custom role's name and/or permissions. Cannot update built-in roles.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `roleId` | `RoleId` (string) | Role ID |

**Request Body:** `UpdateRoleRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string \| null` | No | New name (null keeps current) |
| `permissions` | `Permission[] \| null` | No | New permissions list (null keeps current) |

**Response:** `200 OK` — `RoleDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `RoleNotFound` | 404 | Role does not exist |
| `CannotModifyBuiltIn` | 400 | Attempted to update a built-in role |
| `RoleNameAlreadyTaken` | 409 | Another role already has this name |

---

#### `DELETE /teams/:teamId/roles/:roleId`

Deletes a custom role. Cannot delete built-in roles or roles currently held by any member — directly (`member_roles`) or via a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `roleId` | `RoleId` (string) | Role ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `RoleNotFound` | 404 | Role does not exist |
| `CannotModifyBuiltIn` | 400 | Attempted to delete a built-in role |
| `RoleInUse` | 409 | Role is currently held by one or more members, directly or via a group |

---

#### `POST /teams/:teamId/members/:memberId/roles`

Assigns a role to a team member.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Request Body:** `AssignRoleRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `roleId` | `RoleId` | Yes | ID of the role to assign |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `MemberNotFound` | 404 | Member does not exist |
| `RoleNotFound` | 404 | Role does not exist |

---

#### `DELETE /teams/:teamId/members/:memberId/roles/:roleId`

Unassigns a role from a team member. Removes only the member's **direct** grant (`member_roles`) — if the member still effectively holds the role through a group they belong to, they keep it, and no Discord role-sync event or `role_removed` notification is emitted (there is nothing to revoke or notify about).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |
| `roleId` | `RoleId` (string) | Role ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `MemberNotFound` | 404 | Member does not exist |
| `RoleNotFound` | 404 | Role does not exist |

---

#### `PUT /teams/:teamId/default-role`

Sets which role newly-joining members are assigned — via invite accept, `autoJoinTeams`, or Discord guild registration. There is no "clear" affordance: to fall back to the built-in `Player` role, set it as the default explicitly.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `role:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `SetDefaultRoleRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `roleId` | `RoleId` | Yes | Role to make the default for new members |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `RoleForbidden` | 403 | Missing `role:manage` permission |
| `RoleNotFound` | 404 | Role does not exist, or belongs to a different team |

---

### 7. Group

**Source:** `packages/domain/src/api/GroupApi.ts`

Groups are hierarchical sub-divisions of a team (e.g. age groups, squads). Groups can have roles assigned to them (members in the group inherit those roles) and can be linked to Discord channels.

---

#### `GET /teams/:teamId/groups`

Lists all groups for a team.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `GroupInfo[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `groupId` | `GroupId` | No | Group ID |
| `teamId` | `TeamId` | No | Team ID |
| `parentId` | `GroupId \| null` | Yes | Parent group ID (for nested groups) |
| `name` | `string` | No | Group name |
| `emoji` | `string \| null` | Yes | Optional emoji for display |
| `color` | `string \| null` | Yes | Hex colour string (e.g. `#3498db`), used for Discord role colour |
| `memberCount` | `number` | No | Number of members in this group |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Not a member of this team |

---

#### `GET /teams/:teamId/members/:memberId/groups`

Lists the groups that a member belongs to.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `GroupInfo[]` (see `GET /teams/:teamId/groups` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `member:view` permission |
| `GroupMemberNotFound` | 404 | Member does not exist (active or inactive) in this team |

---

#### `POST /teams/:teamId/groups`

Creates a new group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateGroupRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty group name (must be unique) |
| `parentId` | `GroupId \| null` | Yes | Parent group ID (null for top-level) |
| `emoji` | `string \| null` | Yes | Optional emoji (null for none) |
| `color` | `string \| null` | Yes | Hex colour string (null for none) |

**Response:** `201 Created` — `GroupInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission, or `parentId` refers to a group that doesn't exist or belongs to a different team |
| `GroupNameAlreadyTaken` | 409 | A group with this name already exists |

---

#### `GET /teams/:teamId/groups/:groupId`

Returns full group details including members and assigned roles.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Response:** `200 OK` — `GroupDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `groupId` | `GroupId` | No | Group ID |
| `teamId` | `TeamId` | No | Team ID |
| `parentId` | `GroupId \| null` | Yes | Parent group ID |
| `name` | `string` | No | Group name |
| `emoji` | `string \| null` | Yes | Optional emoji |
| `color` | `string \| null` | Yes | Hex colour string (e.g. `#3498db`) |
| `roles` | `{ roleId: RoleId, roleName: string }[]` | No | Roles assigned to this group |
| `members` | `{ memberId: TeamMemberId, name: string \| null, username: string, displayName: string }[]` | No | Members in this group. `displayName` is server-resolved (profile name → Discord nickname → Discord display name → username). |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Not a member of this team |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `PATCH /teams/:teamId/groups/:groupId`

Updates a group's name, emoji, and/or colour.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** `UpdateGroupRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty group name |
| `emoji` | `string \| null` | Yes | Emoji (null clears) |
| `color` | `string \| null` | Yes | Hex colour string (null clears) |

**Response:** `200 OK` — `GroupInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |
| `GroupNameAlreadyTaken` | 409 | Another group already has this name |

---

#### `DELETE /teams/:teamId/groups/:groupId`

Deletes a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `POST /teams/:teamId/groups/:groupId/members`

Adds a team member to a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** `AddGroupMemberRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | Yes | Member ID to add |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |
| `GroupMemberNotFound` | 404 | Member does not exist in this team |

---

#### `DELETE /teams/:teamId/groups/:groupId/members/:memberId`

Removes a member from a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |
| `GroupMemberNotFound` | 404 | Member is not in this group |

---

#### `POST /teams/:teamId/groups/:groupId/roles`

Assigns a role to a group. All group members will inherit this role's permissions.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** `AssignGroupRoleRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `roleId` | `RoleId` | Yes | Role ID to assign |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |
| `GroupRoleNotFound` | 404 | `roleId` does not exist, or belongs to a different team than `groupId` |

---

#### `DELETE /teams/:teamId/groups/:groupId/roles/:roleId`

Unassigns a role from a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |
| `roleId` | `RoleId` (string) | Role ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `PATCH /teams/:teamId/groups/:groupId/parent`

Moves a group to a different parent (or to the top level).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** `MoveGroupRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `parentId` | `GroupId \| null` | Yes | New parent group ID (null for top-level) |

**Response:** `200 OK` — `GroupInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission; `parentId` refers to a group that doesn't exist or belongs to a different team; `parentId` equals `groupId`; or the move would create a cycle (new parent is a descendant of the group) |
| `GroupNotFound` | 404 | Group does not exist |

The parent validation and the move run inside one transaction, serialized per team by a `pg_advisory_xact_lock`, so concurrent moves cannot race each other into jointly creating a cycle.

---

#### `GET /teams/:teamId/groups/:groupId/channel-mapping`

Returns the Discord channel mapping for a group, if one exists.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Response:** `200 OK` — `ChannelMappingInfo | null`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `discordChannelId` | `Snowflake` | No | Linked Discord channel ID |
| `discordChannelName` | `string \| null` | Yes | Channel name (if available) |
| `discordRoleId` | `Snowflake \| null` | Yes | Associated Discord role ID (if any) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Not a member of this team |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `PUT /teams/:teamId/groups/:groupId/channel-mapping`

Sets (creates or replaces) the Discord channel mapping for a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** `SetChannelMappingRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `discordChannelId` | `Snowflake` | Yes | Discord channel ID to link |

**Response:** `200 OK` — `ChannelMappingInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `DELETE /teams/:teamId/groups/:groupId/channel-mapping`

Removes the Discord channel mapping from a group.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `POST /teams/:teamId/groups/:groupId/create-channel`

Instructs the bot to create a Discord channel for the group and establish the mapping.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `groupId` | `GroupId` (string) | Group ID |

**Request Body:** None

**Response:** `201 Created` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Missing `team:manage` permission |
| `GroupNotFound` | 404 | Group does not exist |

---

#### `POST /teams/:teamId/groups/backfill-role-members`

Team-wide, on-demand tool that re-emits the idempotent `channel_created` event for every non-archived group in the team that already has a Discord role and whose event queue has fully drained, causing the bot to re-add any missing members — including members of descendant subgroups — onto the group's Discord role. Powers the "Sync group roles with Discord" button on the groups page. Add-only: it does not remove members who hold the role but are no longer expected.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** None

**Response:** `200 OK` — `BackfillGroupRolesResult`

| Field | Type | Description |
|---|---|---|
| `processedCount` | `number` | Number of groups whose sync event was emitted in this call (capped at 50 per call) |
| `remainingCount` | `number` | Number of eligible groups not yet processed (non-zero when more than 50 groups qualify) |

**Notes:** The backfill is batched — a maximum of 50 groups are processed per call. When `remainingCount > 0`, call the endpoint again to process the next batch. Only groups that already have both a Discord channel and a Discord role are eligible; groups with no role are skipped (this endpoint does not create missing roles — use `POST /teams/:teamId/groups/:groupId/create-channel` or the low-cadence backfill sweep for that). Groups that have an unprocessed channel sync event already queued are also excluded to avoid duplicate work. The sync runs asynchronously — the endpoint returns immediately after enqueuing.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `group:manage` permission or not a member of this team |

---

#### `GET /teams/:teamId/discord-channels`

Lists all known Discord channels for the team's linked guild.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `DiscordChannelInfo[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `Snowflake` | No | Discord channel ID |
| `name` | `string` | No | Channel name |
| `type` | `number` | No | Discord channel type integer |
| `parentId` | `Snowflake \| null` | Yes | Parent category channel ID |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GroupForbidden` | 403 | Not a member of this team |

---

### 8. Event

**Source:** `packages/domain/src/api/EventApi.ts`

#### Enums

**EventType:** `"training"`, `"match"`, `"tournament"`, `"meeting"`, `"social"`, `"other"` — the immutable `kind` every team-customizable event type is built on. See [38. Event Type](#38-event-type) for the per-team catalogue (`name`/`color`/`position`) that now sits on top of this fixed set; `eventType` on this resource is always the underlying `kind`, never the free-text name.

**EventStatus:** `"active"`, `"cancelled"`, `"started"`

---

#### `GET /teams/:teamId/events`

Lists events for a team. By default the response is filtered to events that belong to groups the caller is a member of. Members with the `team:manage` permission (`Admin` role) can request all team events regardless of group by passing `?all=true`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `all` | `"true" \| "false"` | No | When `"true"` **and** the caller has `team:manage`, returns every team event regardless of group membership. Ignored (and silently treated as `false`) for members without `team:manage`. |

**Response:** `200 OK` — `EventListResponse`

| Field | Type | Description |
|---|---|---|
| `canCreate` | `boolean` | Whether the user can create events |
| `canViewAll` | `boolean` | Whether the user has the `team:manage` permission and may therefore use `?all=true` to see all group events |
| `events` | `EventInfo[]` | List of events (group-filtered by default; all events when `?all=true` and `canViewAll` is `true`) |

`EventInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `eventId` | `EventId` | No | Event ID |
| `teamId` | `TeamId` | No | Team ID |
| `title` | `string` | No | Event title |
| `eventType` | `EventType` | No | Type of event (the underlying `kind`) |
| `eventTypeId` | `EventTypeId \| null` | Optional key | The resolved [event type](#38-event-type) row; omitted (not merely `null`) only against an old server that predates this feature, or when the trigger resolved no type at all |
| `eventTypeName` | `string \| null` | Optional key, nullable | Team's custom name; `null` means "render the built-in translated label for `eventType`" (a never-renamed seeded row) |
| `eventTypeColor` | `EventTypeColor \| null` | Optional key | The event type's display colour |
| `trainingTypeName` | `string \| null` | Yes | Training type name (for training events) |
| `description` | `string \| null` | Yes | Description |
| `imageUrl` | `string \| null` | Yes | Cover image URL (must be `https://`, max 2048 chars, public host only) |
| `startAt` | `string` (ISO 8601) | No | Start date/time |
| `endAt` | `string \| null` | Yes | End date/time |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | Yes | Optional location URL (public `https://`, max 2048 chars) |
| `status` | `EventStatus` | No | `"active"`, `"cancelled"`, or `"started"` |
| `seriesId` | `EventSeriesId \| null` | Yes | Linked series ID (if part of a series) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/events`

Creates a new event.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:create`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateEventRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | Yes | Non-empty event title |
| `eventType` | `EventType` | No\* | Type of event (the `kind`) |
| `eventTypeId` | `EventTypeId` | No\* | The [event type](#38-event-type) row to use |
| `trainingTypeId` | `TrainingTypeId \| null` | Yes | Training type (for training events; null otherwise) |
| `description` | `string \| null` | Yes | Optional description |
| `imageUrl` | `string \| null` | No | Optional cover image URL (must be `https://`, max 2048 chars, public host only) |
| `startAt` | `string` (ISO 8601) | Yes | Start date/time |
| `endAt` | `string \| null` | Yes | End date/time (null if open-ended) |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | No | Optional location URL (public `https://`, max 2048 chars); requires `location` to be non-empty |
| `ownerGroupId` | `GroupId \| null` | Yes | Group that owns/manages the event |
| `memberGroupId` | `GroupId \| null` | Yes | Group whose members are eligible to RSVP |

\* At least one of `eventType`/`eventTypeId` is required (a request with neither is rejected at the schema level); sending both is safe and recommended — the server derives whichever is missing (an id resolves its `kind`; a bare `kind` resolves the team's oldest matching event type). `eventTypeId` must name an [event type](#38-event-type) belonging to `teamId`; a foreign or unknown id falls back to resolving from `eventType` alone.

**Response:** `201 Created` — `EventInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:create` permission |

---

#### `GET /teams/:teamId/events/:eventId`

Returns full details for a specific event.

Members without the `team:manage` permission can only retrieve events belonging to groups they are a member of; events in other groups return `404`. Members with `team:manage` (Admin role) can retrieve any team event regardless of group membership, consistent with the `?all=true` behaviour on the list endpoint.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Response:** `200 OK` — `EventDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `eventId` | `EventId` | No | Event ID |
| `teamId` | `TeamId` | No | Team ID |
| `title` | `string` | No | Event title |
| `eventType` | `EventType` | No | Type of event (the underlying `kind`) |
| `eventTypeId` | `EventTypeId \| null` | Optional key | The resolved [event type](#38-event-type) row; same optionality as on `EventInfo` above |
| `eventTypeName` | `string \| null` | Optional key, nullable | Team's custom name; `null` means "render the built-in translated label for `eventType`" |
| `eventTypeColor` | `EventTypeColor \| null` | Optional key | The event type's display colour |
| `trainingTypeId` | `TrainingTypeId \| null` | Yes | Training type ID |
| `trainingTypeName` | `string \| null` | Yes | Training type name |
| `description` | `string \| null` | Yes | Description |
| `imageUrl` | `string \| null` | Yes | Cover image URL (must be `https://`, max 2048 chars, public host only) |
| `startAt` | `string` (ISO 8601) | No | Start date/time |
| `endAt` | `string \| null` | Yes | End date/time |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | Yes | Optional location URL (public `https://`, max 2048 chars) |
| `status` | `EventStatus` | No | `"active"`, `"cancelled"`, or `"started"` |
| `createdByName` | `string \| null` | Yes | Name of the member who created the event |
| `canEdit` | `boolean` | No | Whether the user can edit this event |
| `canCancel` | `boolean` | No | Whether the user can cancel this event |
| `seriesId` | `EventSeriesId \| null` | Yes | Series ID if part of a series |
| `seriesModified` | `boolean` | No | Whether this event differs from the series template |
| `ownerGroupId` | `GroupId \| null` | Yes | Owner group ID |
| `ownerGroupName` | `string \| null` | Yes | Owner group name |
| `memberGroupId` | `GroupId \| null` | Yes | Member group ID |
| `memberGroupName` | `string \| null` | Yes | Member group name |
| `timezone` | `string` | Yes | The team's IANA timezone, so clients can render `startAt`/`endAt` and label time inputs without guessing the browser zone. Optional key: an older server mid-rollout omits it rather than failing the response decode. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |
| `EventNotFound` | 404 | Event does not exist |

---

#### `PATCH /teams/:teamId/events/:eventId`

Updates an event's fields. All fields are optional.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `UpdateEventRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | No | Non-empty event title |
| `eventType` | `EventType` | No | Type of event (the `kind`) |
| `eventTypeId` | `EventTypeId` | No | The [event type](#38-event-type) row to switch to |
| `trainingTypeId` | `TrainingTypeId \| null` | No | Training type ID |
| `description` | `string \| null` | No | Description |
| `imageUrl` | `string \| null` | No | Cover image URL (must be `https://`, max 2048 chars, public host only) |
| `startAt` | `string` (ISO 8601) | No | Start date/time |
| `endAt` | `string \| null` | No | End date/time |
| `location` | `string \| null` | No | Location |
| `locationUrl` | `string \| null` | No | Optional location URL (public `https://`, max 2048 chars); requires `location` to be non-empty when setting a URL |
| `ownerGroupId` | `GroupId \| null` | No | Owner group ID |
| `memberGroupId` | `GroupId \| null` | No | Member group ID |

Omitting both `eventType` and `eventTypeId` leaves the event's type entirely unchanged (a title-only edit never silently re-types the event, even if the event's current type was later archived). `eventType` **cannot be changed on its own** to a different `kind` from what `eventTypeId` resolves to — the id wins when both disagree.

**Response:** `200 OK` — `EventDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:edit` permission |
| `EventNotFound` | 404 | Event does not exist |
| `EventCancelled` | 400 | Event is already cancelled |

---

#### `POST /teams/:teamId/events/:eventId/cancel`

Cancels an event. This action is irreversible.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:cancel`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:cancel` permission |
| `EventNotFound` | 404 | Event does not exist |
| `EventCancelled` | 400 | Event is already cancelled |

---

### 9. Event RSVP

**Source:** `packages/domain/src/api/EventRsvpApi.ts`

#### Enums

**RsvpResponse:** `"yes"`, `"no"`, `"maybe"`, `"coming_later"` — used identically on submit and read (no wire projection). `"maybe"` ("Not sure") is a non-attending response, distinct from `"coming_later"` ("Coming later"), which means the member will attend but arrive late and counts as full attendance (roster auto-provisioning, team generation, training auto-log, player ratings, and the min-players headcount all treat it like `"yes"`; `"maybe"` does not). Both `"coming_later"` and `"maybe"` require a non-empty `message` — `EventRsvp.rsvpResponseRequiresMessage` in `packages/domain/src/models/EventRsvp.ts` is the single source of truth for which responses do (see `RsvpMessageRequired` below); only `"yes"`/`"no"` keep an optional message.

---

#### `GET /teams/:teamId/events/:eventId/rsvps`

Returns RSVP details for an event including all responses and counts.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Response:** `200 OK` — `EventRsvpDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `myResponse` | `RsvpResponse \| null` | Yes | The authenticated user's response |
| `myMessage` | `string \| null` | Yes | The authenticated user's message |
| `rsvps` | `RsvpEntry[]` | No | All RSVP entries |
| `yesCount` | `number` | No | Number of "yes" responses |
| `noCount` | `number` | No | Number of "no" responses |
| `maybeCount` | `number` | No | Number of "maybe" ("Not sure") responses |
| `comingLaterCount` | `number` | No | Number of "coming later" responses. Absent from older server responses decodes as `0` |
| `canRsvp` | `boolean` | No | Whether the user can submit/update their RSVP |
| `minPlayersThreshold` | `number` | No | Team's minimum players threshold |

`RsvpEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamMemberId` | `TeamMemberId` | No | Member ID |
| `memberName` | `string \| null` | Yes | Display name |
| `username` | `string \| null` | Yes | Discord username |
| `response` | `RsvpResponse` | No | RSVP response |
| `message` | `string \| null` | Yes | Optional message |
| `displayName` | `string` | No | Server-resolved display name. Precedence: profile name → Discord nickname → Discord display name → Discord username. Always non-empty. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRsvpForbidden` | 403 | Not a member of this team |
| `EventRsvpEventNotFound` | 404 | Event does not exist |

---

#### `PUT /teams/:teamId/events/:eventId/rsvp`

Submits or updates the authenticated user's RSVP for an event.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `SubmitRsvpRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `response` | `RsvpResponse` | Yes | `"yes"`, `"no"`, `"maybe"`, or `"coming_later"` |
| `message` | `string \| null` | Yes | Message to accompany the RSVP. `null` leaves any already-stored message untouched (an idempotent resubmit keeps it); a blank/whitespace-only string clears it. Optional for `"yes"`/`"no"`; required (non-blank, after falling back to any existing stored message) for `"coming_later"` and `"maybe"` — so a blank/whitespace clear is rejected with `EventRsvpMessageRequired` on either response. Exception: if the member's prior response required a message (`"coming_later"` or `"maybe"`) and the new `response` is different, the stored note is always cleared (even on `null`) — a mandatory note must not survive onto another response. Because the new `response` may itself require a message, that clear is computed before the required-message check runs, so switching between two note-requiring responses without a new message is rejected with `EventRsvpMessageRequired` rather than silently clearing the note |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRsvpForbidden` | 403 | Not eligible to RSVP (not a group member or not a team member) |
| `EventRsvpEventNotFound` | 404 | Event does not exist |
| `RsvpDeadlinePassed` | 400 | The RSVP deadline has passed |
| `EventRsvpMessageRequired` | 400 | `response` is `"coming_later"` or `"maybe"` and no non-blank message is present (submitted or previously stored) |
| `EventRsvpProfileIncomplete` | 403 | The team has `requireCompleteProfile` on (and the `PROFILE_GATE_ENABLED` env var is not disabled) and the authenticated user's profile (name/birth date/gender) is incomplete. Checked before membership resolves the event or the deadline, so this always reports ahead of `RsvpDeadlinePassed`/`RsvpEventNotFound` for an incomplete-profile member |

---

#### `GET /teams/:teamId/events/:eventId/rsvps/non-responders`

Returns the list of eligible members who have not yet submitted an RSVP. The list is filtered to active team members who (a) hold the team's currently-configured default role or the built-in `Player` role (both count — a member who joined under a previous default keeps being tracked after the team changes it) and (b) have a `missed_rsvps` count below the team's `max_missed_rsvps` threshold. Members who have exceeded the threshold are considered disengaged and are excluded from all reminder surfaces.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Response:** `200 OK` — `NonRespondersResponse`

| Field | Type | Description |
|---|---|---|
| `nonResponders` | `NonResponderEntry[]` | Members who have not responded |

`NonResponderEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamMemberId` | `TeamMemberId` | No | Member ID |
| `memberName` | `string \| null` | Yes | Display name |
| `username` | `string \| null` | Yes | Discord username |
| `displayName` | `string` | No | Server-resolved display name. Precedence: profile name → Discord nickname → Discord display name → Discord username. Always non-empty. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRsvpForbidden` | 403 | Not a member of this team |
| `EventRsvpEventNotFound` | 404 | Event does not exist |

---

### 10. Event Series

**Source:** `packages/domain/src/api/EventSeriesApi.ts`

Event series define recurrence rules. The `EventHorizonCron` runs daily and generates individual events from active series up to the team's event horizon.

`startTime`/`endTime` are `HH:MM` strings whose dialect is **tagged by the request/response payload, not unconditional**. On create/update requests, `timesAreTeamLocal` (`boolean`, defaults to `false` if omitted) declares which dialect `startTime`/`endTime` are written in for *that payload*: `true` means wall-clock in the team's own timezone (`timezone` below, sourced from `team_settings.timezone`) — a recurring "Tuesday 18:00" wall clock resolves to a different UTC instant per occurrence depending on the team's zone and time of year (DST); `false` (the default, and what every client built before this field existed sends) means a UTC time-of-day. **On create, there is no existing row yet, so `timesAreTeamLocal` simply BECOMES the new series' stored dialect** — nothing is rejected. **On update**, the server rejects a request whose declared dialect does not match the *existing* series' own stored dialect rather than silently converting — see `EventSeriesTimeDialectMismatch` below (update only). Response payloads' `startTime`/`endTime` follow the series' own stored dialect (surfaced once the server starts returning `timesAreTeamLocal` on reads, in the release after the request-side field ships).

#### Enums

**RecurrenceFrequency:** `"weekly"`, `"biweekly"`, `"monthly_by_date"`, `"monthly_by_weekday"`

**EventSeriesStatus:** `"active"`, `"cancelled"`

**DaysOfWeek:** Array of integers 0–6 (0 = Sunday, 1 = Monday, ..., 6 = Saturday). Weekly/biweekly: 1–7 values. `monthly_by_date`: empty. `monthly_by_weekday`: exactly 1. Invalid combinations are rejected on create. `dayOfMonth` (1–31; short months clamp to the last day) is required for `monthly_by_date`; `weekOfMonth` (`1`–`4` or `-1` for last) is required for `monthly_by_weekday`. A monthly series always generates at least its next occurrence, even beyond the event horizon.

---

#### `POST /teams/:teamId/event-series`

Creates a new recurring event series.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:create`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateEventSeriesRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | Yes | Non-empty series title |
| `trainingTypeId` | `TrainingTypeId \| null` | Yes | Training type (for training series) |
| `eventType` | `EventType` | No | `"training"` (default), `"match"`, `"tournament"`, `"meeting"`, `"social"`, `"other"`. `trainingTypeId` is dropped for any non-training kind |
| `eventTypeId` | `EventTypeId` | No | Team event type. Authoritative: the DB trigger sets the kind from it; a foreign id is ignored |
| `description` | `string \| null` | Yes | Optional description |
| `frequency` | `RecurrenceFrequency` | Yes | `"weekly"`, `"biweekly"`, `"monthly_by_date"` or `"monthly_by_weekday"` |
| `daysOfWeek` | `integer[]` | Yes | Days to schedule (0=Sun, 1–6 for Mon–Sat); `[]` for `monthly_by_date`, one value for `monthly_by_weekday` |
| `dayOfMonth` | `integer` | No | 1–31; required for `monthly_by_date` |
| `weekOfMonth` | `integer` | No | `1`–`4` or `-1` (last); required for `monthly_by_weekday` |
| `startDate` | `string` (ISO 8601) | Yes | Series start date |
| `endDate` | `string \| null` | Yes | Series end date (null for open-ended) |
| `startTime` | `string` | Yes | Start time as `HH:MM`, dialect declared by `timesAreTeamLocal` below (e.g. `"14:30"`) |
| `endTime` | `string \| null` | Yes | End time as `HH:MM`, same dialect as `startTime` (null if open-ended) |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | No | Optional location URL (public `https://`, max 2048 chars); requires `location` to be non-empty |
| `ownerGroupId` | `GroupId \| null` | Yes | Owner group ID |
| `memberGroupId` | `GroupId \| null` | Yes | Member group ID |
| `timesAreTeamLocal` | `boolean` | No (defaults `false`) | Declares the dialect of `startTime`/`endTime` **in this payload**: `true` = wall-clock in the team's own timezone; `false` = UTC time-of-day. There is no existing row to check on create, so this value BECOMES the new series' stored dialect — a create never fails with `EventSeriesTimeDialectMismatch`. |

**Response:** `201 Created` — `EventSeriesInfo`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `seriesId` | `EventSeriesId` | No | Series ID |
| `teamId` | `TeamId` | No | Team ID |
| `title` | `string` | No | Series title |
| `frequency` | `RecurrenceFrequency` | No | Recurrence frequency |
| `daysOfWeek` | `integer[]` | No | Days of week (empty for `monthly_by_date`) |
| `dayOfMonth` | `integer` | Optional key | Monthly-by-date day |
| `weekOfMonth` | `integer` | Optional key | Monthly-by-weekday occurrence (`-1` = last) |
| `startDate` | `string` (ISO 8601) | No | Start date |
| `endDate` | `string \| null` | Yes | End date |
| `status` | `EventSeriesStatus` | No | `"active"` or `"cancelled"` |
| `trainingTypeId` | `TrainingTypeId \| null` | Yes | Training type ID |
| `eventType` | `EventType` | No | Series kind. Absent only from an older server (read as training) |
| `eventTypeId` | `EventTypeId` | No | Stored event type id |
| `trainingTypeName` | `string \| null` | Yes | Training type name |
| `startTime` | `string` | No | Start time, `HH:MM` — dialect matches the series' own stored dialect (see `timesAreTeamLocal` on the request above; not yet echoed back on this response as of this release) |
| `endTime` | `string \| null` | Yes | End time string |
| `location` | `string \| null` | Yes | Location |
| `locationUrl` | `string \| null` | Yes | Optional location URL (public `https://`, max 2048 chars) |
| `ownerGroupId` | `GroupId \| null` | Yes | Owner group ID |
| `ownerGroupName` | `string \| null` | Yes | Owner group name |
| `memberGroupId` | `GroupId \| null` | Yes | Member group ID |
| `memberGroupName` | `string \| null` | Yes | Member group name |
| `timezone` | `string` | Yes | The team's IANA timezone (`team_settings.timezone`). `startTime`/`endTime` are wall-clock in this zone only when the series' own stored dialect is team-local; a series stored in the UTC dialect (the default — see `timesAreTeamLocal` above) still has UTC `startTime`/`endTime` regardless of this field, since the dialect itself is not yet echoed back on this response. Optional key: an older server mid-rollout omits it rather than failing the response decode. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:create` permission |

Create never returns `EventSeriesTimeDialectMismatch` — there is no existing row to check `timesAreTeamLocal` against, so it always defines the new row's dialect instead of being validated against one. Only `PATCH` (below) can return this error.

---

#### `GET /teams/:teamId/event-series`

Lists all event series for a team.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `EventSeriesInfo[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |

---

#### `GET /teams/:teamId/event-series/:seriesId`

Returns full details for a specific event series.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `seriesId` | `EventSeriesId` (string) | Series ID |

**Response:** `200 OK` — `EventSeriesDetail` (all `EventSeriesInfo` fields, plus):

| Field | Type | Description |
|---|---|---|
| `description` | `string \| null` | Series description |
| `canEdit` | `boolean` | Whether the user can edit this series |
| `canCancel` | `boolean` | Whether the user can cancel this series |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Not a member of this team |
| `EventSeriesNotFound` | 404 | Series does not exist |

---

#### `PATCH /teams/:teamId/event-series/:seriesId`

Updates a series. Changes apply only to future generated events. All fields are optional.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `seriesId` | `EventSeriesId` (string) | Series ID |

**Request Body:** `UpdateEventSeriesRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `title` | `string` | No | Non-empty series title |
| `trainingTypeId` | `TrainingTypeId \| null` | No | Training type ID |
| `eventType` | `EventType` | No | Absent keeps the stored kind. When `eventType` or `eventTypeId` is sent (even unchanged), every following active occurrence is re-typed, individually edited ones included. `trainingTypeId` is cleared when the resulting kind is not training |
| `eventTypeId` | `EventTypeId` | No | Absent keeps the stored id (a kind change then re-resolves it) |
| `description` | `string \| null` | No | Description |
| `daysOfWeek` | `integer[]` | No | Days of week |
| `startTime` | `string` | No | Start time as `HH:MM`, dialect declared by `timesAreTeamLocal` below. Omitted entirely means "leave the stored value alone" — no dialect is asserted for a field not sent. |
| `endTime` | `string \| null` | No | End time as `HH:MM`, same dialect as `startTime` if sent |
| `location` | `string \| null` | No | Location |
| `locationUrl` | `string \| null` | No | Optional location URL (public `https://`, max 2048 chars); requires `location` to be non-empty when setting a URL |
| `endDate` | `string \| null` | No | Series end date |
| `ownerGroupId` | `GroupId \| null` | No | Owner group ID |
| `memberGroupId` | `GroupId \| null` | No | Member group ID |
| `timesAreTeamLocal` | `boolean` | No (defaults `false`) | Declares the dialect of `startTime`/`endTime` **in this payload**, same meaning as on create. Always present on the wire once encoded (it is not one of the optional-patch fields above), but only checked against the series' stored dialect when `startTime` is present, or `endTime` is present with an actual value — sending `endTime: null` to CLEAR the end time does not by itself assert a dialect either, since no time-of-day value is being asserted. A location-only edit (both time fields absent) asserts no dialect and is never rejected on this field's account. Mismatch when checked: `EventSeriesTimeDialectMismatch` (400). |

**Response:** `200 OK` — `EventSeriesDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:edit` permission |
| `EventSeriesNotFound` | 404 | Series does not exist |
| `EventSeriesCancelled` | 400 | Series is already cancelled |
| `EventSeriesTimeDialectMismatch` | 400 | `startTime` and/or `endTime` are present and `timesAreTeamLocal` does not match the series' stored dialect; row is unchanged |
| `EventSeriesRecurrenceNotEditable` | 400 | `daysOfWeek` supplied for a monthly series; monthly days are fixed after creation |

---

#### `POST /teams/:teamId/event-series/:seriesId/cancel`

Cancels a series. Future events will not be generated. This action is irreversible.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `event:cancel`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `seriesId` | `EventSeriesId` (string) | Series ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventForbidden` | 403 | Missing `event:cancel` permission |
| `EventSeriesNotFound` | 404 | Series does not exist |
| `EventSeriesCancelled` | 400 | Series is already cancelled |

---

### 11. Training Type

**Source:** `packages/domain/src/api/TrainingTypeApi.ts`

Training types categorize training events and can be scoped to groups (owner group manages them, member group attends).

---

#### `GET /teams/:teamId/training-types`

Lists all training types for a team.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `TrainingTypeListResponse`

| Field | Type | Description |
|---|---|---|
| `canAdmin` | `boolean` | Whether the user can administer training types |
| `trainingTypes` | `TrainingTypeInfo[]` | List of training types |

`TrainingTypeInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `trainingTypeId` | `TrainingTypeId` | No | Training type ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Training type name |
| `ownerGroupName` | `string \| null` | Yes | Name of the group that manages this type |
| `memberGroupName` | `string \| null` | Yes | Name of the group whose members attend |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TrainingTypeForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/training-types`

Creates a new training type.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `training-type:create`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateTrainingTypeRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty, unique name |
| `ownerGroupId` | `GroupId \| null` | Yes | Owner group ID (null for team-wide) |
| `memberGroupId` | `GroupId \| null` | Yes | Member group ID (null for all members) |
| `discordChannelId` | `Snowflake \| null` | Yes | Discord channel for training events of this type |

**Response:** `201 Created` — `TrainingTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TrainingTypeForbidden` | 403 | Missing `training-type:create` permission |
| `TrainingTypeNameAlreadyTaken` | 409 | A training type with this name already exists |

---

#### `GET /teams/:teamId/training-types/:trainingTypeId`

Returns full details for a training type.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `trainingTypeId` | `TrainingTypeId` (string) | Training type ID |

**Response:** `200 OK` — `TrainingTypeDetail`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `trainingTypeId` | `TrainingTypeId` | No | Training type ID |
| `teamId` | `TeamId` | No | Team ID |
| `name` | `string` | No | Name |
| `ownerGroupId` | `GroupId \| null` | Yes | Owner group ID |
| `ownerGroupName` | `string \| null` | Yes | Owner group name |
| `memberGroupId` | `GroupId \| null` | Yes | Member group ID |
| `memberGroupName` | `string \| null` | Yes | Member group name |
| `discordChannelId` | `Snowflake \| null` | Yes | Discord channel ID |
| `canAdmin` | `boolean` | No | Whether the user can administer this type |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TrainingTypeForbidden` | 403 | Not a member of this team |
| `TrainingTypeNotFound` | 404 | Training type does not exist |

---

#### `PATCH /teams/:teamId/training-types/:trainingTypeId`

Updates a training type.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `training-type:create`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `trainingTypeId` | `TrainingTypeId` (string) | Training type ID |

**Request Body:** `UpdateTrainingTypeRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty, unique name |
| `ownerGroupId` | `GroupId \| null` | No | Owner group ID |
| `memberGroupId` | `GroupId \| null` | No | Member group ID |
| `discordChannelId` | `Snowflake \| null` | No | Discord channel ID |

**Response:** `200 OK` — `TrainingTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TrainingTypeForbidden` | 403 | Missing `training-type:create` permission |
| `TrainingTypeNotFound` | 404 | Training type does not exist |
| `TrainingTypeNameAlreadyTaken` | 409 | Another training type has this name |

---

#### `DELETE /teams/:teamId/training-types/:trainingTypeId`

Deletes a training type.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `training-type:delete`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `trainingTypeId` | `TrainingTypeId` (string) | Training type ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TrainingTypeForbidden` | 403 | Missing `training-type:delete` permission |
| `TrainingTypeNotFound` | 404 | Training type does not exist |

---

### 12. Age Threshold

**Source:** `packages/domain/src/api/AgeThresholdApi.ts`

Automatic group rules define which group a member should belong to based on automatic group criteria (age range, gender, required pre-existing group membership, or any combination). All criteria on a rule must match simultaneously (AND semantics). The `AgeCheckCron` runs daily and automatically adds or removes members from groups based on these rules.

---

#### `GET /teams/:teamId/age-thresholds`

Lists all age threshold rules for a team, excluding rules whose target group (`groupId`) is archived — the underlying query joins `groups` with `is_archived = false`. An archived group's rules still exist in the database (archiving a group does not delete them) but are hidden here and skipped by the `AgeCheckCron`.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `AgeThresholdInfo[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `ruleId` | `AgeThresholdRuleId` | No | Rule ID |
| `teamId` | `TeamId` | No | Team ID |
| `groupId` | `GroupId` | No | Target group ID |
| `groupName` | `string` | No | Target group name |
| `minAge` | `number \| null` | Yes | Minimum age (inclusive); null for no lower bound |
| `maxAge` | `number \| null` | Yes | Maximum age (inclusive); null for no upper bound |
| `gender` | `'male' \| 'female' \| 'other' \| null` | Yes | Gender filter; null means any gender matches |
| `requiredGroupId` | `GroupId \| null` | Yes | If set, only members who are already in this group qualify; null means any member qualifies |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AgeThresholdForbidden` | 403 | Missing `team:manage` permission |

---

#### `POST /teams/:teamId/age-thresholds`

Creates a new automatic group rule.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateAgeThresholdRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `groupId` | `GroupId` | Yes | Target group ID |
| `minAge` | `number` | No | Minimum age; omit (or send `undefined`) for no lower bound |
| `maxAge` | `number` | No | Maximum age; omit (or send `undefined`) for no upper bound |
| `gender` | `'male' \| 'female' \| 'other'` | No | Gender filter; omit (or send `undefined`) for any gender |
| `requiredGroupId` | `GroupId` | No | Required pre-existing group; omit (or send `undefined`) for no group requirement |

At least one of `minAge`, `maxAge`, `gender`, or `requiredGroupId` must be provided (non-null / present).

**Response:** `201 Created` — `AgeThresholdInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AgeThresholdEmptyCriteria` | 400 | All criteria are absent (minAge, maxAge, gender, and requiredGroupId all omitted) |
| `AgeThresholdSelfRequired` | 400 | `requiredGroupId` equals `groupId` (a rule cannot require its own target group) |
| `AgeThresholdForbidden` | 403 | Missing `team:manage` permission |
| `AgeThresholdGroupNotFound` | 404 | Target group (`groupId`) or required group (`requiredGroupId`) does not exist or belongs to a different team |
| `AgeThresholdAlreadyExists` | 409 | A rule with the same group and criteria tuple already exists |

---

#### `PATCH /teams/:teamId/age-thresholds/:ruleId`

Updates an automatic group rule's criteria.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `ruleId` | `AgeThresholdRuleId` (string) | Rule ID |

**Request Body:** `UpdateAgeThresholdRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `minAge` | `number` | No | New minimum age; omit (or send `undefined`) for no lower bound |
| `maxAge` | `number` | No | New maximum age; omit (or send `undefined`) for no upper bound |
| `gender` | `'male' \| 'female' \| 'other'` | No | New gender filter; omit (or send `undefined`) for any gender |
| `requiredGroupId` | `GroupId` | No | New required pre-existing group; omit (or send `undefined`) for no group requirement |

Any subset of fields may be provided — all fields are optional and the request is accepted as long as at least one criterion is non-null / present in the updated rule. **Note:** the handler currently treats an omitted key as `Option.none` and overwrites the corresponding column with NULL, so omitting a key clears that criterion rather than leaving it unchanged. Resend the existing value to preserve it. (A future change may switch to merge-on-write semantics; tracked as a follow-up.)

**Response:** `200 OK` — `AgeThresholdInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AgeThresholdEmptyCriteria` | 400 | All criteria are absent (minAge, maxAge, gender, and requiredGroupId all omitted) |
| `AgeThresholdSelfRequired` | 400 | `requiredGroupId` equals the rule's target `groupId` |
| `AgeThresholdForbidden` | 403 | Missing `team:manage` permission |
| `AgeThresholdRuleNotFound` | 404 | Rule does not exist |
| `AgeThresholdGroupNotFound` | 404 | `requiredGroupId` does not exist or belongs to a different team |
| `AgeThresholdAlreadyExists` | 409 | A rule with the same group and criteria tuple already exists |

---

#### `DELETE /teams/:teamId/age-thresholds/:ruleId`

Deletes an age threshold rule.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `ruleId` | `AgeThresholdRuleId` (string) | Rule ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AgeThresholdForbidden` | 403 | Missing `team:manage` permission |
| `AgeThresholdRuleNotFound` | 404 | Rule does not exist |

---

#### `POST /teams/:teamId/age-thresholds/evaluate`

Manually triggers age threshold evaluation for all members. Moves members between groups as needed and returns a summary of all changes made.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** None

**Response:** `200 OK` — `AgeGroupChange[]`

| Field | Type | Description |
|---|---|---|
| `memberId` | `TeamMemberId` | Member ID |
| `memberName` | `string` | Member display name |
| `groupId` | `GroupId` | Group ID affected |
| `groupName` | `string` | Group name |
| `action` | `"added" \| "removed"` | Whether the member was added to or removed from the group |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AgeThresholdForbidden` | 403 | Missing `team:manage` permission |

---

### 13. Activity Log

**Source:** `packages/domain/src/api/ActivityLogApi.ts`

Activity logs track physical activities for individual members. Entries can be created manually or automatically (e.g. via `TrainingAutoLogCron` when a member RSVPs "yes" — or "coming later", which counts as attending — to a training event that ends).

#### Enums

**ActivitySource:** `"manual"`, `"auto"`

> **Note:** Entries with `source: "auto"` cannot be edited or deleted via the API. Attempting to do so returns `ActivityLogAutoSourceForbidden` (403).

---

#### `GET /teams/:teamId/members/:memberId/activity-logs`

Lists activity log entries for a member, scoped to one season.

**Auth:** Bearer token (AuthMiddleware)

**Required Permission:** none for your own logs; `member:view` to read another member's logs (otherwise `ActivityLogForbidden`). Entries of other members are returned with `note` always `null` — notes never leave the server for anyone but the author.

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `season` | `"earlier" \| uuid` | No | Season to list (default: the current season). `earlier` = logs outside any season (before the first season or in a gap). A non-UUID value returns 400. |

**Response:** `200 OK` — `ActivityLogListResponse`

| Field | Type | Description |
|---|---|---|
| `logs` | `ActivityLogEntry[]` | Log entries in the selected season |
| `seasons` | `ActivitySeason[]` | Seasons that have started, newest first (future seasons excluded) |

`ActivitySeason`: `id` (uuid), `startsAt` (ISO 8601), `endsAt` (string or null: `expires_at`, else the next season's `starts_at`, else null when open), `isCurrent` (boolean).

`ActivityLogEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `ActivityLogId` | No | Log entry ID |
| `activityTypeId` | `ActivityTypeId` | No | Activity type ID |
| `activityTypeName` | `string` | No | Activity type name |
| `activityTypeEmoji` | `string \| null` | Yes | Emoji for the activity type, if set |
| `loggedAt` | `string` (ISO 8601) | No | Timestamp when logged |
| `durationMinutes` | `integer \| null` | Yes | Duration in minutes (1–1440) |
| `note` | `string \| null` | Yes | Optional note |
| `source` | `ActivitySource` | No | `"manual"` or `"auto"` |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityLogMemberNotFound` | 404 | Member does not exist |
| `ActivityLogForbidden` | 403 | Viewing another member's logs without `member:view` |

---

#### `GET /teams/:teamId/activity-matrix`

Team activity matrix: who logged what on each of the last 30 days. Never includes notes.

**Auth:** Bearer token (AuthMiddleware)

**Required Permission:** `member:view` (otherwise `ActivityLogForbidden`, 403)

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `group` | `GroupId` (UUID) | No | Only members of this group. A group from another team yields `rows: []`; a non-UUID returns 400. |

**Response:** `200 OK` — `ActivityMatrixResponse`

| Field | Type | Description |
|---|---|---|
| `days` | `string[]` | 30 `YYYY-MM-DD` Europe/Prague days, oldest first, today last (fixed window) |
| `rows` | `ActivityMatrixRow[]` | One per active member: `memberId`, `displayName`, `cells[]` (only days with a log: `date`, `entries[]` of `activityTypeName`, `activityTypeEmoji`, `totalMinutes`) |
| `groups` | `ActivityMatrixGroup[]` | Groups usable as filter: `groupId`, `name`, `emoji` |

---

#### `POST /teams/:teamId/members/:memberId/activity-logs`

Creates a new activity log entry for a member.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Request Body:** `CreateActivityLogRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `activityTypeId` | `ActivityTypeId` | Yes | — | Type of activity |
| `durationMinutes` | `integer \| null` | Yes | 1–1440 if provided | Duration in minutes |
| `note` | `string \| null` | Yes | — | Optional note |
| `loggedAtDate` | `string \| null` | No | `YYYY-MM-DD`; within ±2 years of today | Date to record the entry against (defaults to today if omitted or null) |

**Response:** `201 Created` — `ActivityLogEntry`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityLogMemberNotFound` | 404 | Member does not exist |
| `ActivityLogForbidden` | 403 | Not authorized to log for this member |
| `ActivityLogMemberInactive` | 403 | Member is deactivated |
| `ActivityLogInvalidLoggedAtDate` | 400 | `loggedAtDate` is not a valid `YYYY-MM-DD` date or is outside the ±2-year window |

---

#### `PATCH /teams/:teamId/members/:memberId/activity-logs/:logId`

Updates an existing activity log entry. Cannot update auto-sourced entries.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |
| `logId` | `ActivityLogId` (string) | Log entry ID |

**Request Body:** `UpdateActivityLogRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `activityTypeId` | `ActivityTypeId` | No | — | New activity type |
| `durationMinutes` | `integer \| null` | No | 1–1440 if provided | New duration |
| `note` | `string \| null` | No | — | New note |
| `loggedAtDate` | `string \| null` | No | `YYYY-MM-DD`; within ±2 years of today | New date for the entry (null or omit to keep existing) |

**Response:** `200 OK` — `ActivityLogEntry`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityLogNotFound` | 404 | Log entry does not exist |
| `ActivityLogForbidden` | 403 | Not authorized |
| `ActivityLogMemberInactive` | 403 | Member is deactivated |
| `ActivityLogAutoSourceForbidden` | 403 | Entry was auto-logged and cannot be edited |
| `ActivityLogInvalidLoggedAtDate` | 400 | `loggedAtDate` is not a valid `YYYY-MM-DD` date or is outside the ±2-year window |

---

#### `POST /teams/:teamId/members/:memberId/activity-logs/:logId/delete`

Deletes an activity log entry. Cannot delete auto-sourced entries.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |
| `logId` | `ActivityLogId` (string) | Log entry ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityLogNotFound` | 404 | Log entry does not exist |
| `ActivityLogForbidden` | 403 | Not authorized |
| `ActivityLogMemberInactive` | 403 | Member is deactivated |
| `ActivityLogAutoSourceForbidden` | 403 | Entry was auto-logged and cannot be deleted |

---

---

### 14. Activity Type

**Source:** `packages/domain/src/api/ActivityTypeApi.ts`

Activity types are the catalogue of activity kinds members can log. The four global built-ins (gym, running, stretching, training) are seeded on installation and cannot be deleted. Team admins and captains can define additional team-specific types. The `canAdmin` flag in list responses tells the caller whether the authenticated user has permission to create/update/delete types in this team.

#### Schemas

`ActivityTypeInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `ActivityTypeId` | No | Activity type ID |
| `teamId` | `TeamId \| null` | Yes | Owning team; `null` for global built-ins |
| `name` | `string` | No | Display name |
| `slug` | `string \| null` | Yes | Machine-readable slug for built-in types |
| `emoji` | `string \| null` | Yes | Single grapheme-cluster emoji |
| `description` | `string \| null` | Yes | Short description (max 200 characters) |
| `color` | `string \| null` | Yes | Team's dot colour palette key (`emerald`, `sky`, `amber`, `violet`, `rose`, `teal`, `orange`, `fuchsia`); `null`/absent = derived by the web |
| `usageCount` | `number` | No | Number of activity log entries using this type |

---

#### `GET /teams/:teamId/activity-types`

Lists all activity types available in a team (global built-ins plus any team-specific custom types).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `ActivityTypeListResponse`

| Field | Type | Description |
|---|---|---|
| `canAdmin` | `boolean` | Whether the caller may create/update/delete types in this team |
| `activityTypes` | `ActivityTypeInfo[]` | Available activity types |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/activity-types`

Creates a new team-specific activity type. Requires `activity-type:create` permission (granted to Admin and Captain by default).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateActivityTypeRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `ActivityTypeName` | Yes | 1–50 characters | Display name (unique within team, case-insensitive) |
| `emoji` | `string \| null` | Yes | Single grapheme-cluster emoji | Optional emoji |
| `description` | `string \| null` | Yes | Max 200 characters | Optional description |

**Response:** `201 Created` — `ActivityTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Missing `activity-type:create` permission |
| `ActivityTypeNameAlreadyTaken` | 409 | Name already used in this team (case-insensitive) |

---

#### `GET /teams/:teamId/activity-types/:activityTypeId`

Returns a single activity type.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `activityTypeId` | `ActivityTypeId` (string) | Activity type ID |

**Response:** `200 OK` — `ActivityTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Not a member of this team |
| `ActivityTypeNotFound` | 404 | Activity type does not exist |

---

#### `PATCH /teams/:teamId/activity-types/:activityTypeId`

Updates a team-specific activity type. Global built-ins (`team_id IS NULL`) cannot be updated and return `ActivityTypeProtected`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `activityTypeId` | `ActivityTypeId` (string) | Activity type ID |

**Request Body:** `UpdateActivityTypeRequest` (all fields optional)

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `ActivityTypeName` | No | 1–50 characters | New display name |
| `emoji` | `string \| null` | No | Single grapheme-cluster emoji | New emoji; `null` clears it |
| `description` | `string \| null` | No | Max 200 characters | New description; `null` clears it |

**Response:** `200 OK` — `ActivityTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Missing `activity-type:create` permission |
| `ActivityTypeNotFound` | 404 | Activity type does not exist |
| `ActivityTypeProtected` | 422 | Cannot update a global built-in type |
| `ActivityTypeNameAlreadyTaken` | 409 | Name already used in this team (case-insensitive) |

---

#### `PUT /teams/:teamId/activity-types/:activityTypeId/color`

Sets or clears the team's dot colour for an activity type. Unlike `PATCH`, this works on global built-ins too: the colour is stored per team in `activity_type_colors`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `activityTypeId` | `ActivityTypeId` (string) | Activity type ID |

**Request Body:** `SetActivityTypeColorRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `color` | `string \| null` | Yes | Palette key (`emerald`, `sky`, `amber`, `violet`, `rose`, `teal`, `orange`, `fuchsia`); `null` clears the pick |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Missing `activity-type:create` permission |
| `ActivityTypeNotFound` | 404 | Activity type does not exist |

---

#### `DELETE /teams/:teamId/activity-types/:activityTypeId`

Deletes a team-specific activity type. Built-in types and types with existing log entries cannot be deleted.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `activityTypeId` | `ActivityTypeId` (string) | Activity type ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityTypeForbidden` | 403 | Missing `activity-type:delete` permission |
| `ActivityTypeNotFound` | 404 | Activity type does not exist |
| `ActivityTypeProtected` | 422 | Cannot delete a global built-in type |
| `ActivityTypeHasLogs` | 409 | Type has activity log entries and cannot be deleted |

---

### 15. Activity Stats

**Source:** `packages/domain/src/api/ActivityStatsApi.ts`

---

#### `GET /teams/:teamId/members/:memberId/activity-stats`

Returns aggregated activity statistics for a specific member, scoped to one season.

**Auth:** Bearer token (AuthMiddleware)

**Required Permission:** none for your own stats; `member:view` for another member's.

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `season` | `"earlier" \| uuid` | No | Season to aggregate (default: the current season). Totals and streaks are computed inside it. |

**Response:** `200 OK` — `ActivityStatsResponse`

| Field | Type | Description |
|---|---|---|
| `currentStreak` | `integer` | Current consecutive-day activity streak |
| `longestStreak` | `integer` | Longest streak ever achieved |
| `totalActivities` | `integer` | Total number of logged activities |
| `totalDurationMinutes` | `integer` | Total duration across all logged activities |
| `counts` | `{ activityTypeId: string, activityTypeName: string, count: integer }[]` | Per-activity-type breakdown |
| `achievements` | `{ slug: AchievementSlug, earned_at: string }[]` | Achievements the member has earned, ordered by `earned_at` ascending. `slug` is one of the fixed values defined in `Achievement.AchievementSlug`; `earned_at` is an ISO 8601 timestamp string. Empty array when no achievements have been earned yet. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ActivityStatsMemberNotFound` | 404 | Member does not exist |
| `ActivityStatsForbidden` | 403 | Viewing another member's stats without `member:view` |

---

### 16. Leaderboard

**Source:** `packages/domain/src/api/LeaderboardApi.ts`

#### Enums

**LeaderboardTimeframe:** `"all"`, `"week"`

---

#### `GET /teams/:teamId/leaderboard`

Returns the activity leaderboard for a team. Members are ranked by total activity count (with total duration as a tiebreaker).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `timeframe` | `"all" \| "week"` | No | Filter by time window. When absent, `season` applies. |
| `season` | `"earlier" \| uuid` | No | Season to rank; used only when `timeframe` is absent. Absent too = the current season. `timeframe=all` is lifetime. |
| `activityTypeId` | `ActivityTypeId` (string) | No | Filter by a specific activity type |

**Response:** `200 OK` — `LeaderboardResponse`

| Field | Type | Description |
|---|---|---|
| `entries` | `LeaderboardEntry[]` | Ranked leaderboard entries |

`LeaderboardEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `rank` | `integer` (positive) | No | Position on the leaderboard |
| `teamMemberId` | `TeamMemberId` | No | Team member ID |
| `userId` | `UserId` | No | User ID |
| `username` | `string` | No | Discord username |
| `name` | `string \| null` | Yes | Display name |
| `avatar` | `string \| null` | Yes | Discord avatar hash |
| `totalActivities` | `integer` | No | Total activity count |
| `totalDurationMinutes` | `integer` | No | Total duration in minutes |
| `currentStreak` | `integer` | No | Current streak |
| `longestStreak` | `integer` | No | Longest streak |
| `displayName` | `string` | No | Server-resolved display name. Precedence: profile name → Discord nickname → Discord display name → Discord username. Always non-empty. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `LeaderboardForbidden` | 403 | Not a member of this team |

---

### 17. Invite

**Source:** `packages/domain/src/api/Invite.ts`

Manages team invite links. Invite codes allow new users to join a team without being manually added.

---

#### `GET /invite/:code`

Returns information about an invite code. This endpoint does not require authentication and is used to display a join page.

**Auth:** None

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `code` | `string` | The invite code |

**Response:** `200 OK` — `InviteInfo`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamName` | `string` | No | Name of the team |
| `teamId` | `TeamId` | No | Team ID |
| `code` | `string` | No | The invite code |
| `groupName` | `string \| null` | Yes | Name of the group the invite targets (null if not group-scoped) |
| `inviterName` | `string \| null` | Yes | Discord username of the user who created the invite |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `InviteNotFound` | 404 | Invite code does not exist or is disabled |

---

#### `POST /invite/:code/join`

Joins a team using an invite code. The authenticated user becomes a new member of the team with the team's configured default role (falls back to the built-in `Player` role if no default is configured; see `PUT /teams/:teamId/default-role`). If the invite is group-scoped (`groupId` was set when the invite was created), the member is also added to that group immediately (`group_members`); the invite's `group_id` is authoritative for this write, independent of whatever group binding the Discord-join path (`Guild/RegisterMember`) later resolves from the accepted invite.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `code` | `string` | The invite code |

**Request Body:** None

**Response:** `200 OK` — `JoinResult`

| Field | Type | Description |
|---|---|---|
| `teamId` | `TeamId` | ID of the joined team |
| `roleNames` | `string[]` | Roles assigned to the new member |
| `isProfileComplete` | `boolean` | Whether the user's profile is complete |
| `requiresReauth` | `boolean` | `true` when the user's OAuth token lacks the `guilds.join` scope; the user must re-authenticate before the bot can add them to the Discord server automatically. Discord guild enqueue is skipped when this is `true`. |
| `acceptanceId` | `InviteAcceptanceId \| null` | ID of the newly created `invite_acceptances` row. `null` when the user is already a member (handled by the `AlreadyMember` error path). The web app polls `GET /invite/acceptances/:acceptanceId` to obtain the per-acceptance Discord invite URL once the bot has generated it. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `InviteNotFound` | 404 | Invite code does not exist or is disabled |
| `AlreadyMember` | 409 | User is already a member of this team |

---

#### `GET /invite/acceptances/:acceptanceId`

Polls the status of a single invite acceptance. The web app calls this endpoint repeatedly (≤ 1s cadence) after `POST /invite/:code/join` returns an `acceptanceId` to obtain the Discord invite URL as soon as the bot generates it.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `acceptanceId` | `InviteAcceptanceId` | The acceptance ID returned by `POST /invite/:code/join` |

**Response:** `200 OK` — `JoinStatus`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `acceptanceId` | `InviteAcceptanceId` | No | The acceptance ID |
| `discordInviteUrl` | `string \| null` | Yes | Full Discord invite URL (e.g. `https://discord.gg/<code>`). `null` while the bot is still generating the invite. |
| `errorCode` | `InviteGeneratorErrorCode \| null` | Yes | Set when the bot could not generate the Discord invite (e.g. `missing_welcome_channel`, `discord_api_error`). `null` on success or while pending. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `InviteNotFound` | 404 | No acceptance row found for the given ID |

---

#### `POST /teams/:teamId/invites`

Creates a new invite code for the team. Unlike `regenerateInvite`, this endpoint does **not** deactivate existing codes, allowing multiple active invites at the same time (e.g. one per group). Optionally scopes the invite to a group and sets an expiry date.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:invite`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateInviteInput`

| Field | Type | Required | Description |
|---|---|---|---|
| `groupId` | `GroupId \| null` | No | If set, the new member is auto-added to this group when they join. Must belong to the same team. |
| `expiresAt` | `Date \| null` | No | Optional UTC expiry timestamp. After this time the invite is inactive. |

**Response:** `200 OK` — `InviteCode`

| Field | Type | Description |
|---|---|---|
| `code` | `string` | New invite code |
| `active` | `boolean` | Always `true` for a newly created code |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `team:invite` permission |
| `InvalidGroup` | 422 | `groupId` does not exist or belongs to a different team |

---

#### `GET /teams/:teamId/invites`

Lists all invite codes for the team (active and inactive).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:invite`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `InviteListItem[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `TeamInviteId` | No | Invite ID |
| `code` | `string` | No | Invite code |
| `active` | `boolean` | No | Whether the invite is currently active |
| `groupId` | `GroupId \| null` | Yes | Target group ID (null if not group-scoped) |
| `groupName` | `string \| null` | Yes | Target group name |
| `inviterName` | `string \| null` | Yes | Discord username of the creator |
| `expiresAt` | `Date \| null` | Yes | Expiry timestamp (null = no expiry) |
| `createdAt` | `Date` | No | Creation timestamp |
| `createdBy` | `UserId` | No | ID of the user who created the invite |

**Note:** The `discordCode` field that previously appeared on `InviteListItem` has been removed. Discord invite codes are now tracked per acceptance (one per member who clicks "Accept"), not per invite link.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `team:invite` permission |

---

#### `POST /teams/:teamId/invite/regenerate` (deprecated)

Generates a new invite code for the team (invalidating any previous code). Prefer `POST /teams/:teamId/invites` for new integrations — this endpoint deactivates all existing codes and sets a fixed 14-day expiry.

**Deprecated:** use `POST /teams/:teamId/invites` instead.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:invite`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** None

**Response:** `200 OK` — `InviteCode`

| Field | Type | Description |
|---|---|---|
| `code` | `string` | New invite code |
| `active` | `boolean` | Always `true` for a newly generated code |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `team:invite` permission |

---

#### `POST /teams/:teamId/invites/:inviteId/deactivate`

Deactivates a single invite by ID. The invite remains in the list (for audit purposes) but can no longer be used.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:invite`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `inviteId` | `TeamInviteId` (string) | Invite ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `team:invite` permission |
| `InviteNotFound` | 404 | Invite does not exist or belongs to a different team |

---

#### `DELETE /teams/:teamId/invite`

Disables the current invite code. The team will have no active invite until a new code is regenerated.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:invite`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Forbidden` | 403 | Missing `team:invite` permission |

---

### 18. Notification

**Source:** `packages/domain/src/api/NotificationApi.ts`

#### Enums

**NotificationType:** `"age_group_added"`, `"age_group_removed"`, `"role_assigned"`, `"role_removed"`, `"event_cancelled"`, `"fee_assigned"`, `"roster_request_approved"`, `"roster_request_declined"`

---

#### `GET /notifications`

Lists notifications for the authenticated user in a specific team.

**Auth:** Bearer token (AuthMiddleware)

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `teamId` | `TeamId` | Yes | Team to retrieve notifications for |

**Response:** `200 OK` — `NotificationInfo[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `notificationId` | `NotificationId` | No | Notification ID |
| `teamId` | `TeamId` | No | Team ID |
| `type` | `NotificationType` | No | Type of notification |
| `title` | `string` | No | Notification title |
| `body` | `string` | No | Notification body text |
| `link` | `string` | Yes | Team-relative path to navigate to when the notification is clicked (e.g. `/teams/<id>/finance`); `null` for notification types with nothing to link to |
| `isRead` | `boolean` | No | Whether the notification has been read |
| `createdAt` | `string` | No | Creation timestamp |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `NotificationForbidden` | 403 | Not a member of the specified team |

---

#### `GET /notifications/unread-count`

Returns the count of unread notifications for the authenticated user in a specific team.

**Auth:** Bearer token (AuthMiddleware)

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `teamId` | `TeamId` | Yes | Team to count unread notifications for |

**Response:** `200 OK` — `{ count: number }`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `NotificationForbidden` | 403 | Not a member of the specified team |

---

#### `PATCH /notifications/:notificationId/read`

Marks a single notification as read.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `notificationId` | `NotificationId` (string) | Notification ID |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `NotificationForbidden` | 403 | Notification does not belong to the authenticated user, or the user is no longer an active member of the notification's team |
| `NotificationNotFound` | 404 | Notification does not exist |

---

#### `POST /notifications/read-all`

Marks all notifications as read for the authenticated user in a specific team.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:**

| Field | Type | Required | Description |
|---|---|---|---|
| `teamId` | `TeamId` | Yes | Team to mark notifications as read for |

**Response:** `200 OK` — empty body

**Errors:**

| Tag | Status | When |
|---|---|---|
| `NotificationForbidden` | 403 | Not a member of the specified team |

---

### 19. iCal

**Source:** `packages/domain/src/api/ICalApi.ts`

The iCal API provides a personalized calendar feed for each user. The token is user-specific and persists across sessions. The feed contains both team event VEVENTs and payment VEVENTs (one all-day event per unpaid or overdue fee assignment, capped to the past 180 days). Each payment VEVENT includes a VALARM that fires one day before the due date. The calendar's `PRODID` is `-//Sideline//Calendar//EN`; all VEVENTs include a `DTSTAMP` field (RFC 5545 compliance).

---

#### `GET /me/ical-token`

Returns the authenticated user's current iCal token and the corresponding feed URL.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `ICalTokenResponse`

| Field | Type | Description |
|---|---|---|
| `token` | `string` | The iCal token |
| `url` | `string` | The full URL to the iCal feed |

---

#### `POST /me/ical-token/regenerate`

Generates a new iCal token (invalidating any previous token). Use this if the current token is compromised.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** None

**Response:** `200 OK` — `ICalTokenResponse`

---

#### `GET /ical/:token`

Returns the iCal calendar feed. This endpoint does not require authentication — it is token-based and intended to be used directly by calendar applications.

**Auth:** None (token-based)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `token` | `string` | The iCal token obtained from `GET /me/ical-token` |

**Response:** `200 OK` — iCalendar data (`text/calendar` format)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ICalTokenNotFound` | 404 | Token does not exist or has been regenerated |

### 20. Achievement

**Source:** `packages/domain/src/api/AchievementApi.ts`

Manages achievement settings for a team — lists built-in and custom achievements, adjusts thresholds, links Discord roles, and creates/updates/deletes custom achievements. All endpoints require the `team:manage` permission.

---

#### `GET /teams/:teamId/achievements`

Returns all achievements for the team: the 15 built-in achievements (with any per-team threshold overrides and Discord role mappings applied) followed by any custom achievements defined by the team. Four of the 15 are rules-trainer milestones (`rules_first_exam`, `rules_perfect_exam`, `rules_package_mastered`, `rules_all_packages`); of the whole set, 6 carry `grantsDiscordRole`, `rules_all_packages` being the rules one.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Response:** `200 OK` — `AchievementOverview[]`

| Field | Type | Description |
|---|---|---|
| `keyOrId` | `string` | For built-in achievements: the `AchievementSlug` (e.g. `fifty_activities`). For custom achievements: the `CustomAchievementId` (UUID). |
| `name` | `string` | Display name. For built-in achievements this is the English fallback name; use `titleKey` for the localised title. |
| `description` | `string` | Description text (empty for built-in achievements; use `descriptionKey` for the localised description). |
| `titleKey` | `string \| null` | i18n key for the title (built-in only; `null` for custom). |
| `descriptionKey` | `string \| null` | i18n key for the description (built-in only; `null` for custom). |
| `kind` | `"built_in" \| "custom"` | Whether this is a system achievement or a team-defined custom one. |
| `ruleKind` | `"total_activities" \| "longest_streak" \| "total_duration" \| "activity_type_count" \| "rules_packages_mastered" \| "rules_exams_completed" \| "rules_perfect_exams"` | The metric the achievement is based on. The three `rules_*` kinds are selectable by captains for custom achievements too, not only by the built-ins. `rules_packages_mastered` counts packages whose *decaying* mastery is currently at or above threshold, so it can go down over time — see `packages/rules/src/engine/mastery.ts`. |
| `effectiveThreshold` | `number` | The threshold in effect (override for built-in, stored threshold for custom). |
| `defaultThreshold` | `number \| null` | The built-in default threshold (`null` for custom achievements). |
| `discordRoleId` | `string \| null` | Discord role ID that is granted when the achievement is earned, or `null` if no role mapping is configured. |
| `isBuiltIn` | `boolean` | `true` for built-in achievements. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Not a team member or missing `team:manage` permission |

---

#### `GET /teams/:teamId/achievements/built-in/:slug/preview`

Returns a preview of how many members would qualify if the built-in achievement threshold were changed to the given value, and which members who currently hold the achievement would lose it.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Path parameters:** `teamId`, `slug` — an `AchievementSlug` value

**Query parameters:**

| Name | Type | Description |
|---|---|---|
| `threshold` | `integer > 0` | The candidate threshold to preview |

**Response:** `200 OK` — `PreviewResponse`

| Field | Type | Description |
|---|---|---|
| `qualifyingCount` | `number` | Number of current members who would earn the achievement at the given threshold |
| `removedMembers` | `{ teamMemberId, memberName }[]` | Members who already hold the achievement but would no longer qualify at the new threshold |
| `botCanManageRoles` | `boolean` | Whether the bot currently has the Discord Manage Roles permission in the team's guild |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `AchievementNotFound` | 404 | `slug` does not exist |

---

#### `PUT /teams/:teamId/achievements/built-in/:slug/threshold`

Updates the threshold override for a built-in achievement. The new threshold replaces the default for all future evaluations for this team.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Path parameters:** `teamId`, `slug`

**Request Body:** `SetBuiltInThresholdRequest`

| Field | Type | Description |
|---|---|---|
| `threshold` | `integer > 0` | The new threshold value |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `AchievementNotFound` | 404 | `slug` does not exist |
| `InvalidThreshold` | 400 | Threshold is zero or negative |

---

#### `PUT /teams/:teamId/achievements/:keyOrId/role-mapping`

Sets the Discord role that is granted when a member earns this achievement. Works for both built-in achievements (pass the `AchievementSlug` as `keyOrId`) and custom achievements (pass the `CustomAchievementId` UUID).

When `source` is `auto_create`, the server enqueues a `discord_role_provision_events` row; the bot's Role Provision worker picks it up, creates (or reuses) the Discord role by name, and writes the resulting role ID back via `Achievement/UpsertBuiltInRoleMapping` or `Achievement/UpsertCustomRoleMapping`.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Path parameters:** `teamId`, `keyOrId`

**Request Body:** `SetRoleMappingRequest` (union)

| Variant | Fields | Description |
|---|---|---|
| `existing` | `source: "existing"`, `roleId: Snowflake` | Link to an existing Discord role by ID |
| `auto_create` | `source: "auto_create"` | Ask the bot to auto-create (or reuse) a role with the achievement's name |
| `none` | `source: "none"` | Remove any existing role mapping |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `AchievementNotFound` | 404 | `keyOrId` does not match any known achievement |
| `NoGuildLinked` | 400 | `auto_create` requested but the team has no linked Discord guild |

---

#### `POST /teams/:teamId/achievements/custom`

Creates a new custom achievement for the team.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Request Body:** `CreateCustomRequest`

| Field | Type | Description |
|---|---|---|
| `name` | `string` (non-empty) | Display name; must be unique within the team |
| `description` | `string` (non-empty) | Description shown to members |
| `emoji` | `string \| null` | Optional emoji prefix |
| `ruleKind` | `CustomRuleKind` | Metric the achievement tracks |
| `threshold` | `integer > 0` | Qualifying threshold |
| `activityTypeSlug` | `string \| null` | Required when `ruleKind` is `activity_type_count`; the activity type slug to count |
| `discordRoleId` | `string \| null` | Optional Discord role ID to grant on earn |

**Response:** `201 Created`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `CustomAchievementNameTaken` | 409 | A custom achievement with this name already exists for the team |
| `InvalidCustomRule` | 400 | `ruleKind` is `activity_type_count` but `activityTypeSlug` is null, or the slug does not exist |

---

#### `PATCH /teams/:teamId/achievements/custom/:customId`

Updates an existing custom achievement. All fields are optional; omitted fields are left unchanged.

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Path parameters:** `teamId`, `customId` — `CustomAchievementId` (UUID)

**Request Body:** `UpdateCustomRequest` (all fields optional/nullable)

| Field | Type | Description |
|---|---|---|
| `name` | `string \| null` | New display name |
| `description` | `string \| null` | New description |
| `emoji` | `string \| null` | New emoji (pass `null` to clear) |
| `ruleKind` | `CustomRuleKind \| null` | New rule kind |
| `threshold` | `integer > 0 \| null` | New threshold |
| `activityTypeSlug` | `string \| null` | New activity type slug (pass `null` to clear) |
| `discordRoleId` | `string \| null` | New Discord role ID (pass `null` to remove) |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `CustomAchievementNotFound` | 404 | `customId` does not exist or belongs to a different team |
| `CustomAchievementNameTaken` | 409 | The new name is already taken by another custom achievement on this team |
| `InvalidCustomRule` | 400 | Invalid `ruleKind`/`activityTypeSlug` combination |

---

#### `DELETE /teams/:teamId/achievements/custom/:customId`

Deletes a custom achievement. Any `earned_achievements` rows referencing this achievement are also removed (cascaded via the custom achievement's UUID key).

**Auth:** Bearer token (AuthMiddleware), `team:manage` required

**Path parameters:** `teamId`, `customId`

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `AchievementForbidden` | 403 | Missing `team:manage` permission |
| `CustomAchievementNotFound` | 404 | `customId` does not exist or belongs to a different team |

---

### 21. Weekly Summary

**Source:** `packages/domain/src/api/WeeklySummaryApi.ts`

Returns a weekly activity summary for the authenticated member and, optionally, for the whole team. All members can retrieve their own player summary; the team-level summary is only included when `includeTeam=true` is requested **and** the caller holds the `roster:manage` permission.

---

#### `GET /teams/:teamId/weekly-summary`

Returns the weekly activity summary for the authenticated team member. By default returns data for the current ISO week; pass `week` to retrieve a historical week.

**Auth:** Bearer token (AuthMiddleware) — caller must be a member of `teamId`

**Path parameters:** `teamId`

**Query parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `week` | `string` (`YYYY-Www`) | No | ISO week identifier, e.g. `2026-W20`. Defaults to the current week in the team's configured timezone. |
| `includeTeam` | `"true"` \| `"false"` | No | When `true`, and the caller has `roster:manage`, also returns the team-level breakdown. Defaults to `false`. |

**Response:** `200 OK` — `WeeklySummaryResponse`

`WeeklySummaryResponse`:

| Field | Type | Description |
|---|---|---|
| `week` | `WeekRange` | The ISO week the summary covers. |
| `player` | `PlayerWeeklySummary \| null` | The authenticated member's personal summary. `null` if the member has no activity data for the week. |
| `team` | `TeamWeeklySummary \| null` | Team-level summary. `null` when `includeTeam` is `false` or the caller lacks `roster:manage`. |

`WeekRange`:

| Field | Type | Description |
|---|---|---|
| `startAt` | `DateTime` | Monday 00:00:00 of the week in UTC. |
| `endAt` | `DateTime` | Sunday 23:59:59.999 of the week in UTC. |
| `isoYear` | `integer` | ISO year (may differ from the calendar year for week 1 / week 52–53 boundary weeks). |
| `isoWeek` | `integer` | ISO week number (1–53). |

`PlayerWeeklySummary`:

| Field | Type | Description |
|---|---|---|
| `teamMemberId` | `UUID` | The member's ID. |
| `totalActivities` | `integer` | Number of activities logged during the week. |
| `totalDurationMinutes` | `integer` | Total logged duration in minutes for the week. |
| `activitiesByType` | `ActivityTypeBreakdown[]` | Per-activity-type counts for the week. |
| `currentStreak` | `integer` | Current consecutive-day activity streak (all-time, not week-scoped). |
| `longestStreak` | `integer` | Longest consecutive-day streak ever achieved by the member. |
| `previousWeekActivities` | `integer` | Number of activities the member logged in the immediately preceding ISO week. |
| `newAchievements` | `{ slug, earnedAt }[]` | Achievements earned during this week. |

`ActivityTypeBreakdown`:

| Field | Type | Description |
|---|---|---|
| `activityTypeId` | `UUID` | Activity type ID. |
| `activityTypeName` | `string` | Display name of the activity type. |
| `count` | `integer` | Number of activities of this type logged during the week. |

`TeamWeeklySummary`:

| Field | Type | Description |
|---|---|---|
| `totalActivities` | `integer` | Total activity logs across the entire team for the week. |
| `totalDurationMinutes` | `integer` | Summed duration across all team members for the week. |
| `activeMemberCount` | `integer` | Number of team members who logged at least one activity during the week. |
| `totalMemberCount` | `integer` | Total number of team members at the time of the request. |
| `topContributors` | `TopContributor[]` | Members ranked by activity count (descending). |
| `newAchievementsCount` | `integer` | Total achievements earned by any team member during the week. |
| `previousWeekActivities` | `integer` | Team-total activity count for the preceding ISO week. |

`TopContributor`:

| Field | Type | Description |
|---|---|---|
| `teamMemberId` | `UUID` | The member's ID. |
| `displayName` | `string` | The member's display name. |
| `totalActivities` | `integer` | Their activity count for the week. |
| `totalDurationMinutes` | `integer` | Their total logged duration for the week. |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklySummaryForbidden` | 403 | Caller is not a member of the team |
| `WeeklySummaryNotFound` | 404 | The `week` parameter is syntactically invalid |

---

### 22. Translations

**Source:** `packages/domain/src/api/Translations.ts`

Manages global UI translation overrides. All endpoints require `AuthMiddleware`. Write endpoints (`PATCH`, `POST import`, `GET export`) additionally require the caller to be a global admin (Discord ID in `APP_GLOBAL_ADMIN_DISCORD_IDS`). Read endpoints (`GET /api/translations`) are available to any authenticated user and are used by the web frontend to load active overrides at startup.

---

#### `GET /api/translations`

Returns the current cache version and all active translation overrides.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `TranslationsResponse`

`TranslationsResponse`:

| Field | Type | Description |
|---|---|---|
| `version` | `number` | Monotonically increasing cache version. Incremented on every write. |
| `overrides` | `TranslationOverride[]` | All active override rows. |

`TranslationOverride`:

| Field | Type | Description |
|---|---|---|
| `key` | `string` | Translation key (non-empty string). |
| `locale` | `"en" \| "cs"` | Locale this override applies to. |
| `value` | `string` | Override text (may be an empty string, which suppresses the compiled default). |
| `updatedAt` | `DateTime` | When this override was last written. |
| `updatedBy` | `UserId \| null` | ID of the user who last wrote this override, or `null` if the row was imported without an auth context. |

---

#### `PATCH /api/translations/:key`

Upserts or deletes the EN and/or CS override for a single translation key. Global-admin only.

**Auth:** Bearer token (AuthMiddleware), global admin required

**Path parameters:** `key` — translation key (non-empty string)

**Request Body:** `UpsertTranslationPayload`

| Field | Type | Required | Description |
|---|---|---|---|
| `en` | `string \| null` | No (omit = leave unchanged) | `null` deletes the EN override; any string (including `""`) upserts it. |
| `cs` | `string \| null` | No (omit = leave unchanged) | `null` deletes the CS override; any string (including `""`) upserts it. |

**Response:** `200 OK` — `TranslationsResponse` (full updated state; see `GET /api/translations`)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TranslationForbidden` | 403 | Caller is not a global admin |

---

#### `POST /api/translations/import`

Bulk-imports translation overrides from a structured payload. Existing overrides for keys included in the payload are overwritten; keys not included are left untouched. Global-admin only.

**Auth:** Bearer token (AuthMiddleware), global admin required

**Request Body:** `ImportTranslationsPayload`

| Field | Type | Description |
|---|---|---|
| `overrides` | `Array<{ key: string; locale: "en" \| "cs"; value: string }>` | List of overrides to upsert. All keys must exist in the compiled message registry. |

**Response:** `200 OK` — `TranslationsResponse` (full updated state; see `GET /api/translations`)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TranslationForbidden` | 403 | Caller is not a global admin |
| `UnknownTranslationKeys` | 400 | One or more `key` values are not present in the compiled message registry. The error body contains a `keys` array listing the unknown keys. |

---

#### `GET /api/translations/export.json`

Returns the full merged translation bundle — compiled defaults with active overrides applied — as a JSON object keyed by locale. Global-admin only. Useful for exporting, reviewing, and round-tripping translations via the import endpoint.

**Auth:** Bearer token (AuthMiddleware), global admin required

**Response:** `200 OK` — `Record<"en" | "cs", Record<string, string>>`

The response shape is:
```json
{
  "en": { "key": "translated value", ... },
  "cs": { "key": "translated value", ... }
}
```

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TranslationForbidden` | 403 | Caller is not a global admin |

---

### 23. Finance

**Source:** `packages/domain/src/api/FinanceApi.ts`
**Prefix:** `/teams/:teamId`

The Finance group exposes fee management and payment tracking. Permissions follow the treasurer pattern: `finance:view` grants read-only access to team-wide finance data; `finance:manage_fees` is required to create, update, or archive fees and to assign them to members; `finance:record_payments` is required to record or void payments. By default Admin holds all three finance permissions; Captain holds `finance:view` only; the built-in Treasurer role holds all three; Player holds none of the named permissions. Two endpoints — `myStatus` and `myPaymentHistory` — are an exception: they are gated on team membership only (no `finance:view` required) and always return data scoped to the invoking member.

Two fee kinds are written by a generator rather than by a caller of this API: `kind = 'training'` by `recompute_training_period_fees`, and `kind = 'membership'` by `recompute_membership_season_fees` (`MembershipBillingCron`, see `docs/database.md` § 12). `kind` itself is server-internal and never appears on the wire, but `updateFee`, `assignFee`, and `updateAssignment` below each refuse a write that would corrupt one of those two generators' bookkeeping, surfacing as `TrainingFeeImmutable`/`GeneratedFeeImmutable`. Every fee created through `POST /teams/:teamId/fees` is `kind = 'manual'` and is never subject to either guard.

**View types (response DTOs):**

`FeeView` — a fee definition with aggregated assignment counts.

| Field | Type | Description |
|---|---|---|
| `feeId` | `FeeId` (string) | Fee ID |
| `teamId` | `TeamId` (string) | Team ID |
| `name` | `string` | Fee name |
| `description` | `string \| null` | Optional description |
| `amountMinor` | `integer ≥ 0` | Default amount in minor currency units (e.g. cents) |
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `dueAt` | `DateTime \| null` | Default due date |
| `targetScope` | `'all_members' \| 'custom'` | Whether the fee targets all members or a custom list |
| `archivedAt` | `DateTime \| null` | Archive timestamp; `null` if active |
| `assignmentCount` | `number` | Total assignments |
| `paidCount` | `number` | Assignments with status `paid` |
| `pendingCount` | `number` | Assignments with status `pending` |
| `overdueCount` | `number` | Assignments with status `overdue` |

`FeeAssignmentView` — an individual fee assignment with computed status.

| Field | Type | Description |
|---|---|---|
| `assignmentId` | `FeeAssignmentId` (string) | Assignment ID |
| `feeId` | `FeeId` (string) | Parent fee |
| `teamMemberId` | `TeamMemberId` (string) | Assigned member |
| `memberName` | `string \| null` | Member display name |
| `feeName` | `string` | Fee name (denormalised) |
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `dueMinor` | `integer ≥ 0` | Amount due (assignment-level override or fee default) |
| `paidMinor` | `integer ≥ 0` | Amount already paid (maintained by trigger) |
| `status` | `'pending' \| 'partial' \| 'paid' \| 'overdue' \| 'waived'` | Computed status |
| `effectiveDueAt` | `DateTime \| null` | Assignment-level override due date, or fee-level due date |
| `waivedReason` | `string \| null` | Reason for waiver (if waived) |

`PaymentView` — an individual payment record.

| Field | Type | Description |
|---|---|---|
| `paymentId` | `PaymentId` (string) | Payment ID |
| `feeAssignmentId` | `FeeAssignmentId` (string) | Parent assignment |
| `teamMemberId` | `TeamMemberId` (string) | Member who paid |
| `memberName` | `string \| null` | Member display name |
| `amountMinor` | `integer ≥ 0` | Payment amount in minor units |
| `method` | `string` | Payment method. Deliberately a tolerant `string`, not the closed `'cash' \| 'bank_transfer' \| 'credit'` storage vocabulary — widening the stored enum must not break an already-loaded browser tab mid rolling-deploy, so this response schema stays permissive while write payloads (`RecordPaymentRequest`, `CreateSettlementRequest`) stay closed |
| `paidAt` | `DateTime` | When the payment was made |
| `note` | `string \| null` | Optional note |
| `recorderName` | `string \| null` | Name of the user who recorded the payment |
| `voidedAt` | `DateTime \| null` | Void timestamp; `null` if active |
| `voidReason` | `string \| null` | Reason for voiding |

`FinanceOverviewMemberRow` — per-member summary for the overview page.

| Field | Type | Description |
|---|---|---|
| `teamMemberId` | `TeamMemberId` (string) | Member ID |
| `memberName` | `string \| null` | Member display name |
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `totalDueMinor` | `number` | Total amount due across all assignments |
| `totalPaidMinor` | `number` | Total amount paid across all assignments |
| `overdueCount` | `number` | Number of overdue assignments |
| `pendingCount` | `number` | Number of pending assignments |
| `paidCount` | `number` | Number of paid assignments |
| `creditMinor` | `number` | This member's credit balance in this row's currency; `0` when none |

`MyFinanceStatus` — the invoking member's own status grouped by currency.

| Field | Type | Description |
|---|---|---|
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `assignments` | `FeeAssignmentView[]` | All assignments in this currency |
| `totalOutstandingMinor` | `number` | Sum of `dueMinor - paidMinor` for non-waived assignments |
| `creditMinor` | `number` | This member's credit balance in this currency; `0` when none |

`SettlementAllocation` — one line of a settlement's payment plan.

| Field | Type | Description |
|---|---|---|
| `assignmentId` | `FeeAssignmentId` (string) | Assignment this allocation applies to |
| `feeId` | `FeeId` (string) | Parent fee |
| `feeName` | `string` | Fee name (denormalised) |
| `amountMinor` | `integer ≥ 0` | Amount allocated to this assignment by this line |
| `source` | `'payment' \| 'credit'` | Whether this line was funded from the new payment or from existing credit |
| `statusAfter` | `'pending' \| 'partial' \| 'paid' \| 'overdue' \| 'waived'` | Assignment status after the allocation |
| `paymentId` | `PaymentId` (string) | The `payments` row this line was recorded as — every allocation, credit or cash, is written as an ordinary payment. Lets the client offer per-allocation undo |

`SettlementResult` — the outcome of a settlement.

| Field | Type | Description |
|---|---|---|
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `creditAppliedMinor` | `integer ≥ 0` | Existing credit applied toward outstanding fees |
| `paidMinor` | `integer ≥ 0` | New payment applied toward outstanding fees |
| `creditAddedMinor` | `integer ≥ 0` | Leftover from the new payment added to credit (pay-in-advance) |
| `creditBalanceAfterMinor` | `integer ≥ 0` | Member's credit balance in this currency after the settlement |
| `allocations` | `SettlementAllocation[]` | Per-assignment breakdown |

`MemberCreditDepositView` — one credit top-up.

| Field | Type | Description |
|---|---|---|
| `depositId` | `MemberCreditDepositId` (string) | Deposit ID |
| `teamMemberId` | `TeamMemberId` (string) | Member this deposit belongs to |
| `currency` | `string (3 chars)` | ISO 4217 currency code |
| `amountMinor` | `integer > 0` | Deposit amount in minor units |
| `method` | `'cash' \| 'bank_transfer'` | How the money was received (never `'credit'` — a deposit is always money the club actually received) |
| `paidAt` | `DateTime` | When the money was received |
| `note` | `string \| null` | Optional note |
| `recorderName` | `string \| null` | Name of the user who recorded the deposit; always `null` when `source` is `'auto'` — nobody recorded it, so stamping the Fio-config owner's name here would credit a treasurer with a deposit they never made |
| `source` | `'auto' \| 'manual'` | `'manual'` — a treasurer recorded it via the settle endpoint. `'auto'` — `BankTransactionMatcher` wrote it as the leftover remainder of an incoming transfer (only when the team's `autoCreditEnabled` is on); the view does not expose which bank transaction funded an `'auto'` row (that link exists only server-side, for `/unmatch` to find it) |
| `voidedAt` | `DateTime \| null` | Void timestamp; `null` if active |
| `voidReason` | `string \| null` | Reason for voiding |

---

#### `GET /teams/:teamId/fees`

Lists all fees for the team (including archived).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `FeeView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |

---

#### `POST /teams/:teamId/fees`

Creates a new fee.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateFeeRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string (non-empty)` | Yes | Fee name |
| `description` | `string \| null` | No | Optional description |
| `amountMinor` | `integer ≥ 0` | Yes | Default amount in minor units |
| `currency` | `string (3 chars)` | Yes | ISO 4217 currency code |
| `dueAt` | `DateTime \| null` | No | Default due date |
| `targetScope` | `'all_members' \| 'custom'` | Yes | Scope |

**Response:** `201 Created` — `FeeView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `InvalidAmount` | 400 | Amount is negative |

---

#### `POST /teams/:teamId/fees/import`

Creates fees and their member assignments from rows the web app parsed out of a CSV file. All or nothing: one invalid row and nothing is written. Rows join one fee only when `feeName` (exact text), `currency` and `dueAt` are the same; the first row of a group sets the fee's `amountMinor`, other amounts become per-member overrides. Creates only `kind = 'manual'`, `target_scope = 'custom'` fees and never adds to an existing fee. Sends no notifications.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `ImportFeesRequest` — `{ rows: FeeImportRow[] }`, 1 to 1000 rows (`FEE_IMPORT_MAX_ROWS`)

| Field | Type | Required | Description |
|---|---|---|---|
| `line` | `integer ≥ 2` | Yes | 1-based CSV line (header is line 1); echoed back in errors |
| `member` | `string (non-empty, max 100)` | Yes | Discord username of an active member; matched after trim, one leading `@` removed, lowercase |
| `feeName` | `string (non-empty)` | Yes | Fee name |
| `amountMinor` | `integer ≥ 0` | Yes | Amount in minor units; `0` is rejected per row as `invalid_amount` |
| `currency` | `string (3 chars)` | Yes | ISO 4217 currency code |
| `dueAt` | `DateTime \| null` | Yes | Due date, or `null` for none |

**Response:** `201 Created` — `FeeImportResult` `{ feeCount: number, assignmentCount: number }`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `FeeImportInvalid` | 400 | One or more rows are invalid. Body: `errors: { line, code }[]`, one entry per bad row |

`FeeImportInvalid` codes (no message text on the wire; the client owns the copy):

| `code` | When |
|---|---|
| `invalid_amount` | `amountMinor` is `0` |
| `member_not_found` | No active team member has this username |
| `member_ambiguous` | More than one active member has this username |
| `fee_exists` | A non-archived fee with the same name, currency and due date already exists (set on every row of the group) |
| `duplicate_member` | The member already appears on an earlier line of the same fee |

A schema violation (0 or more than 1000 rows, negative amount, currency not 3 chars) is the generic HttpApi `400` with no line.

---

#### `GET /teams/:teamId/fees/:feeId`

Returns a single fee.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |

**Response:** `200 OK` — `FeeView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |
| `FeeNotFound` | 404 | Fee does not exist |

---

#### `PATCH /teams/:teamId/fees/:feeId`

Updates fee metadata. All fields are optional.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |

**Request Body:** `UpdateFeeRequest` (all fields optional)

| Field | Type | Description |
|---|---|---|
| `name` | `string (non-empty)` | New fee name |
| `description` | `string \| null` | New description (or `null` to clear) |
| `amountMinor` | `integer ≥ 0` | New default amount |
| `currency` | `string (3 chars)` | New currency code |
| `dueAt` | `DateTime \| null` | New default due date (or `null` to clear) |
| `targetScope` | `'all_members' \| 'custom'` | New scope |

**Response:** `200 OK` — `FeeView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `FeeNotFound` | 404 | Fee does not exist |
| `FeeArchived` | 409 | Fee is archived; updates are not permitted |
| `InvalidAmount` | 400 | Amount is negative |
| `TrainingFeeImmutable` | 409 | `currency` was included and the fee is `kind = 'training'` — currency is part of its identity (`(team_id, period_start, currency)`) and is owned by `recompute_training_period_fees` |
| `GeneratedFeeImmutable` | 409 | `currency` was included and the fee is `kind = 'membership'` — currency is part of its identity (`(team_id, season_id, membership_plan_id, currency)`, see `docs/database.md` § 12) and is owned by `recompute_membership_season_fees` |

---

#### `DELETE /teams/:teamId/fees/:feeId`

Archives a fee (soft-delete). Assignments are preserved.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `FeeNotFound` | 404 | Fee does not exist |

---

#### `GET /teams/:teamId/fees/:feeId/assignments`

Lists all assignments for a fee.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |

**Response:** `200 OK` — `FeeAssignmentView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |
| `FeeNotFound` | 404 | Fee does not exist |

---

#### `POST /teams/:teamId/fees/:feeId/assignments`

Assigns a fee to one or more members.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |

**Request Body:** `AssignFeeRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `memberIds` | `TeamMemberId[]` | Yes | Members to assign |
| `amountMinorOverride` | `integer ≥ 0 \| null` | No | Per-assignment amount override (uses fee default if `null`) |
| `dueAtOverride` | `DateTime \| null` | No | Per-assignment due date override (uses fee default if `null`) |

**Response:** `201 Created` — `FeeAssignmentView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `FeeNotFound` | 404 | Fee does not exist |
| `FeeArchived` | 409 | Fee is archived |
| `InvalidAmount` | 400 | Amount override is negative |
| `TrainingFeeImmutable` | 409 | `feeId` names a `kind = 'training'` fee — the WHOLE call is refused, regardless of payload, because `recompute_training_period_fees` owns both its assignments and their amounts |
| `GeneratedFeeImmutable` | 409 | `feeId` names a `kind = 'membership'` fee — same refusal, for `recompute_membership_season_fees`. Assigning a member by hand onto a membership fee's shell would inflate their billed total and could mint real, spendable member credit on the next billing tick |

---

#### `PATCH /teams/:teamId/fees/:feeId/assignments/:assignmentId`

Updates an individual fee assignment (amount, due date, or waiver state).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |
| `assignmentId` | `FeeAssignmentId` (string) | Assignment ID |

**Request Body:** `UpdateAssignmentRequest` (all fields optional)

| Field | Type | Description |
|---|---|---|
| `amountMinor` | `integer ≥ 0` | New amount due |
| `dueAt` | `DateTime \| null` | New due date override (or `null` to clear, falling back to the fee-level date) |
| `waived` | `boolean` | Set to `true` to waive, `false` to re-activate |
| `waivedReason` | `string \| null` | Reason for waiving (or `null` to clear) |

**Response:** `200 OK` — `FeeAssignmentView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` permission |
| `FeeNotFound` | 404 | Fee does not exist |
| `AssignmentNotFound` | 404 | Assignment does not exist |
| `FeeArchived` | 409 | Fee is archived |
| `InvalidAmount` | 400 | Amount is negative |
| `TrainingFeeImmutable` | 409 | `amountMinor` was included and the assignment's fee is `kind = 'training'` — the next recompute would silently revert a manual edit, so it is refused up front. `dueAt`/`waived`/`waivedReason` are unaffected and can still be changed |
| `GeneratedFeeImmutable` | 409 | `amountMinor` was included and the assignment's fee is `kind = 'membership'` — worse than training here, because the edit sticks and corrupts the member's billed total for the season instead of being reverted. `dueAt`/`waived`/`waivedReason` are unaffected |

---

#### `GET /teams/:teamId/members/:memberId/assignments`

Returns all fee assignments for a single team member.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `FeeAssignmentView[]`

Returns an empty array if `memberId` does not belong to `teamId`.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |

---

#### `GET /teams/:teamId/payments`

Lists payments for the team. By default returns all non-voided payments; use query parameters to narrow results.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Query Parameters (all optional):**

| Name | Type | Description |
|---|---|---|
| `memberId` | `TeamMemberId` (string) | Filter to payments whose assignment belongs to this member |
| `feeId` | `FeeId` (string) | Filter to payments whose assignment belongs to this fee |
| `from` | `DateTime` (ISO 8601) | Include only payments with `paidAt ≥ from` |
| `to` | `DateTime` (ISO 8601) | Include only payments with `paidAt ≤ to` |
| `includeVoided` | `'true' \| 'false'` | When `'true'`, include voided payments (default: `'false'`) |

**Response:** `200 OK` — `PaymentView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |

---

#### `POST /teams/:teamId/fees/:feeId/assignments/:assignmentId/payments`

Records a payment against an assignment.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:record_payments`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `feeId` | `FeeId` (string) | Fee ID |
| `assignmentId` | `FeeAssignmentId` (string) | Assignment ID |

**Request Body:** `RecordPaymentRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `amountMinor` | `integer ≥ 0` | Yes | Amount paid in minor units |
| `method` | `'cash' \| 'bank_transfer'` | Yes | Payment method |
| `paidAt` | `DateTime` | Yes | When the payment was made |
| `note` | `string \| null` | No | Optional note |

**Response:** `201 Created` — `PaymentView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:record_payments` permission |
| `FeeNotFound` | 404 | Fee does not exist |
| `AssignmentNotFound` | 404 | Assignment does not exist |
| `FeeArchived` | 409 | Fee is archived |
| `InvalidAmount` | 400 | Amount is zero or negative |

---

#### `DELETE /teams/:teamId/payments/:paymentId`

Voids a payment. The payment record is preserved but marked as voided; the assignment's `paidMinor` is recomputed automatically by the database trigger.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:record_payments`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `paymentId` | `PaymentId` (string) | Payment ID |

**Request Body:** `VoidPaymentRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `reason` | `string (non-empty)` | Yes | Reason for voiding |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:record_payments` permission |
| `PaymentNotFound` | 404 | Payment does not exist |

---

#### `GET /teams/:teamId/finance/overview`

Returns per-member finance summary rows for the team overview page.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `FinanceOverviewMemberRow[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |

---

#### `GET /teams/:teamId/finance/my-status`

Returns the invoking member's own fee assignment status grouped by currency.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** membership in the team (bearer token must belong to a team member)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `MyFinanceStatus[]` (one element per currency)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Caller is not a member of this team |

---

#### `GET /teams/:teamId/finance/my-payments`

Returns the invoking member's individual payment records, optionally filtered to a specific fee.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** membership in the team (bearer token must belong to a team member)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `feeId` | `FeeId` (string) | No | When provided, only payments for that fee are returned |

**Response:** `200 OK` — `PaymentView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Caller is not a member of this team |

---

#### `GET /teams/:teamId/finance/payer-group`

Returns a member's linked-payer group: who pays for them, and whom they pay for (depth 1).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** membership for your own group; `finance:view` or `member:edit` for another member of the team

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` (string) | No | Absent = the caller |

**Response:** `200 OK` — `PayerGroupView` `{ payer: { memberId, name } \| null, paysFor: Array<{ memberId, name }> }`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Not a member, missing permission, or the member is in another team |

---

#### `PUT /teams/:teamId/members/:memberId/payer`

Sets or clears who pays this member's fees. A payment with the payer's variable symbol then settles the payer's and every linked member's fees, oldest due first; overpayment becomes the payer's credit.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:manage_fees`

**Request Body:** `{ payerMemberId: TeamMemberId \| null }` — `null` clears the link.

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:manage_fees` |
| `FinanceMemberNotFound` | 404 | Member is inactive or not in this team |
| `InvalidPayer` | 409 | `reason`: `self`, `payer_not_found` (missing, inactive or other team), `payer_has_payer`, `member_is_payer` |

---

#### `POST /teams/:teamId/members/:memberId/settlements`

Settles a member's outstanding fees in one action ("settle-all"): applies existing credit first, then the submitted payment amount, oldest `effectiveDueAt` first (see `SettlementPlan.planSettlement`, shared between this endpoint and the client's settlement preview). Any amount left over after every outstanding fee in the currency is covered becomes credit. Submitting `amountMinor: 0` against a member with `expectedOutstandingMinor: 0` is how "pay in advance" happens — the whole submitted amount becomes credit with no fees to apply it to.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:record_payments` (a settlement writes `payments` rows, same trust boundary as recording a single payment)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member being settled |

**Request Body:** `CreateSettlementRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `currency` | `string (3 chars)` | Yes | ISO 4217 currency code |
| `amountMinor` | `integer ≥ 0` | Yes | New payment amount; `0` is legal (pure credit application, or a no-op) |
| `method` | `'cash' \| 'bank_transfer'` | Yes | Method for the new payment; ignored when `amountMinor` is `0`; never `'credit'` |
| `paidAt` | `DateTime` | Yes | When the payment was made |
| `note` | `string \| null` | No | Optional note |
| `expectedOutstandingMinor` | `integer ≥ 0` | Yes | The client's last-known outstanding total, for optimistic-concurrency detection |

**Response:** `201 Created` — `SettlementResult`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:record_payments` permission |
| `FinanceMemberNotFound` | 404 | Member does not exist, or does not belong to this team |
| `SettlementStale` | 409 | The member's actual outstanding total (returned as `outstandingMinor`) no longer matches `expectedOutstandingMinor` — the client's view is stale (e.g. another payment landed since it last loaded) |
| `InsufficientCredit` | 409 | Concurrent request already spent the credit this settlement was about to apply |

---

#### `GET /teams/:teamId/members/:memberId/credits/deposits`

Lists a member's credit deposit history (top-ups) in one currency, for the credit popover.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:view`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member to list deposits for |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `currency` | `string (3 chars)` | Yes | ISO 4217 currency code — required, not optional: the popover is titled per currency, so filtering happens server-side |
| `includeVoided` | `boolean` | No | Include voided deposits; defaults to `false` |

**Response:** `200 OK` — `MemberCreditDepositView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:view` permission |

Note: if `memberId` does not resolve to a member of this team, the response is an empty array rather than a 404 — same non-leaking pattern as `listMemberAssignments`.

---

#### `DELETE /teams/:teamId/members/:memberId/credits/deposits/:depositId`

Voids a credit deposit, reversing its amount out of the member's credit balance. Refused if the balance has already dropped below the deposit's own amount (the money it represents was already spent, and deposits are fungible — there is no way to tell which deposit funded which later application).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `finance:record_payments`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member the deposit belongs to |
| `depositId` | `MemberCreditDepositId` (string) | Deposit to void |

**Request Body:** `VoidCreditDepositRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `reason` | `string (non-empty)` | Yes | Reason for voiding |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `FinanceForbidden` | 403 | Missing `finance:record_payments` permission |
| `CreditDepositNotFound` | 404 | Deposit does not exist, does not belong to this team, or is already voided |
| `CreditDepositSpent` | 409 | The deposit's amount has already been spent (balance is below the deposit amount) — void the payments that spent it first |

---

### 24. Version

**Source:** `packages/domain/src/api/VersionApi.ts`
**Prefix:** `/version`

The Version group exposes the running versions of the server and the Discord bot. It is intentionally unauthenticated so health dashboards and the web frontend can query it without a session.

---

#### `GET /api/version`

Returns the currently running server version and the most recently reported bot version.

**Auth:** None (unauthenticated endpoint)

**Response:** `200 OK` — `VersionInfo`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `server` | `string` | No | Server application version string. Read from the `APP_VERSION` env var when set (stamped into the image at build time from the release tag, MajNet ADR 0020); falls back to `package.json#version` for local/dev runs where the env var is unset. |
| `bot` | `string` | No | Bot application version string as last reported by the bot via `BotInfo/ReportBotInfo` RPC; `"unknown"` if the bot has not yet reported |

**Errors:** None — the endpoint always returns 200.

---

### 25. Expenses

**Source:** `packages/domain/src/api/ExpenseApi.ts`
**Prefix:** `/teams/:teamId`

The Expenses group lets authorised members record and manage team expenditures. Expenses are categorised as one of: `fields`, `equipment`, `travel`, `tournaments`, or `other`. Read operations require `finance:view`; write operations (create, update, delete) require `finance:manage_fees` — no new permission literal was introduced. The `balanceSummary` endpoint returns a per-currency breakdown that aggregates both fee income and expenses to produce a net figure.

#### Shared types

`ExpenseView` — a single expense record.

| Field | Type | Nullable | Description |
|---|---|---|---|
| `expenseId` | `ExpenseId` (string) | No | Expense ID |
| `teamId` | `TeamId` (string) | No | Owning team |
| `amountMinor` | `integer > 0` | No | Amount in minor currency units |
| `currency` | `string (CHAR 3)` | No | ISO 4217 currency code |
| `spentAt` | `DateTime` | No | When the expense was incurred |
| `category` | `'fields' \| 'equipment' \| 'travel' \| 'tournaments' \| 'other'` | No | Expense category |
| `description` | `string (max 500 chars)` | No | Free-text description |
| `createdByUserId` | `UserId` (string) | No | User who created the record |
| `createdByName` | `string \| null` | Yes | Display name of the creator |
| `updatedByUserId` | `UserId` (string) | No | User who last modified the record |
| `updatedByName` | `string \| null` | Yes | Display name of the last modifier |
| `createdAt` | `DateTime` | No | Row creation timestamp |
| `updatedAt` | `DateTime` | No | Row update timestamp |

`BalanceSummary` — aggregated income vs. expenses for a team and optional date range.

| Field | Type | Nullable | Description |
|---|---|---|---|
| `currency` | `string (CHAR 3)` | No | ISO 4217 currency code |
| `incomeMinor` | `integer ≥ 0` | No | Total payments received in this currency |
| `expensesMinor` | `integer ≥ 0` | No | Total expenses recorded in this currency |
| `netMinor` | `integer` | No | `incomeMinor − expensesMinor` (may be negative) |

---

#### `GET /teams/:teamId/expenses`

Lists all expenses for the team.

**Auth:** Bearer token required

**Required Permission:** `finance:view`

**Query Parameters:**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `category` | `ExpenseCategory` | No | Filter by category |
| `from` | `DateTime` | No | Include only expenses on or after this date |
| `to` | `DateTime` | No | Include only expenses before or on this date |

**Response:** `200 OK` — `ExpenseView[]`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:view` permission |

---

#### `GET /teams/:teamId/expenses/:expenseId`

Returns a single expense.

**Auth:** Bearer token required

**Required Permission:** `finance:view`

**Path Parameters:**

| Parameter | Type | Description |
|---|---|---|
| `expenseId` | `ExpenseId` (string) | Expense ID |

**Response:** `200 OK` — `ExpenseView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:view` permission |
| `ExpenseNotFound` | 404 | Expense does not exist or belongs to a different team |

---

#### `POST /teams/:teamId/expenses`

Creates a new expense.

**Auth:** Bearer token required

**Required Permission:** `finance:manage_fees`

**Request Body:** `CreateExpenseRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `amountMinor` | `integer > 0` | Yes | Amount in minor currency units |
| `currency` | `string (CHAR 3)` | Yes | ISO 4217 currency code |
| `spentAt` | `DateTime` | Yes | When the expense was incurred |
| `category` | `ExpenseCategory` | Yes | One of `fields`, `equipment`, `travel`, `tournaments`, `other` |
| `description` | `string (max 500 chars)` | Yes | Free-text description |

**Response:** `201 Created` — `ExpenseView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:manage_fees` permission |
| `InvalidExpenseAmount` | 400 | `amountMinor` is zero or negative |

---

#### `PATCH /teams/:teamId/expenses/:expenseId`

Partially updates an existing expense. All body fields are optional; omitted fields are left unchanged. If `currency` is supplied, `amountMinor` must also be supplied.

**Auth:** Bearer token required

**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Parameter | Type | Description |
|---|---|---|
| `expenseId` | `ExpenseId` (string) | Expense ID |

**Request Body:** `UpdateExpenseRequest` (all fields optional)

| Field | Type | Description |
|---|---|---|
| `amountMinor` | `integer > 0` | New amount in minor currency units |
| `currency` | `string (CHAR 3)` | New ISO 4217 currency code |
| `spentAt` | `DateTime` | New expense date |
| `category` | `ExpenseCategory` | New category |
| `description` | `string (max 500 chars)` | New description |

**Response:** `200 OK` — `ExpenseView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:manage_fees` permission |
| `ExpenseNotFound` | 404 | Expense does not exist or belongs to a different team |
| `InvalidExpenseAmount` | 400 | `amountMinor` is zero or negative, or `currency` supplied without `amountMinor` |

---

#### `DELETE /teams/:teamId/expenses/:expenseId`

Permanently deletes an expense. The deletion is recorded in `expense_history` via a Postgres trigger before the row is removed.

**Auth:** Bearer token required

**Required Permission:** `finance:manage_fees`

**Path Parameters:**

| Parameter | Type | Description |
|---|---|---|
| `expenseId` | `ExpenseId` (string) | Expense ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:manage_fees` permission |
| `ExpenseNotFound` | 404 | Expense does not exist or belongs to a different team |

---

#### `GET /teams/:teamId/finances/balance-summary`

Returns a per-currency breakdown of total income (fee payments) versus total expenses and the resulting net balance. Accepts an optional date range to scope both sides of the summary.

**Auth:** Bearer token required

**Required Permission:** `finance:view`

**Query Parameters:**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `from` | `DateTime` | No | Include only records on or after this date |
| `to` | `DateTime` | No | Include only records before or on this date |

**Response:** `200 OK` — `BalanceSummary[]` (one element per currency)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ExpenseForbidden` | 403 | Missing `finance:view` permission |

---

### 26. Team Onboarding

**Source:** `packages/domain/src/api/OnboardingApi.ts`
**Prefix:** `/auth`

Provides the global-admin token-management surface and the public captain-facing onboarding wizard. Token creation, listing, and revocation require the caller to be a global admin (`isGlobalAdmin = true`). The preview endpoint is unauthenticated (the plaintext token in the URL acts as the credential). Completing onboarding requires the captain to be authenticated via Discord OAuth.

---

#### `POST /auth/onboarding/tokens`

Creates a new single-use onboarding token.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Request Body:** `CreateOnboardingTokenRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `proposedName` | `string` | Yes | 1–100 characters | Suggested name for the team (captain can change it) |
| `boundDiscordId` | `string` | Yes | Valid Discord snowflake | Discord user ID of the captain who may use this link |
| `ttl` | `"24h" \| "72h" \| "7d"` | Yes | One of three string values | Token expiry window |

**Response:** `201 Created` — `CreateOnboardingTokenResponse`

| Field | Type | Description |
|---|---|---|
| `plaintextToken` | `string` | The raw token value embedded in the onboarding URL (shown only once) |
| `onboardingUrl` | `string` | The full one-time URL to send to the captain |
| `expiresAt` | `string` (ISO 8601) | When the token expires |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |
| `OnboardingForbidden` | 403 | Caller is not a global admin |

---

#### `GET /auth/onboarding/tokens`

Lists all onboarding tokens with their current status.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Response:** `200 OK` — `OnboardingTokenListItem[]`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `TeamOnboardingTokenId` (string) | No | Token record ID (UUID) |
| `proposedName` | `string` | No | Proposed team name set at creation |
| `boundDiscordId` | `string` | No | Discord user ID the token is bound to |
| `status` | `'active' \| 'consumed' \| 'expired' \| 'revoked'` | No | Current lifecycle state (derived at query time) |
| `createdAt` | `string` (ISO 8601) | No | When the token was created |
| `expiresAt` | `string` (ISO 8601) | No | When the token expires |
| `consumedAt` | `string \| null` | Yes | When the captain completed onboarding (null if not yet used) |
| `consumedBy` | `UserId \| null` | Yes | User ID of the captain who consumed the token |
| `resultingTeamId` | `TeamId \| null` | Yes | ID of the team created from this token |
| `createdByUsername` | `string` | No | Discord username of the global admin who minted the token |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |
| `OnboardingForbidden` | 403 | Caller is not a global admin |

---

#### `DELETE /auth/onboarding/tokens/:tokenId`

Revokes an active onboarding token.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `tokenId` | `TeamOnboardingTokenId` (string) | UUID of the token record to revoke |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |
| `OnboardingForbidden` | 403 | Caller is not a global admin |
| `OnboardingTokenNotFound` | 404 | Token does not exist |

---

#### `GET /auth/onboarding/tokens/:plaintextToken/preview`

Validates a token and returns its public metadata. Used by the onboarding wizard to display the proposed team name and check validity before the captain authenticates.

**Auth:** None

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `plaintextToken` | `string` | The raw token value from the onboarding URL |

**Response:** `200 OK` — `OnboardingTokenPreview`

| Field | Type | Description |
|---|---|---|
| `proposedName` | `string` | Proposed team name |
| `boundDiscordId` | `string` | Discord user ID the token is bound to |
| `expiresAt` | `string` (ISO 8601) | When the token expires |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `OnboardingTokenNotFound` | 404 | Token does not exist |
| `OnboardingTokenExpired` | 410 | Token TTL has elapsed |
| `OnboardingTokenRevoked` | 410 | Token was revoked by a global admin |
| `OnboardingTokenAlreadyConsumed` | 409 | Token was already used to complete onboarding |

---

#### `POST /auth/onboarding/tokens/:plaintextToken/complete`

Completes the onboarding wizard. Creates the team inside a transaction alongside built-in roles and the captain's membership, then marks the token consumed atomically. The calling user's Discord ID must match `boundDiscordId`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `plaintextToken` | `string` | The raw token value from the onboarding URL |

**Request Body:** `CompleteOnboardingRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `name` | `string` | Yes | 1–100 characters | Team name |
| `description` | `string \| null` | No | — | Team description |
| `sport` | `string \| null` | No | — | Sport |
| `logoUrl` | `string \| null` | No | Max 2048 characters; public `https://` only (SSRF-guarded) | Logo URL |
| `guildId` | `Snowflake` (string) | Yes | Valid Discord snowflake | Discord guild to link |
| `welcomeChannelId` | `Snowflake \| null` | No | — | Welcome channel ID |
| `systemLogChannelId` | `Snowflake \| null` | No | — | System log channel ID |
| `onboardingLocale` | `"en" \| "cs"` | Yes | — | Default locale for automated messages on this server |

**Response:** `201 Created` — `UserTeam` (see `GET /auth/me/teams` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `Unauthorized` | 401 | No valid session |
| `OnboardingTokenNotFound` | 404 | Token does not exist |
| `OnboardingTokenExpired` | 410 | Token has expired |
| `OnboardingTokenAlreadyConsumed` | 409 | Token was already consumed |
| `OnboardingTokenRevoked` | 410 | Token was revoked |
| `OnboardingWrongCaptain` | 403 | Authenticated user's Discord ID does not match `boundDiscordId` |
| `OnboardingGuildAlreadyClaimed` | 409 | The selected Discord guild is already linked to another team |

---

### 27. Weekly Challenge

**Source:** `packages/domain/src/api/WeeklyChallengeApi.ts`

Manages weekly challenges for a team. Captains create, edit, and delete challenges. Any team member can mark or unmark their own completion for the current week. The list endpoint returns the last 12 weeks of challenges together with a completion grid for all members.

---

#### `GET /teams/:teamId/weekly-challenges`

Returns the weekly challenge list with per-member completion data.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Query Parameters:**

| Name | Type | Required | Description |
|---|---|---|---|
| `limit` | `integer` | No | Maximum number of challenges to return (defaults to 12) |

**Response:** `200 OK` — `WeeklyChallengeListResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `team.id` | `TeamId` | No | Team ID |
| `team.timezone` | `string` | No | Team timezone (IANA name, e.g. `Europe/Prague`) — used by the UI to determine the current week |
| `canCreate` | `boolean` | No | Whether the authenticated user may create challenges (`team:manage` permission) |
| `currentMemberId` | `TeamMemberId \| null` | Yes | The authenticated user's team member ID; `null` when the user is not an active member |
| `challenges` | `WeeklyChallengeView[]` | No | List of challenges, newest week first |

Each `WeeklyChallengeView`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `challenge.id` | `WeeklyChallengeId` (string) | No | Challenge ID |
| `challenge.team_id` | `TeamId` | No | Team ID |
| `challenge.week_start_date` | `string` (ISO 8601 date) | No | Monday date for the challenge's week |
| `challenge.kind` | `"throwing" \| "sport"` | No | Challenge kind |
| `challenge.title` | `string` | No | Challenge title (max 120 characters) |
| `challenge.description` | `string \| null` | Yes | Optional description (max 2000 characters) |
| `challenge.created_by` | `TeamMemberId` | No | Member who created the challenge |
| `challenge.created_at` | `string` (ISO 8601) | No | Creation timestamp |
| `challenge.updated_at` | `string` (ISO 8601) | No | Last update timestamp |
| `completedMemberIds` | `TeamMemberId[]` | No | IDs of members who have marked this challenge complete for its week |
| `isActive` | `boolean` | No | Whether the challenge's week is the current week (determined using the team's timezone) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/weekly-challenges`

Creates a new weekly challenge.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateWeeklyChallengeRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `weekStart` | `string` (ISO 8601 date) | Yes | Must be a Monday; not more than one week in the past or more than one week in the future | Start date of the challenge's week |
| `kind` | `"throwing" \| "sport"` | Yes | One of the enum values | Challenge kind |
| `title` | `string` | Yes | 1–120 characters | Challenge title |
| `description` | `string \| null` | Yes | Max 2000 characters; null for no description | Optional description |

**Response:** `201 Created` — `WeeklyChallenge`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Missing `team:manage` permission |
| `WeeklyChallengeAlreadyExistsForWeek` | 409 | A challenge already exists for the given `weekStart` |
| `WeeklyChallengeWeekOutOfRange` | 422 | `weekStart` is more than one week in the past or future, or is not a Monday |

---

#### `PATCH /teams/:teamId/weekly-challenges/:challengeId`

Updates the title and/or description of a weekly challenge.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `challengeId` | `WeeklyChallengeId` (string) | Challenge ID |

**Request Body:** `UpdateWeeklyChallengeRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `title` | `string` | Yes | 1–120 characters | New challenge title |
| `description` | `string \| null` | Yes | Max 2000 characters; null clears the description | New description |

**Response:** `200 OK` — `WeeklyChallenge`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Missing `team:manage` permission |
| `WeeklyChallengeNotFound` | 404 | Challenge does not exist in this team |

---

#### `DELETE /teams/:teamId/weekly-challenges/:challengeId`

Deletes a weekly challenge and all its completion records.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `challengeId` | `WeeklyChallengeId` (string) | Challenge ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Missing `team:manage` permission |
| `WeeklyChallengeNotFound` | 404 | Challenge does not exist in this team |

---

#### `POST /teams/:teamId/weekly-challenges/:challengeId/complete`

Marks the authenticated member's completion of a challenge for its week.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `challengeId` | `WeeklyChallengeId` (string) | Challenge ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Not a member of this team |
| `WeeklyChallengeNotFound` | 404 | Challenge does not exist in this team |
| `WeeklyChallengeNotActive` | 409 | The challenge's week is not the current week |

---

#### `DELETE /teams/:teamId/weekly-challenges/:challengeId/complete`

Removes the authenticated member's completion mark for a challenge.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `challengeId` | `WeeklyChallengeId` (string) | Challenge ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `WeeklyChallengeForbidden` | 403 | Not a member of this team |
| `WeeklyChallengeNotFound` | 404 | Challenge does not exist in this team |
| `WeeklyChallengeNotActive` | 409 | The challenge's week is not the current week |

---

### 28. Dashboard Layout

**Source:** `packages/domain/src/api/DashboardLayoutApi.ts`

Manages the per-user, per-team widget layout for the team dashboard. Each user has an independent layout per team. If no row is stored, the server returns the default layout (all four widgets visible in canonical order).

---

#### `GET /teams/:teamId/dashboard-layout`

Returns the authenticated user's current dashboard widget layout for the team.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `DashboardLayout`

| Field | Type | Description |
|---|---|---|
| `widgets` | `DashboardWidget[]` | Ordered list of dashboard widgets with visibility flags |

`DashboardWidget`:

| Field | Type | Description |
|---|---|---|
| `id` | `'stats' \| 'upcomingEvents' \| 'activity' \| 'teamManagement'` | Widget identifier |
| `visible` | `boolean` | Whether the widget is shown on the dashboard |

**Normalization:** The server normalises the stored value on read — it deduplicates, drops unknown widget IDs, and appends any missing canonical widgets as visible. This means the response is always the complete set of four widgets in a stable order even if the stored payload was created by an older client.

**Default:** When no layout row exists for the user/team pair, all four widgets are returned as visible in canonical order (`stats`, `upcomingEvents`, `activity`, `teamManagement`).

**Errors:**

| Tag | Status | When |
|---|---|---|
| `DashboardLayoutForbidden` | 403 | Not a member of this team |

---

#### `PUT /teams/:teamId/dashboard-layout`

Saves the authenticated user's dashboard widget layout for the team.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpdateDashboardLayoutPayload`

| Field | Type | Required | Description |
|---|---|---|---|
| `widgets` | `DashboardWidget[]` | Yes | New widget order and visibility state |

**Response:** `200 OK` — `DashboardLayout` (same shape as `GET`; server returns the normalised result after saving)

**Normalization:** The server applies the same normalization as `GET` before persisting — unknown IDs are dropped, duplicates are removed, and missing widgets are appended as visible.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `DashboardLayoutForbidden` | 403 | Not a member of this team |

---

### 29. Channel

**Source:** `packages/domain/src/api/ChannelApi.ts`

Manages Discord text channels for a team. The channel list merges two sources: Sideline-managed channels (`managed = true`, `team_channels` rows) and any other Discord channels already present in the guild (`managed = false`, from the `discord_channels` mirror), grouped by their Discord category. Creating, renaming, and access management only apply to managed channels; archiving is available for all channels. All write endpoints require the `group:manage` permission.

---

#### `GET /teams/:teamId/channels`

Lists all channels for a team — both managed (Sideline-created) and unmanaged (synced from Discord). Available to any team member; the `canManage` flag indicates whether the caller can mutate channels.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `ChannelListResponse`

| Field | Type | Description |
|---|---|---|
| `canManage` | `boolean` | Whether the authenticated user has `group:manage` |
| `guildLinked` | `boolean` | Whether the team's Discord guild is currently linked to the bot |
| `archiveCategoryId` | `Snowflake \| null` | The team's configured Discord archive category ID (`team_settings.discord_archive_category_id`); `null` when not set |
| `channelFormat` | `string` | The team's current `discordChannelFormat` template string (e.g. `{emoji}│{name}`). Clients can use this to preview how a channel name will appear in Discord. |
| `channels` | `ChannelInfo[]` | All channels — active managed, archived managed, and Discord-only channels |

`ChannelInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `discordChannelId` | `Snowflake \| null` | Yes | Discord channel snowflake; `null` for managed channels not yet provisioned by the bot |
| `teamChannelId` | `TeamChannelId \| null` | Yes | Sideline channel ID; `null` for Discord-only (unmanaged) channels |
| `name` | `string` | No | Logical channel name (clean, without emoji or format prefix). The Discord channel name is composed from this plus `emoji` via the team format template. |
| `emoji` | `string \| null` | Yes | Optional emoji stored alongside the logical name; `null` for channels without an emoji or for Discord-only channels |
| `category` | `string \| null` | Yes | Category label — for managed channels this is the Sideline-side category; for Discord channels this is the parent Discord category name |
| `managed` | `boolean` | No | `true` for Sideline-created channels; `false` for Discord-only channels shown for visibility |
| `type` | `number` | No | Discord channel type integer (e.g. `0` = text channel, `4` = category) |
| `archived` | `boolean` | No | Whether the channel is archived; channels under the team's archive category are shown as archived |
| `accessCount` | `number` | No | Number of group access grants (always `0` for unmanaged channels) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/channels`

Creates a new managed channel. Emits a `channel_created` / `managed` sync event; the bot creates the Discord channel and writes back the snowflake.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateChannelRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | Non-empty logical channel name (must be unique among active channels for this team). The actual Discord channel name is composed server-side from this name and the team's `discordChannelFormat` template (via `applyDiscordFormat`). |
| `emoji` | `string \| null` | Yes | Optional emoji used to compose the Discord channel name via the format template; stored separately from the logical name (null for none) |
| `category` | `string \| null` | Yes | Sideline-side category label (null for no category) |

**Response:** `201 Created` — `ChannelDetail`

`ChannelDetail` extends `ChannelInfo` (all fields above, including `emoji`) with:

| Field | Type | Description |
|---|---|---|
| `grants` | `ChannelAccessGrantDetail[]` | Current access grants (always empty for unmanaged channels) |

`ChannelAccessGrantDetail`:

| Field | Type | Description |
|---|---|---|
| `groupId` | `GroupId` | Group ID |
| `accessLevel` | `'VIEW' \| 'EDIT' \| 'ADMIN'` | Access tier |
| `roleResolvable` | `boolean` | Whether the group currently has a Discord role that the bot can apply the permission overwrite to. `false` means the grant is saved but will not be synced to Discord until the group is provisioned with a Discord role. The grant self-heals automatically once the role exists. |

> **Note:** The input type used when writing grants (`POST/PATCH` endpoints that accept a grants array) remains `ChannelAccessGrant` — it has only `groupId` and `accessLevel`. `roleResolvable` is a read-only computed field present only in `ChannelAccessGrantDetail` (on `ChannelDetail` responses).

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNameAlreadyTaken` | 409 | Active channel with this name already exists |

---

#### `GET /teams/:teamId/channels/:channelId`

Returns full details for a single managed channel, including all access grants.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `channelId` | `TeamChannelId` (string) | Channel ID |

**Response:** `200 OK` — `ChannelDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | Channel does not exist or belongs to a different team |

---

#### `PATCH /teams/:teamId/channels/:channelId/name`

Renames a managed channel (Sideline read-model only; no Discord sync in v1 — a bot-side rename handler is planned but not yet implemented).

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `channelId` | `TeamChannelId` (string) | Channel ID |

**Request Body:** `RenameChannelRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | New non-empty channel name |

**Response:** `200 OK` — `ChannelDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | Channel does not exist or belongs to a different team |
| `ChannelNameAlreadyTaken` | 409 | Active channel with this name already exists |

---

#### `POST /teams/:teamId/channels/:channelId/archive`

Archives a managed channel. Sets `archived = true`; emits a `channel_archived` / `managed` sync event. If an archive category is configured in team settings the bot moves the Discord channel there; otherwise the bot deletes the Discord channel (delete-fallback). The `discord_channel_id` is **preserved** on the Sideline record after archiving — this allows the restore endpoint to re-activate the channel without reprovisioning it.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `channelId` | `TeamChannelId` (string) | Channel ID |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | Channel does not exist or belongs to a different team |

---

#### `POST /teams/:teamId/discord-channels/:discordChannelId/archive`

Archives any Discord channel that belongs to this team's guild — not just Sideline-managed ones. Requires the team's archive category to be configured in team settings. Emits a `channel_archived` / `discord` sync event; the bot moves the channel to the archive category. Unlike the managed-channel archive, there is no delete-fallback — the bot will never delete a Discord-native channel.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `discordChannelId` | `Snowflake` (string) | Discord channel snowflake |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | The Discord channel is not found in this team's guild |
| `ArchiveCategoryNotConfigured` | 409 | `team_settings.discord_archive_category_id` is not set |
| `ChannelNotArchivable` | 409 | The channel is already in the archive category or is itself a category channel |

---

#### `POST /teams/:teamId/discord-channels/:discordChannelId/adopt`

Adopts a previously-unmanaged Discord channel into Sideline management. Creates a `team_channels` row for the channel and emits a `channel_updated` / `managed` sync event; the bot does a full permission-overwrite replace on the Discord channel, setting `@everyone deny ViewChannel` (wiping any existing overwrites), and then applies the group access grants via the existing `setAccess` pipeline. The operation is text-only (type `0`) and idempotent — calling it again on an already-managed channel returns the existing `ChannelDetail` without emitting a duplicate event.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `discordChannelId` | `Snowflake` (string) | Discord channel snowflake to adopt |

**Response:** `200 OK` — `ChannelDetail` (same shape as `POST /teams/:teamId/channels`; see above for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | The Discord channel is not found in this team's guild |
| `ChannelNotAdoptable` | 409 | The channel is not a text channel (type ≠ 0); categories, voice channels, and other types cannot be adopted |
| `ChannelAdoptionNameConflict` | 409 | An active managed channel with the same name already exists for this team |

---

#### `POST /teams/:teamId/discord-channels/bulk-archive`

Archives multiple Discord channels in a single call. Each channel is processed independently; failures for individual channels do not abort the remaining ones. Requires the team's archive category to be configured. Duplicate IDs in the payload are de-duped before processing.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `BulkArchiveDiscordChannelsRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `discordChannelIds` | `Snowflake[]` | Yes | IDs of the Discord channels to archive |

**Response:** `200 OK` — `ChannelBulkArchiveResult`

| Field | Type | Description |
|---|---|---|
| `archived` | `Snowflake[]` | IDs of channels successfully queued for archiving |
| `skipped` | `{ discordChannelId: Snowflake, reason: string }[]` | Channels skipped without error; see skip reasons below |
| `failed` | `{ discordChannelId: Snowflake }[]` | Channels that encountered an unexpected error during processing |

**Skip reasons:**

| Reason | When |
|---|---|
| `already_archived` | Channel is already in the archive category, or the managed row is already marked archived |
| `is_category` | Channel is a category (type 4) |
| `is_archive_category` | Channel is the configured archive category itself |
| `not_found` | Channel ID is not present in this guild's channel mirror |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ArchiveCategoryNotConfigured` | 409 | `team_settings.discord_archive_category_id` is not set |

---

#### `POST /teams/:teamId/discord-channels/:discordChannelId/restore`

Restores a single archived Discord channel — moves it out of the archive category back to uncategorized (`parent_id = null`). Emits a `channel_restored` / `discord` sync event (or `channel_restored` / `managed` for managed channels) that the bot handles by calling `updateChannel { parent_id: null }`. The `discord_channel_id` link on the managed-channel row is preserved through archive and restore, so this endpoint re-activates an already-linked channel without reprovisioning it.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `discordChannelId` | `Snowflake` (string) | Discord channel snowflake to restore |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | The Discord channel is not found in this team's guild |
| `ChannelNotRestorable` | 409 | The channel is not currently in the archive category (already active), is a category channel, or cannot be found |

---

#### `POST /teams/:teamId/discord-channels/bulk-restore`

Restores multiple archived Discord channels in a single call. Each channel is processed independently; failures for individual channels do not abort the remaining ones. Duplicate IDs in the payload are de-duped before processing.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `BulkArchiveDiscordChannelsRequest` (same shape as bulk-archive)

| Field | Type | Required | Description |
|---|---|---|---|
| `discordChannelIds` | `Snowflake[]` | Yes | IDs of the Discord channels to restore |

**Response:** `200 OK` — `ChannelBulkRestoreResult`

| Field | Type | Description |
|---|---|---|
| `restored` | `Snowflake[]` | IDs of channels successfully queued for restore |
| `skipped` | `{ discordChannelId: Snowflake, reason: string }[]` | Channels skipped without error; see skip reasons below |
| `failed` | `{ discordChannelId: Snowflake }[]` | Channels that encountered an unexpected error during processing |

**Skip reasons:**

| Reason | When |
|---|---|
| `already_active` | Channel is not in the archive category (already active) |
| `not_archived` | Channel row exists but is not marked archived |
| `is_category` | Channel is a category (type 4) |
| `not_found` | Channel ID is not present in this guild's channel mirror |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |

---

#### `PUT /teams/:teamId/channels/:channelId/access`

Replaces the complete set of access grants for a channel. Groups in the payload are upserted; groups absent from the payload have their grant revoked. Emits `member_added` / `managed` events for new or changed grants and `member_removed` / `managed` events for revoked grants; the bot translates these into Discord permission overwrites on the channel.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `group:manage`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `channelId` | `TeamChannelId` (string) | Channel ID |

**Request Body:** `SetChannelAccessRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `grants` | `ChannelAccessGrant[]` | Yes | Complete desired access list; empty array revokes all grants |

**Response:** `200 OK` — `ChannelDetail`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `ChannelForbidden` | 403 | Missing `group:manage` permission |
| `ChannelNotFound` | 404 | Channel does not exist or belongs to a different team |

---

### 30. Email Forwarding

**Source:** `packages/domain/src/api/EmailForwardingApi.ts`

Manages per-team email forwarding configuration, inbound email review, and attachment downloads.

**Inbound webhook (unauthenticated):**

`POST {API_PREFIX}/email/inbound/:token` — receives emails from external providers. Mounted under `API_PREFIX` (empty in local dev → `/email/inbound/:token`; `/api/email/inbound/:token` behind the reverse proxy in preview/production, which only forwards `/api/*` to the server). The web UI builds this URL from `SERVER_URL`, which already includes the prefix. Authenticated by a per-team `inbound_token` (path parameter) and a global HMAC-SHA-256 signature (`X-Signature` header; secret = `EMAIL_WEBHOOK_SIGNING_SECRET`). Returns `202 Accepted` on success. Size limits: 36 MB total body, 10 MB per attachment, 25 MB total attachments. If `monitored_addresses` is configured, it is an allow-list of permitted senders — emails whose `from` does not match one of the addresses are silently dropped (`200 OK`). It is a raw route, not part of the authenticated API group.

---

#### `GET /teams/:teamId/email-forwarding`

Returns the team's current email forwarding configuration.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Response:** `200 OK` — `EmailForwardingConfigView`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` | No | Team ID |
| `enabled` | `boolean` | No | Whether email forwarding is active |
| `targetChannelId` | `Snowflake` | No | Discord channel where approved/rejected emails are posted |
| `coachChannelId` | `Snowflake` | No | Discord channel where approval requests are posted |
| `monitoredAddresses` | `string[]` | No | List of email addresses to accept; empty means accept all |
| `imapEnabled` | `boolean` | No | Whether IMAP polling is active for this team |
| `imapHost` | `string \| null` | Yes | IMAP server hostname |
| `imapPort` | `integer \| null` | Yes | IMAP server port |
| `imapUsername` | `string \| null` | Yes | IMAP account username |
| `imapUseTls` | `boolean` | No | Whether TLS is used for the IMAP connection (default `true`) |
| `imapFolder` | `string \| null` | Yes | IMAP folder/mailbox to poll (default `INBOX` when null) |
| `imapSecretSet` | `boolean` | No | Whether an encrypted IMAP app-password is stored; the actual secret is never returned |
| `imapLastSeenUid` | `integer \| null` | Yes | Highest IMAP UID successfully processed; null if not yet polled |
| `imapLastSyncedAt` | `string \| null` (ISO 8601) | Yes | Timestamp of the most recent successful poll; null if not yet polled |
| `createdAt` | `string` (ISO 8601) | No | Row creation timestamp |
| `updatedAt` | `string` (ISO 8601) | No | Last update timestamp |

**Notes:** `inbound_token` and `imap_secret_encrypted` are intentionally omitted from this view. The token is only returned by the regenerate-token endpoint; the IMAP secret is write-only.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |

---

#### `PUT /teams/:teamId/email-forwarding`

Creates or updates the email forwarding configuration for a team.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Request Body:** `UpsertEmailForwardingConfigRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `enabled` | `boolean` | Yes | Enable or disable forwarding |
| `target_channel_id` | `Snowflake` | Yes | Channel where approved/rejected emails are posted |
| `coach_channel_id` | `Snowflake` | Yes | Channel where approval-request embeds are posted |
| `monitored_addresses` | `string[]` | Yes | Addresses to accept; empty array accepts all |
| `imap_enabled` | `boolean` | Yes | Enable or disable IMAP polling |
| `imap_host` | `string \| null` | Yes | IMAP server hostname; null clears the field |
| `imap_port` | `integer \| null` | Yes | IMAP server port; null clears the field |
| `imap_username` | `string \| null` | Yes | IMAP account username; null clears the field |
| `imap_use_tls` | `boolean` | Yes | Whether to use TLS (recommended) |
| `imap_folder` | `string \| null` | Yes | IMAP folder to poll; null falls back to `INBOX` |
| `imap_secret` | `string` | No | Write-only IMAP app-password. When omitted, the existing encrypted secret is preserved. When provided, the value is encrypted with AES-256-GCM (`EMAIL_IMAP_ENCRYPTION_KEY`) before storage; the plaintext is never persisted. Requires `EMAIL_IMAP_ENCRYPTION_KEY` to be set on the server — if it is missing, the request fails with a 500 logic error. |

**Response:** `200 OK` — `EmailForwardingConfigView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |

---

#### `POST /teams/:teamId/email-forwarding/regenerate-token`

Generates a new `inbound_token` for the team's webhook URL. The previous token is immediately invalidated.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Response:** `200 OK` — `RegenerateTokenResponse`

| Field | Type | Description |
|---|---|---|
| `inbound_token` | `string` | New inbound token; this is the only response that includes the token value |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |
| `EmailMessageNotFound` | 404 | No config row exists for this team yet (call `PUT` first) |

---

#### `GET /teams/:teamId/emails/:emailId`

Returns the full detail of a received email, including attachment metadata.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** Team membership (any role)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `emailId` | `EmailMessageId` (string) | Email ID |

**Response:** `200 OK` — `EmailDetailView`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `emailId` | `EmailMessageId` | No | Email ID |
| `teamId` | `TeamId` | No | Team ID |
| `status` | `EmailStatus` | No | Processing status (see below) |
| `fromAddress` | `string` | No | Sender address |
| `subject` | `string` | No | Email subject |
| `body` | `string` | No | Plain-text email body |
| `summary` | `string \| null` | Yes | Detailed AI-generated or manually edited summary (max 8000 chars) |
| `shortSummary` | `string \| null` | Yes | Brief AI-generated or manually edited summary shown in Discord team-post embeds (max 2000 chars) |
| `receivedAt` | `string` (ISO 8601) | No | When the email was received |
| `approvedBy` | `string \| null` | Yes | Discord user snowflake of the member who approved |
| `rejectedBy` | `string \| null` | Yes | Discord user snowflake of the member who rejected |
| `postedChannelId` | `Snowflake \| null` | Yes | Channel where the email was posted |
| `attachments` | `EmailAttachmentMeta[]` | No | List of attachment metadata |

`EmailStatus` values: `received`, `summarizing`, `pending_approval`, `approved`, `rejected`, `posted_summary`, `posted_original`, `failed`.

`EmailAttachmentMeta` fields: `attachmentId`, `filename`, `contentType`, `sizeBytes`, `createdAt`.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member of this team |
| `EmailMessageNotFound` | 404 | Email does not exist or belongs to a different team |

---

#### `PUT /teams/:teamId/emails/:emailId/summary`

Updates the AI-generated summary text before approval.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Request Body:** `UpdateEmailSummaryRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `summary` | `string` | Yes | Max 8000 characters | New detailed summary text |
| `short_summary` | `string` | Yes | Max 2000 characters | New short summary text (shown in Discord team-post embeds) |

**Response:** `200 OK` — `EmailDetailView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |
| `EmailMessageNotFound` | 404 | Email does not exist or belongs to a different team |

---

#### `POST /teams/:teamId/emails/:emailId/approve`

Approves an email: posts the AI summary to the target channel.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Response:** `200 OK` — `EmailActionResult`

| Field | Type | Description |
|---|---|---|
| `outcome` | `"approved" \| "rejected" \| "already_handled"` | Result of the action |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |
| `EmailMessageNotFound` | 404 | Email does not exist or belongs to a different team |
| `EmailNotPending` | 409 | Email is not in `pending_approval` status |

---

#### `POST /teams/:teamId/emails/:emailId/reject`

Rejects an email: posts the original body to the target channel instead of the summary.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `team:manage`

**Response:** `200 OK` — `EmailActionResult`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member, or missing `team:manage` permission |
| `EmailMessageNotFound` | 404 | Email does not exist or belongs to a different team |
| `EmailNotPending` | 409 | Email is not in `pending_approval` status |

---

#### `GET /teams/:teamId/emails/:emailId/attachments/:attachmentId`

Downloads an attachment file. Returns the raw file bytes with `Content-Type`, `Content-Disposition: attachment`, and `Content-Length` headers.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** Team membership (any role)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `emailId` | `EmailMessageId` (string) | Email ID |
| `attachmentId` | `EmailAttachmentId` (string) | Attachment ID |

**Response:** `200 OK` — raw file bytes (content type set per attachment)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EmailForbidden` | 403 | Not a member of this team |
| `EmailMessageNotFound` | 404 | Email does not exist or belongs to a different team |
| `EmailAttachmentNotFound` | 404 | Attachment does not exist for this email |

---

### 31. Event Roster

**Source:** `packages/domain/src/api/EventRosterApi.ts`

Links a tournament event to a named roster and manages the attendance-approval workflow. A linked event–roster pair optionally runs an auto-approve flow (members who RSVP "yes" are added to the roster automatically) or a manual-approval flow (owners review each request via a dedicated Discord thread and from the roster detail page). Throughout this section, "yes" RSVP also includes a `"coming_later"` response — it counts as full attendance for this workflow the same as `"yes"`.

**Required Permission:** All write endpoints require `roster:manage`.

---

#### `GET /teams/:teamId/events/:eventId/roster`

Returns the current event–roster link, or `null` if no roster is linked.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `EventRosterLink | null`

`EventRosterLink`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `eventRosterId` | `EventRosterId` | No | Event–roster link ID |
| `eventId` | `EventId` | No | Event ID |
| `rosterId` | `RosterId` | No | Roster ID |
| `rosterName` | `string` | No | Roster display name |
| `autoApprove` | `boolean` | No | Whether new "yes" RSVPs are auto-approved onto the roster |
| `rsvpAnswers` | `("yes" \| "coming_later" \| "maybe")[]` | No | Non-empty set of RSVP answers that feed the roster (auto-approve, approval requests, backfill). Default `["yes", "coming_later"]` |
| `hasOwnerGroup` | `boolean` | No | Whether the event has an owner group (determines if the approval thread flow is available) |
| `memberCount` | `number` | No | Current member count on the linked roster |
| `backfillAdded` | `number \| null` | Yes | Number of members added during a backfill (present only on `PATCH` response when auto-approve was toggled ON) |
| `backfillCancelled` | `number \| null` | Yes | Number of pending requests cancelled during a backfill (present only on `PATCH` response when auto-approve was toggled ON) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Not a member, or missing required permission |
| `EventRosterEventNotFound` | 404 | Event does not exist |

---

#### `POST /teams/:teamId/events/:eventId/roster`

Links an existing roster to the event.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Request Body:** `LinkEventRosterRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `rosterId` | `RosterId` | Yes | ID of the roster to link |
| `autoApprove` | `boolean` | Yes | Whether to auto-approve "yes" RSVPs onto the roster |
| `rsvpAnswers` | `("yes" \| "coming_later" \| "maybe")[]` | No | Non-empty set of RSVP answers that feed the roster; default `["yes", "coming_later"]` |

**Response:** `201 Created` — `EventRosterLink`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterEventNotFound` | 404 | Event does not exist |
| `EventRosterRosterNotFound` | 404 | Roster does not exist |
| `EventRosterAlreadyLinked` | 409 | A roster is already linked to this event |

---

#### `POST /teams/:teamId/events/:eventId/roster/create`

Creates a new roster and immediately links it to the event.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Request Body:** `CreateAndLinkRosterRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `string` | Yes | New roster name |
| `color` | `string \| null` | Yes | Hex colour string (null for none) |
| `emoji` | `string \| null` | Yes | Emoji (null for none) |
| `autoApprove` | `boolean` | Yes | Whether to auto-approve "yes" RSVPs onto the roster |
| `rsvpAnswers` | `("yes" \| "coming_later" \| "maybe")[]` | No | Non-empty set of RSVP answers that feed the roster; default `["yes", "coming_later"]` |

**Response:** `201 Created` — `EventRosterLink`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterEventNotFound` | 404 | Event does not exist |
| `EventRosterAlreadyLinked` | 409 | A roster is already linked to this event |

---

#### `PATCH /teams/:teamId/events/:eventId/roster`

Updates the `autoApprove` flag, and optionally `rsvpAnswers`, on the existing event–roster link. Toggling `autoApprove` to `true`, or changing `rsvpAnswers` while it is `true`, triggers an immediate backfill over the RSVPs whose answer is in the set; changing `rsvpAnswers` while `autoApprove` is `false` seeds approval requests for the newly matching RSVPs. Narrowing the set never removes anyone already on the roster. Toggling `autoApprove` to `true` triggers an immediate backfill: all current "yes" RSVPs from non-members are approved and added to the roster; any existing `pending` requests are cancelled. The `backfillAdded` and `backfillCancelled` fields in the response carry the counts.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Request Body:** `PatchEventRosterRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `autoApprove` | `boolean` | Yes | New auto-approve state |
| `rsvpAnswers` | `("yes" \| "coming_later" \| "maybe")[]` | No | New non-empty answer set; omitted keeps the stored one |

**Response:** `200 OK` — `EventRosterLink` (with `backfillAdded` and `backfillCancelled` populated)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterEventNotFound` | 404 | Event does not exist |
| `EventRosterRosterNotFound` | 404 | Linked roster does not exist |

---

#### `DELETE /teams/:teamId/events/:eventId/roster`

Removes the event–roster link. Any `pending` requests are cancelled; members who were added by the flow (i.e. `was_member_before = false`) are removed from the roster. If an approval thread exists it is scheduled for deletion via the `event_roster_thread_delete` sync event.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterEventNotFound` | 404 | Event does not exist |

---

#### `GET /teams/:teamId/rosters/:rosterId/requests`

Lists all pending attendance approval requests for a roster across all linked events.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Response:** `200 OK` — `PendingRequestView[]`

`PendingRequestView`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `requestId` | `EventRosterRequestId` | No | Request ID |
| `eventId` | `EventId` | No | Event the request came from |
| `eventTitle` | `string` | No | Event title |
| `candidateMemberId` | `TeamMemberId` | No | Team member who submitted the RSVP |
| `candidateName` | `string \| null` | Yes | Display name of the candidate |
| `requestedAt` | `string` (ISO 8601) | No | When the RSVP was submitted |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterRosterNotFound` | 404 | Roster does not exist |

---

#### `POST /teams/:teamId/rosters/:rosterId/requests/:requestId/approve`

Approves a pending attendance request and adds the member to the roster. Safe to call multiple times — `already_handled` is returned if the request was already decided.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Response:** `200 OK` — `ApproveDeclineResult`

`ApproveDeclineResult`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `outcome` | `'approved' \| 'declined' \| 'already_member' \| 'already_handled'` | No | Result of the operation |
| `memberDisplayName` | `string \| null` | Yes | Display name of the affected member |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterRosterNotFound` | 404 | Roster does not exist |
| `EventRosterRequestNotFound` | 404 | Request does not exist |
| `EventRosterRequestAlreadyHandled` | 409 | Request was already approved or declined |

---

#### `POST /teams/:teamId/rosters/:rosterId/requests/:requestId/decline`

Declines a pending attendance request. The member is not added to the roster. Safe to call multiple times.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `roster:manage`

**Response:** `200 OK` — `ApproveDeclineResult` (see approve endpoint for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventRosterForbidden` | 403 | Missing `roster:manage` permission |
| `EventRosterRosterNotFound` | 404 | Roster does not exist |
| `EventRosterRequestNotFound` | 404 | Request does not exist |
| `EventRosterRequestAlreadyHandled` | 409 | Request was already approved or declined |

---

### 32. Global Admin

**Source:** `packages/domain/src/api/GlobalAdminApi.ts`
**Prefix:** `/auth`

Provides the global-admin management surface. All endpoints require the caller to be a global admin (`isGlobalAdmin = true`). The effective admin set is the union of `users.is_global_admin = true` rows and the `APP_GLOBAL_ADMIN_DISCORD_IDS` env allowlist; env-managed entries cannot be revoked via the API.

---

#### `GET /auth/global-admins`

Returns the list of all current global admins, combining DB-flagged rows and env-allowlisted Discord IDs.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Response:** `200 OK` — `GlobalAdminListItem[]`

`GlobalAdminListItem`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `discordId` | `Snowflake` (string) | No | Discord user snowflake |
| `userId` | `UserId \| null` | Yes | Internal user ID; null if the Discord ID is in the env allowlist but the user has never signed in |
| `username` | `string \| null` | Yes | Resolved display name (profile name → Discord nickname → Discord display name → Discord username); null for env-only entries with no matching user row |
| `avatar` | `string \| null` | Yes | Discord avatar hash |
| `source` | `"db" \| "env"` | No | `"db"` — granted via `users.is_global_admin`; `"env"` — Discord ID is in `APP_GLOBAL_ADMIN_DISCORD_IDS` |
| `grantedAt` | `string \| null` | Yes | ISO 8601 timestamp of when `global_admin_granted_at` was set; null for env-only entries or legacy rows where the column predates migration `1789500003` |
| `revocable` | `boolean` | No | `true` only for DB-sourced entries that are not the caller themselves and are not also in the env allowlist |
| `isSelf` | `boolean` | No | Whether this entry represents the currently authenticated user |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GlobalAdminForbidden` | 403 | Caller is not a global admin |

---

#### `POST /auth/global-admins`

Grants global-admin status to a user identified by their Discord snowflake. Sets `users.is_global_admin = true` and records `global_admin_granted_at = now()`. Returns the full updated admin list.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Request Body:** `GrantGlobalAdminRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `discordId` | `Snowflake` (string) | Yes | 17–20 digit numeric string | Discord ID of the user to promote |

**Response:** `200 OK` — `GlobalAdminListItem[]` (same schema as `GET /auth/global-admins`)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GlobalAdminForbidden` | 403 | Caller is not a global admin |
| `GlobalAdminUserNotFound` | 404 | No user row exists for the given Discord ID |

---

#### `DELETE /auth/global-admins/:userId`

Revokes global-admin status from a user by their internal `UserId`. Clears `users.is_global_admin` and `global_admin_granted_at`. Protected by several safeguards: self-revoke is blocked, env-managed admins cannot be revoked, and the last DB-only admin cannot be removed if that would leave zero effective admins.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `userId` | `UserId` (string) | Internal user ID of the admin to revoke |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GlobalAdminForbidden` | 403 | Caller is not a global admin |
| `GlobalAdminUserNotFound` | 404 | User does not exist or does not have `is_global_admin = true` |
| `GlobalAdminSelfRevokeError` | 409 | Caller attempted to revoke their own admin status |
| `GlobalAdminEnvManaged` | 409 | Target user's Discord ID is in `APP_GLOBAL_ADMIN_DISCORD_IDS`; env-managed admins cannot be revoked via the API |
| `GlobalAdminLastAdminError` | 409 | Revoking this user would leave zero effective global admins (DB + env combined) |

---

#### `POST /auth/global-admins/group-role-member-backfill`

Operator tool: walks the install-base-wide group-role member backfill one page at a time. Each call processes up to one team's worth of eligible groups (`TEAMS_PER_INVOCATION = 1`) and re-emits the idempotent `channel_created` event for each, so this is the team-scoped `POST /teams/:teamId/groups/backfill-role-members` endpoint's install-base-wide, resumable counterpart — intended for scripted or CLI-driven use (see the `backfill-group-role-members` script under `applications/server`), not a single click. There is deliberately no all-teams-at-once mode: see `applications/server/AGENTS.md` → "Group-role member backfill" for the fan-out reasoning.

**Auth:** Bearer token (AuthMiddleware) + `isGlobalAdmin`

**Request Body:** `GroupRoleBackfillRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `after` | `TeamId \| null` | No | Cursor from a previous call's `nextAfter`. Omit (or `null`) to start from the beginning. |

**Response:** `200 OK` — `GroupRoleBackfillResult`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `processedCount` | `number` | No | Number of groups whose sync event was emitted for the team(s) visited this page |
| `remainingCount` | `number` | No | Number of eligible groups not yet processed for the team(s) visited this page |
| `remainingTeams` | `number` | No | Teams still left to visit after this page |
| `nextAfter` | `TeamId \| null` | Yes | Cursor for the next call; `null` exactly when `remainingTeams` is `0` — the walk is complete |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `GlobalAdminForbidden` | 403 | Caller is not a global admin |

---

### 33. Player Rating

**Source:** `packages/domain/src/api/PlayerRatingApi.ts`
**Prefix:** `/teams/:teamId`

Manages per-member Elo ratings within a team. Uses a team-average Elo model: each player's individual rating is compared against the average of the opposing team. K-factor is 40 during the first 10 games (calibration) and 20 thereafter. Default starting rating is 1200. Ratings are bounded to 800–1800 across all endpoints.

All endpoints require the caller to be an authenticated team member. The read endpoints are accessible to **any** team member; the write endpoints (`applyGameResult`, `logTrainingGame`) and the AI endpoints (`getRatingInsight`, `estimateRatingFromDescription`, `applySeedRating`) require the `member:edit` permission (i.e. Captain, Admin, or any role with that permission). Global admins who are not team members receive a 403 from all endpoints (no `requireReadAccess` bypass is applied here).

**AI features** — Three endpoints use `LlmClient` (the same service used by email forwarding). All AI calls degrade gracefully: if the configured LLM is unreachable or returns an unparseable response, the server falls back to a deterministic response and sets `generated: false` in the response body. No request ever fails due to LLM unavailability.

---

#### `GET /teams/:teamId/ratings`

Returns the current Elo leaderboard for all members in the team who have a rating record.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `TeamRatingsResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `canManage` | `boolean` | No | Whether the caller has `member:edit` permission (i.e. can submit game results) |
| `calibrationThreshold` | `integer` | No | Number of games before a member is considered established (always 10) |
| `entries` | `TeamRatingEntry[]` | No | Leaderboard entries, ordered by rating descending |

`TeamRatingEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | No | Team member ID |
| `rating` | `integer` | No | Current Elo rating |
| `gamesPlayed` | `integer` | No | Total games played |
| `previousRating` | `integer \| null` | Yes | Rating before the last game (null if no history yet) |
| `lastDelta` | `integer \| null` | Yes | Delta applied in the last game (null if no history yet) |
| `wins` | `integer` | No | Total wins |
| `losses` | `integer` | No | Total losses |
| `draws` | `integer` | No | Total draws |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Not a member of this team |

---

#### `GET /teams/:teamId/members/:memberId/rating`

Returns the current Elo rating details for a single member.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `MemberRatingResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | No | Team member ID |
| `rating` | `integer` | No | Current Elo rating |
| `gamesPlayed` | `integer` | No | Total games played |
| `previousRating` | `integer \| null` | Yes | Rating before the last game |
| `lastDelta` | `integer \| null` | Yes | Delta applied in the last game |
| `wins` | `integer` | No | Total wins |
| `losses` | `integer` | No | Total losses |
| `draws` | `integer` | No | Total draws |
| `isCalibrating` | `boolean` | No | `true` when `gamesPlayed < calibrationThreshold` |
| `calibrationThreshold` | `integer` | No | Games needed to exit calibration (always 10) |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Not a member of this team |
| `PlayerRatingPlayerNotFound` | 404 | Member does not have a rating record in this team |

---

#### `GET /teams/:teamId/members/:memberId/rating/history`

Returns the full chronological game history for a single member, newest first.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `RatingHistoryResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `entries` | `RatingHistoryEntry[]` | No | History entries, newest first |

`RatingHistoryEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `string` | No | History entry ID |
| `ratingBefore` | `integer` | No | Rating before this game |
| `ratingAfter` | `integer` | No | Rating after this game |
| `delta` | `integer` | No | Change applied (`ratingAfter - ratingBefore`) |
| `result` | `"win" \| "loss" \| "draw"` | No | Outcome for this member |
| `gameId` | `string \| null` | Yes | UUID grouping all entries for the same game — set for both `applyGameResult` and `logTrainingGame` calls |
| `submittedBy` | `TeamMemberId \| null` | Yes | Member who submitted the game result (null if that member was later deleted) |
| `createdAt` | `string` (ISO 8601) | No | Timestamp of the rating change |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Not a member of this team |
| `PlayerRatingPlayerNotFound` | 404 | Member does not have a rating record in this team |

---

#### `POST /teams/:teamId/ratings/games`

Applies a game result, updating the Elo ratings for all members on both teams. Returns the updated leaderboard.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `GameResultRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `teamA` | `TeamMemberId[]` | Yes | Member IDs on team A |
| `teamB` | `TeamMemberId[]` | Yes | Member IDs on team B |
| `outcome` | `"teamA" \| "teamB" \| "draw"` | Yes | Match outcome |

**Response:** `200 OK` — `TeamRatingsResponse` (same schema as `GET /teams/:teamId/ratings`)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Missing `member:edit` permission |
| `PlayerRatingPlayerNotFound` | 404 | One or more member IDs do not exist in this team |
| `PlayerRatingInvalidGameResult` | 422 | Invalid game setup — see `reason` field |

`PlayerRatingInvalidGameResult.reason` values:

| Value | Meaning |
|---|---|
| `emptyTeam` | `teamA` or `teamB` array is empty |
| `overlap` | The same member appears on both teams |
| `unknownMember` | A member ID is not found in this team |
| `notRsvpYes` | A member in `teamA` or `teamB` did not submit an attending RSVP (`"yes"` or `"coming_later"`) for the associated event (training-game endpoint only) |

---

#### `POST /teams/:teamId/events/:eventId/training-games`

Logs a single training-game round for an event and immediately applies Elo updates for all participants. Returns the updated ratings alongside the persisted game record. The event must be a training event with status `active` or `started` and must have started within the past 2 days.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `LogTrainingGamePayload`

| Field | Type | Required | Description |
|---|---|---|---|
| `teamA` | `TeamMemberId[]` | Yes | Member IDs on team A |
| `teamB` | `TeamMemberId[]` | Yes | Member IDs on team B |
| `outcome` | `"teamA" \| "teamB" \| "draw"` | Yes | Match outcome |

**Response:** `200 OK` — `TrainingGameResult`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `TrainingGameId` (string) | No | ID of the newly created training game row |
| `round` | `integer` | No | Round number (auto-incremented per event, starting at 1) |
| `teamA` | `TeamMemberId[]` | No | Members on team A |
| `teamB` | `TeamMemberId[]` | No | Members on team B |
| `outcome` | `"teamA" \| "teamB" \| "draw"` | No | Match outcome |
| `created_at` | `string` (ISO 8601) | No | Timestamp the game was logged |
| `ratings` | `TeamRatingsResponse` | No | Updated leaderboard after applying this round's Elo changes |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Missing `member:edit` permission |
| `PlayerRatingEventNotLoggable` | 409 | The event is not a training event, is cancelled, or its `start_at` is more than 2 days in the past |
| `PlayerRatingInvalidGameResult` | 422 | Invalid game setup — see `reason` field (`emptyTeam`, `overlap`, `unknownMember`, or `notRsvpYes`) |

---

#### `GET /teams/:teamId/events/:eventId/training-games`

Returns all logged training-game rounds for an event, ordered by round number ascending.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Response:** `200 OK` — `LoggedGamesResponse`

| Field | Type | Description |
|---|---|---|
| `games` | `LoggedGameEntry[]` | Logged rounds for this event |

`LoggedGameEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `TrainingGameId` (string) | No | Game ID |
| `round` | `integer` | No | Round number |
| `teamA` | `TeamMemberId[]` | No | Members on team A |
| `teamB` | `TeamMemberId[]` | No | Members on team B |
| `outcome` | `"teamA" \| "teamB" \| "draw"` | No | Match outcome |
| `created_at` | `string` (ISO 8601) | No | Timestamp the game was logged |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Not a member of this team |

---

#### `GET /teams/:teamId/members/:memberId/rating/insight`

Returns an AI-generated plain-language summary of a member's recent Elo form. The summary describes the member's trend (upward / downward / flat based on the sum of recent deltas), win/loss/draw record, and calibration status. The response is always a success — when the LLM is unavailable the server falls back to a deterministic template and sets `generated: false`.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit` (Captain / Admin or any role with that permission)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Response:** `200 OK` — `RatingInsightResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `insight` | `string` | No | Plain-language summary of the member's recent form |
| `generated` | `boolean` | No | `true` when the text was produced by the LLM; `false` when the deterministic fallback was used |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Missing `member:edit` permission |
| `PlayerRatingPlayerNotFound` | 404 | Member does not exist in this team |

---

#### `POST /teams/:teamId/members/:memberId/rating/estimate`

Asks the AI to suggest a starting Elo rating for a member based on a free-text description of their skill level. **Does not persist anything** — the returned `suggestedRating` is only a suggestion for the captain to review and optionally confirm via `POST .../rating/seed`. Falls back to a deterministic response (the default rating) if the LLM is unavailable, setting `generated: false`.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Request Body:** `EstimateRatingRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `description` | `string` | Yes | Max 2000 characters | Free-text description of the member's skill level |

**Response:** `200 OK` — `EstimateRatingResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `suggestedRating` | `integer` | No | AI-suggested starting rating, clamped to 800–1800 |
| `rationale` | `string` | No | Short explanation of why this rating was suggested |
| `minRating` | `integer` | No | Minimum allowed rating (always 800) |
| `maxRating` | `integer` | No | Maximum allowed rating (always 1800) |
| `generated` | `boolean` | No | `true` when the LLM produced the estimate; `false` when the deterministic fallback was used |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Missing `member:edit` permission |
| `PlayerRatingPlayerNotFound` | 404 | Member does not exist in this team |

---

#### `POST /teams/:teamId/members/:memberId/rating/seed`

Applies a captain-confirmed starting rating for a member. The rating is inserted (or updated if `games_played = 0`) in `player_ratings` with `games_played = 0`, so the player re-enters calibration and early games (K-factor 40) will quickly correct the seeded value. The operation is **rejected with 409** if the member already has one or more rated games recorded (`games_played > 0`) — use the normal `POST /teams/:teamId/ratings/games` flow for members who have already played. The rating is clamped server-side to 800–1800.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | Member ID |

**Request Body:** `ApplySeedRatingRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `rating` | `integer` | Yes | 800–1800 | Starting Elo rating to apply |

**Response:** `200 OK` — `MemberRatingResponse` (same schema as `GET /teams/:teamId/members/:memberId/rating`)

The response always has `gamesPlayed: 0`, `wins: 0`, `losses: 0`, `draws: 0`, `previousRating: null`, `lastDelta: null`, and `isCalibrating: true`.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `PlayerRatingForbidden` | 403 | Missing `member:edit` permission |
| `PlayerRatingPlayerNotFound` | 404 | Member does not exist in this team |
| `PlayerRatingSeedNotAllowed` | 409 | Member already has one or more rated games (`games_played > 0`) |

---

### 34. Team Generation

**Source:** `packages/domain/src/api/TeamGenerationApi.ts`
**Prefix:** `/teams/:teamId`

Generates balanced training teams for a specific event and manages per-team configuration for the generator algorithm. The generator uses a weighted scoring function that can balance by Elo rating spread, team-size equality, and gender distribution. The eligible player pool is every member with an attending RSVP (`"yes"` or `"coming_later"`), referred to below as "RSVP-yes".

All endpoints require the caller to be an authenticated team member. Write endpoints (`generateTeams`, `updateGenerationConfig`, `postTeamsToDiscord`) require the `member:edit` permission (Captain, Admin, or any role with that permission).

---

#### `POST /teams/:teamId/events/:eventId/generate-teams`

Runs the balanced team generator for the event and returns the generated team assignments. Does **not** persist or post anything — the result is ephemeral until the caller explicitly posts it to Discord.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `GenerateTeamsRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `teamCount` | `integer` | No | 2–20 | Number of teams to generate; falls back to team config `defaultTeamCount` when omitted |

**Response:** `200 OK` — `GenerateTeamsResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teams` | `GeneratedTeamResponse[]` | No | Ordered list of generated teams |
| `maxRatingSpread` | `number` | No | Maximum average-rating spread across all teams (quality indicator) |
| `iterationsUsed` | `integer` | No | Number of optimisation iterations that were run |
| `warnings` | `GenerationWarning[]` | No | Non-fatal quality warnings (see below) |

`GeneratedTeamResponse`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `index` | `integer` | No | Zero-based team index |
| `members` | `GeneratedTeamMember[]` | No | Members assigned to this team |
| `averageRating` | `number` | No | Mean Elo rating of the team |
| `genderCounts` | `{ male, female, other, unknown: integer }` | No | Gender breakdown of this team |

`GeneratedTeamMember`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamMemberId` | `TeamMemberId` | No | Team member ID |
| `displayName` | `string` | No | Resolved display name |
| `discordId` | `string \| null` | Yes | Discord user snowflake |
| `avatar` | `string \| null` | Yes | Discord avatar hash |
| `rating` | `integer` | No | Current Elo rating |
| `isCalibrating` | `boolean` | No | `true` when the member has fewer than 10 games |
| `role` | `string \| null` | Yes | Assigned role name |
| `jerseyNumber` | `integer \| null` | Yes | Jersey number |
| `gender` | `"male" \| "female" \| "other" \| null` | Yes | Gender |

`GenerationWarning` is a tagged union — possible `_tag` values:

| `_tag` | Meaning |
|---|---|
| `UnevenTeamSizes` | Player count is not evenly divisible — some teams have one fewer member |
| `InsufficientGenderMix` | Not enough gender diversity in the RSVP pool to balance gender across teams |
| `EloOutlier` | A specific member (`teamMemberId` field present) has a rating far outside the team average — their placement may inflate the spread |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TeamGenerationForbidden` | 403 | Missing `member:edit` permission |
| `TeamGenerationEventNotGeneratable` | 409 | Event is not a training, is cancelled, or has no eligible RSVPs |
| `TeamGenerationUnsupportedTeamCount` | 422 | Requested `teamCount` is outside the 2–20 range |
| `TeamGenerationInsufficientPlayers` | 422 | Not enough players with a "yes" RSVP to fill the requested number of teams |

---

#### `GET /teams/:teamId/generation-config`

Returns the current team generation configuration.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `GenerationConfigResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` | No | Team ID |
| `weightElo` | `integer` | No | Weight for Elo-rating balance (0–1000, default 100) |
| `weightSize` | `integer` | No | Weight for team-size equality (0–1000, default 50) |
| `weightGender` | `integer` | No | Weight for gender distribution balance (0–1000, default 20) |
| `defaultTeamCount` | `integer` | No | Default number of teams when `teamCount` is omitted from generate request (2–20, default 2) |
| `maxIterations` | `integer` | No | Maximum optimisation iterations (0–10000, default 1000) |
| `canManage` | `boolean` | No | Whether the caller has `member:edit` permission |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TeamGenerationForbidden` | 403 | Not a member of this team |

---

#### `PATCH /teams/:teamId/generation-config`

Updates the team generation configuration. All fields are optional; only provided fields are changed.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpdateGenerationConfigRequest`

| Field | Type | Required | Constraints | Description |
|---|---|---|---|---|
| `weightElo` | `integer` | No | 0–1000 | Weight for Elo-rating balance |
| `weightSize` | `integer` | No | 0–1000 | Weight for team-size equality |
| `weightGender` | `integer` | No | 0–1000 | Weight for gender distribution balance |
| `defaultTeamCount` | `integer` | No | 2–20 | Default number of teams |
| `maxIterations` | `integer` | No | 0–10000 | Maximum optimisation iterations |

**Response:** `200 OK` — `GenerationConfigResponse` (see `GET /teams/:teamId/generation-config` for field descriptions)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TeamGenerationForbidden` | 403 | Missing `member:edit` permission |

---

#### `POST /teams/:teamId/events/:eventId/post-teams-to-discord`

Posts a set of generated teams to the event's configured Discord channel. The server re-loads all member display names and ratings from the database — the client only supplies member ID arrays, preventing embed injection or rating spoofing.

**Auth:** Bearer token (AuthMiddleware)
**Required Permission:** `member:edit`

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `PostTeamsToDiscordRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `teams` | `PostTeamPayload[]` | Yes | Ordered list of teams to post |

`PostTeamPayload`:

| Field | Type | Required | Description |
|---|---|---|---|
| `memberIds` | `TeamMemberId[]` | Yes | Ordered list of member IDs on this team |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `TeamGenerationForbidden` | 403 | Missing `member:edit` permission |
| `TeamGenerationEventNotGeneratable` | 409 | Event is not generatable (not a training, cancelled, or no target channel) |
| `TeamGenerationRosterChanged` | 409 | The RSVP roster has changed since teams were generated — regenerate before posting |
| `TeamGenerationPostPending` | 409 | A previous `post-teams-to-discord` request is still being processed |
| `TeamGenerationDiscordPostFailed` | 502 | The Discord REST call succeeded at the server but the bot returned an error |

---

### 35. Rules Trainer

**Source:** `packages/domain/src/api/RulesTrainerApi.ts`

Per-user progress and the team leaderboard for the Ultimate Rules Trainer (see `docs/plans/rules-trainer.md` Phases 2–3).

The two `/rules/*` endpoints are **caller-scoped** — no team parameter, no cross-user lookup — so neither declares a custom error beyond the standard 401 from `AuthMiddleware`. `getRulesLeaderboard` is team-scoped and therefore does declare a 403.

Two properties hold across all three:

- **`score`/`total` are always computed server-side** with `scoreAttempt` from `@sideline/rules`; the client never supplies them. Note this is *shared scoring logic, not a trust boundary* — the answer key ships to the client so the trainer works offline, so a client can trivially submit a perfect attempt. The leaderboard is an accepted honour system; see the plan's honour-system decision.
- **Mastery is computed on read**, derived from one `lastCorrectAt` per scenario. There is no cached or materialised mastery value, and none should be added — a stored copy is how a leaderboard and a progress panel start disagreeing. Mastery also **decays** (45-day half-life), so the same stored results yield a lower number over time.

---

#### `POST /rules/attempts`

Submits a completed (or partially completed) practice/exam attempt. The server scores it with `scoreAttempt` from `@sideline/rules` and persists both the attempt row and its per-scenario results.

**Auth:** Bearer token (AuthMiddleware)

**Request Body:** `SubmitAttemptRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `mode` | `"practice" \| "exam"` | Yes | Which trainer mode produced this attempt |
| `packages` | `integer[]` (1–9 each) | Yes | The package levels selected for this attempt |
| `results` | `SubmitAttemptResultInput[]` | Yes | One entry per attempted scenario |

`SubmitAttemptResultInput`:

| Field | Type | Required | Description |
|---|---|---|---|
| `scenario_id` | `string` | Yes | The scenario's id (matches `@sideline/rules`' `ScenarioId`) |
| `steps` | `(integer \| null)[]` | Yes | The client's picked option index per chain step, in order; `null` for a step left unanswered |

**Response:** `201 Created` — `RulesAttempt`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `RulesAttemptId` | No | Attempt id |
| `user_id` | `UserId` | No | The submitting user |
| `mode` | `"practice" \| "exam"` | No | Echoes the request |
| `packages` | `integer[]` | No | Echoes the request |
| `started_at` | `string` (ISO datetime) | No | When the attempt started |
| `finished_at` | `string` (ISO datetime) | Yes | When the attempt finished, or absent if still in progress |
| `score` | `integer` | No | Server-computed count of correct scenarios |
| `total` | `integer` | No | Server-computed count of attempted scenarios |
| `created_at` | `string` (ISO datetime) | No | Row creation timestamp |

---

#### `GET /rules/progress`

Returns the authenticated user's current mastery summary, computed on read from their stored `rules_scenario_results` (exponential half-life decay — see `packages/rules/src/engine/mastery.ts`). Always scoped to the caller; there is no way to request another user's progress through this endpoint.

**Auth:** Bearer token (AuthMiddleware)

**Response:** `200 OK` — `RulesMasterySummary`

| Field | Type | Description |
|---|---|---|
| `packages` | `RulesPackageMastery[]` | Per-package mastery breakdown |
| `overall` | `RulesOverallMastery` | Mastery aggregated across every package, weighted by package size |

`RulesPackageMastery`:

| Field | Type | Description |
|---|---|---|
| `level` | `integer` (1–9) | The package level |
| `strength` | `number` | Mean scenario strength in `[0, 1]` |
| `mastered` | `boolean` | `strength >= MASTERED_THRESHOLD` (0.8) |
| `freshCount` | `integer` | Scenarios whose strength is still at least half (within one half-life) |
| `everCorrectCount` | `integer` | Scenarios ever answered correctly, however long ago |
| `total` | `integer` | Scenarios in the package |

`RulesOverallMastery`:

| Field | Type | Description |
|---|---|---|
| `strength` | `number` | Mean strength across every scenario, weighted by package size |
| `masteredCount` | `integer` | Number of packages with `mastered: true` |
| `totalScenarios` | `integer` | Total scenario count across all packages |

---

#### `GET /teams/:teamId/rules-leaderboard`

The team's rules leaderboard, ranked on decaying mastery.

**Auth:** Bearer token (AuthMiddleware). Gated on team membership only — every active member may call it. There is deliberately **no permission requirement**, because what a caller sees is decided by the response, not by access.

**Visibility — "self and captains only".** This differs from `GET /teams/:teamId/leaderboard` (the activity leaderboard), which shows every member the whole board:

| Caller | Sees | `scope` |
|---|---|---|
| Has `member:edit`, or is a global admin | every entry | `"team"` |
| Any other active member | only their own entry | `"self"` |

**Ranks are computed over the whole team BEFORE the visibility filter**, so a member who sees a single row still gets their true team rank — not `1`. Consumers must branch on `scope` rather than inferring from `entries.length`, which is ambiguous for a one-member team.

Members with no attempts are **included** at mastery `0`, unlike the activity leaderboard which excludes zero-activity members with a `HAVING` clause. With decaying mastery, "at zero" is meaningful — the member has not practised, or has lapsed — and that is what a captain opens this to see.

**Params:** `teamId` — `TeamId`

**Response:** `200 OK` — `RulesLeaderboardResponse`

| Field | Type | Description |
|---|---|---|
| `entries` | `RulesLeaderboardEntry[]` | Ranked entries, filtered per the table above |
| `scope` | `"team" \| "self"` | Which view this response represents |

`RulesLeaderboardEntry` mirrors `LeaderboardEntry`'s identity fields so UI components can be reused — `rank`, `teamMemberId`, `userId`, `username`, `name`, `avatar`, `displayName` — plus `strength` (mean mastery, `0..1`), `masteredCount` and `totalScenarios`. `displayName` is resolved server-side via `DisplayName.pickDisplayName` with `username` as the fallback.

Ties are broken by `masteredCount`, then `teamMemberId`, giving a deterministic total order. Ranks are distinct sequential integers; tied entries do **not** share a rank, matching the activity leaderboard.

**Errors:**

| Error | Status | When |
|---|---|---|
| `RulesLeaderboardForbidden` | 403 | The caller is not an active member of the team |

---

### 36. AI Assistant

**Source:** `packages/domain/src/api/AiChatApi.ts`
**Prefix:** `/teams/:teamId/ai`

A conversational assistant, scoped to one team, that answers questions about the team's own events, training types, members, groups and rosters via LLM tool-calling over team-scoped tools (the full list is `ALL_TOOLS` in `applications/server/src/services/ai/registry.ts`). Reads are tool results; the only write path is propose, then confirm or reject. A `propose_*` tool stores a pending proposal (expires after 15 minutes, single use) and the model never changes anything itself. The user must explicitly confirm it. Backed by the same `LlmClient` used by email-forwarding summarization and the Player Rating AI features.

**Every tool result is filtered through the calling user's own permissions** before it ever reaches the model: `list_groups` requires `group:manage`, `list_members` requires `member:view`, `list_rosters` requires `roster:view`, and `list_events` mirrors `GET /teams/:teamId/events`'s own group-visibility rules (a caller who cannot see a group's events cannot ask the assistant about them either, and a non-existent-or-invisible `eventId` reads back as "not found", never as a distinguishable 403). Members are returned as a bespoke allow-listed projection (display name, jersey number, roles, active status) — the assistant never sees or surfaces a member's Discord ID, username, birth date, gender, or raw permission grants. `list_discord_channels` and `list_discord_roles` require `ai:manage_discord`; they return the team's channels and roles from the last bot sync (not a live Discord call; a role's `linkedTo` lists every link it has, in the order `group`, `roster`, `achievement` — built-in and custom achievements both count — and is empty when the role is not linked), and return `{ error: 'discord_not_connected' }` when the bot is not in the guild.

**Write path (propose → confirm/reject).** Seventeen propose tools, each requiring every listed permission (checked at propose time and again at confirm):

| Tool | Permissions |
|---|---|
| `propose_create_event` | `event:create` |
| `propose_create_discord_channel` | `ai:manage_discord`, `group:manage` |
| `propose_set_discord_channel_access` | `ai:manage_discord`, `group:manage` (one group per proposal: grant, level change, or revoke) |
| `propose_archive_discord_channel` | `ai:manage_discord`, `group:manage` |
| `propose_update_event` | `event:edit` (plus the owner-group and coach-scoping gates of `PATCH /events/:eventId`) |
| `propose_cancel_event` | `event:cancel` (plus the same row gates as `POST /events/:eventId/cancel`) |
| `propose_set_my_rsvp` | none beyond membership, as `PUT /events/:eventId/rsvp`; the caller's OWN RSVP only (no member parameter), with the same profile, deadline, invitation and required-note checks |
| `propose_mark_attendance` | `event:edit` (plus `team:manage` or owner-group membership, as `PUT /events/:eventId/attendance`) |
| `propose_create_group`, `propose_add_group_member`, `propose_remove_group_member` | `group:manage` |
| `propose_create_roster`, `propose_add_roster_member`, `propose_remove_roster_member` | `roster:manage` |
| `propose_record_payment` | `finance:record_payments` |
| `propose_create_expense`, `propose_assign_membership_plan` | `finance:manage_fees` |

Discord proposals are refused with `discord_not_connected` when the bot is not in the guild. Archive is refused when no archive category is set or the channel is not on Discord yet; the bot may delete the channel if it cannot move it. Write tools take names, not ids. `list_discord_channels` rows carry `syncStatus`: `synced`, `pending`, `failed`, or `not_on_discord`.

**`POST /teams/:teamId/ai/proposals/:proposalId/confirm`** — Auth: Bearer token, active member. Executes the proposal. `201` with `EventInfo` for `create_event`; `202` with `{ status: 'queued' }` for Discord actions (the change is only queued as a sync event for the bot, not yet applied); `200` with `{ status: 'applied' }` for `update_event`, `cancel_event`, `mark_attendance` and `set_my_rsvp`. Group and roster actions answer `202` queued (their Discord role/channel sync event is written in the same transaction), or `200` applied for `create_roster` when the team does not create roster channels. Finance actions answer `200` applied; a second confirm of the same proposal is `409` and writes nothing (the claim and the write share one transaction), and a fee whose currency or a plan whose prices changed since the card is `404`. Errors: `403` (caller lacks a required permission), `404` (unknown or foreign proposal, already rejected, or the channel/group/archive category/name changed since the proposal), `409` (already confirmed), `410` (expired).

**`POST /teams/:teamId/ai/proposals/:proposalId/reject`** — Auth: Bearer token, active member. Discards the proposal. `204`. Errors: `403` (not a member), `404` (unknown, foreign, or already rejected).

**Degradation, never 500.** Every failure path — the kill switch is off, no LLM is configured, the provider call fails, the tool-calling loop exhausts its step budget, or the model returns no usable content — resolves to `200 OK` with `generated: false` and a typed `degradedReason`. There is no error response for a degraded answer; `chat`'s only two declared errors are membership (`AiChatForbidden`) and rate limiting (`AiChatRateLimited`).

**Rate limiting:** 20 chat turns / 10 minutes and 120 / day per user, enforced only when the assistant is enabled and configured (a disabled or unconfigured server never spends a caller's budget). See `docs/deployment.md`'s `AI_CHAT_ENABLED` row for the per-replica caveat.

---

#### `GET /teams/:teamId/ai/capabilities`

Whether the assistant is available for this team right now, so the client can show the input box or a disabled state without spending a chat turn to find out.

**Auth:** Bearer token (AuthMiddleware). Requires active team membership.

**Params:** `teamId` — `TeamId`

**Response:** `200 OK` — `Capabilities`

| Field | Type | Description |
|---|---|---|
| `enabled` | `boolean` | `true` only when `AI_CHAT_ENABLED` is on AND an LLM is configured (`AI_SESSIONS_URL` and its token set) |

**Errors:**

| Error | Status | When |
|---|---|---|
| `AiChatForbidden` | 403 | The caller is not an active member of the team |

---

#### `POST /teams/:teamId/ai/chat`

Submits the full visible conversation (client-side history, not server-persisted — there is no chat-history table) and returns the assistant's next turn.

**Auth:** Bearer token (AuthMiddleware). Requires active team membership.

**Params:** `teamId` — `TeamId`

**Request Body:** `ChatRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `messages` | `ChatMessage[]` (1–20 items) | Yes | The conversation so far, oldest first. Only `role: 'user'` and `role: 'assistant'` are accepted — `tool`/`system` roles are rejected by the schema, not just ignored |

`ChatMessage`:

| Field | Type | Required | Description |
|---|---|---|---|
| `role` | `"user" \| "assistant"` | Yes | Who sent the message |
| `content` | `string` (1–2000 chars) | Yes | Message text |

**Response:** `200 OK` — `ChatResponse`

| Field | Type | Nullable | Description |
|---|---|---|---|
| `answer` | `string` | No | The assistant's prose reply. Empty when `generated` is `false` |
| `generated` | `boolean` | No | `false` on every degraded path (see below); `answer`/`references` are only meaningful when `true` |
| `degradedReason` | `DegradedReason` | Yes | Present exactly when `generated` is `false`; absent otherwise |
| `references` | `EntityRef[]` | No | The entities the answer cites, as typed view-model cards (up to 20 per turn) |

`DegradedReason` — closed union, one of:

| Value | Meaning |
|---|---|
| `not_configured` | No LLM is configured on this server |
| `disabled` | `AI_CHAT_ENABLED` is off for this server |
| `provider_error` | The LLM call failed, or any unexpected error was caught |
| `too_many_steps` | The tool-calling loop exhausted its iteration budget before producing an answer |
| `empty_answer` | The model returned no usable content |

`EntityRef` — a discriminated union on `kind`, reusing the same per-entity schema each entity's own list endpoint returns wherever one already exists, plus an opaque 4-character `ref` token that the answer text cites inline as `[[ref:xxxx]]` (a marker the client strips and renders as a navigable card; any token not present in `references` is stripped as plain text):

| `kind` | Extra fields | Notes |
|---|---|---|
| `event` | `event: EventInfo` | Same shape as `GET /teams/:teamId/events` rows |
| `member` | `memberId`, `displayName`, `avatarUrl`, `jerseyNumber`, `roleNames`, `effectiveRoles`, `active` | Bespoke allow-listed projection — **not** `Roster.RosterPlayer`; no Discord ID, username, birth date, gender, or permissions |
| `group` | `group: GroupInfo` | Same shape as `GET /teams/:teamId/groups` rows |
| `roster` | `roster: RosterInfo` | Same shape as the Roster group's list endpoint |
| `trainingType` | `trainingType: TrainingTypeInfo` | Same shape as `GET /teams/:teamId/training-types` rows |

**Errors:**

| Error | Status | When |
|---|---|---|
| `AiChatForbidden` | 403 | The caller is not an active member of the team |
| `AiChatRateLimited` | 429 | The caller has exhausted the 20/10min or 120/day budget; carries `retryAfterSeconds` (whole seconds until the violated window resets) |

---

### 37. Bank Sync

**Source:** `packages/domain/src/api/BankSyncApi.ts`
**Prefix:** `/teams/:teamId`

Fio bank transaction ingestion, auto-matching, variable-symbol management, and grant-audit export. Extends the Finance subsystem ([23. Finance](#23-finance)) rather than replacing it — matched movements become ordinary `payments` rows with `method: 'bank_transfer'`, `bank_transaction_id` set, and `matched_by: 'auto' | 'manual'`.

When `autoCreditEnabled` is on for the team, `matchOne` gains a second automatic path reached only when the VS resolves to exactly one member and the duplicate pre-check is clean: instead of requiring the transfer's amount to exactly match one open assignment (the `autoMatchEnabled`-gated case above), it allocates the transfer across that member's open fees oldest-due-first (`SettlementPlan.planSettlement`, the same allocator `POST /teams/:teamId/members/:memberId/settlements` uses) and turns any remainder into a `member_credit_deposits` row with `source: 'auto'`. A missing, unknown, or ambiguous VS always keeps queuing regardless of the flag. Off (the default), the matcher's decision table is unchanged from before this field existed.

Two permission tiers, following the treasurer pattern:
- `finance:manage_fees` — connect/edit the Fio account, test the connection, start a historical backfill.
- `finance:record_payments` — view the bank-sync summary/queue, inspect a transaction, match/unmatch/ignore/unignore, bulk-resolve, trigger a manual rematch, and export. Named "ledger access" internally (`requireLedgerAccess`) because these endpoints expose the name, account number, and payment message of every payer, which is not roster-level information.
- `member:edit` **or** `finance:manage_fees` — assign variable symbols (`suggestVariableSymbols` / `assignVariableSymbols`).
- `getAssignmentQrPng` / `getMyTopup` — any team member may fetch their own assignment's QR or their own standing top-up code; a caller who is not the assignment's own member additionally needs `finance:record_payments` for `getAssignmentQrPng` (there is no such override for `getMyTopup` — it has no `memberId` param, so it can only ever return the caller's own code).

**View types (response DTOs):**

`BankSyncConfigView` — the team's Fio connection, never carrying the token itself.

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamId` | `TeamId` | No | Team ID |
| `provider` | `'fio'` | No | Bank provider (only one supported) |
| `enabled` | `boolean` | No | Whether polling/matching is active |
| `autoMatchEnabled` | `boolean` | No | Whether the matcher may auto-create payments (when `false`, every match still lands in the queue for manual resolution) |
| `autoCreditEnabled` | `boolean` | No | Opt-in, default `false`. Gates the greedy "allocate oldest-due-first, credit the remainder" matching path — see below |
| `accountPrefix` | `string \| null` | Yes | CZ bank account prefix (0–6 digits) |
| `accountNumber` | `string \| null` | Yes | CZ bank account number (2–10 digits) |
| `bankCode` | `string \| null` | Yes | 4-digit bank code (Fio is always `2010`) |
| `computedIban` | `string \| null` | Yes | IBAN computed from `accountPrefix`/`accountNumber`/`bankCode` via `CzIban.buildCzIban` — never re-derived on the client |
| `currency` | `string (3 chars)` | No | ISO 4217 currency code |
| `recipientName` | `string \| null` | Yes | Printed on the QR and the PDF export header |
| `registeredId` | `string \| null` | Yes | 8-digit IČO, printed on the PDF header |
| `registeredAddress` | `string \| null` | Yes | Printed on the PDF header |
| `bankName` | `string \| null` | Yes | Printed on the PDF header |
| `fioTokenSet` | `boolean` | No | Whether an encrypted Fio API token is stored; the token itself is never returned |
| `tokenCreatedAt` | `string \| null` (ISO 8601) | Yes | When the current token was saved (self-reported — Fio does not expose real token metadata) |
| `tokenSavedAt` | `string \| null` (ISO 8601) | Yes | When the server actually stored the current token (its own clock, never the caller's). Unlike the self-reported `tokenCreatedAt` this is a real instant, which is why the `activating` rank and the web countdown both key off it. `null` on rows written before migration `1792050000_add_fio_token_saved_at` |
| `tokenExpiresAt` | `string \| null` (ISO 8601) | Yes | `tokenCreatedAt + 180 days` |
| `status` | `BankSyncStatusCode` | No | Seven-rank status ladder computed server-side (see below); render as-is, never re-derive |
| `expiringSoon` | `boolean` | No | `true` when `tokenExpiresAt` is within 14 days — additive, never suppressed by `status` (a token can be both expiring and failing) |
| `backfillStatus` | `'running' \| 'complete' \| 'history_locked' \| 'budget' \| 'failed' \| null` | Yes | Progress of a detached historical-import fiber |
| `backfillCursor` | `string \| null` | Yes | Date (`YYYY-MM-DD`) the backfill loop has walked back to |
| `backfillRunId` | `string \| null` | Yes | ID of the current/last backfill run |
| `lastSuccessAt` | `string \| null` (ISO 8601) | Yes | Last successful poll |
| `lastAttemptAt` | `string \| null` (ISO 8601) | Yes | Last poll attempt, successful or not |
| `lastAttemptFailed` | `boolean` | No | Whether the most recent attempt failed |
| `coverageWarning` | `string \| null` | Yes | Set when a recorded statement period's balances don't reconcile against ingested movements |
| `createdAt` / `updatedAt` | `string` (ISO 8601) | No | Row timestamps |

`BankSyncStatusCode` values: `not_connected`, `misconfigured`, `account_mismatch`, `invalid`, `activating`, `sync_failing`, `ok` (first-match-wins ladder — a transient Fio outage alone is never reported as `invalid`; that requires several consecutive failures over a multi-hour silence window). `misconfigured` means the server's `FIO_TOKEN_ENCRYPTION_KEY` is unset — the token is fine, nothing the treasurer can fix. `account_mismatch` means the poller refused to ingest a statement whose `info.iban` disagrees with the IBAN computed from the configured account, and recorded `last_error_code = 'account_mismatch'`; it outranks `invalid` because the token demonstrably works — it is the account that is wrong — and it is terminal: no retry count and no elapsed time clear it, only a config edit. `activating` covers the ~5 minutes Fio needs after a token is created before it accepts requests; it is measured from `tokenSavedAt`, the server-stamped moment the token was stored, not from the treasurer-declared `tokenCreatedAt` calendar date (which is snapped to 12:00 UTC and may even sit in the future), and a row with no `tokenSavedAt` stamp never reports `activating`.

`BankTransactionView` — a queue/list row.

| Field | Type | Nullable | Description |
|---|---|---|---|
| `id` | `BankTransactionId` | No | Transaction ID |
| `bookedOn` | `string` (`YYYY-MM-DD`) | No | Booking date |
| `amountMinor` | `SignedAmountMinor` (integer, signed) | No | Signed amount; negative = outgoing |
| `currency` | `string (3 chars)` | No | ISO 4217 currency code |
| `direction` | `'incoming' \| 'outgoing'` | No | Derived from the sign of `amountMinor` |
| `counterpartyName` / `counterpartyAccount` | `string \| null` | Yes | Payer identity as reported by Fio |
| `variableSymbol` | `string \| null` | Yes | VS as reported by Fio (not normalised) |
| `messageForRecipient` | `string \| null` | Yes | Free-text payment message |
| `matchState` | `'unmatched' \| 'partially_matched' \| 'matched' \| 'ignored' \| 'not_applicable'` | No | Trigger-maintained (see [Database Schema § Bank Sync](database.md)) |
| `matchReason` | one of nine literals, or `null` | Yes | Why auto-matching did not fully resolve this row; `null` once `matched` |
| `resolutionKind` | `'other_income' \| 'not_relevant' \| null` | Yes | Only set when `matchState = 'ignored'` |
| `duplicateOfTransactionId` | `BankTransactionId \| null` | Yes | Supporting hint on `no_open_assignment` — never its own `matchReason` |
| `matchedMemberName` | `string \| null` | Yes | The member resolved from the VS, regardless of match outcome |
| `ingestedAt` | `string` (ISO 8601) | No | When Sideline ingested this movement |

`BankTransactionDetailView` extends the above with full counterparty/symbol fields (`counterpartyBankCode`, `counterpartyBankName`, `counterpartyBic`, `constantSymbol`, `specificSymbol`, `userIdentification`, `comment`, `ignoredReason`), `suggestedMemberNames` (accent-folded exact-name hints, never sufficient to auto-match), `resolvedMemberId`/`resolvedMemberName`, `candidateAssignments` (`BankTransactionCandidateAssignment[]` — open assignments the resolve dialog can allocate against), and `matchedPayments` (`BankTransactionMatchedPayment[]` — payments already linked to this transaction).

`BankSyncSummaryView` — the queue's KPI header: `importedCount`, `pendingCount`, `matchedCount`, `ignoredCount`, `otherIncomeCount`, `autoMatchedLast30d`, `manuallyMatchedLast30d`, `membersWithoutVsCount`, `oldestPendingBookedOn`, `periodIncomeMinor`, `periodExpensesMinor`, `periodNetMinor`, `openingBalanceMinor`, `closingBalanceMinor`, `coverageGaps` (`BankSyncCoverageGap[]`), `periodContinuityViolations` (`BankSyncPeriodContinuityViolation[]`).

`MyTopupView` — the caller's own standing top-up code, returned by `GET /teams/:teamId/my-topup`. Every field is `Option`-typed (`string | null` on the wire) because either the club or the member may not have finished setup yet.

| Field | Type | Nullable | Description |
|---|---|---|---|
| `iban` | `string \| null` | Yes | Computed IBAN; `null` if the club has not configured a bank account |
| `variableSymbol` | `string \| null` | Yes | The caller's own variable symbol (leading-zero-stripped); `null` if none is assigned yet |
| `currency` | `string (3 chars)` | No | ISO 4217 currency code; falls back to `'CZK'` if the team has no bank-sync config at all |
| `recipientName` | `string \| null` | Yes | Printed under the QR |
| `qrPngDataUrl` | `string \| null` | Yes | A `data:image/png;base64,...` string, `null` when `iban`/`variableSymbol` is missing or QR rendering failed. Inlined rather than served from an authenticated PNG route — an `<img>` tag carries no `Authorization` header, since the app's token lives in `localStorage`, not a cookie |

---

#### `GET /teams/:teamId/bank-sync`

Returns the team's Fio connection settings and computed status.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:view`

**Response:** `200 OK` — `BankSyncConfigView` (a default, all-unset view if the team never configured bank sync)

**Errors:** `BankSyncForbidden` (403)

---

#### `PUT /teams/:teamId/bank-sync`

Creates or updates the team's Fio connection settings.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:manage_fees`

**Request Body:** `UpsertBankSyncConfigRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `enabled` | `boolean` | Yes | Turn polling/matching on or off |
| `auto_match_enabled` | `boolean` | Yes | Whether the matcher may auto-create payments |
| `auto_credit_enabled` | `boolean` | No | Opt-in greedy allocation path (see [37. Bank Sync](#37-bank-sync) above). Absent → the stored value is kept — deliberately `Schema.optionalKey` rather than `Schema.Boolean` so an old web bundle (deploy order is server → web) never 400s a config save it knows nothing about, the same rule `fio_token` already follows |
| `account_prefix` | `string \| null` | No | CZ account prefix |
| `account_number` | `string` | Yes | CZ account number |
| `bank_code` | `string` | Yes | 4-digit bank code |
| `currency` | `string (3 chars)` | Yes | ISO 4217 currency code |
| `recipient_name` | `string \| null` | No | Printed on the QR / PDF header |
| `registered_id` | `string \| null` | No | 8-digit IČO |
| `registered_address` | `string \| null` | No | Printed on the PDF header |
| `bank_name` | `string \| null` | No | Printed on the PDF header |
| `fio_token` | `string` | No | Write-only Fio API token. Omitted → the stored token is kept. Provided → encrypted with AES-256-GCM (`FIO_TOKEN_ENCRYPTION_KEY`) before storage; the plaintext is never persisted. |
| `fio_token_created_at` | `string` (ISO 8601) | No | Self-reported token creation date (Fio exposes no real metadata); defaults to now if a token is provided without this field |

**Response:** `200 OK` — `BankSyncConfigView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `BankSyncForbidden` | 403 | Missing `finance:manage_fees` permission |
| `InvalidBankAccount` | 400 | `account_prefix`/`account_number`/`bank_code` do not form a valid CZ IBAN |

**Side effect:** the first time `enabled` transitions from `false` to `true`, every existing `fee_assignments` row for the team is seeded into `payment_reminders_sent` under the `assigned` kind, so the new-fee QR reminder does not blast the whole club with a backlog on connect (see [23. Finance](#23-finance) and `PaymentReminderCron` in `deployment.md`).

---

#### `POST /teams/:teamId/bank-sync/test`

Issues one real, throttled Fio `/periods` probe (a 2-day window) to validate the stored token, without ingesting movements. This is a SINGLE-attempt verdict, not a re-check of the seven-rank `BankSyncConfigView.status` ladder above — a probe that comes back green clears the poller's exponential backoff (`next_attempt_at`) so a stuck retry schedule doesn't outlive a fixed token, but it never calls `recordSuccess`: it does not reset `last_error_code`/`last_success_at`/`consecutive_failure_count` or clear `coverage_warning`, because the probe's 2-day window is not evidence the poller's 14-day import actually works. The two can legitimately disagree. The backoff clear is gated on the account cross-check: an `account_mismatch` verdict writes **nothing at all**, because that backoff is the poller's deliberate state and clearing it would only send the poller back to a config it will refuse again.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:manage_fees`

**Response:** `200 OK` — `BankSyncTestResult` — `{ ok: boolean, status: BankSyncTestStatus, message: string | null, accountIban: string | null }`. `ok` is a derived alias, always `status === 'ok'`. `message` is now always `null` (`@deprecated` — user-facing copy is client-side, keyed off `status`). `accountIban` is Fio's own `info.iban` from the probe's decoded statement, `Some` when `status` is `'ok'` or `'account_mismatch'` and Fio supplied it.

`BankSyncTestStatus` values: `'ok'`, `'account_mismatch'` (Fio accepted the token and answered, but its `info.iban` differs — whitespace- and case-insensitively — from the IBAN computed from `accountPrefix`/`accountNumber`/`bankCode`; `ok` is `false`, and the hourly poller refuses to ingest anything in this state. No comparison is made, and the verdict stays `'ok'`, when either IBAN is absent), `'invalid'` (Fio's bodyless HTTP 500 — a dead/expired/revoked token, the only documented dead-token signal), `'rate_limited'` (per-token throttle budget exceeded — answered immediately, without waiting out the throttle or burning a poller slot), `'history_locked'`, `'unreachable'` (a transport failure, or any other unexpected non-200/500, that is not itself a Fio verdict on the token — the poller records this distinctly as `last_error_code: 'unreachable'`, which does **not** count toward the `invalid` escalation the way `'fio_error'` does), `'misconfigured'` (server-side, e.g. `FIO_TOKEN_ENCRYPTION_KEY` unset — nothing the treasurer can fix), `'no_token'` (no token saved yet).

**Errors:** `BankSyncForbidden` (403), `BankSyncNotConfigured` (404 — no config row exists yet)

---

#### `POST /teams/:teamId/bank-sync/backfill`

Starts a detached historical-import run over `{ from, to }` (both `YYYY-MM-DD`). Fio only releases movements older than 90 days during a 10-minute unlock window the treasurer opens in Internetbanking; the run reports `history_locked` on `backfillStatus` if the window was not open.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:manage_fees`

**Request Body:** `StartBackfillRequest` — `{ from: string, to: string }` (`YYYY-MM-DD`)

**Response:** `202 Accepted` — `BankSyncBackfillStartedResult` — `{ backfillRunId: string }`

**Errors:** `BankSyncForbidden` (403), `BankSyncNotConfigured` (404)

---

#### `GET /teams/:teamId/bank-sync/summary`

Returns the matching queue's KPI header for an optional date range.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:view`

**Query Parameters:** `from`, `to` (both optional, `YYYY-MM-DD`)

**Response:** `200 OK` — `BankSyncSummaryView`

**Errors:** `BankSyncForbidden` (403)

---

#### `GET /teams/:teamId/bank-transactions`

Lists ingested bank movements, newest first.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Query Parameters (all optional):** `from`, `to` (`YYYY-MM-DD`), `state` (`BankTransactionMatchState`), `direction` (`'incoming' | 'outgoing'`), `reason` (`BankTransactionMatchReason`), `q` (free-text match against counterparty name)

**Response:** `200 OK` — `BankTransactionView[]`

**Errors:** `BankSyncForbidden` (403)

---

#### `GET /teams/:teamId/bank-transactions/:txId`

Returns full detail for one transaction, including candidate assignments to match against and any payments already linked.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Response:** `200 OK` — `BankTransactionDetailView`

**Errors:** `BankSyncForbidden` (403), `BankTransactionNotFound` (404)

---

#### `POST /teams/:teamId/bank-transactions/:txId/match`

Manually assigns this transaction's amount to one or more open fee assignments, creating a `payments` row per allocation (`method: 'bank_transfer'`, `matched_by: 'manual'`).

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Request Body:** `MatchBankTransactionRequest` — `{ allocations: { assignmentId, amountMinor }[] }` (at least one). A single-element array is "assign to one member"; multiple elements is "split across several fees". Allocations are applied `ORDER BY id` under a row lock, never sorted client-side.

**Response:** `200 OK` — `BankTransactionDetailView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `BankSyncForbidden` | 403 | Missing `finance:record_payments` |
| `BankTransactionNotFound` | 404 | Transaction does not exist |
| `BankTransactionAlreadyMatched` | 409 | Transaction is `matched` (or terminal) already |
| `AssignmentNotFound` | 404 | An `assignmentId` does not exist |
| `AllocationExceedsTransaction` | 409 | The allocations, added to what is already recorded, exceed the transaction's absolute amount |
| `DuplicateAllocationAssignment` | 400 | The same `assignmentId` appears twice in `allocations` |

---

#### `POST /teams/:teamId/bank-transactions/:txId/unmatch`

Voids every payment linked to this transaction and returns it to the queue. The payment history is preserved (voided, not deleted) with the caller's name, timestamp, and reason for the audit trail. Also voids any `member_credit_deposits` row this transaction wrote (an auto-credited remainder, `source: 'auto'`) — taking that credit back off the member's balance the same way `MemberCreditsRepository.voidDeposit` does.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Request Body:** `UnmatchBankTransactionRequest` — `{ reason: string }` (min length 3)

**Response:** `200 OK` — `BankTransactionDetailView`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `BankSyncForbidden` | 403 | Missing `finance:record_payments` |
| `BankTransactionNotFound` | 404 | Transaction does not exist |
| `UnmatchCreditSpent` | 409 | This transaction's auto-credited remainder has already been spent (the member's balance has dropped below the deposit's amount) — void the payments that spent it first, same rule as `DELETE .../credits/deposits/:depositId` |

**Note:** unmatching sets `auto_match_suppressed = true` on the transaction, so the poller/rematch does not immediately re-credit the same movement to the same member.

---

#### `POST /teams/:teamId/bank-transactions/:txId/ignore`

Marks a transaction as resolved without a payment — either genuine other club income, or not relevant to the ledger (e.g. a duplicate).

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Request Body:** `IgnoreBankTransactionRequest` — `{ kind: 'other_income' | 'not_relevant', reason: string }` (reason non-empty)

**Response:** `200 OK` — `BankTransactionDetailView`

**Errors:** `BankSyncForbidden` (403), `BankTransactionNotFound` (404), `BankTransactionAlreadyMatched` (409)

---

#### `POST /teams/:teamId/bank-transactions/:txId/unignore`

Reverses an `ignore`, returning the transaction to the matching queue.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Response:** `200 OK` — `BankTransactionDetailView`

**Errors:** `BankSyncForbidden` (403), `BankTransactionNotFound` (404), `BankTransactionAlreadyMatched` (409)

---

#### `POST /teams/:teamId/bank-transactions/bulk`

Ignores several transactions at once with the same kind and reason.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Request Body:** `BulkResolveBankTransactionsRequest` — `{ txIds: BankTransactionId[], kind, reason }` (`txIds` non-empty)

**Response:** `200 OK` — `BulkResolveResult` — `{ resolvedCount: number, skippedCount: number }` (a row already `matched`/terminal is skipped, not an error)

**Errors:** `BankSyncForbidden` (403)

---

#### `POST /teams/:teamId/bank-transactions/rematch`

Re-runs the auto-match engine over every unmatched transaction from the last 180 days. Held behind a 60-second distributed lease — a double-clicked or concurrent call while one run is in flight fails fast rather than double-crediting.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Response:** `200 OK` — `RematchResult` — `{ consideredCount, matchedCount, queuedCount }`

**Errors:** `BankSyncForbidden` (403), `BankSyncNotConfigured` (404), `BankSyncBusy` (409 — a poll or another rematch already holds the lease)

---

#### `GET /teams/:teamId/bank-transactions/export.csv`

Streams a semicolon-delimited CSV of movements in `{ from, to }`, formatted for Czech Excel (comma decimal separator, CRLF line endings, UTF-8 BOM).

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Query Parameters:** `from`, `to` (optional, `YYYY-MM-DD`), `acknowledgeGaps` (`'true' | 'false'`, default `false`)

**Response:** `200 OK` — `text/csv; charset=utf-8` attachment (`vypis-{teamId}.csv`). Columns: Datum, Protistrana, Účet protistrany, Variabilní symbol, Zpráva pro příjemce, Částka, Měna, Stav přiřazení, Přiřazeno k, Poznámka.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `BankSyncForbidden` | 403 | Missing `finance:record_payments` |
| `ExportCoverageIncomplete` | 409 | The range is not fully covered by ingested statement periods (or a period's balances don't reconcile), and `acknowledgeGaps` was not `true`. Carries `gaps` and `continuityViolations` so the client can show what's missing and let the treasurer either narrow the range, backfill, or export anyway with `acknowledgeGaps=true` (a warning header, `x-export-coverage-gaps`, is still attached to the acknowledged response). |

**Caveat:** Excel can silently drop leading zeros from the `Variabilní symbol` and `Účet protistrany` columns on open. The PDF export below is the authoritative document for a grant audit.

---

#### `GET /teams/:teamId/bank-transactions/export.pdf`

Renders a formal PDF statement of movements in `{ from, to }`, with the club's recipient name, IČO, registered address, and computed IBAN in the header.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `finance:record_payments`

**Query Parameters:** `from`, `to` (optional, `YYYY-MM-DD`), `docLabel` (optional free-text label printed in the header, e.g. a grant contract number)

**Response:** `200 OK` — `application/pdf` attachment (`vypis-{teamId}.pdf`)

**Errors:** `BankSyncForbidden` (403)

Unlike the CSV export, the PDF never fails on coverage gaps — it prints a visible warning banner listing the missing periods instead.

---

#### `GET /teams/:teamId/members/variable-symbols/suggest`

Proposes a `{year}{seq3}` variable symbol for every active member who does not have one yet, without writing anything.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `member:edit` or `finance:manage_fees`

**Response:** `200 OK` — `VariableSymbolSuggestion[]` — `{ memberId, memberName, suggestedVariableSymbol }`

**Errors:** `Forbidden` (403)

---

#### `POST /teams/:teamId/members/variable-symbols/assign`

Applies a batch of variable-symbol assignments (typically the output of `suggest`, after treasurer review).

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** `member:edit` or `finance:manage_fees`

**Request Body:** `AssignVariableSymbolsRequest` — `{ assignments: { memberId, variableSymbol }[] }` (non-empty)

**Response:** `200 OK` — `RosterPlayer[]` (the updated members)

**Errors:** `Forbidden` (403), `VariableSymbolTaken` (409)

---

#### `GET /teams/:teamId/fees/:feeId/assignments/:assignmentId/qr.png`

Renders a SPAYD payment QR code (PNG) for one fee assignment, sized to the assignment's outstanding balance.

**Auth:** Bearer token (AuthMiddleware) · **Required Permission:** the caller is the assignment's own member, or holds `finance:record_payments` (the QR embeds a member's variable symbol, which is enough to deliberately mis-credit a payment to them)

**Response:** `200 OK` — `image/png` bytes

**Errors:**

| Tag | Status | When |
|---|---|---|
| `BankSyncForbidden` | 403 | Caller is neither the assignment's own member nor holds `finance:record_payments` |
| `BankSyncNotConfigured` | 404 | The team has no bank-sync configuration to build an IBAN from |
| `AssignmentNotFound` | 404 | Assignment does not exist, or does not belong to `feeId`/`teamId` |

---

#### `GET /teams/:teamId/my-topup`

Returns the caller's own standing payment code — the club's account plus the caller's variable symbol, with no amount and no due date, so a member can send any amount at any time. Unlike `getAssignmentQrPng` there is no `memberId` param: a caller can only ever fetch their own code.

Every field degrades to `None` independently rather than erroring: a club with no bank account configured, or a member with no variable symbol yet, gets a `MyTopupView` with `iban`/`variableSymbol`/`qrPngDataUrl` all `None` so the page can render "not set up yet" instead of a broken code. A QR render failure is treated the same way (`qrPngDataUrl: None`) rather than a `500` — the account number and variable symbol printed below the code are enough to pay by hand.

**Auth:** Bearer token (AuthMiddleware) · any active team member

**Response:** `200 OK` — `MyTopupView`

**Errors:** `BankSyncForbidden` (403)

---

### 38. Event Type

**Source:** `packages/domain/src/api/EventTypeApi.ts`

The per-team catalogue of event types. Every team is seeded with six default rows — one per `kind` (`training`, `match`, `tournament`, `meeting`, `social`, `other`), each with `name: null` (renders the built-in translated label). Teams can add more rows of any `kind`, rename any row, recolour it, and reorder the list; `kind` itself is immutable once a row is created — it is what drives behaviour (personal-channel bucket routing, training-type/claim flows, workout generation), while `name`/`color`/`position` are presentation only. See the root `AGENTS.md` "Event Types" section for the full ownership model.

The `canAdmin` flag in the list response tells the caller whether the authenticated user holds `team:manage` (event type management reuses that permission — there is no separate `event-type:*` permission set, so Captains cannot reach event type management even though they can manage training/activity types).

#### Schemas

`EventTypeInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `eventTypeId` | `EventTypeId` | No | Event type ID |
| `teamId` | `TeamId` | No | Owning team |
| `name` | `string \| null` | Yes | Team's custom name; `null` means "render the built-in translated label for `kind`" |
| `kind` | `EventTypeKind` | No | `"training"`, `"match"`, `"tournament"`, `"meeting"`, `"social"`, or `"other"` — immutable once the row exists |
| `color` | `EventTypeColor` | No | One of 13 named colours (`blue`, `emerald`, `purple`, `amber`, `cyan`, `rose`, `indigo`, `teal`, `red`, `orange`, `slate`, `pink`, `gray`) |
| `position` | `number` | No | Display order; presentation only — never used to resolve a `kind` to a row |
| `usageCount` | `number` | No | Number of events currently pointing at this row |

---

#### `GET /teams/:teamId/event-types`

Lists a team's active (non-archived) event types, ordered by `position`. Membership-only (no `team:manage` requirement) so the event create/edit pickers can load the catalogue without a second, permission-gated call.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `EventTypeListResponse`

| Field | Type | Description |
|---|---|---|
| `canAdmin` | `boolean` | Whether the caller holds `team:manage` and may create/update/delete/reorder |
| `eventTypes` | `EventTypeInfo[]` | Active event types only — an archived-but-still-referenced type is rendered client-side from the event's own denormalised fields, not returned here |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventTypeForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/event-types`

Creates a new team event type. Requires `team:manage`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `CreateEventTypeRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `EventTypeName` | Yes | 1–50 characters; unique within the team, case-insensitive, among active types |
| `kind` | `EventTypeKind` | Yes | Immutable once created — cannot be changed by a later update |
| `color` | `EventTypeColor` | Yes | Display colour |

**Response:** `201 Created` — `EventTypeInfo` (placed at `position = max + 1`)

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventTypeForbidden` | 403 | Missing `team:manage` permission |
| `EventTypeNameAlreadyTaken` | 409 | Name already used by an active type in this team (case-insensitive) |

---

#### `PATCH /teams/:teamId/event-types/:eventTypeId`

Updates a team event type's name and/or color. Requires `team:manage`. There is no `kind` field on this request — `kind` cannot be changed once a type exists.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventTypeId` | `EventTypeId` (string) | Event type ID |

**Request Body:** `UpdateEventTypeRequest` (all fields optional)

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `EventTypeName` | No | New display name |
| `color` | `EventTypeColor` | No | New display colour |

**Response:** `200 OK` — `EventTypeInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventTypeForbidden` | 403 | Missing `team:manage` permission |
| `EventTypeNotFound` | 404 | Event type does not exist, or does not belong to `teamId` |
| `EventTypeNameAlreadyTaken` | 409 | Name already used by another active type in this team (case-insensitive) |

---

#### `DELETE /teams/:teamId/event-types/:eventTypeId`

Archives (never hard-deletes) a team event type. Requires `team:manage`. Rejected when this is the team's last active type — archiving it would make event creation impossible. An archived type still renders correctly on every event that references it; it just disappears from the create/edit pickers and from `GET /teams/:teamId/event-types`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventTypeId` | `EventTypeId` (string) | Event type ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventTypeForbidden` | 403 | Missing `team:manage` permission |
| `EventTypeNotFound` | 404 | Event type does not exist, or does not belong to `teamId` |
| `EventTypeLastRemaining` | 409 | This is the team's last active event type |

---

#### `POST /teams/:teamId/event-types/reorder`

Reorders a team's active event types. Requires `team:manage`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `ReorderEventTypesRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `eventTypeIds` | `EventTypeId[]` | Yes | The full list of the team's active event type IDs, in the desired display order |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventTypeForbidden` | 403 | Missing `team:manage` permission |
| `EventTypeReorderInvalid` | 400 | The list contains a duplicate id, a foreign/unknown id, or a length that doesn't match the team's current active-type count |

`position` is presentation only — reordering never changes which row a bare `kind` resolves to on event create/update (see `events_sync_event_type()` in `docs/database.md`).

---

### 39. Membership Plan

**Source:** `packages/domain/src/api/MembershipPlanApi.ts`

Slice 1 of "Setup memberships" — the per-team catalogue of membership tiers (pricing and lifecycle only). Every team is seeded with one default plan (`name: null`, renders the built-in translated label, zero price, `'CZK'`). A captain can add more plans, edit any plan's pricing, promote a different plan to be the team's default, and archive a plan that is no longer offered. Slice 2 lets a player pick which plan they want, with an optional deadline after which selection closes (`selectMembershipPlan` / `setMembershipSelectionDeadline` below). Slice 4 lets a manager assign or bulk-move members onto a plan directly — including after the selection deadline has passed (`assignMembershipPlan` / `reassignMembershipPlan` below).

**Seasons.** As of migration `1793900000_create_seasons.ts` the selection deadline, the expiry that closes selection, and the free-trainings anchor are all properties of a team-wide `seasons` row (`docs/database.md` § 12), not of `teams` or of a plan. Only two seasons are ever addressable from the API: the **current** one (greatest `starts_at <= now()`), owned by `setMembershipSelectionDeadline`, and the **next** one (earliest `starts_at > now()`), owned by the new `upsertNextSeason` below — there is no list, create, or delete endpoint; the next-season slot IS the create path. Selection is open when the **governing** season — of `current`/`next`, the first that is OPEN, else `current`, else `next` — has a `selectionDeadline` and a `seasonExpiresAt` that are each either absent or still in the future; both are carried separately end to end because one instant cannot tell "deadline passed" (ask an admin) from "season ended" (keep your plan until the next one starts).

Permissions deliberately follow the **finance**, not the **team**, boundary: listing is membership-gated only (`canManage` in the response tells the caller whether they may mutate), while create/update/setDefault/delete/setMembershipSelectionDeadline/upsertNextSeason/assignMembershipPlan/reassignMembershipPlan all require `finance:manage_fees` — the same permission `fees` uses. This is not `team:manage`: pricing is a finance decision, and gating it on `team:manage` would lock out the Treasurer, the role that exists specifically to own money. By default Admin and Treasurer hold `finance:manage_fees`; a team that wants its Captain to manage plans grants the permission through the existing per-team role editor — no migration needed. **A Captain does not hold `finance:manage_fees` by default**, so cannot assign or bulk-move members even though it holds `member:view`. `selectMembershipPlan` is the one exception: it is membership-gated only, since any member picks their own plan.

#### Schemas

`MembershipPlanInfo`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `membershipPlanId` | `MembershipPlanId` | No | Plan ID |
| `teamId` | `TeamId` | No | Owning team |
| `name` | `string \| null` | Yes | Plan's display name; `null` means "render the built-in translated label" (only ever true for the seeded default plan) |
| `priceMinor` | `number` | No | Price in minor units (e.g. cents) |
| `currency` | `string` | No | ISO 4217 code |
| `pricePerTrainingMinor` | `number` | No | Per-training price in minor units, for pay-per-training plans |
| `freeTrainingsIncluded` | `number` | No | Trainings included at no charge PER SEASON, not per billing period and no longer all-time — the allowance is consumed once per season and resets at every rollover. It is counted from the governing season's `startsAt` (see `currentSeason`/`nextSeason` below), not from a column on the plan — this reverses the "consumed once, all-time" rule of an earlier release, as a deliberate product decision: an allowance is now a per-season budget, not a lifetime one. `0` means every attended training is billed. Tolerantly decoded: an old client omitting the key reads `0` |
| `expiresAt` | `null` (always) | Yes | **Dead field, kept for exactly one release.** Expiry is a property of the team's season now (`seasonExpiresAt` in `MembershipPlanListResponse` below), never of a plan; the server always encodes `null` here regardless of what is stored. A future release deletes this field |
| `isDefault` | `boolean` | No | Whether this is the team's current default plan |

`MembershipPlanRequest` — the shared create/update payload, full-replace semantics (a `PATCH` re-sends every field, including `currency` — a partial update omitting it would silently rewrite an EUR plan to whatever the server defaults to):

| Field | Type | Required | Description |
|---|---|---|---|
| `name` | `MembershipPlanName \| null` | Yes | 1–50 characters when set; unique within the team, case-insensitive, among active plans. `null` means "keep rendering the built-in translated label" — the only way to leave (or restore) a plan's stored `name` as `NULL`. A `PATCH` that omits a name the plan already had therefore CLEARS it back to the built-in label, not an error; the caller must resend the existing name to keep it |
| `priceMinor` | `number` | Yes | Price in minor units |
| `currency` | `string` | Yes | ISO 4217 code |
| `pricePerTrainingMinor` | `number` | Yes | Per-training price in minor units |
| `freeTrainingsIncluded` | `number` | No | 0–999. Trainings included free, once PER SEASON, counted from the governing season's start — not per billing period, and no longer all-time. **Optional key — an absent key means "keep the stored value"** (0 on a create, where there is nothing stored). Web deploys last, so old bundles omit this key for the whole rollout window; a required field would `400` every one of their saves and a decoding default of `0` would silently zero the allowance on this full-row overwrite. Unlike `MembershipPlanInfo.freeTrainingsIncluded`, which is tolerantly decoded to `0` on the READ side — the asymmetry is deliberate. Sending `0` explicitly still clears the allowance. Accepted on a plan whose `pricePerTrainingMinor` is `0` and simply has no effect there — the charge engine's `price_per_training_minor > 0` gate already makes it a no-op, and rejecting it would break the legitimate "set the allowance, then set the price" edit order |

No `expiresAt` key — **removed from this release's API**. Expiry is a property of the team's season now, set via `PUT /teams/:teamId/membership-selection-deadline` (current season) or `PUT /teams/:teamId/seasons/next` (next season) below, never via this payload. An already-loaded bundle that still sends the key is silently ignored (`onExcessProperty` defaults to `"ignore"`), not rejected.

`MembershipPlanAssignment` — one row per active member, only ever populated when the caller can manage (see `assignments` below):

| Field | Type | Nullable | Description |
|---|---|---|---|
| `memberId` | `TeamMemberId` | No | The member's `team_members` row id |
| `displayName` | `string` | No | Server-resolved display name (name, else Discord nickname/display name, else username) — same resolver as the roster page |
| `membershipPlanId` | `MembershipPlanId \| null` | Yes | The member's own RAW chosen/assigned plan; `null` means never picked/assigned — NOT "on the default plan", same raw-not-resolved stance as `selectedPlanId` above |

`SeasonInfo` — the RAW column values of ONE season, used to seed the manager's form inputs (`currentSeason`/`nextSeason` on `MembershipPlanListResponse` below). Every field is the column itself, never a derivation:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `startsAt` | `string` (ISO datetime) | No | When this season starts |
| `selectionDeadline` | `string \| null` (ISO datetime) | Yes | `null` means selection never closes on a deadline for this season |
| `expiresAt` | `string \| null` (ISO datetime) | Yes | `null` means the season never ends on its own. Carried separately from `selectionDeadline`, never collapsed into a single instant — a consumer that sees one date cannot tell "deadline passed" from "season ended" |

---

#### `GET /teams/:teamId/membership-plans`

Lists a team's active (non-archived) plans, the team's default plan first, then by creation order. Membership-only (no `finance:manage_fees` requirement) so any member can see the catalogue — a later slice needs a player to browse plans to choose one.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Response:** `200 OK` — `MembershipPlanListResponse`

| Field | Type | Description |
|---|---|---|
| `canManage` | `boolean` | Whether the caller holds `finance:manage_fees` and may create/update/archive/set-default |
| `plans` | `MembershipPlanInfo[]` | Active plans only, default plan first |
| `selectedPlanId` | `MembershipPlanId \| null` | The caller's own RAW chosen plan (`team_members.membership_plan_id`); `null`/absent means never picked one, NOT "on the default plan" — the web resolves the effective plan from `plans` itself |
| `selectionDeadline` | `string \| null` (ISO datetime) | **Display only, never write it back.** The GOVERNING season's raw deadline (of `currentSeason`/`nextSeason`, the first that is open, else `currentSeason`, else `nextSeason`) — no longer `teams.membership_selection_deadline`. `null`/absent means selection is always open |
| `seasonExpiresAt` | `string \| null` (ISO datetime) | **Display only, never write it back.** The same governing season's expiry, carried separately from `selectionDeadline` so the caller can tell "deadline passed" (ask an admin) from "season ended" (keep your plan until the next one). `null`/absent means the governing season never ends on its own |
| `currentSeason` | `SeasonInfo \| null` | **Seeding only** — the RAW current-season row (greatest `startsAt <= now()`), for the manager's form. `null`/absent means every season this team has is still in the future. Written back by `PUT /teams/:teamId/membership-selection-deadline` below |
| `nextSeason` | `SeasonInfo \| null` | **Seeding only** — the RAW next-season row (earliest `startsAt > now()`), for the manager's form. `null`/absent means no season is queued — the state the "start a new season" affordance exists for. Written back by `PUT /teams/:teamId/seasons/next` below |
| `assignments` | `MembershipPlanAssignment[]` | Who is on which plan, one row per active member. **Empty unless `canManage`** — privileged data, so a non-manager always sees `[]` regardless of the team's actual roster. Absent on the wire decodes to `[]` too (forward-compat default) |

`currentSeason`/`nextSeason` and `selectionDeadline`/`seasonExpiresAt` are deliberately two SEPARATE pairs, not one: the first two seed the manager's two editable date boxes (one block, one row, one Save — a box seeded from one season and saved into the other would silently overwrite the wrong row); the second two are the member-facing notice and are never fed back into any request.

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Not a member of this team |

---

#### `POST /teams/:teamId/membership-plans`

Creates a new membership plan. Requires `finance:manage_fees`. Self-healing default: if the team has no active default plan at all (never expected in normal operation), the newly created plan becomes the default automatically.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `MembershipPlanRequest`

**Response:** `201 Created` — `MembershipPlanInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNameAlreadyTaken` | 409 | Name already used by another active plan in this team (case-insensitive) |

---

#### `PATCH /teams/:teamId/membership-plans/:membershipPlanId`

Full-replace update of a plan's name and pricing. Requires `finance:manage_fees`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `membershipPlanId` | `MembershipPlanId` (string) | Plan ID |

**Request Body:** `MembershipPlanRequest`

**Response:** `200 OK` — `MembershipPlanInfo`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNotFound` | 404 | Plan does not exist, or does not belong to `teamId` |
| `MembershipPlanNameAlreadyTaken` | 409 | Name already used by another active plan in this team (case-insensitive) |

---

#### `PUT /teams/:teamId/membership-plans/:membershipPlanId/default`

Promotes a plan to be the team's default, demoting the previous default. Requires `finance:manage_fees`.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `membershipPlanId` | `MembershipPlanId` (string) | Plan ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNotFound` | 404 | Plan does not exist, does not belong to `teamId`, or is archived (an archived plan can never become the default) |

---

#### `DELETE /teams/:teamId/membership-plans/:membershipPlanId`

Archives (never hard-deletes) a membership plan. Requires `finance:manage_fees`. Rejected when the plan is the team's current default — a captain must promote another plan first.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `membershipPlanId` | `MembershipPlanId` (string) | Plan ID |

**Request Body:** None

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNotFound` | 404 | Plan does not exist, or does not belong to `teamId` |
| `MembershipPlanIsDefault` | 409 | This is the team's current default plan |

---

#### `PUT /teams/:teamId/me/membership-plan`

Slice 2 of "Setup memberships". The caller picks which plan they're on. Self-service only — membership-gated, **no** `finance:manage_fees` requirement — and there is no member id in the payload; the caller's own membership row (from `requireMembership`) is the only handle, so there is nothing to forge. Mirrors the path shape of `PATCH /teams/:teamId/me/event-preferences` (`TeamApi.ts`).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `SelectMembershipPlanRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `membershipPlanId` | `MembershipPlanId` | Yes | The plan to select |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Not a member of this team |
| `MembershipPlanNotFound` | 404 | Plan does not exist, does not belong to `teamId`, or is archived |
| `MembershipSelectionClosed` | 409 | The GOVERNING season's window is shut — either its `selectionDeadline` or its `seasonExpiresAt` has passed |

Every real precondition (membership, team match, active membership row, deadline, plan tenancy/archived) lives in one atomic `UPDATE ... WHERE` in `MembershipPlansRepository.selectMembershipPlan` — never a preceding read-then-check. On zero rows affected, the handler re-reads the caller's own selection once to choose between `404` and `409`; this classification is best-effort under concurrency (a captain changing the deadline between the write and the re-read can pick the less-precise error), but it can never produce a wrong write.

---

#### `PUT /teams/:teamId/members/:memberId/membership-plan`

Slice 4 of "Setup memberships". The manager-side sibling of `selectMembershipPlan` — a Treasurer or Admin sets (or clears) another member's plan directly. Requires `finance:manage_fees`. Deliberately **bypasses `membership_selection_deadline`**: the deadline binds members, not managers, and fixing stragglers after the lock is the point of this endpoint.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `memberId` | `TeamMemberId` (string) | The member being assigned |

**Request Body:** `AssignMembershipPlanRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `membershipPlanId` | `MembershipPlanId \| null` | Yes | The plan to assign; `null` clears the member back to the team default |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNotFound` | 404 | The plan does not exist/does not belong to `teamId`/is archived, OR the member does not exist/is inactive/belongs to another team — one 404 covers both, there is no deadline to distinguish them and both mean "reload the page" |

Every precondition lives in one atomic `UPDATE ... WHERE` — same shape as `selectMembershipPlan`, minus the deadline clause. No re-read.

---

#### `POST /teams/:teamId/membership-plan-reassign`

Bulk "move everyone from plan A to plan B" (or from/to the team default). Requires `finance:manage_fees`. One atomic `UPDATE`, not a client-side loop over individual `assignMembershipPlan` calls — a partial failure partway through a loop would leave a half-moved team with no record of which half moved. Flat path, not nested under `/membership-plans/...`, for the same reason as `membership-selection-deadline` above: both plan ids live in the payload, where either may be `null`, which a path segment cannot express.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `ReassignMembershipPlanRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `fromMembershipPlanId` | `MembershipPlanId \| null` | Yes | Source plan. `null` matches members who never picked/were never assigned one (matched with `IS NOT DISTINCT FROM`, so it actually matches `NULL` rows) — a DIFFERENT population from the default plan's own id. May name an **archived** plan; sweeping members off an archived plan is the most valuable bulk case there is |
| `toMembershipPlanId` | `MembershipPlanId \| null` | Yes | Target plan. `null` clears every matched member back to the team default. Must be an active (non-archived) plan otherwise |

**Response:** `200 OK` — `ReassignMembershipPlanResponse`

| Field | Type | Description |
|---|---|---|
| `movedCount` | `number` | Number of members actually moved. `0` is a legitimate success (e.g. nobody matched the source) — it is never itself an error |

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `MembershipPlanNotFound` | 404 | `toMembershipPlanId` names a plan that does not exist, does not belong to `teamId`, or is archived. Only checked when the `UPDATE` affects zero rows and a target was specified — an unmatched **source** is not an error, it just moves nobody |

A member already on the target plan is not re-counted: the `UPDATE`'s `WHERE` requires the current plan to differ from the target, so `movedCount` never inflates from a no-op match. This does not immediately change any in-progress training charges — `training_period_charges` recomputes lazily on the next attendance write in the current billing period; past periods are frozen. Editing the PLAN itself is different: changing `pricePerTrainingMinor` or `freeTrainingsIncluded` fires `membership_plans_pricing_recompute_trg`, which recomputes the team's CURRENT period immediately (past periods stay frozen — `recompute_training_period_fees` returns early for them). The free-trainings allowance itself is anchored on the governing SEASON's start, not on the plan — editing a plan's allowance does not move that anchor; only inserting a new season does (see `PUT /teams/:teamId/seasons/next` below). Moving MEMBERS between plans still recomputes lazily, because that write lands on `team_members`, which has no such trigger.

---

#### `PUT /teams/:teamId/membership-selection-deadline`

Writes the team's **CURRENT** season's slot — the one with the greatest `startsAt` not after now(). Requires `finance:manage_fees` — deliberately not `team:manage`, same reasoning as create/update/archive above. Not nested under `/membership-plans/...` to avoid colliding with the `:membershipPlanId` path segment. The path keeps its pre-seasons name even though it now also writes an expiry — renaming it would strand every already-loaded bundle for the whole rollout window, and the name is still accurate about the key that matters to those bundles. There is deliberately no `startsAt` in the payload: a running season's start is history, and a date box that could move it would re-price the open billing month with no confirmation — start dates are only ever editable on the NEXT slot (`upsertNextSeason` below).

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `SetSelectionDeadlineRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `deadline` | `string \| null` (ISO datetime) | Yes | `null` clears the deadline (selection stays open indefinitely) |
| `expiresAt` | `string \| null` (ISO datetime) | No | **Optional key — an absent key means "keep the stored value"**; `null` explicitly clears it (the season never ends on its own). Old bundles that predate this key omit it, so it must not be required |
| `currentSeasonStartsAt` | `string` (ISO datetime) | No | Optimistic-concurrency check, not a write target: the `startsAt` of the `currentSeason` object the form was seeded from. If the team's current season has since changed (a rollover happened while the tab was open), the request fails with `409 CurrentSeasonChanged` rather than silently overwriting the new season's dates. **Only checked when sent** — an old bundle that predates this key omits it and gets today's behaviour: a team with no current season at all is a silent `204`, same as before this field existed |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `CurrentSeasonChanged` | 409 | `currentSeasonStartsAt` was sent and no longer names the team's current season — the page is stale; refetch before retrying |

---

#### `PUT /teams/:teamId/seasons/next`

Writes the team's **NEXT** season's slot — the one with the EARLIEST `startsAt` after now(). Requires `finance:manage_fees`, same gate as every other mutating endpoint in this section. The slot IS the identity: a double-submit with the same values rewrites the same row and still returns `204`, which is why there is no separate create endpoint and no "already exists" conflict. There is no `GET`, list, or delete for a season — `GET /teams/:teamId/membership-plans` already carries both seasons, and nothing in this release deletes one.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |

**Request Body:** `UpsertNextSeasonRequest`

| Field | Type | Required | Description |
|---|---|---|---|
| `startsAt` | `string` (ISO datetime) | Yes | Must be strictly in the future — this is what makes the request structurally incapable of addressing the running season's row |
| `deadline` | `string \| null` (ISO datetime) | Yes | `null` means this season has no selection deadline |
| `expiresAt` | `string \| null` (ISO datetime) | Yes | `null` means this season never ends on its own. This endpoint is new, so unlike `SetSelectionDeadlineRequest` neither date key is optional — every save sends the whole block |

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `MembershipPlanForbidden` | 403 | Missing `finance:manage_fees` permission |
| `SeasonStartNotInFuture` | 400 | `startsAt` is at or before now() — a value the form's own `min` attribute should already have rejected. `400`, not `409`: the slot is "the earliest FUTURE season", so a non-future start does not collide with anything, it simply fails to name the slot |

Starting a season with a mid-month `startsAt` resets that whole month's free-trainings allowance the moment it is created, because the allowance is counted from the governing season's start — see `docs/database.md` § 12's `seasons` notes.

---

### 40. Event Attendance

**Source:** `packages/domain/src/api/EventAttendanceApi.ts`

Slice 3a of "Setup memberships" — the billing source of truth. Nothing previously recorded that a member ATTENDED a training, so nothing could be billed from `membershipPlan.pricePerTrainingMinor` (§ 39). A later slice bills ONLY rows where `event_attendance.confirmed_at IS NOT NULL AND present`; this pair of endpoints is the one write path to that state, gated so only a human who could already edit the event can affirm it.

`GET` is deliberately permissive: any member who can see the event may read the current pre-tick, including the Treasurer (`finance:view`), who holds no event permissions but needs to answer "why was I charged". `PUT` is a **full replace** of the event's confirmed set — every candidate the caller was shown is re-sent in one payload, and every written row gets a fresh `confirmed_at`. There is no partial-confirm endpoint. "This event is confirmed" therefore means "it has any confirmed row for it", unambiguously.

For a non-training event, `GET` returns `200` with `canConfirm: false`, no `confirmedAt`, and an empty `entries` list — never `403`/`404` — because the web loader calls this endpoint for every event on a team's calendar, and the overwhelming majority aren't trainings.

#### Schemas

`EventAttendanceEntry`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `teamMemberId` | `TeamMemberId` | No | Candidate member |
| `displayName` | `string` | No | Resolved display name (profile name → Discord nickname → Discord display name → username) |
| `rsvpResponse` | `'yes' \| 'no' \| 'maybe' \| 'coming_later' \| null` | Yes | The member's own `event_rsvps` response, if any |
| `present` | `boolean` | No | The stored value once a captain has confirmed; otherwise the live RSVP pre-tick (`response` is `yes`/`coming_later`), defaulting to `false` when neither exists |

`EventAttendanceResponse`:

| Field | Type | Nullable | Description |
|---|---|---|---|
| `canConfirm` | `boolean` | No | Whether the caller holds the write gate below — same boolean the `PUT` enforces |
| `confirmedAt` | `string \| null` (ISO datetime) | Yes | `null` means nobody has confirmed this event yet; otherwise the event has at least one confirmed row |
| `entries` | `EventAttendanceEntry[]` | No | One row per candidate member — see the candidate population note below |

`ConfirmAttendanceRequest` — full-replace payload:

| Field | Type | Required | Description |
|---|---|---|---|
| `entries` | `{ teamMemberId: TeamMemberId; present: boolean }[]` | Yes | Every candidate shown to the caller, with the final present/absent tick for each |

**Candidate population** (server-side, not part of the wire schema): the same member cohort `EventRsvpsRepository`'s missed-RSVP reminder population uses — active members of the event's member group (or the whole team when unset), holding a role that has ever been the team's default (`was_default`, or the built-in `Player`) — MINUS that population's `missed_rsvps` targeting filter (which exists only to cap reminder spam and would silently drop members from a billing list), PLUS two escape hatches: any member with an `event_rsvps` row for this event, and any member with an existing `event_attendance` row for this event, so real evidence is never hidden by a later role/group change.

#### `GET /teams/:teamId/events/:eventId/attendance`

Returns the current attendance state for an event: stored confirmations where they exist, the live RSVP pre-tick otherwise.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Response:** `200 OK` — `EventAttendanceResponse`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventAttendanceForbidden` | 403 | Not a member of this team, or (for a training event) missing both the write gate and `finance:view` |
| `EventAttendanceEventNotFound` | 404 | Event does not exist, or does not belong to `teamId` |

#### `PUT /teams/:teamId/events/:eventId/attendance`

Confirms attendance for a training. Full replace: every listed entry is written with a fresh `confirmed_at`; a member the caller does not include is left as it was (never cleared implicitly — the caller is expected to resend every candidate it was shown).

Requires `event:edit` **and** (`team:manage` **or** membership of the event's owner group) — the same expression `GET /teams/:teamId/events/:eventId` uses for `canEdit`, but deliberately *not* that endpoint's `EventDetail.canEdit` field itself: `canEdit` is additionally gated on the event still accepting RSVP changes, which is false for every event that has started — i.e. false for exactly the events attendance can be confirmed on.

The event itself must be a `'training'`, not `'cancelled'`, and started (`start_at <= now()`) — enforced atomically in the same statement as the write, not a preceding check, so a concurrent cancellation cannot land between the check and the write.

**Auth:** Bearer token (AuthMiddleware)

**Path Parameters:**

| Name | Type | Description |
|---|---|---|
| `teamId` | `TeamId` (string) | Team ID |
| `eventId` | `EventId` (string) | Event ID |

**Request Body:** `ConfirmAttendanceRequest`

**Response:** `204 No Content`

**Errors:**

| Tag | Status | When |
|---|---|---|
| `EventAttendanceForbidden` | 403 | Not a member of this team, or missing the write gate |
| `EventAttendanceEventNotFound` | 404 | Event does not exist, or does not belong to `teamId` |
| `EventAttendanceNotConfirmable` | 409 | The event is not a training, is cancelled, or has not started yet |

---

## RPC API

The RPC API is an internal HTTP endpoint used exclusively for communication between the Discord bot and the server. It is not intended for external consumption.

**Endpoint:** `{RPC_PREFIX}/` (configurable via the `RPC_PREFIX` environment variable; defaults to empty string in development)

**Protocol:** Effect RPC over HTTP (`@effect/rpc`)

**Transport:** All requests are HTTP POST with a JSON payload. The bot acts as the RPC client; the server acts as the RPC handler.

### RPC Groups

#### BotInfo

Allows the Discord bot to report its running version to the server and retrieve the server version.

| Method | Payload / Returns | Description |
|---|---|---|
| `BotInfo/ReportBotInfo` | `{ version: string }` → `void` | Called by the bot at startup to store the bot's running version in the server's `BotInfoStore`. The stored value is served via `GET /api/version`. |
| `BotInfo/GetServerVersion` | `void` → `string` | Called by the bot's `/info` slash command to retrieve the server's running version (`APP_VERSION`). |

#### Guild

Handles Discord guild lifecycle events.

| Method | Payload | Description |
|---|---|---|
| `Guild/RegisterGuild` | `guild_id`, `guild_name` | Registers a new guild (team) when the bot joins a server |
| `Guild/UnregisterGuild` | `guild_id` | Unregisters a guild when the bot is removed |
| `Guild/IsGuildRegistered` | `guild_id` | Checks whether a guild is registered; returns `boolean` |
| `Guild/SyncGuildChannels` | `guild_id`, `channels[]` | Syncs the channel list for a guild |
| `Guild/ReconcileMembers` | `guild_id`, `members[]` | Reconciles the server member list with the database. Deliberately does not emit group-channel-role `member_added` events per member — that only happens on the `Guild/RegisterMember` path below (see `docs/discord-bot.md`'s `GUILD_MEMBER_ADD` section for why, and the accepted gap it leaves for members first observed here). |
| `Guild/RegisterMember` | `guild_id`, `discord_id`, `username`, `avatar`, `roles[]` | Registers a new member who joined the server. When called from the `GUILD_MEMBER_ADD` gateway handler (payload `source: 'member_add'`), also grants Discord channel roles for every group the member already belongs to (plus active ancestors) whose role they don't already hold, independent of any invite — see `docs/discord-bot.md` for detail. The response's `WelcomeMeta` (when present) additionally carries top-level `profile_complete`, `profile_gate_enabled` (the team's `require_complete_profile`, skipped/`false` on the `Guild/ReconcileMembers` path since that caller discards the result), and `verify_locale` (`teams.onboarding_locale`) — present regardless of whether a `welcome` block is set, since a member who joined through a plain (non-Sideline-minted) Discord invite gets `welcome: None` and needs these fields to drive the unverified-role/verify-channel flow on a join with no welcome embed at all. |
| `Guild/RemoveMember` | `guild_id`, `discord_id` | Deactivates a member who left the Discord guild (triggered by `GUILD_MEMBER_REMOVE`). Resolves the team by `guild_id` and the user by `discord_id`. No-op when the member is not found or is already inactive. Protected: the last active `team:manage` holder is never deactivated (logs a warning and skips). On success, runs `deactivateMemberAndCascade` in a per-team advisory-locked transaction: emits `member_removed` channel-sync events for all rosters and groups (including ancestor groups), deactivates the `team_members` row, and hard-deletes all group and roster memberships. |
| `Guild/GetGuildsNeedingPersonalProvisioning` | `limit` → `Snowflake[]` | Returns guild IDs where `discord_personal_events_category_id` is set in team settings and at least one active member has no personal channel row or no Discord channel ID yet |
| `Guild/GetPersonalEventsCategory` | `guild_id` → `Snowflake \| null` | Returns the team's configured personal-events category channel ID, or null if the feature is not enabled |
| `Guild/GetMembersNeedingPersonalChannel` | `guild_id`, `limit` → `{ team_id, team_member_id, discord_id, name, channel_format, bucket }[]` | Lists (member, desired bucket) pairs still missing a provisioned channel — one row per missing bucket, so a split member with two missing channels appears twice. `bucket` is `all` for a combined-mode member, or one of `training`/`tournament`/`other` for a split member. Respects `discord_personal_events_group_id` restriction when set; `name` is the member's best-effort display name for the `{name}` channel-format placeholder; `channel_format` is the team's configured `discord_personal_events_channel_format` template |
| `Guild/GetPersonalChannelsToDeprovision` | `guild_id`, `limit` → `{ team_id, team_member_id, discord_channel_id, bucket }[]` | Lists provisioned channels that should be torn down. Returns the union of three sets: (a) active members outside the configured `discord_personal_events_group_id` group (empty when no group restriction is set) — loses every bucket, not gated; (b) inactive members still holding a personal channel (e.g. after `Guild/RemoveMember` cascade deactivation) — loses every bucket, not gated; and (c) channels outside the member's current desired bucket set (i.e. a `personal_channels_split` mode flip) — gated so a channel is only listed once every desired bucket for that member already has a provisioned channel, so a stuck provisioning pass never leaves a member with neither the old channel nor the new set. Results are de-duplicated by `team_member_id:bucket`, not by `team_member_id` alone — a split member can have multiple obsolete channels in the same tick. |
| `Guild/ReservePersonalChannel` | `team_id`, `team_member_id`, `bucket` → `{ reserved: boolean }` | Lease-based claim: `INSERT ... ON CONFLICT DO UPDATE` on `personal_event_channels`, re-claiming (bumping `updated_at`) a NULL reservation whose `updated_at` is more than 15 minutes old so a member abandoned after a failed provisioning attempt gets retried instead of skipped forever; returns `reserved: true` for a fresh insert or a re-claim, `false` if the row is a recent NULL reservation or already provisioned. `bucket` defaults to `all` on decode for rollout compatibility with an older bot. |
| `Guild/SavePersonalChannelId` | `team_id`, `team_member_id`, `discord_channel_id`, `channel_format`, `bucket` | Writes the Discord channel snowflake and the applied channel-name format template back to the `personal_event_channels` row (keyed on `(team_id, team_member_id, bucket)`) after the channel is created |
| `Guild/SavePersonalChannelFormat` | `team_id`, `team_member_id`, `channel_format`, `bucket` | Records the channel-name format template last applied to a member's channel (identified by `bucket`) after a rename, so format-change drift can be detected on subsequent ticks |
| `Guild/GetPersonalChannelsToRename` | `guild_id`, `limit` → `{ team_id, team_member_id, discord_id, discord_channel_id, name, channel_format, bucket }[]` | Lists channels whose name was rendered with a now-outdated format (i.e. `applied_channel_format` differs from the team's current `discord_personal_events_channel_format`); one row per outdated channel, so a split member can appear up to three times; returns the current `channel_format` to apply; empty when all channels are up to date |
| `Guild/MarkTeamPersonalEventsDirty` | `team_id` | Marks all active upcoming events for the team dirty (sets `personal_messages_dirty_at`) so the reconcile loop backfills personal-channel embeds into freshly-provisioned channels; only touches events that are not already dirty |
| `Guild/IdentifyEventsChannel` | `guild_id`, `channel_id`, `discord_user_id` → `{ kind: 'global' \| 'personal' \| 'none', team_id: TeamId \| null, team_member_id: string \| null, is_admin: boolean }` | Classifies a channel for the `/event refresh` subcommand: `personal` if it is the calling Discord user's own personal events channel (with `team_id` and `team_member_id` populated), otherwise `none`. Also returns `is_admin: true` if the calling Discord user holds Sideline's `team:manage` permission on the team (the same check used by the web team-settings pages). Implemented via `PersonalEventChannelsRepository.findOwnedPersonalChannel` for the personal case. The `'global'` kind is never returned as of the remove-global-events-board Release A (the shared events board no longer exists); the literal stays in the schema only for wire compatibility. |
| `Guild/CheckTeamAdmin` | `guild_id`, `discord_user_id` → `{ team_id: TeamId \| null, is_admin: boolean }` | Resolves the calling Discord user's team membership and whether they hold the `team:manage` permission (team admin) for the guild's team. Used by the bot's `/sudo` command and its "Leave sudo" button to authorize admin-only actions without requiring a specific channel context |
| `Guild/BeginSudoSession` | `guild_id`, `discord_user_id`, `system_channel_id`, `audit_message_id`, `started_at` | Persists (upserts) the caller's active `/sudo` session — the audit message's location and start time — in `sudo_sessions`, so the session can later be closed by `Guild/EndSudoSession` via either the "Leave sudo" button or by re-running `/sudo` |
| `Guild/EndSudoSession` | `guild_id`, `discord_user_id` → `{ session: { started_at: DateTime, system_channel_id: Snowflake, audit_message_id: Snowflake } \| null }` | Deletes and returns the caller's active `/sudo` session row (if any), so the bot can locate and close the audit message and report the elapsed duration; returns `session: null` when there was no active session |
| `Guild/DeletePersonalChannel` | `team_id`, `team_member_id`, `bucket` → `Snowflake \| null` | Deletes the row for the given bucket and returns the Discord channel ID so the caller can delete it in Discord |
| `Guild/ListPersonalChannelsForEvent` | `event_id` → `{ team_member_id, discord_id, personal_channel_id }[]` | Lists, for each member who has one, the single personal channel that owns this specific event — a member's `all` channel in combined mode, or whichever of their three channels matches the event's bucket in split mode (used during reconcile to know which channels to post/update embeds in, and by the RSVP reminder handler to link each remaining non-responder's DM to their own personal events channel) |
| `Guild/GetPersonalChannelTargetCategory` | `team_id` → `{ category_id: Snowflake \| null, is_overflow: boolean }` | Returns the category to place the next personal channel into; prefers the latest overflow category if any exist |
| `Guild/AllocatePersonalOverflowCategory` | `team_id` → `{ sequence: number, exists: boolean }` | Inserts a new `personal_event_overflow_categories` row (next sequence number) with `ON CONFLICT DO NOTHING`; returns whether a new row was inserted |
| `Guild/SavePersonalOverflowCategoryId` | `team_id`, `sequence`, `discord_category_id` | Writes the Discord category snowflake back to the overflow row |
| `Guild/ListPersonalOverflowCategories` | `team_id` → `{ sequence: number, discord_category_id: Snowflake }[]` | Lists all provisioned overflow categories for a team in sequence order |
| `Guild/GetAllUpcomingEventsForUser` | `guild_id`, `discord_user_id` → `UpcomingEventsForUserResult` | Returns all upcoming active events for the requesting Discord user with their RSVP status; used by the personal-channel reconcile worker to build the member's personal-channel embed list. Same `my_response` field as `Event/GetUpcomingEventsForUser` (see the Event RPC group below). Result also carries the caller's `show_attendee_list` preference (decoding default `true` for rollout compatibility) so the reconcile worker knows whether to render the attendee list in the personal-channel embed. |

#### Event

Manages event embeds, RSVPs, and event sync outbox processing. As of the remove-global-events-board Release A, the shared "global" events board no longer exists — events live only in personal event channels and the web app. The board/divider RPC methods below (`SaveDiscordMessageId`, `GetDiscordMessageId`, `GetChannelEvents`, `GetChannelDivider`/`SaveChannelDivider`/`DeleteChannelDivider`, `RepointChannelEvents`, `GetUnpostedUpcomingByChannel`, `GetChannelsWithStoredMessages`) are no longer called by the current bot; they are kept server-side only so an older, not-yet-updated bot instance can keep functioning during the rollout, and are removed in Release B.

`EventEmbedInfo`, `ChannelEventEntry`, `GuildEventListEntry`, `UpcomingEventForUserEntry`, and `EventClaimInfo` each additionally carry `event_type_name` (`string \| null`, optional key) and `event_type_color` (`EventTypeColor`, optional key) — wire-compatible additions so a peer on either side of the bot-ships-before-server rollout simply omits/ignores the key. `event_type_name: null` means "render the built-in translated label for the entry's `event_type` kind", the same convention as `EventApi.EventInfo.eventTypeName`.

| Method | Payload / Returns | Description |
|---|---|---|
| `Event/GetUnprocessedEvents` | `limit` → `UnprocessedEventSyncEvent[]` | Polls for outbox events to process |
| `Event/MarkEventProcessed` | `id` | Marks an outbox event as processed |
| `Event/MarkEventFailed` | `id`, `error` | Marks an outbox event as failed |
| `Event/SaveDiscordMessageId` | `event_id`, `discord_channel_id`, `discord_message_id` | Stores the Discord message ID for an event embed |
| `Event/GetDiscordMessageId` | `event_id` → `EventDiscordMessage \| null` | Retrieves the stored Discord message for an event |
| `Event/SubmitRsvp` | `event_id`, `team_id`, `discord_user_id`, `response`, `message` → `SubmitRsvpResult` | Submits an RSVP from the bot; `"coming_later"` and `"maybe"` both require a non-blank `message`, or `RsvpMessageRequired` is returned; result includes late-RSVP flag and optional notification channel. Binds and profile-gate-checks the member (`RsvpProfileIncomplete`) before resolving the event or the deadline — a non-member now fails `RsvpMemberNotFound` where it previously fell through to `RsvpEventNotFound`/`RsvpDeadlinePassed` |
| `Event/GetRsvpMessage` | `event_id`, `team_id`, `discord_user_id` → `string \| null` | Lean read for the "Add/Edit message" modal prefill: returns the member's stored RSVP note, or `null` if none. Called synchronously before opening the modal (a `MODAL` response cannot be deferred), so the bot falls back to an empty modal on `RpcClientError` |
| `Event/GetRsvpCounts` | `event_id` → `RsvpCountsResult` | Returns yes/no/maybe counts for an event; `maybeCount` counts only `"maybe"` responses (`coming_later` is not included and has no count field on this result) |
| `Event/GetEventEmbedInfo` | `event_id` → `EventEmbedInfo \| null` | Retrieves info needed to render the Discord embed |
| `Event/GetChannelEvents` | `discord_channel_id` → `ChannelEventEntry[]` | Lists events posted in a Discord channel |
| `Event/GetRsvpAttendees` | `event_id`, `offset`, `limit` → `RsvpAttendeesResult` | Returns paginated RSVP attendee list; each entry's `response` is the true stored value (`"yes" \| "no" \| "maybe" \| "coming_later"`), ordered yes, coming later, maybe, no |
| `Event/GetRsvpReminderSummary` | `event_id` → `RsvpReminderSummary` | Returns RSVP reminder data including non-responders and yes-attendee list; the yes-attendee list also includes `coming_later` responders (both count as attending) |
| `Event/GetUpcomingGuildEvents` | `guild_id`, `offset`, `limit` → `GuildEventListResult` | Lists upcoming events for a guild (guild-scoped, no per-user RSVP data) |
| `Event/GetUpcomingEventsForUser` | `guild_id`, `discord_user_id`, `offset`, `limit` → `UpcomingEventsForUserResult` | Lists upcoming events with the invoking user's RSVP status; used by `/event list`, the overview show button, and per-user embed pagination. Each entry's `my_response` carries the true stored response (`"yes" \| "no" \| "maybe" \| "coming_later"`); `maybe_count` counts only `"maybe"` and `coming_later_count` (defaults to `0` if absent) counts `"coming_later"` separately. Result also carries the caller's `show_attendee_list` preference, same as `Guild/GetAllUpcomingEventsForUser` above. |
| `Event/GetTrainingTypesByGuild` | `guild_id` → `TrainingTypeChoice[]` | Lists training types for a guild (for autocomplete) |
| `Event/GetEventTypesByGuild` | `guild_id` → `EventTypeChoice[]` | Lists the team's active [event types](#38-event-type) for the `/event create` `type` autocomplete (per-team, custom types cannot be static Discord slash-command `choices`); each entry carries `id`, `kind`, and `name` (`null` = fall back to the kind's built-in translated label) |
| `Event/CreateEvent` | `guild_id`, `discord_user_id`, `event_type`, `event_type_id?`, `title`, `start_at`, ... → `CreateEventResult` | Creates an event from the bot slash command. `event_type` (a `kind` literal) stays **required** — the bot ships before the server, so a new bot may still be talking to an old server that has never heard of `event_type_id`. `event_type_id` is optional (an old bot omits the key entirely, decoded as absent, not an error) |
| `Event/GetChannelDivider` | `discord_channel_id` → `Snowflake \| null` | Returns the stored divider message ID for a channel |
| `Event/SaveChannelDivider` | `discord_channel_id`, `discord_message_id` | Persists or updates the divider message ID |
| `Event/DeleteChannelDivider` | `discord_channel_id` | Removes the stored divider message ID |
| `Event/GetYesAttendeesForEmbed` | `event_id`, `limit`, `member_group_id` → `RsvpAttendeeEntry[]` | Returns up to `limit` attending (`"yes"` or `"coming_later"`) RSVPs filtered to a member group (including descendants); `"maybe"` is not attendance and is excluded |
| `Event/ClaimTraining` | `event_id`, `team_id`, `discord_user_id` → `EventClaimInfo` | Claims an unclaimed training for the invoking user; errors: `ClaimEventNotFound`, `ClaimNotTraining`, `ClaimEventInactive`, `ClaimNotOwnerGroupMember`, `ClaimAlreadyClaimed`, `ClaimProfileIncomplete` (profile-completeness gate, checked immediately after the member bind) |
| `Event/UnclaimTraining` | `event_id`, `team_id`, `discord_user_id` → `EventClaimInfo` | Unclaims a previously claimed training; errors: `ClaimEventNotFound`, `ClaimEventInactive`, `ClaimNotClaimer` |
| `Event/SaveClaimDiscordMessageId` | `event_id`, `channel_id`, `message_id` | Stores the claim-board message ID after posting |
| `Event/SaveClaimThreadId` | `event_id`, `thread_id` | Stores the thread ID created from the claim-board message |
| `Event/GetClaimInfo` | `event_id` → `EventClaimInfo \| null` | Returns claim metadata for a training event |
| `Event/GetOwnerClaimThread` | `team_id`, `owner_group_id` → `Snowflake \| null` | Returns the persistent "Training claims" thread ID for an owner group |
| `Event/SaveOwnerClaimThread` | `team_id`, `owner_group_id`, `thread_id` → `Snowflake \| null` | CAS-saves the claim thread; returns the winning ID (null means caller's value was saved) |
| `Event/ClearOwnerClaimThread` | `team_id`, `owner_group_id` | Clears the stored claim thread ID (called when the thread is deleted) |
| `Event/GetChannelsWithStoredMessages` | — → `{ discord_channel_id, guild_id }[]` | Returns all channels that have a stored event embed message; was used by the bot's `recoverDeletedMessages` startup task, which was removed along with the shared events board in the remove-global-events-board Release A |
| `Event/LinkEventRoster` | `event_id`, `team_id`, `roster_id`, `auto_approve` → `EventRoster` | Links a roster to an event; errors: `EventRosterAlreadyLinked`, `RosterNotFoundForLink`, `EventRosterEventNotFound` |
| `Event/UnlinkEventRoster` | `event_id` | Removes the event–roster link |
| `Event/GetEventRoster` | `event_id` → `EventRoster \| null` | Returns the current event–roster link row |
| `Event/SetEventRosterAutoApprove` | `event_id`, `team_id`, `auto_approve` → `SetAutoApproveResult` | Updates the `auto_approve` flag and runs backfill if toggled ON; result has `added` and `cancelled` counts |
| `Event/SaveEventRosterThreadIfAbsent` | `event_id`, `thread_id` → `Snowflake \| null` | CAS-saves the per-event approval thread ID; returns the winning value |
| `Event/ClearEventRosterThread` | `event_id` | Clears the stored approval thread ID |
| `Event/SaveApprovalRequestMessageId` | `event_id`, `team_member_id`, `message_id` | Stores the Discord message ID of the approval embed for a specific candidate |
| `Event/ApproveRosterRequest` | `event_id`, `team_member_id`, `decided_by_discord_id` → `DecideRosterRequestResult` | Approves a pending roster request from Discord; errors: `RosterRequestNotFound`, `RosterRequestNotPending`, `NotOwnerGroupMember`, `EventRosterEventNotFound` |
| `Event/DeclineRosterRequest` | `event_id`, `team_member_id`, `decided_by_discord_id` → `DecideRosterRequestResult` | Declines a pending roster request from Discord; errors: `RosterRequestNotFound`, `RosterRequestNotPending`, `NotOwnerGroupMember`, `EventRosterEventNotFound` |
| `Event/GetLoggableTrainingEvents` | `guild_id` → `GuildEventListEntry[]` | Returns training events for the guild whose status is `active` or `started` and whose `start_at` is within the past 2 days. Used by the `/training result` autocomplete and command handler. Errors: `GuildNotFound` |
| `Event/RepointChannelEvents` | `team_id`, `old_channel_id`, `new_channel_id` → `MovedEventRow[]` | Atomic CTE UPDATE that reassigns `discord_channel_id` and NULLs `discord_message_id` for all upcoming active events whose current channel matches `old_channel_id` (or `IS NULL` when `old_channel_id` is `None`). Returns one `MovedEventRow` per affected event with the event's previous `discord_message_id` so the caller can delete the old Discord message. Was called by the bot's `handleChannelMoved`, which was deleted in the remove-global-events-board Release A along with the "Global events channel" team setting it repointed. |
| `Event/GetUnpostedUpcomingByChannel` | `discord_channel_id` → `EventId[]` | Returns IDs of all active upcoming events that have `discord_channel_id = $channel` and `discord_message_id IS NULL`, ordered by `start_at` ascending. Was used by `handleChannelMoved` (removed, see above) to enumerate events that needed to be posted to the new channel after a repoint. |

#### Channel

Manages Discord channel mappings and channel sync outbox processing. The outbox uses `entity_type` values `'group'`, `'roster'`, `'managed'`, and `'discord'`. The `'discord'` entity type is emitted for `channel_archived` events triggered by `POST /teams/:teamId/discord-channels/:discordChannelId/archive` (carrying a `discord_channel_archived` event tag) and for `channel_restored` events triggered by `POST /teams/:teamId/discord-channels/:discordChannelId/restore` or the bulk-restore endpoint (carrying a `discord_channel_restored` event tag) — neither type sets `team_channel_id`. The `'managed'` entity type with `event_type = 'channel_updated'` is emitted by `POST /teams/:teamId/discord-channels/:discordChannelId/adopt` (`managed_channel_adopted` event). The `'managed'` entity type with `event_type = 'channel_restored'` is emitted when a managed channel is restored (`managed_channel_restored` event tag). Note: `Channel/ClearManagedChannel` is **not** called after `managed_channel_archived` — the `discord_channel_id` is preserved so that restore can re-activate the link without reprovisioning.

`RosterChannelCreatedEvent` (the domain type decoded from `roster` / `channel_created` outbox rows) carries a `target_category_id` field (`Snowflake | null`) sourced from `channel_sync_events.target_category_id`. When non-null the bot passes `parent_id: target_category_id` to the Discord channel-create call. If the category ID is stale or deleted, the channel-create call fails with a permanent Discord error (any non-429 4xx — e.g. `10003` Unknown Channel, or `50035` Invalid Form Body referencing `parent_id`). The bot then skips the parent and retries the create at the guild root (the root create is itself retried on transient failures). Transient errors (5xx) instead retry with the original `parent_id` intact. Only applies when a new channel is being created; when linking an existing channel (`existing_channel_id` is set) `target_category_id` is ignored.

| Method | Payload / Returns | Description |
|---|---|---|
| `Channel/GetUnprocessedEvents` | `limit` → `UnprocessedChannelEvent[]` | Polls for channel sync outbox events |
| `Channel/MarkEventProcessed` | `id` | Marks a channel sync event as processed |
| `Channel/MarkEventFailed` | `id`, `error` | Marks a channel sync event as failed |
| `Channel/GetMapping` | `team_id`, `group_id` → `ChannelMapping \| null` | Gets the Discord channel mapping for a group |
| `Channel/UpsertMapping` | `team_id`, `group_id`, `discord_channel_id`, `discord_role_id` | Creates or updates a channel mapping. If the group had no `discord_role_id` before this call (i.e. `old_role_id` returned by the SQL upsert is `None`), immediately re-applies all stored `team_channel_access` grants for that group on every already-provisioned managed channel (group-axis reconcile). |
| `Channel/DeleteMapping` | `team_id`, `group_id` | Removes a channel mapping |
| `Channel/GetRosterMapping` | `team_id`, `roster_id` → `ChannelMapping \| null` | Gets the Discord channel/role mapping for a roster |
| `Channel/GetRosterMembers` | `team_id`, `roster_id` → `RosterMemberDiscord[]` | Returns all roster members who have a linked Discord account; scoped to `team_id` — an unknown roster or team mismatch returns an empty array |
| `Channel/GetGroupMembers` | `team_id`, `group_id` → `GroupMemberDiscord[]` | Returns all members of the group and its descendant subgroups who have a linked Discord account; scoped to `team_id` — an unknown group or team mismatch returns an empty array. Uses a recursive CTE so ancestor groups receive the full transitive membership. Called by `handleCreated.ts` to backfill the role after it is resolved |
| `Channel/GetExpectedRoleHolders` | `team_id`, `discord_role_id` → `RosterMemberDiscord[]` | Returns the union of active members across all rosters that share the given `discord_role_id` for the team. Called by `handleRosterRoleReconcile.ts` to determine who should hold the role before computing extras to remove |
| `Channel/UpsertRosterMapping` | `team_id`, `roster_id`, `discord_channel_id`, `discord_role_id` | Creates or updates the Discord channel+role mapping for a roster |
| `Channel/DeleteRosterMapping` | `team_id`, `roster_id` | Removes the roster channel mapping |
| `Channel/UpdateRosterChannel` | `roster_id`, `discord_channel_id` | Updates the `discord_channel_id` on the roster's Sideline record |
| `Channel/GetManagedChannel` | `team_channel_id` → `ManagedChannelMapping \| null` | Returns the `team_id` and current `discord_channel_id` for a managed channel row |
| `Channel/UpsertManagedChannel` | `team_channel_id`, `discord_channel_id` | Writes the provisioned Discord channel ID to `team_channels`; then replays any access grants that were created before the channel was provisioned |
| `Channel/ClearManagedChannel` | `team_channel_id` | Clears the `discord_channel_id` column on the managed channel row (called after delete only; **not** called after archive — the link is preserved so that restore can re-activate the same Discord channel without reprovisioning) |
| `Channel/DeleteManagedChannel` | `team_channel_id` | Hard-deletes the `team_channels` row (reserved for future delete endpoint) |
| `Channel/UpsertMappingRoleOnly` | `team_id`, `group_id`, `discord_role_id` | Creates or updates a role-only mapping (no channel). Performs the same group-axis reconcile as `Channel/UpsertMapping` when a role first appears for the group. |
| `Channel/BackfillMissingGroupRoles` | `team_id` (optional), `limit` (optional, default 20) → `number` | Finds groups that have no `discord_role_id` in `discord_channel_mappings` and have no pending provisioning event, and emits a provisioning event for each. Returns the count of events enqueued. Called by the Channel Backfill Worker on a low-cadence loop to auto-heal groups that were created before their team's Discord link was established (e.g. role-only groups provisioned out of order). |

#### Activity

Handles activity logging and stats retrieval from the bot.

| Method | Payload / Returns | Description |
|---|---|---|
| `Activity/LogActivity` | `guild_id`, `discord_user_id`, `activity_type`, `duration_minutes`, `note`, `logged_at_date` (optional `YYYY-MM-DD`) → `LogActivityResult` | Logs an activity for a member |
| `Activity/GetStats` | `guild_id`, `discord_user_id` → `GetStatsResult` | Returns activity stats for a member |
| `Activity/GetLeaderboard` | `guild_id`, `discord_user_id`, `limit` → `GetLeaderboardResult` | Returns the leaderboard for a guild |

#### Achievement

Manages achievement role mappings and drains the achievement sync outbox.

| Method | Payload / Returns | Description |
|---|---|---|
| `Achievement/GetUnprocessedEvents` | `limit` → `UnprocessedAchievementEvent[]` | Polls for pending achievement outbox events |
| `Achievement/MarkEventProcessed` | `id` | Marks an achievement outbox event as processed |
| `Achievement/MarkEventFailed` | `id`, `error` | Marks an achievement outbox event as permanently failed (not retried) |
| `Achievement/GetRoleMapping` | `team_id`, `achievement_slug` → `Snowflake \| null` | Looks up the Discord role ID mapped to a built-in achievement slug for a team |
| `Achievement/UpsertRoleMapping` | `team_id`, `achievement_slug`, `discord_role_id` | Creates or updates the role mapping for a built-in achievement (legacy; prefer `UpsertBuiltInRoleMapping`) |
| `Achievement/UpsertBuiltInRoleMapping` | `team_id`, `achievement_slug`, `discord_role_id` | Creates or updates the role mapping for a built-in achievement (called by the Role Provision worker after auto-creating the Discord role) |
| `Achievement/UpsertCustomRoleMapping` | `team_id`, `custom_achievement_id`, `discord_role_id` | Creates or updates the role mapping for a custom achievement (called by the Role Provision worker after auto-creating the Discord role) |

#### RoleProvision

Drains the `discord_role_provision_events` outbox. When an admin selects `auto_create` for an achievement's Discord role, the server inserts a provision event; the bot's Role Provision worker picks it up, finds or creates the Discord role by name, and writes the result back.

| Method | Payload / Returns | Description |
|---|---|---|
| `RoleProvision/GetUnprocessedEvents` | `limit` → `UnprocessedRoleProvisionEvent[]` | Polls for pending provision events |
| `RoleProvision/MarkProcessed` | `id` | Marks a provision event as successfully processed |
| `RoleProvision/MarkFailed` | `id`, `error` | Records a provisioning failure |

`UnprocessedRoleProvisionEvent` fields: `id`, `team_id`, `guild_id`, `kind` (`"builtin_achievement" | "custom_achievement"`), `ref_id` (slug or UUID), `desired_name` (role name to create/find).

#### WeeklyChallenge

Drains the `weekly_challenge_sync_events` outbox. Each Monday at 09:00 local team time the server inserts one row per team (for the current week's challenge); the bot's Weekly Challenge Sync worker picks it up, builds an embed, posts it to the configured Discord channel, and marks the event delivered.

| Method | Payload / Returns | Description |
|---|---|---|
| `WeeklyChallenge/GetUnprocessedWeeklyChallengeEvents` | — → `UnprocessedWeeklyChallengeEvent[]` | Polls for outbox events that have not yet been delivered (no client-side limit) |
| `WeeklyChallenge/MarkWeeklyChallengeProcessed` | `eventId`, `deliveredAt` | Marks an event as successfully delivered; records the delivery timestamp |
| `WeeklyChallenge/MarkWeeklyChallengeFailed` | `eventId`, `error` | Records a delivery failure and increments the attempt counter; server enforces a 5-attempt cap |

`UnprocessedWeeklyChallengeEvent` fields: `id` (`UUIDString`), `teamId` (`TeamId`), `challengeId` (`WeeklyChallengeId`), `channelId` (`Discord.Snowflake`), `scheduledFor` (`DateTime.Utc`), `attempts` (`Int`), `title` (`WeeklyChallengeTitle`), `kind` (`"throwing" | "sport"`), `description` (`Option<WeeklyChallengeDescription>` — `OptionFromNullOr`, absent when `null`), `weekStartDate` (`string`, `YYYY-MM-DD`), `weekEndDate` (`string`, `YYYY-MM-DD`).

#### WeeklySummary

Drains the `weekly_summary_sync_events` outbox. Each Sunday at 20:00 local team time the server cron inserts one row per team; the bot's Weekly Summary worker picks it up, builds the embed, posts it to the configured Discord channel, and marks the event delivered.

| Method | Payload / Returns | Description |
|---|---|---|
| `WeeklySummary/GetUnprocessedEvents` | — → `UnprocessedWeeklySummaryEvent[]` | Polls for outbox events that have not yet been delivered |
| `WeeklySummary/MarkEventProcessed` | `id`, `deliveredAt` | Marks an event as successfully delivered; records the delivery timestamp |
| `WeeklySummary/MarkEventFailed` | `id`, `error` | Records a delivery failure and increments the attempt counter |

`UnprocessedWeeklySummaryEvent` fields: `id`, `team_id`, `channel_id` (Discord channel snowflake), `week_start`, `week_end`, `payload` (encoded `WeeklySummaryDigest` JSON).

#### Finance

Handles the `/finance status` slash command, the payment reminder delivery pipeline, the payment QR image the bot attaches to a reminder DM, and the Fio-token-expiry DM outbox.

| Method | Payload / Returns | Description |
|---|---|---|
| `Finance/GetMyStatus` | `guild_id`, `discord_user_id` → `GetMyStatusResult` | Fetches the invoking member's fee assignments grouped by currency; errors: `FinanceGuildNotFound`, `FinanceMemberNotFound` |
| `Finance/GetUnprocessedPaymentReminders` | `limit` → `UnprocessedPaymentReminderEvent[]` | Polls `payment_reminder_sync_events` for rows where `processed_at IS NULL` (up to `limit`). Called by the bot's Finance Sync worker on a 5-second cadence. |
| `Finance/MarkPaymentReminderProcessed` | `id` | Sets `processed_at = now()` on the outbox row after the bot successfully dispatches the DM. |
| `Finance/MarkPaymentReminderFailed` | `id`, `error` | Sets `processed_at = now()` and records the error string. Failed events are not retried (permanent failure semantics). |
| `Finance/MarkReminderSent` | `assignment_id`, `kind` | Inserts a row into `payment_reminders_sent` (PK `(assignment_id, kind)`). Only called after the Discord DM was accepted. Subsequent calls for the same pair are no-ops (idempotent upsert). |
| `Finance/GetPaymentQr` | `assignment_id` → `PaymentQrResult` | Renders the SPAYD QR for an assignment's outstanding balance: `{ spayd, png_base64, filename }`. Called by `handlePaymentReminderReady.ts` before sending a reminder DM. Errors: `FinanceQrUnavailable` (no bank-sync config, no computable IBAN, or an un-renderable SPAYD payload) — the reminder is still sent, just without a QR. |
| `Finance/GetUnprocessedBankTokenExpiryEvents` | `limit` → `UnprocessedBankTokenExpiryEvent[]` | Polls `bank_token_expiry_events` for rows where `processed_at IS NULL`. |
| `Finance/MarkBankTokenExpiryProcessed` | `id` | Sets `processed_at = now()` on the outbox row. |
| `Finance/MarkBankTokenExpiryFailed` | `id`, `error` | Sets `processed_at = now()` and records the error string. |
| `Finance/MarkBankTokenExpirySent` | `team_id`, `token_created_at`, `threshold_days` | Inserts a row into `bank_token_expiry_sent` (idempotent upsert on `(team_id, token_created_at, threshold_days)`), keyed on `token_created_at` so a replacement token re-arms all three thresholds. |

`GetMyStatusResult` shape: `{ groups: FinanceStatusCurrencyGroup[] }`. Each group: `{ currency, total_outstanding_minor, assignments: FinanceStatusAssignment[] }`. Each assignment: `{ assignment_id, fee_name, status, due_minor, paid_minor, effective_due_at }`.

`UnprocessedPaymentReminderEvent` fields: `id`, `team_id`, `guild_id`, `assignment_id`, `kind` (`"assigned" | "due_in_3d" | "due_today" | "overdue_3d" | "overdue_10d" | "overdue_21d"`), `fee_name`, `effective_due_at` (nullable — the `assigned` kind fires immediately at assignment creation and has no due date to render), `currency`, `amount_minor`, `paid_minor`, `user_discord_id`. The `assigned` kind is emitted by the existing `PaymentReminderCron` (not a new cron), gated on the team having an enabled bank-sync config, and carries the QR alongside a neutral "here's your new fee" message rather than a nag.

`UnprocessedBankTokenExpiryEvent` (currently one variant, `bank_token_expiring`) fields: `id`, `team_id`, `guild_id`, `user_discord_id`, `days_until_expiry`.

The producer is `BankTokenExpiryCron` (server-side, daily at `0 4 * * *` UTC — see `deployment.md`): it scans `bank_sync_config` for enabled configs whose token is exactly 14, 7, or 1 calendar day(s) from `fio_token_created_at + 180d`, emits one `bank_token_expiry_events` row per `(team, threshold)` match (idempotent — skipped if a pending row for that team/threshold already exists), and immediately writes `bank_token_expiry_sent` itself (there is no bot-side "sent" ack for this family, unlike payment reminders — the outbox row is the delivery idempotency boundary, and `bank_token_expiry_sent` is a separate, longer-lived guard against re-emitting the same threshold for the same token generation).

---

#### Email

Handles the coach approval flow (approve/reject via Discord buttons) and the email post outbox pipeline.

| Method | Payload / Returns | Description |
|---|---|---|
| `Email/RecordApproval` | `team_id`, `email_id`, `discord_user_id` → `{ outcome: "approved" \| "already_handled" }` | Records a coach approval of a pending email. Requires `team:manage` for the invoking Discord user. Errors: `EmailApprovalForbidden`, `EmailRpcMessageNotFound`. |
| `Email/RecordRejection` | `team_id`, `email_id`, `discord_user_id` → `{ outcome: "rejected" \| "already_handled" }` | Records a coach rejection of a pending email. Requires `team:manage` for the invoking Discord user. Errors: `EmailApprovalForbidden`, `EmailRpcMessageNotFound`. |
| `Email/GetUnprocessedEmailPostEvents` | `{ limit }` → `UnprocessedEmailPostEvent[]` | Polls `email_post_sync_events` for rows where `processed_at IS NULL`, up to `limit`. Called by the bot's Email Sync worker on a 5-second cadence. |
| `Email/MarkEmailPostEventProcessed` | `id`, `deliveredAt`, `email_message_id`, `kind`, `posted_channel_id` | Sets `processed_at = now()` on the sync event row. For `post_summary` and `post_original` kinds, also transitions the `email_messages.status` to `posted_summary` or `posted_original` and records `posted_channel_id`. |
| `Email/MarkEmailPostEventFailed` | `id`, `error` | Records a delivery failure on the sync event row; the row is retried on the next poll. |
| `Email/GetEmailContent` | `team_id`, `email_id` → `EmailContentView` | Returns the subject, sender, short summary, detailed summary, and body of a posted email. Only accessible for emails in `posted_summary` or `posted_original` status. Called by the bot's ephemeral pagination buttons. Errors: `EmailRpcMessageNotFound`. |

`EmailContentView` fields: `subject`, `from_address`, `short_summary` (nullable), `summary` (nullable), `body`.

`UnprocessedEmailPostEvent` fields: `id`, `email_message_id`, `team_id`, `kind` (`"approval_request" | "post_summary" | "post_original"`), `coach_channel_id`, `target_channel_id`, `subject`, `from_address`, `summary` (nullable), `short_summary` (nullable), `body`, `received_at`.

---

#### PersonalEvents

Manages per-member personal event messages stored in `personal_event_messages`. The personal-events sync worker (poll loop in the bot) calls these methods to track which embeds have been posted, upserted, or deleted in members' private channels.

| Method | Payload / Returns | Description |
|---|---|---|
| `PersonalEvents/GetPersonalEventMessage` | `event_id`, `team_member_id` → `{ personal_channel_id, discord_message_id, payload_hash } \| null` | Returns the stored embed state for an (event, member) pair |
| `PersonalEvents/UpsertPersonalEventMessage` | `event_id`, `team_member_id`, `personal_channel_id`, `discord_message_id`, `payload_hash` | Inserts or updates the stored embed state (ON CONFLICT DO UPDATE on `(event_id, team_member_id)`) |
| `PersonalEvents/DeletePersonalEventMessage` | `event_id`, `team_member_id` | Deletes the stored embed state when the event no longer applies to the member |
| `PersonalEvents/GetEventsNeedingReconcile` | `limit` → `{ event_id, team_id, guild_id, dirty_at }[]` | Polls `events` for rows with `personal_messages_dirty_at IS NOT NULL`; returns up to `limit` ordered by `personal_messages_dirty_at ASC` |
| `PersonalEvents/ClearPersonalMessagesDirty` | `event_id`, `dirty_at` | Clears `personal_messages_dirty_at` only if it still matches `dirty_at` (optimistic concurrency — prevents clearing a newer dirty stamp set after reconcile started) |
| `PersonalEvents/ListMessagesForMember` | `team_member_id` → `{ event_id, personal_channel_id, discord_message_id, start_at }[]` | Returns all stored personal event messages for a member that belong to active upcoming events, ordered by `start_at` ascending; used by the personal-channel reorder pass that keeps each member's channel in the same order as the global events channel |

---

#### Poll

Handles poll creation, voting, option management, closing, and voter lookup from Discord bot interactions.

| Method | Payload / Returns | Description |
|--------|---------|-------------|
| `Poll/CreatePoll` | `guild_id`, `discord_user_id`, `discord_channel_id`, `question`, `options_raw`, `multiple`, `allowed_role_id`, `deadline_raw` → `PollView` | Creates a new poll. Errors: `PollGuildNotFound`, `PollNotMember`, `PollForbidden`, `PollTooFewOptions`, `PollTooManyOptions`, `PollDuplicateOption`, `PollOptionTooLong`, `PollInvalidDeadline`, `PollDeadlineInPast`. |
| `Poll/SavePollMessageId` | `guild_id`, `poll_id`, `discord_message_id` | Persists the Discord message ID for the poll embed after posting. Errors: `PollGuildNotFound`, `PollNotFound`. |
| `Poll/CastVote` | `guild_id`, `discord_user_id`, `poll_id`, `option_id` → `CastVoteResult` | Casts or retracts a vote on an option. On a single-choice poll, moves an existing vote. On a multiple-choice poll, toggles the option. Errors: `PollGuildNotFound`, `PollNotMember`, `PollNotFound`, `PollOptionNotFound`, `PollClosed`. |
| `Poll/AddOption` | `guild_id`, `discord_user_id`, `poll_id`, `label`, `member_role_ids` → `AddOptionResult` | Adds a new option to an open poll. Permission check uses `member_role_ids` to determine if the invoker holds the `allowed_role`. Errors: `PollGuildNotFound`, `PollNotMember`, `PollNotFound`, `PollClosed`, `PollOptionLimitReached`, `PollDuplicateOption`, `PollOptionTooLong`, `PollAddOptionForbidden`. |
| `Poll/RemoveOptions` | `guild_id`, `discord_user_id`, `poll_id`, `option_ids: PollOptionId[]` → `PollView` | Removes one or more options from an open poll. Requires `poll:manage`. Votes for removed options are deleted via FK cascade. Remaining options are renumbered to contiguous 0-based positions so their regional-indicator letters (🇦🇧🇨…) stay correct. A poll must always retain at least 2 options. Errors: `PollGuildNotFound`, `PollNotMember`, `PollForbidden`, `PollNotFound`, `PollClosed`, `PollOptionNotFound`, `PollTooFewOptions`. |
| `Poll/ClosePoll` | `guild_id`, `discord_user_id`, `poll_id` → `PollView` | Closes a poll permanently. Errors: `PollGuildNotFound`, `PollNotMember`, `PollForbidden`, `PollNotFound`. |
| `Poll/GetPollView` | `guild_id`, `discord_user_id`, `poll_id` → `PollView \| null` | Fetches the current view of a poll (or `null` when not found). Errors: `PollGuildNotFound`, `PollNotMember`. |
| `Poll/GetPollVoters` | `guild_id`, `discord_user_id`, `poll_id` → `PollVotersView \| null` | Fetches a full voter breakdown for a poll, including per-option voter lists (server caps returned voters at 60 per option, ordered by first-vote time). Returns `null` when the poll is not found. Errors: `PollGuildNotFound`, `PollNotMember`. |

`PollVotersView` fields: `poll_id`, `question`, `status` (`"open" | "closed"`), `total_votes`, `options: PollOptionVoters[]`.

`PollOptionVoters` fields: `option_id`, `label`, `position`, `vote_count`, `voters: PollVoter[]` (≤ 60 entries per option).

`PollVoter` fields: `discord_id`, `name`, `nickname`, `display_name`, `username` (all nullable `string | null`).

---

## Error Reference

The following table consolidates all error tags across all API groups.

| Tag | Status | Group(s) | When it occurs |
|---|---|---|---|
| `Unauthorized` | 401 | Auth | No valid session token |
| `EventForbidden` | 403 | Team, Team Settings, Event, Event Series | Insufficient permissions or not a team member |
| `DashboardForbidden` | 403 | Dashboard | Not a member of the team |
| `Forbidden` | 403 | Roster | Insufficient permissions |
| `RoleForbidden` | 403 | Role | Insufficient permissions for role operations |
| `GroupForbidden` | 403 | Group | Insufficient permissions for group operations |
| `EventRsvpForbidden` | 403 | Event RSVP | Not authorized to view/submit RSVPs |
| `TrainingTypeForbidden` | 403 | Training Type | Insufficient permissions |
| `AgeThresholdForbidden` | 403 | Age Threshold | Missing `team:manage` permission |
| `ActivityLogForbidden` | 403 | Activity Log | Not authorized for this member's logs |
| `ActivityStatsForbidden` | 403 | Activity Stats | Not authorized for this member's stats |
| `LeaderboardForbidden` | 403 | Leaderboard | Not a member of this team |
| `NotificationForbidden` | 403 | Notification | Notification does not belong to the authenticated user, or the user is no longer an active member of the notification's team |
| `ActivityLogMemberInactive` | 403 | Activity Log | Member has been deactivated |
| `ActivityLogAutoSourceForbidden` | 403 | Activity Log | Attempted to edit/delete an auto-logged entry |
| `ActivityLogInvalidLoggedAtDate` | 400 | Activity Log | `loggedAtDate` is not a valid `YYYY-MM-DD` date or is outside the ±2-year window |
| `Forbidden` | 403 | Invite | Missing `team:invite` permission |
| `PlayerNotFound` | 404 | Roster | Team member does not exist |
| `RosterNotFound` | 404 | Roster | Roster does not exist |
| `RoleNotFound` | 404 | Role | Role does not exist |
| `MemberNotFound` | 404 | Role | Team member does not exist |
| `GroupNotFound` | 404 | Group | Group does not exist |
| `GroupRoleNotFound` | 404 | Group | `roleId` does not exist, or belongs to a different team than `groupId` |
| `AgeThresholdGroupNotFound` | 404 | Age Threshold | Target group (`groupId`) or required group (`requiredGroupId`) does not exist or belongs to a different team |
| `GroupMemberNotFound` | 404 | Group | Member not found in the group context |
| `EventNotFound` | 404 | Event | Event does not exist |
| `EventRsvpEventNotFound` | 404 | Event RSVP | Event does not exist |
| `EventSeriesNotFound` | 404 | Event Series | Series does not exist |
| `TrainingTypeNotFound` | 404 | Training Type | Training type does not exist |
| `AgeThresholdRuleNotFound` | 404 | Age Threshold | Rule does not exist |
| `ActivityLogMemberNotFound` | 404 | Activity Log | Member does not exist |
| `ActivityLogNotFound` | 404 | Activity Log | Log entry does not exist |
| `ActivityStatsMemberNotFound` | 404 | Activity Stats | Member does not exist |
| `InviteNotFound` | 404 | Invite | Invite code does not exist or is disabled |
| `NotificationNotFound` | 404 | Notification | Notification does not exist |
| `ICalTokenNotFound` | 404 | iCal | iCal token is invalid |
| `CannotModifyBuiltIn` | 400 | Role | Attempted to edit or delete a built-in role |
| `EventCancelled` | 400 | Event | Attempted to update an already-cancelled event |
| `EventSeriesCancelled` | 400 | Event Series | Attempted to update an already-cancelled series |
| `RsvpDeadlinePassed` | 400 | Event RSVP | RSVP deadline has passed for this event |
| `EventRsvpMessageRequired` | 400 | Event RSVP | Submitted `"coming_later"` or `"maybe"` without a non-blank message |
| `EventRsvpProfileIncomplete` | 403 | Event RSVP | Team has `requireCompleteProfile` on and the actor's profile is incomplete |
| `AgeThresholdSelfRequired` | 400 | Age Threshold | `requiredGroupId` equals the rule's target `groupId` |
| `RoleNameAlreadyTaken` | 409 | Role | A role with this name already exists |
| `GroupNameAlreadyTaken` | 409 | Group | A group with this name already exists |
| `TrainingTypeNameAlreadyTaken` | 409 | Training Type | A training type with this name exists |
| `AgeThresholdAlreadyExists` | 409 | Age Threshold | A rule already exists for this group |
| `RoleInUse` | 409 | Role | Role is currently held by members, directly or via a group |
| `AlreadyMember` | 409 | Invite | User is already a member of the team |
| `AchievementForbidden` | 403 | Achievement | Not a team member or missing `team:manage` permission |
| `AchievementNotFound` | 404 | Achievement | Built-in achievement slug does not exist |
| `CustomAchievementNotFound` | 404 | Achievement | Custom achievement ID does not exist or belongs to a different team |
| `CustomAchievementNameTaken` | 409 | Achievement | A custom achievement with the given name already exists for the team |
| `InvalidThreshold` | 400 | Achievement | Threshold value is zero or negative |
| `InvalidCustomRule` | 400 | Achievement | Invalid `ruleKind`/`activityTypeSlug` combination (e.g. `activity_type_count` without a slug) |
| `NoGuildLinked` | 400 | Achievement | `auto_create` role mapping requested but the team has no linked Discord guild |
| `WeeklySummaryForbidden` | 403 | Weekly Summary | Caller is not a member of the team |
| `WeeklySummaryNotFound` | 404 | Weekly Summary | The `week` query parameter is syntactically invalid |
| `TranslationForbidden` | 403 | Translations | Caller is not a global admin |
| `FinanceForbidden` | 403 | Finance | Missing required finance permission (`finance:view`, `finance:manage_fees`, or `finance:record_payments`) |
| `FeeNotFound` | 404 | Finance | Fee does not exist or does not belong to this team |
| `AssignmentNotFound` | 404 | Finance | Fee assignment does not exist |
| `PaymentNotFound` | 404 | Finance | Payment does not exist |
| `InvalidAmount` | 400 | Finance | Amount is negative (or zero for payments) |
| `FeeArchived` | 409 | Finance | Fee is archived; the operation requires an active fee |
| `FinanceMemberNotFound` | 404 | Finance | Member does not exist, or does not belong to this team (`createSettlement`) |
| `SettlementStale` | 409 | Finance | Member's actual outstanding total no longer matches the client's `expectedOutstandingMinor`; carries the real `outstandingMinor` |
| `InsufficientCredit` | 409 | Finance | Concurrent request already spent the credit this settlement was about to apply |
| `CreditDepositNotFound` | 404 | Finance | Credit deposit does not exist, does not belong to this team, or is already voided |
| `CreditDepositSpent` | 409 | Finance | Credit deposit's amount has already been spent; void the payments that spent it first |
| `UnknownTranslationKeys` | 400 | Translations | Import payload contains key(s) not present in the compiled message registry |
| `ExpenseForbidden` | 403 | Expenses | Missing required finance permission (`finance:view` for reads, `finance:manage_fees` for writes) |
| `ExpenseNotFound` | 404 | Expenses | Expense does not exist or does not belong to this team |
| `InvalidExpenseAmount` | 400 | Expenses | `amountMinor` is zero or negative, or `currency` was supplied without `amountMinor` on a partial update |
| `OnboardingForbidden` | 403 | Team Onboarding | Caller is not a global admin (mint/list/revoke token endpoints) |
| `OnboardingTokenNotFound` | 404 | Team Onboarding | Token does not exist |
| `OnboardingTokenExpired` | 410 | Team Onboarding | Token TTL has elapsed |
| `OnboardingTokenAlreadyConsumed` | 409 | Team Onboarding | Token was already used to complete onboarding |
| `OnboardingTokenRevoked` | 410 | Team Onboarding | Token was manually revoked by a global admin |
| `OnboardingWrongCaptain` | 403 | Team Onboarding | Authenticated user's Discord ID does not match the token's `boundDiscordId` |
| `OnboardingGuildAlreadyClaimed` | 409 | Team Onboarding | Another team is already linked to the selected Discord guild |
| `WeeklyChallengeForbidden` | 403 | Weekly Challenge | Not a member of the team, or missing `team:manage` permission for write operations |
| `WeeklyChallengeNotFound` | 404 | Weekly Challenge | Challenge does not exist or does not belong to this team |
| `WeeklyChallengeNotActive` | 409 | Weekly Challenge | Mark/unmark attempted on a challenge whose week is not the current week |
| `WeeklyChallengeAlreadyExistsForWeek` | 409 | Weekly Challenge | A challenge already exists for the given `weekStart` |
| `WeeklyChallengeWeekOutOfRange` | 422 | Weekly Challenge | `weekStart` is not a Monday, or is more than one week outside the allowed window |
| `DashboardLayoutForbidden` | 403 | Dashboard Layout | Not a member of this team |
| `ChannelForbidden` | 403 | Channel | Not a member of this team, or missing `group:manage` permission |
| `ChannelNotFound` | 404 | Channel | Channel does not exist or belongs to a different team |
| `ChannelNameAlreadyTaken` | 409 | Channel | An active channel with this name already exists for this team |
| `EmailForbidden` | 403 | Email Forwarding | Not a member of the team, or missing `team:manage` for write operations |
| `EmailMessageNotFound` | 404 | Email Forwarding | Email does not exist or belongs to a different team |
| `EmailAttachmentNotFound` | 404 | Email Forwarding | Attachment does not exist for this email |
| `EmailNotPending` | 409 | Email Forwarding | Approve/reject attempted on an email that is not in `pending_approval` status |
| `ArchiveCategoryNotConfigured` | 409 | Channel | `archiveDiscordChannel` or `bulkArchiveDiscordChannels` was called but `team_settings.discord_archive_category_id` is not set |
| `ChannelNotArchivable` | 409 | Channel | The target Discord channel is already in the archive category or is a category channel |
| `ChannelNotAdoptable` | 409 | Channel | `adoptDiscordChannel` was called on a non-text channel (type ≠ 0) |
| `ChannelAdoptionNameConflict` | 409 | Channel | `adoptDiscordChannel` would create a name conflict with an existing active managed channel |
| `ChannelNotRestorable` | 409 | Channel | `restoreDiscordChannel` was called on a channel that is not in the archive category, is already active, or is a category channel |
| `EventRosterForbidden` | 403 | Event Roster | Not a member, or missing `roster:manage` permission |
| `EventRosterEventNotFound` | 404 | Event Roster | Event does not exist |
| `EventRosterRosterNotFound` | 404 | Event Roster | Roster does not exist |
| `EventRosterRequestNotFound` | 404 | Event Roster | Request does not exist |
| `EventRosterAlreadyLinked` | 409 | Event Roster | A roster is already linked to this event |
| `EventRosterRequestAlreadyHandled` | 409 | Event Roster | Request was already approved or declined |
| `GlobalAdminForbidden` | 403 | Global Admin | Caller is not a global admin |
| `GlobalAdminUserNotFound` | 404 | Global Admin | User does not exist or is not a global admin |
| `GlobalAdminLastAdminError` | 409 | Global Admin | Revoking would leave zero effective global admins |
| `GlobalAdminSelfRevokeError` | 409 | Global Admin | Caller attempted to revoke their own admin status |
| `GlobalAdminEnvManaged` | 409 | Global Admin | Target user's Discord ID is in the env allowlist and cannot be revoked via the API |
| `AiChatForbidden` | 403 | AI Assistant | Not an active member of the team |
| `AiChatRateLimited` | 429 | AI Assistant | Per-user chat rate limit exceeded (20/10min or 120/day); carries `retryAfterSeconds` |
| `PlayerRatingForbidden` | 403 | Player Rating | Not a member of this team, or missing `member:edit` permission for write endpoints |
| `PlayerRatingPlayerNotFound` | 404 | Player Rating | Member does not have a rating record in this team |
| `PlayerRatingEventNotLoggable` | 409 | Player Rating | The event is not a training, is cancelled, or its `start_at` is more than 2 days in the past |
| `PlayerRatingInvalidGameResult` | 422 | Player Rating | Invalid game setup (`emptyTeam`, `overlap`, `unknownMember`, or `notRsvpYes`) |
| `PlayerRatingSeedNotAllowed` | 409 | Player Rating | Member already has one or more rated games (`games_played > 0`); seed is only allowed before any games |
| `TeamGenerationForbidden` | 403 | Team Generation | Not a member of this team, or missing `member:edit` permission for write endpoints |
| `TeamGenerationEventNotGeneratable` | 409 | Team Generation | Event is not a training, is cancelled, or has no eligible RSVPs |
| `TeamGenerationRosterChanged` | 409 | Team Generation | RSVP roster changed since generation — regenerate before posting |
| `TeamGenerationPostPending` | 409 | Team Generation | A previous post-to-Discord request is still in flight |
| `TeamGenerationUnsupportedTeamCount` | 422 | Team Generation | Requested team count is outside the 2–20 range |
| `TeamGenerationInsufficientPlayers` | 422 | Team Generation | Not enough RSVP-yes players to fill the requested number of teams |
| `TeamGenerationDiscordPostFailed` | 502 | Team Generation | Bot-side Discord REST call failed |
| `VariableSymbolTaken` | 409 | Roster, Bank Sync | The requested variable symbol (leading-zero-stripped) is already held by another active member of the team; carries `holderMemberId`/`holderName` |
| `BankSyncForbidden` | 403 | Bank Sync | Missing `finance:view`/`finance:manage_fees`/`finance:record_payments` depending on the endpoint |
| `BankSyncNotConfigured` | 404 | Bank Sync | No `bank_sync_config` row exists yet for this team |
| `BankTransactionNotFound` | 404 | Bank Sync | Transaction does not exist, or belongs to a different team |
| `BankTransactionAlreadyMatched` | 409 | Bank Sync | Transaction is already `matched` (or another terminal state) |
| `AllocationExceedsTransaction` | 409 | Bank Sync | Requested allocations, plus what is already recorded, exceed the transaction's absolute amount |
| `DuplicateAllocationAssignment` | 400 | Bank Sync | The same `assignmentId` appears more than once in one `match` request |
| `BankSyncBusy` | 409 | Bank Sync | A poll or another `/rematch` already holds the distributed lease |
| `InvalidBankAccount` | 400 | Bank Sync | `account_prefix`/`account_number`/`bank_code` do not form a valid CZ IBAN |
| `ExportCoverageIncomplete` | 409 | Bank Sync | The CSV export range is not fully covered by ingested statement periods (or a period's balances don't reconcile), and `acknowledgeGaps` was not set; carries `gaps` and `continuityViolations` |
| `EventTypeForbidden` | 403 | Event Type | Missing `team:manage` permission (or not a team member, for the list endpoint) |
| `EventTypeNotFound` | 404 | Event Type | Event type does not exist, or does not belong to `teamId` |
| `EventTypeNameAlreadyTaken` | 409 | Event Type | Name already used by an active type in this team (case-insensitive) |
| `EventTypeLastRemaining` | 409 | Event Type | Attempted to archive the team's last active event type |
| `EventTypeReorderInvalid` | 400 | Event Type | Reorder list has a duplicate, a foreign/unknown id, or the wrong length |
