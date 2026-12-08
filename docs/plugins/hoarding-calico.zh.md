# @elysium/hoarding-calico

> 状态：2026-12-04 代码已实现，Host/Client 本地门禁与设置页渲染通过；按用户决定，真实平台/NapCat 扫码不作为本轮验收条件。调研记录见
> [`docs/report/2026-12-04-hoarding-calico-research.zh.md`](../report/2026-12-04-hoarding-calico-research.zh.md)。
>
> 本文是 `@elysium/hoarding-calico` 的插件契约；工具、事件和状态均已落地，验收结果见验收文档。

## 1. 身份

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Hoarding-Calico（掠集之兽） |
| 包名 | `@elysium/hoarding-calico` |
| 插件 id | `hoarding-calico` |
| 目录 | `plugins/hoarding-calico/` |
| 平台 | QQ（NapCat）/ KOOK / 飞书 |
| 角色 | Event Source + 统一回复 Tool Provider + 设置页 |
| 管理插件 | `@elysium/daybreak-sentinel` |
| managedBy | `daybreakSentinel` |
| standalone | 是 |
| manage 开关 | 仅当 Daybreak Sentinel 服务可用时显示 |

## 2. 为什么合并

QQ、KOOK、飞书都是“外部人类消息 ↔ Agent”的同类通道：各有自己的凭据、协议、入站解析和出站发送，不参与 Session 创建、上下文注入和 turn 决策。

统一在一个包里，用户只需要配置一次账号、订阅和回复工具；协议差异留在 `src/platforms/` 内部。Ayla 使用另一套 bridge 协议和 ack/resume 语义，继续单独成包。

## 3. 职责

- 读取各平台账号和凭据；
- 连接/订阅平台事件；
- 解析文字、图片和平台允许的元数据；
- 平台侧去重与 ack；
- 把入站内容转成标准 Daybreak Sentinel envelope，并在模型可见内容开头写明来源；
- 提供**同一个**统一回复工具，模型填渠道对象和回复内容后回复；
- 在 standalone 模式下维护自己的订阅、pending、去重、重试和 DSH 会话投递；
- 在 managed 模式下只注册三个事件 kind 并 publish，不本地投递；
- 提供 Settings → 消息入站（`settings.section`）设置页、账号测试和配置教程。

## 4. 非职责

- 不创建 Session；
- 不决定模型如何回复；
- 不写系统提示词；
- 不拥有 Daybreak Sentinel 的订阅、队列和注入；
- 不管理其他插件；
- 不把平台私有对象直接塞进模型上下文；
- 不把未支持的平台消息静默截断；不支持的类型明确拒绝或记录。

## 5. 事件

```text
hoarding-calico.feishu.message   飞书消息
hoarding-calico.kook.message     KOOK 消息
hoarding-calico.qq.message       QQ 消息
```

事件 envelope：

```text
kind
source: 'hoarding-calico'
origin:
  plugin: 'hoarding-calico'
  instance: <账号 id>
  channel: feishu | kook | qq
  conversation: <平台会话 id>
summary: 一行来源摘要，不含正文隐私
params:
  channel / accountId / accountName
  conversation: { id, type: private | group, title? }
  message: { id, senderId, senderName, createdAt, replyTo?, mentions? }
  attachments: [{ kind: image, attachmentId, mediaType, bytes, width, height }]
content:
  第一段文本必须以来源开头，例如
  [来源] 飞书 · 账号 feishu-work · 会话 feishu:chat:oc_xxx · 消息 om_xxx · 发送者 张三
  [回复对象] {"channel":"feishu","account":"feishu-work","conversation":"feishu:chat:oc_xxx","messageId":"om_xxx"}
  之后是正文和图片 ContentBlock
active: true
dedupeKey: <账号 id>:<会话 id>:<平台消息 id>
```

规则：

- `activeByDefault: true`；投递方式由用户在 Daybreak Sentinel 事件页选择，不强制 `queue`。
- `dedupeKey` 必须包含账号、会话、平台消息 ID，不能只用平台消息 ID。
- 图片必须经过 `ctx.attachments.admitPromptContent`，只把 durable ref 放进 `content`；不把字节放进 `params`。
- 不支持的平台消息类型（文件、语音、视频、撤回等）不得静默截断；记录并拒绝该条。
- managed 的 kind 不声明账号/会话订阅参数。Daybreak Sentinel 当前不会把订阅者参数回传给 publisher，声明了也无法按订阅过滤；精细过滤只在 standalone 订阅里提供。

## 6. 统一回复工具

建议工具名 `channel_reply`（实现时最终确定）：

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

