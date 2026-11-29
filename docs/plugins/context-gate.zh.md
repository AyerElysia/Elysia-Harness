# @elysia/context-gate

> 状态：当前启用；事件 envelope、订阅、队列、注入、日志、时间引擎、自定义事件规则、三视图、会话群组、Session 工具和会话创建均已落地。
>
> 本文是 ContextGate 的正式契约；包级快速说明见
> [`plugins/context-gate/README.md`](../../plugins/context-gate/README.md)。

## 1. 身份

| 项 | 值 |
|---|---|
| 显示名 | Elysia/Context-Gate（爱莉希雅 · 门扉） |
| 包名 | `@elysia/context-gate` |
| 插件 id | `context-gate` |
| 目录 | `plugins/context-gate/` |
| Host + Web | 是 |
| 角色 | 上下文事件 manager + 时间引擎 + 自定义事件引擎 + 会话工具 + 会话群组 |
| 管理插件 | 自身 |
| standalone | 作为 manager 独立可用；不显示 manage 开关 |

`Event-Scripts` 已合并进本插件，不再是独立包，也没有独立 standalone 模式。

## 2. 三层事件模型

```text
第一层：独立外部插件
  Channel-IM / Ayla-Channel
  → 注册 kind
  → 发布触发式事件
  → 多会话订阅

第二层：ContextGate 自定义事件
  模板 / 脚本 / 内部与外部触发器
  → 生成可订阅事件

第三层：ContextGate 时间事件
  当前会话 timer / timer preset / absence
  → 直接注入 owner
  → 不订阅
```

第一、二层是触发式事件；第三层是时间式事件。

## 3. 职责

- 注册事件 kind，强制中文名和说明；
- 维护每会话订阅；
- 支持订阅参数 schema，例如多选来源会话、来源客户端、全部、未来新会话；
- 持久化 per-session 队列；
- TTL、dedupe、按 kind 背压；
- `agent/pre-step` 合并注入，保留已准入 content；
- 静默窗口和唤醒策略；
- 注入日志；
- 作为 Channel-IM、Ayla-Channel 的 manager；
- 内置时间引擎：相对/绝对/重复/秒级/absence；
- 内置 timer preset；
- 内置自定义事件引擎：声明式规则、标准模板、沙箱脚本、内部和外部触发器；
- 拥有 Session 工具：`session_list` / `session_read` / `session_send` / `session_create`；
- 拥有 turn 消息订阅：`turn_subscribe` / `turn_unsubscribe` / `turn_list` / `turn_pause`；
- 拥有会话群组数据和群组管理 API/页面；
- 提供对应模型工具和 Web 面板。

## 4. 非职责

- 不管理工具面（VillV-Helix）；
- 不管理预设（Mobius-Infinity）；
- 不实现官方 DSH Agent 群组；只实现 ElyH 的“会话群组”；
- 不实现渠道协议、外部附件下载和发送；
- 不实现原生 Schedule，也不拦截它的投递；
- 不提供健康/status 计数；
- 不要求源插件暴露通用 source 过滤；能不能发布由源插件决定；
- 不把 `session_send` 改成无边界广播；
- 不让脚本直接改 ContextGate 或 DSH 内部状态。

## 5. 触发式事件

### 5.1 Envelope

```text
EventEnvelope
  id
  kind
  source
  origin { plugin, instance?, sessionId?, channel?, conversation? }
  summary
  params
  content: ContentBlock[]
  visibility
  active
  dedupeKey
  causationId
  createdAt
```

- `source` / `origin` 是显示、去重和因果元数据；
- 普通事件不做通用 source 过滤；
- `visibility` 只能收窄目标，不能被订阅扩大；
- `content` 必须由源插件准入；
- 旧 `payload` 作为 `params` 的兼容别名。

### 5.2 订阅

```text
订阅 = (subscriberSession, kind, params)
```

所有第一、二层事件都支持多会话订阅。
订阅可以由源插件声明参数 schema：

```text
EventParameterSchema
  key
  labelZh
  type: session | source | enum | boolean | number | string
  multiple
  allowAll
  allowFuture
  optionsProvider?
```

例如：

- 多选来源会话；
- 多选来源客户端；
- 选全部当前会话；
- 未来新会话自动订阅。

面板渲染参数并保存值，源插件解释参数；ContextGate 不重新实现来源插件的消息准入。

### 5.3 队列与注入

```text
publish
  → 按订阅和 visibility 路由
  → per-session 队列
  → TTL / dedupe / 背压
  → active：静默窗口 batchMs
  → passive：等下一 step
  → agent/pre-step 合并快照注入
```

默认：

```text
batchMs   = 1200
maxWaitMs = 5000
```

Agent 忙时不强行开第二轮；事件等待 pre-step 或 idle。

