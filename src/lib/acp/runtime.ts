import type { AgentRuntime, RuntimeStreamOptions } from '@/lib/runtime/types';

export const acpRuntime: AgentRuntime = {
  id: 'acp_runtime',
  displayName: 'ACP (kimi)',
  description: 'Agent Client Protocol — kimi code cli',
  stream(_options: RuntimeStreamOptions): ReadableStream<string> {
    return new ReadableStream({
      start(controller) {
        controller.enqueue(`data: ${JSON.stringify({ type: 'error', data: 'ACP runtime not yet implemented' })}\n\n`);
        controller.close();
      },
    });
  },
  interrupt(_sessionId: string): void {
    // 实现在 Task 10
  },
  isAvailable(): boolean {
    return false; // Task 10 实现
  },
  dispose(): void {
    // Task 10 实现
  },
};
