import { Discord } from '@sideline/domain';
import * as m from '@sideline/i18n/messages';
import { DiscordREST } from 'dfx/DiscordREST';
import * as Ix from 'dfx/Interactions/index';
import { Interaction } from 'dfx/Interactions/index';
import * as DiscordTypes from 'dfx/types';
import { Effect, Metric, Option } from 'effect';
import { userLocale } from '~/locale.js';
import { discordInteractionsTotal } from '~/metrics.js';
import { paymentQrAttachment } from '~/rcp/finance/paymentQrAttachment.js';
import { interactionUserId } from '~/schemas.js';
import { SyncRpc } from '~/services/SyncRpc.js';
import { buildFinanceStatusEmbed } from './buildFinanceStatusEmbed.js';

export const statusHandler = Interaction.asEffect().pipe(
  Effect.tap(() =>
    Metric.update(
      Metric.withAttributes(discordInteractionsTotal, { interaction_type: 'command' }),
      1,
    ),
  ),
  Effect.flatMap((interaction) => {
    const locale = userLocale(interaction);
    const guildId = interaction.guild_id;

    if (!guildId) {
      return Effect.succeed(
        Ix.response({
          type: DiscordTypes.InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: m.bot_finance_error_noTeam({}, { locale }),
            flags: DiscordTypes.MessageFlags.Ephemeral,
          },
        }),
      );
    }

    const snowflakeGuildId = Discord.Snowflake.makeUnsafe(guildId);
    const maybeUserId = interactionUserId(interaction);

    if (Option.isNone(maybeUserId)) {
      return Effect.succeed(
        Ix.response({
          type: DiscordTypes.InteractionCallbackTypes.CHANNEL_MESSAGE_WITH_SOURCE,
          data: {
            content: m.bot_finance_error_generic({}, { locale }),
            flags: DiscordTypes.MessageFlags.Ephemeral,
          },
        }),
      );
    }

    const discordUserId = maybeUserId.value;

    const work = Effect.Do.pipe(
      Effect.bind('rpc', () => SyncRpc.asEffect()),
      Effect.bind('rest', () => DiscordREST.asEffect()),
      Effect.flatMap(({ rpc, rest }) =>
        rpc['Finance/GetMyStatus']({
          guild_id: snowflakeGuildId,
          discord_user_id: discordUserId,
        }).pipe(
          Effect.map((result) => {
            const allAssignments = result.groups.flatMap((group) =>
              group.assignments.map((a) => ({
                feeName: a.fee_name,
                currency: group.currency,
                dueMinor: a.due_minor,
                paidMinor: a.paid_minor,
                status: a.status,
                effectiveDueAt: Option.getOrNull(a.effective_due_at),
                memberName: a.member_name,
              })),
            );
            const qr = Option.fromNullishOr(result.qr);
            const attachment = Option.map(qr, paymentQrAttachment);
            return {
              payload: buildFinanceStatusEmbed({
                assignments: allAssignments,
                credits: result.groups.map((group) => ({
                  currency: group.currency,
                  balanceMinor: group.credit_minor,
                })),
                qr: Option.map(qr, (q) => ({
                  spayd: q.spayd,
                  imageUrl: `attachment://${q.filename}`,
                })),
                group: { payerName: result.payer_name, paysFor: result.pays_for },
                locale,
              }),
              files: Option.map(attachment, ({ file }) => [file]),
            };
          }),
          Effect.catchTag('FinanceGuildNotFound', () =>
            Effect.succeed({
              payload: buildFinanceStatusEmbed({ assignments: [], locale }),
              files: Option.none<Array<File>>(),
            }),
          ),
          Effect.catchTag('FinanceMemberNotFound', () =>
            Effect.succeed({
              payload: { content: m.bot_finance_error_notMember({}, { locale }) },
              files: Option.none<Array<File>>(),
            }),
          ),
          Effect.catchTag('RpcClientError', () =>
            Effect.succeed({
              payload: { content: m.bot_finance_error_generic({}, { locale }) },
              files: Option.none<Array<File>>(),
            }),
          ),
          Effect.flatMap(({ payload, files }) => {
            const send = Effect.suspend(() =>
              rest.updateOriginalWebhookMessage(interaction.application_id, interaction.token, {
                payload,
              }),
            );
            // `withFiles` wraps the whole REST effect, which is why `send` is suspended — the
            // same shape `handlePaymentReminderReady` uses for the reminder DM's QR.
            return Option.match(files, {
              onNone: () => send,
              onSome: (f) => rest.withFiles(f)(send),
            });
          }),
          Effect.catchTag(['HttpClientError', 'RatelimitedResponse', 'ErrorResponse'], (error) =>
            Effect.logError('Failed to update finance status response', error),
          ),
        ),
      ),
    );

    const deferredEphemeral: DiscordTypes.CreateMessageInteractionCallbackRequest = {
      type: DiscordTypes.InteractionCallbackTypes.DEFERRED_CHANNEL_MESSAGE_WITH_SOURCE,
      data: { flags: DiscordTypes.MessageFlags.Ephemeral },
    };
    // Terminal backstop: the fork resolves the deferred reply; on any unhandled
    // failure or defect still resolve it so the user isn't stuck on "Sideline is
    // thinking…". Mirrors the profile-complete / event-create backstop.
    return Effect.as(
      Effect.forkDetach(
        work.pipe(
          Effect.catchCause((cause) =>
            Effect.logError('finance-status: unexpected failure', cause).pipe(
              Effect.andThen(DiscordREST.asEffect()),
              Effect.flatMap((rest) =>
                rest
                  .updateOriginalWebhookMessage(interaction.application_id, interaction.token, {
                    payload: { content: m.bot_finance_error_generic({}, { locale }) },
                  })
                  .pipe(
                    Effect.catchTag(
                      ['HttpClientError', 'RatelimitedResponse', 'ErrorResponse'],
                      (e) => Effect.logError('Failed to update finance status error response', e),
                    ),
                  ),
              ),
            ),
          ),
        ),
      ),
      deferredEphemeral,
    );
  }),
  Effect.withSpan('command/finance/status'),
);
