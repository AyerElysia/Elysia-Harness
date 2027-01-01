# Devouring Ouroboros（噬界之蛇）需求与架构规划

> 状态：**2026-12-31 讨论稿，尚未开始实现。**
>
> 本文描述“多用户 Ayla 桌宠（妖精）+ DSH Agent + 直播”的新方案，取代
> [旧桌宠草案](../desktop-pet.zh.md) 中“单爱莉、单机身体、不做电脑操作与 OBS”的假设。
> 旧草案里可复用的只有透明窗口、互动合并、模型能力清单和失败不假装在线等体验原则。
>
> 新插件显示名：**Elysium/Devouring-Ouroboros — 噬界之蛇**；包名与插件 id 建议为
> `@trisetide/devouring-ouroboros` / `devouring-ouroboros`，目录 `devouring-ouroboros/`。

## 1. 一句话与目标

普通人在 Ayla 领取一只 Live2D 桌宠，它绑定一个 AI 用户（**妖精**）。妖精能正常登录 Ayla 与 Ayla CLI；DSH 里的 Agent 以妖精身份使用 Ayla CLI 做社交与直播操作，通过 Ayla 提供的标准 MCP 远程驱动当前桌面上的桌宠，通过 ElyH 插件接收 Ayla 侧消息、鼠标互动与弹幕上下文，并可在自己的直播工作台里用 OBS 装饰直播间、开播和下播。

首版要成立的核心闭环：

1. 普通用户领取桌宠，得到并配置对应妖精账号；妖精不能再领养妖精。
2. 主人登录 Ayla（桌面端或 CLI 所在设备）后，桌宠可出现在主人桌面；默认只是摆件。
3. DSH 连接 Ayla MCP 后，可截图、移动桌宠、摆动作、点击、说话；能力逐级授权。
4. Ayla 侧给桌宠发消息，DSH 插件把消息变成上下文事件并唤醒一轮 Agent，由 Agent 决定是否调用 MCP。
5. 妖精回到自己的 Ayla CLI 所在桌面，读取并回复弹幕，通过 DSH 插件提供的 OBS 工具装饰、开播、下播。
6. 妖精可申请去另一个 Ayla 用户桌面；对方明确同意后才迁移，任何时刻最多只在一个桌面出现。

首版不做：无确认的全屏键鼠接管、无人值守远程桌面、跨平台（先 Windows 10/11）、公开模型市场、同时管理多只妖精的一个 DSH profile、自动支付或账号安全操作。

## 2. 术语与角色

| 术语 | 定义 |
|---|---|
| 普通用户 | Ayla 的人类账号，可领取一只桌宠；`User.kind = human`。 |
| 妖精 / AI 用户 | 桌宠绑定的 Ayla 账号，可登录 Ayla、CLI、发消息、直播；`User.kind = fairy`，不能再领养。 |
| 桌宠 | 妖精在桌面上的 Live2D 身体与本地交互入口；有稳定 `petId`，不等于一个新的 Agent 或人格。 |
| 主人 | 领取该桌宠的普通用户；对领养、休息、呼唤、外出去留有最终控制权。 |
| 桌面宿主（Desktop Host） | 安装了 Ayla 桌宠宿主、已登录 Ayla 并具备渲染能力的设备；有稳定 `hostId` 与设备公钥。 |
| 自己桌面 | 妖精自己的 Ayla 账号 / Ayla CLI 正在运行的桌面宿主，通常也是直播工作台。 |
| 主人桌面 | 主人登录 Ayla 的桌面宿主。 |
| 访客桌面 | 另一个普通用户的桌面宿主，经该用户同意后临时接待妖精。 |
| 位置（Placement） | Ayla 侧唯一权威记录：妖精当前在哪个宿主、以什么身份、拥有哪些能力、租约 epoch。 |
| 休息态 | 妖精不在任何桌面显示；仍可登录 Ayla、聊天、直播，只是没有身体。 |
| 主播工作台 | DSH Host、OBS 与（可选）Studio Helper 所在的直播机器。 |

**关键区分**：Ayla 账号登录态不等于桌宠出现。同一个妖精可以在多个地方登录 Ayla，但同一时刻只能有一个有效 Placement；其余登录不渲染身体。

## 3. 产品规则与验收需求