## 6. 时间引擎

ContextGate 自己实现时间引擎，不依赖 DSH 原生 Schedule。
重复规则使用通用 RRULE / 时区库；RRULE 最小粒度为 1 分钟，需要秒级间隔时使用 `everySeconds`。

### 6.1 TimerInstance

```text
id
ownerSessionId
createdBySessionId?
presetId?
name
schedule:
  once at
  after
  rrule
content
wake
enabled
nextDueAt
lastFiredAt
firedCount
maxFires?
autoDelete?
tag?
```

- 创建在哪个会话，就属于哪个会话；
- 同一会话可有多个 timer；
- 到期只注入 owner；
- 不注册成可被其他会话订阅的 kind；
- 秒级最小 1 秒；
- 高频 timer 走 batch，不逐 tick 唤醒；
- 错过多轮只补一次；
- 重启后重建 nextDue；
- `maxFires` + `autoDelete` 达到次数后进入延迟回收：最后一次事件先留在队列里，等 owner 消费（或 TTL 兜底处理）后定义才删除；日志按 delivered → consumed 顺序保留；
- `tag` 用于批量清理，历史日志保留。

### 6.2 TimerPreset

```text
TimerPreset = schedule / content 模板 + tag?
```

- 其他会话“采用”preset 后生成自己的 TimerInstance；
- 每个实例独立 nextDue、状态、暂停；
- 同一 preset 被多个会话采用不会 fan-out；
- 修改 preset 不自动改已采用实例；
- 删除 preset 不删除已采用 timer；
- 需要同步时显式“从 preset 更新”。

“采用 preset”不是事件订阅。

### 6.3 Absence

```text
AbsenceTimer
  ownerSessionId
  kinds[] | '*'
  quietMs
  lastSeenAt
  fired
  firedCount?
  maxFires?
  autoDelete?
  tag?
```

- 全局记录每个 kind 的 lastSeen；
- 不看 owner 是否订阅该 kind；
- 只要事件**发布到 ContextGate**就更新 lastSeen；
- 超过 quietMs 触发一次，注入 owner；
- 触发后等该 kind 再次出现才重新武装；
- `maxFires` + `autoDelete` 与 timer 相同：最后一次提醒消费 / TTL 兜底后才删除 watcher；
- 重启后按 lastSeen 计算剩余等待；
- 长期安静后新建 timer，按创建时间与全局 lastSeen 计算；
- timer 事件默认不计入 absence，避免自触发。

### 6.4 时间预设与原生 Schedule

```text
原生 DSH Schedule：不使用、不导入、不拦截
ContextGate timer：唯一 ElyH 时间事件来源
```

不把原生 Schedule 任务列进面板，也不做 adapter。

## 7. 自定义事件引擎（合并 Event-Scripts）

### 7.1 定义

```text
EventRule
  id
  ownerSessionId
  createdBySessionId?
  name
  trigger
  where[]
  contentTemplate
  wake
  visibility
  cooldownMs
  maxFires
  autoDelete?
  autoSubscribe?
  tag?
  expiresAt
```

触发源：

```text
time        at / after / rrule / absence
internal    session/event / tool/call / tool/result / turn / job / subagent
external    http-poll / webhook
composite   all / any / not / sequence
```

第二层的时间条件复用 ContextGate 时间引擎；第三层的纯时间事件使用 timer 工具。

### 7.2 脚本

- 声明式模板优先；
- 复杂条件才使用脚本；
- 脚本隔离执行，不把 Node `vm` 当安全边界；
- 限制网络域名、文件路径、CPU、内存、运行时长；
- 凭证使用 secret ref；
- 一个脚本失败不能带崩 ContextGate；
- 支持热加载；新增 native 依赖或扩展宿主能力仍可能需要重启。

### 7.3 生成事件

```text
kind: agent.script.<ruleId>
```

- 只有生成事件注册为可订阅 kind；
- 原始 `tool/call` 等内部事件不直接出现在面板；
- 生成事件允许多会话订阅，初始可见性由 owner 决定；
- 不允许规则消费自己生成的因果链，防自触发循环；
- `autoSubscribe` 默认 true，创建后自动订阅 owner；显式订阅/取消订阅工具与面板按钮可覆盖；
- `autoDelete` + `maxFires` 达到次数后同样先投递最终生成事件，等它被消费 / 丢弃 / TTL 兜底后再删除规则、注销生成 kind、清理订阅与剩余队列，历史日志保留。

## 8. 视图

标签顺序：

```text
工具 | 预设 | 事件 | 定时 | 日志
```

工具编辑模式关闭：

```text
事件 | 定时 | 日志
```

