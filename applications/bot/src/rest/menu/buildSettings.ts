import type { SettingsRpcModels } from '@sideline/domain';
import * as m from '@sideline/i18n/messages';
import { UI } from 'dfx';
import * as Discord from 'dfx/types';
import type { Locale } from '~/locale.js';
import { buildMenuStep, buttonRows } from './buildMenu.js';

/** The on/off settings: `custom_id` word → field of `Settings/UpdateMySettings`. */
export const TOGGLES = {
  attendees: 'show_attendee_list',
  'dm-training': 'rsvp_dms_training',
  'dm-tournament': 'rsvp_dms_tournament',
  'dm-other': 'rsvp_dms_other',
} as const;

export type Toggle = keyof typeof TOGGLES;

export const isToggle = (value: string): value is Toggle => Object.hasOwn(TOGGLES, value);

const { SECONDARY, SUCCESS, DANGER } = Discord.ButtonStyleTypes;

const mark = (on: boolean) => (on ? '✅' : '❌');

const channelsLabel = (split: boolean, locale: Locale) =>
  split ? m.eventPrefs_channelsSplit({}, { locale }) : m.eventPrefs_channelsOne({}, { locale });

/** Every button carries the value it sets, not "flip": a second click on an old screen is safe. */
const toggleId = (toggle: Toggle, s: SettingsRpcModels.MySettings) =>
  `menu-set:${toggle}:${s[TOGGLES[toggle]] ? '0' : '1'}`;

export const buildEventSettings = (
  s: SettingsRpcModels.MySettings,
  locale: Locale,
  notice?: string,
) => {
  const reminders = [
    { toggle: 'dm-training', label: m.eventPrefs_remindersTraining({}, { locale }) },
    { toggle: 'dm-tournament', label: m.eventPrefs_remindersTournament({}, { locale }) },
    { toggle: 'dm-other', label: m.eventPrefs_remindersOther({}, { locale }) },
  ] as const;
  const lines = [
    ...(notice === undefined ? [] : [notice]),
    ...(s.personal_channels_available
      ? [
          `**${m.eventPrefs_channels({}, { locale })}: ${channelsLabel(s.personal_channels_split, locale)}**\n${m.bot_menu_settings_channels_help({}, { locale })}`,
        ]
      : [
          `**${m.eventPrefs_channels({}, { locale })}**\n${m.bot_menu_settings_channels_off({}, { locale })}`,
        ]),
    `**${m.eventPrefs_reminders({}, { locale })}**\n${m.bot_menu_settings_reminders_help({}, { locale })}\n${reminders
      .map(({ toggle, label }) => `${mark(s[TOGGLES[toggle]])} ${label}`)
      .join('\n')}`,
    `**${m.eventPrefs_showAttendees({}, { locale })}:** ${mark(s.show_attendee_list)}\n${m.eventPrefs_showAttendeesHelp({}, { locale })}`,
    m.bot_menu_settings_tap({}, { locale }),
  ];
  return buildMenuStep(
    'settings-events',
    lines.join('\n\n'),
    buttonRows(
      [
        ...(s.personal_channels_available
          ? [
              {
                custom_id: `menu-set:split:${s.personal_channels_split ? '0' : '1'}`,
                label: `🔀 ${channelsLabel(!s.personal_channels_split, locale)}`,
              },
            ]
          : []),
        ...reminders.map(({ toggle, label }) => ({
          custom_id: toggleId(toggle, s),
          label: `${mark(s[TOGGLES[toggle]])} ${label}`,
        })),
        {
          custom_id: toggleId('attendees', s),
          label: `${mark(s.show_attendee_list)} ${m.eventPrefs_showAttendees({}, { locale })}`,
        },
      ],
      SECONDARY,
    ),
    locale,
  );
};

/** The switch deletes the member's channels, so it needs a second click. */
export const buildSplitConfirm = (split: boolean, locale: Locale) =>
  buildMenuStep(
    'settings-events',
    split ? m.eventPrefs_confirmToSplit({}, { locale }) : m.eventPrefs_confirmToOne({}, { locale }),
    buttonRows(
      [
        {
          custom_id: `menu-set:split-ok:${split ? '1' : '0'}`,
          label: m.eventPrefs_confirmAction({}, { locale }),
        },
      ],
      DANGER,
    ),
    locale,
  );

export const buildLanguageSettings = (s: SettingsRpcModels.MySettings, locale: Locale) => {
  const button = (value: Locale, label: string) =>
    UI.button({
      custom_id: `menu-set:locale:${value}`,
      label,
      style: s.locale === value ? SUCCESS : SECONDARY,
    });
  return buildMenuStep(
    'settings-language',
    m.bot_menu_settings_language_body({}, { locale }),
    [UI.row([button('cs', '🇨🇿 Čeština'), button('en', '🇬🇧 English')])],
    locale,
  );
};

export const buildCalendarSettings = (url: string, locale: Locale) =>
  buildMenuStep(
    'settings-calendar',
    m.bot_menu_settings_calendar_body({ url }, { locale }),
    buttonRows(
      [
        {
          custom_id: 'menu-set:calendar:renew',
          label: m.bot_menu_settings_calendar_renew({}, { locale }),
        },
      ],
      DANGER,
    ),
    locale,
  );