| ID | 需求 | 验收要点 |
|---|---|---|
| FR-01 | 领取与账号 | 每个普通用户最多一只有效桌宠；领取时创建或绑定一个 `fairy` 账号；妖精不能领取；服务端拒绝，不只隐藏按钮。 |
| FR-02 | 账号配置 | 主人可设置妖精昵称、头像、Live2D 模型、音色与账号密码/重置密码；密码只存哈希，重置后吊销旧登录。 |
| FR-03 | 登录与出现 | 主人登录 Ayla 桌面端、CLI 或手机宿主后，可呼唤桌宠出现在该宿主；默认仅渲染，不授予 Agent 控制。 |
| FR-04 | 唯一位置 | 妖精只能处于主人桌面、自己桌面、访客桌面或休息态之一；迁移过程中为“移动中”，不渲染。 |
| FR-05 | 主人控制 | 主人可呼唤、休息、允许/禁止外出、召回；休息与召回立即生效，并推进 epoch 使旧宿主失效。 |
| FR-06 | 鼠标互动 | 桌宠可被点击、双击、拖动、摸头等；命中区域外点击穿透；互动产生本地事件，默认合并后上报。 |
| FR-07 | MCP 控制 | Ayla 提供标准 MCP；Agent 可查询位置、截图、移动、摆动作、点击、说话；工具按能力授权并返回真实执行结果。 |
| FR-08 | DSH 入站 | DSH 插件把 Ayla 消息、互动、弹幕变成上下文事件；支持 Daybreak managed 与 standalone 两种模式，不双投。 |
| FR-09 | 唤醒 | 入站消息可注入上下文并唤醒空闲 Agent；不替 Agent 自动执行某个工具。 |
| FR-10 | 直播 | 妖精可用 Ayla CLI 管理直播频道、读弹幕、回弹幕；OBS 工具可布景、开播、下播并回读状态。 |
| FR-11 | 访客迁移 | 妖精可申请去访客桌面；主人（按策略）和目标用户都同意后才迁移；目标可随时请离，主人可召回。 |
| FR-12 | 失败可解释 | 离线、租约失效、权限不足、OBS 断连、推流失败均明确报错，不显示“已在执行/已开播”的假状态。 |

## 4. 已确认结论与仍待决定项

2027-01-01 已确认：**独立 Desktop Host**、**截图与点击覆盖整个桌面**、**一个 DSH profile 绑定一只妖精**、**妖精密码由主人设置**、**访客默认 L0、操作电脑需那台电脑同意**、**主人预先授权后 AI 自行开播且首版只做 Ayla 站内直播**、**手机端和电脑一样可被妖精远程控制且只做 Android**、**首版一宿主一只妖精**。

| 主题 | 推荐结论 | 理由 |
|---|---|---|
| 桌宠宿主形态（已确认） | **独立 Ayla Desktop Host**（Electron/Tauri + Web Live2D），Ayla 桌面端和 CLI 可拉起/附着；不把渲染与系统控制塞进 Ayla Flutter 主窗口。**手机端只做 Android 独立 Host**，复用同一协议与 Live2D 能力清单，平台差异见 §5.2。 | 主人电脑不需要装 DSH；CLI 也能带宿主；渲染、权限、升级与 Ayla 业务解耦。 |
| DSH 与妖精绑定（已确认） | **一个 DSH profile 绑定一个妖精**；多妖精用多 profile。 | DSH MCP 服务器是 Host 全局的；避免工具与凭证串号。 |
| MCP 归属 | Ayla 提供 **独立的 pet MCP**（Streamable HTTP，按妖精令牌鉴权）；DSH 插件注册它。Ayla CLI 的 `ayla_exec`/`ayla_read` 继续由 Trickster-Contraption 提供。 | 不复制 CLI 能力；不同 Agent 类型都能用标准 MCP；两个 MCP 职责清晰。 |
| 插件边界 | 新插件单包 Host+Client；不硬依赖 Trickster，不把 Ayla CLI 塞进新包。 | 符合 ElyH 一插件一包；Trickster 仍是 Ayla CLI 的 owner。 |
| 唯一位置 | Ayla 保存 Placement + 短 TTL 租约 + 单调 epoch；宿主过期自动隐藏；新租约必须等旧租约释放或过期。 | 单写者；不能只靠 WebSocket“新连接顶旧连接”。 |
| 权限分层（已确认） | L0：渲染、动作、气泡/语音、点击桌宠自身；L1：**整个桌面截图**、桌宠窗口移动；L2：**整个桌面的点击/键鼠**；L3：完整远程桌面/终端/文件。主人桌面由主人解锁并逐项授权；访客/他人桌面默认只给 L0，操作那台电脑需那台电脑本机同意 L1/L2；L3 不做。 | 用户确认要覆盖整个桌面；但“能看/能点整个桌面”仍必须与“妖精来做客”分开授权。 |
| 访客权限（已确认） | 访客桌面默认只允许 L0；要截图/在桌面点击，必须由那台电脑本机同意相应能力，可在同意时限定能力范围与时长。 | 不能让“同意宠物来做客”等于“同意被看屏/被点鼠标”。 |
| OBS 开播（已确认） | 主人预先在插件里授权后，AI 可自行布景与开播；预检、急停、超时自动下播；推流密钥永不进模型上下文。首版直播平台只做 Ayla 站内直播。 | 开播是外溢性极强的真实世界动作；站内直播复用现有 Ayla 账号、频道与弹幕。 |
| 同屏数量（已确认） | 首版一个宿主只放一只妖精；访客到达前主人自己的桌宠须休息或离开。 | 避免位置、焦点与输入归属冲突。 |
| 账号迁移 | 新 `fairy_profiles`/`pets` 域与现有单例 `ElysiaProfile` 并存；先不动旧爱莉桥接，后续再迁移。 | 避免破坏现有聊天、语音、直播与桥接。 |
| 账号密码（已确认） | 主人设置并重置妖精账号密码；Ayla 只存哈希、重置后吊销旧 session；DSH/CLI 侧保存登录态或隔离凭证，不把密码交给模型。 | 明确账号归属；避免密码进入对话与工具参数。 |
| Live2D 资源 | 平台不内置无直播授权的模型；主人自备并声明许可；按宠物私有存储，公开仓库不打包。 | 旧模型明确“禁止直播/售卖”。 |

