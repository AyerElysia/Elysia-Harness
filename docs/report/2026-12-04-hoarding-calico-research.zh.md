# Hoarding-Calico 统一入站插件调研

> 状态：2026-12-04。调研完成，代码未实现；本文是 `@elysium/hoarding-calico` 的调研记录，插件契约见
> [`docs/plugins/hoarding-calico.zh.md`](../plugins/hoarding-calico.zh.md)。

## 1. 调研范围

已阅读：

- [`docs/architecture.md`](../architecture.md)
- [`docs/architecture/elyh-plugin-spec.zh.md`](../architecture/elyh-plugin-spec.zh.md)
- [`docs/architecture/elyh-daybreak-sentinel.zh.md`](../architecture/elyh-daybreak-sentinel.zh.md)
- [`docs/plugins/README.md`](../plugins/README.md)
- [`docs/plugins/hoarding-calico.zh.md`](../plugins/hoarding-calico.zh.md)
- [`docs/plugins/daybreak-sentinel.zh.md`](../plugins/daybreak-sentinel.zh.md)
- [`plugins/daybreak-sentinel/src/service.ts`](../../plugins/daybreak-sentinel/src/service.ts)、`types.ts`、`context-bus.ts`、`client/index.ts`
- [`dsh/docs/subsystems/credentials.zh.md`](../../dsh/docs/subsystems/credentials.zh.md)
- `plugins/_archive-elysium-v1/` 下的 `qq-napcat`、`kook-bot`、`feishu-app`

## 2. 当前状态

1. `@elysium/hoarding-calico` 目前只有规划文档，没有 `plugins/hoarding-calico/` 代码；当前 Web profile 只挂载
   `@elysium/relentless-sword`、`@elysium/daybreak-sentinel`、`@elysium/flawless-ego`。
