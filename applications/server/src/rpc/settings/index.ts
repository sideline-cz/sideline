/** The member's own settings, for the "My settings" topic of the Discord `/menu`. */
import {
  type Discord,
  SettingsRpcGroup,
  SettingsRpcModels,
  type Team,
  type TeamMember,
  type User,
} from '@sideline/domain';
import { LogicError, Options } from '@sideline/effect-lib';
import { Effect, Option } from 'effect';
import { buildWebcalUrl } from '~/api/ical.js';
import { EventsRepository } from '~/repositories/EventsRepository.js';
import { ICalTokensRepository } from '~/repositories/ICalTokensRepository.js';
import { TeamMembersRepository } from '~/repositories/TeamMembersRepository.js';
import { TeamsRepository } from '~/repositories/TeamsRepository.js';
import { UsersRepository } from '~/repositories/UsersRepository.js';
import { saveEventPreferences } from '~/services/eventPreferences.js';

interface Caller {
  readonly guild_id: Discord.Snowflake;
  readonly discord_user_id: Discord.Snowflake;
}

interface Change extends Caller {
  readonly show_attendee_list?: boolean;
  readonly rsvp_dms_training?: boolean;
  readonly rsvp_dms_tournament?: boolean;
  readonly rsvp_dms_other?: boolean;
  readonly personal_channels_split?: boolean;
  readonly locale?: User.Locale;
}

const notMember = () => new SettingsRpcModels.SettingsNotMember();

const handlers = Effect.Do.pipe(
  Effect.bind('teams', () => TeamsRepository.asEffect()),
  Effect.bind('members', () => TeamMembersRepository.asEffect()),
  Effect.bind('users', () => UsersRepository.asEffect()),
  Effect.bind('events', () => EventsRepository.asEffect()),
  Effect.bind('icalTokens', () => ICalTokensRepository.asEffect()),
  Effect.map(({ teams, members, users, events, icalTokens }) => {
    const findMember = ({ guild_id, discord_user_id }: Caller) =>
      teams.findByGuildId(guild_id).pipe(
        Effect.flatMap(Options.toEffect(notMember)),
        Effect.flatMap((team) => members.findMembershipByDiscordAndTeam(discord_user_id, team.id)),
        Effect.flatMap(Options.toEffect(notMember)),
      );

    const read = (member: {
      readonly id: TeamMember.TeamMemberId;
      readonly team_id: Team.TeamId;
      readonly user_id: User.UserId;
    }) =>
      Effect.all({
        prefs: members
          .findEventPreferences(member.id)
          .pipe(Effect.flatMap(Options.toEffect(notMember))),
        user: users.findById(member.user_id).pipe(Effect.flatMap(Options.toEffect(notMember))),
        roster: members
          .findRosterMemberByIds(member.team_id, member.id)
          .pipe(Effect.flatMap(Options.toEffect(notMember))),
      }).pipe(
        Effect.map(
          ({ prefs, user, roster }) =>
            new SettingsRpcModels.MySettings({
              ...prefs,
              locale: user.locale,
              // From the roster row: it reads the date as text. `User.birth_date` is a day off
              // when the process does not run in UTC.
              name: roster.name,
              birth_date: roster.birth_date,
              gender: roster.gender,
              jersey_number: roster.jersey_number,
            }),
        ),
      );

    return {
      'Settings/GetMySettings': (input: Caller) => findMember(input).pipe(Effect.flatMap(read)),

      'Settings/UpdateMySettings': (input: Change) =>
        findMember(input).pipe(
          Effect.tap((member) =>
            saveEventPreferences(
              members,
              events,
              { id: member.id, teamId: member.team_id },
              {
                showAttendeeList: input.show_attendee_list,
                rsvpDmsTraining: input.rsvp_dms_training,
                rsvpDmsTournament: input.rsvp_dms_tournament,
                rsvpDmsOther: input.rsvp_dms_other,
                personalChannelsSplit: input.personal_channels_split,
              },
            ),
          ),
          Effect.tap((member) =>
            input.locale === undefined
              ? Effect.void
              : users.updateLocale({ id: member.user_id, locale: input.locale }).pipe(
                  Effect.catchTag(
                    'NoSuchElementError',
                    LogicError.withMessage(() => 'Failed updating locale — no row returned'),
                  ),
                ),
          ),
          Effect.flatMap(read),
        ),

      'Settings/GetMyCalendarLink': (input: Caller & { readonly renew: boolean }) =>
        findMember(input).pipe(
          Effect.flatMap((member) =>
            (input.renew
              ? icalTokens.regenerate(member.user_id)
              : icalTokens.findByUserId(member.user_id).pipe(
                  Effect.flatMap(
                    Option.match({
                      onNone: () => icalTokens.create(member.user_id),
                      onSome: Effect.succeed,
                    }),
                  ),
                )
            ).pipe(
              Effect.catchTag(
                'NoSuchElementError',
                LogicError.withMessage(() => 'Failed creating iCal token — no row returned'),
              ),
            ),
          ),
          Effect.map(({ token }) => ({ url: buildWebcalUrl(token) })),
        ),
    };
  }),
);

export const SettingsRpcLive = SettingsRpcGroup.SettingsRpcGroup.toLayer(handlers);
