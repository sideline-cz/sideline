import * as m from '@sideline/i18n/messages';
import * as Ix from 'dfx/Interactions/index';
import { menuHandler } from './handler.js';

export const MenuCommand = Ix.global(
  {
    name: 'menu',
    description: m.bot_menu_command_description({}, { locale: 'en' }),
    description_localizations: { cs: m.bot_menu_command_description({}, { locale: 'cs' }) },
    // No `default_member_permissions`: every member gets a menu. What it shows depends on the
    // caller's Sideline permissions, resolved by the server.
    dm_permission: false,
  } as const,
  menuHandler,
);
