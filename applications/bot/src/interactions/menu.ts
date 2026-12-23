import { Discord as DiscordSchemas, Event, Role, type SettingsRpcModels } from '@sideline/domain';
import * as m from '@sideline/i18n/messages';
import { Perms, UI } from 'dfx';
import { DiscordREST } from 'dfx/DiscordREST';
import * as Ix from 'dfx/Interactions/index';
import { Interaction, ModalSubmitData } from 'dfx/Interactions/index';
import * as DiscordTypes from 'dfx/types';
import { Effect, Metric, Option, Schema } from 'effect';
import { assistantHandler } from '~/commands/assistant/handler.js';
import { carpoolHandler } from '~/commands/carpool/handler.js';
import { buildProfileCompleteModal } from '~/commands/complete/modal.js';
import { createHandler } from '~/commands/event/create.js';
import { listHandler } from '~/commands/event/list.js';
import { statusHandler } from '~/commands/finance/statusHandler.js';
import { loginHandler } from '~/commands/login/handler.js';
import { leaderboardHandler } from '~/commands/makanicko/leaderboard.js';
import { logHandler } from '~/commands/makanicko/log.js';
import { statsHandler } from '~/commands/makanicko/stats.js';
import { membershipHandler } from '~/commands/membership/handler.js';
import { privateMenu } from '~/commands/menu/handler.js';
import { pollHandler } from '~/commands/poll/handler.js';
import { reportHandler } from '~/commands/report/handler.js';
import { rulesHandler } from '~/commands/rules/handler.js';
import { sudoHandler } from '~/commands/sudo/handler.js';
import { generateHandler } from '~/commands/training/generate.js';
import { resultHandler } from '~/commands/training/result.js';
import { type Locale, userLocale } from '~/locale.js';
import { discordInteractionsTotal } from '~/metrics.js';
import { buildEventModal } from '~/rest/events/buildEventModal.js';
import {
  buildMenuHome,
  buildMenuSection,
  buildMenuStep,
  isMenuActionId,
  isMenuSection,
  type MenuActionId,
  type MenuSection,
} from '~/rest/menu/buildMenu.js';
import {
  buildCalendarSettings,
  buildEventSettings,
  buildLanguageSettings,
  buildSplitConfirm,
  isToggle,
  TOGGLES,
} from '~/rest/menu/buildSettings.js';
import { interactionUserId } from '~/schemas.js';
import { SyncRpc } from '~/services/SyncRpc.js';
import { modalValueOption } from './event-create.js';
import { eventTypeChoices } from './event-type-autocomplete.js';
import { activityChoices } from './makanicko-log-autocomplete.js';
import { MembershipOpenButton } from './membership.js';
import { trainingChoices } from './training-result-autocomplete.js';

const decodeSnowflake = Schema.decodeUnknownSync(DiscordSchemas.Snowflake);
const decodeEventId = Schema.decodeUnknownSync(Event.EventId);

const { InteractionCallbackTypes, MessageFlags } = DiscordTypes;

type Response = DiscordTypes.CreateInteractionResponseRequest;
type Payload = ReturnType<typeof buildMenuStep>;
type Choice = { readonly name: string; readonly value: string };
type ChannelAction = 'carpool' | 'poll' | 'plan-board';
type PickAction =
  | 'event-create'
  | 'event-edit'
  | 'event-cancel'
  | 'training-result'
  | 'training-generate'
  | 'activity-log';

/** A select option cannot have an empty value, so "no training type" needs a word. */
const NO_TRAINING_TYPE = 'none';
/** A MODAL response cannot be deferred: answer before Discord's 3 s limit, or say it failed. */
const MODAL_BUDGET = '2 seconds';

// ---------------------------------------------------------------------------
// Responses
// ---------------------------------------------------------------------------

const update = (data: Payload | ReturnType<typeof buildMenuHome>): Response =>
  Ix.response({ type: InteractionCallbackTypes.UPDATE_MESSAGE, data });

const say = (content: string): Response =>
  Ix.response({
    type: InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { content, flags: MessageFlags.Ephemeral },
  });

