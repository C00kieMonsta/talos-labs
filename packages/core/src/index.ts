export { CORE_VERSION } from "./version";

export * from "./domain/system-state";
export * from "./domain/finding";
export * from "./domain/rule";
export * from "./domain/report";
export { assertSystemState, isSystemState, SystemStateGuardError, UNAVAILABLE_REASONS } from "./domain/system-state.guard";
export { toCapabilities, AUTOMATION_STATUSES } from "./domain/capabilities.guard";

export * from "./ports/system-state-port";
export * from "./ports/explainer-port";
export * from "./ports/fix-port";
export * from "./ports/license-port";
export * from "./ports/secret-store-port";
export * from "./ports/report-store-port";
export * from "./ports/watch-port";

export { evaluate, evaluateRule, sanitiseEvidence } from "./engine/evaluate";
export { computeScore, gradeFor, pointsFor, CRITICAL_CAP } from "./engine/score";
export { reportIdFor } from "./engine/report-id";
export { headlineFor, unknownHeadline } from "./engine/headline";

export { MACOS_CATALOG, MACOS_CATALOG_VERSION, MACOS_CIS_EDITION } from "./rules/macos/index";

export {
  toExplainerContext,
  explainerEligibleRuleIds,
  buildSystemPrompt,
  EXPLANATION_JSON_SCHEMA,
  PRIORITISATION_JSON_SCHEMA,
  ANSWER_JSON_SCHEMA,
  WATCH_JSON_SCHEMA,
  CHAT_JSON_SCHEMA,
  CHECKUP_JSON_SCHEMA,
  validateChat,
  validateChatAnswer,
  validateCheckup,
  claimsAppIdentity,
  claimsAction,
  replyRejected,
  containsMachineText,
  containsDayNumbers,
  containsReassurance,
  CHAT_LIMITS,
  clampChatHistory,
  clampChatQuestion,
  toWatchContext,
  WATCH_RULE_ID,
  buildOnDeviceWatchPrompt,
  buildOnDeviceWatchInstructions,
  validateExplanation,
  validatePrioritisation,
  validateAnswer,
  containsCommandText,
  clampQuestion,
  clampHistory,
  ON_DEVICE_LIMITS,
  ON_DEVICE_CHAT_LIMITS,
  ON_DEVICE_CHAT_SENTENCE,
  ON_DEVICE_CHECKUP_SENTENCE,
  buildOnDeviceInstructions,
  buildOnDeviceChatInstructions,
  buildOnDeviceCheckupInstructions,
  buildOnDeviceExplainInstructions,
  buildOnDevicePrompt,
  explainTurns,
  prioritiseTurns,
  askTurns,
  watchTurns,
  chatTurns,
  checkupTurns,
  emailReviewTurns,
  buildEmailReviewInstructions,
  CHECKUP_INSTRUCTIONS_BLOCK,
  buildCheckupInstructions,
  WATCH_INSTRUCTIONS_BLOCK,
  buildWatchInstructions,
  CHAT_INSTRUCTIONS_BLOCK,
  plainNamesBlock,
  buildChatInstructions,
  watchRequestBody,
  claudePromptFor,
  strictSchema,
  responsesRequestBody,
  CHATGPT_MODEL_PATTERN,
  DEFAULT_CHATGPT_MODEL,
  completeJsonPrefix,
  splitSseEvents,
  parseResponsesEvent,
  parseResponsesError,
} from "./explainer/index";
export type { KnownRules, CheckupValidationInput, ChatHistoryTarget, OnDevicePrompt, OnDeviceTask, OnDeviceExtra, RemoteTask, RemoteTurn, ResponsesRequest, ResponsesOptions, ResponsesEvent, ResponsesError, WatchContextInput, WatchOnDevicePrompt } from "./explainer/index";

export { parseLicense, entitled, LICENSE_PREFIX, LICENSE_PRODUCT, shownInFull, hiddenRuleIds, providerEntitled } from "./license/index";

export { buildGuidedPlan, planLocked, convertedShowStep, nextAction, LEFT_ALONE, WATCH_EVERY_MS, diffReports, EMPTY_GUIDED_MEMORY, parseGuidedMemory, AI_ASK_AGAIN_MS, aiAskedRecently } from "./guided/index";
export type { GuidedStep, GuidedPlan, GuidedGate, NextAction, NextActionKind, ReportDiff, GuidedMemory, PermissionKind, AiProviderId } from "./guided/index";

export * from "./activity/index";

export * from "./chat/index";

export * from "./watch/index";

export { DEV_MACHINE, HARDENED, ALL_UNAVAILABLE, FRESH_INSTALL, UNSIGNED_BUILD, WINDOWS_MINIMAL, FILEVAULT_ON, BATCH_MACHINE, FIXTURES } from "./fixtures/index";

export { LATER_ASK_COUNT, KEEP_ACCEPTED_THROUGH_PASS, isAccepted, acceptedFailing, acceptRules, unacceptRule, clearAcceptedThatPass } from "./guided/index";
export { REMINDER_HOUR, reminderDate, remindRules, reminderDue, clearReminders, dueFirst } from "./guided/index";
export { ACCEPTED_SENTENCE, EXPLAIN_SENTENCE, buildExplainerSystemPrompt, ON_DEVICE_BASE_INSTRUCTIONS, CHECKUP_SENTENCES, HIDDEN_SENTENCE, withHiddenSentence, buildSecurityBriefingInstructions } from "./explainer/index";
export { GUIDED_BANNED_WORDS, GUIDED_BANNED_PATTERN, PRODUCT_LABELS, hasBannedGuidedWord } from "./guided/index";
export { tallyOf, setAsideCount, bySeverity, drawnIds, hiddenCount } from "./guided/index";
export type { Tally, SetAsideReason } from "./guided/index";

// The daily unit (docs/design/DESIGN-DAILY.md): the history, the day document, the reading and its port.
export * from "./daily/index";
export * from "./ports/daily-port";

// The journal (docs/design/DESIGN-JOURNAL.md): the typed lines, the parser, the scope document, the legend and the port.
export * from "./journal/index";
export * from "./ports/journal-port";

// User-selected message text. Local indicators only, with no reads, network or model calls.
export * from "./email-review/index";
export * from "./security-briefing/index";

export * from "./password-review/ai";
