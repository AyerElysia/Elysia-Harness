# @elysium/ayla-channel

> 状态：**设计定稿，待实现**。CLI 已存在（独立仓库 `Ayla-cli`），插件尚未实现。
> CLI 仓库与安装方式见 `Ayla-cli/docs/ayla-package.zh.md`。
> 开发约束见 [插件开发规范](../architecture/elyh-plugin-spec.zh.md)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 包名 | `@elysium/ayla-channel` |
| 插件 id | `elysia-ayla-channel` |
| 目录 | `plugins/ayla-channel/` |
| 角色 | Event Source + Tool Provider + 出站 Sender |
| 管理插件 | `@elysium/daybreak-sentinel`（`managedBy = 'daybreakSentinel'`） |
| standalone | 是 |
| manage 开关 | 仅当 Daybreak-Sentinel 已挂载时出现 |
| 依赖服务 | `attachments`、`credentials` |
| CLI 来源 | `vendor/ayla-cli`（git submodule，钉住 `Ayla-cli` 某个提交） |

**为什么插件在 ElyH、CLI 在独立仓库**：插件是 Cordis/TypeScript 包，构建依赖本仓库的
`dsh/`（`link:` 本地 workspace）；塞进纯 Python 的 CLI 仓库会让它只能在 ElyH 检出下
才编得动。而 CLI 是 pip 包，有自己的发布节奏，被 Ayla 与 ElyH 两边以 submodule 钉住。
两边靠 **submodule 指针 + 启动时的版本自检**对齐（§9）。

## 2. 职责与非职责

### 职责

1. **启动并守护 CLI**：`ayla mcp`（工具通道）与 `ayla watch --json`（入站通道）两个子进程。
2. **提供两个工具**：`ayla_exec`、`ayla_read`，直接转发给 `ayla mcp`。
3. **入站事件**：把 `ayla watch` 的 NDJSON 规范化成 ElyH 事件；
   managed 交给 Daybreak-Sentinel，standalone 自己排队投递。
4. **设置页**：后端地址、账号、密码，以及连接状态与登录态。
5. **出站**：DSH 的回复通过 `ayla_exec("text …")` 发出，不另写 REST sender。

### 非职责

- 不实现 Ayla API 客户端（在 CLI 里，只有一份）。
- 不渲染页面（CLI 的 `render/` 负责）。插件只透传文本与图片附件。
- 不管理工具可见性（Relentless-Sword 的 `tools.restrict()` 负责）。
- 不管理预设（Flawless-Ego）。
- 不改 Ayla 后端。
- 不内置推流 / LiveKit：`l start` 只改直播状态，语音房只做文本与成员。

## 3. 包内结构

```text
plugins/ayla-channel/
├── package.json          # @elysium/ayla-channel，dsh.bundle.patch → cordis.patch.yml
├── cordis.patch.yml      # 一条 row：id elysia-ayla-channel
├── tsconfig.json
├── src/
│   ├── index.ts          # name / inject / managedBy / Config / apply
│   ├── service.ts        # 子进程管理、事件规范化、队列、投递
│   ├── cli-process.ts    # spawn / ready / restart / stderr 采集
│   ├── inbound.ts        # NDJSON → EventEnvelope
│   ├── state.ts          # ayla-state.json 读写
│   ├── tools.ts          # ayla_exec / ayla_read 注册与中文名
│   └── client/           # 设置页（baseUrl / 账号 / 密码 / 状态）
└── tests/
```

### cordis.patch.yml

```yaml
# Ayla channel: one bundle row owns the Host service, the two CLI tools,
# and the settings page. The CLI process is spawned by the Host.
- insert:
    - id: elysia-ayla-channel
      name: '@elysium/ayla-channel'
      config:
        stateDir: !!js dshHomePath('ayla-channel')
        cliBin: ''          # 空 = 自动探测（见 §9）
```

配置里**只有路径与限额**，没有账号密码——密码进 `ctx.credentials`。

## 4. 事件 / 触发器

### 4.1 kind

| kind | nameZh | 说明 | activeByDefault |
|---|---|---|---|
| `ayla.message` | Ayla 消息 | 私聊 / 群聊消息（文本、图片） | 是 |
| `ayla.notice` | Ayla 通知 | 好友申请、群邀请、入群申请、帖子回复 | 是 |

注册形状（与 Hoarding-Calico 同款）：

```ts
daybreakSentinel.registerContextKind({
  kind: 'ayla.message',
  nameZh: 'Ayla 消息',
  description: '来自 Ayla 的私聊或群聊消息',
  activeByDefault: true,
  ttlMs: 10 * 60_000,
  maxBytes: 256 * 1024,
  maxQueueDepth: 64,
})
```

