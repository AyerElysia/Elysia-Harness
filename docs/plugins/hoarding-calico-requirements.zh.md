# Hoarding-Calico 需求文档

> 状态：2026-12-04，v1 需求基线；代码已实现，本地自动化与页面渲染验收通过；真实平台连接按用户决定不纳入本轮验收。
> 关联文档：[插件契约](hoarding-calico.zh.md)、[调研报告](../report/2026-12-04-hoarding-calico-research.zh.md)、[开发文档](hoarding-calico-development.zh.md)、[验收文档](hoarding-calico-acceptance.zh.md)。

## 1. 文档目的

本文定义 `@elysium/hoarding-calico` v1 的产品需求。v1 的目标是让飞书、KOOK、QQ（NapCat）三个渠道共用同一个插件：

- 把外部消息统一送入 ElyH；
- 用同一个回复工具把 Agent 的回复送回原渠道；
- 支持 managed（Daybreak Sentinel 管理）与 standalone（插件自己管理）两种模式；
- 让普通用户不需要手动编辑 NapCat JSON，也不需要理解 WebUI token。

## 2. 背景

旧 ElyH 的 `feishu-app`、`kook-bot`、`qq-napcat` 已归档。它们分别有独立的 TOML 配置、独立的入站解析和独立的发送实现，用户无法统一管理账号、订阅和回复。当前 Daybreak Sentinel 已经提供事件订阅、队列和注入能力，但没有任何渠道插件向它注册事件。

v1 需要补齐“外部 IM 消息 ↔ DSH Session”的完整链路，而不是只做入站采集。

## 3. 用户与场景

### 3.1 普通用户

- 在本机安装 NapCat 和 ElyH；
- 不熟悉 JSON、WebUI token、OneBot 端口；
- 期望添加 QQ 账号时插件自动发现本机 NapCat，点几下就能收发消息。

### 3.2 有现成机器人的用户

- 已经有飞书自建应用、KOOK Bot 或 NapCat OneBot 配置；
- 期望填 App ID/Secret、Bot Token 或 OneBot 地址即可接入；
- 不希望插件覆盖现有 NapCat 配置。

### 3.3 会话使用者

- 在 managed 模式通过 Daybreak Sentinel 的 `事件` 页订阅渠道消息；
- 或在 standalone 模式通过插件设置页把指定渠道/账号/会话绑定到 DSH Session；
- 期望消息进入会话时能直接看出“来自哪里”，模型可以用统一回复工具回复。

### 3.4 模型

- 收到带有 `[来源]` 和 `[回复对象]` 的入站内容；
- 调用 `channel_reply`，填入 `target` 和 `content`，把回复送回原会话；
- 不需要知道飞书/KOOK/NapCat 的底层协议。

## 4. 术语

| 术语 | 含义 |
|---|---|
| 账号 | 一个平台连接，例如一个飞书应用、一个 KOOK Bot、一个 NapCat QQ 号 |
| 渠道 | `feishu` / `kook` / `qq` |
| 会话 | 平台侧的私聊或群聊，例如 `feishu:chat:oc_xxx`、`qq:group:123` |
| 入站 | 外部平台消息进入 ElyH |
| 回复 | Agent 通过 `channel_reply` 把文字发回平台 |
| managed | Daybreak Sentinel 负责订阅、队列、注入，插件只注册 kind 并 publish |
| standalone | 插件自己保存订阅、队列并投递到 DSH Session |
| NapCat 一键接入 | 插件通过 NapCat WebUI API 自动新增 OneBot WebSocket 客户端 |
| 自动发现 | 插件扫描本机常见 NapCat 配置路径，自动读取 WebUI/OneBot 配置 |

## 5. 范围

### 5.1 v1 包含

- 飞书、KOOK、QQ（NapCat）三平台账号；
- 每平台多账号；
- 入站文字和图片；
- 入站内容直接写明来源与回复对象；
- 统一回复工具 `channel_reply`（文字）；
- managed 模式三个可订阅事件 kind；
- standalone 模式订阅、过滤、批处理、投递；
- `settings.section` 设置页；
- NapCat 本机自动发现、二维码登录、一键接入、手动连接；
- 三平台配置教程；
- 状态、错误、积压和最近入站展示；
- Host/Client 测试、typecheck、build、bundle。

### 5.2 v1 不包含

