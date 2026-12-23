import { Schema } from 'effect';
import * as User from '../../models/User.js';

// What a member can change about themself. The event switches belong to the membership in the
// guild's team; the language and the profile belong to the user, in every team.
export class MySettings extends Schema.Class<MySettings>('MySettings')({
  show_attendee_list: Schema.Boolean,
  rsvp_dms_training: Schema.Boolean,
  rsvp_dms_tournament: Schema.Boolean,
  rsvp_dms_other: Schema.Boolean,
  personal_channels_split: Schema.Boolean,
  // False when the team has no personal channels, so there is nothing to split.
  personal_channels_available: Schema.Boolean,
  locale: User.Locale,
  name: Schema.OptionFromNullOr(Schema.String),
  // `YYYY-MM-DD`
  birth_date: Schema.OptionFromNullOr(Schema.String),
  gender: Schema.OptionFromNullOr(User.Gender),
  jersey_number: Schema.OptionFromNullOr(Schema.Number),
}) {}

export class SettingsNotMember extends Schema.TaggedErrorClass<SettingsNotMember>()(
  'SettingsNotMember',
  {},
) {}