### 4.2 payload

```ts
{
  conversationType: 'private' | 'group'
  conversationId: string
  messageId: string
  senderId: string
  senderName: string
  sentAt: string            // ISO
  text: string
  images: { mediaId, mimeType }[]   // 已准入的图片
}
```

通知类：`{ noticeType, id, fromUserId?, conversationId?, title, createdAt }`。

### 4.3 发布

```ts
await daybreakSentinel.publish({
  kind: 'ayla.message',
  source: 'ayla',
  summary,                      // 一行人类可读摘要
  content,                      // 文本 + 图片 ContentBlock
  dedupeKey: `ayla:${messageId}`,
  origin: { plugin: 'ayla-channel', channel: 'ayla', conversation: conversationId },
})
```

**ack 时机**：只有 `publish` 成功后才向 CLI 确认该事件已消费（standalone 下是投递成功）。
失败不 ack，让 CLI 在 `resume` 时重放。

## 5. 工具与 RPC

### 5.1 工具（两个，与 CLI 的 MCP 面一一对应）

| 工具 | 中文名 | 参数 | 返回 |
|---|---|---|---|
| `ayla_exec` | Ayla 操作 | `{ command: string, timeout_ms?: 100..60000 }` | Page 文本 + 图片附件 + `structuredContent` |
| `ayla_read` | 读取 Ayla 页面 | `{}` | 同上（只读） |

注册方式（符合规范：挂载即注册，卸载即释放，无私有开关）：

```ts
ctx.effect(() => ctx.tools.register(defineAylaExecTool(service)), 'ayla-channel: ayla_exec')
ctx.effect(() => ctx.tools.register(defineAylaReadTool(service)), 'ayla-channel: ayla_read')
```

中文名交给工具面：

```ts
ctx.inject(['relentlessSword'], scope => {
  scope.effect(() => relentlessSword.registerToolName('ayla_exec', 'Ayla 操作'), 'ayla-channel: exec name')
  scope.effect(() => relentlessSword.registerToolName('ayla_read', '读取 Ayla 页面'), 'ayla-channel: read name')
})
```

**不新增其它工具**：导航、发消息、发弹幕都是 `ayla_exec` 的命令，不是工具。
工具面越窄，模型越不会被 schema 淹没。

### 5.2 Client RPC

| 方法 | 作用 |
|---|---|
| `ayla.getConfig` | 读出 baseUrl / username（密码不回传） |
| `ayla.setConfig` | 写 baseUrl / username；密码走 `ayla.setSecret` |
| `ayla.setSecret` | 把密码写入 `ctx.credentials`（secret ref `AYLA_PASSWORD`） |
| `ayla.login` | 用当前配置非交互登录，返回状态 |
| `ayla.getStatus` | 登录态 / 连接态 / 未读 / CLI 版本 / 子进程状态 |
| `ayla.setMode` | standalone ↔ managed（仅在 manager 可用时允许） |

## 6. standalone / managed

| 管理插件 | 当前模式 | 开关 | 行为 |
|---|---|---|---|
| 不存在 | standalone | 不显示 | 插件自己订阅、排队、投递 |
| 不存在 | managed | 不显示 | **错误状态**：不投递，报错，不自动降级 |
| 已挂载 | standalone | 显示（关） | 插件自己投递 |
| 已挂载 | managed | 显示（开） | Daybreak-Sentinel 接管订阅、队列、注入 |

默认 **standalone**。Daybreak-Sentinel 出现不自动切 managed；Daybreak-Sentinel 消失不自动切回。

**standalone 投递**：用 session-controller 把事件投进目标会话（与 Hoarding-Calico 同款），
带自己的 pending 队列与批次窗口；投递成功才 ack。

**managed**：只注册 kind 与 publish；队列、注入、会话选择都由 Daybreak-Sentinel 负责。

## 7. 状态与持久化

`<stateDir>/ayla-state.json`：

```json
{
  "version": 1,
  "mode": "standalone",
  "lastAckedEventId": "…",
  "subscription": { "kinds": ["ayla.message", "ayla.notice"] },
  "pendingDeliveries": [],
  "health": { "cliReady": true, "loggedIn": true, "connected": true, "lastError": null }
}
```

**不落盘**：密码（在 `ctx.credentials`）、CLI 的 session 文件（在插件专属
`AYLA_CONFIG_DIR`，见 §8）、页面内容（内存）。

## 8. 权限、隐私、安全

