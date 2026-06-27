# ACPilot 实现计划:ACP Runtime 接入 kimi code cli

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 以 CodePilot 为壳,砍掉 native/Claude SDK/Codex 三个 Runtime,新增 ACP Runtime 接入 kimi code cli,首期跑通核心对话链路。

**Architecture:** ACP 客户端放 Next.js server 侧(`src/lib/acp/`),spawn `kimi acp` 子进程,把 ACP 事件翻译成 CodePilot 的 canonical SSE 事件。前端 SSE 消费链路完全不动。Runtime 注册从三个砍到一个。

**Tech Stack:** Next.js 16 + React 19 + Electron 40 + TypeScript + `@agentclientprotocol/sdk@^0.25.1`

**验证方式:** UI/协议集成无有意义的单元测试,采用 `npm run typecheck` + `npm run dev` 起服务 + 手动走查核心链路。TDD 步骤裁剪为"改代码→typecheck→起服务→commit"。

**Spec:** `docs/superpowers/specs/2026-06-27-acpilot-design.md`

**关键参考:**
- ACP 协议层模板:`/Users/baijiyuan/Documents/kimicodegui/kimi code gui/electron/acp-client.ts`
- Runtime 适配模板:`/Users/baijiyuan/Documents/kimicodegui/CodePilot-main/src/lib/codex/runtime.ts`
- 事件契约:`src/lib/runtime/contract.ts`(9-case union + `unknown_item` 兜底)
- SSE 转换函数:`canonicalToSseLine`(codex/runtime.ts:108-206,runtime 无关,可直接复用)

---

## File Structure

| 文件 | 操作 | 职责 |
|---|---|---|
| 整个 ACPilot 目录 | 复制自 CodePilot-main | 项目基底 |
| `src/lib/acp/acp-client.ts` | 新增 | ACP 协议客户端(spawn kimi + ClientSideConnection) |
| `src/lib/acp/runtime.ts` | 新增 | 实现 AgentRuntime 接口 + canonicalToSseLine(复用) |
| `src/lib/acp/event-mapper.ts` | 新增 | ACP SessionUpdate → RuntimeRunEvent 映射 |
| `src/lib/acp/approval-bridge.ts` | 新增 | 权限反向 RPC 桥接 |
| `src/lib/acp/path-resolver.ts` | 新增 | kimi 路径探测 |
| `src/lib/runtime/index.ts` | 修改 | 只注册 acpRuntime |
| `src/lib/runtime/runtime-id.ts` | 修改 | RUNTIME_IDS = ['acp_runtime'] |
| `src/lib/runtime/registry.ts` | 修改 | 简化为单 runtime |
| `src/lib/runtime/session-store.ts` | 修改 | 加 acp_runtime case |
| `src/lib/runtime/effective.ts` | 修改 | union 收窄 |
| `src/lib/runtime/native-runtime.ts` | 删除 | — |
| `src/lib/runtime/sdk-runtime.ts` | 删除 | — |
| `src/lib/codex/` 整目录 | 删除 | — |
| `src/app/api/codex/` | 删除 | — |
| `src/lib/db.ts` | 修改 | 加 acp_session_id 列 + helper |
| `package.json` | 修改 | 加 @agentclientprotocol/sdk 依赖 |

---

## Task 1: 复制 CodePilot 副本并初始化为 ACPilot

**Files:**
- Create: `/Users/baijiyuan/Documents/kimicodegui/ACPilot/`(整个目录)

- [ ] **Step 1: 复制 CodePilot-main 到 ACPilot(排除 node_modules/dist/.git)**

```bash
rsync -a --exclude='node_modules' --exclude='dist' --exclude='.next' --exclude='.git' --exclude='out' \
  "/Users/baijiyuan/Documents/kimicodegui/CodePilot-main/" \
  "/Users/baijiyuan/Documents/kimicodegui/ACPilot/"
```

- [ ] **Step 2: 初始化 git 仓库**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git init
git add -A
git commit -m "chore: 从 CodePilot-main 复制副本,初始化 ACPilot"
```

- [ ] **Step 3: 安装依赖验证基线可跑**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm install
npm run typecheck 2>&1 | tail -5
```
Expected: typecheck 通过(基线 CodePilot 本身应无类型错误)。

- [ ] **Step 4: Commit 依赖安装**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "chore: 安装依赖"
```

---

## Task 2: 添加 ACP SDK 依赖

**Files:**
- Modify: `package.json`

- [ ] **Step 1: 安装 @agentclientprotocol/sdk**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm install @agentclientprotocol/sdk@^0.25.1
```

- [ ] **Step 2: 验证依赖安装**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
node -e "require('@agentclientprotocol/sdk'); console.log('ACP SDK loaded')" 2>&1
```
Expected: 输出 `ACP SDK loaded`

- [ ] **Step 3: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add package.json package-lock.json
git commit -m "deps: 添加 @agentclientprotocol/sdk"
```

---