2. Daybreak Sentinel 是现成的上下文事件 manager：
   - `registerContextKind(registration): () => void`
   - `publish(input): Promise<PublishReceipt>`
   - 类型定义见 [`plugins/daybreak-sentinel/src/types.ts`](../../plugins/daybreak-sentinel/src/types.ts#L162-L196)、[`plugins/daybreak-sentinel/src/types.ts`](../../plugins/daybreak-sentinel/src/types.ts#L268-L285)。
3. Daybreak Sentinel 的 `事件 | 定时 | 日志` 视图只对属于 ElyH 会话群组的会话显示，见
   [`plugins/daybreak-sentinel/src/client/index.ts`](../../plugins/daybreak-sentinel/src/client/index.ts#L150-L183)
   和 [`plugins/daybreak-sentinel/src/client/session-state.ts`](../../plugins/daybreak-sentinel/src/client/session-state.ts)。
4. Daybreak Sentinel 的 `publish()` 不读取订阅者的 `params` 回传给源插件；`params` 由每个会话的订阅记录保存。
   因此 managed 模式下源插件无法按订阅者做账号/会话过滤。当前只有 standalone 插件自己的订阅路由能做过滤。
5. Daybreak Sentinel 的 `publishDelivery` 是全局设置，默认 `direct`；`direct` 路径不经过队列 dedupe，
   active 事件会对运行中的 Agent `steer`。用户明确表示不强制 `queue`，允许用户自行配置；steer 不会增加轮次。
6. `maxQueueDepth` 目前只是 kind 注册字段，未看到入队裁剪实现；不能把它当作可靠背压。
7. 凭据必须使用 `CredentialKey`，两段都匹配 `^[a-z][a-z0-9-]*$`，见
   [`dsh/packages/credentials/credentials/src/index.ts`](../../dsh/packages/credentials/credentials/src/index.ts#L19-L76)。
   不能直接使用 QQ 号或含大写的平台 ID 作为 key。
8. 设置页有 `plugins.bundle.config`（插件详情页，按 bundle 包名 keyed）和 `settings.section`
   （Settings 一级页）两个真实 slot。建议只使用 `plugins.bundle.config`，不要双挂同一组件。

## 3. 旧实现盘点

| 旧插件 | 已有能力 | 主要缺口 |
|---|---|---|
| [`qq-napcat`](../../plugins/_archive-elysium-v1/qq-napcat/src/link.ts) | OneBot 反向/正向 WebSocket、私聊/群聊文字、回执、文本回复 | 无图片/附件、无二维码、无多账号、无 Daybreak Sentinel、无设置页 |
| [`kook-bot`](../../plugins/_archive-elysium-v1/kook-bot/src/gateway.ts) | Gateway HELLO/PING/PONG/RECONNECT/RESUME、文字/KMarkdown/图片、REST 发送 | 无统一订阅、无多账号、无设置页 |
| [`feishu-app`](../../plugins/_archive-elysium-v1/feishu-app/src/link.ts) | 飞书长连接、p2p/群文字、tenant token | 从 Elysium 的 `Data/feishu-sdk` 路径加载 SDK、无图片、无统一配置 |

三个旧插件都从 Elysium 的 TOML 配置读取账号；每平台最多一个账号；没有统一事件模型；
没有 standalone 订阅编辑器；没有二维码登录；没有 managed/standalone 双模式。

## 4. 用户已确认的产品方向

1. **回复工具**：该插件不仅入站，还要提供一个统一的回复工具；模型填渠道对象和回复内容后调用同一个工具回复。
2. **来源直接可见**：入站时直接在模型可见上下文里写明来源（渠道、账号、会话、消息 ID、发送者）。
3. **投递方式可配置**：不强制 `queue`；用户可自己配置 direct/queue。用户认为 steer 可插话且不会增加轮次。
4. **按推荐执行**：v1 支持文字 + 图片；每平台多账号；设置页使用 `plugins.bundle.config`。
5. **NapCat**：使用 SSH 服务器上 ElyH 之前使用的那个 NapCat。
6. **托管模式限制**：接受 Daybreak Sentinel 的会话群组限制；managed 订阅只在属于会话群组的会话中可见。

## 5. 建议的契约草图

### 5.1 事件

```text
hoarding-calico.feishu.message
hoarding-calico.kook.message
hoarding-calico.qq.message
```

- `activeByDefault: true`，但投递方式用户可选。
- `source: 'hoarding-calico'`；`origin` 带 `instance`（账号）、`channel`、`conversation`。
- `dedupeKey` 必须包含账号 + 会话 + 平台消息 ID。
- 入站 `content` 第一段文本直接写来源，例如：
  `[来源] 飞书 · 账号 feishu-work · 会话 feishu:chat:oc_xxx · 消息 om_xxx · 发送者 张三`
- managed 的 kind 不声明账号/会话订阅参数；过滤只在 standalone 订阅中做。

### 5.2 回复工具

建议一个统一工具（名称待定，候选 `channel_reply`）：

```text
channel_reply({
  target: {
    channel: 'feishu' | 'kook' | 'qq',
    account: '<账号 id>',
    conversation: '<平台会话 id>',
    messageId?: '<被回复消息 id>'
  },
  content: '<回复正文>'
})
```

- 入站上下文直接给出 `[回复对象]` JSON，模型原样填入 `target`。
- 每个平台实现 sender：飞书 IM 消息接口、KOOK direct/channel 消息接口、NapCat OneBot 发送接口。
- 工具只允许回复最近入站索引中存在的渠道对象；`messageId` 省略时使用该账号/会话最近一条入站消息，避免模型凭空指定收件人。
- 发送是外部写副作用，执行前应走 DSH approval/permission；发送失败与投递状态未知分开。
- 工具需要在插件挂载时注册、卸载时 dispose；是否作为全局工具由 Relentless-Sword 工具面控制。

### 5.2.1 回复工具审批

插件用 `tools/pre-execute` 对 `channel_reply` 返回 `{ kind: 'ask', reason, displayReason }`，由 DSH 的 approval service 弹出确认；其他工具调用 `next()` 委托。审批通过才进入 sender。当前 DSH 会话的 approval policy 可能是 `ask` 或 `never`；`never` 时发送会被拒绝，这是预期行为。没有 approval service、或调用没有 `agent` 时，pipeline 会 fail closed，不会偷偷放行。

### 5.2.2 三平台发送接口（旧实现可复用）

| 平台 | 发送方式 | 关键点 |
|---|---|---|
| 飞书 | `POST /open-apis/im/v1/messages/{message_id}/reply`，或 `POST /open-apis/im/v1/messages?receive_id_type=chat_id/open_id` | `msg_type=text`，`content=JSON.stringify({text})`；使用 tenant access token |
| KOOK | `POST /direct-message/create` 或 `POST /message/create` | body `target_id`、`content`、`type: 9`（KMarkdown）或 `1`（text），可选 `quote` |
| QQ/NapCat | OneBot `send_private_msg` / `send_group_msg` | message segments：可选 `reply` + `text`；`message_id` 用于引用 |

### 5.3 两种模式

```text
standalone（默认）
  本插件保存订阅 / pending / 去重 / 重试
  通过 sessionController.prompt 投递到目标 DSH 会话
  不注册 Daybreak Sentinel kind

managed（仅 daybreakSentinel 服务可用时显示开关）
  本插件只 registerKind + publish
  Daybreak Sentinel 保存订阅 / 队列 / 注入
  不本地投递
```

manager 消失时 managed 进入 paused，不自动切 standalone；恢复后重新注册 kind。
模式切换时如果还有 pending，拒绝切换，避免双投递。

### 5.4 状态与凭据

```text
stateDir = dshHomePath('hoarding-calico')
hoarding-calico-state.json
  version
  mode
  accounts（非机密元数据）
  subscriptions（仅 standalone）
  cursors
  pending
  dedupe
  recentConversations
```

账号 secret 放 `CredentialKey('hoarding-calico', '<platform>-<slug>')` 的 `GrantRecord.payload`；
状态文件只存 `secretConfigured` 布尔值，不存 secret。

## 6. 下一步调研：SSH 服务器 NapCat 实况（2026-12-04）

服务器 `spark-f3b0` 上已有 ElyH 使用的 NapCat：

- Docker 容器名 `napcat`，镜像 `docker.1ms.run/mlikiowa/napcat-docker:latest`，host 网络；
- 配置目录挂载 `/home/ayerelysia/napcat/config`；
- WebUI 监听 `*:6099`，`webui.json` 中有 token（不记录明文）；
- `onebot11_3427056465.json` 中现有 WebSocket 客户端：
  - `elysium` → `ws://127.0.0.1:8087`（Elysium Python adapter 当前监听该端口）；
  - `conscious-mind` → `ws://127.0.0.1:8097`（disabled）。
- 新增本插件时建议增加一个 WebSocket 客户端 `elyh-hoarding-calico` → `ws://127.0.0.1:8098`，
  由插件反向监听；或新增 NapCat WebSocket 服务器供插件正向连接。两种都要改 NapCat 的 OneBot 配置。
- 建议新增的 `websocketClients` 条目（token 与插件配置一致，不要写死）：

```json
{
  "name": "elyh-hoarding-calico",
  "enable": true,
  "url": "ws://127.0.0.1:8098",
  "reportSelfMessage": false,
  "messagePostFormat": "array",
  "token": "<hoarding-calico 反向监听 token>",
  "debug": false,
  "heartInterval": 30000,
  "reconnectInterval": 3000
}
```

- NapCat 绑定的 QQ 账号与 Elysium `napcat_adapter/config.toml` 的 `qq_id` 一致；插件测试连接时应校验 `self_id`。
- 2026-12-04 实测 WebUI API：
  - `POST /api/auth/login`（body `{hash: sha256(token + '.napcat')}`）返回 `data.Credential`；
  - `POST /api/QQLogin/GetQQLoginQrcode` 返回 `data.qrcode`（URL 字符串）；
  - `POST /api/QQLogin/CheckLoginStatus` 返回 `data.isLogin / isOffline / qrcodeurl / loginError`；
  - `POST /api/QQLogin/GetQQLoginInfo` 返回 `data.uid / uin / nick`；
  - 当前实例 `isLogin=false`、`loginError="二维码已过期，请刷新"`，说明需要重新扫码登录。
- NapCat 提供 OneBot 配置 API（需要登录后调用）：
  - `POST /api/OB11Config/GetConfig` 返回 `data` 为当前 onebot11 配置对象；
  - `POST /api/OB11Config/SetConfig`，body `{ "config": "<JSON 字符串>" }`。
  因此设置页可以在扫码登录后自动新增 `elyh-hoarding-calico` 的 WebSocket 客户端条目，普通用户不需要手动编辑 `/home/ayerelysia/napcat/config/onebot11_*.json`。
- 易用性补充：WebUI 地址/token 只用于二维码登录和一键接入，不是 QQ 入站的必填项。设置页应优先自动扫描本机常见 NapCat 路径下的 `webui.json` / `onebot11_*.json`；找不到时退回“手动连接已有 OneBot”，只有远程或探测失败才让用户填 WebUI 地址/token。

## 7. 剩余待调研

1. 三平台回复接口的精确错误码、限流和图片/文件回复边界。
2. NapCat WebUI 不同版本的二维码 API 差异。
3. `sessionController.prompt` 在 standalone 下的用户消息语义与 requestId 幂等边界。
4. 回复工具最终名称与参数形态（建议 `channel_reply` + `target` 对象）。

## 8. 风险

1. 只入站不闭环；现在已确认要补统一回复工具。
2. Daybreak Sentinel 订阅参数不能做源侧过滤，managed 多账号会混流。
3. `direct` 投递绕过 dedupe，平台重投可能重复；需要在插件侧保留去重。
4. 飞书 Node SDK 约 30MB unpacked，安装体积较大。
5. NapCat WebUI API 随版本变化，二维码实现要按实际版本核对。
6. pending 队列可能暂存消息正文，状态文件必须 0600 并位于 home 下。