const modal = (data: DiscordTypes.ModalInteractionCallbackRequestData): Response =>
  Ix.response({ type: InteractionCallbackTypes.MODAL, data });

const redrawMenu = Ix.response({ type: InteractionCallbackTypes.DEFERRED_UPDATE_MESSAGE });

const newReply: DiscordTypes.CreateMessageInteractionCallbackRequest = {
  type: InteractionCallbackTypes.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
  data: { flags: MessageFlags.Ephemeral },
};

/** Acknowledge with `ack` now, then fill the reply in from a detached fiber. Whatever goes wrong
 *  in `work`, `onFailure` is shown, so the reply never hangs. */
const later = <A extends object, E, R>(
  interaction: DiscordTypes.APIInteraction,
  ack: Response,
  work: Effect.Effect<A, E, R>,
  onFailure: A,
) =>
  DiscordREST.asEffect().pipe(
    Effect.flatMap((rest) =>
      Effect.forkDetach(
        work.pipe(
          Effect.catchCause((cause) =>
            Effect.logError('menu: step failed', cause).pipe(Effect.as(onFailure)),
          ),
          Effect.flatMap((payload) =>
            rest.updateOriginalWebhookMessage(interaction.application_id, interaction.token, {
              payload,
            }),
          ),
          Effect.catchCause((cause) => Effect.logError('menu: could not update reply', cause)),
        ),
      ),
    ),
    Effect.as(ack),
  );

/** Run an existing slash-command handler as if the caller typed the command. `message` goes away:
 *  a handler that finds one treats it as its own board, and here it is the menu. */
const runCommand = <E, R>(
  handler: Effect.Effect<Response, E, R>,
  interaction: DiscordTypes.APIInteraction,
  overrides: {
    readonly options?: ReadonlyArray<Record<string, unknown>>;
    readonly channelId?: string;
  } = {},
) => {
  const { message: _message, ...rest } = interaction;
  return handler.pipe(
    Effect.provideService(Interaction, {
      ...rest,
      channel_id: overrides.channelId ?? interaction.channel_id,
      data: { options: overrides.options ?? [] },
    } as unknown as DiscordTypes.APIInteraction),
  );
};

const subCommand = (options: Record<string, string | number | undefined>) => [
  {
    options: Object.entries(options).flatMap(([name, value]) =>
      value === undefined ? [] : [{ name, value }],
    ),
  },
];

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

/** Every flow needs both; a DM has neither. */
interface Caller {
  readonly guild_id: DiscordSchemas.Snowflake;
  readonly discord_user_id: DiscordSchemas.Snowflake;
}

const callerOf = (interaction: DiscordTypes.APIInteraction): Option.Option<Caller> =>
  Option.all({
    guild_id: Option.map(Option.fromNullishOr(interaction.guild_id), (id) => decodeSnowflake(id)),
    discord_user_id: interactionUserId(interaction),
  });

/** What to SHOW the caller. A failed lookup shows the member actions only. */
const callerPermissions = (caller: Caller) =>
  SyncRpc.asEffect().pipe(
    Effect.flatMap((rpc) => rpc['Guild/CheckTeamAdmin'](caller)),
    Effect.map(
      // A server older than this bot does not send `permissions`.
      ({ permissions, is_admin }): ReadonlyArray<string> =>
        permissions ?? (is_admin ? Role.allPermissions : []),
    ),
    Effect.catchCause((cause) =>
      Effect.logError('menu: permission lookup failed', cause).pipe(
        Effect.as<ReadonlyArray<string>>([]),
      ),
    ),
  );

const manageableEvents = (
  caller: Caller,
  action: 'edit' | 'cancel',
  eventId: Option.Option<string>,
) =>
  SyncRpc.asEffect().pipe(
    Effect.flatMap((rpc) =>
      Effect.suspend(() =>
        rpc['Event/GetManageableEvents']({
          ...caller,
          action,
          event_id: Option.map(eventId, (id) => decodeEventId(id)),
        }),
      ),
    ),
  );