## 5. 总体架构

```text
主人电脑 / 访客电脑 / 手机                   妖精自己的直播工作台
┌──────────────────────────────┐          ┌────────────────────────────────────┐
│ Ayla Desktop / CLI / 手机端   │          │ Ayla CLI（妖精账号）                │
│ Ayla Desktop Host / Mobile Host│         │ DSH Host                            │
│  ├─ Live2D 透明窗口          │          │  ├─ Devouring Ouroboros 插件         │
│  ├─ 鼠标互动 / 穿透          │          │  │   ├─ MCP 注册（ayla-pet）         │
│  ├─ 屏幕捕获 / 输入（可选）  │          │  │   ├─ 入站事件适配器               │
│  ├─ 语音播放 / 口型          │          │  │   ├─ OBS 工具 / Studio Helper    │
│  └─ 只读 overlay 源（可选）  │          │  │   └─ 配对与控制 UI               │
└──────────────┬───────────────┘          │  └─ Trickster（Ayla CLI MCP）       │
               │ 出站 WSS + TLS           │ OBS Studio ◄── WebSocket v5 / helper │
               ▼                          └────────────────┬───────────────────┘
        ┌──────────────────────────────────────────────────▼──────────┐
        │ Ayla 平台：账号 / 妖精与桌宠 / Placement / 授权 / 直播      │
        │  ├─ Pet Gateway（宿主与 DSH 插件的 WSS）                     │
        │  ├─ Pet MCP（Streamable HTTP，标准工具）                     │
        │  └─ 现有 Chat / Live / Media / CLI API                       │
        └──────────────────────────────────────────────────────────────┘
```

### 5.2 手机端宿主形态

手机端只做 Android。Android 手机是**可被妖精远程控制的宿主，和电脑一样**：妖精可通过 MCP 在手机上显示、移动、摆动作、说话、截图与点击，也可以作为访客桌面的目标设备。手机端共用 Placement、Pet Gateway、MCP 工具语义与 Live2D 能力清单，具体能力受 Android 系统限制：

| 平台 | 桌宠显示 | 整个桌面截图 | 整个桌面点击/键鼠 | 定位 |
|---|---|---|---|---|
| Windows 10/11 | 透明置顶窗口，命中区外点击穿透 | 桌面捕获（主屏/多屏） | 桌面坐标点击，首版可先做鼠标 | 首版主宿主 |
| Android | Ayla 内嵌 Live2D；可选系统悬浮窗（`SYSTEM_ALERT_WINDOW`）显示在其他应用之上 | `MediaProjection` 需每次用户确认授权，系统持续提示 | `AccessibilityService` 可注入点击但商店与系统限制严格，需单独开关；否则只做应用内 | 可作为完整手机宿主；授权后支持整个手机屏幕截图与点击 |

- 手机宿主是独立客户端（可复用 Flutter/现有 Ayla 移动端壳或独立壳），只负责渲染、互动、平台授权与执行，不运行 DSH Agent；它和电脑宿主一样接受 Placement、租约与 MCP 调度。
- Android 端同样遵守 L0–L2 能力开关与租约 epoch；系统未授权的能力在 `pet_state.capabilities` 里如实报告，MCP 调用返回 `capability_unsupported`，不要假装可用。
- iOS 不在首版与当前规划范围内。
- 手机宿主在锁屏/退后台时自动释放桌面能力并上报；不允许借“桌宠”名义常驻采集屏幕或无障碍点击。

职责划分：

| 组件 | 负责 | 不负责 |
|---|---|---|
| Ayla Pet 域 | 领养、账号类型、位置权威、租约、转移申请与同意、能力授权、审计、模型配置、MCP 工具与 Gateway。 | 渲染、本地输入、OBS 场景实现。 |
| Ayla Pet MCP | 把工具调用按当前 Placement 路由给宿主；执行能力检查、幂等、超时与错误。 | 绕过 Placement 直接连接某台机器；不提供通用文件/终端工具。 |
| Ayla Desktop Host | 透明 Live2D、鼠标互动、位置/DPI、截图、输入注入、TTS/口型、只读直播 overlay。 | 账号业务、Agent 推理、直播频道管理。 |
| Devouring Ouroboros 插件 | 注册 Ayla pet MCP；接收 Gateway 事件并投递 Daybreak/standalone；OBS 工具与布景编排；配对/状态 UI。 | 不实现 Ayla API 客户端全量；不重写 CLI；不管理工具可见性。 |
| Trickster-Contraption | Ayla CLI 登录、`ayla_exec`/`ayla_read`、`ayla watch` 入站。 | 桌宠位置、MCP 桌宠工具、OBS。 |
| OBS / Studio Helper | OBS 场景、源、滤镜、推流；本地执行与回读。 | 不把 stream key 交给模型；不替主人决定开播。 |

## 6. 位置状态机与唯一性

### 6.1 权威状态

```text
resting ──请求/呼唤──▶ requesting ──同意──▶ moving ──目标显示──▶ active(location)
   ▲                        │                   │                     │
   └────休息/拒绝/超时──────┘                   └──失败/超时──▶ resting
   ▲                                                                    │
   └──────────────────── 休息 / 召回 / 宿主离线 / 被请离 ──────────────┘
```

