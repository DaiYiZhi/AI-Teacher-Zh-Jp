/**
 * Upper bound, in characters, for agent session prompts and follow-up messages.
 *
 * The upstream runtime has no credit gate and no per-identity quota, so an
 * anonymous identity could otherwise post unbounded text and drive unbounded
 * database bloat and unbounded LLM spend. 100k characters is generous for
 * real course-building prompts while still bounding a single request.
 */
export const MAX_SESSION_TEXT_LENGTH = 100_000;

// LISTEN/NOTIFY provides low latency; polling reconciles dropped notifications.
export const OWNER_EVENT_POLL_INTERVAL_MS = 30_000;
export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;
export const OWNER_EVENT_REPLAY_LIMIT = 1_000;
export const POLL_INTERVAL_MS = 5_000;
// Keep a terminal session responsive when the learner sends a follow-up.
export const TERMINAL_POLL_INTERVAL_MS = 10_000;
export const STAGE_FRESHNESS_POLL_INTERVAL_MS = 5_000;
export const MAX_BATCH_SCENE_IDS = 200;