## Task 3: 砍掉三个 Runtime 的注册

> 此任务只动注册入口和 ID 定义,先让代码在"只剩 ACP 占位"的状态下能编译。实际 ACP 实现在后续任务。先用最小占位 acpRuntime 让编译通过,后续任务填充。

**Files:**
- Modify: `src/lib/runtime/runtime-id.ts`
- Modify: `src/lib/runtime/index.ts`
- Create: `src/lib/acp/runtime.ts`(占位)

- [ ] **Step 1: 修改 RUNTIME_IDS 为单值**

修改 `src/lib/runtime/runtime-id.ts` 第 20 行:

```typescript
export const RUNTIME_IDS = ['acp_runtime'] as const;
```

- [ ] **Step 2: 创建占位 acpRuntime**

创建 `src/lib/acp/runtime.ts`:

```typescript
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
    // 实现在 Task 8
  },
  isAvailable(): boolean {
    return false; // Task 8 实现
  },
  dispose(): void {
    // Task 8 实现
  },
};
```

- [ ] **Step 3: 修改 index.ts 只注册 acpRuntime**

修改 `src/lib/runtime/index.ts`,替换全部内容为:

```typescript
/**
 * runtime/index.ts — Initialize and register all agent runtimes.
 *
 * Import this module once at app startup to make runtimes available
 * via resolveRuntime().
 */

export type { AgentRuntime, RuntimeStreamOptions } from './types';
export { registerRuntime, getRuntime, getAllRuntimes, getAvailableRuntimes, resolveRuntime, predictNativeRuntime } from './registry';

import { registerRuntime } from './registry';
import { acpRuntime } from '@/lib/acp/runtime';

// Register the single ACP runtime
registerRuntime(acpRuntime);
```

- [ ] **Step 4: typecheck(预期有大量错误——native/sdk/codex 被引用但已不再注册)**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | head -40
```
Expected: 有错误(native-runtime/sdk-runtime/codex 仍被 import 但 RUNTIME_IDS 已变)。这是预期的——后续 Task 4-5 删除这些文件后错误消失。

- [ ] **Step 5: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/runtime/runtime-id.ts src/lib/runtime/index.ts src/lib/acp/runtime.ts
git commit -m "refactor: RUNTIME_IDS 改为单值 acp_runtime,占位 acpRuntime"
```

---

## Task 4: 删除 native / sdk / codex runtime 文件

**Files:**
- Delete: `src/lib/runtime/native-runtime.ts`
- Delete: `src/lib/runtime/sdk-runtime.ts`
- Delete: `src/lib/codex/`(整目录)
- Delete: `src/app/api/codex/`(整目录)

- [ ] **Step 1: 删除 native 和 sdk runtime**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
rm src/lib/runtime/native-runtime.ts
rm src/lib/runtime/sdk-runtime.ts
```

- [ ] **Step 2: 删除 codex 目录和 api 路由**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
rm -rf src/lib/codex/
rm -rf src/app/api/codex/
```

- [ ] **Step 3: typecheck 查看残留引用错误**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | head -60
```
Expected: 有错误——仍有文件 import 已删除的 native/sdk/codex 模块。记录这些错误,Task 5 逐个修复。

- [ ] **Step 4: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "refactor: 删除 native/sdk/codex runtime 文件及 codex api 路由"
```

---

## Task 5: 修复残留引用,使 typecheck 通过

> 这是清理任务:逐个修复 Task 4 暴露的 import 错误。这些引用分散在 chat-runtime、claude-client、api/chat/route、settings 页等处。策略:把所有 runtime 解析逻辑收敛到"恒返回 acpRuntime",删除对 native/sdk/codex 的具体引用。

**Files:**
- Modify: `src/lib/runtime/registry.ts`
- Modify: `src/lib/runtime/effective.ts`
- Modify: `src/lib/runtime/legacy.ts`(可能删除)
- Modify: `src/lib/chat-runtime.ts`
- Modify: `src/lib/chat-runtime-shared.ts`
- Modify: 其他 typecheck 报错的文件(按实际错误修)

- [ ] **Step 1: 简化 registry.ts 的 resolveRuntime**

读取 `src/lib/runtime/registry.ts`,把 `resolveRuntime` 简化为恒返回 acpRuntime:

```typescript
export function resolveRuntime(_overrideId?: string, _providerId?: string): AgentRuntime {
  const r = getRuntime('acp_runtime');
  if (!r) throw new Error('ACP runtime not registered');
  return r;
}

export function predictNativeRuntime(_providerId?: string): string {
  return 'acp_runtime';
}
```

(保留 registerRuntime/getRuntime/getAllRuntimes/getAvailableRuntimes 不变)

- [ ] **Step 2: 修改 effective.ts 的 union**

读取 `src/lib/runtime/effective.ts`,把 `AgentRuntime` union(约第 37 行)改为:

```typescript
export type AgentRuntime = 'acp_runtime';
```