| 视图 | 内容 |
|---|---|
| 事件 | 来源 kind、订阅、订阅参数、Turn 消息订阅、自定义事件规则、规则生成事件订阅 |
| 定时 | 当前会话 timer、timer preset、absence、HTTP 轮询允许列表、批量清理 |
| 日志 | published / queued / delivered / consumed / failed / dropped |

`定时` 是独立标签，不塞进 `事件`。
ContextGate 不注册工具页、预设页或健康页。

## 9. 会话群组与 Session

会话群组是 ContextGate 的内部作用域，不是 DSH 官方 Agent 群组。完整契约见
[ElyH 会话群组](../architecture/elyh-session-groups.zh.md)。

- 一个会话最多属于一个会话群组；
- 无群组会话不显示 `事件 | 定时 | 日志`；
- `session_list` / `session_read` / `session_send` / `session_create` 都只在当前群组内；
- `session_send` 通过 ContextGate 队列投递，不调用 `sessionController.prompt`，也不需要逐会话订阅配置；
- 跨会话消息带 envelope：`senderSessionId`、`senderTitle?`、`targetSessionId`、`messageId`、`conversationId`、`replyTo?`；`replyTo` 可保留回复轨迹；
- 已知但离线的群组成员也接受 `session_send`：消息持久化排队，等它下次运行时注入；发送不改写目标标题，空白标题保持空白；
- `session_read` 渲染请求范围内全部消息，并区分人类输入、助手回复、上下文注入与跨会话消息，跨会话消息显示 envelope 来源；
- `session_create` 支持 `initialMessage`（创建后立即入队，使新会话可见）并记录 `createdBySessionId`；`session_list` / 结果都返回创建者；
- turn 来源只能选择当前群组内的会话；订阅者与来源都必须已入组；
- `事件` 视图提供 Turn 消息订阅区：选择同群组来源、启停和取消，订阅列表显示来源 cursor；
- `turn_subscribe` 为一个订阅者维护多个来源；每个来源有独立 `{turn, seq}` cursor；多个订阅者可观察同一来源；
- turn 消息以 `turn/end` 为完成边界，只投递该轮 `turn/start` 与 `turn/end` 之间的 assistant 文本；用户消息、工具输出和空回答不投递；
- turn 消息通过 ContextGate 队列投递，带 `TurnEnvelope`（订阅 id、发送者/接收者、messageId、群组 conversationId、turn、结束 seq 与原因）；持久化 cursor 防止重启重复；
- 暂停订阅保留 cursor；群组变化会自动停用过期订阅；
- 创建 timer/absence/rule 可传 `targetSession`，目标只要求在**当前群组内且会话已知**，不要求 live Agent；触发时进入目标持久队列；
- `session_create` 可选择群组、预设、工作区、标题和宿主支持的模型配置；
- 新会话可在创建时选择群组，默认无群组；
- 群组管理页在 ElyH 侧栏，顶部复用同一个群组选择器，可新建或直接切换群组；
- 新会话创建区提供群组选择器，默认无群组，可内联新建；
- 会话只能移动自己；已入组会话可直接切到另一个群组，不需要先选 `无群组`；
- 群组所有者离开自己的群组时，所有权移交给最早加入的剩余成员；没有其他成员时群组随离开删除；
- 会话群组状态与 Host 持久化设置共同驱动视图显隐和群组页刷新。

群组数据状态：

```text
groups:
  groups: SessionGroup[]
  sessionGroup: Record<sessionId, groupId>
```

## 10. 模型工具

时间：

```text
timer_create
timer_list
timer_update
timer_pause
timer_cancel
timer_preset_create
timer_preset_list
timer_preset_update
timer_preset_delete
timer_preset_adopt
absence_create
absence_list
absence_update
absence_cancel
```

自定义事件：

```text
event_rule_create
event_rule_list
event_rule_update
event_rule_test
event_rule_pause
event_rule_resume
event_rule_cancel
event_rule_subscribe
event_rule_unsubscribe
```

Session：

```text
session_list
session_read
session_send
session_create
turn_subscribe
turn_unsubscribe
turn_list
turn_pause
context_cleanup
context_events
```

群组管理由 ElyH 侧栏会话群组页和 ContextGate 群组 API 提供，不作为独立模型工具暴露。

列表工具返回 `id` / `name` / `type` / `enabled` / `nextDue` / `firedCount` / `remainingFires` 等操作字段，并支持 `limit` / `offset` 翻页，避免一次输出过多。

创建类工具的 message 必须带新定义 id。`session_list` 的 message 列出每个成员的 `sessionId`、title、运行状态和创建者；`session_read` 的 message 渲染请求范围内全部消息，区分人类输入与跨会话消息并显示 envelope 来源、messageId、conversationId 与 `replyTo`；`session_send` 的 message 列出每个目标的 id、title、成功/失败结果与失败原因，`targets` 可写 `@group` 但必须同时传 `confirmGroup=true` 才会群发，并支持 `replyTo`；`session_create` 返回实际 title / preset / workspace / 创建者，以及 `initialMessage` 是否已入队。

