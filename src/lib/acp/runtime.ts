/**
 * acp/runtime.ts — ACP AgentRuntime implementation.
 *
 * Wires the CodePilot AgentRuntime interface (stream / interrupt /
 * isAvailable / dispose) into the ACP client (spawn kimi acp). The
 * stream() method returns a ReadableStream of SSE lines that the
 * existing chat consumers (useSSEStream) render unchanged.
 *
 * Lifecycle per call:
 *   1. getAcpClient().connect() — spawn + initialize (cached singleton).
 *   2. Resolve ACP session — loadSession if a ref exists, else createSession.
 *   3. Subscribe to onUpdate → mapAcpUpdate → canonicalToSseLine.
 *   4. prompt() (blocks until turn complete).
 *   5. On PromptResponse → run_completed; on error → run_failed.
 *
 * NOTE: node-only (pulls acp-client which imports child_process).
 */

import type { AgentRuntime, RuntimeStreamOptions } from '@/lib/runtime/types';
import type { RuntimeRunEvent } from '@/lib/runtime/contract';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import { getAcpClient } from './acp-client';
import { mapAcpUpdate } from './event-mapper';
import { translateAcpPermissionRequest } from './approval-bridge';
import { isKimiAvailable } from './path-resolver';
import { getRuntimeSessionRef, setRuntimeSessionRef } from '@/lib/runtime/session-store';

const RUNTIME_ID: RuntimeId = 'acp_runtime';

// Active session registry for interrupt: chatSessionId → acpSessionId
const activeSessions = new Map<string, string>();

/**
 * Convert one canonical RuntimeRunEvent into the SSE-line format the
 * existing chat consumers expect: `data: {"type":...,"data":...}\n\n`.
 * Runtime-agnostic — copied from codex/runtime.ts.
 */
function canonicalToSseLine(event: RuntimeRunEvent): string {
  switch (event.type) {
    case 'assistant_delta':
      return `data: ${JSON.stringify({ type: 'text', data: event.text })}\n\n`;
    case 'tool_started':
      return `data: ${JSON.stringify({
        type: 'tool_use',
        data: JSON.stringify({ id: event.toolId, name: event.name, input: event.input ?? {} }),
      })}\n\n`;
    case 'tool_completed': {
      const isError = typeof event.error === 'string' && event.error.length > 0;
      const content = isError ? event.error! : JSON.stringify(event.output ?? '');
      return `data: ${JSON.stringify({
        type: 'tool_result',
        data: JSON.stringify({
          tool_use_id: event.toolId,
          content,
          ...(isError ? { is_error: true } : {}),
        }),
      })}\n\n`;
    }
    case 'command_started':
      return `data: ${JSON.stringify({
        type: 'tool_use',
        data: JSON.stringify({ id: event.commandId, name: 'Bash', input: { command: event.command, cwd: event.cwd } }),
      })}\n\n`;
    case 'file_changed':
      return `data: ${JSON.stringify({
        type: 'file_changed',
        data: JSON.stringify({ paths: event.paths }),
      })}\n\n`;
    case 'usage_updated':
      return `data: ${JSON.stringify({
        type: 'context_usage',
        data: JSON.stringify({
          input_tokens: event.inputTokens,
          output_tokens: event.outputTokens,
          model_context_window: event.contextWindow,
        }),
      })}\n\n`;
    case 'run_completed':
      return `data: ${JSON.stringify({ type: 'result', data: JSON.stringify({ finish_reason: event.finishReason ?? 'end_turn' }) })}\n\n`;
    case 'run_failed':
      return `data: ${JSON.stringify({ type: 'error', data: event.message })}\n\n`;
    case 'unknown_item':
      return `data: ${JSON.stringify({
        type: 'status',
        data: JSON.stringify({ kind: event.sourceType, payload: event.payload }),
      })}\n\n`;
    default: {
      const _: never = event;
      throw new Error(`canonicalToSseLine: unhandled event ${String(_)}`);
    }
  }
}