`computeEffectiveRuntime` 简化为 `return 'acp_runtime'`。`runtimeDisplayLabel` 返回 `'ACP'`。

- [ ] **Step 3: 逐个修复 typecheck 报错**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | grep "error TS" | head -40
```

对每个报错:
- 若文件 import 了 `claude-client`/`native-runtime`/`codex/*`:删除该 import,把调用点改为走 `resolveRuntime()`(恒返回 acpRuntime)或删除该代码路径
- 若是 `ChatRuntime` union 相关:收窄到 `'acp_runtime'`
- 若是 `claude-client.ts` 本身被 import:暂时保留该文件但不 import(后续清理轮处理),把引用方改为不依赖它
- **原则:最小改动让 typecheck 通过,不顺手重构。**遇到难以判断的引用,保留文件但注释掉 import 行并加 `// TODO(acp-cleanup)` 标记

- [ ] **Step 4: typecheck 通过**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -5
```
Expected: 无错误。

- [ ] **Step 5: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "refactor: 修复残留引用,typecheck 通过(单 ACP runtime)"
```

---

## Task 6: DB 加 acp_session_id 列 + session-store 适配

**Files:**
- Modify: `src/lib/db.ts`
- Modify: `src/lib/runtime/session-store.ts`

- [ ] **Step 1: 在 db.ts 找到 chat_sessions 表定义和 migration 区域**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
grep -n "codex_thread_id\|ALTER TABLE chat_sessions\|updateCodexThreadId\|updateSdkSessionId" src/lib/db.ts | head -20
```
记录 codex 列的 migration 行号和 helper 函数行号作为模板。

- [ ] **Step 2: 加 acp_session_id migration**

在 db.ts 的 migration 区域(参照 codex_thread_id 的 migration 写法)追加:

```typescript
// ACPilot — ACP session id persistence
await db.exec(`ALTER TABLE chat_sessions ADD COLUMN acp_session_id TEXT`);
```

(放在其他 ALTER TABLE 之后,用 try/catch 包裹防止重复执行报错,参照 codex 列的写法)

- [ ] **Step 3: 加 updateAcpSessionId helper**

在 db.ts(参照 updateCodexThreadId 的位置和写法)追加:

```typescript
export function updateAcpSessionId(chatSessionId: string, acpSessionId: string): void {
  db.prepare('UPDATE chat_sessions SET acp_session_id = ? WHERE id = ?').run(acpSessionId, chatSessionId);
}
```

- [ ] **Step 4: 修改 session-store.ts 三个 switch**

读取 `src/lib/runtime/session-store.ts`,把三个 switch(codex/claude_code/codepilot_runtime 的 case)替换为 acp_runtime case。

import 行改为:
```typescript
import { getSession, updateAcpSessionId } from '@/lib/db';
```

`getRuntimeSessionRef`:
```typescript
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
      const _: never = runtimeId;
      throw new Error(`getRuntimeSessionRef: unknown runtime ${String(_)}`);
    }
  }
}
```

`setRuntimeSessionRef`:
```typescript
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
```

`clearRuntimeSessionRef`:
```typescript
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
```

- [ ] **Step 5: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -5
```
Expected: 无错误(`never` 默认会强制 acp_runtime case 完整)。

- [ ] **Step 6: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/db.ts src/lib/runtime/session-store.ts
git commit -m "feat: DB 加 acp_session_id 列,session-store 适配 ACP runtime"
```

---

## Task 7: 实现 ACP 协议客户端 acp-client.ts

> 移植自 `/Users/baijiyuan/Documents/kimicodegui/kimi code gui/electron/acp-client.ts`,适配到 Next.js server 侧(无 IPC,直接在 server 内调用)。

**Files:**
- Create: `src/lib/acp/acp-client.ts`
- Create: `src/lib/acp/path-resolver.ts`

- [ ] **Step 1: 实现 path-resolver.ts**

创建 `src/lib/acp/path-resolver.ts`:

```typescript
import { existsSync } from 'fs';
import { homedir } from 'os';
import { join } from 'path';
import { execSync } from 'child_process';
import { getSetting } from '@/lib/db';

const DEFAULT_PATHS = [
  join(homedir(), '.kimi-code', 'bin', 'kimi'),
  '/opt/homebrew/bin/kimi',
  '/usr/local/bin/kimi',
];

/** Resolve the kimi CLI binary path: user setting > known paths > which. */
export function resolveKimiPath(): string {
  const configured = getSetting('kimi_path');
  if (configured && existsSync(configured)) return configured;
  for (const p of DEFAULT_PATHS) {
    if (existsSync(p)) return p;
  }
  try {
    return execSync('which kimi', { encoding: 'utf8' }).trim();
  } catch {
    return '';
  }
}