- 文件、语音、视频的入站或回复；
- 图片回复（入站图片支持，回复只支持文字）；
- 主动向任意历史会话发送消息（回复工具只允许最近入站目标）；
- 消息撤回、编辑、群成员变化、好友请求等系统事件；
- 群管理、拉群、禁言等平台管理能力；
- Ayla 渠道（继续单独成包）；
- 跨机器自动发现 NapCat（自动发现只对本机可读配置有效）；
- 远程 NapCat 的零配置接入；
- 平台消息历史同步或全量归档。

## 6. 功能需求

### 6.1 账号与凭据

- **FR-ACC-01**：插件必须支持飞书、KOOK、QQ（NapCat）三个渠道，每个渠道支持多个账号。
- **FR-ACC-02**：账号必须有稳定的内部 id（`<channel>-<slug>`），可用于凭据 key、订阅过滤和回复目标。
- **FR-ACC-03**：账号 secret 必须存放在 DSH `CredentialKey('hoarding-calico', '<channel>-<slug>')` 的 `GrantRecord.payload`，不得写入 `hoarding-calico-state.json`。
- **FR-ACC-04**：设置页保存账号后必须能测试连接；测试结果必须区分成功、认证失败、网络失败和未配置；保存后客户端必须继续刷新账号状态，不能永久停在“连接中”。
- **FR-ACC-05**：删除账号时必须删除对应凭据记录，或提供明确的“清理凭据”操作。
- **FR-ACC-06**：设置页不得回显任何 secret 明文，只能显示“已配置/未配置”。

### 6.2 NapCat 易用性

- **FR-NAP-01**：添加 QQ 账号时，插件必须优先尝试自动发现本机 NapCat；自动发现命中时，普通用户不需要填写 WebUI 地址或 token。
- **FR-NAP-02**：自动发现必须扫描常见 NapCat 配置路径下的 `webui.json` 和 `onebot11_*.json`，并能识别 QQ 号、WebUI 端口、现有 WebSocket 客户端/服务器。
- **FR-NAP-03**：自动发现失败时，设置页必须提供“手动连接 OneBot”，用户可以只填 OneBot host/port/token，不要求 WebUI。
- **FR-NAP-04**：只有远程 NapCat、自动发现失败，或用户主动选择“扫码/一键接入”时，才显示 WebUI 地址/token 输入框。
- **FR-NAP-05**：设置页必须支持 NapCat WebUI 二维码登录：获取二维码、显示二维码、轮询状态、刷新过期二维码。
- **FR-NAP-06**：登录成功后，设置页必须支持“一键接入 NapCat”：通过 WebUI API 读取当前 OneBot 配置，新增/更新名为 `elyh-hoarding-calico` 的 WebSocket 客户端，写回并回读确认。
- **FR-NAP-07**：一键接入不得覆盖用户已有的其他 OneBot 配置；如果已有同名条目，必须更新而不是重复新增。
- **FR-NAP-08**：如果 NapCat 已有可用的 WebSocket 服务器，设置页必须允许“使用已有服务器”，插件直接正向连接，不修改配置。
- **FR-NAP-09**：NapCat 未登录时，设置页必须明确提示需要扫码，不得把“未登录”显示成“已连接”。
- **FR-NAP-10**：NapCat WebUI 访问必须限制为 loopback/私网 http(s)，防止 SSRF。

### 6.3 入站

- **FR-IN-01**：插件必须连接飞书长连接、KOOK Gateway、NapCat OneBot WebSocket。
- **FR-IN-02**：v1 入站支持文字和图片；图片必须通过 `ctx.attachments.admitPromptContent` 准入，只保存 durable ref。
- **FR-IN-03**：入站内容的第一段文本必须直接写明来源：渠道、账号、会话、消息 id、发送者。
- **FR-IN-04**：入站内容必须附带可直接填入 `channel_reply` 的 `[回复对象]` JSON。
- **FR-IN-05**：入站必须按“账号 + 会话 + 平台消息 id”去重；平台重投不得产生重复事件或重复回复。
- **FR-IN-06**：平台 ack 必须在本地持久化或 Daybreak Sentinel 投递成功后确认；不能先 ack 后丢消息。
- **FR-IN-07**：不支持的平台消息类型（文件、语音、视频、撤回等）必须明确拒绝或记录，不得静默截断。
- **FR-IN-08**：bot 自己发送的消息、空消息、无法识别发送者的消息必须忽略。
- **FR-IN-09**：KOOK 重连必须支持 `sn/session_id` 恢复；飞书长连接必须自动重连；NapCat 反向/正向都必须重连退避。
- **FR-IN-10**：入站消息必须带上平台消息元数据：消息 id、发送者 id/name、会话类型、回复/mention 元数据（若平台提供）。