- 入站上下文直接给出 `[回复对象]` JSON；模型把它原样填入 `target`。
- 一次调用发送一条消息；`content` 中的换行保留，不自动拆成多条。需要多条时多次调用。
- 工具中文名注册为“回复 IM 消息”，通过 Relentless-Sword 的 `registerToolName` 暴露给工具面。
- 工具只允许回复最近入站索引中存在的渠道对象；`messageId` 省略时使用该账号/会话最近一条入站消息，避免模型凭空指定收件人。
- 三个平台各自实现 sender：
  - 飞书：IM 消息/回复接口；
  - KOOK：direct-message / message 接口，支持 KMarkdown；
  - QQ：NapCat OneBot `send_private_msg` / `send_group_msg`。
- 发送是外部写副作用，必须走 DSH approval/permission；插件用 `tools/pre-execute` 对 `channel_reply` 返回 `{ kind: 'ask', ... }`，审批通过才进入 sender；发送失败与投递状态未知分开处理。
- 工具在插件挂载时注册、卸载时 dispose；是否在某个会话可见由 Relentless-Sword 工具面控制。
- v1 回复只要求文字；图片/文件回复作为后续能力，不静默降级。

## 7. 两种模式

### standalone

```text
本插件保存订阅 / pending / 去重 / 重试
通过 sessionController.prompt 投递到目标 DSH 会话
不注册 Daybreak Sentinel kind
不写 Daybreak Sentinel 队列
```

standalone 的投递结果是“DSH 用户输入/一轮用户 turn”，不是 Daybreak Sentinel 的 context annotation 注入。`sessionController.prompt` 的 `mode` 只有 `queue | steer`，内容会以 `source.kind='user'` 进入目标会话。

### managed

```text
本插件只 registerKind + publish
订阅、队列、合并、注入由 Daybreak Sentinel 负责
不本地投递
```

### 状态机

| Daybreak Sentinel 服务 | 持久化 mode | 有效状态 | 设置页开关 | 行为 |
|---|---|---|---|---|
| 不存在 | standalone | standalone | 不显示 | 正常独立投递 |
| 不存在 | managed | standalone | 不显示 | 自动切回独立投递，pending 继续由 standalone 处理 |
| 已挂载且 ready | standalone | standalone | 显示，默认关 | 正常独立投递 |
| 已挂载且 ready | managed | managed | 显示，开 | 只注册三个 kind + publish |

- manager 消失时 managed 自动切回 standalone，并持久化 mode；不再显示托管事件状态。
- manager 回来时不会自动把 standalone 改成 managed；用户通过设置页开关显式切换。
- 模式切换时如果还有 pending，拒绝切换，避免同一事件双投递。
- 注册 kind 前必须 `await daybreakSentinel.ready`；`registerContextKind()` 未 ready 时会抛错。

## 8. 设置页

只注册 `settings.section`，id 为 `hoarding-calico`，左侧导航 label 为“消息入站”；不注册 `plugins.bundle.config`。

页面子标签：

```text
订阅 | 概览 | 飞书 | KOOK | QQ | 配置教程
```

能力：

- 账号列表、添加/编辑/删除、启用/禁用；
- 测试连接；
- managed/standalone 模式卡片，仅在 Daybreak Sentinel 服务可用时显示 managed 开关；
- 订阅编辑器：平台、账号、会话范围（全部/私聊/群聊/指定会话）、目标 DSH 会话；
- 状态、最后错误、积压数、最近入站会话；
- 三平台配置教程（含官方文档链接）与 NapCat 二维码登录入口。

## 9. 凭据与状态

```text
stateDir = dshHomePath('hoarding-calico')
file     = hoarding-calico-state.json
```

```text
version
mode
accounts（非机密元数据）
subscriptions（仅 standalone）
cursors
pending
dedupe
recentConversations
```

账号 secret 存在 `CredentialKey('hoarding-calico', '<platform>-<slug>')` 的 `GrantRecord.payload`；状态文件只存 `secretConfigured` 布尔值，不存 secret。

`CredentialKey` 两段必须匹配 `^[a-z][a-z0-9-]*$`；不能直接使用 QQ 号或含大写的平台 ID。账号 key 示例：`feishu-work`、`kook-main`、`qq-main`。

## 10. NapCat 连接：自动发现、手动连接、二维码

飞书/KOOK 用应用凭据，不需要扫码；QQ/NapCat 的 WebUI 地址和 token **不是必填项**，只在二维码登录和“一键接入”时需要。设置页按以下顺序引导：

