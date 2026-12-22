# ElyH 扩展组件架构

> 状态：2026-12-21。本文是 [ElyH 扩展能力架构](../architecture.md) 的组件展开。
> 旧的 `capability-core` / `capability-panel` / “主意识插件 / 潜意识插件”设计已归档，不再代表当前实现。

![ElyH 扩展组件架构](elyh-plugin-architecture.png)

## 1. 组件分层

```text
外部世界
  QQ / KOOK / 飞书 / Ayla / 语音 / 直播 / Web UI
        │
        ▼
Event Adapter
  Event Source / Event Consumer / Context Provider
        │
        ▼
DSH 基础层
  Agent / Session / Tool Registry / Context Injector / Lifecycle Events
        │
        ├───────────────┐
        ▼               ▼
Tool Provider       Context Provider
        │               │
        ▼               ▼
Service / Transport  Model-visible Context
  sender / TTS / ASR / store / index
        │
        ▼
外部平台 / 存储 / UI
```

DSH 原生工具位于 Tool Registry 内，但在本架构中只作为**依赖**出现，不逐项列出。

## 2. 当前运行组件

### `@trisetide/relentless-sword`

- **职责**：会话级工具面、门禁、工具面板
- **不是**：工具提供者、会话创建者、主意识插件
- **会做**：
  - 读取当前 Agent 的实际工具定义；
  - 区分静态工具 / 动态扩展工具；
  - 对官方预设静态工具锁定；
  - 对自定义预设静态工具做执行门禁；
  - 对 Relentless-Sword 挂载的扩展工具做启用集合；
  - 未启用时保留 schema，执行返回 `UNKNOWN_TOOL`；
  - 提供工具面板与工具编辑模式胶囊。
- **不会做**：
  - 注册 `send_text`、`send_voice`、`session_*` 等业务工具；
  - 管理预设创建；
  - 管理上下文事件订阅/队列/注入日志（已拆到 Daybreak Sentinel）；
  - 创建或切换 Session；
  - 用私有布尔值代替宿主工具状态。

### `@trisetide/daybreak-sentinel`

- **职责**：上下文事件 kind、通用 envelope（origin/params/content/causation）、session 订阅、持久队列、TTL/dedupe/按 kind 背压、下一 step 注入、注入日志；内置时间引擎、自定义事件引擎、Session 工具、turn 订阅、会话创建和会话群组
- **模型工具**：`timer_create`、`absence_create`、`event_rule_create`、`event_rule_test`、`session_create`、`session_list`、`session_send`、`context_list`、`context_cancel`（其余能力由 UI/Remote 承接）
- **Remote**：`daybreakSentinel/list`、`daybreakSentinel/setContext`，以及时间/事件规则/会话群组接口
- **不是**：工具面、预设、健康面板
- **边界**：独立于 Relentless-Sword 和工具编辑模式；作为 Hoarding-Calico、Trickster-Contraption 的 manager，但不实现这些外部源插件；Event-Scripts 和 Session-Communication 已合并进来。
- **事件层**：第一层独立外部插件事件，第二层自定义事件，第三层每会话时间事件；前两层订阅，第三层不订阅。
- **会话作用域**：会话群组是跨会话事件、`session_send`、turn 来源和 `session_create` 的唯一作用域；无群组会话不显示 Daybreak Sentinel 三视图。
- **视图**：`事件 | 定时 | 日志`；完整顺序是 `工具 | 预设 | 事件 | 定时 | 日志`。群组管理页在 ElyH 侧栏。

详见 [Daybreak Sentinel](elyh-daybreak-sentinel.zh.md)。

### `@trisetide/flawless-ego`

- **职责**：预设组合、提示词文件、工具组、预设 UI
- **模型工具**：`preset_list`、`preset_create`
- **不是**：Session 编排器；不创建或切换 Session
- **组合内容**：
  - prompt files；
  - 原生 time-context；
  - 所选工具组；
  - 固定 compaction 组。
- **边界**：预设内工具由预设组合拥有；Relentless-Sword 只处理当前会话的工具面，不改写预设定义。

