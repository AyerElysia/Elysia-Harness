# ElyH 插件文档索引

> 状态：2026-12-21。每个 ElyH 插件一份独立文档；开发约束见
> [插件开发规范](../architecture/elyh-plugin-spec.zh.md)。
>
> 本文解决两个问题：
> 1. 每个插件负责什么、暴露什么、状态放在哪里；
> 2. 需要 standalone 的插件，什么时候出现 manage 开关，开关前后由谁负责。

## 1. 插件总表

| 插件 | 包名 | 当前状态 | 角色 | 管理插件 | 支持 standalone |
|---|---|---|---|---|---|
| [Relentless-Sword](relentless-sword.zh.md) | `@trisetide/relentless-sword` | 当前启用 | 工具面 / 门禁 / 工具面板 / 会话工具查看与修改 | 无 | 否 |
| [Daybreak-Sentinel](daybreak-sentinel.zh.md) | `@trisetide/daybreak-sentinel` | 当前启用 | 事件面板 / 订阅 / 队列 / 时间引擎 / 自定义事件 / 会话工具 / 会话群组与看板 | 自身是 manager | 作为 manager 独立可用 |
| [Flawless-Ego](flawless-ego.zh.md) | `@trisetide/flawless-ego` | 当前启用 | 预设管理 | 无 | 否 |
| [Hoarding-Calico](hoarding-calico.zh.md) | `@trisetide/hoarding-calico` | 已实现（本地验收通过；真实连接不要求） | QQ / KOOK / 飞书入站 + 统一回复工具 | Daybreak-Sentinel | 是 |
| [Trickster-Contraption](trickster-contraption.zh.md) | `@trisetide/trickster-contraption` | 已实现（待真实 Ayla 联调） | Ayla CLI 接入：两个 MCP 工具 + 入站事件 + 设置页 + 独立二进制 | Daybreak-Sentinel | 是 |
| [Vicissitude-Plume](vicissitude-plume.zh.md) | `@trisetide/vicissitude-plume` | 已实现（自动化测试/构建通过；真实 GUI 未验收；已加入 Web profile bundles） | 通用多仓库 LLM Wiki：顶部会话选库、Git+Markdown 原文、5 个模型工具、侧栏只读浏览页 | 无 | 不适用 |
| [Bodhi-Eye](bodhi-eye.zh.md) | `@trisetide/bodhi-eye` | 已实现（v0.1.0；typecheck/12 项测试/build 通过；独立仓库已推送；尚未加入 profile 与发布） | Elysium/Bodhi-Eye（善法之瞳）：只读会话记忆——分页目录+每页摘要、按轮按页读、按页搜索、授权列会话 `session_memory_list`（已入群组：自己+群内；否则 cwd 内）、压缩后会话语录系统提示 | 无 | 不适用 |
| [Session-Communication](session-communication.zh.md) | 已合并 | 已合并进 Daybreak-Sentinel | session 工具 + turn 订阅 + 会话创建 | 不适用 | 否 |
| [Event-Scripts](event-scripts.zh.md) | 已合并 | 已合并进 Daybreak-Sentinel | Agent 自定义事件脚本 / 触发条件 | 不适用 | 否 |

这些插件各自是独立仓库，并以 git submodule 挂在父仓库根目录；包名统一使用 `@trisetide/<name>`，版本、依赖锁、`lib/` 构建产物和 npm 发布都在插件仓库内维护。`vicissitude-plume` 已实现 Host + Client，并加入 Web profile 的依赖与 `dsh.profile.bundles`（DSH 重载/重启后生效）。

**Elysium/Bodhi-Eye（善法之瞳）** 的需求与设计见[需求文档](../architecture/bodhi-eye/REQUIREMENTS.zh.md)，插件文档见 [bodhi-eye.zh.md](bodhi-eye.zh.md)。包名 `@trisetide/bodhi-eye`，插件 id `bodhi-eye`，目录为独立 git 子模块 `bodhi-eye/`（仓库 `TriSeTide/dsh-bodhi-eye`）。它是 Host-only 普通工具插件，不依赖 `vicissitude-plume` 或编排插件；没有 `daybreak-sentinel` 时按 cwd 独立工作；已加入 ElyH 会话群组时群组是独占的跨会话边界（只可读自己与同群组），未入群组时按 cwd。其列会话工具名为 `session_memory_list`，避免与 `daybreak-sentinel` 的 `session_list` 重名。

Vicissitude-Plume 的会话选库在顶部：空白新会话的 `conversation.hero.options`（order 35）与已有会话的 `conversation.session.header.utilities`（order 85），不注册 `conversation.input.left`；只读 Wiki 浏览是左侧栏 main panel（`sidebar.panellist` + `main`，同 id `vicissitude-plume-browser`，sidebar order 32），Settings 只保留“Wiki 记忆”。插件不保存固定 Git 提交身份，提交使用仓库自身 Git 配置，push 使用所选凭据。

状态“已实现”表示代码、测试与构建位于插件子模块内；“当前启用”还需该 profile 已挂载并在运行的 DSH 中加载。Vicissitude-Plume 是通用 DSH 插件，不接入三层事件模型，不依赖 Daybreak-Sentinel。
Event-Scripts 不再安装为独立包。

