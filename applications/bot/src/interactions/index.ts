import * as Ix from 'dfx/Interactions/index';
import { AssistantConfirmButton, AssistantRejectButton } from './assistant.js';
import { AttendeesButton, AttendeesPageButton } from './attendees.js';
import {
  CarpoolAddButtonReg,
  CarpoolAddModal,
  CarpoolAssignButton,
  CarpoolAssignPickSelect,
  CarpoolCapacityButton,
  CarpoolCapacityModal,
  CarpoolKickButton,
  CarpoolKickPickSelect,
  CarpoolLeaveButtonReg,
  CarpoolLeaveMineButtonReg,
  CarpoolNoteButton,
  CarpoolNoteModal,
  CarpoolRemoveButtonReg,
  CarpoolReserveButtonReg,
} from './carpool.js';
import { ClaimButton, UnclaimButton } from './claim.js';
import {
  EmailApproveButton,
  EmailRejectButton,
  EmailSendOriginalButton,
} from './email-approval.js';
import {
  EmailDetailOpenButton,
  EmailDetailPageButton,
  EmailOriginalOpenButton,
  EmailOriginalPageButton,
} from './email-pages.js';
import { EventCreateModal } from './event-create.js';
import { EventCreateAutocomplete } from './event-create-autocomplete.js';
import { EventTypeAutocomplete } from './event-type-autocomplete.js';
import { MakanickoLogAutocomplete } from './makanicko-log-autocomplete.js';
import {
  MembershipMineButtonReg,
  MembershipOpenButtonReg,
  MembershipPlanButtonReg,
} from './membership.js';
import { MenuComponent, MenuModal } from './menu.js';
import {
  PollAddButtonReg,
  PollAddModalReg,
  PollCloseButtonReg,
  PollOpenButtonReg,
  PollRemoveButtonReg,
  PollRemoveSelectSubmitReg,
  PollVoteButtonReg,
  PollVotersButtonReg,
} from './poll.js';
import { ProfileCompleteModal } from './profile-complete.js';
import { ProfileVerifyButton } from './profile-verify.js';
import { ReportModal } from './report.js';
import { RosterApproveButton, RosterDeclineButton } from './roster-approval.js';
import { RsvpAddMessageButton, RsvpButton, RsvpClearMessageButton, RsvpModal } from './rsvp.js';
import { RulesStartButtonReg, RulesStepButtonReg } from './rules.js';
import { SudoLeaveButtonReg } from './sudo.js';
import { TrainingResultAutocomplete } from './training-result-autocomplete.js';
import {
  UpcomingAddMessageButton,
  UpcomingClearMessageButton,
  UpcomingRsvpButton,
  UpcomingRsvpModal,
} from './upcoming-rsvp.js';

export const interactionBuilder = Ix.builder
  .add(RsvpButton)
  .add(RsvpAddMessageButton)
  .add(RsvpClearMessageButton)
  .add(RsvpModal)
  .add(AttendeesButton)
  .add(AttendeesPageButton)
  .add(EventCreateModal)
  .add(UpcomingRsvpButton)
  .add(UpcomingAddMessageButton)
  .add(UpcomingClearMessageButton)
  .add(UpcomingRsvpModal)
  .add(EventCreateAutocomplete)
  .add(EventTypeAutocomplete)
  .add(MakanickoLogAutocomplete)
  .add(TrainingResultAutocomplete)
  .add(ClaimButton)
  .add(UnclaimButton)
  .add(EmailApproveButton)
  .add(EmailSendOriginalButton)
  .add(EmailRejectButton)
  .add(EmailDetailOpenButton)
  .add(EmailOriginalOpenButton)
  .add(EmailDetailPageButton)
  .add(EmailOriginalPageButton)
  .add(CarpoolAddButtonReg)
  .add(CarpoolAddModal)
  .add(CarpoolReserveButtonReg)
  .add(CarpoolLeaveButtonReg)
  .add(CarpoolLeaveMineButtonReg)
  .add(CarpoolRemoveButtonReg)
  .add(CarpoolAssignButton)
  .add(CarpoolAssignPickSelect)
  .add(CarpoolCapacityButton)
  .add(CarpoolCapacityModal)
  .add(CarpoolKickButton)
  .add(CarpoolKickPickSelect)
  .add(CarpoolNoteButton)
  .add(CarpoolNoteModal)
  .add(RosterApproveButton)
  .add(RosterDeclineButton)
  .add(PollOpenButtonReg)
  .add(PollVoteButtonReg)
  .add(PollAddButtonReg)
  .add(PollAddModalReg)
  .add(PollCloseButtonReg)
  .add(PollVotersButtonReg)
  .add(RulesStartButtonReg)
  .add(RulesStepButtonReg)
  .add(PollRemoveButtonReg)
  .add(PollRemoveSelectSubmitReg)
  .add(SudoLeaveButtonReg)
  .add(ProfileCompleteModal)
  .add(ProfileVerifyButton)
  .add(ReportModal)
  .add(MembershipOpenButtonReg)
  .add(MembershipMineButtonReg)
  .add(MembershipPlanButtonReg)
  .add(AssistantConfirmButton)
  .add(AssistantRejectButton)
  .add(MenuComponent)
  .add(MenuModal);
