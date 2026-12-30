# Hoarding-Calico 开发文档

> 状态：2026-12-04，v1 设计基线；代码已实现，本地 typecheck/test/build/bundle 与设置页渲染通过；真实平台连接按用户决定不纳入本轮验收。
> 关联文档：[需求文档](hoarding-calico-requirements.zh.md)、[插件契约](hoarding-calico.zh.md)、[调研报告](../report/2026-12-04-hoarding-calico-research.zh.md)、[验收文档](hoarding-calico-acceptance.zh.md)。

## 1. 目标与原则

`@elysium/hoarding-calico` 是一个 Host + Client 同包的 ElyH 插件，负责：

- 三个平台连接与入站归一化；
- managed / standalone 双模式；
- 统一回复工具；
- 设置页、账号凭据、NapCat 二维码与一键接入。

实现原则：

- 不修改 `dsh/dsh-0.4.0-rc.1/`；
- 一个插件一个包，一个 bundle row；
- 所有注册、socket、timer、listener、slot 都通过 `ctx.effect()` 或 `ctx.on()` 管理，卸载可清理；
- 状态在 `dshHomePath('hoarding-calico')`，secret 在 `ctx.credentials`；
- Client 只通过 Connection RPC 访问 Host，不读状态文件，不轮询；
- 外部消息是不可信输入，只准入文字和已验证图片。

## 2. 总体架构

```text
┌──────────────────────────── Host ────────────────────────────┐
│  HoardingCalico service (ctx.hoardingCalico)                            │
│                                                              │
│  AccountRuntime[feishu-1] ─┐                                 │
│  AccountRuntime[kook-1]  ─┼→ InboundPipeline → ModeDispatcher │
│  AccountRuntime[qq-1]    ─┘        │                         │
│                                     ├─ managed → Daybreak Sentinel │
│                                     └─ standalone → 订阅队列  │
│                                                              │
│  ReplyTool channel_reply → ReplyRouter → platform senders     │
│  state.ts / credentials.ts / discovery.ts / qq-webui.ts      │
└──────────────────────────────────────────────────────────────┘
              ▲ Connection RPC / Remote
┌─────────────┴────────────── Client ──────────────────────────┐
│ settings.section page（Settings → 消息入站）              │
│ 订阅 | 概览 | 飞书 | KOOK | QQ | 配置教程                  │
└──────────────────────────────────────────────────────────────┘
```

## 3. 包布局

```text
hoarding-calico/
  package.json
  cordis.patch.yml
  tsconfig.json
  tsconfig.host.json
  tsconfig.client.json
  tsdown.config.ts
  README.md
  src/
    index.ts                 name / inject / Config / apply / managedBy
    service.ts               HoardingCalico service + Remote API
    types.ts                 共享类型（无运行时）
    errors.ts                HoardingCalicoError / fail
    state.ts                 状态文件读写、校验、迁移
    credentials.ts           CredentialKey 读写
    inbound.ts               归一化、来源格式化、去重、附件准入
    routing.ts               standalone 订阅匹配
    delivery.ts              pending、批处理、prompt 投递
    reply.ts                 channel_reply 工具定义与 target 校验
    discovery.ts             本机 NapCat 自动发现
    platforms/
      feishu.ts              长连接、事件、图片、sender
      kook.ts                Gateway、REST、sender
      qq.ts                  OneBot WS、sender
      qq-webui.ts            WebUI auth/QR/OB11Config
    client/
      index.ts               settings.section 注册（Settings → 消息入站）
      api.ts                 RPC 适配
      HoardingCalicoPage.tsx      设置页
      sections/...           各 tab
      locales.ts
      *.module.css
  tests/
    host.spec.ts
    state.spec.ts
    inbound.spec.ts
    managed.spec.ts
    standalone.spec.ts
    reply.spec.ts
    platforms/
      feishu.spec.ts
      kook.spec.ts
      qq.spec.ts
      qq-webui.spec.ts
    client/
      page.spec.tsx
      api.spec.ts
```

