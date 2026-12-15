# ElyH Daybreak Sentinel

> 状态：2026-12-02。`@elysium/daybreak-sentinel` 是 ElyH 的上下文事件平台：事件注册、会话订阅、持久队列、TTL/dedupe/背压、批处理与注入，以及每会话时间事件和自定义事件规则。
>
> `Event-Scripts` 和 `Session-Communication` 已合并进本插件，不再是独立包。
> Daybreak Sentinel 同时拥有会话群组、宿主级会话群组看板、Session 工具和会话创建。
> 架构总览见 [ElyH 扩展能力架构](../architecture.md)。
> 包内实现见 [`daybreak-sentinel/README.md`](../../daybreak-sentinel/README.md)。
> 每插件契约见 [`docs/daybreak-sentinel.zh.md`](../daybreak-sentinel.zh.md)。

## 1. 三层事件模型

```text
第一层：独立外部插件
  Hoarding-Calico / Trickster-Contraption
  → registerKind + publish
  → 多会话订阅

第二层：Daybreak Sentinel 自定义事件
  模板 / 脚本 / 内部和外部触发器
  → 生成可订阅事件

第三层：Daybreak Sentinel 时间事件
  timer / timer preset / absence
  → 注入 owner 会话
  → 不订阅
```

第一、二层是触发式事件；第三层是时间式事件。
Daybreak Sentinel 同时承载第二、三层，并承载会话通信、会话创建和会话群组；只有
Hoarding-Calico / Trickster-Contraption 是独立外部源插件。

## 2. 事件模型

### Envelope

```ts
interface ContextEventInput {
  id?: string
  kind: string
  source: string
  origin?: {
    plugin: string
    instance?: string
    sessionId?: string
    channel?: string
    conversation?: string
  }
  summary: string
  params?: unknown
  content?: readonly ContentBlock[]
  visibility?: { sessionIds?: readonly string[] }
  active?: boolean
  dedupeKey?: string
  ttlMs?: number
  maxBytes?: number
  causationId?: string
  createdAt?: number
}
```

- `source` / `origin` 只做显示、去重和因果元数据；
- 普通事件不做通用 source 过滤；
- `visibility` 只能收窄目标；
- `content` 必须由源插件准入；
- 旧 `payload` 仍作为 `params` 的兼容别名。

### Kind

```ts
interface ContextKindRegistration {
  kind: string
  nameZh: string
  description: string
  activeByDefault?: boolean
  ttlMs?: number
  maxBytes?: number
  maxQueueDepth?: number
  parameters?: readonly EventParameterSchema[]
}
```

`parameters` 允许源插件声明自定义订阅参数：

```text
session[] | source[] | enum | boolean | number | string
multiple
allowAll
allowFuture
optionsProvider
```

面板渲染并保存参数，源插件负责解释。
Daybreak Sentinel 不重新实现源插件的消息准入。

## 3. 订阅与路由

```text
订阅 = (subscriberSession, kind, params)
```

- 所有第一、二层事件都支持多会话订阅；
- 可以选多个来源会话；
- 可以选来源客户端；
- 可以选全部当前会话；
- 可以选未来新会话自动订阅；
- 时间事件不走订阅，直接注入 owner。

订阅策略需要持久化：

```text
SubscriptionRule
  kind
  params
  target:
    explicitSessionIds
    allCurrent
    allFuture
    sourceFilter?
  enabled
```

新会话创建时，匹配 `allFuture` 的规则自动注册订阅。

## 4. 队列与注入

```text
publish
  → 按订阅和 visibility 路由
  → per-session 队列
  → TTL / dedupe / 按 kind 背压
  → active：静默窗口 batchMs
  → passive：等下一 step
  → agent/pre-step 合并快照注入
```

默认：

```text
batchMs   = 1200 ms
maxWaitMs = 5000 ms
```

Agent 忙时不强行开第二轮；事件等待 pre-step 或 idle。

## 5. 时间引擎

Daybreak Sentinel 自己实现时间引擎，不依赖 DSH 原生 Schedule。

```text
once       绝对时间
after      相对时间
rrule      任意重复
absence    某类事件一段时间未发生
```

- RRULE / 时区使用通用库；
- RRULE 最小粒度为 1 分钟，秒级间隔使用 `everySeconds`；
- 每个 timer 有 owner session；
- 同一会话可有多个 timer；
- timer 到期只注入 owner；
- timer 不注册为可订阅 kind；
- 秒级 timer 有频率、数量、合并和过期保护；
- 重启后重建 nextDue；
- 错过多轮只补一次；
- `maxFires` + `autoDelete` 达到上限后删除定义并清理待投递队列，历史日志保留。

### TimerPreset

```text
preset 是模板
其他会话采用 → 创建自己的 TimerInstance
每个实例独立 nextDue / 状态 / 暂停
不 fan-out
修改 preset 不自动改已采用实例
```

### Absence

```text
AbsenceTimer
  ownerSessionId
  kinds[]
  quietMs
  lastSeenAt
  fired
```

- 全局记录每个 kind 的 `lastSeenAt`；
- 不看 owner 是否订阅该 kind；
- 只要事件发布到 Daybreak Sentinel 就更新；
- 超过 quietMs 触发一次，注入 owner；
- 下一次该 kind 事件到来才重新武装；
- timer 事件默认不计入 absence；
- 重启后按 lastSeen 计算剩余时间。

### 原生 Schedule

```text
不使用原生 DSH Schedule
不导入它的 scheduler
不把原生任务列进面板
不拦截它的 delivery
```

Daybreak Sentinel timer 是 ElyH 唯一时间事件来源。

## 6. 自定义事件引擎

合并 Event-Scripts 后，Daybreak Sentinel 负责：