### `@trisetide/hoarding-calico`

- **职责**：飞书 / KOOK / QQ(NapCat) 入站，统一 `channel_reply` 回复，standalone 投递与可选 managed 分发
- **不是**：工具面、预设管理、上下文队列实现
- **边界**：入站事件归一化为统一来源行与回复对象；凭据只进 `ctx.credentials`

### `@trisetide/trickster-contraption`

- **职责**：把 Ayla CLI 的 `ayla mcp` 注册给宿主 `mcpManager`（`mcp__ayla__ayla_exec` / `mcp__ayla__ayla_read`），并提供设置页；Python CLI 与插件同仓库、同版本
- **不是**：Ayla API 客户端；插件不重复实现 CLI 的 REST/WS 客户端
- **边界**：入站事件依赖 CLI 的 `ayla watch --json`；未提供该入口时只提供 MCP 工具

### `@trisetide/vicissitude-plume`（已实现）

- **职责**：泛用 DSH 多仓库 LLM Wiki：仓库与 Git 凭据配置、顶部会话选库/工作区继承、5 个模型工具、侧栏只读浏览页。
- **界面边界**：会话选择器注册 `conversation.hero.options`（空白新会话，order 35）与 `conversation.session.header.utilities`（已有会话，order 85），不占输入区；Wiki 浏览为 `sidebar.panellist` + `main`（同 id `vicissitude-plume-browser`，sidebar order 32）；Settings 只保留“Wiki 记忆”。不保存固定提交身份（无身份字段/RPC，commit 用仓库自身 Git 配置，push 用所选凭据）。
- **不是**：记忆 Session、Session 预设、工具管理插件或 Daybreak-Sentinel 的事件源。
- **边界**：不依赖任何 ElyH 插件；工具为普通全局工具，按会话绑定控制可用资格，逐项开关交给现有工具管理插件。
- **当前状态**：Host + Web Client 已实现，自动化测试/构建通过（含真实 DSH 工具注册表集成测试）；未做真实 GUI/远程认证/进程 kill 注入验收；已加入 Web profile 的依赖与 bundle 清单（重载后生效）。

### 第三方扩展

插件市场、ModSearch、技能中心、远程 UI、文件/浏览器/电脑操作等由 profile 独立挂载。它们可以提供工具、上下文、UI 或 MCP 连接，但不属于 ElyH 核心扩展架构。

### 管理插件与 standalone

ElyH 的事件源插件可以有两种运行方式：

```text
standalone：自己保存订阅、队列和注入
managed：只触发/发布，订阅和注入交给管理插件
```

对应关系：

| 源插件 | 管理插件 | manage 开关 |
|---|---|---|
| Hoarding-Calico | Daybreak-Sentinel | 有 Daybreak-Sentinel 才出现 |
| Trickster-Contraption | Daybreak-Sentinel | 有 Daybreak-Sentinel 才出现 |

规则：

- 没有管理插件时强制 standalone，不显示 manage 开关；
- 有管理插件时，默认仍是 standalone，显式打开才 managed；
- 管理插件消失时，managed 进入 unavailable，不自动 fallback；
- `Relentless-Sword` 和 `Flawless-Ego` 是管理者，不是 standalone 源，没有 manage 开关；
- Event-Scripts 已合并进 Daybreak-Sentinel，不再有独立 standalone/manage；
- Session-Communication 已合并进 Daybreak-Sentinel，不再有独立包、standalone 或 manage 开关；
- 会话群组模型见 [ElyH 会话群组](elyh-session-groups.zh.md)。

完整的每插件契约见 [插件文档索引](../plugins/README.md)。

## 3. 扩展包的形状

| 形状 | 作用 | 典型内容 |
|---|---|---|
| Tool Provider | 提供模型可调用工具 | `send_text`、`session_send`、`memory_*` |
| Event Source | 把外部事件接入宿主 | 渠道入站、直播事件、实时音频 |
| Event Consumer | 监听 DSH 生命周期 | `session/event` 观察、`llm/stream` 归档 |
| Context Provider | 注入模型可见上下文 | 入站摘要、记忆、运行环境 |
| Service | 为工具/事件提供底层能力 | sender、TTS、ASR、SQLite、索引 |
| Policy / Gate | 控制可见性与执行 | 工具面、确认、权限、压缩策略 |
| UI | 浏览器面板或页面 | 能力面板、预设管理、请求查看器 |
| Orchestration | 组合和调度扩展 | Relentless-Sword 工具面、Daybreak Sentinel 队列、Flawless-Ego 预设 |