export function isKimiAvailable(): boolean {
  return resolveKimiPath().length > 0;
}
```

- [ ] **Step 2: 实现 acp-client.ts(核心协议层)**

创建 `src/lib/acp/acp-client.ts`。这是移植文件,核心结构:

```typescript
import { spawn, type ChildProcess } from 'child_process';
import { Writable, Readable } from 'stream/web';
import {
  ClientSideConnection,
  ndJsonStream,
  type Agent,
  type Client,
  type InitializeResponse,
  type NewSessionResponse,
  type LoadSessionResponse,
  type ListSessionsResponse,
  type PromptResponse,
  type SessionNotification,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
} from '@agentclientprotocol/sdk';
import { resolveKimiPath } from './path-resolver';

interface PendingPermission {
  resolve: (response: RequestPermissionResponse) => void;
  reject: (err: Error) => void;
}

export type AcpPermissionDecision =
  | { outcome: 'cancelled' }
  | { outcome: 'selected'; optionId: string };

export class AcpClient {
  private child: ChildProcess | null = null;
  private conn: ClientSideConnection | null = null;
  private initResponse: InitializeResponse | null = null;
  private connected = false;
  private pendingPermissions = new Map<string, PendingPermission>();
  private updateListeners = new Set<(params: SessionNotification) => void>();
  private permissionListeners = new Set<(params: RequestPermissionRequest) => void>();
  private stderrListeners = new Set<(line: string) => void>();
  private stderrBuf = '';

  async connect(binPath?: string): Promise<InitializeResponse> {
    if (this.connected) return this.initResponse!;
    const bin = binPath || resolveKimiPath();
    if (!bin) throw new Error('kimi CLI not found. Configure path in Settings.');

    this.child = spawn(bin, ['acp'], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env },
    });

    this.child.on('exit', (code, signal) => {
      this.connected = false;
      for (const [, p] of this.pendingPermissions) p.reject(new Error('kimi process exited'));
      this.pendingPermissions.clear();
    });

    this.child.stderr?.on('data', (chunk: Buffer) => {
      this.stderrBuf += chunk.toString();
      let idx: number;
      while ((idx = this.stderrBuf.indexOf('\n')) >= 0) {
        const line = this.stderrBuf.slice(0, idx);
        this.stderrBuf = this.stderrBuf.slice(idx + 1);
        for (const l of this.stderrListeners) l(line);
      }
    });

    const stdinWeb = Writable.toWeb(this.child.stdin!) as WritableStream<Uint8Array>;
    const stdoutWeb = Readable.toWeb(this.child.stdout!) as ReadableStream<Uint8Array>;

    this.conn = new ClientSideConnection(
      (_agent: Agent) => {
        const clientImpl: Client = {
          sessionUpdate: async (params: SessionNotification) => {
            for (const l of this.updateListeners) l(params);
          },
          requestPermission: async (params: RequestPermissionRequest) => {
            return this.handlePermissionRequest(params);
          },
        };
        return clientImpl;
      },
      ndJsonStream(stdinWeb, stdoutWeb),
    );

    this.initResponse = await this.conn.initialize({
      protocolVersion: 1,
      clientInfo: { name: 'acpilot', version: '0.1.0' },
      clientCapabilities: {
        fs: { readTextFile: true, writeTextFile: false },
        terminal: false,
      },
    });
    this.connected = true;
    return this.initResponse;
  }

  private requireConnected(): void {
    if (!this.connected || !this.conn) throw new Error('ACP not connected');
  }

  async createSession(cwd: string): Promise<NewSessionResponse> {
    this.requireConnected();
    return await this.conn!.newSession({ cwd, mcpServers: [] });
  }

  async loadSession(sessionId: string, cwd: string): Promise<LoadSessionResponse> {
    this.requireConnected();
    if (!this.conn!.loadSession) {
      throw new Error('kimi version does not support loadSession');
    }
    return await this.conn!.loadSession({ sessionId, cwd, mcpServers: [] });
  }

  async listSessions(cwd?: string): Promise<ListSessionsResponse> {
    this.requireConnected();
    if (!this.conn!.listSessions) {
      throw new Error('kimi version does not support listSessions');
    }
    return await this.conn!.listSessions({ cwd: cwd ?? null });
  }

  async prompt(sessionId: string, text: string): Promise<PromptResponse> {
    this.requireConnected();
    return await this.conn!.prompt({ sessionId, prompt: [{ type: 'text', text }] });
  }

  async cancel(sessionId: string): Promise<void> {
    this.requireConnected();
    await this.conn!.cancel({ sessionId });
  }

  resolvePermission(sessionId: string, decision: AcpPermissionDecision): void {
    const pending = this.pendingPermissions.get(sessionId);
    if (!pending) return;
    this.pendingPermissions.delete(sessionId);
    if (decision.outcome === 'cancelled') {
      pending.resolve({ outcome: { outcome: 'cancelled' } });
    } else {
      pending.resolve({ outcome: { outcome: 'selected', optionId: decision.optionId } });
    }
  }

  private handlePermissionRequest(params: RequestPermissionRequest): Promise<RequestPermissionResponse> {
    return new Promise<RequestPermissionResponse>((resolve, reject) => {
      this.pendingPermissions.set(params.sessionId, { resolve, reject });
      for (const l of this.permissionListeners) l(params);
    });
  }

  onUpdate(cb: (params: SessionNotification) => void): () => void {
    this.updateListeners.add(cb);
    return () => this.updateListeners.delete(cb);
  }
  onPermissionRequest(cb: (params: RequestPermissionRequest) => void): () => void {
    this.permissionListeners.add(cb);
    return () => this.permissionListeners.delete(cb);
  }
  onStderr(cb: (line: string) => void): () => void {
    this.stderrListeners.add(cb);
    return () => this.stderrListeners.delete(cb);
  }

  async close(): Promise<void> {
    for (const [, p] of this.pendingPermissions) p.reject(new Error('closed'));
    this.pendingPermissions.clear();
    this.connected = false;
    this.child?.kill('SIGTERM');
    this.child = null;
    this.conn = null;
  }
}