## 4. Host 服务生命周期

`src/index.ts`：

```ts
export const name = 'hoarding-calico'
export const inject = ['attachments', 'credentials']
export const managedBy = 'daybreakSentinel'

export interface Config {
  stateDir: string
  batchMs?: number
  maxWaitMs?: number
  maxPending?: number
  maxRecentInbound?: number
  replyApproval?: boolean
}

export async function apply(ctx: Context, config: Config): Promise<void> {
  const service = new HoardingCalico(ctx, resolveConfig(config))
  registerReplyTool(ctx, service)
  registerToolNames(ctx)
  registerSettingsPage(ctx, service)
  await service.ready
}
```

- `managedBy` 是规范要求，Host 快照同时返回 `managerAvailable/mode/status`。
- `attachments`、`credentials` 是硬依赖；缺失则插件不挂载，避免半可用状态。
- `daybreakSentinel`、`sessionController`、`sessionQuery`、`relentlessSword` 通过 `ctx.inject` 动态获取，不能放进静态 `inject`。
- `apply` 不阻塞等待 Daybreak Sentinel；服务 ready 后账号 runner 才启动。

`service.ts` 主要字段：

```ts
class HoardingCalico extends Service {
  readonly ready: Promise<void>
  private readonly state: StateStore
  private readonly credentials: CredentialStore
  private readonly runtimes = new Map<string, AccountRuntime>()
  private readonly pending = new PendingQueue()
  private manager?: DaybreakSentinelPort
  private managerStatus: 'missing' | 'starting' | 'ready'
  private mode: 'standalone' | 'managed'
}
```

## 5. 数据模型

`src/types.ts`：

```ts
type Channel = 'feishu' | 'kook' | 'qq'

interface ChannelAccount {
  id: string                    // feishu-work / kook-main / qq-main
  channel: Channel
  name: string
  enabled: boolean
  config: FeishuConfig | KookConfig | QqConfig
  createdAt: string
  updatedAt: string
}

interface FeishuConfig {
  appId: string
  apiBaseUrl: string            // https://open.feishu.cn
}

interface KookConfig {
  apiBaseUrl: string            // https://www.kookapp.cn/api/v3
  useKMarkdown: boolean
  replyWithQuote: boolean
}

interface QqConfig {
  mode: 'reverse' | 'direct'
  host: string
  port: number
  selfId?: string
  webuiUrl?: string
}

interface StandaloneSubscription {
  id: string
  name?: string
  channel: Channel
  accountId: string | '*'
  scope: 'all' | 'private' | 'group' | 'specific'
  conversationIds: string[]
  sessionId: string
  enabled: boolean
}

interface InboundRecord {
  id: string
  accountId: string
  channel: Channel
  conversation: Conversation
  message: MessageMeta
  text: string
  attachments: AttachmentSource[]
  receivedAt: number
  expiresAt: number
}

interface Conversation {
  id: string
  type: 'private' | 'group'
  title?: string
}

interface MessageMeta {
  id: string
  senderId: string
  senderName: string
  createdAt: number
  replyTo?: string
  mentions?: { id: string; name?: string }[]
}

interface DeliveryRecord {
  id: string
  inboundId: string
  subscriptionId: string
  sessionId: string
  mode: 'standalone'
  attempts: number
  nextAttemptAt: number
  lastError?: string
}
```

`HoardingCalicoSnapshot`：

```ts
interface HoardingCalicoSnapshot {
  mode: 'standalone' | 'managed'
  managerAvailable: boolean
  managerStatus: 'missing' | 'starting' | 'ready'
  gateDelivery?: 'direct' | 'queue'
  accounts: AccountView[]
  subscriptions: StandaloneSubscription[]
  statuses: Record<string, AccountStatus>
  backlog: { pending: number; deliveries: number }
  recentConversations: RecentConversation[]
  lastError?: string
}
```