一个包可以同时承担多项，但文档必须把它写成“提供哪些扩展点”，不能写成“某个意识的插件”。

## 4. 工具面

### 官方预设静态工具

```text
preset plugin row
  → tool-fs / tool-pwsh / ...
  → tool definition at preset/agent scope
  → Relentless-Sword origin: static, locked: true
```

Relentless-Sword 只读显示，`setTool` 拒绝。不能通过 `tools.restrict()` 移除预设自身注册的工具。

### 自定义预设静态工具

```text
preset plugin row
  → same tool id present in agent scope
  → Relentless-Sword does not register a duplicate
  → tools/pre-execute checks session enabled set
  → disabled: schema remains, execution = UNKNOWN_TOOL
  → enabled: preset implementation executes
```

这样避免同名注册失败，也保留“关掉后名字还在，但调用失败”的语义。

### Relentless-Sword 挂载的扩展工具

```text
Relentless-Sword mounts managed suite in session context
  → stable tool declarations
  → execution gate reads enabled set
  → disabled: UNKNOWN_TOOL
```

工具声明在会话生命周期内保持稳定；不会因为用户关闭而消失。

## 5. Event Adapter

### 入站渠道

```text
QQ / KOOK / 飞书 / Ayla
  → Event Source
  → attach sender / conversation / attachment metadata
  → DSH Agent turn / pending queue
```

渠道插件不创建主 session，不拥有 Agent 生命周期。

### Session 观察

```text
session/event
  → Observation consumer
  → bounded batch / durable store
  → optional Router or memory session
```

这是可选能力域；当前未挂载。

### 请求归档

```text
llm/stream
  → request archive hook
  → immutable JSON + per-session index
  → context inspector UI
```

归档失败应阻断该次模型调用，不静默跳过。

### Context Provider

```text
external state / memory / runtime
  → Daybreak Sentinel publish
  → session subscription
  → direct delivery to a resolved/on-demand-loaded Agent
  → merged snapshot on agent/pre-step
```

Daybreak Sentinel 只处理模型可见上下文，不是 DSH 的全部事件系统。它独立于 Relentless-Sword 和工具编辑模式；active 事件在空闲 Agent 上走 `batchMs` 静默窗口，最多等 `maxWaitMs`，忙时只排队等待下一个 pre-step。

## 6. 控制流

### 渠道收发

```text
入站事件
  → Event Adapter
  → DSH Agent / Session
  → send_text Tool Provider
  → Channel Sender Service
  → 外部平台
```

### 工具开关

```text
UI / Relentless-Sword state
  → setTool
  → session enabled set
  → tools/restrict (global tools)
  → tools/pre-execute (static custom + managed)
  → schema lookup / execution
```

### 上下文注入

```text
Provider publish
  → direct Agent delivery
  → subscribed session
  → merged snapshot
  → agent/pre-step
  → model request
```

## 7. 状态与边界

| 状态 | 含义 |
|---|---|
| 当前启用 | `relentless-sword`（工具）、`daybreak-sentinel`（上下文）、`flawless-ego`（预设）、profile 第三方包 |
| 目标能力 | 渠道消息、会话通信、语音媒体、可观测 |
| 可选能力 | 感知 / 记忆；`vicissitude-plume` 已实现（会话选库后可用） |
| 已归档 | 旧 conscious-mind、subconscious、渠道、语音、直播、归档插件 |

## 8. 相关图

- [插件文档索引](../plugins/README.md)
- [插件架构图](elyh-plugin-architecture.html)
- [能力关系图](elyh-capability-relationships.html)
- [用例图](elyh-usecase.html)
- [数据流图](elyh-dataflow.html)