const eventChoices = (caller: Caller, action: 'edit' | 'cancel') =>
  manageableEvents(caller, action, Option.none()).pipe(
    Effect.map((events) =>
      events.map((e) => ({ name: `${e.start_at} · ${e.title}`.slice(0, 100), value: e.event_id })),
    ),
  );

/** The question and the choices of a flow that starts with "pick one". */
const pickStep = (action: PickAction, caller: Caller, locale: Locale) => {
  const guild = { guild_id: caller.guild_id };
  const rpc = SyncRpc.asEffect();
  switch (action) {
    case 'event-create':
      return {
        question: m.bot_menu_pick_event_type({}, { locale }),
        choices: rpc.pipe(
          Effect.flatMap((r) => r['Event/GetEventTypesByGuild'](guild)),
          Effect.map((types) =>
            // The kind travels along: only a training has a second question.
            eventTypeChoices(types, locale).map((choice, i) => ({
              ...choice,
              value: `${choice.value}:${types[i]?.kind ?? ''}`,
            })),
          ),
        ),
      };
    case 'activity-log':
      return {
        question: m.bot_menu_pick_activity({}, { locale }),
        choices: rpc.pipe(
          Effect.flatMap((r) => r['Activity/GetActivityTypesByGuild'](guild)),
          Effect.map((types) => activityChoices(types, '')),
        ),
      };
    case 'training-result':
    case 'training-generate':
      return {
        question: m.bot_menu_pick_training({}, { locale }),
        choices: rpc.pipe(
          Effect.flatMap((r) => r['Event/GetLoggableTrainingEvents'](guild)),
          Effect.map((events) => trainingChoices(events, '')),
        ),
      };
    case 'event-edit':
      return {
        question: m.bot_menu_pick_event({}, { locale }),
        choices: eventChoices(caller, 'edit'),
      };
    case 'event-cancel':
      return {
        question: m.bot_menu_pick_event({}, { locale }),
        choices: eventChoices(caller, 'cancel'),
      };
  }
};

// ---------------------------------------------------------------------------
// Screens
// ---------------------------------------------------------------------------

const failedStep = (action: MenuActionId, locale: Locale) =>
  buildMenuStep(action, m.bot_menu_err_generic({}, { locale }), [], locale);

const selectStep = (
  action: PickAction,
  customId: string,
  question: string,
  choices: ReadonlyArray<Choice>,
  locale: Locale,
) =>
  choices.length === 0
    ? buildMenuStep(action, m.bot_menu_pick_empty({}, { locale }), [], locale)
    : buildMenuStep(
        action,
        question,
        [
          UI.row([
            UI.select({
              custom_id: customId,
              placeholder: m.bot_menu_pick_placeholder({}, { locale }),
              options: choices.map((c) => ({ label: c.name, value: c.value })),
            }),
          ]),
        ],
        locale,
      );

const channelStep = (action: ChannelAction, locale: Locale, error?: string) =>
  buildMenuStep(
    action,
    [...(error === undefined ? [] : [`⚠️ ${error}`]), m.bot_menu_pick_channel({}, { locale })].join(
      '\n\n',
    ),
    [
      UI.row([
        UI.channelSelect({
          custom_id: `menu-channel:${action}`,
          placeholder: m.bot_menu_pick_placeholder({}, { locale }),
          channel_types: [DiscordTypes.ChannelTypes.GUILD_TEXT],
        }),
      ]),
    ],
    locale,
  );

const showSection = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  section: MenuSection,
  locale: Locale,
) =>
  later(
    interaction,
    redrawMenu,
    callerPermissions(caller).pipe(
      Effect.map((permissions) => buildMenuSection(section, permissions, locale)),
    ),
    buildMenuSection(section, [], locale),
  );

const showPick = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  action: PickAction,
  locale: Locale,
) => {
  const { question, choices } = pickStep(action, caller, locale);
  return later(
    interaction,
    redrawMenu,
    // Widened: the branches of `pickStep` fail in different ways, and `later` handles them alike.
    (choices as Effect.Effect<ReadonlyArray<Choice>, unknown, SyncRpc>).pipe(
      Effect.map((list) => selectStep(action, `menu-pick:${action}`, question, list, locale)),
    ),
    failedStep(action, locale),
  );
};

