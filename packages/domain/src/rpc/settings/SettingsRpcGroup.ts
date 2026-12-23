import { Schema } from 'effect';
import { Rpc, RpcGroup } from 'effect/unstable/rpc';
import * as Discord from '../../models/Discord.js';
import * as User from '../../models/User.js';
import { MySettings, SettingsNotMember } from './SettingsRpcModels.js';

const caller = { guild_id: Discord.Snowflake, discord_user_id: Discord.Snowflake };

export const SettingsRpcGroup = RpcGroup.make(
  Rpc.make('GetMySettings', { payload: caller, success: MySettings, error: SettingsNotMember }),
  // Only the keys that are present change, so two fast clicks cannot undo each other. The profile
  // is not here: `Guild/CompleteMemberProfile` saves it.
  Rpc.make('UpdateMySettings', {
    payload: {
      ...caller,
      show_attendee_list: Schema.optionalKey(Schema.Boolean),
      rsvp_dms_training: Schema.optionalKey(Schema.Boolean),
      rsvp_dms_tournament: Schema.optionalKey(Schema.Boolean),
      rsvp_dms_other: Schema.optionalKey(Schema.Boolean),
      personal_channels_split: Schema.optionalKey(Schema.Boolean),
      locale: Schema.optionalKey(User.Locale),
    },
    success: MySettings,
    error: SettingsNotMember,
  }),
  // The member's private calendar address. `renew` makes a new one; the old one stops working.
  Rpc.make('GetMyCalendarLink', {
    payload: { ...caller, renew: Schema.Boolean },
    success: Schema.Struct({ url: Schema.String }),
    error: SettingsNotMember,
  }),
).prefix('Settings/');