export const acpRuntime: AgentRuntime = {
  id: RUNTIME_ID,
  displayName: 'ACP (kimi)',
  description: 'Agent Client Protocol — kimi code cli',

  stream(options: RuntimeStreamOptions): ReadableStream<string> {
    const chatSessionId = options.sessionId;
    return new ReadableStream<string>({
      async start(controller) {
        let active = true;
        const unsubscribers: Array<() => void> = [];

        function tryEnqueue(line: string) {
          if (active) controller.enqueue(line);
        }

        function closeStream(extra?: string) {
          if (!active) return;
          active = false;
          for (const u of unsubscribers) {
            try { u(); } catch { /* ignore */ }
          }
          if (extra) tryEnqueue(extra);
          activeSessions.delete(chatSessionId);
          try { controller.close(); } catch { /* already closed */ }
        }

        try {
          const client = getAcpClient();
          await client.connect();

          // Resolve or create ACP session
          let acpSessionId: string;
          const existingRef = getRuntimeSessionRef(chatSessionId, RUNTIME_ID);
          if (existingRef) {
            // loadSession reuses the passed sessionId; it returns modes/configOptions,
            // not a new sessionId.
            await client.loadSession(existingRef.token, options.workingDirectory ?? process.cwd());
            acpSessionId = existingRef.token;
          } else {
            const resp = await client.createSession(options.workingDirectory ?? process.cwd());
            acpSessionId = resp.sessionId;
            setRuntimeSessionRef(chatSessionId, { runtimeId: RUNTIME_ID, token: acpSessionId });
          }
          activeSessions.set(chatSessionId, acpSessionId);

          // ACPilot — switch model if the picker selected a non-default one.
          // options.model carries the chosen model value (e.g.
          // 'deepseek/deepseek-chat'); setSessionConfigOption tells kimi to
          // use it for this session. Best-effort: ignore if unsupported.
          if (options.model && options.model !== 'kimi') {
            try {
              await client.setSessionConfigOption(acpSessionId, 'model', options.model);
            } catch (err) {
              console.warn('[ACP] setSessionConfigOption(model) failed:', err);
            }
          }

          // Subscribe to ACP updates → translate → SSE
          const unsubUpdate = client.onUpdate((notif) => {
            // ACPilot — handle agent_thought_chunk as a 'thinking' SSE event
            // (CodePilot's RuntimeRunEvent has no thinking type, so this is
            // emitted directly rather than via canonicalToSseLine). The
            // front-end useSSEStream routes 'thinking' to the reasoning UI.
            const update = (notif as { update?: { sessionUpdate?: string; content?: { text?: string } } }).update;
            if (update?.sessionUpdate === 'agent_thought_chunk') {
              const text = update.content?.text ?? '';
              if (text) {
                tryEnqueue(`data: ${JSON.stringify({ type: 'thinking', data: text })}\n\n`);
              }
              return;
            }
            const events = mapAcpUpdate(notif, RUNTIME_ID, chatSessionId);
            for (const ev of events) tryEnqueue(canonicalToSseLine(ev));
          });
          unsubscribers.push(unsubUpdate);

          // Subscribe to permission requests → translate → SSE (via unknown_item channel)
          const unsubPerm = client.onPermissionRequest((params) => {
            const permEvent = translateAcpPermissionRequest(params, RUNTIME_ID, chatSessionId) as {
              requestId: string; toolName: string; toolInput?: Record<string, unknown>; toolUseId?: string; subject: string;
            };
            // Emit as a 'permission_request' SSE event (not 'status') so the
            // front-end routes it to the permission prompt UI instead of
            // rendering the payload as a chat message. Field names align
            // with PermissionRequestEvent in src/types/index.ts.
            tryEnqueue(`data: ${JSON.stringify({
              type: 'permission_request',
              data: JSON.stringify({
                permissionRequestId: permEvent.requestId,
                toolName: permEvent.toolName,
                toolInput: permEvent.toolInput ?? {},
                toolUseId: permEvent.toolUseId ?? '',
                description: permEvent.subject,
              }),
            })}\n\n`);
          });
          unsubscribers.push(unsubPerm);

          // Honor abort → cancel
          if (options.abortController) {
            options.abortController.signal.addEventListener('abort', () => {
              client.cancel(acpSessionId).catch(() => {});
            });
          }

          // Send prompt (blocks until turn complete)
          const result = await client.prompt(acpSessionId, options.prompt);

          closeStream(canonicalToSseLine({
            type: 'run_completed',
            runtimeId: RUNTIME_ID,
            sessionId: chatSessionId,
            finishReason: result.stopReason,
          }));
        } catch (err: unknown) {
          const message = err instanceof Error ? err.message : String(err);
          closeStream(canonicalToSseLine({
            type: 'run_failed',
            runtimeId: RUNTIME_ID,
            sessionId: chatSessionId,
            code: 'acp_error',
            message,
          }));
        }
      },
    });
  },

  interrupt(sessionId: string): void {
    const acpSessionId = activeSessions.get(sessionId);
    if (acpSessionId) {
      getAcpClient().cancel(acpSessionId).catch(() => {});
    }
  },

  isAvailable(): boolean {
    return isKimiAvailable();
  },

  dispose(): void {
    getAcpClient().close().catch(() => {});
  },
};