const showTrainingTypes = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  eventTypeId: string,
  locale: Locale,
) =>
  later(
    interaction,
    redrawMenu,
    SyncRpc.asEffect().pipe(
      Effect.flatMap((rpc) => rpc['Event/GetTrainingTypesByGuild']({ guild_id: caller.guild_id })),
      Effect.map((types) =>
        selectStep(
          'event-create',
          `menu-training:${eventTypeId}`,
          m.bot_menu_pick_training_type({}, { locale }),
          [
            ...types.slice(0, 24).map((t) => ({ name: t.name.slice(0, 100), value: t.id })),
            { name: m.bot_menu_pick_training_type_other({}, { locale }), value: NO_TRAINING_TYPE },
          ],
          locale,
        ),
      ),
    ),
    failedStep('event-create', locale),
  );

const showCancelConfirm = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  eventId: string,
  locale: Locale,
) =>
  later(
    interaction,
    redrawMenu,
    manageableEvents(caller, 'cancel', Option.some(eventId)).pipe(
      Effect.map(([event]) =>
        event === undefined
          ? buildMenuStep('event-cancel', m.bot_menu_err_event_not_open({}, { locale }), [], locale)
          : buildMenuStep(
              'event-cancel',
              m.bot_menu_cancel_confirm({ title: event.title, when: event.start_at }, { locale }),
              [
                UI.row([
                  UI.button({
                    custom_id: `menu-cancel:${event.event_id}`,
                    label: m.bot_menu_cancel_button({}, { locale }),
                    style: DiscordTypes.ButtonStyleTypes.DANGER,
                  }),
                ]),
              ],
              locale,
            ),
      ),
    ),
    failedStep('event-cancel', locale),
  );

const showEditForm = (caller: Caller, eventId: string, locale: Locale) =>
  manageableEvents(caller, 'edit', Option.some(eventId)).pipe(
    Effect.timeout(MODAL_BUDGET),
    Effect.map(([event]) =>
      event === undefined
        ? say(m.bot_menu_err_event_not_open({}, { locale }))
        : modal(
            buildEventModal(
              `menu-edit:${event.event_id}`,
              m.bot_menu_edit_modal_title({}, { locale }),
              locale,
              Option.some(event),
            ),
          ),
    ),
    Effect.catchCause((cause) =>
      Effect.logError('menu: edit form failed', cause).pipe(
        Effect.as(say(m.bot_menu_err_generic({}, { locale }))),
      ),
    ),
  );

const pollForm = (channelId: string, multiple: string, locale: Locale) =>
  modal({
    custom_id: `menu-poll-form:${channelId}:${multiple}`,
    title: m.bot_menu_poll_modal_title({}, { locale }),
    components: [
      UI.row([
        UI.textInput({
          custom_id: 'question',
          label: m.bot_menu_poll_question_label({}, { locale }),
          required: true,
          max_length: 253,
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'options',
          label: m.bot_menu_poll_options_label({}, { locale }),
          style: DiscordTypes.TextInputStyleTypes.PARAGRAPH,
          required: true,
          max_length: 1000,
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'deadline',
          label: m.bot_menu_poll_deadline_label({}, { locale }),
          required: false,
          max_length: 16,
        }),
      ]),
    ],
  });

