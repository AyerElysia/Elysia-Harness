# ElyH 会话群组

> 状态：2026-12-02 决策更新；会话群组改为全局集合，新增宿主级会话群组看板。旧文档中与会话绑定的归属授权和看板权限均已移除。
>
> 本文定义 ElyH 的「会话群组」，不是 DSH 官方的 Agent 群组。UI 文案统一使用 **会话群组**，不简写为“群组”，避免和官方概念混淆。
>
> 看板的数据模型、条目、数据流和 API 见 [ElyH 会话群组看板](elyh-session-group-board.zh.md)。

## 1. 为什么需要

跨会话事件、`session_send`、turn 订阅和新建会话都需要一个稳定的会话范围。如果让用户逐条选择“来源会话/目标会话/订阅者”，配置成本高，也容易越权。

会话群组作为唯一的内部作用域：

```text
一个会话最多属于一个会话群组
会话群组是一个全局集合，不属于任何会话
会话群组内的会话可以互相创建事件、发送消息、订阅 turn
跨会话群组默认拒绝
```

## 2. 数据模型

```ts
interface SessionGroup {
  id: string
  name: string
  memberSessionIds: string[]
  createdAt: number
  updatedAt: number
}
```

规则：

- 会话群组是全局集合，一个会话群组包含多个会话；会话群组 id 全局唯一，名称只用于显示，不要求全局唯一。
- 一个会话最多属于一个会话群组；没有会话群组就是 `ungrouped`。
- 没有任何个人或会话持有会话群组的归属权；成员列表只表示成员关系，不表示优先级。
- 会话群组看板可以按名称新建空会话群组、改名、增删成员、删除会话群组；这些是看板级操作，不需要调用方会话身份。
- 添加成员时可以把已在其他会话群组的会话移动进来；原会话群组失去该成员，一个会话不会同时属于两个会话群组。
- 会话侧只能改变自己的成员关系；加入/切换只要求目标会话群组存在，也不需要先切到 **无群组**。
- 删除会话群组后，成员变成 `ungrouped`；成员自己的 timer、rule、absence、日志和 Daybreak Sentinel 数据保留，但三个 Daybreak Sentinel 标签隐藏，直到重新加入会话群组。
- 会话群组不改变 DSH Session 的身份、cwd、preset 或工具面。

## 3. 创建会话

新建会话的 hero 区域/创建表单增加：

```text
会话群组：[无群组 ▼] [新建会话群组...]
```

- 默认选择 **无群组**；
- 可选择任意已有会话群组；
- 可选择“新建会话群组并命名”，创建后新会话直接加入该会话群组；
- 选择无群组时，会话是默认会话，不带 Daybreak Sentinel 的事件/定时/日志功能；
- 创建后仍可在会话侧切换自己的会话群组，或通过侧栏会话群组看板调整成员。

除了会话群组，新建会话仍要能选择会话基本配置：

```text
预设：默认 / 任意可用 agent preset
工作区：默认 / 已注册工作区或合法 cwd
模型：默认 / provider + model（如当前宿主支持）
标题：可选
```

人类操作界面和 Agent 的 `session_create` 使用同一套配置语义。会话群组只是额外的归属字段，不替代预设、工作区、模型等 DSH 会话配置。

会话创建/选择与会话群组看板职责不同：前者只决定新会话加入哪个会话群组，后者只编辑会话群组与成员；看板的选择器不改变任何成员关系。

## 4. ElyH 侧栏

新增一个侧栏选项卡：

```text
会话群组
```

页面是宿主级会话群组看板：

- 顶部会话群组选择器列出全部会话群组；默认恢复上次打开的会话群组，无记录时回退第一个；选择器只切换查看的会话群组，不改变成员关系。
- 新建会话群组只需名称，创建空会话群组；支持改名。
- 支持搜索并多选所有已知会话添加成员，候选中隐藏当前成员；已在其他会话群组的会话可被移动进来。
- 支持移除成员和删除会话群组；删除只取消成员归属，不删除成员的 timer、rule、日志或 Daybreak Sentinel 数据。
- 看板主体一列一个成员，条目、数据流和列底部摘要见 [ElyH 会话群组看板](elyh-session-group-board.zh.md)。

不在看板页复制具体会话的 `事件 | 定时 | 日志` 编辑表单；看板列只提供进入该会话对应 Daybreak Sentinel 视图的管理链接。

## 5. Daybreak Sentinel 标签门槛

对于一个会话：

```text
有会话群组：
  显示 事件 | 定时 | 日志

无会话群组：
  不显示 事件 | 定时 | 日志
```

完整标签顺序仍为：

```text
工具 | 预设 | 事件 | 定时 | 日志
```

工具编辑模式关闭时只隐藏 `工具 | 预设`。会话没有会话群组时，`事件 | 定时 | 日志` 三项也不显示。

## 6. 会话群组内能力

### 6.1 跨会话创建事件

`timer_create`、`absence_create`、`event_rule_create` 支持：

```text
targetSession?: sessionId
```

- 不传：默认当前会话；
- 传入：目标必须与当前会话在同一个会话群组；
- 目标不存在、已归档或不在同一会话群组：返回明确错误，不创建任何定义；
- 创建后定义属于目标会话，目标会话的面板可见；
- 创建者记录保留，用于审计。

### 6.2 Session 工具

Session-Communication 已并入 Daybreak Sentinel。模型工具只保留：

```text
session_list
session_send
session_create
```

语义：

