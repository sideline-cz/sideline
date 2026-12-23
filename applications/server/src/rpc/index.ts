import { Layer } from 'effect';
import { AchievementRpcLive } from './achievement/index.js';
import { ActivityRpcLive } from './activity/index.js';
import { AssistantRpcLive } from './assistant/index.js';
import { BotInfoRpcLive } from './botInfo/index.js';
import { CarpoolsRpcLive } from './carpool/index.js';
import { ChannelsRpcLive } from './channel/index.js';
import { DiscordReadRpcLive } from './discordRead/index.js';
import { EmailRpcLive } from './email/index.js';
import { EventsRpcLive } from './event/index.js';
import { FinanceRpcLive } from './finance/index.js';
import { GuildsRpcLive } from './guild/index.js';
import { InvitesRpcLive } from './invite/index.js';
import { MembershipRpcLive } from './membership/index.js';
import { PersonalEventsRpcLive } from './personalEvents/index.js';
import { PollsRpcLive } from './poll/index.js';
import { RoleProvisionRpcLive } from './roleProvision/index.js';
import { RulesRpcLive } from './rules/index.js';
import { RulesQuizRpcLive } from './rulesQuiz/index.js';
import { SettingsRpcLive } from './settings/index.js';
import { SummarizeRpcLive } from './summarize/index.js';
import { TeamChallengeSyncEventsRpcLive } from './teamChallenge/index.js';
import { WeeklySummaryRpcLive } from './weeklySummary/index.js';

export const SyncRpcsLive = Layer.mergeAll(
  ChannelsRpcLive,
  GuildsRpcLive,
  EventsRpcLive,
  ActivityRpcLive,
  InvitesRpcLive,
  AchievementRpcLive,
  BotInfoRpcLive,
  RoleProvisionRpcLive,
  WeeklySummaryRpcLive,
  TeamChallengeSyncEventsRpcLive,
  FinanceRpcLive,
  CarpoolsRpcLive,
  EmailRpcLive,
  SummarizeRpcLive,
  PollsRpcLive,
  PersonalEventsRpcLive,
  RulesRpcLive,
  RulesQuizRpcLive,
  MembershipRpcLive,
  DiscordReadRpcLive,
  AssistantRpcLive,
  SettingsRpcLive,
);