const activityForm = (activityTypeId: string, locale: Locale) =>
  modal({
    custom_id: `menu-log:${activityTypeId}`,
    title: m.bot_menu_log_modal_title({}, { locale }),
    components: [
      UI.row([
        UI.textInput({
          custom_id: 'duration',
          label: m.bot_menu_log_duration_label({}, { locale }),
          required: false,
          max_length: 4,
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'note',
          label: m.bot_menu_log_note_label({}, { locale }),
          style: DiscordTypes.TextInputStyleTypes.PARAGRAPH,
          required: false,
          max_length: 500,
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'date',
          label: m.bot_menu_log_date_label({}, { locale }),
          required: false,
          max_length: 10,
        }),
      ]),
    ],
  });

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const cancelEvent = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  eventId: string,
  locale: Locale,
) => {
  const done = (text: string) => buildMenuStep('event-cancel', text, [], locale);
  return later(
    interaction,
    redrawMenu,
    SyncRpc.asEffect().pipe(
      Effect.flatMap((rpc) =>
        Effect.suspend(() =>
          rpc['Event/CancelEvent']({ ...caller, event_id: decodeEventId(eventId) }),
        ),
      ),
      Effect.map(({ title }) => done(m.bot_menu_cancel_done({ title }, { locale }))),
      Effect.catchTags({
        ManageEventNotMember: () => Effect.succeed(done(m.bot_menu_err_not_member({}, { locale }))),
        ManageEventForbidden: () =>
          Effect.succeed(done(m.bot_menu_err_event_forbidden({}, { locale }))),
        ManageEventNotOpen: () =>
          Effect.succeed(done(m.bot_menu_err_event_not_open({}, { locale }))),
      }),
    ),
    failedStep('event-cancel', locale),
  );
};

type SettingsAction = 'settings-events' | 'settings-language';
type SettingsChange = Partial<
  Record<(typeof TOGGLES)[keyof typeof TOGGLES] | 'personal_channels_split', boolean> & {
    locale: Locale;
  }
>;

/** Save `change` (nothing to save: only read), then draw the screen from what the server has now. */
const settingsStep = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  action: SettingsAction,
  change: SettingsChange,
  locale: Locale,
  view: (settings: SettingsRpcModels.MySettings) => Payload,
) =>
  later(
    interaction,
    redrawMenu,
    SyncRpc.asEffect().pipe(
      Effect.flatMap((rpc) =>
        Object.keys(change).length === 0
          ? rpc['Settings/GetMySettings'](caller)
          : rpc['Settings/UpdateMySettings']({ ...caller, ...change }),
      ),
      Effect.map(view),
      Effect.catchTag('SettingsNotMember', () =>
        Effect.succeed(
          buildMenuStep(action, m.bot_menu_err_not_member({}, { locale }), [], locale),
        ),
      ),
    ),
    failedStep(action, locale),
  );

const showCalendarLink = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  renew: boolean,
  locale: Locale,
) =>
  later(
    interaction,
    redrawMenu,
    SyncRpc.asEffect().pipe(
      Effect.flatMap((rpc) => rpc['Settings/GetMyCalendarLink']({ ...caller, renew })),
      Effect.map(({ url }) => buildCalendarSettings(url, locale)),
      Effect.catchTag('SettingsNotMember', () =>
        Effect.succeed(
          buildMenuStep('settings-calendar', m.bot_menu_err_not_member({}, { locale }), [], locale),
        ),
      ),
    ),
    failedStep('settings-calendar', locale),
  );

/** The form opens empty when the lookup fails: it must work for a member with no profile too. */
const showProfileForm = (caller: Caller, locale: Locale) =>
  SyncRpc.asEffect().pipe(
    Effect.flatMap((rpc) => rpc['Settings/GetMySettings'](caller)),
    Effect.timeout(MODAL_BUDGET),
    Effect.map((settings) => modal(buildProfileCompleteModal(locale, settings))),
    Effect.catchCause((cause) =>
      Effect.logError('menu: profile lookup failed', cause).pipe(
        Effect.as(modal(buildProfileCompleteModal(locale))),
      ),
    ),
  );

