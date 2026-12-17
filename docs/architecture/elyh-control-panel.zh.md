# ElyH 工具面与控制面板

> 状态：2026-11-26。当前实现是 `@elysium/relentless-sword`，不再是 `capability-core` + `capability-panel` 的共享 core 方案。
> 架构总览见 [ElyH 扩展能力架构](../architecture.md)。

## 1. 职责

`@elysium/relentless-sword` 是**会话级工具面、执行门禁和工具面板**。

它不是：

- 主意识插件；
- 业务工具提供者；
- Session 创建者；
- 预设管理器；
- 上下文事件管理器（已拆到 `@elysium/daybreak-sentinel`）。

它不注册 `send_text`、`send_voice`、`session_*` 等业务工具。业务工具由各自的 Tool Provider 注册；Relentless-Sword 只负责当前会话的可见性与执行门禁。

## 2. 工具面模型

### 2.1 官方预设静态工具

由官方预设的 plugin row 注册：

```text
origin: static
locked: true
```

- 显示在工具列表下方；
- 不能关闭；
- `setTool` 返回 `TOOL_STATIC_LOCKED`；
- `tools.restrict()` 不能撤销预设 scope 的注册。

### 2.2 自定义预设静态工具

由自定义预设注册了同名工具：

- Relentless-Sword 不再注册一份同名动态工具；
- 通过 `tools/pre-execute` 按 session enabled set 放行；
- 关闭时 schema 仍然存在，执行返回 `UNKNOWN_TOOL`；
- 面板把可切换行放在上方，下方不重复显示锁定副本；
- **只有官方预设**的预设专属静态工具进入锁定卡；自定义预设里与特殊工具同名的行仍可切换，不冒充锁定项。

### 2.3 Relentless-Sword 挂载的扩展工具

Relentless-Sword 可以为当前 session 挂载工具套件，例如：

```text
read / write / edit / read_image
glob / grep
bash / pwsh
job_list / job_output / job_kill
plugin_market / plugin_manager
```

这些工具的声明保持稳定：

```text
已启用 → 正常执行
未启用 → schema 仍在，执行 UNKNOWN_TOOL
```

关闭工具不会注销定义，也不会让名字从模型 schema 消失后诱发替代工具。

### 2.4 模型可见工具面

Relentless-Sword 在每个模型的 runtime context 中注入完整工具面，而不是仅注入特殊工具：

```text
[Relentless-Sword 工具面]
工具编辑模式：开启（仅预设中的静态锁定工具固定存在，其他全局工具默认关闭，需要到工具编辑处手动开启）
工具编辑模式：关闭（当前生效的是默认工具面）
已启用：所有当前可执行的工具
未启用/不可用：所有未启用或不可用的工具
调用规则：只有“已启用”中的工具可以执行。
本轮新增工具：...
本轮移除工具：...
```

- 开启工具编辑模式时，普通/自定义动态工具初始全部关闭，只有预设静态锁定工具固定存在；用户在“工具”页显式开启后，模型才看到对应工具。每次从关闭切回开启都会清空上一轮的全局工具勾选；
- 普通模式下全局工具默认开启；关闭工具编辑模式会移除会话级限制，注入默认工具面；
- 关闭工具编辑模式时，注入默认工具面，明确告诉模型当前没有 Relentless-Sword 扩展挂载；
- 工具列表变化时，相对上一次注入列出新增和移除；
- 工具启用状态变化不冒充“新增/移除”。

### 2.5 模型查看/修改会话工具

`session_tools_list` 只读指定会话的“工具”页面实际渲染行；
`session_tools_update` 按 sessionId + changes 批量修改该页面中开关可操作的
动态工具。两个工具与客户端共用同一份 `tool-face` 投影，静态锁定行、官方预设
遮挡的同名动态行、注册失败行和两个会话工具自身都不可修改。修改先整批
校验再单次提交，任一 id 越界时整批拒绝。

两个工具都是普通全局注册，但带 step-time `when`：只有调用会话开启工具编辑
模式并被人工启用时才会出现在 schema 中；关闭模式后，任何会话都不可用。

## 3. 顶部视图

Relentless-Sword 只注册两个原生 Conversation view：

```text
工具 | 预设
```

上下文事件的两个视图由 `@elysium/daybreak-sentinel` 注册：

```text
事件 | 日志
```

完整顺序为：

```text
工具 | 预设 | 事件 | 日志
```

- 两组视图互不依赖；
- 关闭“工具编辑模式”时，隐藏 `工具 | 预设` 两个标签，也隐藏它们在“…”更多视图菜单中的条目；若当前正停留在被隐藏的视图，自动回落到聊天视图，不保留空白面板或“请先开启”占位；
- Daybreak Sentinel 的“事件 / 日志”不随工具编辑模式开关隐藏；
- 不新增第二排标签；窄屏横向滚动。

## 4. 工具标签

- 全局工具按显示分组；
- 当前会话的 enabled set 保存在 `relentless-sword-state.json`；
- 静态工具锁定分组在动态工具下方；
- 批量选择、草稿、保存、工具组预设；应用工具组预设会立即逐个持久化差异开关，不留下待保存草稿；
- 同名静态行与动态行只显示一个可操作行。

UI 不伪造工具状态：显示的是 Host 实际快照。

## 5. 上下文事件（已拆分）

上下文订阅、队列、注入日志不再属于 Relentless-Sword。

由 `@elysium/daybreak-sentinel` 提供：

```text
事件 — kind 订阅、TTL、积压
日志 — published / delivered / consumed / failed / dropped
```

完整说明见 [Daybreak Sentinel](elyh-daybreak-sentinel.zh.md)。

健康统计已删除：Relentless-Sword 和 Daybreak Sentinel 都不再提供 `status` / 健康页。

## 6. 预设标签

只读展示：

- 当前预设静态工具面；
- 当前会话实际 system prompt；
- 预设引用的提示词文件；
- 提示词文件内容预览。

不在此页编辑预设、提示词或文件。预设管理属于 `@elysium/flawless-ego`。

## 7. 状态与边界

- 状态目录：`dshHomePath('relentless-sword')`；
- 文档：`relentless-sword-state.json`，只含工具面、编排状态和工具组预设；
- 旧的 `contexts` / `events` / `queues` 字段读取时忽略，不迁移；
- 工具组预设是共享库，应用目标按 session；
- 面板刷新由自身写入、跨面板事件和页面可见性触发，不轮询。

## 8. 验收

必须覆盖：

- 官方静态工具 `TOOL_STATIC_LOCKED`；
- 自定义静态工具关闭后 schema 存在、执行 `UNKNOWN_TOOL`；
- 扩展工具未启用 / 启用两种执行结果；
- 同名工具只显示一个可操作行；
- 模式切换只影响下一步，不新开 session；
- 卸载后恢复所有 restriction、监听器和 slot。

当前实现与 `@elysium/relentless-sword` 的源码、测试和 README 为准。
