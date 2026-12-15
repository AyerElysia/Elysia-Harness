# @elysium/daybreak-sentinel

> 状态：2026-12-02；事件 envelope、订阅、队列、注入、日志、时间引擎、自定义事件规则、三视图、全局会话群组、Session 工具、会话创建和宿主级会话群组看板。
>
> 本文是 Daybreak Sentinel 的正式契约；包级快速说明见
> [`daybreak-sentinel/README.md`](../../daybreak-sentinel/README.md)。

## 1. 身份

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Daybreak-Sentinel（黎明之哨） |
| 包名 | `@elysium/daybreak-sentinel` |
| 插件 id | `daybreak-sentinel` |
| 目录 | `daybreak-sentinel/` |
| Host + Web | 是 |
| 角色 | 上下文事件 manager + 时间引擎 + 自定义事件引擎 + 会话工具 + 会话群组与看板 |
| 管理插件 | 自身 |
| standalone | 作为 manager 独立可用；不显示 manage 开关 |

`Event-Scripts` 已合并进本插件，不再是独立包，也没有独立 standalone 模式。

## 2. 三层事件模型

```text
第一层：独立外部插件
  Hoarding-Calico / Trickster-Contraption
  → 注册 kind
  → 发布触发式事件
  → 多会话订阅

第二层：Daybreak Sentinel 自定义事件
  模板 / 脚本 / 内部与外部触发器
  → 生成可订阅事件

第三层：Daybreak Sentinel 时间事件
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
- Agent 空闲后合并注入，保留已准入 content；运行中的轮次不接收缓冲队列；
- 静默窗口和唤醒策略；
- 注入日志；
- 作为 Hoarding-Calico、Trickster-Contraption 的 manager；
- 内置时间引擎：相对/绝对/重复/秒级/absence；
- 内置 timer preset；
- 内置自定义事件引擎：声明式规则、标准模板、沙箱脚本、内部和外部触发器；
- 模型面只保留 `session_list` / `session_send` / `session_create`；`session_read` 由对话页承接；
- Turn 消息订阅保留 UI/Remote 能力（来源选择、暂停、取消），模型面不再暴露 turn 工具；
- 拥有全局会话群组数据、会话群组看板 API/页面和成员管理；
- 提供对应模型工具和 Web 面板。

## 4. 非职责

- 不管理工具面（Relentless-Sword）；
- 不管理预设（Flawless-Ego）；
- 不实现官方 DSH Agent 群组；只实现 ElyH 的“会话群组”；
- 不实现渠道协议、外部附件下载和发送；
- 不实现原生 Schedule，也不拦截它的投递；
- 不提供健康/status 计数；
- 不要求源插件暴露通用 source 过滤；能不能发布由源插件决定；
- 不把 `session_send` 改成无边界广播；
- 不让脚本直接改 Daybreak Sentinel 或 DSH 内部状态。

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

面板渲染参数并保存值，源插件解释参数；Daybreak Sentinel 不重新实现来源插件的消息准入。

### 5.3 队列与注入

```text
publish
  → 按订阅和 visibility 路由
  → per-session 队列
  → TTL / dedupe / 背压
  → Agent 忙：继续留在队列，不插入当前轮的任何 step
  → Agent 空闲：静默窗口 batchMs（maxWaitMs 封顶）合并
  → active：开一轮 follow-up，下一轮首 step 注入合并快照
  → passive：直接插入空闲 Agent，不唤醒
```

默认：

```text
batchMs   = 1200
maxWaitMs = 5000
```

Agent 忙时不强行开第二轮，也不把队列插进运行中的轮次；事件一直留在队列里，
等 Agent 变空闲后再按上面的窗口一次性合并投递。`direct` 才允许在下一步立即插入
（active 唤醒空闲 Agent，passive 不唤醒）。

## 6. 时间引擎

Daybreak Sentinel 自己实现时间引擎，不依赖 DSH 原生 Schedule。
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
- 只要事件**发布到 Daybreak Sentinel**就更新 lastSeen；
- 超过 quietMs 触发一次，注入 owner；
- 触发后等该 kind 再次出现才重新武装；
- `maxFires` + `autoDelete` 与 timer 相同：最后一次提醒消费 / TTL 兜底后才删除 watcher；
- 重启后按 lastSeen 计算剩余等待；
- 长期安静后新建 timer，按创建时间与全局 lastSeen 计算；
- timer 事件默认不计入 absence，避免自触发。

### 6.4 时间预设与原生 Schedule

```text
原生 DSH Schedule：不使用、不导入、不拦截
Daybreak Sentinel timer：唯一 ElyH 时间事件来源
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

