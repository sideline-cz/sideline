import * as Ix from 'dfx/Interactions/index';
import { AssistantCommand } from '~/commands/assistant/index.js';
import { CarpoolCommand } from '~/commands/carpool/index.js';
import { CompleteCommand } from '~/commands/complete/index.js';
import { EventCommand } from '~/commands/event/index.js';
import { FinanceCommand } from '~/commands/finance/index.js';
import { InfoCommand } from '~/commands/info/index.js';
import { LoginCommand } from '~/commands/login/index.js';
import { MakanickoCommand } from '~/commands/makanicko/index.js';
import { MembershipCommand } from '~/commands/membership/index.js';
import { MenuCommand } from '~/commands/menu/index.js';
import { PollCommand } from '~/commands/poll/index.js';
import { ReportCommand } from '~/commands/report/index.js';
import { RulesCommand } from '~/commands/rules/index.js';
import { SudoCommand } from '~/commands/sudo/index.js';
import { SummarizeCommand } from '~/commands/summarize/index.js';
import { SummonCommand } from '~/commands/summon/index.js';
import { TrainingCommand } from '~/commands/training/index.js';

export const commandBuilder = Ix.builder
  .add(EventCommand)
  .add(MakanickoCommand)
  .add(FinanceCommand)
  .add(InfoCommand)
  .add(SummonCommand)
  .add(SummarizeCommand)
  .add(CarpoolCommand)
  .add(TrainingCommand)
  .add(PollCommand)
  .add(RulesCommand)
  .add(SudoCommand)
  .add(LoginCommand)
  .add(CompleteCommand)
  .add(ReportCommand)
  .add(MembershipCommand)
  .add(AssistantCommand)
  .add(MenuCommand);