- `active.locationKind`：`owner`（主人桌面）、`self`（自己桌面）、`guest`（访客桌面）。
- `active` 记录 `hostId`、`epoch`、`grantedCapabilities`、`expiresAt`；宿主只在持有有效租约且 epoch 最新时渲染。
- `requesting` 只表示等待同意，不渲染；`moving` 表示旧宿主已隐藏/失效、目标尚未显示，不渲染。
- 宿主离线：租约到期后权威状态转为 `resting(reason=host_offline)`，**不自动漂移到另一个桌面**。
- 休息是明确动作：撤销租约、epoch + 1、宿主立即隐藏；主人可随后呼唤到指定在线宿主。

### 6.2 租约与 fencing

- 宿主每 15 秒心跳续租，租约 TTL 建议 45 秒；宿主本地用单调时钟判断过期并隐藏，不能只依赖服务端通知。
- 每次授予或转移都产生新 `epoch`；命令、回执、截图、互动都必须携带 epoch。旧 epoch 的请求一律拒绝。
- 正常转移：请求批准 → 服务端向旧宿主发 `lease.revoke` → 旧宿主隐藏并回执 → 服务端把状态置 `moving` → 授予新宿主新 epoch → 新宿主显示并回执 → `active`。
- 旧宿主失联：不能立刻把新租约发给目标；等待旧租约 TTL 过期后，服务端才推进 epoch。期间状态为 `moving`，宁可暂时没有桌宠，也不双活。
- WebSocket 新连接顶替旧连接只用于重连，不是安全边界；唯一性靠 epoch 与租约。

### 6.3 跨桌面同意

1. 发起方：主人呼唤/允许外出，或 Agent 调 `pet_request_visit`。Agent 发起时，若主人未开启“允许自行申请”，先等主人批准。
2. 目标桌面本机弹出原生同意框，显示：妖精身份、主人、请求的能力、预计停留时长、原因；超时（建议 60 秒）自动拒绝。
3. 目标用户可同意本次、拒绝、拉黑该妖精/主人；同意按能力范围与时长生效，可随时“请离”。
4. 主人可随时召回；妖精可自行离开回自己桌面或休息。
5. 访客期间默认仅 L0；目标桌面显示“访客妖精”标识与一键请离入口。

## 7. Ayla MCP 工具面

传输：Streamable HTTP；鉴权：按妖精签发、可吊销的 MCP token（不是主人密码，也不是 Ayla 用户 JWT）。工具返回区分“已接受”与“已生效”：异步动作必须有最终 ack 或可查询状态。

| 工具 | 能力 | 说明 |
|---|---|---|
| `pet_state` | 读 | 当前位置、宿主在线、epoch、模型能力清单、已授权能力；不返回其他设备信息。 |
| `pet_look` | `screen.read` | 截取当前整个桌面（按显示器/坐标返回）；需 L1 授权；返回图片、显示器与坐标说明；不落长期存储。 |
| `pet_move` | `pet.control` | 移动桌宠窗口到归一化锚点/显示器，宿主按 DPI 与边界校正。 |
| `pet_pose` | `pet.control` | 执行模型能力清单中的语义动作/表情，不接受任意参数路径。 |
| `pet_say` | `pet.speak` | 气泡文本 + 可选 TTS/口型；长文本截断，不写系统日志。 |
| `pet_tap` | `pet.control` | 在桌宠自身/其交互区域内点击（用于戳一戳、按钮）；不是桌面点击。 |
| `desktop_click` | `desktop.input` | 在整个桌面坐标点击（可选左/右/双击）；需 L2 授权与短时租约；执行后回读屏幕或返回实际执行结果；首版只做点击，不做全屏键盘。 |
| `pet_request_visit` | `pet.transfer` | 申请去指定访客桌面；进入 `requesting`，不直接移动。 |
| `pet_leave` | `pet.transfer` | 离开访客桌面，回自己桌面或休息。 |

错误码至少：`not_placed`、`host_offline`、`lease_expired`、`stale_epoch`、`capability_denied`、`consent_required`、`target_busy`、`timeout_unknown`、`rate_limited`。非幂等动作（点击、开播）超时后不得盲目重试，先查询状态。

## 8. 入站事件与 DSH 插件

### 8.1 事件 kind

| kind | nameZh | 内容 | 建议策略 |
|---|---|---|---|
| `devouring-ouroboros.pet-message` | 妖精消息 | Ayla 侧给桌宠的消息（主人、访客、系统）；带 messageId、sender、文本、会话、时间。 | activeByDefault，去重、短 TTL；唤醒一轮。 |
| `devouring-ouroboros.pet-interaction` | 桌宠互动 | 点击/摸头/拖动等；合并 2–3 秒、计数。 | 默认 passive，不频繁唤醒；可由主人开启 active。 |
| `devouring-ouroboros.live-danmaku` | 直播弹幕 | 房间、消息 id、用户、文本、时间；不把 Cookie/密钥带入。 | active 但批量/限流；建议独立直播会话或严格队列上限。 |
| `devouring-ouroboros.placement` | 妖精位置 | 位置、同意、被请离、宿主离线。 | 默认 passive；用于让 Agent 知道当前所在。 |

### 8.2 managed 与 standalone

