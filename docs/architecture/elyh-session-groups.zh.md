# ElyH 会话群组

> 状态：2026-11-29 决策固化并已实现；Host 群组状态、群组管理 API/页面、Session 工具、新建会话选择器和 ContextGate 标签门槛均已落地。
>
> 本文定义 ElyH 的「会话群组」，不是 DSH 官方的 Agent 群组。UI 文案统一使用
> **会话群组**，不简写为“群组”，避免和官方概念混淆。

## 1. 为什么需要

跨会话事件、`session_send`、turn 订阅和新建会话都需要一个稳定的会话范围。
如果让用户逐条选择“来源会话/目标会话/订阅者”，配置成本高，也容易越权。

会话群组作为唯一的内部作用域：

```text
一个会话最多属于一个会话群组
会话群组内的会话可以互相创建事件、发送消息、订阅 turn
跨会话群组默认拒绝
```

## 2. 数据模型

```ts
interface SessionGroup {
  id: string
  name: string
  ownerSessionId: string
  memberSessionIds: string[]
  createdAt: number
  updatedAt: number
}
```

规则：

- 群组 id 全局唯一；名称只用于显示，不要求全局唯一。
- 一个会话最多属于一个群组；没有群组就是 `ungrouped`。
- 群组 owner 是创建者；群组管理页可以改名、增删成员、删除群组。
- 会话只能改变**自己**的成员关系；加入/切换不要求自己是目标群组的所有者。
  已在一个群组里的会话可以直接选择另一个群组切换，不需要先切到 **无群组**。
- 群组所有者离开自己创建的群组时，所有权自动移交给**最早加入的剩余成员**
  （成员列表顺序即加入顺序）；如果没有剩余成员，该群组随最后一次离开被删除。
  该规则保证群组永远不会没有所有者，也不允许所有者通过“离开”把群组留在无主状态。
- 删除群组后，成员变成 `ungrouped`；会话本身的上下文/定时数据保留，但三个 ContextGate 标签隐藏，直到重新加入群组。
- 群组不改变 DSH Session 的身份、cwd、preset 或工具面。

## 3. 创建会话

新建会话的 hero 区域/创建表单增加：

```text
会话群组：[无群组 ▼] [新建会话群组...]
```

- 默认选择 **无群组**；
- 可选择已有群组；
- 可选择“新建会话群组并命名”，创建后新会话直接加入该群组；
- 选择无群组时，会话是默认会话，不带 ContextGate 的事件/定时/日志功能；
- 创建后仍可在群组管理页直接切换群组或新建群组；
- 群组管理页顶部复用同一个群组选择器：未入组时可新建，已入组时可直接切到
  另一个群组，无需先切到 **无群组**。

除了群组，新建会话仍要能选择会话基本配置：

```text
预设：默认 / 任意可用 agent preset
工作区：默认 / 已注册工作区或合法 cwd
模型：默认 / provider + model（如当前宿主支持）
标题：可选
```

人类操作界面和 Agent 的 `session_create` 使用同一套配置语义。群组只是额外的
作用域字段，不替代预设、工作区、模型等 DSH 会话配置。

## 4. ElyH 侧栏

新增一个侧栏选项卡：

```text
会话群组
```

第一阶段只做群组管理：

- 群组列表；
- 新建、改名、删除；
- 查看成员；
- 添加/移除会话成员。

不在这个页面添加事件、定时、规则或日志内容；这些仍属于具体会话的 ContextGate 标签。

## 5. ContextGate 标签门槛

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

工具编辑模式关闭时只隐藏 `工具 | 预设`。
会话没有群组时，`事件 | 定时 | 日志` 三项也不显示。

## 6. 群组内能力

### 6.1 跨会话创建事件

`timer_create`、`absence_create`、`event_rule_create` 支持：

```text
targetSession?: sessionId
```

- 不传：默认当前会话；
- 传入：目标必须与当前会话在同一个会话群组；
- 目标不存在、已归档或不在同组：返回明确错误，不创建任何定义；
- 创建后定义属于目标会话，目标会话的面板可见；
- 创建者记录保留，用于审计。

