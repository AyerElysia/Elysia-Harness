# ElyH 会话群组看板

> 状态：2026-12-02 决策固化。会话群组是全局集合，会话群组看板是 ElyH 侧栏的宿主级页面；本文定义看板的数据模型、条目、数据流、API、刷新与非目标。
>
> 会话群组本身见 [ElyH 会话群组](elyh-session-groups.zh.md)；插件契约见 [Daybreak Sentinel 插件](../daybreak-sentinel.zh.md)。

## 1. 定位

会话群组看板用于同时观察一个会话群组内所有会话的活动、时间安排和跨会话触发，不替代任何单个会话的对话页或 Daybreak Sentinel 视图。

- 看板是宿主级页面，不属于任何会话，也不读取、不依赖、不改变调用方的会话身份。
- 会话群组选择器只切换当前查看的会话群组，不改变任何成员关系；它和会话创建表单里的归属选择是两种操作。
- 看板 API 不接收调用方会话 id，也不做与会话绑定的授权；不存在所有权或管理角色，也不存在“创建者可管理”的规则。
- 会话侧的新建/选择仍可决定一个会话加入哪个会话群组，或新建会话群组并加入；那属于会话创建流程，不是本看板页。

## 2. 数据模型

会话群组是全局集合：一个会话群组包含多个会话，一个会话最多属于一个会话群组；没有会话群组就是 `ungrouped`。

```ts
interface SessionGroup {
  id: string
  name: string
  memberSessionIds: string[]
  createdAt: number
  updatedAt: number
}
```

- 会话群组 id 全局唯一；名称只用于显示，不要求全局唯一。
- 会话群组不再有与会话绑定的归属字段；成员列表也不表示优先级顺序。
- 会话群组看板不持有自己的持久化数据，只投影会话群组状态、Session 日志和 Daybreak Sentinel 的事件日志。
- 看板快照以只读投影加会话群组管理操作为边界：

```ts
interface GroupBoardSnapshot {
  groups: GroupOption[]
  group?: SessionGroup
  columns: GroupBoardColumn[]
  flows: GroupBoardFlow[]
  revision: number
  serverNow: number
}
```

- `columns` 一列一个成员；列顺序按最新活动时间倒序，最新活动在左。任何条目（包括刚收到的输入）都参与排序。
- `revision` 是单调递增的看板版本号；任何活动或会话群组变更都会推进它，供刷新使用。

## 3. 页面与会话群组管理

ElyH 侧栏的 `会话群组` 选项卡承载本看板页。

- 顶部会话群组选择器列出全部会话群组；默认恢复上次打开的会话群组，没有记录时回退第一个。
- 选择器只切换查看的会话群组，不改变成员关系，也不改变任何会话的当前归属。
- 新建会话群组只需名称，创建结果是一个空会话群组；支持改名。
- 添加成员提供搜索和多选，候选为所有已知会话，并隐藏当前会话群组的成员；已在其他会话群组的会话可以被移动进来，移动后原会话群组失去该成员。
- 支持移除成员；也支持删除会话群组。删除只取消成员归属，成员的 timer、rule、absence 和日志都保留。
- 具体会话的 `事件 | 定时 | 日志` 编辑仍在各会话的 Daybreak Sentinel 视图；看板列只提供跳转链接，不复制这些表单。

## 4. 列与条目

看板一列一个成员，每列独立滚动。

- 点击列顶部标题栏区域打开该会话的对话视图。
- `系统提示` 默认隐藏；工具栏左侧的“显示系统提示”开关可切换显示或隐藏，选择保存在本地。
- “只显示有连线”默认关闭；开启后每列只保留参与数据流的条目，隐藏无连线条目。
- 条目按最新优先排列；首次加载每列显示最新 100 条，并提供“加载更早”。
- 加载更早只向该列尾部追加旧条目，不改变其他列。
- 新条目从顶部进入；插入时保持当前滚动位置，不因新消息把用户正在看的内容顶走。
- 一条消息或一个动作只生成一个条目；普通工具调用和工具结果不生成条目。

| 条目类型 | 内容 | 来源 |
|---|---|---|
| `human-input` | 用户输入 | Session 日志中的 user 消息 |
| `time-event` | 时间唤醒 | timer、time rule、absence 触发的 context 事件 |
| `trigger-event` | 事件触发 | context kind 订阅、规则生成事件、外部 context 发布等触发的 context 事件 |
| `system-input` | 系统提示 | prompt-files、time-context、agent-instructions、workspace 等 DSH 内部系统提示 |
| `external-input` | 外部渠道输入 | 真正的外部渠道入站记录，不包含 DSH 系统提示或时间上下文 |
| `cross-session-input` | 其他会话输入 | Session 日志中的 cross-session 记录 |
| `turn-input` | Turn 订阅输入 | Session 日志中的 turn 记录 |
| `assistant-output` | assistant 文本消息 | Session 日志中的 assistant 消息 |
| `session-send` | `session_send` 工具调用 | 工具调用与投递结果 |
| `session-create` | `session_create` 工具调用 | 工具调用与创建结果 |
| `definition-create` | `timer_create` / `absence_create` / `event_rule_create` 工具调用 | 工具调用与定义创建结果 |
| `turn-end` | 每轮结束 | Session 日志中的 `turn/end` |
| `event-created` | 目标会话收到其他会话为它创建的 timer / absence / rule 定义 | 定义的 `createdBySessionId` / `createdAt` 与对应创建工具调用 |

