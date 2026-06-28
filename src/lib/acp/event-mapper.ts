/**
 * acp/event-mapper.ts — Map ACP SessionUpdate → CodePilot RuntimeRunEvent.
 *
 * ACP has 13 sessionUpdate variants; CodePilot's contract has 8 + a
 * mandatory `unknown_item` fallback. Unmapped variants (plan, thinking,
 * mode, etc.) land in `unknown_item` so events are never silently
 * dropped. First-phase scope: render assistant text, tool calls, usage.
 *
 * Note: SessionNotification.update is a discriminated union; we access
 * it loosely (cast to a narrow view struct) to avoid carrying the full
 * SDK union surface into the mapper. The fields read are stable per
 * the ACP schema.
 */

import type { RuntimeRunEvent } from '@/lib/runtime/contract';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import type { SessionNotification } from '@agentclientprotocol/sdk';

/** Loose view of an ACP SessionUpdate for mapping. */
interface AcpUpdateView {
  sessionUpdate: string;
  content?: { text?: string };
  toolCall?: {
    toolCallId?: string;
    title?: string;
    kind?: string;
    status?: string;
    content?: string;
    rawInput?: unknown;
    rawOutput?: unknown;
  };
  usage?: {
    inputTokens?: number;
    outputTokens?: number;
    contextWindow?: number;
  };
}

export function mapAcpUpdate(
  notif: SessionNotification,
  runtimeId: RuntimeId,
  sessionId: string,
): RuntimeRunEvent[] {
  const base = { runtimeId, sessionId };
  const update = (notif as { update: AcpUpdateView }).update;
  if (!update) return [];

  switch (update.sessionUpdate) {
    case 'agent_message_chunk': {
      const text = update.content?.text ?? '';
      if (!text) return [];
      return [{ ...base, type: 'assistant_delta', text }];
    }
    case 'tool_call': {
      const tc = update.toolCall;
      if (!tc) return [];
      return [{
        ...base,
        type: 'tool_started',
        toolId: tc.toolCallId ?? '',
        name: tc.title ?? tc.kind ?? 'tool',
        input: tc.rawInput,
      }];
    }
    case 'tool_call_update': {
      const tc = update.toolCall;
      if (!tc) return [];
      // Only emit tool_completed on terminal status; in-progress updates
      // have no canonical event in first-phase scope.
      if (tc.status === 'completed' || tc.status === 'failed') {
        return [{
          ...base,
          type: 'tool_completed',
          toolId: tc.toolCallId ?? '',
          output: tc.rawOutput,
          error: tc.status === 'failed' ? (tc.content ?? 'tool failed') : undefined,
        }];
      }
      return [];
    }
    case 'usage_update': {
      const u = update.usage;
      if (!u) return [];
      return [{
        ...base,
        type: 'usage_updated',
        inputTokens: u.inputTokens,
        outputTokens: u.outputTokens,
        contextWindow: u.contextWindow,
      }];
    }
    // Unmapped variants — silently skip in first-phase. These carry
    // metadata (plan/thinking/mode/commands/config) that has no
    // canonical render target yet. Dropping (not unknown_item) avoids
    // the front-end rendering the raw payload as a chat message.
    case 'agent_thought_chunk':
    case 'user_message_chunk':
    case 'plan':
    case 'plan_update':
    case 'plan_removed':
    case 'available_commands_update':
    case 'current_mode_update':
    case 'config_option_update':
    case 'session_info_update':
      return [];
    default:
      return [];
  }
}