### 6.2 Session 工具

Session-Communication 已并入 ContextGate。模型工具只保留：

```text
session_list
session_send
session_create
```

语义：

- `session_list` 只列出当前会话所在群组的成员，不返回其他群组的会话；
- `session_send` 直接解析或加载目标 Agent 后投递并唤醒，不排队等待“下次运行”；失败立即按目标返回原因；
- `targets: ["@group"]` 直接发给群组内除自己外的全部成员，不需要 `confirmGroup`；允许显式自发送；
- `conversationId` 使用根消息的 `messageId`，回复继承根；
- `session_create` 必须带非空 `initialMessage`，创建后直接唤醒新会话；默认加入当前群组；
- 跨群组目标一律拒绝，并返回 `SESSION_OUT_OF_GROUP` 或等价的明确错误；
- `session_read` 不再是模型工具，由对话页承接历史查看。

`session_create` 的会话基本配置：

```ts
interface SessionCreateSpec {
  group?: SessionGroupId       // 默认当前会话的 group；无群组则 ungrouped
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
- 创建出的会话继承所选 group；若父会话无 group，默认创建 ungrouped 会话；
- 不允许创建其他会话群组中的会话，除非后续明确提供跨群组管理权限；
- 创建结果返回 session id、group id、preset、workspace 和实际采用的模型信息。

### 6.3 Turn 订阅

turn 订阅来源选择：

```text
只能选择当前会话所在群组内的会话
```

订阅模型保持：

```text
一个订阅者 + 多个来源会话
每个来源独立 cursor
多来源、多订阅者
```

### 6.4 自定义事件

Event-Scripts 已合并进 ContextGate，因此内部自定义事件也遵守会话群组：

- 规则定义属于创建会话；
- 目标订阅者必须在同一群组；
- 生成的 `agent.script.*` 事件不跨群组暴露；
- 跨群组创建 target 时拒绝。

### 6.5 外部插件事件

Channel-IM、Ayla-Channel 仍是独立的**外部事件源插件**：

- 它们不知道会话群组；
- 它们只负责把外部消息/事件发布给 ContextGate；
- ContextGate 的标签和内部事件按会话群组约束；
- 外部源插件不能借此绕过群组访问其他会话的内部事件。

## 7. 权限与审计

- 群组 owner 可以管理群组；
- 会话可以自行加入/切换/离开群组，但**不能**移动其他会话；
- 群组成员可以查看同组成员和向同组成员发送消息/创建事件；
- 非成员、未知会话、归档会话一律拒绝；
- 所有跨会话创建/发送/订阅带 `creatorSessionId`、`targetSessionId`、`groupId` 的日志；
- 不在错误信息中泄露其他群组的成员、名称或内容；
- 群组删除不删除历史日志。

## 8. 状态

ContextGate 文档增加：

```text
groups:
  groups: SessionGroup[]
  sessionGroup: Record<sessionId, groupId>
```

现有会话迁移为 `ungrouped`。
没有群组的旧会话保留已有 ContextGate 数据，但三个标签隐藏；加入群组后恢复可见。

## 9. 插件边界

```text
ContextGate:
  会话群组数据
  群组管理 API
  Session 工具
  内部事件、turn 订阅、timer、rule

VillV-Helix:
  工具面和工具/预设视图
  不拥有群组状态

Channel-IM / Ayla-Channel:
  纯外部事件源，独立 standalone/managed
```

Session-Communication 不再是独立包，不再有独立 standalone/manage 开关。

## 10. 实现顺序

1. 群组数据模型与 Host API；
2. 新建会话的群组下拉框和群组管理页；
3. ContextGate 标签的群组门槛；
4. Session 工具迁入 ContextGate；
5. 跨会话 targetSession 和群组越权校验；
6. turn 来源限制；
7. 迁移旧会话为 ungrouped；
8. 测试和 UI 验收。

## 11. 非目标

- 不实现官方 Agent 群组；
- 第一阶段群组页不承载事件/定时/规则内容；
- 不允许多群组归属；
- 不允许模型绕过群组创建跨组会话或跨组读取。