`context_cleanup` 支持 `dryRun=true`：只返回匹配到的 id、名称、所属会话及其 title，不修改任何定义；确认后再调用一次执行。`context_events` 是只读日志查询，按 session / kind / rule / outcome / 时间过滤，返回 limit 内记录、扫描数与截断标记，失败行带原因。

创建 timer / absence / rule 时可选 `targetSession`；不传默认当前会话，传入必须同群组。

工具说明必须写清：

```text
纯时间 → timer_*
复杂条件/脚本 → event_rule_*
```

可以合并成更少的工具，但必须保留这个语义分流。

## 11. 状态

```text
stateDir = dshHomePath('context-gate')
file     = context-gate-state.json
```

```text
version
sessions:
  contexts
  subscriptions
  events
queues:
  events
  consumed
  dedupe
timers:
  instances
  presets
  absence
  lastSeenByKind
  nextDue
rules:
  definitions
  runtime
groups:
  groups
  sessionGroup
settings:
  httpPollAllowedHosts
  updatedAt
```

旧版 `payload` 文档无需版本升级即可读取；新字段可选。

## 12. standalone / managed

ContextGate 是 manager，不是 standalone 源：

```text
它始终拥有自己的订阅、队列、注入、timer 和 rule engine
它不显示 manage 开关
```

支持 standalone 的源插件：

| 源插件 | 管理插件 | 说明 |
|---|---|---|
| Channel-IM | Context-Gate | 有 Context-Gate 才显示 manage 开关 |
| Ayla-Channel | Context-Gate | 有 Context-Gate 才显示 manage 开关 |

Session-Communication 和 Event-Scripts 已合并，没有 standalone 或 manage 开关。

## 13. 权限与安全

- 源插件负责事件能否发布和内容准入；
- ContextGate 负责谁订阅了；
- visibility 不能被订阅扩大；
- 外部消息是 untrusted input；
- 订阅参数由源插件解释，不形成通用 source 过滤；
- 时间事件只注入 owner，不跨会话 fan-out；
- 脚本必须隔离和限权；
- 事件、timer、rule 和队列都有大小/数量上限；
- 所有监听器、timer、Remote 在 effect 内清理。

## 14. 失败与恢复

- 源插件卸载：kind 注销，相关订阅不投递；
- ContextGate 卸载：timer/rule 调度停止，状态保留；
- 重启：队列、timer nextDue、absence lastSeen、rule runtime 恢复；
- 时间规则错过多轮：只补一次；
- 脚本失败：记录错误并隔离，不影响其他 rule；
- Manager 消失：managed 源插件进入 unavailable，不自动 fallback；
- 不自动重发状态未知的消息。

## 15. 测试

```powershell
cd plugins/context-gate
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

覆盖：

- kind 注册/注销、envelope 和旧 payload 兼容；
- 多会话订阅、订阅参数、visibility；
- 队列、TTL、dedupe、背压；
- 批处理、静默窗口、忙/闲注入；
- timer：once/after/RRULE/seconds/timezone；
- timer preset 采用与独立实例；
- absence 全局 lastSeen、重启、重新武装；
- 自定义 rule 的模板、脚本、内部/外部触发、热加载；
- 防循环和资源限制；
- 标签顺序与工具编辑模式下的隐藏；
- 卸载清理。

## 16. 已知边界

- webhook 当前是 `contextGate/webhook` 已认证 Remote 方法，不是公开 HTTP URL；外部推送使用 HTTP poll，或后续单独增加 HTTP route。
- `not` 组合只接受一个内部事件子触发器；组合不能嵌套。
- 脚本使用 worker thread + `vm` 作为容器，不是正式安全沙箱认证。
- HTTP poll 的 host allowlist 默认为空，需要显式配置；设置在 `定时` 视图持久化到 Host，动态生效。
- 自动删除达到上限的定义时，会清理其待投递队列与规则订阅；历史日志保留。
- 组合规则的复杂编辑通过 `event_rule_update` 完成，面板只显示提示。
- 不提供 `session_archive` / `session_delete`：Host 的 `SessionController` 没有归档或删除接口（只有 create / rename / fork / cancel / prompt / queue 变更），ContextGate 不伪造该类工具。

## 17. 相关文档

- [Context Gate 架构](../architecture/elyh-context-gate.zh.md)
- [插件开发规范](../architecture/elyh-plugin-spec.zh.md)
- [插件文档索引](README.md)
- [Event-Scripts 合并说明](event-scripts.zh.md)