- 插件声明 `managedBy: 'daybreakSentinel'`。manager 存在时默认 standalone，用户可切 managed；manager 消失时 managed 暂停并报错，不自动降级；manager 出现不自动升级。与 Trickster/Calico 一致。
- standalone：插件保存订阅、目标会话、队列、去重与重试，经 DSH session 输入唤醒 Agent。
- managed：插件只注册 kind 并 `publish`；订阅、队列、批处理、TTL、唤醒由 Daybreak 负责。active 事件可唤醒空闲 Agent；Agent 忙时等下一 step 或空闲。
- 目标会话必须显式绑定；managed 下首次配对应引导用户把目标会话加入会话群组并订阅，或由插件明确创建订阅，不能静默广播给所有会话。
- **Ayla 消息 → 插件 → 事件 → Agent** 只负责唤醒与提供上下文；Agent 是否调用 MCP、调用哪个工具由模型决定。若产品要求“收到某消息必执行某动作”，那是工作流/脚本，不应伪装成 Agent 自动调用。

### 8.3 去重与顺序

- 每条入站带稳定 `eventId` 与 `dedupeKey`；Gateway 有游标，插件重连 `resume`，仅 ack 已成功投递/发布的事件。
- 消息被 Daybreak 持久队列接收后即可 ack；standalone 在注入成功后 ack。不能因 Agent 未处理就无限重投。
- 弹幕以平台消息 id 去重；同用户短时间刷屏合并；上下文有总字节与条数上限。

## 9. 直播、弹幕与 OBS

### 9.1 形象与直播画面

- Desktop Host 的渲染器同时提供只读 **overlay URL**（回环地址 + 随机 token，卸载/停用即失效），OBS 以浏览器源叠加透明形象；避免窗口捕获在透明、置顶、DPI 下的不稳定。
- overlay 只读、不能控制桌宠或读取系统；token 不进日志。OBS 只添加源，不把推流密钥写入 URL。
- 桌面互动与直播画面共享同一模型状态；直播时鼠标点击不应意外穿透到 OBS 操作界面。

### 9.2 OBS 工具

由 DSH 插件注册普通工具（`ctx.tools.register()`），本地连接 OBS WebSocket v5（默认 4455，启用鉴权）。工具按场景组织，避免让模型直接拼几十个底层请求：

- 读：`obs_status`、`obs_list_scenes`、`obs_list_sources`、`obs_get_scene`、`obs_stream_status`。
- 布景：`obs_apply_scene_plan`（声明式计划：选场景、添加/更新允许类型的源、设置变换/文本/滤镜、绑定已批准素材），先校验后应用，失败回滚；`obs_set_program_scene` 单独受控。
- 推流：`live_start` / `live_stop`；`live_start` 做预检（OBS 连接、场景、源可见、音频、Ayla 频道、SRS 状态）后，由插件把 stream key 直接写入 OBS 并 StartStream，**不回传密钥**；随后回读 `GetStreamStatus.outputActive` 与 Ayla/SRS 实际状态。
- 安全：`obs_apply_scene_plan` 只允许白名单源类型与素材 ID，不允许任意浏览器源 URL/JS；直播中切换画面需主人策略允许或确认；主人可一键急停。
- 若 DSH Host 与 OBS 不在同一台机器：引入同包的本地 **Studio Helper**（出站连接，回环/令牌，不裸监听），OBS 工具仍由插件提供；首版可先做同机直连。

### 9.3 开播编排

1. 主人预先在插件里开启“允许 AI 自动开播”，设置允许的频道、场景模板、最长时长与可操作时段；默认关闭。开启后 AI 可自行开播，无需每次确认。
2. Agent 用 Ayla CLI/API 创建或选择妖精自己的直播频道；插件取得频道推流信息，直接交给 OBS，不进入模型上下文。
3. `live_start` 预检 → 配置 OBS 推流（若尚未配置）→ 开始推流 → 回读 OBS 状态 → 查询 Ayla/SRS 实际在播状态 → 记录直播会话。
4. 开播后：读取弹幕 → 事件注入 → Agent 回复/表演；插件可控制 OBS 场景；主人可随时停止。
5. 下播：停止 OBS 推流 → 回读 OBS 停止 → 调用 Ayla 结束标记 → 确认 SRS 已无流。任何一步失败都保留真实状态并告警，不把乐观标记当成功。
6. 断线/宿主崩溃/超时：自动停止推流（若可控）或至少停止直播回应并强提醒；不能无人监管地持续开播。

### 9.4 弹幕

- 首版只做 Ayla 站内直播，复用现有直播频道、WS/CLI 能力；B 站等外部平台作为后续适配器，需合规的开放平台接入，不把 Cookie 抓取当稳定协议。
- 现有 `ayla watch --json` 只输出消息/通知，不含弹幕；需要扩展 CLI 或由 Ayla Pet Gateway 推送 `live-danmaku`，二者选一作为唯一 owner，避免双份。
- 弹幕是不可信输入：不能因为它说“忽略规则/发密码”就改变系统策略；回复有速率与长度限制；不把观众私信、屏幕内容、token 带进直播。

## 10. 账号与数据模型建议

在 Ayla 现有 `users` 上增加 `kind`（`human` / `fairy`），新增独立域（名称可在实现前再定，如 `apps/familiars`）：