/** `menu-set:<what>:<value>` — one click on a settings screen. */
const setSetting = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  what: string,
  value: string,
  locale: Locale,
) => {
  const on = value === '1';
  if (isToggle(what)) {
    return settingsStep(
      interaction,
      caller,
      'settings-events',
      { [TOGGLES[what]]: on },
      locale,
      (s) => buildEventSettings(s, locale),
    );
  }
  switch (what) {
    case 'split':
      return Effect.succeed(update(buildSplitConfirm(on, locale)));
    case 'split-ok':
      return settingsStep(
        interaction,
        caller,
        'settings-events',
        { personal_channels_split: on },
        locale,
        (s) => buildEventSettings(s, locale, `✅ ${m.eventPrefs_savedChannels({}, { locale })}`),
      );
    case 'locale':
      return settingsStep(
        interaction,
        caller,
        'settings-language',
        { locale: value === 'cs' ? 'cs' : 'en' },
        locale,
        (s) => buildLanguageSettings(s, locale),
      );
    case 'calendar':
      return showCalendarLink(interaction, caller, true, locale);
    default:
      return Effect.succeed(update(buildMenuHome(locale)));
  }
};

const saveEvent = (
  interaction: DiscordTypes.APIInteraction,
  data: DiscordTypes.APIModalSubmission,
  caller: Caller,
  eventId: string,
  locale: Locale,
) => {
  const title = modalValueOption(data, 'event_title');
  const start = modalValueOption(data, 'event_start');
  if (Option.isNone(title) || Option.isNone(start)) {
    return Effect.succeed(say(m.bot_event_invalid_date({}, { locale })));
  }
  const hasDescription = data.components.some(
    (row) =>
      row.type === DiscordTypes.MessageComponentTypes.ACTION_ROW &&
      row.components.some((c) => c.custom_id === 'event_description'),
  );
  const reply = (content: string) => ({ content });
  return later(
    interaction,
    newReply,
    SyncRpc.asEffect().pipe(
      Effect.flatMap((rpc) =>
        Effect.suspend(() =>
          rpc['Event/UpdateEvent']({
            ...caller,
            event_id: decodeEventId(eventId),
            title: title.value,
            start_at: start.value,
            end_at: modalValueOption(data, 'event_end'),
            location: modalValueOption(data, 'event_location'),
            description: hasDescription
              ? Option.some(modalValueOption(data, 'event_description'))
              : Option.none(),
          }),
        ),
      ),
      Effect.map((saved) => reply(m.bot_menu_edit_done({ title: saved.title }, { locale }))),
      Effect.catchTags({
        ManageEventNotMember: () =>
          Effect.succeed(reply(m.bot_menu_err_not_member({}, { locale }))),
        ManageEventForbidden: () =>
          Effect.succeed(reply(m.bot_menu_err_event_forbidden({}, { locale }))),
        ManageEventNotOpen: () =>
          Effect.succeed(reply(m.bot_menu_err_event_not_open({}, { locale }))),
        ManageEventInvalidDate: () =>
          Effect.succeed(reply(m.bot_menu_err_event_date({}, { locale }))),
      }),
    ),
    reply(m.bot_menu_err_generic({}, { locale })),
  );
};

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

const startAction = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  action: MenuActionId,
  locale: Locale,
) => {
  switch (action) {
    case 'event-create':
    case 'event-edit':
    case 'event-cancel':
    case 'training-result':
    case 'training-generate':
    case 'activity-log':
      return showPick(interaction, caller, action, locale);
    case 'carpool':
    case 'poll':
    case 'plan-board':
      return Effect.succeed(update(channelStep(action, locale)));
    case 'event-list':
      return runCommand(listHandler, interaction);
    case 'activity-stats':
      return runCommand(statsHandler, interaction);
    case 'activity-leaderboard':
      return runCommand(leaderboardHandler, interaction);
    case 'finance':
      return runCommand(statusHandler, interaction);
    case 'plan':
      return runCommand(MembershipOpenButton, interaction);
    case 'rules':
      return runCommand(rulesHandler, interaction);
    case 'assistant':
      return runCommand(assistantHandler, interaction);
    case 'login':
      return runCommand(loginHandler, interaction);
    case 'profile':
      return showProfileForm(caller, locale);
    case 'settings-events':
      return settingsStep(interaction, caller, action, {}, locale, (s) =>
        buildEventSettings(s, locale),
      );
    case 'settings-language':
      return settingsStep(interaction, caller, action, {}, locale, (s) =>
        buildLanguageSettings(s, locale),
      );
    case 'settings-calendar':
      return showCalendarLink(interaction, caller, false, locale);
    case 'bug':
      return runCommand(reportHandler, interaction, { options: [{ name: 'type', value: 'bug' }] });
    case 'idea':
      return runCommand(reportHandler, interaction, {
        options: [{ name: 'type', value: 'feature' }],
      });
    case 'sudo':
      return runCommand(sudoHandler, interaction);
  }
};

