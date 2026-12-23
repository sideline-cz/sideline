import type { Role } from '@sideline/domain';
import * as m from '@sideline/i18n/messages';
import { UI } from 'dfx';
import * as Discord from 'dfx/types';
import type { Locale } from '~/locale.js';

type Message = (inputs: Record<string, never>, options: { locale: Locale }) => string;

interface MenuAction {
  readonly id: string;
  readonly label: Message;
  readonly description: Message;
  /** Only decides what is SHOWN. The RPC behind the action enforces the permission. */
  readonly permission?: Role.Permission;
}

/** Every topic and action, in display order. An `id` needs a matching case in
 *  `~/interactions/menu.ts`; `MenuActionId` makes a missing one a type error. */
const SECTIONS = {
  events: {
    title: m.bot_menu_section_events,
    actions: [
      { id: 'event-list', label: m.bot_menu_event_list, description: m.bot_menu_event_list_desc },
      {
        id: 'event-create',
        label: m.bot_menu_event_create,
        description: m.bot_menu_event_create_desc,
        permission: 'event:create',
      },
      {
        id: 'event-edit',
        label: m.bot_menu_event_edit,
        description: m.bot_menu_event_edit_desc,
        permission: 'event:edit',
      },
      {
        id: 'event-cancel',
        label: m.bot_menu_event_cancel,
        description: m.bot_menu_event_cancel_desc,
        permission: 'event:cancel',
      },
      {
        id: 'carpool',
        label: m.bot_menu_carpool,
        description: m.bot_menu_carpool_desc,
        permission: 'carpool:manage',
      },
      // `member:edit` is what the web pages behind both links ask for.
      {
        id: 'training-result',
        label: m.bot_menu_training_result,
        description: m.bot_menu_training_result_desc,
        permission: 'member:edit',
      },
      {
        id: 'training-generate',
        label: m.bot_menu_training_generate,
        description: m.bot_menu_training_generate_desc,
        permission: 'member:edit',
      },
    ],
  },
  activity: {
    title: m.bot_menu_section_activity,
    actions: [
      {
        id: 'activity-log',
        label: m.bot_menu_activity_log,
        description: m.bot_menu_activity_log_desc,
      },
      {
        id: 'activity-stats',
        label: m.bot_menu_activity_stats,
        description: m.bot_menu_activity_stats_desc,
      },
      {
        id: 'activity-leaderboard',
        label: m.bot_menu_activity_leaderboard,
        description: m.bot_menu_activity_leaderboard_desc,
      },
    ],
  },
  money: {
    title: m.bot_menu_section_money,
    actions: [
      { id: 'finance', label: m.bot_menu_finance, description: m.bot_menu_finance_desc },
      { id: 'plan', label: m.bot_menu_plan, description: m.bot_menu_plan_desc },
      {
        id: 'plan-board',
        label: m.bot_menu_plan_board,
        description: m.bot_menu_plan_board_desc,
        permission: 'finance:manage_fees',
      },
    ],
  },
  team: {
    title: m.bot_menu_section_team,
    actions: [
      { id: 'rules', label: m.bot_menu_rules, description: m.bot_menu_rules_desc },
      { id: 'assistant', label: m.bot_menu_assistant, description: m.bot_menu_assistant_desc },
      {
        id: 'poll',
        label: m.bot_menu_poll,
        description: m.bot_menu_poll_desc,
        permission: 'poll:manage',
      },
    ],
  },
  settings: {
    title: m.bot_menu_section_settings,
    actions: [
      {
        id: 'settings-events',
        label: m.bot_menu_settings_events,
        description: m.bot_menu_settings_events_desc,
      },
      { id: 'profile', label: m.bot_menu_profile, description: m.bot_menu_profile_desc },
      {
        id: 'settings-calendar',
        label: m.bot_menu_settings_calendar,
        description: m.bot_menu_settings_calendar_desc,
      },
      {
        id: 'settings-language',
        label: m.bot_menu_settings_language,
        description: m.bot_menu_settings_language_desc,
      },
    ],
  },
  account: {
    title: m.bot_menu_section_account,
    actions: [
      { id: 'login', label: m.bot_menu_login, description: m.bot_menu_login_desc },
      { id: 'bug', label: m.bot_menu_bug, description: m.bot_menu_bug_desc },
      { id: 'idea', label: m.bot_menu_idea, description: m.bot_menu_idea_desc },
      {
        id: 'sudo',
        label: m.bot_menu_sudo,
        description: m.bot_menu_sudo_desc,
        permission: 'team:manage',
      },
    ],
  },
} as const satisfies Record<
  string,
  { readonly title: Message; readonly actions: ReadonlyArray<MenuAction> }
