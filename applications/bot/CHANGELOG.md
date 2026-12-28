# Changelog

## 0.65.1

### 🐛 Fixes
- keep the rules quiz GIF when marking a completion (#884)

## 0.65.0

### 🚀 Features
- show who completed the daily rules quiz on its post (#882)

## 0.64.0

### 🚀 Features
- explain in /menu why the event channel switch is missing (#878)

## 0.63.0

### 🚀 Features
- personal settings in the Discord /menu (#877)

## 0.62.0

### 🚀 Features
- /menu posts a public message that stays in the channel (#876)
- guided /menu in Discord, with edit and cancel for events (#875)

## 0.61.0

### 🚀 Features
- linked payer — one member pays another member's fees (#864)

### 🐛 Fixes
- the server re-claims onboarding syncs stuck in 'syncing' (#858)

## 0.60.3

### 🐛 Fixes
- a crashing invite or onboarding sync no longer takes the rest of the batch with it (#857)

## 0.60.2

### 🐛 Fixes
- a crashing event no longer blocks the bot's other sync queues (#855)

## 0.60.1

### 🐛 Fixes
- one deleted roster no longer blocks all Discord role and channel sync (#853)

## 0.60.0

### 🚀 Features
- let a coach set another member's RSVP (web + AI assistant) (#852)

### 🐛 Fixes
- show the currency refusal when an assistant plan move hits it (#851)

## 0.59.0

### 🚀 Features
- chat with the AI assistant in a Discord thread via /assistant (#848)

## 0.58.2

### 🐛 Fixes
- refuse moving a paid member to a fee plan in another currency (#845)

## 0.58.1

### 🐛 Fixes
- provide HttpClient to handlers so /report can reach GitHub (#824)
- late-RSVP notice says which answer the member changed from (#825)
- keep email page indicator custom_id under Discord's 100-char cap (#827)

## 0.58.0

### 🚀 Features
- assistant reads Discord messages live (#814)

## 0.57.1

_No notable changes._

## 0.57.0

### 🚀 Features
- server-to-bot RPC transport (#810)

## 0.56.0

_No notable changes._

## 0.38.2

### 🐛 Fixes
- Discord file uploads are actually sent — `layerUndici` never wrote the multipart body (#604)

## 0.38.1

### 🐛 Fixes
- a defect on one outbox event no longer pins the rules-quiz poll loop forever (#602)

## 0.38.0

### 🚀 Features
- rules quizzes now show the play: 218 animated clips rendered into the image (#600)

## 0.37.3

### 🐛 Fixes
- settle the Czech scenario terminology (#598)
- keep reporting the bot version, so /api/version stops reading "unknown" after a server restart (#598)

## 0.37.2

### 🐛 Fixes
- post scheduled rules quizzes in the team's language, not always English (#594)

## 0.37.1

### 🐛 Fixes
- rewrite the Czech scenario content that read as translation (#590)

## 0.37.0

### 🚀 Features
- private /rules, and a scheduled rules quiz per team (#588)

### 🐛 Fixes
- declare @sideline/rules so the pruned production image can start (#587)

## 0.36.0

### 🚀 Features
- a rules quiz in Discord — public question, private chain (#584)

## 0.35.0

### 🚀 Features
- rules achievements, evaluated per active membership (#578)

## 0.34.1

### 🐛 Fixes
- label the coming-later modal field as required, not optional (#550)

## 0.34.0

### 🚀 Features
- rename "maybe" to "coming later" with a required reason (#549)

## 0.33.0

### 🚀 Features
- remove the global events board (Release A) (#547)

## 0.32.2

### 🐛 Fixes
- ship channel-by-type Release A (mis-typed as chore in #541) (#544)

## 0.32.1

### 🐛 Fixes
- remove finished events from personal channels (#540)

## 0.32.0

### 🚀 Features
- MajNet standard /healthz and /info endpoints on all apps (#538)

## 0.31.1

### 🐛 Fixes
- create group/roster roles with no global permissions (#537)

## 0.31.0

### 🚀 Features
- driver route notes on cars (#531)