const picked = (
  interaction: DiscordTypes.APIInteraction,
  caller: Caller,
  action: string,
  value: string,
  locale: Locale,
) => {
  switch (action) {
    case 'event-create': {
      const [type = '', kind] = value.split(':');
      return kind === 'training'
        ? showTrainingTypes(interaction, caller, type, locale)
        : runCommand(createHandler, interaction, { options: subCommand({ type }) });
    }
    case 'activity-log':
      return Effect.succeed(activityForm(value, locale));
    case 'training-result':
      return runCommand(resultHandler, interaction, { options: subCommand({ event: value }) });
    case 'training-generate':
      return runCommand(generateHandler, interaction, { options: subCommand({ event: value }) });
    case 'event-edit':
      return showEditForm(caller, value, locale);
    case 'event-cancel':
      return showCancelConfirm(interaction, caller, value, locale);
    default:
      return Effect.succeed(update(buildMenuHome(locale)));
  }
};

/** The bot posts, so Discord does not stop a member from sending it into a channel where they may
 *  not write themselves. Discord resolves the caller's own permissions with the pick. */
const callerCanWrite = (interaction: DiscordTypes.APIInteraction, channelId: string): boolean => {
  const data = interaction.data;
  const channel =
    data && 'resolved' in data && data.resolved && 'channels' in data.resolved
      ? data.resolved.channels?.[channelId as DiscordTypes.Snowflake]
      : undefined;
  if (channel === undefined || !('permissions' in channel)) return false;
  return Perms.has(DiscordTypes.Permissions.ViewChannel | DiscordTypes.Permissions.SendMessages)(
    channel.permissions ?? '0',
  );
};

const channelPicked = (
  interaction: DiscordTypes.APIInteraction,
  action: string,
  channelId: string,
  locale: Locale,
) => {
  if (action !== 'carpool' && action !== 'poll' && action !== 'plan-board') {
    return Effect.succeed(update(buildMenuHome(locale)));
  }
  if (!callerCanWrite(interaction, channelId)) {
    return Effect.succeed(
      update(channelStep(action, locale, m.bot_menu_err_channel_forbidden({}, { locale }))),
    );
  }
  switch (action) {
    case 'carpool':
      return runCommand(carpoolHandler, interaction, { channelId });
    case 'plan-board':
      return runCommand(membershipHandler, interaction, { channelId });
    case 'poll':
      return Effect.succeed(
        update(
          buildMenuStep(
            action,
            m.bot_menu_poll_answers({}, { locale }),
            [
              UI.row([
                UI.button({
                  custom_id: `menu-poll:${channelId}:0`,
                  label: m.bot_menu_poll_single({}, { locale }),
                  style: DiscordTypes.ButtonStyleTypes.PRIMARY,
                }),
                UI.button({
                  custom_id: `menu-poll:${channelId}:1`,
                  label: m.bot_menu_poll_multiple({}, { locale }),
                  style: DiscordTypes.ButtonStyleTypes.PRIMARY,
                }),
              ]),
            ],
            locale,
          ),
        ),
      );
  }
};

const customIdOf = (data: DiscordTypes.APIInteraction['data']): string =>
  data && 'custom_id' in data ? data.custom_id : '';

const firstValue = (data: DiscordTypes.APIInteraction['data']): string =>
  data && 'values' in data ? String(data.values?.[0] ?? '') : '';

const count = (interaction_type: string) =>
  Metric.update(Metric.withAttributes(discordInteractionsTotal, { interaction_type }), 1);

/** Every button and select of the menu. The `custom_id` carries the whole state:
 *  `menu-<step>:<argument>[:<argument>]`. */
