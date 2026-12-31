/** Lifecycle and platform names a client may never call over _rpc. */
export const RESERVED_METHODS = [
  "constructor",
  "fetch",
  "alarm",
  "webSocketMessage",
  "webSocketClose",
  "webSocketError",
  "onSchedule",
  "onUpgrade",
  "onWebhook",
  "onAccess",
  "onSessionEnded",
  "onTurnEnded",
  "onMcp",
];