Hoarding-Calico v1 子文档：[需求文档](hoarding-calico-requirements.zh.md)、[开发文档](hoarding-calico-development.zh.md)、[验收文档](hoarding-calico-acceptance.zh.md)。

## 2. 三层事件模型

```text
第一层：独立外部插件事件
  Hoarding-Calico / Trickster-Contraption
  → 多会话订阅

第二层：Daybreak Sentinel 自定义事件
  模板 / 脚本 / 内部和外部触发
  → 多会话订阅

第三层：Daybreak Sentinel 时间事件
  timer / timer preset / absence
  → 注入 owner 会话
  → 不订阅
```

Daybreak Sentinel 自己同时承载第二层和第三层，并承载会话通信、会话创建和
会话群组。`session_create` 与人类新建会话一样选择预设、工作区、标题和宿主支持的模型配置，
但只能在当前会话群组内创建。Hoarding-Calico、Trickster-Contraption 是仅有的独立外部源插件。

Trickster-Contraption 与 Hoarding-Calico 的区别：它不自带 API 客户端，而是把
`dsh-trickster-contraption` 仓库里的 `ayla_cli mcp` 注册给宿主的 `mcpManager`
（模型看到 `mcp__ayla__ayla_exec` / `mcp__ayla__ayla_read`）。插件与 CLI **在同一个仓库**，
因此不存在版本错配；入站事件需要 CLI 先补 `ayla watch --json`。

## 3. 视图顺序

```text
工具 | 预设 | 事件 | 定时 | 日志
```

工具编辑模式关闭时：

```text
事件 | 定时 | 日志
```

`定时` 是独立视图，不并入 `事件`。

## 4. manage 开关规则

### 2.1 基本规则

```text
只有“支持 standalone 的插件”才可能有 manage 开关。
只有对应的管理插件已经挂载时，才显示这个开关。
没有管理插件时：强制 standalone，不显示开关。
```

manage 开关只负责选择：

```text
standalone：插件自己保存订阅、排队、注入
managed：管理插件保存订阅、排队、注入，源插件只负责触发和发布
```

它不负责：

- 启动/停止源插件；
- 改变事件协议；
- 在两种模式之间自动迁移订阅；
- 自动 fallback。

### 2.2 四种状态

| 管理插件 | 当前模式 | 开关 | 行为 |
|---|---|---|---|
| 不存在 | standalone | 不显示 | 插件独立运行 |
| 不存在 | managed | 不显示 | **错误状态**：不投递，不自动降级 |
| 已挂载 | standalone | 显示（关） | 插件独立运行 |
| 已挂载 | managed | 显示（开） | 管理插件接管订阅、队列、注入 |

默认模式是 **standalone**。
即使管理插件存在，也不会因为检测到它就自动接管；必须显式打开 manage。

### 2.3 管理插件消失

```text
managed + manager unmount
  → 不自动切 standalone
  → 源插件进入 unavailable / paused
  → 保留自己的事件定义和状态
  → 明确报错，等待 manager 回来，或由用户手动切 standalone
```

禁止：

```text
管理插件消失 → 偷偷自己接管
管理插件回来 → 偷偷把 standalone 改成 managed
```

这两种都会造成重复投递或订阅丢失。

### 2.4 开关的可见性

开关由**源插件的 Client** 渲染，但它必须从 Host 得到：

```text
managerAvailable: boolean
mode: 'standalone' | 'managed'
```

Client 不能靠“包是否安装”猜测 manager 是否运行。
只有管理服务实际可用时，开关才出现。

## 5. 当前谁管理谁

```text
Relentless-Sword
  管理工具面；不管理事件源。
  没有 manage 开关。

Flawless-Ego
  管理预设；不管理事件源。
  没有 manage 开关。

Daybreak-Sentinel
  管理上下文事件的订阅、队列和注入。
  自己承载时间引擎、自定义事件引擎、会话工具、会话创建和会话群组。
  是所有支持 standalone 的外部事件源的对应 manager。
  它自身不显示 manage 开关。

Hoarding-Calico / Trickster-Contraption
  manager = Daybreak-Sentinel
  standalone = 自己的入站订阅与投递
```

Session-Communication 和 Event-Scripts 已合并进 Daybreak-Sentinel，不再是独立包。
完整的会话群组模型见 [ElyH 会话群组](../architecture/elyh-session-groups.zh.md)，看板契约见 [ElyH 会话群组看板](../architecture/elyh-session-group-board.zh.md)。

## 6. 每插件文档模板

新增插件必须提供以下章节：

```text
1. 身份与状态
2. 职责与非职责
3. 包内结构
4. 事件 / 触发器
5. 工具与 RPC
6. standalone / managed
7. 状态与持久化
8. 权限、隐私、安全
9. 生命周期、失败与恢复
10. 测试与验收
11. 边界与迁移
```

文档中的“当前状态”必须是实际状态：
- 当前启用
- 规划
- 归档
- 已移除

不能把未实现的事件、工具或 UI 写成已经可用。

## 7. 文档与代码的一致性

- 插件 README 可以保留包级快速说明；架构文档和本目录以本索引为准。
- 事件 kind、工具名、RPC 名、状态目录必须与代码一致。
- 改变 manage 开关、manager 服务名或 standalone 行为时，必须同时更新：
  - 本索引；
  - 插件文档；
  - `elyh-plugin-spec.zh.md`；
  - 相关架构图或数据流（如果有）。
