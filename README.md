# ACPilot

> 基于 [CodePilot](https://github.com/op7418/CodePilot) 改造,通过 ACP(Agent Client Protocol)协议接入 [kimi code cli](https://github.com/MoonshotAI/kimi-code) 作为后端的桌面客户端。

## 这是什么

ACPilot 保留了 CodePilot 的 UI 与工程架构(Next.js + Electron + React 19),但**砍掉了原有的三个 Runtime**(native / Claude SDK / Codex),只保留一个基于 **ACP 协议**的 Runtime,用 kimi code cli 作为第一个后端。

后续可通过 ACP 协议接入更多 Code Agent。

## 为什么

CodePilot 很好看,但其 Provider/Runtime 体系复杂、对三方 API 适配差。ACPilot 的思路是:**用 CodePilot 的壳,后端统一走 ACP 协议**,不再被 CodePilot 的 Provider 适配困扰。

ACP 范式:CLI 子进程(如 `kimi acp`)拥有全部 agent 状态,客户端只渲染事件 + 发请求。

## 架构

```
Electron 窗口(原样保留)
└── Next.js standalone server(fork 在 Electron 内)
    └── src/lib/acp/          ← 新增 ACP 层
        ├── acp-client.ts       spawn kimi acp + ClientSideConnection
        ├── runtime.ts          实现 AgentRuntime + canonicalToSseLine
        ├── event-mapper.ts     ACP 事件 → canonical SSE 事件
        ├── approval-bridge.ts   权限反向 RPC 桥接
        └── path-resolver.ts    kimi 路径探测
    └── src/lib/runtime/      ← 改造(砍三加一)
        只注册 acpRuntime
            │ spawn(stdio)
            ▼
      kimi acp 子进程(拥有全部状态)
```

前端 SSE 消费链路完全不动,ACP runtime 产出相同格式的 SSE 行。

## 功能

- ✅ 发消息 / 流式回复
- ✅ 多供应商模型切换(Kimi / DeepSeek / OpenCode Go 等,按供应商分组)
- ✅ 思考内容显示(支持发思考块的模型)
- ✅ 工具调用显示
- ✅ 权限审批(显示具体命令)
- ✅ 中断
- ✅ kimi CLI 路径可配置(设置页 → ACP)

## 使用

### 前置

- Node.js 18+
- [kimi code cli](https://github.com/MoonshotAI/kimi-code) 已安装并登录(`kimi` 命令可用)

### 启动

```bash
npm install
npm run dev          # 网页版(http://localhost:3000)
# 或
npm run electron:dev # Electron 桌面版
```

首次启动后,在设置页 → ACP 配置 kimi CLI 路径(留空则自动探测 `~/.kimi-code/bin/kimi`)。

## 与 CodePilot 的差异

| 维度 | CodePilot | ACPilot |
|---|---|---|
| Runtime | native + Claude SDK + Codex | 仅 ACP |
| 后端 | 直连多家 API | kimi code cli(ACP) |
| Provider 体系 | 完整保留 | 短路为 ACP 虚拟 provider |
| 模型列表 | CodePilot catalog | kimi configOptions 动态拉取 |

## 许可证

本项目基于 [op7418/CodePilot](https://github.com/op7418/CodePilot) 派生,继承其 **Business Source License 1.1 (BUSL-1.1)**:

- 允许个人使用、学术/教育、非营利、评估测试
- 禁止商业用途(出售/收费服务,或 100 人以上组织内部使用)
- Change Date: 2029-03-16,届时转为 Apache License 2.0

原 CodePilot 文档见 [CODEPILOT_README.md](./CODEPILOT_README.md)。

## 致谢

- [op7418/CodePilot](https://github.com/op7418/CodePilot) — UI 与工程架构
- [MoonshotAI/kimi-code](https://github.com/MoonshotAI/kimi-code) — kimi code cli 与 ACP 协议
- [Attackotw/kimi-code-gui](https://github.com/Attackotw/kimi-code-gui) — ACP 协议客户端实现参考
