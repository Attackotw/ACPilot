// ACPilot — Codex runtime removed. Stub types so legacy imports resolve.
// Fields are loose so legacy code type-checks; codex code paths are dead.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CodexRateLimitSnapshot = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CodexRateLimitWindow = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CodexAccountState = any;
export type CodexAvailability =
  | { kind: "unknown" }
  | { kind: "ready"; version?: string }
  | { kind: "not_installed" }
  | { kind: "too_old"; version?: string; minimum?: string };
