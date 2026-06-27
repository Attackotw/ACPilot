# 设计 Spec:ACPilot — 基于 ACP 协议的 Code Agent 客户端

- 日期: 2026-06-27
- 项目: ACPilot(新项目,基于 CodePilot 副本改造)
- 来源: CodePilot-main(`/Users/baijiyuan/Documents/kimicodegui/CodePilot-main`)
- 后端: kimi code cli(v0.16.0,`kimi acp` 子命令,ACP server over stdio)
- 范围: 首期最小可用——ACP Runtime 跑通

---

## 1. 背景与目标

用户喜欢 CodePilot 的 UI 与工程架构,但其 Provider/Runtime 体系复杂、对三方 API 适配差。决定以 CodePilot 为壳,**砍掉所有现有 Runtime,只保留一个基于 ACP(Agent Client Protocol)的 Runtime**,用 kimi code cli 作为第一个后端。后续通过 ACP 接入更多 Code Agent。

ACP 范式:CLI 子进程(如 `kimi acp`)拥有全部 agent 状态,客户端只渲染事件 + 发请求。这与 CodePilot 已有的 Codex runtime(子进程持有 thread、GUI 渲染事件)高度同构,因此是"顺着架构走"而非硬改。

### 核心决策(已与用户逐项确认)

| 维度 | 决策 |
|---|---|
| 项目名 | ACPilot |
| 代码位置 | 复制 CodePilot-main 副本到 `/Users/baijiyuan/Documents/kimicodegui/ACPilot`,原件不动 |
| Runtime 策略 | 只留 ACP(`acp_runtime`),砍掉 native / Claude SDK / Codex |
| ACP 客户端位置 | Next.js server 侧(`src/lib/acp/`),复用现有 SSE 流机制 |
| kimi CLI 路径 | 设置页可配置,默认探测 `~/.kimi-code/bin/kimi` 等 |
| 首期范围 | 最小可用:ACP 跑通即可 |
| 后续(不在首期) | 接入其他 Code Agent;清理 Claude 残留依赖 |

---

## 2. 架构总览

```
┌─────────────────────────────────────────────────────┐
│  Electron 窗口(原样保留)                            │
│  ┌───────────────────────────────────────────────┐  │
│  │  Next.js standalone server(fork 在 Electron 内)│  │
│  │                                                │  │
│  │  src/lib/acp/          ← 新增 ACP 层           │  │
│  │    acp-client.ts         spawn kimi acp +      │  │
│  │                          ClientSideConnection  │  │
│  │    runtime.ts            实现 AgentRuntime     │  │
│  │    event-mapper.ts       ACP事件→canonical→SSE  │  │
│  │    approval-bridge.ts     权限反向RPC桥接       │  │
│  │    path-resolver.ts      kimi 路径探测+配置     │  │
│  │                                                │  │
│  │  src/lib/runtime/      ← 改造(砍三加一)       │  │
│  │    index.ts              只注册 acpRuntime     │  │
│  │    registry.ts           简化为单 runtime       │  │
│  │    session-store.ts      加 acp_runtime case   │  │
│  │    runtime-id.ts         RUNTIME_IDS=['acp']   │  │
│  │                                                │  │
│  │  前端(原样保留 SSE 消费)                       │  │
│  └───────────────────────────────────────────────┘  │
│                          │ spawn(stdio)              │
│                          ▼                           │
│                 kimi acp 子进程(拥有全部状态)        │
└─────────────────────────────────────────────────────┘
```

**关键:前端 SSE 消费链路(`useSSEStream` → `stream-session-manager`)完全不动。** ACP runtime 只需产出相同格式的 SSE 行,前端无感知。

---

## 3. ACP 客户端层(`src/lib/acp/`,新增)

### 3.1 协议层 `acp-client.ts`

移植自 kimi code gui 的 `electron/acp-client.ts`,适配到 Next.js server 侧(非 Electron 主进程,无 IPC 桥,直接在 server 内调用)。

核心类 `AcpClient`:
- `connect(binPath?)`:spawn `kimi acp` 子进程,stdio 转 Web Stream,`ClientSideConnection` 握手
- `createSession(cwd, mcpServers?)` / `loadSession(sessionId, cwd, mcpServers?)` / `listSessions(cwd?)`
- `prompt(sessionId, text)`:发消息
- `cancel(sessionId)`:中断
- `setSessionMode(sessionId, modeId)` / `setConfigOption(sessionId, configId, value)`
- `resolvePermission(sessionId, decision)`:用户权限决策 → resolve pending
- `close()`:SIGTERM 子进程 + reject 所有 pending permission
- 监听器:`onUpdate(cb)` / `onPermissionRequest(cb)` / `onStderr(cb)`,返回 unsubscribe

依赖:`@agentclientprotocol/sdk@^0.25.1`