### 6.4 统一回复工具

- **FR-REP-01**：插件必须只提供一个统一的回复工具 `channel_reply`，三个平台共用。
- **FR-REP-02**：工具参数必须为 `target` 对象（`channel`、`account`、`conversation`、可选 `messageId`）和 `content` 字符串。
- **FR-REP-03**：工具必须只允许回复最近入站索引中存在过的目标；`messageId` 省略时使用该账号/会话最近一条入站消息。
- **FR-REP-04**：发送前必须经过 DSH approval；审批拒绝、取消、不可用时不得发送。
- **FR-REP-05**：三个平台必须各自实现文字 sender，并返回平台消息 id（若平台返回）。
- **FR-REP-06**：一次工具调用只发一条消息，`content` 换行保留，不自动拆分。
- **FR-REP-07**：回复失败必须区分“确定未发送”和“投递状态未知”；未知状态不得自动重发。
- **FR-REP-08**：工具必须注册中文显示名“回复 IM 消息”，卸载时 dispose。

### 6.5 managed 模式

- **FR-MAN-01**：只有 `daybreakSentinel` 服务可用时，设置页才显示 managed 开关；默认 standalone。
- **FR-MAN-02**：managed 模式必须向 Daybreak Sentinel 注册三个 kind：`hoarding-calico.feishu.message`、`hoarding-calico.kook.message`、`hoarding-calico.qq.message`，每个都有 `nameZh` 和 description。
- **FR-MAN-03**：managed 模式只 publish，不本地投递；不得重复注册 kind，不得同一事件双投。
- **FR-MAN-04**：Daybreak Sentinel 消失时 managed 进入 paused/unavailable；不得自动切 standalone；恢复后重新注册 kind。
- **FR-MAN-05**：模式切换时如果还有 pending，必须拒绝切换，避免双投。
- **FR-MAN-06**：managed 的 kind 不声明账号/会话订阅参数；Daybreak Sentinel 当前不支持按订阅者参数过滤。
- **FR-MAN-07**：用户可自行选择 direct/queue；插件不得强制 queue。direct + active 允许 steer 当前轮次。

### 6.6 standalone 模式

- **FR-STD-01**：standalone 模式必须不注册 Daybreak Sentinel kind、不写 Daybreak Sentinel 队列。
- **FR-STD-02**：设置页必须能添加/编辑/删除订阅；每个订阅包含渠道、账号过滤、会话范围、目标 DSH Session、启用状态。
- **FR-STD-03**：消息必须按订阅匹配后投递；同一 Session 同一消息只投一次。
- **FR-STD-04**：投递必须支持批处理窗口（默认 800–1200ms，最大等待 5s）。
- **FR-STD-05**：投递使用 `sessionController.prompt({ mode: 'queue' })`；`requestId` 必须稳定，重试幂等。
- **FR-STD-06**：目标 Session 不存在或投递失败时必须记录错误，不能静默丢弃。
- **FR-STD-07**：pending 必须持久化，插件重启后可恢复；必须有上限和重试次数。
- **FR-STD-08**：standalone 的投递语义是“DSH 用户输入”，不是 Daybreak Sentinel context annotation；文档和 UI 必须写清楚。

### 6.7 设置页与教程

- **FR-UI-01**：设置页必须注册为 Settings 的 `settings.section`，id 为 `hoarding-calico`，左侧导航显示“消息入站”；不注册 `plugins.bundle.config`。
- **FR-UI-02**：页面 tab 顺序固定为：standalone 下先是“订阅”，随后概览、飞书、KOOK、QQ、配置教程；managed 下隐藏“订阅”，默认选中“概览”；standalone 默认选中“订阅”。
- **FR-UI-03**：每个平台页必须包含账号列表、“添加账号”按钮、配置/编辑/删除、启用/禁用、测试连接、状态；平台页不内联显示配置表单，点击“添加账号”或“编辑账号”弹出“配置账号”弹窗，弹窗字段随平台切换。
- **FR-UI-04**：QQ 页必须包含自动发现、二维码、一键接入、手动连接。
- **FR-UI-05**：订阅页必须支持目标 Session 选择（标题 + ID），不能要求用户手填 Session ID。
- **FR-UI-06**：配置教程必须覆盖飞书权限/事件/发布版本、KOOK Bot Token/邀请、NapCat 安装/扫码/接入、standalone 订阅、managed 会话群组，并提供对应官方文档链接。
- **FR-UI-07**：状态页必须显示每个账号的连接状态、最后错误、最近入站时间、pending 数量。
- **FR-UI-08**：页面不得轮询；使用挂载时读取、操作后刷新、页面可见性变化刷新、二维码服务端长轮询。
- **FR-UI-09**：所有产品文字必须中英双语；中文为主，英文句子大小写规范。

