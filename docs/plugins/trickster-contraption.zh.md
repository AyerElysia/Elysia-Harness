# @trisetide/trickster-contraption

> 状态：**已实现，待真实 Ayla 联调**。MCP 注册、入站事件（managed/standalone）、
> 设置页与独立打包均已落地；单元测试与类型检查通过，端到端验收（E 组）待真实后端。
> 包与发布见 `dsh-trickster-contraption/docs/ayla-package.zh.md`、`docs/release.zh.md`。
> 开发约束见 [插件开发规范](../architecture/elyh-plugin-spec.zh.md)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 包名 | `@trisetide/trickster-contraption` |
| 插件 id | `elysia-trickster-contraption` |
| 目录 | `Elysium-Harness/trickster-contraption/`（git submodule） |
| 角色 | Tool Provider（MCP 桥）+ Event Source + UI |
| 管理插件 | `@elysium/daybreak-sentinel`（`managedBy = 'daybreakSentinel'`） |
| standalone | 是 |
| manage 开关 | 仅当 Daybreak-Sentinel 已挂载时出现 |
| 依赖服务 | `mcpManager`、`credentials`、`attachments` |
| 上游仓库 | `TriSeTide/dsh-trickster-contraption` |
| 安装方式 | npm 包，装进任意 DSH；平台子包自带可执行文件，**用户无需 Python** |

**为什么插件与 CLI 同仓**：`lib/index.js` 定位包根并以它为 `cwd` 启动随包附带的
`ayla` 可执行文件——CLI 是这个仓库的载荷，不是平级依赖。本仓库与 `hoarding-calico`
同构：`@deepseek-ai/*` 全部从 npm 解析，不 `link:` 任何 ElyH 检出。

## 2. 职责与非职责

### 职责

1. **注册 MCP server**：把包内的 `ayla mcp` 交给 `mcpManager`，模型看到
   `mcp__ayla__ayla_exec` / `mcp__ayla__ayla_read`。
2. **解析并守护可执行文件**：平台子包 → env → 源码兜底；启动前 `status --json` 探活。
3. **入站事件**：`ayla watch --json` → 规范化 → managed 交 Daybreak-Sentinel /
   standalone 自己投递。
4. **设置页**：后端地址、账号、密码、状态、模式开关；standalone 模式下
   配置目标会话与事件类型的订阅。
5. **出站**：模型用 `ayla_exec("text …")`，插件不另写 REST sender。

### 非职责

- 不实现 Ayla API 客户端（在 `ayla_cli/api/`）。
- 不渲染页面（`ayla_cli/render/`）；插件只透传文本与图片。
- 不管理工具可见性（Relentless-Sword）。
- 不管理预设（Flawless-Ego）。
- 不改 Ayla 后端；不做推流与 LiveKit 音频。

## 3. 包内结构

```text
trickster-contraption/
├── package.json          # @trisetide/trickster-contraption
├── cordis.patch.yml      # 一条 row：id elysia-trickster-contraption
├── src/                  # Host + Client 源码
│   ├── index.ts          # name / inject / managedBy / Config / apply
│   ├── service.ts        # 入站 / 模式 / 队列 / 设置 RPC
│   ├── binary.ts         # 可执行文件解析
│   ├── mcp.ts            # mcpManager 注册与探活
│   ├── inbound.ts        # NDJSON → 事件
│   ├── state.ts          # 状态文件
│   ├── constants.ts      # kind / 限额 / 工具名
│   └── client/           # 设置页
├── lib/                  # 构建产物
├── ayla_cli/             # Python 运行时
├── npm/                  # 平台子包
└── tests/
```

### cordis.patch.yml

```yaml
- insert:
    - id: elysia-trickster-contraption
      name: '@trisetide/trickster-contraption'
      config:
        stateDir: !!js dshHomePath('trickster-contraption')
```

账号密码**不进配置**，进 `ctx.credentials`。

## 4. 事件 / 触发器

### 4.1 kind

| kind | nameZh | 说明 | activeByDefault |
|---|---|---|---|
| `trickster-contraption.message` | Ayla 消息 | 私聊 / 群聊消息（文本、图片） | 是 |
| `trickster-contraption.notice` | Ayla 通知 | 好友申请、群邀请、入群申请、帖子回复 | 是 |

```ts
daybreakSentinel.registerContextKind({
  kind: 'trickster-contraption.message',
  nameZh: 'Ayla 消息',
  description: 'Ayla 私聊或群聊中的文字、图片消息；入站内容开头标明来源与回复对象。',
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
  sentAt: string
  text: string
  imageMediaIds: string[]
}
```