**移植要点(来自 kimi code gui 踩坑经验):**
1. stdio 转 Web Stream:`Writable.toWeb(child.stdin!)` + `Readable.toWeb(child.stdout!)` + `ndJsonStream()`
2. 可选能力先判空:`loadSession`/`listSessions`/`setSessionMode`/`setSessionConfigOption` 在 SDK 是可选方法
3. 进程退出必须 reject 所有 pending permissions
4. `plan_update` 的 file/markdown 变体没 entries,不能清空计划
5. 本地 session 与 ACP session 双 id 映射:事件只带 ACP sessionId,需 `findSessionByAcpId` 路由
6. stderr 用增量 buffer 而非 Buffer.concat(高吞吐 O(n²))

### 3.2 Runtime 适配 `runtime.ts`

实现 `AgentRuntime` 接口(定义在 `src/lib/runtime/types.ts`),模板照搬 `src/lib/codex/runtime.ts`:

```typescript
export const acpRuntime: AgentRuntime = {
  id: 'acp_runtime',
  displayName: 'ACP (kimi)',
  description: 'Agent Client Protocol — kimi code cli',
  stream(options): ReadableStream<string> { /* ... */ },
  interrupt(sessionId): void { /* ... */ },
  isAvailable(): boolean { /* kimi 路径可找到 */ },
  dispose(): void { /* ... */ },
}
```

`stream()` 实现:
- 用 `options.workingDirectory` 作为 cwd 调 `createSession`(或 `loadSession` 若有持久化 token)
- 调 `prompt(sessionId, options.prompt)`
- 订阅 `onUpdate`,把 ACP `SessionUpdate` 事件翻译成 `RuntimeRunEvent`(9-case union),再用 `canonicalToSseLine`(从 codex runtime 提取,runtime 无关)转成 SSE 行
- `onPermissionRequest` → 翻译成 `RuntimePermissionEvent`(`permission_request`),发到 SSE 流等用户响应
- prompt 完成(`PromptResponse.stopReason`)→ `run_completed`
- 支持 `options.abortController` → 调 `cancel`

### 3.3 事件映射 `event-mapper.ts`

ACP `SessionUpdate` → CodePilot `RuntimeRunEvent` 映射表:

| ACP sessionUpdate | RuntimeRunEvent |
|---|---|
| `agent_message_chunk` | `assistant_delta` |
| `agent_thought_chunk` | (暂忽略或映射到 `assistant_delta` 的 thinking 字段) |
| `tool_call` | `tool_started` |
| `tool_call_update`(status completed/failed) | `tool_completed` |
| `plan` / `plan_update` | (首期暂忽略,或映射到 unknown_item) |
| `usage_update` | `usage_updated` |
| PromptResponse.stopReason | `run_completed`(finishReason) |
| 异常 | `run_failed` |

**注:** CodePilot 的 `RuntimeRunEvent` 没有 ACP 的 plan/thinking/mode 概念。首期最小可用,这些 ACP 特有事件**暂映射到 `unknown_item` 兜底或不处理**,不丢失但不专门渲染。后续迭代再做 plan/thinking 的 UI。

### 3.4 权限桥接 `approval-bridge.ts`

ACP 的 `requestPermission` 是反向 RPC(agent 调 client 并 await)。`approval-bridge.ts` 负责:
- ACP `requestPermission` 到达 → 翻译成 `RuntimePermissionEvent.permission_request` → 发 SSE
- 用户在前端响应 → 通过 API 回调 → `acpClient.resolvePermission(sessionId, decision)`
- 模板照搬 `src/lib/codex/approval-bridge.ts`

### 3.5 路径解析 `path-resolver.ts`

- 探测顺序:`settings.kimiPath`(用户配置)→ `~/.kimi-code/bin/kimi` → `/opt/homebrew/bin/kimi` → `which kimi`
- 暴露给设置页读写

---

## 4. Runtime 层改造(`src/lib/runtime/`)

### 4.1 砍掉三 Runtime

**删除文件:**
- `src/lib/runtime/native-runtime.ts`
- `src/lib/runtime/sdk-runtime.ts`
- 整个 `src/lib/codex/` 目录(19 文件)
- `src/app/api/codex/` 路由目录

**不删但后续清理(首期保留,标记为"已停用"):**
- `src/lib/agent-loop.ts`(native 用,但删 native-runtime 后无引用入口)
- `src/lib/claude-client.ts`(SDK 用)
- `@anthropic-ai/claude-agent-sdk` 依赖(package.json 暂留,后续清理轮删)

### 4.2 注册改造 `runtime/index.ts`

```typescript
// 删除三行 registerRuntime,替换为:
import { acpRuntime } from './acp/runtime'
registerRuntime(acpRuntime)
```

### 4.3 解析简化 `runtime/registry.ts`