>;

export type MenuSection = keyof typeof SECTIONS;
export type MenuActionId = (typeof SECTIONS)[MenuSection]['actions'][number]['id'];

const COLOR = 0x5865f2;
/** Two per row: a phone cuts the label of anything narrower. */
const BUTTONS_PER_ROW = 2;

type MenuButton = { readonly custom_id: string; readonly label: string };

export const buttonRows = (buttons: ReadonlyArray<MenuButton>, style: Discord.ButtonStyleTypes) =>
  Array.from({ length: Math.ceil(buttons.length / BUTTONS_PER_ROW) }, (_, row) =>
    UI.row(
      buttons
        .slice(row * BUTTONS_PER_ROW, (row + 1) * BUTTONS_PER_ROW)
        .map((b) => UI.button({ ...b, style })),
    ),
  );

export const isMenuSection = (value: string): value is MenuSection =>
  Object.hasOwn(SECTIONS, value);

export const isMenuActionId = (value: string): value is MenuActionId =>
  Object.values(SECTIONS).some((s) => s.actions.some((a) => a.id === value));

export const sectionOf = (action: MenuActionId): MenuSection =>
  (Object.keys(SECTIONS) as Array<MenuSection>).find((key) =>
    SECTIONS[key].actions.some((a) => a.id === action),
  ) ?? 'events';

/** What every member can do, one line per topic. Permission-only actions stay out: the message is
 *  the same for everyone. */
const boardTopics = (locale: Locale) =>
  Object.values(SECTIONS)
    .map((section: { readonly title: Message; readonly actions: ReadonlyArray<MenuAction> }) => {
      const labels = section.actions
        .filter((a) => a.permission === undefined)
        .map((a) => a.label({}, { locale }));
      return `**${section.title({}, { locale })}**\n${labels.join('\n')}`;
    })
    .join('\n\n');

/** The public message: what the menu is for, and the one button. */
export const buildMenuBoard = (locale: Locale) => ({
  embeds: [
    {
      title: m.bot_menu_board_title({}, { locale }),
      description: m.bot_menu_board_body({ topics: boardTopics(locale) }, { locale }),
      color: COLOR,
    },
  ],
  components: buttonRows(
    [{ custom_id: 'menu-open', label: m.bot_menu_board_button({}, { locale }) }],
    Discord.ButtonStyleTypes.PRIMARY,
  ),
});

export const buildMenuHome = (locale: Locale) => ({
  embeds: [
    {
      title: m.bot_menu_home_title({}, { locale }),
      description: m.bot_menu_home_body({}, { locale }),
      color: COLOR,
    },
  ],
  components: buttonRows(
    Object.entries(SECTIONS).map(([key, section]) => ({
      custom_id: `menu-nav:${key}`,
      label: section.title({}, { locale }),
    })),
    Discord.ButtonStyleTypes.SECONDARY,
  ),
});

export const buildMenuSection = (
  key: MenuSection,
  permissions: ReadonlyArray<string>,
  locale: Locale,
) => {
  const section: { readonly title: Message; readonly actions: ReadonlyArray<MenuAction> } =
    SECTIONS[key];
  const actions = section.actions.filter(
    (a) => a.permission === undefined || permissions.includes(a.permission),
  );
  return {
    embeds: [
      {
        title: section.title({}, { locale }),
        description: actions
          .map((a) => `**${a.label({}, { locale })}**\n${a.description({}, { locale })}`)
          .join('\n\n'),
        color: COLOR,
      },
    ],
    components: buttonRows(
      [
        ...actions.map((a) => ({ custom_id: `menu-do:${a.id}`, label: a.label({}, { locale }) })),
        { custom_id: 'menu-nav:home', label: m.bot_menu_back({}, { locale }) },
      ],
      Discord.ButtonStyleTypes.SECONDARY,
    ),
  };
};

/** One step of a flow: a question, its control, and the way back to the topic. */
export const buildMenuStep = (
  action: MenuActionId,
  question: string,
  controls: ReadonlyArray<Discord.ActionRowComponentForMessageRequest>,
  locale: Locale,
) => ({
  embeds: [{ description: question, color: COLOR }],
  components: [
    ...controls,
    ...buttonRows(
      [{ custom_id: `menu-nav:${sectionOf(action)}`, label: m.bot_menu_back({}, { locale }) }],
      Discord.ButtonStyleTypes.SECONDARY,
    ),
  ],
});