`AccountView` 只包含非机密字段和 `hasSecret`。

## 6. 状态文件

位置：

```ts
stateDir = config.stateDir // cordis patch: dshHomePath('hoarding-calico')
file = join(stateDir, 'hoarding-calico-state.json')
```

文档：

```json
{
  "version": 1,
  "mode": "standalone",
  "accounts": [],
  "subscriptions": [],
  "cursors": {},
  "pending": [],
  "deliveries": [],
  "dedupe": {},
  "recentInbound": [],
  "recentConversations": [],
  "lastErrors": {}
}
```

要求：

- 原子写：临时文件 + rename；
- 文件 mode 0600，目录 0700；
- 写入串行化；
- 上限：pending 200、deliveries 500、dedupe 2000、recentInbound 500；
- 启动时清理过期 dedupe/pending/recentInbound；
- 不存 secret；
- 版本不匹配时明确报错，不做静默降级。

## 7. 凭据

`src/credentials.ts`：

```ts
const key = credentialKey('hoarding-calico', account.id)
// GrantRecord.payload
interface HoardingCalicoSecretPayload {
  appSecret?: string       // feishu
  botToken?: string        // kook
  accessToken?: string     // qq onebot
  webuiToken?: string      // qq webui
}
```

- 读：`readRecord(key)`，校验 `kind === 'grant'`，payload 必须 JSON 对象；
- 写：`modifyRecord(key, () => ({ kind: 'grant', payload }))`；
- 删：`deleteRecord(key)`；
- 状态：`describeRecord(key)` 只用于 `hasSecret`；
- 监听 `credentials/record-updated` 时重新同步账号 runner；
- 账号 id 必须匹配 `^[a-z][a-z0-9-]*$`；由用户可读名称生成 slug，冲突加 `-2`。

## 8. 平台适配器

### 8.1 飞书

依赖 `@larksuiteoapi/node-sdk`，使用 `WSClient` + `EventDispatcher` 长连接。

启动：

- 校验 `appId`、`appSecret`；
- `await client.identity()` 获取 bot open_id（用于忽略自己消息、mention 判断）；
- 创建 `WSClient({ appId, appSecret, domain: apiBaseUrl, loggerLevel: warn, autoReconnect: true })`；
- `eventDispatcher.register({ 'im.message.receive_v1': handler })`；
- handler 只做“解析 + 入队”，不阻塞长连接；失败记录日志。

入站：

- `message_type === 'text'`：解析 `content` JSON 的 `text`；
- `message_type === 'image'`：解析 `image_key`，通过 `GET /open-apis/im/v1/messages/{message_id}/resources/{image_key}?type=image` 下载，校验大小/类型后准入；
- `chat_type === 'p2p'` → `feishu:private:<open_id>`；`group` → `feishu:chat:<chat_id>`；
- `sender.sender_type === 'app'` 或 open_id === bot open_id 时忽略；
- `mentions` 保留元数据，判断是否 @ 到 bot。

发送：

- 有 `messageId`：`POST /open-apis/im/v1/messages/{messageId}/reply`；
- 无 `messageId`：按 conversation 解析 chat/open_id，`POST /open-apis/im/v1/messages?receive_id_type=...`；
- `msg_type: 'text'`，`content: JSON.stringify({ text })`；
- 使用 tenant access token 缓存（过期前 5 分钟刷新）。

### 8.2 KOOK

复用旧 `gateway.ts` / `client.ts` 的协议逻辑，去掉旧 `outboundText` 依赖。

连接：

- `GET /gateway/index?compress=0` 获取 `url`；
- WebSocket 连接后等待 `HELLO (1)`，每 30s 发 `PING (2)`，`PONG (3)` 更新心跳；
- `RECONNECT (5)` 后重新获取 gateway；
- `RESUME (4)` 使用 `sn` + `session_id`；
- 事件 `sn` 持久化到 state `cursors.kook[accountId]`。

入站：