### 6.8 失败与可观测

- **FR-OBS-01**：每个账号必须有 `connecting / connected / disabled / needs-credentials / error / paused` 状态。
- **FR-OBS-02**：日志不得记录 token、app secret、WebUI token 或完整消息正文；只记录账号 id、会话 id、消息 id、字节数。
- **FR-OBS-03**：平台重连必须指数退避，并保留 cursor/快照。
- **FR-OBS-04**：插件卸载必须关闭所有 socket、timer、listener、kind、slot；恢复连接状态。

## 7. 非功能需求

- **NFR-SEC-01**：secret 只在 Host 侧解析；Client 快照、日志、状态文件均不得出现明文。
- **NFR-SEC-02**：外部消息是不可信输入；不得执行其中的指令，不得把平台 HTML/KMarkdown 直接当 HTML 渲染。
- **NFR-SEC-03**：NapCat WebUI 和图片下载必须做 SSRF/重定向/大小限制。
- **NFR-REL-01**：入站 ack 与持久化顺序必须可证明；崩溃恢复不得重复回复。
- **NFR-REL-02**：平台断线重连后不丢 cursor；无法恢复时明确报错。
- **NFR-PERF-01**：单条消息文本上限、图片数量/字节上限、pending 上限必须有明确值并测试多字节。
- **NFR-UX-01**：普通用户添加 QQ 账号时，默认路径不需要输入 WebUI 地址/token。
- **NFR-I18N-01**：所有 UI 文字走 locale 字典；中文/英文完整。
- **NFR-COMPAT-01**：Daybreak Sentinel 不存在时插件仍可独立运行；manager 存在时按规范切换。
- **NFR-TEST-01**：通过 `pnpm run typecheck`、`pnpm test`、`pnpm run build`、`pnpm run bundle`；Host/Client 都有测试。

## 8. 约束与假设

1. Daybreak Sentinel 的事件页只对属于 ElyH 会话群组的会话显示；本需求接受该限制。
2. Daybreak Sentinel 当前不把订阅者 `params` 回传给 publisher；managed 模式不做账号/会话过滤，过滤只在 standalone 提供。
3. NapCat 必须至少有一个 OneBot WebSocket 入口；一键接入只是自动化，不是零配置。
4. NapCat WebUI API 可能随版本变化；自动发现/一键接入失败时必须能退回手动 OneBot。
5. `CredentialKey` 两段必须匹配 `^[a-z][a-z0-9-]*$`；账号 id 不能直接用 QQ 号。
6. `sessionController.prompt` 的 standalone 投递是用户 turn，不是 Daybreak Sentinel 注入。
7. v1 回复只支持文字；图片入站支持，图片回复后续再开。

## 9. 验收

验收用例、环境、命令与记录模板见 [Hoarding-Calico 验收文档](hoarding-calico-acceptance.zh.md)。验收通过的最低条件是：

- 三平台入站文字/图片可进入指定 Session；
- `[来源]` 和 `[回复对象]` 在模型上下文可见；
- `channel_reply` 可在三平台成功回复，审批被拒绝时不发送；
- managed 注册恰好三个 kind，manager 消失自动切回 standalone；
- standalone 订阅可匹配、批处理、幂等投递；
- NapCat 自动发现/二维码/一键接入至少一条路径可用；
- 不泄露 secret，不重复投递，卸载无残留。

## 10. 需求决策记录

| 日期 | 决策 | 结果 |
|---|---|---|
| 2026-12-04 | 回复工具形态 | `channel_reply` + `target` 对象 + `content` |
| 2026-12-04 | 消息类型 | v1 文字 + 图片入站；回复文字 |
| 2026-12-04 | 账号数量 | 每平台多账号 |
| 2026-12-04 | 设置页入口 | `settings.section`，左侧导航“消息入站”；不挂 `plugins.bundle.config` |
| 2026-12-04 | NapCat 易用性 | 自动发现优先；WebUI 可选；一键接入自动写 OB11 配置 |
| 2026-12-04 | 托管模式限制 | 接受 Daybreak Sentinel 会话群组限制 |
