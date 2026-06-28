/**
 * runtime/registry.ts — Runtime registration and resolution.
 *
 * Keeps a Map of available runtimes. resolveRuntime() picks the best one
 * based on user settings and CLI binary availability (auto mode).
 *
 * auto 语义（自 0.50.3 起简化为 binary check）：
 *   - 装了 Claude Code CLI → SDK runtime
 *   - 没装 → Native runtime
 *
 * 此前 auto 会综合 env vars / DB provider / ~/.claude/settings.json 做凭据推断，
 * 但推断逻辑在边缘场景（cc-switch 代理占位符、全新未配置用户等）频繁出错，
 * 导致 Sentry NEXT-2Z "No provider credentials" 长期高位。改为二元判定后，
 * 没凭据的场景由 Chat API 入口的 NEEDS_PROVIDER_SETUP 精准拦截，不再由
 * runtime 决策层胡乱猜测。
 */

import type { AgentRuntime } from './types';
import { getSetting } from '@/lib/db';
import { acpRuntime } from '@/lib/acp/runtime';

const runtimes = new Map<string, AgentRuntime>();

export function registerRuntime(runtime: AgentRuntime): void {
  runtimes.set(runtime.id, runtime);
}

// ACPilot — ensure the ACP runtime is registered at module load. Some
// callers (claude-client.ts) import resolveRuntime from THIS file
// directly (not the barrel index), so the index.ts side-effect
// registration may never fire. Register here to be safe.
registerRuntime(acpRuntime);

export function getRuntime(id: string): AgentRuntime | undefined {
  return runtimes.get(id);
}

export function getAllRuntimes(): AgentRuntime[] {
  return Array.from(runtimes.values());
}

export function getAvailableRuntimes(): AgentRuntime[] {
  return getAllRuntimes().filter(r => r.isAvailable());
}

/**
 * Pick the runtime to use for a given request.
 *
 * Priority (Phase 5e round 8 — 2026-05-18, session-pin fail-closed):
 *   0. **Codex Runtime explicit** — `overrideId === 'codex_runtime'`
 *      OR (`overrideId` empty/auto AND stored `agent_runtime === 'codex_runtime'`).
 *      Returns Codex if available. Fall through if unavailable; the chat
 *      send path's fail-closed guardrail (`claude-client.ts` Round 5)
 *      surfaces a clear "Codex Runtime is not available" before any
 *      legacy fallback would activate.
 *   1. **Explicit override (claude-code-sdk / native)** — `overrideId`
 *      is strong user intent for THIS request (session pin via the
 *      chat composer, or `agent_runtime` setting passed explicitly).
 *      Round 8 fix: this now runs BEFORE the `cli_enabled=false`
 *      short-circuit so a session pinned to `claude-code-sdk` is not
 *      silently demoted to Native when the global default sits at
 *      CodePilot/Codex (which sets `cli_enabled=false`). When override
 *      targets SDK and SDK is genuinely not available, we **throw**
 *      rather than substitute Native — the chat send path surfaces
 *      the error verbatim. ("Don't pretend you ran X when you really
 *      ran Y" — same principle as the codex_runtime fail-closed in
 *      Round 5.)
 *   2. `cli_enabled=false` → native (legacy gate; applies when there's
 *      no explicit override — typically `agent_runtime='auto'` + the
 *      Settings toggle that auto-pairs with CodePilot/Codex defaults).
 *   3. Global stored setting — try, fall through if unavailable. This
 *      step is INTENTIONALLY NOT fail-closed (unlike step 1): the
 *      stored value may be stale (e.g. last set months ago), so the
 *      long-standing UX of silently coercing to an available runtime
 *      is preserved. Explicit overrides (step 1) get the fail-closed
 *      treatment instead.
 *   4. Auto: SDK if CLI binary exists, else native.
 */
export function resolveRuntime(_overrideId?: string, _providerId?: string): AgentRuntime {
  // ACPilot — single ACP runtime. Any override / setting resolves to it.
  const r = getRuntime('acp_runtime');
  if (!r) throw new Error('ACP runtime not registered. This is a bug — please report it.');
  return r;
}

/**
 * Predict whether the native runtime will be used for a given request.
 *
 * Mirrors resolveRuntime() logic WITHOUT instantiating the runtime, so callers
 * (chat route, bridge) can prepare the right MCP config upfront.
 *
 * @param providerId - The provider for this request. `'codex_account'`
 *   forces Codex Runtime (returns false); `'openai-oauth'` is Native-only
 *   UNLESS the global default is `codex_runtime`, in which case it routes
 *   through Codex's proxy (Phase 5b — Codex's Responses-API wire format
 *   matches openai-oauth exactly, so the proxy adapter handles it via
 *   the OpenAI OAuth virtual-provider branch in ai-provider.ts).
 */
export function predictNativeRuntime(providerId?: string): boolean {
  // Phase 5 Phase 6 IA correction round 2 (2026-05-14) — codex_account
  // provider routes to Codex Runtime, NOT native. Same for an explicit
  // codex_runtime setting; cli_enabled=false doesn't downgrade Codex.
  if (providerId === 'codex_account') return false;
  const settingId = getSetting('agent_runtime');
  if (settingId === 'codex_runtime') return false;

  // Phase 5b follow-up (2026-05-15) — openai-oauth was historically
  // pinned to native because Claude Code SDK can't speak OpenAI's
  // wire format. Under Codex Runtime the proxy DOES handle it (Codex
  // speaks the same Responses-API the openai-oauth path uses). The
  // codex_runtime branch above already short-circuits when the global
  // default is Codex; the check here covers the residual case where
  // openai-oauth is the active provider and the global isn't Codex.
  if (providerId === 'openai-oauth') return true;

  // cli_enabled=false → native for the legacy pair (codex already handled)
  if (getSetting('cli_enabled') === 'false') return true;

  // Explicit setting — but verify SDK is actually usable
  if (settingId === 'native') return true;
  if (settingId === 'claude-code-sdk') {
    // If CLI doesn't exist, explicit selection will fallback to native at runtime
    const sdk = getRuntime('claude-code-sdk');
    return !sdk?.isAvailable();
  }

  // Auto: CLI installed → SDK (native=false), otherwise Native (native=true)
  const sdk = getRuntime('claude-code-sdk');
  return !sdk?.isAvailable();
}