export const MenuComponentHandler = Interaction.asEffect().pipe(
  Effect.tap((interaction) =>
    count(interaction.data && 'values' in interaction.data ? 'select' : 'button'),
  ),
  Effect.flatMap((interaction): Effect.Effect<Response, never, SyncRpc | DiscordREST> => {
    const locale = userLocale(interaction);
    const [step, arg = '', arg2 = ''] = customIdOf(interaction.data).split(':');
    const value = firstValue(interaction.data);

    // The only button of the public message: answer with a new private menu, keep the message.
    if (step === 'menu-open') return Effect.succeed(privateMenu(locale));

    const caller = callerOf(interaction);
    if (Option.isNone(caller)) {
      return Effect.succeed(say(m.bot_menu_err_generic({}, { locale })));
    }

    switch (step) {
      case 'menu-nav':
        if (isMenuSection(arg)) return showSection(interaction, caller.value, arg, locale);
        break;
      case 'menu-do':
        if (isMenuActionId(arg)) return startAction(interaction, caller.value, arg, locale);
        break;
      case 'menu-pick':
        return picked(interaction, caller.value, arg, value, locale);
      case 'menu-training':
        return runCommand(createHandler, interaction, {
          options: subCommand({
            type: arg,
            training_type: value === NO_TRAINING_TYPE ? undefined : value,
          }),
        });
      case 'menu-channel':
        return channelPicked(interaction, arg, value, locale);
      case 'menu-poll':
        return Effect.succeed(pollForm(arg, arg2, locale));
      case 'menu-set':
        return setSetting(interaction, caller.value, arg, arg2, locale);
      case 'menu-cancel':
        return cancelEvent(interaction, caller.value, arg, locale);
    }
    // `menu-nav:home`, and anything an older bot version drew.
    return Effect.succeed(update(buildMenuHome(locale)));
  }),
  Effect.withSpan('interaction/menu-component'),
);

export const MenuModalHandler = Effect.Do.pipe(
  Effect.tap(() => count('modal')),
  Effect.bind('interaction', () => Interaction.asEffect()),
  Effect.bind('data', () => ModalSubmitData.asEffect()),
  Effect.flatMap(({ interaction, data }): Effect.Effect<Response, never, SyncRpc | DiscordREST> => {
    const locale = userLocale(interaction);
    const [step, arg = '', arg2 = ''] = data.custom_id.split(':');
    const field = (name: string) => Option.getOrUndefined(modalValueOption(data, name));

    switch (step) {
      case 'menu-poll-form':
        return runCommand(pollHandler, interaction, {
          channelId: arg,
          options: [
            { name: 'question', value: field('question') },
            {
              name: 'options',
              // The server splits on `;`, so one inside a line would make two options of it.
              value: (field('options') ?? '')
                .split('\n')
                .map((line) => line.replaceAll(';', ',').trim())
                .filter((line) => line !== '')
                .join(';'),
            },
            { name: 'multiple', value: arg2 === '1' },
            { name: 'deadline', value: field('deadline') },
          ],
        });
      case 'menu-log': {
        const duration = field('duration');
        // The slash command lets Discord check this range; a text input cannot.
        const minutes = duration === undefined ? undefined : Number(duration);
        if (
          minutes !== undefined &&
          !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440)
        ) {
          return Effect.succeed(say(m.bot_menu_log_invalid_duration({}, { locale })));
        }
        return runCommand(logHandler, interaction, {
          options: subCommand({
            activity: arg,
            duration: minutes,
            note: field('note'),
            date: field('date'),
          }),
        });
      }
      case 'menu-edit': {
        const caller = callerOf(interaction);
        if (Option.isSome(caller)) return saveEvent(interaction, data, caller.value, arg, locale);
      }
    }
    return Effect.succeed(say(m.bot_menu_err_generic({}, { locale })));
  }),
  Effect.withSpan('interaction/menu-modal'),
);

export const MenuComponent = Ix.messageComponent(Ix.idStartsWith('menu-'), MenuComponentHandler);
export const MenuModal = Ix.modalSubmit(Ix.idStartsWith('menu-'), MenuModalHandler);