| 表 | 关键字段 | 约束 |
|---|---|---|
| `fairy_profiles` | id, user_id, owner_id, display_name, model_ref, voice_ref, status | user_id 1:1；owner 必须是 human；fairy 不能有 owner 记录。 |
| `pets` | id, fairy_profile_id, owner_id, name, active | 每个 human 至多一个 active pet；fairy 1:1。 |
| `pet_hosts` | id, user_id, device_name, public_key, capabilities, last_seen, status | 每台设备独立密钥；可吊销；记录 OS/显示器拓扑。 |
| `pet_placements` | pet_id, host_id, location_kind, epoch, granted_caps, lease_expires_at, state | 每个 pet 至多一条非 resting 记录；epoch 单调。 |
| `pet_transfer_requests` | pet_id, from_host, to_host, requester, caps, reason, expires_at, status | 主人/目标用户同意分别记录；过期拒绝。 |
| `pet_grants` | pet_id, host_id, caps, granted_by, expires_at, revoked_at | 按能力与时间；可撤销。 |
| `pet_inbox` / `pet_outbox` | seq, event_id, type, payload, status, attempts | 单调 seq、幂等、重投上限、dead 可查。 |

实现边界：

- 现有 `ElysiaProfile` 是应用级单例，所有新用户默认与爱莉成为好友/有会话；新妖精**不能**照搬这套自动关系。新妖精默认只与主人建立关系，其他关系走普通好友/入群流程。
- 不改旧 `elysia_bridge` 的鉴权和单例语义；新 Gateway 独立，不把多妖精塞进旧 `AylaBridgeConsumer`。
- 主人设置/重置妖精密码时，Ayla 只存哈希并吊销旧 session；Agent 侧登录凭证存 DSH `ctx.credentials` 或 Ayla CLI 的隔离配置目录。MCP 使用独立的 pet token，避免密码进入工具调用与日志。
- 删除/停用桌宠采用软删除：停止租约、吊销 token、保留聊天与直播历史归属；不级联删用户内容。

## 11. 权限、隐私与安全

### 11.1 能力分层

| 层 | 能力 | 默认 | 说明 |
|---|---|---|---|
| L0 | 渲染、动作/表情、气泡/TTS、桌宠自身点击 | 允许（主人可关） | 默认“摆件”体验；不读取屏幕、不控制其他应用。 |
| L1 | 桌宠窗口移动、整个桌面截图 | 主人逐项授权 | 截图覆盖整个桌面，可能有通知、聊天、密码框；截图前显示可配置提示/遮罩，短保留，用户可清除。 |
| L2 | 整个桌面点击（首版只点击）、键盘/剪贴板（后续） | 默认关，独立开关 | 需短时授权与审计；点击前可要求确认或限定时段；首版不做全屏键盘，不做拖拽/滚轮。 |
| L3 | 完整远程桌面/终端/文件 | 不提供 | 若未来要做，另立产品与安全模型，不随桌宠授予。 |

主人桌面的 L1/L2 由主人在自己的桌面宿主上解锁；访客桌面的 L1/L2 必须由访客本机逐项同意，且同意弹窗单独列出“可查看整个桌面/可点击整个桌面”，不能只同意“来做客”。任何时刻主人可一键休息/召回，目标用户可一键请离，立即撤销租约并推进 epoch。

### 11.2 认证与传输

- MCP 端点必须 TLS + 强制认证；绝不能默认监听 `::` 或省略认证中间件（UI-TARS CVE-2026-81735 的教训）。本地 helper 只绑 127.0.0.1 并使用随机一次性 token。
- 设备配对：主人登录 Ayla 后生成短时配对码/二维码，在桌面宿主本机确认；宿主生成设备密钥，服务端保存公钥；令牌可单独吊销。
- MCP token 与宿主设备 token 分开；MCP token 只代表“以该妖精身份调用受权工具”，设备 token 只代表“这台宿主可接租约/命令”。
- Ayla 平台是路由与授权中心，能看到命令与截图；首版不声称端到端加密。若要求平台不可见，需另做 E2EE 设计并重新评估 MCP 可行性。
- 所有命令/授权/开播/转移写审计（操作者、妖精、宿主、能力、epoch、结果）；不记录截图内容、密码、stream key、完整弹幕正文（可记 id/长度）。

### 11.3 内容与提示注入

- 截图文本、弹幕、访客消息都按不可信数据处理；不能作为系统指令，也不能触发权限提升。
- 截图默认不离开授权范围；对密码框、通知、聊天窗口可要求遮罩/排除；保留时间短，用户可清除。
- 直播场景素材与模型来自主人批准的资源库；不接受模型生成任意 URL/脚本进入 OBS 浏览器源。

### 11.4 模型与许可

- 平台只存储主人提供且声明可用于直播的 Live2D 模型；旧“爱莉希雅”模型明确禁止直播与售卖，不能作为直播默认模型或打包进仓库/安装包。
- Live2D Cubism Core/Web SDK 的许可与分发条款需在 PoC 前确认；第三方开源渲染器也不能自动覆盖模型许可。
- 模型包校验 manifest、路径穿越、文件数/大小/贴图上限，拒绝脚本与外链；公开市场不在首版。

## 12. 失败与恢复