通知类：`{ noticeType, id, fromUserId?, conversationId?, title, createdAt }`。

### 4.3 数据源与 ack

`ayla watch --json` 输出 NDJSON；插件逐行解析。**只有投递成功（standalone）
或 publish 成功（managed）才 ack**；失败不 ack，由 CLI 重连后重放。
订阅事件同样带 `dedupeKey = ayla:<messageId>`。

## 5. 工具与 RPC

### 5.1 工具（经 MCP，非 ctx.tools.register）

| 模型看到的名称 | 参数 | 返回 |
|---|---|---|
| `mcp__ayla__ayla_exec` | `{command, timeout_ms?}` | Page 文本 + 图片 + structuredContent |
| `mcp__ayla__ayla_read` | `{}` | 同上（只读） |

工具由 `mcpManager` 在 server 连接后注入，插件**不维护工具开关**。
中文名按完整 id 注册：

```ts
relentlessSword.registerToolName('mcp__ayla__ayla_exec', 'Ayla 操作')
relentlessSword.registerToolName('mcp__ayla__ayla_read', '读取 Ayla 页面')
```

### 5.2 Client RPC

| 方法 | 作用 |
|---|---|
| `getConfig` | 读 baseUrl / username / mode（密码不回传） |
| `setConfig` | 写 baseUrl / username |
| `setSecret` | 密码写 `ctx.credentials` |
| `login` | 非交互登录，返回状态 |
| `getStatus` | CLI 版本 / 登录态 / MCP 状态 / 最近错误 |
| `setMode` | standalone ↔ managed（仅 manager 可用时） |

## 6. standalone / managed

| 管理插件 | 模式 | 开关 | 行为 |
|---|---|---|---|
| 不存在 | standalone | 不显示 | 自己订阅、排队、投递 |
| 不存在 | managed | 不显示 | 错误状态：不投递、报错、不降级 |
| 已挂载 | standalone | 显示（关） | 自己投递；设置页显示独立模式订阅 |
| 已挂载 | managed | 显示（开） | Daybreak-Sentinel 接管；设置页隐藏独立模式订阅 |

MCP 工具与模式无关，两种模式下都可用。

## 7. 状态与持久化

`<stateDir>/trickster-contraption-state.json`：

```json
{
  "version": 1,
  "mode": "standalone",
  "lastAckedEventId": "…",
  "pendingDeliveries": [],
  "health": { "cliReady": true, "loggedIn": true, "connected": true, "lastError": null }
}
```

不落盘：密码、CLI session、页面内容。

## 8. 权限、隐私、安全

- 密码只经 `ctx.credentials`，不回显/回传/记日志。
- 子进程设 `AYLA_CONFIG_DIR=<dsh home>/trickster-contraption`，与 `~/.ayla-cli` 隔离。
- 秘密键（`stream_key`/`rtmp_url`/`token` 等）由 CLI 的 `sanitize_secrets` 剔除。
- `ayla_exec` 不设白名单；破坏性命令由 CLI 的 `--yes` 把关。
- 图片经 `attachments` 准入，超限整条拒绝。

## 9. 生命周期、失败与恢复

| 场景 | 行为 |
|---|---|
| 挂载 | 解析二进制 → `status --json` 校验 → 注册 MCP → 起 `watch` |
| 无 `mcpManager` | 不挂载 |
| 二进制找不到 | **挂载失败**，报「Ayla CLI 未找到（已尝试 6 个位置）」 |
| 版本不符 | 挂载失败，报当前/所需版本 |
| MCP server 崩溃 | 由 mcp-manager 重连；工具暂不可见 |
| 登录失效 | `UNAUTHORIZED`，不自动重试密码 |
| watch 断开 | CLI 自行重连并输出 `resume`；插件不丢事件 |
| Daybreak-Sentinel 消失（managed） | paused，保留状态，报错，不降级 |
| 卸载 | 注销 MCP、停子进程、落盘状态、释放 effect |

## 10. 测试与验收

见 `dsh-trickster-contraption/docs/acceptance.zh.md`（A 组 Python、B 组 Host、
C 组 Client、D 组打包、E 组端到端）。本仓库必须有 `typecheck / test / build / bundle`
四个脚本，且 CI 全跑。

## 11. 边界与迁移

- 旧 `ayla-app`（20 个 REST 工具）已归档，工具面作废。
- 不复用旧凭据（路径不同，需重新登录）。
- 不改 Ayla 后端。
- 三个 CLI 前置：`watch --json` / 非交互 `login` / `status --json`。
- 中文名按 `mcp__ayla__*` 完整 id 注册。