- 事件类型 1 文字、2 图片、9 KMarkdown、255 系统消息（忽略）；
- `author.bot` 忽略；
- `extra.type` 判断私聊 `PERSON` / 群聊 `GROUP`；
- 图片 URL 必须 https，下载后准入；
- 会话 id：`kook:direct:<user_id>` / `kook:channel:<channel_id>`。

发送：

- `POST /direct-message/create` 或 `/message/create`；
- body `{ target_id, content, type: useKMarkdown ? 9 : 1, ...(quote ? { quote } : {}) }`；
- 返回 `msg_id`。

### 8.3 QQ / NapCat

连接：

- **reverse**：插件监听 `host:port`（默认 `127.0.0.1:8098`），`ws` `WebSocketServer` 接收 NapCat 主动连接；校验 `Authorization: Bearer <accessToken>` 或 `?access_token=`；
- **direct**：插件 `new WebSocket(url)` 连 NapCat 的 WebSocket 服务器；请求头带 token；
- 只允许一个活动 socket；新连接替换旧连接并记录日志；
- 心跳由 OneBot `meta_event` 维持；断线指数退避（1s/2s/5s/10s/max 30s）。

入站：

- `post_type === 'message'`；
- `message_type === 'private'` → `qq:private:<user_id>`；
- `message_type === 'group'` → `qq:group:<group_id>`；
- `message` 数组解析 `text` / `image` / `at` / `reply`；
- `image` 优先 `url`，其次 `file` 只接受 http(s) URL；本地路径不读；
- `self_id` 用于忽略自己；`sender.card || sender.nickname` 作为发送者名称；
- `reportSelfMessage: false` 时不会收到自己消息，但仍做防御。

发送：

- `send_private_msg` / `send_group_msg`；
- message segments：`reply`（若 messageId）+ `text`；
- `echo` 请求匹配、20s 超时；超时视为投递状态未知，不自动重发。

### 8.4 NapCat WebUI

`src/platforms/qq-webui.ts`：

```ts
class NapCatWebUi {
  constructor(private readonly baseUrl: string, private readonly token: string)
  async login(): Promise<string>             // data.Credential
  async qrcode(): Promise<{ qrcode: string }>
  async status(): Promise<{ isLogin: boolean; isOffline: boolean; loginError: string; qrcodeurl: string }>
  async info(): Promise<{ uid: string; uin: string; nick: string }>
  async getConfig(): Promise<OneBotConfig>
  async setConfig(config: OneBotConfig): Promise<void>
}
```

- 所有请求 `AbortSignal.timeout(15_000)`；
- `auth/login` body `{ hash: sha256(token + '.napcat') }`；
- `GetQQLoginQrcode` / `CheckLoginStatus` / `GetQQLoginInfo`；
- `OB11Config/GetConfig` 返回 `data` 对象；
- `OB11Config/SetConfig` body `{ config: JSON.stringify(config) }`；
- 设置页只调用 Host Remote，不直接访问 WebUI。

## 9. 入站管线

`src/inbound.ts`：

```ts
async function ingest(raw: RawInbound): Promise<void> {
  if (raw.message.id === '' || raw.text.trim() === '' && raw.attachments.length === 0) return
  const dedupeKey = `${raw.accountId}:${raw.conversation.id}:${raw.message.id}`
  if (state.seen(dedupeKey)) return
  const admitted = await attachments.admit(...) // 图片
  const record = buildInboundRecord(raw, admitted)
  await state.pushPending(record)                 // 先持久化，再 ack
  dispatch(record)
}
```

来源文本：

```text
[来源] 飞书 · 账号 feishu-work · 会话 feishu:chat:oc_xxx · 消息 om_xxx · 发送者 张三
[回复对象] {"channel":"feishu","account":"feishu-work","conversation":"feishu:chat:oc_xxx","messageId":"om_xxx"}
<正文>
```

要求：