- 只有上述语义条目进入看板；不展示通用工具调用、工具结果、token 流或调试事件。
- 跨会话 `event-created` 与连线由源会话的创建工具调用保留；定义触发后自动删除时，历史卡片和箭头不随实时定义消失（前提是创建调用仍在看板事件窗口内）。
- `session_send`、`session_create` 和三类定义创建工具各算一个条目；源列有动作条目，目标列有对应接收条目，二者用数据流连接：`session_send` 的目标列是 `cross-session-input`，`session_create` 的目标列是首条 `cross-session-input`，跨会话定义创建的目标列是 `event-created`。
- 条目默认包含短预览、时间、来源/目标和状态；完整内容在详情抽屉读取。

## 5. 列底部摘要与展开

每列底部有两个可选行，数据不存在时整行隐藏；展开键始终显示，位于两行下方并居中，和展开后的收起键位置对应。

- 下一时间事件：该会话最近的 timer、时间规则或 absence；显示名称、下次到期时间和简短 schedule。
- 最近入站触发：该会话最近收到的跨会话、turn、规则或外部触发；显示名称、完整摘要、来源和时间，摘要允许换行，不截断为省略号。
- 展开列表只包含已启用的订阅：上半为 `事件`、下半为 `定时`，两半等高并在正中间用一条分割线分开；每半标题右侧各有一个【管理】按钮，分别进入该会话的 Daybreak Sentinel `事件` / `定时` 视图。
- 收起键居中固定在展开区最下方；看板本身不编辑订阅或时间定义。

## 6. 数据流

看板用条目到条目的立方曲线表达跨会话数据流。

- 曲线锚定具体源条目和目标条目，不锚定列头或列边界；目标列在右时从源条目右缘连到目标条目左缘，目标列在左时反向连接。
- 合并队列输入支持多个源条目连到同一个输入条目：队列内每个 turn/session envelope 各生成一条边，箭头分别指向该输入。
- 箭头指向接收方，三角形按曲线到达方向旋转，不固定朝向。
- 列间保留加大的水平间隙；所有可见曲线以中等可见度常显，悬停曲线或相关条目时进一步高亮。
- 任一端因列滚动或分页不可见时，在可见一侧绘制一个小箭头表示方向；两端都不可见时不画。
- 点击短箭头会滚动每个相关会话列，把该箭头直接关联的全部条目（包括与端点相连的其他连线对端）滚入各自列的可见区域；端点可见后恢复为完整曲线。
- 流类型包括 `session-send`、`turn`、`event-create` 和 `session-create`；失败的源动作不伪造成功流。

## 7. 条目详情

点击条目在右侧打开详情抽屉。

- 抽屉读取该条目的完整可见文本、原始事件或定义体；不离开看板页。
- 详情来源按条目类型区分：Session 消息、定义（timer / absence / rule）或事件日志行。
- 抽屉只读，不承载编辑；需要修改时使用对应会话的 Daybreak Sentinel 管理链接。

## 8. 读取与刷新

看板读取 Session 日志作为活动主来源。

- Daybreak Sentinel 的有界事件日志（50 行）只补充 pending、failed 和 last-trigger 信息，不作为完整活动流。
- 看板不新增持久化：没有独立的看板数据库、快照表或成员缓存。
- 一次读取拿到当前 `revision` 和快照；随后用 `groupBoardWait` 携带该 `revision` 挂起等待，直到版本变化或等待预算到期，再重新读取。
- 会话群组变更、成员活动和定义变更都会推进 `revision`。
- UI 不使用定时轮询；刷新由 held wait 驱动，组件卸载时取消等待。

## 9. Board API

以下方法属于 `@elysium/daybreak-sentinel` 的 Remote 面；全部不接收调用方会话 id。

| 方法 | 请求要点 | 返回 |
|---|---|---|
| `daybreakSentinel/groupBoard` | 可选 `groupId` | `GroupBoardSnapshot`，包含全部可选会话群组与当前选中快照 |
| `daybreakSentinel/groupBoardCandidates` | `groupId` | `GroupBoardCandidates`，当前选中会话群组之外的已知会话及各自归属 |
| `daybreakSentinel/groupBoardEntry` | `groupId`、`sessionId`、`entryId` | `GroupBoardEntryDetail` |
| `daybreakSentinel/groupBoardColumn` | `groupId`、`sessionId`、可选 cursor | `GroupBoardColumnPage`，一列的更早条目 |
| `daybreakSentinel/groupBoardWait` | 当前 `revision`、可选等待预算 | 最新 `revision`；版本变化或超时返回，由客户端决定是否重读 |
| `daybreakSentinel/boardCreateGroup` | `name` | 最新的 `GroupBoardSnapshot` |
| `daybreakSentinel/boardRenameGroup` | `groupId`、`name` | 最新的 `GroupBoardSnapshot` |
| `daybreakSentinel/boardDeleteGroup` | `groupId` | 最新的 `GroupBoardSnapshot` |
| `daybreakSentinel/boardAddMembers` | `groupId`、`sessionIds` | 最新的 `GroupBoardSnapshot` |
| `daybreakSentinel/boardRemoveMember` | `groupId`、`sessionId` | 最新的 `GroupBoardSnapshot` |

- 会话群组管理方法使用稳定的 `GROUP_INVALID`、`GROUP_UNKNOWN` 等错误码；不因调用方会话不同而改变授权结果。
- 看板读取方法不写状态；会话群组管理方法只修改会话群组成员关系。

## 10. 非目标

- 不实现 DSH 官方 Agent 群组；会话群组是 ElyH 的内部概念。
- 不设会话群组管理角色，也不做会话绑定的看板权限。
- 不把看板做成单个会话的页面；看板不读取、不依赖、不改变任何会话身份。
- 不因会话群组选择器切换而改变成员关系。
- 不允许多会话群组归属。
- 不新增看板持久化，不做通用工具调用日志或完整事件重放。
- 不允许模型绕过会话群组创建不属于所在会话群组的会话、读取其他会话群组或向其他会话群组投递。
