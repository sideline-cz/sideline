import * as m from '@sideline/i18n/messages';
import { UI } from 'dfx';
import * as Discord from 'dfx/types';
import { Option } from 'effect';
import type { Locale } from '~/locale.js';

/** Discord's own ceiling for a text input. A longer prefill makes it reject the whole modal. */
const INPUT_MAX = 4000;

export interface EventFormValues {
  readonly title: string;
  readonly start_at: string;
  readonly end_at: Option.Option<string>;
  readonly location: Option.Option<string>;
  readonly description: Option.Option<string>;
  readonly all_day: boolean;
}

const prefill = (value: Option.Option<string>) =>
  Option.isSome(value) && value.value !== '' ? { value: value.value } : {};

/** The event form, empty (create) or prefilled (edit). */
export const buildEventModal = (
  customId: string,
  title: string,
  locale: Locale,
  values: Option.Option<EventFormValues> = Option.none(),
): Discord.ModalInteractionCallbackRequestData => {
  const allDay = Option.exists(values, (v) => v.all_day);
  const description = Option.flatMap(values, (v) => v.description);
  // Edit may meet text the web allowed to be longer than the create form does.
  const max = (create: number) => (Option.isSome(values) ? INPUT_MAX : create);
  const tooLong = Option.exists(description, (d) => d.length > INPUT_MAX);

  return {
    custom_id: customId,
    title,
    components: [
      UI.row([
        UI.textInput({
          custom_id: 'event_title',
          label: m.bot_event_title_label({}, { locale }),
          style: Discord.TextInputStyleTypes.SHORT,
          required: true,
          max_length: max(100),
          ...prefill(Option.map(values, (v) => v.title)),
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'event_start',
          label: allDay
            ? m.bot_menu_edit_start_date_label({}, { locale })
            : m.bot_event_start_label({}, { locale }),
          style: Discord.TextInputStyleTypes.SHORT,
          required: true,
          placeholder: m.bot_event_start_placeholder({}, { locale }),
          max_length: 16,
          ...prefill(Option.map(values, (v) => v.start_at)),
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'event_end',
          label: allDay
            ? m.bot_menu_edit_end_date_label({}, { locale })
            : m.bot_event_end_label({}, { locale }),
          style: Discord.TextInputStyleTypes.SHORT,
          required: false,
          placeholder: m.bot_event_end_placeholder({}, { locale }),
          max_length: 16,
          ...prefill(Option.flatMap(values, (v) => v.end_at)),
        }),
      ]),
      UI.row([
        UI.textInput({
          custom_id: 'event_location',
          label: m.bot_event_location_label({}, { locale }),
          style: Discord.TextInputStyleTypes.SHORT,
          required: false,
          placeholder: m.bot_event_location_placeholder({}, { locale }),
          max_length: max(200),
          ...prefill(Option.flatMap(values, (v) => v.location)),
        }),
      ]),
      // Left out when it does not fit, so that saving cannot cut the stored text short: the
      // submit handler reads a missing field as "leave unchanged".
      ...(tooLong
        ? []
        : [
            UI.row([
              UI.textInput({
                custom_id: 'event_description',
                label: m.bot_event_description_label({}, { locale }),
                style: Discord.TextInputStyleTypes.PARAGRAPH,
                required: false,
                max_length: max(1000),
                ...prefill(description),
              }),
            ]),
          ]),
    ],
  };
};