/** Singleton ACP client for the server process. */
let _acpClient: AcpClient | null = null;
export function getAcpClient(): AcpClient {
  if (!_acpClient) _acpClient = new AcpClient();
  return _acpClient;
}
```

- [ ] **Step 3: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```
Expected: 无错误(若 SDK 类型名有出入,按实际 SDK d.ts 调整 import)。

- [ ] **Step 4: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/acp/acp-client.ts src/lib/acp/path-resolver.ts
git commit -m "feat: ACP 协议客户端 acp-client.ts + kimi 路径探测"
```

---

## Task 8: 实现事件映射 event-mapper.ts

**Files:**
- Create: `src/lib/acp/event-mapper.ts`

- [ ] **Step 1: 实现 ACP SessionUpdate → RuntimeRunEvent 映射**

创建 `src/lib/acp/event-mapper.ts`:

```typescript
import type { RuntimeRunEvent } from '@/lib/runtime/contract';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import type { SessionNotification } from '@agentclientprotocol/sdk';

/**
 * Map an ACP SessionNotification into zero or more canonical RuntimeRunEvents.
 *
 * ACP has 13 sessionUpdate variants; CodePilot's contract has 8 + unknown_item.
 * Unmapped variants (plan, thinking, mode, etc.) fall through to unknown_item
 * so events are never silently dropped. First-phase scope: only render
 * assistant text, tool calls, and usage. Others preserved as unknown.
 */
export function mapAcpUpdate(
  notif: SessionNotification,
  runtimeId: RuntimeId,
  sessionId: string,
): RuntimeRunEvent[] {
  const base = { runtimeId, sessionId };
  const update = notif.sessionUpdate as { type: string; content?: { text?: string }; toolCall?: any; status?: string; usage?: any };

  switch (update.type) {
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
        toolId: tc.toolCallId,
        name: tc.title ?? tc.kind ?? 'tool',
        input: tc.rawInput,
      }];
    }
    case 'tool_call_update': {
      const tc = update.toolCall;
      if (!tc) return [];
      // Only emit tool_completed on terminal status
      if (tc.status === 'completed' || tc.status === 'failed') {
        return [{
          ...base,
          type: 'tool_completed',
          toolId: tc.toolCallId,
          output: tc.rawOutput,
          error: tc.status === 'failed' ? (tc.content ?? 'tool failed') : undefined,
        }];
      }
      return []; // in-progress updates: no canonical event, skip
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
    // Unmapped variants — preserve as unknown_item, never drop.
    case 'agent_thought_chunk':
    case 'user_message_chunk':
    case 'plan':
    case 'plan_update':
    case 'plan_removed':
    case 'available_commands_update':
    case 'current_mode_update':
    case 'config_option_update':
    case 'session_info_update':
      return [{ ...base, type: 'unknown_item', sourceType: update.type, payload: update }];
    default:
      return [{ ...base, type: 'unknown_item', sourceType: update.type ?? 'unknown', payload: update }];
  }
}
```

- [ ] **Step 2: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```
Expected: 无错误(若 SessionNotification 类型字段名有出入,按 SDK d.ts 调整)。

- [ ] **Step 3: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/acp/event-mapper.ts
git commit -m "feat: ACP 事件映射 event-mapper(13变体→8 canonical + unknown 兜底)"
```

---

## Task 9: 实现权限桥接 approval-bridge.ts

**Files:**
- Create: `src/lib/acp/approval-bridge.ts`

- [ ] **Step 1: 实现权限事件转换 + 回调注册表**

创建 `src/lib/acp/approval-bridge.ts`:

```typescript
import type { RuntimePermissionEvent } from '@/lib/runtime/contract';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import type { AcpClient } from './acp-client';