- `[来源]` 和 `[回复对象]` 必须是第一段文本的前两行；
- 回复对象 JSON 必须单行、无空格、可被 `JSON.parse`；
- 图片 ContentBlock 跟在文本后；
- 超过 `maxBytes`/文本长度时拒绝整条并记录，不截断；
- `summary` 只用“渠道 + 会话类型 + 发送者”，不放正文。

## 10. managed 模式

`src/service.ts` 用 `ctx.inject(['daybreakSentinel'], scope => ...)`：

```ts
scope.effect(() => {
  let disposed = false
  void (async () => {
    await gate.ready
    if (disposed) return
    for (const kind of KINDS) {
      disposers.push(gate.registerContextKind({
        kind: kind.id,
        nameZh: kind.nameZh,
        description: kind.description,
        activeByDefault: true,
        ttlMs: 10 * 60_000,
        maxBytes: 65_536,
        maxQueueDepth: 64,
      }))
    }
    managerStatus = 'ready'
  })()
  return () => { disposed = true; disposers.splice(0).forEach(d => d()) }
}, 'hoarding-calico.context-kinds')
```

- kind 注册无参数（Daybreak Sentinel 不读订阅者 params）；
- `publish`：
  ```ts
  await gate.publish({
    kind,
    source: 'hoarding-calico',
    summary,
    params: { ... },
    content,
    active: true,
    dedupeKey,
    origin: { plugin: 'hoarding-calico', instance: accountId, channel, conversation: conversation.id },
  })
  ```
- daybreakSentinel 不存在时 `managerStatus='missing'`，若 mode 是 managed 则 `paused`，pending 保留；
- daybreakSentinel 消失时 inject scope 销毁，kind 自动注销；不要手动重注册；
- daybreakSentinel 恢复时重新注册；若 mode 仍是 managed，恢复投递；
- `gate.settings().publishDelivery` 只读展示，不修改；用户自己选择 direct/queue。

## 11. standalone 模式

订阅匹配：

```ts
function matches(sub: StandaloneSubscription, msg: InboundRecord): boolean {
  if (!sub.enabled || sub.channel !== msg.channel) return false
  if (sub.accountId !== '*' && sub.accountId !== msg.accountId) return false
  if (sub.scope === 'private' && msg.conversation.type !== 'private') return false
  if (sub.scope === 'group' && msg.conversation.type !== 'group') return false
  if (sub.scope === 'specific' && !sub.conversationIds.includes(msg.conversation.id)) return false
  return true
}
```

批处理：

- per `sessionId` 维护一个窗口；
- 首条消息启动 `batchMs` 定时器；
- 后续消息加入同一批；
- 从首条起 `maxWaitMs` 到点强制 flush；
- flush 时把同批消息按时间拼成一个 `content`，一次 `sessionController.prompt`；
- 每条消息的 `[来源]` 保留，来源之间空行。

投递：

```ts
await sessionController.prompt({
  requestId: brandString<SessionRequestId>(`hoarding-calico:${delivery.id}`),
  sessionId: delivery.sessionId as SessionId,
  mode: 'queue',
  content,
})
```

- `requestId` 稳定，重试同一 delivery 不会重复入队；
- 成功即删除 delivery/pending；
- `session/not-found`：标记失败并保留记录；
- 网络/临时错误：指数退避，最多 8 次后标记 dead-letter；
- 批内任一消息处理失败，不阻塞其他订阅。

## 12. 回复工具

`src/reply.ts`：

```ts
defineTool({
  name: 'channel_reply',
  description: '回复外部 IM 消息。使用入站上下文中的 [回复对象] 填入 target；content 为要发送的正文。',
  parameters: {
    target: {
      type: 'object',
      additionalProperties: false,
      required: true,
      properties: {
        channel: { type: 'string', required: true, description: 'feishu / kook / qq' },
        account: { type: 'string', required: true },
        conversation: { type: 'string', required: true },
        messageId: { type: 'string' },
      },
    },
    content: { type: 'string', required: true },
  },
  output: { schema: { type:'object', additionalProperties:false, properties:{ ok:{type:'boolean',required:true}, messageId:{type:'string'}, error:{type:'string'} } }, render(...) },
  isConcurrencySafe: () => false,
  async execute(args, exec) { return service.reply(args, exec.signal) },
})
```

