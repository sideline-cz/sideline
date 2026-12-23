import * as Ix from 'dfx/Interactions/index';
import { Interaction } from 'dfx/Interactions/index';
import * as DiscordTypes from 'dfx/types';
import { Effect, Metric } from 'effect';
import { userLocale } from '~/locale.js';
import { discordInteractionsTotal } from '~/metrics.js';
import { buildMenuHome } from '~/rest/menu/buildMenu.js';

/** `/menu` — the same private menu the posted "Open menu" button opens. */
export const menuHandler = Interaction.asEffect().pipe(
  Effect.tap(() =>
    Metric.update(
      Metric.withAttributes(discordInteractionsTotal, { interaction_type: 'command' }),
      1,
    ),
  ),
  Effect.map((interaction) =>
    Ix.response({
      type: DiscordTypes.InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
      data: {
        ...buildMenuHome(userLocale(interaction)),
        flags: DiscordTypes.MessageFlags.Ephemeral,
      },
    }),
  ),
  Effect.withSpan('command/menu'),
);