第二层的时间条件复用 Daybreak Sentinel 时间引擎；第三层的纯时间事件使用 timer 工具。

### 7.2 脚本

- 声明式模板优先；
- 复杂条件才使用脚本；
- 脚本隔离执行，不把 Node `vm` 当安全边界；
- 限制网络域名、文件路径、CPU、内存、运行时长；
- 凭证使用 secret ref；
- 一个脚本失败不能带崩 Daybreak Sentinel；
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

会话群组看板是 ElyH 侧栏的宿主级页面，不属于这些会话标签；会话群组看板的选择器只切换查看的会话群组，不改变成员关系。

| 视图 | 内容 |
|---|---|
| 事件 | 左右平分且各自独立：左侧列出并就地编辑已订阅实例，右侧列出事件定义并就地创建新订阅（含规则定义的「编辑定义」入口）；同一 kind 可创建多个命名订阅，每个实例独立保存名称、投递方式、唤醒策略和来源游标。外部上下文事件的多个订阅共用同一记录形状，不区分 provider 类型；HTTP 轮询主机白名单在事件页「事件设置」配置 |
| 定时 | 左右平分且各自独立：左侧列出并就地编辑已创建的 timer、absence；右侧创建/管理 timer preset，并新建 timer/absence，提供「批量清理」入口。创建 preset 先在右侧保存为模板，采用后才生成左侧 timer；配置页采用 DSH 原生式的分组表单和日期/时间选择器 |
| 日志 | published / queued / delivered / consumed / failed / dropped |

`定时` 是独立标签，不塞进 `事件`。
Daybreak Sentinel 不注册工具页、预设页或健康页。

## 9. 会话群组与 Session

会话群组是 Daybreak Sentinel 拥有的全局集合，不是 DSH 官方 Agent 群组。完整模型见 [ElyH 会话群组](../architecture/elyh-session-groups.zh.md)，看板契约见 [ElyH 会话群组看板](../architecture/elyh-session-group-board.zh.md)。

- 会话群组是全局集合，不属于任何会话；一个会话最多属于一个会话群组；
- 没有与会话绑定的归属字段或管理角色；看板 API 不接收调用方会话 id；
- 无会话群组会话不显示 `事件 | 定时 | 日志`；
- 会话群组看板在 ElyH 侧栏，是宿主级只读投影；选择器只切换查看的会话群组，不改变成员关系；具体会话的事件/定时/规则编辑仍在会话自己的 Daybreak Sentinel 视图；
- 看板支持仅按名称新建空会话群组、改名、搜索多选添加成员、移除成员、删除会话群组；删除只取消成员归属并保留成员的 timer、rule、absence 与日志；
- 添加已在其他会话群组的会话视为移动，原会话群组失去该成员；
- `session_list` / `session_send` / `session_create` 只在当前会话群组内；会话群组内所有会话一视同仁，没有“离线会话”分类；
- `session_send` 解析或加载目标 Agent 后按所选投递方式送达，不重试；失败立即按目标返回原因；
- 跨会话消息带 envelope：`senderSessionId`、`senderTitle?`、`targetSessionId`、`messageId`、`conversationId`、`replyTo?`；
- `conversationId` 是根消息的 `messageId`：首条消息以自己的 messageId 为根，回复继承被回复消息的根；
- `targets: ["@group"]` 直接群发给会话群组内除自己外的全部成员，不需要 `confirmGroup`；允许显式把自己作为 target；
- 发送不改写目标标题，空白标题保持空白；
- `session_create` 的 `initialMessage` 可选：省略时只创建会话、不发送首条消息；提供时创建后按所选投递方式送达，并记录 `createdBySessionId`；
- `session_list` 返回会话群组成员；`session_read` 的历史读取模型工具已删除，由对话页承接；
- Turn 订阅只在 UI 和 Remote 层保留；模型面不再暴露 turn 工具；
- Turn 消息和规则生成事件都支持同一事件创建多个命名订阅（Subscription）；每个实例独立保存名称、投递方式、唤醒策略和配置；
- Turn 消息以 `turn/end` 为完成边界，每轮合并为一条完整 transcript：包含开轮用户消息、轮内全部上下文输入（事件上下文、session_send、turn 消息、DSH 原生消息、插话）与 assistant 输出；系统提示片段排除，工具输出和空回答不投递；
- Turn 订阅每个来源有独立 `{turn, seq}` cursor；持久化 cursor 防止重启重复；暂停保留 cursor；
- 规则生成事件的命名订阅保存在 `ruleSubscriptions`，规则定义（Definition）与订阅实例分离；右侧「编辑定义」只改定义，左侧只改实例；
- 创建 timer/absence/rule 可传 `targetSession`，目标只要求当前会话群组内且会话已知；
- `session_create` 可选择会话群组、预设、工作区、标题和宿主支持的模型配置；
- 新会话可在创建时选择会话群组，默认无会话群组；
- 会话侧仍可新建/选择会话群组；该入口不是侧栏会话群组看板页；
- 会话只能移动自己；已入组会话可直接切到另一个会话群组，不需要先选 `无群组`；
- 会话群组看板是唯一的会话群组管理页，不再有绑定创建者或当前会话的管理页面；
- 会话群组状态与 Host 持久化设置共同驱动视图显隐和看板刷新。会话群组数据状态：