校验：

1. `target.channel` 必须是 `feishu/kook/qq`；
2. `target.account` 必须存在并启用；
3. `target.conversation` 必须匹配最近入站的账号/会话；
4. `target.messageId` 如果提供，必须在该账号/会话最近入站索引中；
5. 未提供 `messageId` 时使用该账号/会话最近一条；
6. `content.trim()` 非空，长度/字节上限；
7. 校验失败返回 `{ ok:false, error }`，不发送。

审批：

```ts
ctx.effect(() => ctx.on('tools/pre-execute', async (exec, next) => {
  if (exec.name !== 'channel_reply') return next()
  const decision = await next()
  if (decision.kind !== 'allow') return decision
  return {
    kind: 'ask',
    reason: '向外部 IM 渠道发送回复',
    displayReason: { en: 'Send this reply to the external channel?', zh: '确认向外部渠道发送这条回复？' },
  }
}), 'hoarding-calico.reply-approval')
```

- `ask` 由 DSH approval service 处理；没有服务或没有 agent 时 fail closed；
- 审批通过后 `execute` 才运行；`execute` 再校验 target，防止审批与发送之间 target 被篡改（arguments 不可变，仍防御）。

平台发送：

- Feishu `sendText`（见 8.1）；
- Kook `sendText`（见 8.2）；
- QQ `sendText`（见 8.3）；
- 返回 `messageId`；失败分类：
  - `ReplyRejected`：明确未发送；
  - `ReplyUnknown`：超时/连接断开，状态未知；
  - `ReplyError`：其他可读错误。

工具中文名：

```ts
const TOOL_NAME_ZH = { channel_reply: '回复 IM 消息' }
ctx.inject(['relentlessSword'], scope => {
  scope.effect(() => relentlessSword.registerToolName('channel_reply', '回复 IM 消息'))
})
```

## 13. 设置页

注册：

```ts
ctx.slots.inject('settings.section', () => ctx.slots.register({
  id: 'hoarding-calico',
  order: 30,
  label: () => ctx.locale.bind('hoardingCalico')('nav'),
  locale: 'hoardingCalico',
  inject: () => ({ api: createApi(rpc) }),
}, HoardingCalicoPage))
```

页面：

```text
订阅 | 概览 | 飞书 | KOOK | QQ | 配置教程
```

API（Remote）：

```text
hoardingCalico/state
hoardingCalico/setMode
hoardingCalico/upsertAccount
hoardingCalico/deleteAccount
hoardingCalico/testAccount
hoardingCalico/upsertSubscription
hoardingCalico/deleteSubscription
hoardingCalico/listSessions
hoardingCalico/discoverNapCat
hoardingCalico/qqLoginStart
hoardingCalico/qqLoginWait
hoardingCalico/qqConnect
hoardingCalico/qqOneClick
```

- `state` 返回 `HoardingCalicoSnapshot`；
- `discoverNapCat` 只返回发现的实例元数据，不返回 token；
- `qqLoginStart` 返回 `{ qrSvg, expiresAt? }`；
- `qqLoginWait` 服务端长轮询 20–30s，返回 `waiting | scanned | confirmed | expired | error`；
- `qqOneClick` 需要已登录 WebUI；读取/修改/写回/回读；
- 所有写操作返回最新 `HoardingCalicoSnapshot` 或错误码。

Client：

- 不轮询；挂载时读一次 `state`，操作后刷新，`visibilitychange` 刷新；
- 二维码显示用 Host 返回的 SVG，不自行请求 NapCat；
- 表单 secret 只写不读；`hasSecret` 显示“已配置”；
- 目标 Session 选择器用 `sessionQuery` 返回的会话标题/ID；
- 所有文案走 locale 字典。

