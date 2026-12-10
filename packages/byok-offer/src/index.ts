/**
 * Pure BYOK offer text and reply parser (P92).
 *
 * No React, no fetch, no clock, no Math.random. The web seat's HTTP call to a
 * model stays in web. One builder, one parser.
 *
 * @see docs/spec/remote-agent-mcp/remote-agent-mcp.md
 */

export {
  BATCH_RULE,
  PLAN_CAP,
  annotateMove,
  baselineIndexFromTags,
  buildUserPrompt,
  clearByokPlans,
  dirtClosesFromRows,
  formatLegalMoves,
  isDirtClose,
  isFullStackClose,
  isTagChasePlan,
  millOmit,
  movesForLlm,
  offerText,
  rememberByokPlan,
  snapshotForPrompt,
  threatLineFromCounts,
  type ByokPlanBatch,
  type OfferTagRow,
  type OfferTarget,
  type ThreatLineInput,
} from './prompt';
export {
  asUsableBatch,
  parseMoveBatch,
  parseMoveBatchResult,
  parseReply,
  replyEntries,
  resolveEntry,
  type ReplyEntry,
  type StepEntry,
  unusableReplyError,
  type ParsedBatchResult,
  type ParsedMoveBatch,
  type ParsedReply,
} from './parse';
export {
  MAP_LEGEND,
  boardMap,
  boardView,
  parseBoardMap,
  parseBoardView,
  type BoardGroupRow,
  type BoardSpawnerRow,
  type BoardView,
} from './board';
export {
  BOARD_OPTIONS,
  agentContext,
  agentPromptText,
  type AgentContext,
  type BoardOption,
} from './agent-context';
export {
  AGENT_TEACHING_NOTE,
  COMBAT_PREVIEW_LEGEND,
  EXIT_OWNER_LEGEND,
} from './teaching';
export {
  RUN_EVENT_CAP,
  SEAT_NAME_CAP,
  aboutHeadLines,
  aboutHistoryLines,
  eventText,
  recentBlockLines,
  recentFromMoves,
  recentLinesOf,
  recentWindow,
  seatTableLines,
  starvationLine,
  windowStart,
  type OfferAbout,
  type OfferRelation,
  type OfferSeat,
  type OfferSeatKind,
  type RecentLine,
} from './about';
export {
  REFUSAL_ID_CAP,
  REFUSAL_TEXT_CAP,
  explainRefusal,
  formatMatchEnded,
  formatRefusal,
  type RefusalCode,
  type RefusalDetail,
  type RefusalEcho,
  type RefusalOutcome,
} from './refusal';