```text
groups:
  groups: SessionGroup[]
  sessionGroup: Record<sessionId, groupId>
```

## 10. 投递方式

每条投递都走两条路径之一，默认 `direct`：

| 方式 | 行为 |
|---|---|
| `direct` | 解析或按需加载目标 Agent，把事件插到它的下一个步骤；active 事件在 Agent 空闲时唤醒，passive 事件不唤醒。 |
| `queue` | 写进目标会话的持久队列。Agent 忙时队列留在轮次之外，绝不插进正在运行的轮次；Agent 空闲后静默窗口合并，再一次性插入：有 active 事件就开一轮 follow-up，全 passive 则直接插入空闲 Agent、不唤醒。 |

direct 不会落到 next-turn 列表。排队事件同样不会落进正在运行的轮次：只有 Agent
空闲时缓冲窗口才结算。多条队列事件合并成一条 snapshot 时，正文已由 content 块
承载的事件不再在可见文本里重复 params；source sections 仍保留完整渲染。

选择是**按定义或按消息**的，不是全局开关：

| 来源 | 在哪里选 |
|---|---|
| 定时器 | `timer_create` / `timer_update` 的 `delivery`；timer preset 也保存该选择，adopt 时继承 |
| 安静提醒 | `absence_create` / `absence_update` 的 `delivery` |
| 规则生成事件 | `event_rule_create` / `event_rule_update` 的 `delivery` |
| 跨会话消息 | `session_send` / `session_create` 的 `delivery`；回执按目标写明实际方式 |
| turn 订阅消息 | 事件页创建订阅时选择，保存在订阅记录上 |
| 外部渠道（Hoarding-Calico、Trickster-Contraption 等 `daybreakSentinel.publish()`） | 事件页点击该外部事件条目配置；保存在本会话的订阅记录里（`SessionRecord.deliveries`），不全局统一 |

排队事件仍受 kind 的 TTL 与 dedupe 约束；尚未被注入的事件会体现在会话积压计数里。仅投递给 owner 的事件（定时器、安静提醒）至少保留 `contextTtlMs`：队列可能等待长轮次，one-shot 定时器原本只带很短的 firing TTL。

## 11. 模型工具

Daybreak Sentinel 最终只向模型暴露 9 个工具：

```text
timer_create
absence_create
event_rule_create
event_rule_test
session_create
session_list
session_send
context_list
context_cancel
```

`context_list`：

- 参数 `kind?`：`timer` / `absence` / `rule`，省略列出全部；
- 返回 id、kind、name、enabled/status、schedule/摘要、nextDue、已触发/剩余次数、tag、ownerSessionId、createdBySessionId；
- 范围是当前会话自己的定义，以及自己替同一会话群组其他会话创建的定义。