- `session_list` 只列出当前会话所在会话群组的成员，不返回其他会话群组的会话；
- `session_send` 直接解析或加载目标 Agent 后投递并唤醒，不排队等待“下次运行”；失败立即按目标返回原因；
- `targets: ["@group"]` 直接发给会话群组内除自己外的全部成员，不需要 `confirmGroup`；允许显式自发送；
- `conversationId` 使用根消息的 `messageId`，回复继承根；
- `session_create` 必须带非空 `initialMessage`，创建后直接唤醒新会话；默认加入当前会话群组；
- 跨会话群组目标一律拒绝，并返回 `SESSION_OUT_OF_GROUP` 或等价的明确错误；
- `session_read` 不再是模型工具，由对话页承接历史查看。

`session_create` 的会话基本配置：

```ts
interface SessionCreateSpec {
  group?: SessionGroupId       // 默认当前会话的 group；无会话群组则 ungrouped
  preset?: string              // agentPreset id；省略使用宿主默认
  workspace?: string           // 已注册工作区或合法 cwd；省略使用宿主默认
  title?: string
  provider?: string            // 可选，宿主支持时
  model?: string               // 可选，宿主支持时
  reasoningEffort?: string     // 可选，宿主支持时
}
```

校验规则：

- `preset` 必须是当前可用 preset；不存在/不可访问时明确拒绝；
- `workspace` 必须是当前可用工作区或合法 cwd；不允许 Agent 任意写宿主机路径；
- `provider` / `model` / `reasoningEffort` 仅在宿主支持选择时接受，不支持则明确报错；
- 创建出的会话继承所选会话群组；若父会话无会话群组，默认创建 ungrouped 会话；
- 不允许创建其他会话群组中的会话，除非后续明确提供跨会话群组管理权限；
- 创建结果返回 session id、group id、preset、workspace 和实际采用的模型信息。

### 6.3 Turn 订阅

turn 订阅来源选择：

```text
只能选择当前会话所在会话群组内的会话
```

订阅模型保持：

```text
一个订阅者 + 多个来源会话
每个来源独立 cursor
多来源、多订阅者
```

### 6.4 自定义事件

Event-Scripts 已合并进 Daybreak Sentinel，因此内部自定义事件也遵守会话群组：

- 规则定义属于创建会话；
- 目标订阅者必须在同一会话群组；
- 生成的 `agent.script.*` 事件不跨会话群组暴露；
- 跨会话群组创建 target 时拒绝。

### 6.5 外部插件事件

Hoarding-Calico、Trickster-Contraption 仍是独立的**外部事件源插件**：

- 它们不知道会话群组；
- 它们只负责把外部消息/事件发布给 Daybreak Sentinel；
- Daybreak Sentinel 的标签和内部事件按会话群组约束；
- 外部源插件不能借此绕过会话群组访问其他会话的内部事件。

## 7. 权限与审计

- 会话群组看板是宿主级页面，不做会话绑定授权；所有看板 API 不接收调用方会话 id。
- 会话群组没有个人或会话持有的管理角色；看板不按“创建者”或“当前会话”授权。
- 会话侧只能改变自己的成员关系，不能移动其他会话；看板可以添加、移除或移动任意已知会话。
- 同一会话群组成员可以查看成员、向成员发送消息和创建事件；非成员、未知会话、归档会话一律拒绝。
- 所有跨会话创建/发送/订阅保留 `creatorSessionId`、`targetSessionId`、`groupId` 日志。
- 不在错误信息中泄露其他会话群组的成员、名称或内容。
- 删除会话群组不删除历史日志，也不删除成员自己的 timer、rule 与 Daybreak Sentinel 数据。

## 8. 状态

Daybreak Sentinel 文档保持：

```text
groups:
  groups: SessionGroup[]
  sessionGroup: Record<sessionId, groupId>
```

现有会话迁移为 `ungrouped`。没有会话群组的旧会话保留已有 Daybreak Sentinel 数据，但三个标签隐藏；加入会话群组后恢复可见。

会话群组看板不新增持久化；看板只读取会话群组状态、Session 日志和 Daybreak Sentinel 事件日志。

## 9. 插件边界

```text
Daybreak Sentinel:
  会话群组数据
  会话群组看板 API/页面
  Session 工具
  内部事件、turn 订阅、timer、rule

Relentless-Sword:
  工具面和工具/预设视图
  不拥有会话群组状态

Hoarding-Calico / Trickster-Contraption:
  纯外部事件源，独立 standalone/managed
```

Session-Communication 不再是独立包，不再有独立 standalone/manage 开关。

## 10. 实现顺序

1. 全局会话群组数据模型与 Host API，移除会话绑定的归属字段和归属规则；
2. 会话群组看板读取 API（快照、候选、条目、列、held wait）；
3. 会话群组看板页面（选择器、成员管理、列、条目抽屉、数据流）；
4. Daybreak Sentinel 标签的会话群组门槛；
5. Session 工具迁入 Daybreak Sentinel；
6. 跨会话 `targetSession` 和会话群组越权校验；
7. turn 来源限制；
8. 迁移旧会话为 ungrouped，并迁移旧的会话绑定归属字段；
9. 测试和 UI 验收。

## 11. 非目标

- 不实现官方 Agent 群组；
- 不设会话群组管理角色或会话绑定的看板权限；
- 不把会话群组看板做成会话标签，也不因选择器切换改变成员关系；
- 不允许多会话群组归属；
- 不允许模型绕过会话群组创建不属于所在会话群组的会话、读取其他会话群组或向其他会话群组投递；
- 不新增看板持久化，不做通用工具调用日志。
