import { Discord as DiscordSchemas } from '@sideline/domain';
import * as Ix from 'dfx/Interactions/index';
import { Interaction } from 'dfx/Interactions/index';
import * as DiscordTypes from 'dfx/types';
import { Effect, Metric, Option, Schema } from 'effect';
import { guildLocale, type Locale, userLocale } from '~/locale.js';
import { discordInteractionsTotal } from '~/metrics.js';
import { buildMenuBoard, buildMenuHome } from '~/rest/menu/buildMenu.js';
import { interactionUserId } from '~/schemas.js';
import { SyncRpc } from '~/services/SyncRpc.js';

const decodeSnowflake = Schema.decodeUnknownSync(DiscordSchemas.Snowflake);

/** The menu that only the caller sees. */
export const privateMenu = (locale: Locale): DiscordTypes.CreateInteractionResponseRequest =>
  Ix.response({
    type: DiscordTypes.InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
    data: { ...buildMenuHome(locale), flags: DiscordTypes.MessageFlags.Ephemeral },
  });

/** Public or private is fixed by the first answer, so the lookup cannot run after a deferral: it
 *  must end inside Discord's 3 s limit. No answer in time counts as "not an admin". */
const isTeamAdmin = (interaction: DiscordTypes.APIInteraction) =>
  Effect.Do.pipe(
    Effect.bind('guild_id', () =>
      Effect.fromOption(
        Option.map(Option.fromNullishOr(interaction.guild_id), (id) => decodeSnowflake(id)),
      ),
    ),
    Effect.bind('discord_user_id', () => Effect.fromOption(interactionUserId(interaction))),
    Effect.bind('rpc', () => SyncRpc.asEffect()),
    Effect.flatMap(({ rpc, ...caller }) => rpc['Guild/CheckTeamAdmin'](caller)),
    Effect.map(({ is_admin }) => is_admin),
    Effect.timeout('2 seconds'),
    Effect.catchCause((cause) =>
      Effect.logError('menu: admin lookup failed', cause).pipe(Effect.as(false)),
    ),
  );

/** `/menu` — a team admin posts the public message that stays in the channel, in the server's
 *  language. Everyone else gets the private menu, so members cannot fill a channel with boards. */
export const menuHandler = Interaction.asEffect().pipe(
  Effect.tap(() =>
    Metric.update(
      Metric.withAttributes(discordInteractionsTotal, { interaction_type: 'command' }),
      1,
    ),
  ),
  Effect.flatMap((interaction) =>
    isTeamAdmin(interaction).pipe(
      Effect.map((isAdmin) =>
        isAdmin
          ? Ix.response({
              type: DiscordTypes.InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
              data: buildMenuBoard(guildLocale(interaction)),
            })
          : privateMenu(userLocale(interaction)),
      ),
    ),
  ),
  Effect.withSpan('command/menu'),
);