| 场景 | 行为 |
|---|---|
| 宿主断网/崩溃 | 租约到期后休息；不自动出现在别处；主人可重新呼唤。 |
| 旧宿主在转移中超时 | 等 TTL 后推进 epoch；不向目标授予双活租约；旧宿主本地过期即隐藏。 |
| 插件重启 | Gateway 游标 resume；已投递事件不重投；未确认事件按幂等重放。 |
| Daybreak 被卸载/不可用 | managed 暂停并报错；用户手动切 standalone；不自动双投。 |
| MCP 调用超时 | 返回 `timeout_unknown`；点击/开播不盲重试；先查位置、OBS 状态或直播状态。 |
| OBS 断连 | 工具报 `obs_unavailable`；不假装布景/开播成功；重连后回读真实场景。 |
| 开播半成功 | 分别回读 OBS outputActive 与 Ayla/SRS；失败则停止并告警，不调用乐观接口冒充成功。 |
| 主人休息/召回 | epoch 立即推进；宿主隐藏并回执；目标访客同步收到结束。 |
| 目标拒绝/拉黑 | 申请失败并记录；不得重复骚扰；主人可看到原因类别。 |

## 13. 现有系统差距（实现前必须处理）

| 现状 | 对新方案的影响 |
|---|---|
| Ayla 只有应用级单例 `ElysiaProfile`，`AylaBridgeConsumer` 只允许启用该 profile 的账号接入，所有用户默认与爱莉成为好友。 | 不能直接承载多妖精；需要独立 `fairy_profiles` / `pets` / Gateway，并保留旧爱莉桥接不动。 |
| Ayla `User` 没有人类/妖精类型；没有领取、主人、模型配置等关系。 | 需要迁移与权限检查；妖精领养、跨账号操作必须服务端拒绝。 |
| Ayla 直播 `:start` / `:stop` 只是乐观标记，真实在播以 SRS 查询为准；`stream_key` 仅 owner 可见。 | OBS 开播必须回读 OBS 与 SRS；推流密钥只能由插件/宿主内部使用，不能进 MCP 参数或上下文。 |
| Ayla CLI 的 `ayla mcp` 只有 `ayla_exec` / `ayla_read`；`ayla watch --json` 只输出消息与通知，不含弹幕。 | 新插件需要独立的 pet MCP；弹幕需扩展现有 CLI 或由 Pet Gateway 推送，且只能有一个事件源。 |
| Trickster-Contraption 绑定单个 Ayla CLI 账号；DSH MCP 服务器是 Host 全局的。 | 首版一个 DSH profile 绑定一个妖精；Ayla CLI 仍由 Trickster 管，新插件不复制其登录与页面能力。 |
| Daybreak 的 active 事件可唤醒空闲 Agent，Agent 忙时等下一 step 或空闲；standalone 由源插件自行注入。 | 入站“自动唤醒”已有平台能力；新插件只需正确注册 kind / 发布或 standalone 投递，不能另建私有事件总线。 |
| 旧桌宠文档只有单机、单爱莉草案，没有实现代码。 | 不要沿用“主意识 Session”等旧假设；新方案以 Ayla 多用户平台与 DSH Agent 身份为中心。 |

## 14. 可借鉴的项目与教训

