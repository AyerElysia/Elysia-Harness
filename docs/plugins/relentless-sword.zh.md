# @elysium/relentless-sword

> 状态：当前启用。本文是工具面插件的正式文档；包级快速说明见
> [`relentless-sword/README.md`](../../relentless-sword/README.md)。

## 1. 身份

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Relentless-Sword（无烬之剑） |
| 包名 | `@elysium/relentless-sword` |
| 插件 id | `relentless-sword` |
| 目录 | `relentless-sword/` |
| Host + Web | 是 |
| 管理插件 | 无 |
| standalone | 否 |

## 2. 职责

- 读取当前 Agent 的真实工具定义；
- 安装会话级 `tools.restrict()` 全局工具 deny mask；
- 按 `origin: 'subagent'` 的 `parentSession` 解析会话树根，把根会话的工具编辑模式与工具开关作为整棵树的有效设置，向所有存活子/孙代理同步实际工具面，并在子代理释放时只清理它自己的掩码；
- 锁定官方预设静态工具；
- 对自定义预设静态工具做 `tools/pre-execute` 门禁；
- 为会话挂载扩展工具套件；
- 保持未启用工具仍在 schema 中；
- 提供 `工具`、`预设` 两个原生 Conversation view；
- 提供工具编辑模式胶囊；
- 注册 `session_tools_list` / `session_tools_update` 两个模型工具，用于查看和修改指定会话的工具页；
- 持久化会话工具面、编排状态和工具组预设。

## 3. 非职责

- 不注册 `send_text`、`send_voice`、`session_*` 等业务工具；
- 不管理上下文事件订阅、队列和注入日志；
- 不管理预设创建；
- 不创建或切换 Session；
- 不提供健康页或 `status` 接口；
- 不提供独立运行模式，也没有 manage 开关。

## 4. 工具语义

```text
官方预设静态工具
  origin: static
  locked: true
  setTool => TOOL_STATIC_LOCKED

自定义预设静态工具
  不重复注册同名工具
  tools/pre-execute 按 session enabled set 放行
  关闭时 schema 仍在，执行 => UNKNOWN_TOOL
  与特殊工具同名时仍可切换，不进入锁定卡

Relentless-Sword 挂载的扩展工具
  稳定声明
  未启用 => UNKNOWN_TOOL
```

`tools.restrict()` 只处理全局工具，不能撤销预设/Agent scope 的注册。自定义预设静态工具使用 pre-execute 门禁，而不是重复注册。

### 4.1 模型可见工具面

模型每次请求都会收到完整工具面，不再只收到 Relentless-Sword 特殊工具：

```text
[Relentless-Sword 工具面]
工具编辑模式：开启（仅预设中的静态锁定工具固定存在，其他全局工具默认关闭，需要到工具编辑处手动开启）
工具编辑模式：关闭（当前生效的是默认工具面）
已启用：当前可执行的全部工具
未启用/不可用：全部未启用或不可用工具
调用规则：只有“已启用”中的工具可以执行。
本轮新增工具：本次工具面新出现的工具
本轮移除工具：本次工具面消失的工具
```

工具启用状态变化只改变“已启用/未启用”，不算新增或移除。
开启工具编辑模式时，动态工具初始全部关闭，只有预设静态锁定工具固定存在；每次从关闭切回开启都会清空上一轮的全局工具勾选。
关闭工具编辑模式后，工具面仍会注入，告诉模型当前生效的是默认工具面；普通模式下全局工具默认开启。

### 4.1.1 子代理会话树

- 读取会话 lineage 时只沿 `header.origin === 'subagent'` 且有 `parentSession` 的会话向上追溯（支持多层嵌套，visited 防环）；普通 fork 与无 `parentSession` 不继承。
- 子代理不维护独立开关，读取有效根会话的 `orchestrated` 与 `enabledTools` / `disabledTools`；对子代理调用 `setMode` / `setTool` / `updateSessionTools` 时写入根会话状态。
- 根会话的开关、模式切换与新建子代理都会为该会话树内每个存活 Agent 重新计算并安装/更新/释放 deny 掩码、刷新 tool-face 上下文，并同步扩展工具挂载的 gate。
- 每个 Agent 只释放自己安装的 `tools.restrict()` 掩码；其他插件（如 Wiki 的会话仓库门控）的掩码继续取交集，不会被覆盖或解除。