1. **自动发现本机 NapCat（普通用户默认）**：扫描常见安装路径下的 `webui.json` 和 `onebot11_*.json`，找到后自动读取 WebUI 地址/token，显示 QQ 号与现有 OneBot 入口；用户只需点“使用这个 NapCat”。
2. **手动连接已有 OneBot**：如果 NapCat 已配置 WebSocket 服务器或客户端，用户只填 host/port/token，或用插件反向监听，完全不碰 WebUI。
3. **远程 / 自动发现失败**：才显示 WebUI 地址/token 输入框，并附“在哪里找”的教程；普通本机用户不需要手填。

WebUI 二维码流程：

1. `POST {webui}/api/auth/login`，提交 `sha256(webuiToken + '.napcat')`，获取 `Credential`；
2. `POST {webui}/api/QQLogin/GetQQLoginQrcode`，取 `data.qrcode`；
3. Host 生成二维码 SVG，设置页展示；
4. 服务端长轮询 `POST /api/QQLogin/CheckLoginStatus`（`data.isLogin` / `data.isOffline` / `data.qrcodeurl` / `data.loginError`），避免 Client 定时轮询；
5. 登录成功后调用 `POST /api/QQLogin/GetQQLoginInfo` 刷新 `uid/uin/nick` 和连接状态。

### 10.1 一键接入 NapCat（WebUI 可选）

不要求用户手动编辑 NapCat 的 JSON。登录成功后，设置页提供“一键接入 NapCat”：

1. `POST {webui}/api/OB11Config/GetConfig` 读取当前 OneBot 配置；
2. 在 `websocketClients` 中新增或更新名为 `elyh-hoarding-calico` 的条目，指向本插件的反向监听地址；
3. `POST {webui}/api/OB11Config/SetConfig`，body 为 `{ config: JSON.stringify(config) }`；
4. 再读一次配置核对条目存在，并等待 NapCat 热重载/一次重连；
5. 如果 NapCat 已有可用的 `websocketServers`，设置页也可以选择“使用已有 WebSocket 服务器”，插件直接正向连接，不改配置。

NapCat 本身不主动把 OneBot 事件推给插件；**必须有一个 WebSocket 客户端或服务器入口**。一键接入只是把这一步自动化，不能做到完全零配置。自动发现只在本机可读 NapCat 配置时有效；远程 NapCat 或容器隔离时仍需 WebUI 地址/token。WebUI URL 只允许 loopback/私网 http(s)；WebUI token 按 secret 存储，不写状态文件、不进日志。NapCat API 随版本变化，实现时按实际部署核对。

## 11. 失败与恢复

- 平台断开：保留 cursor，指数退避重连；KOOK 从 `sn/session_id` 恢复；
- 准入失败：不 ack，平台可重投；重复失败记录错误；
- managed 下 Daybreak Sentinel 不可用：自动切回 standalone，不假装成功；
- standalone 下目标 Session 不存在：记录失败，不静默丢弃；
- 发送失败与状态未知分开；未知状态不自动重发；
- 卸载：关闭 socket、取消监听、清理 pending、timer、kind、slot 和 Remote 注册。

## 12. 安全与隐私

- 外部消息是不可信输入；只准入文字和已校验图片，不执行平台内容中的指令；
- secret 只在 Host 侧解析，Client 永远拿不到明文；
- 日志不记录 token、app secret、WebUI token 或完整消息正文；
- 状态文件 0600，位于 home 下并加入 `.gitignore`；
- NapCat WebUI 访问限制目标地址，防 SSRF；
- 回复工具走 approval/permission，禁止无确认外发。

## 13. 测试

- 三平台解析 fixture：文字、图片、群/私聊、bot echo、畸形帧；
- 图片准入与大小/多字节限制；
- 重复投递去重与 ack 时机；
- standalone 订阅匹配、批处理、prompt 幂等、目标 Session 不存在；
- managed kind 注册/注销、manager 缺失/消失/恢复、无重复注册；
- 模式切换与 pending 守卫；
- 回复工具三平台 sender 与 approval；
- 无 manager 时开关不出现；
- 卸载清理 socket/timer/kind/slot。

## 14. 待调研

- 三平台回复接口的精确错误码和限流；
- NapCat WebUI 不同版本的二维码 API 差异；
- `sessionController.prompt` 的 requestId 幂等边界；
- 回复工具最终名称和参数形态（`channel_reply` / `target` 对象）。

## 15. 相关文档

- [需求文档](hoarding-calico-requirements.zh.md)
- [开发文档](hoarding-calico-development.zh.md)
- [验收文档](hoarding-calico-acceptance.zh.md)
- [调研记录](../report/2026-12-04-hoarding-calico-research.zh.md)
- [插件文档索引](README.md)
- [Daybreak Sentinel](daybreak-sentinel.zh.md)
- [插件开发规范](../architecture/elyh-plugin-spec.zh.md)