## 14. 错误与重试

错误码：

```text
CHANNEL_IM/MANAGER_UNAVAILABLE
CHANNEL_IM/ACCOUNT_UNKNOWN
CHANNEL_IM/ACCOUNT_DUPLICATE
CHANNEL_IM/CONFIG_INVALID
CHANNEL_IM/CREDENTIAL_MISSING
CHANNEL_IM/MODE_SWITCH_PENDING
CHANNEL_IM/SUBSCRIPTION_UNKNOWN
CHANNEL_IM/SESSION_UNKNOWN
CHANNEL_IM/PLATFORM_CONNECT_FAILED
CHANNEL_IM/PLATFORM_AUTH_FAILED
CHANNEL_IM/PLATFORM_RATE_LIMITED
CHANNEL_IM/MESSAGE_TOO_LARGE
CHANNEL_IM/ATTACHMENT_FAILED
CHANNEL_IM/QQ_WEBUI_UNAVAILABLE
CHANNEL_IM/REPLY_TARGET_UNKNOWN
CHANNEL_IM/REPLY_APPROVAL_REQUIRED
```

重试：

- 平台连接：指数退避 + 最大 30s；飞书 SDK 自己的重连保留；
- KOOK：resume 成功则续 `sn`，失败则 fresh session；
- QQ：reverse server 等待重连；direct client 退避；
- standalone 投递：最多 8 次，之后 dead-letter；
- 回复工具：不自动重试未知状态。

## 15. 安全与清理

- 所有 socket/timer/listener 在 `ctx.effect` 内；
- 卸载时：abort service lifetime、close sockets、clear timers、dispose kind、dispose slot、abort pending prompt；
- state 文件 0600；
- 日志 redactor 处理 `token|secret|password|Authorization|access_token|webui`；
- WebUI URL 只允许 `http://127.0.0.1`、`http://localhost`、私网 IP；
- 图片下载只允许 http(s)，禁止 `file:`、`data:`（除测试 fixture）；
- 不把平台 HTML/KMarkdown 直接渲染成 HTML。

## 16. 测试策略

单元：

- state 原子写/版本/上限；
- credentials key slug、无 secret 泄漏；
- 来源格式、回复对象 JSON、dedupe；
- 三平台 fixture 解析；
- subscription 匹配、批处理、requestId 幂等；
- daybreakSentinel register/publish 参数；
- reply target 校验、审批。

集成：

- 真实 DSH host + mock daybreakSentinel/sessionController/credentials；
- mount/unmount；
- manager available/missing/disappearing；
- settings page RPC。

真实：

- 本机 Web profile + NapCat Docker；
- 飞书测试应用长连接；
- KOOK 测试 Bot；
- 三平台各发文字/图片并回复。

## 17. 实现阶段

| 阶段 | 交付 |
|---|---|
| P1 | 包骨架、bundle row、tsconfig/tsdown、设置页壳 |
| P2 | 状态、凭据、账号模型、Remote `state` |
| P3 | 飞书适配器 + fixture |
| P4 | KOOK 适配器 + fixture |
| P5 | QQ/NapCat OneBot 适配器 + fixture |
| P6 | 统一回复工具 + approval |
| P7 | managed 三 kind + 状态机 |
| P8 | standalone 订阅/批处理/投递 |
| P9 | NapCat 自动发现、二维码、一键接入 |
| P10 | 设置页完整 UI/教程、测试、文档、profile 挂载、验收 |

## 18. 风险

- 飞书 Node SDK 体积约 30MB；
- NapCat WebUI API 版本差异；自动发现依赖本机可读配置；
- Daybreak Sentinel `params` 不能做源侧过滤，managed 多账号会混流；
- direct 投递绕过 Daybreak Sentinel dedupe，插件本地去重必须保留；
- `sessionController.prompt` 是用户 turn，不是 context annotation；
- 外部消息内容和图片可能含敏感信息，状态/日志必须限制。