`resolveRuntime` 简化为:直接返回 acpRuntime(单 runtime 无需优先级)。`predictNativeRuntime` 同理。

### 4.4 ID 与类型 `runtime/runtime-id.ts`

`RUNTIME_IDS` 改为 `['acp_runtime']`。传导到 `ChatRuntime`、`RuntimeId`、所有 UI picker、`RuntimeSessionRef.runtimeId`。

`runtime/effective.ts`、`runtime/legacy.ts`、`chat-runtime.ts` 的 union 收窄到单值。

### 4.5 会话持久化 `runtime/session-store.ts`

三个 switch 函数加 `acp_runtime` case(持久化 ACP sessionId 到新 DB 列)。`never` 默认会强制 TS 编译器检查完整性。

### 4.6 DB schema `db.ts`

`chat_sessions` 表新增列:`acp_session_id TEXT`(migration)。新增 helper `updateAcpSessionId`。

### 4.7 前端 UI

单 Runtime 下,runtime 切换控件冗余:
- `RuntimeSelector.tsx`(composer 下拉):隐藏或渲染静态标签
- `RuntimePanel.tsx`(设置页三卡片):收窄为单状态卡片
- 相关 i18n/label/icon map 加 `acp_runtime` 条目

---

## 5. kimi CLI 路径配置(设置页)

新增设置项,模板照搬 kimi code gui 的 `Settings.tsx`:
- 字段:`kimiPath`(string),默认探测值
- 设置页位置:CodePilot 现有 settings 子页(如新增 `/settings/acp`)
- 存储:复用 CodePilot 现有 settings 机制(`agent_runtime` 同表)

---

## 6. 验收标准(首期最小可用)

### 必须达成
1. `npm run dev` 起得来(Next.js + Electron),无编译错误
2. TypeScript 类型检查通过(`npm run typecheck`)
3. 砍掉三 Runtime 后,无残留 import 导致的编译错误
4. 设置页可配置 kimi CLI 路径
5. **核心链路走通**:新建会话 → 发消息 → 收到流式回复(assistant_delta 正常渲染)
6. 工具调用显示:tool_call → tool_started,tool_call_update(completed)→ tool_completed,前端正确显示
7. 权限审批:agent 请求权限 → 前端弹审批 → 用户批准/拒绝 → agent 继续/中止
8. 中断:cancel 按钮 → agent 停止 → run_completed(cancelled)

### 不在首期(明确排除)
- plan/thinking 的专门 UI 渲染(事件兜底不丢,但不专门渲染)
- MCP/Skills/Bridge/Remote Bridge 等其他功能验证
- Claude 残留依赖清理(`@anthropic-ai/claude-agent-sdk`、claude-home-shadow 等)
- 多 Code Agent 接入(只有 kimi)
- 可拖拽调宽等 UI 细节

### 验证方式
- `npm run typecheck` + `npm run dev` 起服务
- 手动走查:配置 kimi 路径 → 新建会话 → 发消息 → 看流式回复 → 触发工具调用 → 处理权限 → 中断

---

## 7. 风险与回退

- **回退**:项目是 CodePilot 副本,原 CodePilot-main 不动,可随时对照/回退
- **主要风险**:CodePilot 的 SSE 流契约(`RuntimeRunEvent` 9-case)与 ACP 事件(`SessionUpdate` 13-case)的映射不全,首期用 `unknown_item` 兜底防丢事件,但 plan/thinking 可能不渲染
- **进程模型**:Next.js standalone server 在 Electron 内 fork,需确认 server 侧 `spawn` 在打包后仍可用(CodePilot 的 Codex runtime 也是 server 侧 spawn,有先例)
- **可选能力**:kimi cli 版本差异可能导致 loadSession/listSessions 等能力缺失,代码已判空处理

---

## 8. 工作量预估

| 工作项 | 量级 | 模板来源 |
|---|---|---|
| 复制副本 + 重命名 | 小 | — |
| 砍三 Runtime(删文件 + 改注册/类型) | 中 | 删除清单明确 |
| ACP 客户端 `acp-client.ts` | 中 | kimi code gui `acp-client.ts` 移植 |
| ACP runtime `runtime.ts` | 中 | `codex/runtime.ts` 模板 |
| 事件映射 `event-mapper.ts` | 中 | `codex/event-mapper.ts` + 映射表 |
| 权限桥接 `approval-bridge.ts` | 中 | `codex/approval-bridge.ts` |
| 路径配置 `path-resolver.ts` + 设置页 | 小 | kimi code gui `Settings.tsx` |
| DB migration + session-store | 小 | db.ts migration 模式 |
| 前端 UI 收窄(隐藏 runtime 切换) | 小 | — |
| 调试走通核心链路 | 中 | — |

整体:中等偏大,集中在 ACP 层新增 + Runtime 层改造 + 调试。前端几乎不动。