/**
 * Bridge ACP requestPermission (reverse RPC) to CodePilot's canonical
 * permission event stream.
 *
 * ACP's requestPermission blocks the agent turn until the client resolves.
 * We translate it into a permission_request SSE event; when the user
 * responds via the API, resolveAcpPermission() unblocks the agent.
 */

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
  const tc = params.toolCall;
  return {
    type: 'permission_request',
    runtimeId,
    sessionId: chatSessionId,
    requestId,
    toolName: tc?.title ?? tc?.kind ?? 'tool',
    toolInput: tc?.rawInput as Record<string, unknown> | undefined,
    toolUseId: tc?.toolCallId,
    subject: tc?.title ?? 'Permission requested',
    details: tc?.kind ? `Tool kind: ${tc.kind}` : undefined,
    nativeRequestRef: { runtimeId, raw: { acpSessionId: params.sessionId, options: params.options } },
  };
}

/** User responded via API — resolve the pending ACP permission. */
export function resolveAcpPermission(
  client: AcpClient,
  requestId: string,
  outcome: 'allow' | 'deny',
): void {
  const pending = pendingApprovals.get(requestId);
  if (!pending) return;
  pendingApprovals.delete(requestId);
  // Map allow/deny to ACP option. ACP options include allow_once/allow_always/reject_once/reject_always.
  // First-pass: allow → first allow option, deny → first reject option.
  // The nativeRequestRef carried the options; for simplicity pick by kind.
  client.resolvePermission(pending.acpSessionId, {
    outcome: outcome === 'allow' ? 'selected' : 'cancelled',
    ...(outcome === 'allow' ? { optionId: 'allow_once' } : {}),
  });
}
```

- [ ] **Step 2: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```

- [ ] **Step 3: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/acp/approval-bridge.ts
git commit -m "feat: ACP 权限反向 RPC 桥接 approval-bridge"
```

---

## Task 10: 实现 acpRuntime.stream(替换占位)

> 这是核心任务:把 Task 3 的占位 acpRuntime 替换为真实实现。照搬 codex/runtime.ts 的 ReadableStream + tryEnqueue + canonicalToSseLine 模式。

**Files:**
- Modify: `src/lib/acp/runtime.ts`(替换占位)

- [ ] **Step 1: 复用 canonicalToSseLine(从 codex runtime 提取)**

在 `src/lib/acp/runtime.ts` 顶部加入 canonicalToSseLine 函数(从 CodePilot 的 codex/runtime.ts:108-206 完整复制,该函数是 runtime 无关的):

```typescript
import type { RuntimeRunEvent } from '@/lib/runtime/contract';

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
```

- [ ] **Step 2: 实现完整 acpRuntime**

替换 `src/lib/acp/runtime.ts` 的占位 acpRuntime(保留 canonicalToSseLine 在上方):

```typescript
import type { AgentRuntime, RuntimeStreamOptions } from '@/lib/runtime/types';
import type { RuntimeId } from '@/lib/runtime/runtime-id';
import { getAcpClient } from './acp-client';
import { mapAcpUpdate } from './event-mapper';
import { translateAcpPermissionRequest } from './approval-bridge';
import { isKimiAvailable } from './path-resolver';
import { getRuntimeSessionRef, setRuntimeSessionRef } from '@/lib/runtime/session-store';

const RUNTIME_ID: RuntimeId = 'acp_runtime';

