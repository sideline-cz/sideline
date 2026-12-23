import type { Team, TeamMember } from '@sideline/domain';
import { Effect, Option, type ServiceMap } from 'effect';
import type { EventsRepository } from '~/repositories/EventsRepository.js';
import type {
  EventPreferencesChange,
  TeamMembersRepository,
} from '~/repositories/TeamMembersRepository.js';

/** The one save of a member's own event preferences, for the web and for the Discord menu.
 *  Returns the preferences as they were before; `None` when the member does not exist. */
export const saveEventPreferences = (
  members: ServiceMap.Service.Shape<typeof TeamMembersRepository>,
  events: ServiceMap.Service.Shape<typeof EventsRepository>,
  member: { readonly id: TeamMember.TeamMemberId; readonly teamId: Team.TeamId },
  change: EventPreferencesChange,
) =>
  members.findEventPreferences(member.id).pipe(
    Effect.tap(
      Option.match({
        onNone: () => Effect.void,
        onSome: (current) =>
          members.updateEventPreferences(member.id, change).pipe(
            // Only `showAttendeeList` changes a rendered card — dirtying every upcoming
            // event of the whole team for the other toggles would be ~1200 pointless
            // reconcile round trips per toggle (plan §6.5/S6).
            Effect.andThen(
              change.showAttendeeList !== undefined &&
                change.showAttendeeList !== current.show_attendee_list
                ? events.markTeamUpcomingEventsPersonalMessagesDirty(member.teamId)
                : Effect.void,
            ),
          ),
      }),
    ),
  );