- **密码**：只经 `ctx.credentials`；设置页提交后立刻写入，不回显。日志里永不出现。
- **配置目录隔离**：插件给子进程设 `AYLA_CONFIG_DIR=<dsh home>/ayla-channel`，
  与人的 `~/.ayla-cli` 分开。否则人在终端 `ayla logout` 会让 DSH 里的连接莫名失效。
- **可执行文件解析**：按 `cliBin` → `AYLA_BIN` → `<ElyH>/vendor/ayla-cli/.venv` →
  `PATH` 的顺序找；全不命中原样报「Ayla CLI 未安装」，不起空进程。
  找不到时**不自动 pip install**——那会把网络与磁盘写操作混进挂载流程。
- **秘密过滤**：CLI 已经对 `stream_key`/`rtmp_url`/`token` 做递归剔除，插件照原样透传，
  不额外解析页面内容。
- **命令面**：`ayla_exec` 不设白名单——它等价于「人在这里敲命令」。破坏性命令
  （`p delete --yes`、`g delete --yes`、`v delete`、`me privacy`）由 CLI 自身要求
  `--yes` 或表单确认。
- **附件**：图片经 `attachments` 准入；超过单图/单条上限整条不投递，不截断。

## 9. 生命周期、失败与恢复

| 场景 | 行为 |
|---|---|
| 挂载 | 解析 CLI 可执行文件 → `ayla status --json` 校验版本 → 起 `ayla mcp` 与 `ayla watch --json`；等就绪后再注册工具（服务挂载是异步的，用 `ctx.inject` + `await ready`，不要一次性 `ctx.get` 后 return） |
| CLI 版本不符 | `requiredCliVersion` 不满足 → 挂载失败，报当前版本与所需版本；不降级、不尝试兼容 |
| 子进程崩溃 | 指数退避重启（1s→60s，带抖动）；期间工具调用返回 `CLI_UNAVAILABLE`，不排队假装成功 |
| 连续崩溃 5 次 | 进入 failed，停止重启，设置页显示原因 |
| 登录失效 | `ayla status` 报 `UNAUTHORIZED`；不自动重试密码，等用户改设置 |
| WS 断开 | CLI 自己 resume；插件把 `health.connected=false` 显示出来，不丢事件 |
| 事件过大 | 拒绝并按 `maxBytes` 报错，不截断 |
| Daybreak-Sentinel 消失（managed） | 进入 paused，保留状态，报错；不自动降级 |
| 卸载 | 停两个子进程、清心跳、落盘 state、释放所有 `ctx.effect` |

## 10. 测试与验收

**CLI 侧（pytest）**
- 现有 `tests/` 全绿；
- 新增：`ayla watch --json` 的 NDJSON 形状与重连 resume；
- 新增：`ayla login --password-stdin` 不读 TTY、失败退出码非 0；
- 新增：`ayla status --json` 字段契约。

**插件侧（vitest）**
- `inbound`：NDJSON 行 → EventEnvelope，字段齐全、非法行丢弃并计数；
- 模式判定：四种状态各一条；
- 队列：publish 失败不 ack、重放不重复投递（dedupeKey）；
- 设置 RPC：密码不回传、写入 credentials；
- 子进程：崩溃退避、连续失败进入 failed；
- 卸载：两个子进程都退出，无残留定时器。

**联调验收**
- 装好插件 → 设置页填地址/账号/密码 → 状态变「已连接」；
- 终端 `ayla` 与 DSH 插件**同时在线**，互不影响（配置目录隔离）；
- 别人给爱莉发消息 → 事件面板出现 `Ayla 消息`，订阅的会话收到；
- 她对会话说「发一句 你好」→ 走 `ayla_exec` → 对方在 Ayla 里收到。

## 11. 边界与迁移

- **不迁移旧数据**：`ayla-app` 已归档到 `plugins/_archive-elysium-v1/ayla-app`，
  其 REST 工具面（20 个）作废。新的工具面只有两个。
- **不复用旧凭据**：旧插件把 refresh token 存在 `$DSH_HOME/ayla-app/refresh.json`；
  新插件用 CLI 的 session，路径不同，需重新登录一次。
- **不需要改 Ayla 后端**：CLI 走既有 REST + WS；入站仍是 elysia_bridge 通道。
- **CLI 必须先补三个入口**（`watch` / 非交互 `login` / `status --json`），
  否则插件无法工作——这是本包唯一的硬前置。
- **submodule 先落地**：本插件依赖 `vendor/ayla-cli` 存在。指针未初始化时
  （`git submodule update --init` 未跑）插件应报「CLI 未安装」而不是崩在 import 阶段。