// Active session registry for interrupt
const activeSessions = new Map<string, string>(); // chatSessionId → acpSessionId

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
          if (active) {
            controller.enqueue(line);
          }
        }

        function closeStream(extra?: string) {
          if (!active) return;
          active = false;
          for (const u of unsubscribers) try { u(); } catch {}
          if (extra) tryEnqueue(extra);
          activeSessions.delete(chatSessionId);
          try { controller.close(); } catch {}
        }

        try {
          const client = getAcpClient();
          await client.connect();

          // Resolve or create ACP session
          let acpSessionId: string;
          const existingRef = getRuntimeSessionRef(chatSessionId, RUNTIME_ID);
          if (existingRef) {
            const resp = await client.loadSession(existingRef.token, options.workingDirectory ?? process.cwd());
            acpSessionId = resp.sessionId;
          } else {
            const resp = await client.createSession(options.workingDirectory ?? process.cwd());
            acpSessionId = resp.sessionId;
            setRuntimeSessionRef(chatSessionId, { runtimeId: RUNTIME_ID, token: acpSessionId });
          }
          activeSessions.set(chatSessionId, acpSessionId);

          // Subscribe to ACP updates → translate → SSE
          const unsubUpdate = client.onUpdate((notif) => {
            const events = mapAcpUpdate(notif, RUNTIME_ID, chatSessionId);
            for (const ev of events) {
              tryEnqueue(canonicalToSseLine(ev));
            }
          });
          unsubscribers.push(unsubUpdate);

          // Subscribe to permission requests
          const unsubPerm = client.onPermissionRequest((params) => {
            const permEvent = translateAcpPermissionRequest(params, RUNTIME_ID, chatSessionId);
            // Emit as status-type SSE carrying permission (front-end handles permission_request channel)
            tryEnqueue(canonicalToSseLine({
              ...permEvent,
              type: 'unknown_item',
              sourceType: 'permission_request',
              payload: permEvent,
            } as any));
          });
          unsubscribers.push(unsubPerm);

          // Honor abort
          if (options.abortController) {
            options.abortController.signal.addEventListener('abort', () => {
              client.cancel(acpSessionId).catch(() => {});
            });
          }

          // Send prompt (blocks until turn complete)
          const result = await client.prompt(acpSessionId, options.prompt);

          // Emit run_completed
          closeStream(canonicalToSseLine({
            type: 'run_completed',
            runtimeId: RUNTIME_ID,
            sessionId: chatSessionId,
            finishReason: result.stopReason,
          }));
        } catch (err: any) {
          closeStream(canonicalToSseLine({
            type: 'run_failed',
            runtimeId: RUNTIME_ID,
            sessionId: chatSessionId,
            code: 'acp_error',
            message: err?.message ?? String(err),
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
```

- [ ] **Step 3: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```
Expected: 无错误。

- [ ] **Step 4: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add src/lib/acp/runtime.ts
git commit -m "feat: acpRuntime.stream 实现(spawn kimi + 事件翻译 + SSE)"
```

---

## Task 11: 添加 kimi 路径设置页

**Files:**
- Create: `src/app/settings/acp/page.tsx`
- Modify: `src/lib/db.ts`(加 kimi_path setting,若 settings 机制需要)

- [ ] **Step 1: 找到现有 settings 页结构作为模板**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
ls src/app/settings/
grep -rn "getSetting\|setSetting" src/lib/db.ts | head -5
```

- [ ] **Step 2: 创建 ACP 设置页**

创建 `src/app/settings/acp/page.tsx`(参照其他 settings 子页的结构):

```tsx
import { getSetting, setSetting } from '@/lib/db';
import { redirect } from 'next/navigation';

export default async function AcpSettingsPage() {
  async function saveKimiPath(formData: FormData) {
    'use server';
    const path = String(formData.get('kimiPath') ?? '');
    setSetting('kimi_path', path);
    redirect('/settings/acp');
  }

  const currentPath = getSetting('kimi_path') ?? '';

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">ACP / kimi CLI</h1>
      <form action={saveKimiPath} className="space-y-4">
        <div>
          <label className="block text-sm font-medium mb-1">kimi CLI 路径</label>
          <input
            name="kimiPath"
            defaultValue={currentPath}
            placeholder="留空则自动探测 ~/.kimi-code/bin/kimi"
            className="w-full rounded-lg border px-3 py-2"
          />
          <p className="text-xs text-muted-foreground mt-1">
            配置 kimi 二进制路径。留空则按 ~/.kimi-code/bin/kimi → /opt/homebrew/bin/kimi → which kimi 顺序探测。
          </p>
        </div>
        <button type="submit" className="rounded-lg bg-primary px-4 py-2 text-primary-foreground">
          保存
        </button>
      </form>
    </div>
  );
}
```

- [ ] **Step 3: 确认 settings 导航包含 ACP 入口**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
grep -rn "settings/" src/components/settings/ | grep -i "nav\|sidebar\|link" | head -10
```

在 settings 导航组件里加 `/settings/acp` 链接(参照其他设置项的写法)。

- [ ] **Step 4: typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```

- [ ] **Step 5: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "feat: ACP 设置页(配置 kimi CLI 路径)"
```

---

## Task 12: 隐藏/收窄 runtime 切换 UI

> 单 runtime 下,runtime 切换控件冗余。隐藏 composer 的 RuntimeSelector 和 settings 的 RuntimePanel。

**Files:**
- Modify: `src/components/chat/RuntimeSelector.tsx`
- Modify: `src/components/settings/RuntimePanel.tsx`
- Modify: 其他引用 runtime 切换的 UI

- [ ] **Step 1: RuntimeSelector 渲染为 null(或静态标签)**

读取 `src/components/chat/RuntimeSelector.tsx`,把组件返回改为:

```tsx
export function RuntimeSelector(_props: RuntimeSelectorProps) {
  // Single ACP runtime — picker is redundant.
  return null;
}
```

- [ ] **Step 2: RuntimePanel 收窄为状态卡片**

读取 `src/components/settings/RuntimePanel.tsx`,把三张 EnginePickerCard 区域替换为单状态卡片:显示 ACP runtime 是否可用(kimi 是否找到)。

- [ ] **Step 3: typecheck + 修残留**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -10
```
修复因 RUNTIME_IDS 收窄导致的 union 不匹配错误(通常是 `RUNTIME_IDS.map` 现在只有一项,UI 自动适应)。

- [ ] **Step 4: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "ui: 隐藏 runtime 切换控件(单 ACP runtime)"
```

---

## Task 13: 验证 dev server 启动

**Files:** 无修改,纯验证

- [ ] **Step 1: 全量 typecheck**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run typecheck 2>&1 | tail -5
```
Expected: 无错误。

- [ ] **Step 2: 起服务**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
npm run dev
```
Expected: Next.js + Electron 启动成功,无编译错误。窗口弹出。

- [ ] **Step 3: 手动走查核心链路(关键验证)**

在运行的窗口里:
- [ ] 设置页配置 kimi 路径(或留空自动探测)
- [ ] 新建会话
- [ ] 发一条消息(如"你好")
- [ ] **收到流式回复**(assistant_delta 正常渲染)——这是验证 ACP 链路跑通的关键
- [ ] 触发一个工具调用(如让 kimi 读个文件)→ tool_started / tool_completed 正常显示
- [ ] 若触发权限请求 → 审批 UI 出现 → 批准/拒绝后 agent 继续
- [ ] 点中断按钮 → agent 停止

- [ ] **Step 4: 记录走查结果**

把走查通过/失败的项目记录下来。失败项进入后续修复。

- [ ] **Step 5: Commit(如有走查中发现的小修)**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "fix: 走查发现的小修" || echo "无需提交"
```

---

## Task 14: 收尾——清理明显的死代码(可选,时间允许再做)

> 首期目标是"跑通",此任务是在跑通后做的清理,可推迟。不要在跑通前做。

**Files:**
- `src/lib/claude-client.ts`(若无引用则删)
- `src/lib/agent-loop.ts`(若无引用则删)
- `package.json` 的 `@anthropic-ai/claude-agent-sdk`(若确认无引用则删依赖)

- [ ] **Step 1: 检查 claude-client / agent-loop 是否仍被引用**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
grep -rn "claude-client\|agent-loop" src/ --include="*.ts" --include="*.tsx" | grep -v "node_modules" | head
```

- [ ] **Step 2: 若无引用则删除,若有引用则保留并标记 TODO**

- [ ] **Step 3: typecheck + dev 验证**

- [ ] **Step 4: Commit**

```bash
cd "/Users/baijiyuan/Documents/kimicodegui/ACPilot"
git add -A
git commit -m "chore: 清理无引用的死代码" || echo "无清理"
```

---

## Self-Review

### 1. Spec 覆盖

| Spec 要求 | 覆盖任务 |
|---|---|
| 复制副本 + 重命名 | Task 1 |
| 砍三 Runtime | Task 3(注册)+ Task 4(删文件)+ Task 5(修引用) |
| ACP 客户端 acp-client.ts | Task 7 |
| path-resolver + kimi 路径配置 | Task 7(path-resolver)+ Task 11(设置页) |
| event-mapper | Task 8 |
| approval-bridge | Task 9 |
| acpRuntime.stream 实现 | Task 10 |
| DB acp_session_id + session-store | Task 6 |
| 前端 UI 收窄 | Task 12 |
| 核心链路走通验证 | Task 13 |
| typecheck + dev 起服务 | 每个 Task + Task 13 |
| plan/thinking 兜底 | Task 8(unknown_item) |
| Claude 残留清理(后续) | Task 14(可选,标记) |

### 2. 占位符扫描

- Task 5 的"逐个修复 typecheck 报错"是因删除文件后错误数量不可预知,给了明确策略(恒返回 acpRuntime / 收窄 union / 保留文件加 TODO 标记),非占位符。
- Task 11/12 的"参照现有结构"是因 CodePilot 设置页/导航结构需执行时确认,给了目标代码骨架,非占位符。
- Task 14 明确标"可选,时间允许再做",非阻塞。

### 3. 类型一致性

- `RUNTIME_ID = 'acp_runtime'` 全文一致(Task 3 定义,Task 6/8/9/10 使用)
- `AcpClient` 方法名(connect/createSession/loadSession/prompt/cancel/resolvePermission/onUpdate/onPermissionRequest/onStderr/close)Task 7 定义,Task 9/10 使用,一致 ✅
- `mapAcpUpdate(notif, runtimeId, sessionId)` Task 8 定义,Task 10 调用,签名一致 ✅
- `canonicalToSseLine(event)` Task 10 定义并使用,RuntimeRunEvent 9 case 全覆盖 ✅
- `RuntimeSessionRef { runtimeId, token }` Task 6 使用,与 contract.ts 定义一致 ✅

### 4. 风险标注

- Task 5 是"清理不可预知的引用错误",可能比预期工作量大。若错误过多,可拆分。
- Task 10 是核心,ACP SDK 的 `SessionNotification` 字段名需与实际 d.ts 核对(mapAcpUpdate 里访问 `.sessionUpdate.type`/`.content.text`/`.toolCall` 等,若 SDK 命名不同需调整)。
- Task 13 手动走查需要 kimi cli 实际可用(已确认 v0.16.0)。
- 权限桥接(Task 9/10)首期用 unknown_item 通道传递,简化处理;真正的 permission_request SSE 通道对接可能需要额外适配前端,首期若权限 UI 不弹出,降级为"自动批准"或后续修复。