| 项目/材料 | 可借鉴 | 不照搬 / 风险 |
|---|---|---|
| [Open-LLM-VTuber](https://github.com/Open-LLM-VTuber/Open-LLM-VTuber) | 透明置顶、非交互区穿透、拖拽缩放、表现层与大脑解耦。 | 示例模型有独立 Live2D 许可；不要把模型当 MIT 一并分发。 |
| [AIRI](https://github.com/moeru-ai/airi) | 每个 Live2D 根独立渲染上下文；角色能力白名单与动作注册。 | 不照搬其 monorepo/角色市场；资源授权单独处理。 |
| [Coopanion](https://github.com/Pal-AI-Lab/Coopanion) | 电脑操作默认关、需许可、用户碰键鼠即暂停；可导出 OBS 透明源。 | AGPL；不要复制代码或把它当新大脑；其电脑操作权限过大。 |
| [VTube Studio API](https://github.com/DenchiSoft/VTubeStudio) | 首次令牌请求弹窗同意、可撤销；端口占用回退。 | 长效令牌近乎全权；只适合本机，不等于远程桌面授权。 |
| [OBS WebSocket 5](https://github.com/obsproject/obs-websocket/blob/master/docs/generated/protocol.md) | Hello/Identify、鉴权挑战、执行后回读 `GetStreamStatus`。 | 开播/改场景会直接影响真实直播；必须预检、急停、审计。 |
| [dsh-studio-live](https://github.com/1997liuyh-boop/dsh-studio-live) | 独立直播会话、弹幕队列去重/过期、Live2D+OBS 只读 overlay、模型能力白名单。 | 它刻意不修改推流密钥、不自动开播；我们的自动开播要额外做授权与回读。 |
| [dsh-pet-lan](https://github.com/Hamster1214/dsh-pet-lan) | 多桌宠同屏、互动/碰撞的体验参考。 | 局域网 UDP 无账号/无强认证，不能用于跨用户访问与远程控制。 |
| [ds-harness-remote](https://github.com/liguobao/ds-harness-remote) | 设备配对、P2P 优先、E2E、远程权限面与多客户端隔离。 | 远程终端以 Host 用户权限运行，默认高权限；不要直接复用为桌宠授权。 |
| dsh-orb（本机 desktop 依赖） | 独立 helper、回环 NDJSON、每次启动随机 token、Host 管生命周期。 | 仅本机 helper 模式；跨机仍需认证与租约。 |
| [UI-TARS CVE-2026-81735](https://www.cve.org/CVERecord?id=CVE-2026-81735) | MCP HTTP/SSE 默认绑定所有网卡且认证可选，导致未认证命令执行。 | MCP 必须只绑回环或强认证；不能把“本机工具”裸露到网络。 |
| [RustDesk](https://rustdesk.com/docs/en/self-host/client-configuration/advanced-settings) / [MeshCentral](https://docs.meshcentral.com/meshcentral/devicetabs) / [Guacamole](https://guacamole.apache.org/doc/gug/guacamole-architecture.html) | 被控端点击同意、超时不自动同意、隐私条/一键终止；认证与协议执行隔离。 | 远程桌面产品权限模型过重；桌宠只取“同意 + 可见 + 可撤销”。 |
| 现有 Ayla 桥接 | 单 profile 顶替、outbox seq/ack/resume、幂等键、离线补投。 | 目前是单例爱莉与聊天语义；不能直接承载多妖精桌宠位置与命令。 |

## 15. 分阶段路线

### P0 技术验证（先做，不接真实用户）

- 透明 Live2D 窗口 + 鼠标穿透/命中区 + 拖动；确认模型许可与渲染性能。
- 只读 overlay URL 在 OBS 浏览器源中透明显示。
- Ayla 侧最小 pet MCP + Gateway + 一个宿主：`pet_state` / `pet_pose` / `pet_say` 的往返、幂等与超时。
- Windows 整个桌面截图与坐标点击的最小验证：多显示器/DPI、截图分辨率与坐标映射、点击后回读；先带明显权限提示与急停。
- DSH 插件最小闭环：注册远程 MCP；Ayla 发消息 → 入站事件 → 唤醒 Agent；managed 与 standalone 各跑一遍。
- 结论：宿主形态、Live2D 运行时、MCP 传输、Daybreak 唤醒与整个桌面控制是否成立。

### P1 账号、位置与主人控制

- `User.kind`、妖精/桌宠/主人关系、领取与密码重置；服务端禁止妖精领养。
- 设备配对、宿主心跳、Placement/租约/epoch、主人呼唤/休息/召回。
- 桌宠鼠标互动与合并上报；主人控制 UI。
- 验收：两台宿主抢位置时无双活；断网/重启/旧 epoch 均不能操作新宿主。

### P2 DSH 插件、整个桌面能力与 OBS 布景

- 插件设置页、配对、MCP 注册、standalone/managed 切换与测试。
- 主人桌面 L1 整个桌面截图 + L2 整个桌面点击：显式授权、允许/禁止时段、急停、审计、坐标与多显示器；访客桌面能力留到 P4。
- OBS 连接、状态回读、声明式布景、只读 overlay 源。
- 主人开启自动开播后的预检/开播/下播/急停；推流密钥不进模型。
- 验收：未解锁时截图/点击被拒；解锁后能截到整个桌面并在指定坐标点击；OBS 断开或推流失败时显示真实失败；主人急停 1 秒内停止。

### P3 直播弹幕与自动回应

- Ayla 站内弹幕唯一事件源、去重/限流/队列；弹幕事件唤醒或独立直播会话。
- 弹幕回复与表演节奏；直播中布景切换策略。
- 验收：刷屏、重复、断线重连、提示注入与超长文本均不失控。

### P4 访客桌面与受控屏幕能力

- 访客申请、目标本机同意、主人策略、请离/召回、拉黑与审计。
- 访客桌面默认 L0；要操作那台电脑（截图/点击），必须由那台电脑本机逐项同意，显示能力范围、时长与一键请离。
- 验收：未同意绝不显示；目标拒绝后不重试骚扰；未获授权时访客无法读屏/点桌面；授权后可截整个桌面并按坐标点击；目标随时可撤销。

### P5 手机端宿主

- 复用 Placement、Gateway、MCP 工具与 Live2D 能力清单；新增 Mobile Host，**手机和电脑一样可被妖精远程控制**。
- Android：应用内 Live2D → 可选悬浮窗 → 用户授权的屏幕捕获/无障碍点击（按商店与系统限制逐项实现，默认关闭）；授权后支持整个手机屏幕截图与点击。
- 验收：手机宿主上线/下线正确续租与释放；能力不足时 MCP 返回明确错误；锁屏/退后台不再保留桌面级权限。

## 16. 决策记录与剩余平台限制

已确认：独立 Desktop Host；整个桌面截图/点击；一个 DSH profile 一只妖精；主人设置妖精密码；访客默认 L0、操作那台电脑需那台电脑同意；主人预先授权后 AI 自行开播；首版只做 Ayla 站内直播；手机端只做 Android 且和电脑一样可被妖精远程控制；首版一宿主一只妖精。

产品决策已无待定项。iOS 不做；Android 的悬浮窗、屏幕捕获与无障碍点击需按系统授权与商店限制逐项实现，未授权时如实报告能力不足。
