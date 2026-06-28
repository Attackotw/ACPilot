/**
 * acp/approval-bridge.ts — Bridge ACP requestPermission (reverse RPC)
 * to CodePilot's canonical permission event stream.
 *
 * ACP's requestPermission blocks the agent turn until the client
 * resolves. We translate it into a permission_request canonical event
 * (carried via unknown_item SSE in first-phase). When the user
 * responds via the API, resolveAcpPermission() unblocks the agent.
 */

import type { RuntimePermissionEvent } from '@/lib/runtime/contract';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import type { AcpClient } from './acp-client';

interface PendingApproval {
  acpSessionId: string;
  requestId: string;
}

const pendingApprovals = new Map<string, PendingApproval>(); // requestId → pending

export function translateAcpPermissionRequest(
  params: RequestPermissionRequest,
  runtimeId: RuntimeId,
  chatSessionId: string,
): RuntimePermissionEvent {
  const requestId = `acp-${params.sessionId}-${Date.now()}`;
  pendingApprovals.set(requestId, { acpSessionId: params.sessionId, requestId });
  const tc = params.toolCall as {
    toolCallId?: string;
    title?: string;
    kind?: string;
    rawInput?: unknown;
    content?: Array<{ type?: string; content?: { text?: string } }>;
  };
  // kimi puts the command text in content[].content.text (e.g.
  // "Requesting approval to Running: ls -la ..."), not in rawInput.
  // Extract it for display in the permission card.
  const contentText = tc?.content
    ?.map((c) => c?.content?.text ?? '')
    .filter(Boolean)
    .join('\n') ?? '';
  const toolInput = tc?.rawInput as Record<string, unknown> | undefined;
  const displayInput = toolInput ?? (contentText ? { command: contentText } : undefined);
  return {
    type: 'permission_request',
    runtimeId,
    sessionId: chatSessionId,
    requestId,
    toolName: tc?.title ?? tc?.kind ?? 'tool',
    toolInput: displayInput,
    toolUseId: tc?.toolCallId,
    subject: contentText || tc?.title || 'Permission requested',
    details: tc?.kind ? `Tool kind: ${tc.kind}` : undefined,
    nativeRequestRef: { runtimeId, raw: { acpSessionId: params.sessionId, options: params.options } },
  };
}

/**
 * User responded via API — resolve the pending ACP permission.
 * First-phase mapping: allow → first allow-kind option, deny → cancelled.
 */
export function resolveAcpPermission(
  client: AcpClient,
  requestId: string,
  outcome: 'allow' | 'deny',
): void {
  const pending = pendingApprovals.get(requestId);
  if (!pending) return;
  pendingApprovals.delete(requestId);
  if (outcome === 'allow') {
    // Allow once — first-pass simplification. A real impl would pick the
    // matching optionId from the original options by kind.
    client.resolvePermission(pending.acpSessionId, { outcome: 'selected', optionId: 'allow_once' });
  } else {
    client.resolvePermission(pending.acpSessionId, { outcome: 'cancelled' });
  }
}