```text
EventRule
  id
  ownerSessionId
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

- 声明式模板优先；
- 复杂条件使用隔离脚本；
- 生成的 `agent.script.<ruleId>` 事件才进入订阅；
- 原始内部事件不直接暴露给订阅者；
- 纯时间规则推荐使用 timer 工具，而不是 event rule；
- 第二层的时间条件复用同一个时间引擎。

## 7. 会话群组与 Session

Daybreak Sentinel 拥有 ElyH 的会话群组、会话群组看板、Session 工具和会话创建，不再把这些职责放在独立的 Session-Communication 插件中。

```text
SessionGroup
  id / name / memberSessionIds

会话群组是全局集合，不属于任何会话
一个会话最多属于一个会话群组
无会话群组 = default session，不显示 Daybreak Sentinel 三视图
没有与会话绑定的归属字段或管理角色
```

边界：

- `session_list` / `session_send` / `session_create` 只在当前会话群组内；
- `session_send` 发给同一会话群组的一个或多个会话，不再逐会话配置订阅；
- `session_create` 支持会话群组、预设、工作区、标题和宿主支持的模型配置；
- turn 订阅来源只能选择同一会话群组内的会话；
- 创建 timer / absence / rule 的 `targetSession` 必须属于同一会话群组；
- 会话群组看板在 ElyH 侧栏，是宿主级只读投影；选择器只切换查看的会话群组，不改变成员关系；
- 看板读取 Session 日志作为活动来源，Daybreak Sentinel 的 50 行事件日志只补充 pending、failed 和 last-trigger；具体会话的事件/定时/规则编辑仍在会话自己的 Daybreak Sentinel 视图；
- 无会话群组不显示 `事件 | 定时 | 日志`。

完整模型见 [ElyH 会话群组](elyh-session-groups.zh.md)，看板契约见 [ElyH 会话群组看板](elyh-session-group-board.zh.md)。

## 8. 管理插件与 standalone

Daybreak Sentinel 是 manager：

```text
Hoarding-Calico
Trickster-Contraption
```

源插件在 Daybreak Sentinel 挂载时才显示 manage 开关；默认仍 standalone。
Daybreak Sentinel 自身不显示 manage 开关。
Event-Scripts 和 Session-Communication 已合并，没有 standalone。

## 9. 视图

```text
事件 | 定时 | 日志
```

完整标签顺序：

```text
工具 | 预设 | 事件 | 定时 | 日志
```

工具编辑模式关闭：

```text
事件 | 定时 | 日志
```

只有加入会话群组的会话才显示 `事件 | 定时 | 日志`；无会话群组的会话不显示这三个视图。
会话群组看板在 ElyH 侧栏，是宿主级页面，不在会话标签内；看板的选择器只切换查看的会话群组，不改变成员关系。

| 视图 | 内容 |
|---|---|
| 事件 | 来源 kind、订阅、订阅参数、自定义事件规则 |
| 定时 | 当前会话 timer、timer preset、absence |
| 日志 | published / queued / delivered / consumed / failed / dropped |

`定时` 是独立视图，不并入 `事件`。

## 10. 状态

```text
stateDir = dshHomePath('daybreak-sentinel')
file     = daybreak-sentinel-state.json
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
updatedAt
```

会话群组看板不新增状态字段或看板快照持久化；会话群组数据仍只存在 `groups`，看板活动来自 Session 日志和 Daybreak Sentinel 事件日志。

旧文档的 `payload` 读取兼容；新字段可选。
与 `relentless-sword-state.json` 分离。

## 11. 当前实现与边界

已实现：

- 事件 envelope、订阅、队列、注入和日志；
- 订阅参数 schema、未来会话订阅；
- timer engine（once/after/RRULE/秒级/时区/重启）；
- timer preset（采用后独立实例）；
- absence（全局 lastSeen、重新武装）；
- 自定义事件规则与隔离脚本；
- 内部/外部触发器、组合触发；
- `事件 | 定时 | 日志` 三视图；
- timer/absence/rule 工具和面板编辑；
- manager 类型、限流和状态 v2 迁移；
- 会话群组数据与宿主级会话群组看板；
- `session_list` / `session_send` / `session_create`；
- 跨会话 `targetSession` 和会话群组越权校验；
- turn 订阅引擎（每来源独立 cursor、`turn/end` 完成边界、重启安全）；
- Turn 订阅的 UI/Remote 入口（模型面不再暴露 turn 工具）；
- 无会话群组会话隐藏 Daybreak Sentinel 三视图；
- 新建会话的紧凑会话群组选择器（默认无会话群组，选择后归属真实新会话）。

已知边界：

- webhook 入口是 `daybreakSentinel/webhook` 这个已认证 Remote 方法，不是公开的 HTTP URL 路由；外部推送应使用 HTTP poll 或后续增加 HTTP route。
- `not` 组合当前只接受一个内部事件子触发器；组合不能嵌套。
- 脚本使用 worker thread + `vm` 作为容器，不是正式安全沙箱认证。
- HTTP poll 的 host allowlist 默认为空，需要显式配置；`定时` 视图提供持久化编辑，动态生效。
- 组合规则的复杂编辑通过 `event_rule_update` 完成，面板只提供提示。
- 不读取、不拦截原生 DSH Schedule。

## 12. 边界

Daybreak Sentinel 不处理：

- 工具面与工具限制；
- 预设创建；
- 官方 DSH Agent 群组；
- 渠道协议、附件下载和发送；
- 原生 Schedule。

这些分别属于 Relentless-Sword、Flawless-Ego、Hoarding-Calico/Trickster-Contraption 和 DSH。
Session 创建、Session 工具、turn 订阅、会话群组和会话群组看板属于 Daybreak Sentinel。