`context_cancel`：

- 参数 `kind`、`id`；
- 授权：定义所属会话、创建者（且仍在同一会话群组）；不涉及会话群组归属。
- 只取消单个定义，不按 name/tag 批量删除。

会向会话投递的创建类工具都带 `delivery`（`direct` / `queue`），省略时 `direct`：`timer_create`、`absence_create`、`event_rule_create`、`session_send`、`session_create`。

其他能力不随模型工具删除：预设管理、turn 订阅、事件日志、批量清理、会话历史、会话删除/归档等继续由 UI/Remote 承接。会话群组看板由 ElyH 侧栏承载，Daybreak Sentinel 提供会话群组 API。
## 12. 状态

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
settings:
  httpPollAllowedHosts
  updatedAt
```

会话群组看板不新增状态字段或看板快照持久化；看板活动来自 Session 日志，Daybreak Sentinel 的 50 行事件日志只补充 pending、failed 和 last-trigger。

旧版 `payload` 文档无需版本升级即可读取；新字段可选。

## 13. standalone / managed

Daybreak Sentinel 是 manager，不是 standalone 源：

```text
它始终拥有自己的订阅、队列、注入、timer 和 rule engine
它不显示 manage 开关
```

支持 standalone 的源插件：

| 源插件 | 管理插件 | 说明 |
|---|---|---|
| Hoarding-Calico | Daybreak-Sentinel | 有 Daybreak-Sentinel 才显示 manage 开关 |
| Trickster-Contraption | Daybreak-Sentinel | 有 Daybreak-Sentinel 才显示 manage 开关 |

Session-Communication 和 Event-Scripts 已合并，没有 standalone 或 manage 开关。

## 14. 权限与安全

- 源插件负责事件能否发布和内容准入；
- Daybreak Sentinel 负责谁订阅了；
- visibility 不能被订阅扩大；
- 外部消息是 untrusted input；
- 订阅参数由源插件解释，不形成通用 source 过滤；
- 时间事件只注入 owner，不跨会话 fan-out；
- 脚本必须隔离和限权；
- 事件、timer、rule 和队列都有大小/数量上限；
- 所有监听器、timer、Remote 在 effect 内清理。

## 15. 失败与恢复

- 源插件卸载：kind 注销，相关订阅不投递；
- Daybreak Sentinel 卸载：timer/rule 调度停止，状态保留；
- 重启：队列、timer nextDue、absence lastSeen、rule runtime 恢复；
- 时间规则错过多轮：只补一次；
- 脚本失败：记录错误并隔离，不影响其他 rule；
- Manager 消失：managed 源插件进入 unavailable，不自动 fallback；
- 不自动重发状态未知的消息。

## 16. 测试

```powershell
cd daybreak-sentinel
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

## 17. 已知边界

- webhook 当前是 `daybreakSentinel/webhook` 已认证 Remote 方法，不是公开 HTTP URL；外部推送使用 HTTP poll，或后续单独增加 HTTP route。
- `not` 组合只接受一个内部事件子触发器；组合不能嵌套。
- 脚本使用 worker thread + `vm` 作为容器，不是正式安全沙箱认证。
- HTTP poll 的 host allowlist 默认为空，需要显式配置；设置在 `定时` 视图持久化到 Host，动态生效。
- 自动删除达到上限的定义时，会清理其待投递队列与规则订阅；历史日志保留。
- 组合规则的复杂编辑通过 `event_rule_update` 完成，面板只显示提示。
- 不提供 `session_archive` / `session_delete`：Host 的 `SessionController` 没有归档或删除接口（只有 create / rename / fork / cancel / prompt / queue 变更），Daybreak Sentinel 不伪造该类工具。

## 18. 相关文档

- [Daybreak Sentinel 架构](../architecture/elyh-daybreak-sentinel.zh.md)
- [ElyH 会话群组](../architecture/elyh-session-groups.zh.md)
- [ElyH 会话群组看板](../architecture/elyh-session-group-board.zh.md)
- [插件开发规范](../architecture/elyh-plugin-spec.zh.md)
- [插件文档索引](README.md)
- [Event-Scripts 合并说明](event-scripts.zh.md)