### 4.2 模型查看/修改会话工具

本插件注册两个普通全局工具，二者都带 step-time `when` 条件：

```text
session_tools_list
  查看指定会话“工具”页面实际显示的行
  返回静态锁定行、动态可切换行、updatableToolIds
  目标会话未开启工具编辑模式时返回空列表和说明

session_tools_update
  按 sessionId + changes 批量修改目标会话
  也可用 editingMode 单独开启或关闭目标会话的工具编辑模式
  只提供 editingMode 时可省略 changes；关闭模式时不允许同时改工具
  只接受目标工具页中开关可操作的动态工具
  静态工具、官方预设遮挡行、注册失败行、两个会话工具自身均拒绝
  先校验整批再单次提交；任一 id 越界则整批拒绝
```

两个工具都只在调用会话开启工具编辑模式、且该会话由人启用对应工具时
可见和可调用。关闭模式后，任何会话都不会出现它们的 schema，直接调用
按 `UNKNOWN_TOOL` 处理。

可修改范围与客户端共用 `src/tool-face.ts` 的投影：官方预设的静态 id
会遮挡同名动态行，自定义预设的同名动态行保留；有 `failure` 的开关在
UI 中禁用，模型也不能修改。工具页和模型工具不会各自维护一套规则。

## 5. 视图

```text
工具
  全局工具按所属插件分组（远程插件工具单独成组）
  静态工具锁定卡
  批量选择、草稿、保存
  工具组预设
    应用时立即逐个写入本会话差异开关，并清除草稿/未保存提示

预设
  当前预设静态工具
  当前会话 system prompt
  提示词文件预览
```

工具编辑模式关闭时，这两项由 Client 标记并隐藏，包括其在“…”更多视图菜单中的条目；若当前正停留在被隐藏的视图，客户端自动回落到聊天视图。Daybreak Sentinel 的 `事件 | 定时 | 日志` 视图不属于本插件。

## 6. 状态

```text
stateDir = dshHomePath('relentless-sword')
file     = relentless-sword-state.json
```

文档包含：

```text
sessions:
  orchestrated
  enabledTools
  disabledTools
toolPresets
updatedAt
```

旧的 `contexts` / `events` / `queues` 字段读取时忽略，不迁移。

## 7. 权限与失败

- 只写自己的状态目录；
- 不读 Daybreak Sentinel、预设管理器或其他插件状态；
- restriction 安装失败要显式记录；
- 面板读取的是 Host 实际快照，不伪造工具状态；
- 卸载时释放全部 restriction、监听器和 slot。

## 8. 测试

```powershell
cd relentless-sword
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

测试覆盖：

- 官方静态工具锁定；
- 自定义静态工具的 enable/disable 和 schema 稳定性；
- 扩展工具的 pre-execute 门禁；
- 工具组预设；
- legacy 状态字段被忽略；
- 卸载清理；
- 子代理/孙代理继承根会话开关，根会话切换与新建子代理时实时同步；
- 普通 fork/无 `parentSession` 不误继承；
- 与外部 `tools.restrict()` 掩码取交集，插件卸载或释放后外部掩码仍在；
- 子代理释放后的清理与同 id 再创建；
- 工具/预设视图；
- `session_tools_list` 与 UI 同范围；
- `session_tools_update` 批量校验、越界整批拒绝；
- 两个模型工具在模式关闭时不可见、不可调用。

## 9. 相关文档

- [插件开发规范](../architecture/elyh-plugin-spec.zh.md)
- [工具面与控制面板](../architecture/elyh-control-panel.zh.md)
- [ElyH 扩展能力架构](../architecture.md)
