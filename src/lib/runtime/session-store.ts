/**
 * Runtime session reference store.
 *
 * ACPilot — single ACP runtime. The ACP adapter owns its session-side
 * state: the kimi-side sessionId is persisted in
 * `chat_sessions.acp_session_id` and used for `loadSession` resume
 * across reloads.
 *
 * UI / API code should call these helpers instead of reading
 * `session.acp_session_id` directly. That keeps adapter-specific
 * fields scoped to this file.
 */

import type { RuntimeId } from './runtime-id';
import type { RuntimeSessionRef } from './contract';
import { getSession, updateAcpSessionId } from '@/lib/db';

/**
 * Resolve the runtime-side session reference for a chat session
 * under a given runtime. Returns null when no session has been
 * established yet (e.g. fresh chat).
 */
export function getRuntimeSessionRef(
  chatSessionId: string,
  runtimeId: RuntimeId,
): RuntimeSessionRef | null {
  switch (runtimeId) {
    case 'acp_runtime': {
      const session = getSession(chatSessionId);
      if (!session?.acp_session_id) return null;
      return { runtimeId: 'acp_runtime', token: session.acp_session_id };
    }
    default: {
      // Exhaustiveness — when a new RuntimeId lands here, TS will fail
      // compilation forcing the implementer to add a case.
      const _: never = runtimeId;
      throw new Error(`getRuntimeSessionRef: unknown runtime ${String(_)}`);
    }
  }
}

/**
 * Persist the runtime-side session reference. Adapter is expected to
 * pass a `RuntimeSessionRef` whose `runtimeId` matches its own.
 */
export function setRuntimeSessionRef(
  chatSessionId: string,
  ref: RuntimeSessionRef,
): void {
  switch (ref.runtimeId) {
    case 'acp_runtime':
      updateAcpSessionId(chatSessionId, ref.token);
      return;
    default: {
      const _: never = ref.runtimeId;
      throw new Error(`setRuntimeSessionRef: unknown runtime ${String(_)}`);
    }
  }
}

/**
 * Clear the runtime-side session reference for one specific runtime.
 * Used when provider / model / runtime pin changes invalidate the
 * resume context.
 *
 * Only the named runtime's ref is touched — other runtimes' refs (if
 * any) are preserved. This is the cross-runtime metadata invariant.
 */
export function clearRuntimeSessionRef(
  chatSessionId: string,
  runtimeId: RuntimeId,
): void {
  switch (runtimeId) {
    case 'acp_runtime':
      updateAcpSessionId(chatSessionId, '');
      return;
    default: {
      const _: never = runtimeId;
      throw new Error(`clearRuntimeSessionRef: unknown runtime ${String(_)}`);
    }
  }
}
