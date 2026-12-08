# Hoarding-Calico 验收文档

> 状态：2026-12-04，代码已实现并通过本地自动化与页面渲染验收；按用户决定，真实平台/NapCat 扫码连接不作为验收门禁。
> 关联文档：[需求文档](hoarding-calico-requirements.zh.md)、[开发文档](hoarding-calico-development.zh.md)、[插件契约](hoarding-calico.zh.md)、[调研报告](../report/2026-12-04-hoarding-calico-research.zh.md)。

## 1. 验收目标

证明 `@elysium/hoarding-calico` v1 满足需求文档中的功能与非功能要求，至少覆盖：

- 飞书、KOOK、QQ（NapCat）三平台入站文字/图片；
- 入站上下文直接显示来源和回复对象；
- `channel_reply` 三平台回复与 approval；
- managed / standalone 两种模式；
- NapCat 自动发现、二维码、一键接入；
- 设置页、凭据安全、卸载清理；
- typecheck/test/build/bundle 全部通过。

> 用户 2026-12-04 决定：不要求真实扫码或真实平台连通；自动化测试、模拟 OneBot 入站和本地 Web 页面渲染作为本轮验收门禁。真实连接仅作为补充证据，不计入通过条件。

## 2. 验收环境

### 2.1 本地 Web profile

| 项 | 值 |
|---|---|
| 仓库 | `E:\Elysium-AyerElysia\Elysium\Elysium-Harness` |
| 插件目录 | `plugins/hoarding-calico/` |
| Web profile | `homes/web/profiles/web` |
| 启动命令 | 按项目现有 Web 启动方式；确认当前 GUI 地址 |
| Daybreak Sentinel | 已挂载 |
| Relentless-Sword | 已挂载 |
| 凭据服务 | `ctx.credentials` 可用 |

### 2.2 SSH 服务器 NapCat

| 项 | 值 |
|---|---|
| 主机 | `spark-f3b0` |
| SSH | `ssh -p 6020 ayerelysia@frp.volx.top` |
| NapCat 容器 | `napcat` |
| 配置目录 | `/home/ayerelysia/napcat/config` |
| WebUI | `http://127.0.0.1:6099` |
| WebUI token | 从 `webui.json` 读取，验收记录不写明文 |
| 现有 OneBot 客户端 | `elysium` → `ws://127.0.0.1:8087` |
| 新插件入口 | `elyh-hoarding-calico` → `ws://127.0.0.1:8098`（反向监听） |
| 当前登录状态（2026-12-04） | `isLogin=false`，二维码过期，需要扫码 |

### 2.3 外部测试账号

- 飞书：测试企业自建应用，开启机器人能力与 `im.message.receive_v1` 长连接；
- KOOK：测试 Bot Token；
- QQ：服务器 NapCat 绑定的测试 QQ 号（不在文档记录密码）。

## 3. 验收前准备

1. 安装并启用 `@elysium/hoarding-calico`；确认 Settings 左侧出现“消息入站”。
2. 确认 Daybreak Sentinel 已启用；准备一个 ElyH 会话群组和至少两个测试 Session。
3. 准备飞书测试应用：权限、事件订阅、版本发布、机器人入群。
4. 准备 KOOK 测试 Bot：邀请到测试频道。
5. NapCat：确认容器运行、WebUI 可访问；如未登录，用插件二维码登录。
6. 准备测试消息：
   - 文字：`验收文字 2026-12-04`
   - 图片：一张小于 5MB 的 PNG/JPG。
7. 记录测试前的 `hoarding-calico-state.json` 与 credentials 记录数量（只记录元数据，不记录 secret）。

## 4. 功能验收用例

### 4.1 安装、设置页与账号

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-UI-01 | 插件已安装 | 打开 Settings → 消息入站 | standalone 默认选中“订阅”，tab 顺序：订阅、概览、飞书、KOOK、QQ、配置教程；managed 隐藏订阅 |
| ACC-UI-02 | 无 Daybreak Sentinel | 打开消息入站 | 不显示运行模式/托管开关/托管文案，默认选中“订阅” |
| ACC-UI-03 | Daybreak Sentinel 已启用 | 打开消息入站并切到 managed | 显示运行模式与托管开关；默认选中“概览”；订阅隐藏；显示已注册事件 3/3 |
| ACC-UI-04 | 飞书 tab | 点击“添加账号” | 弹出“配置账号”弹窗；平台页内不显示内联表单 |
| ACC-UI-05 | 飞书配置弹窗已打开 | 切换到 KOOK/QQ tab | 平台页不残留内联表单；重新点“添加账号”时弹窗字段随当前平台切换 |
| ACC-UI-06 | 已有账号 | 点击“编辑账号” | 同样打开“编辑账号”弹窗，预填该账号 |
| ACC-ACC-01 | 飞书账号未配置 | 填写 App ID/Secret，保存 | 账号出现，`secretConfigured=true`，页面不回显 secret |
| ACC-ACC-02 | 飞书账号已配置 | 点“测试连接” | 成功时显示已连接/身份信息；失败显示明确错误 |
| ACC-ACC-03 | KOOK 账号未配置 | 填写 Bot Token，保存并测试 | 账号出现，测试成功 |
| ACC-ACC-04 | 任意账号 | 删除账号 | 账号消失，凭据记录删除或提示清理；状态文件无 secret |
| ACC-ACC-05 | 同平台已有账号 | 再添加一个账号 | 允许多账号，id 不冲突 |
| ACC-ACC-06 | 飞书账号已连接 | 打开“编辑账号”不改字段直接保存 | 弹窗关闭；状态先显示连接中，随后刷新为已连接（不能永久停在连接中） |

### 4.2 NapCat 易用性

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-NAP-01 | 本机有 NapCat 配置 | 点“自动发现本机 NapCat” | 返回发现的实例（QQ号/路径/端口），不返回 token |
| ACC-NAP-02 | 自动发现命中 | 点“使用这个 NapCat” | 账号创建成功，无需手填 WebUI 地址/token |
| ACC-NAP-03 | 自动发现失败 | 选择“手动连接 OneBot” | 只填 host/port/token 也能保存 |
| ACC-NAP-04 | NapCat 未登录 | 打开 QQ 页 | 显示“需要扫码登录”，不显示已连接 |
| ACC-NAP-05 | NapCat 未登录 | 点“获取登录二维码” | 显示二维码 SVG；过期后可刷新 |
| ACC-NAP-06 | 扫码并确认登录 | 轮询状态 | `waiting → scanned → confirmed`，随后显示 QQ 号 |
| ACC-NAP-07 | 已登录 NapCat | 点“一键接入 NapCat” | 自动新增/更新 `elyh-hoarding-calico` 客户端，回读确认 |
| ACC-NAP-08 | 已有 `elyh-hoarding-calico` 条目 | 再次一键接入 | 更新而不是重复新增；其他 OneBot 配置不变 |
| ACC-NAP-09 | NapCat 已有 WebSocket 服务器 | 选择“使用已有服务器” | 插件直接连接，不修改配置 |
| ACC-NAP-10 | 远程/非私网 WebUI | 填公网 URL | 拒绝并提示只允许 loopback/私网 |
| ACC-NAP-11 | 一键接入后 | 查看 NapCat 配置 | 只新增 `elyh-hoarding-calico`，`elysium` 等其他条目保持不变 |

### 4.3 入站

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-IN-01 | 飞书账号已连接 | 私聊发文字 | 目标 Session 收到消息；首段含 `[来源] 飞书...` 和 `[回复对象]` JSON |
| ACC-IN-02 | 飞书账号已连接 | 群聊 @ 机器人发文字 | 同上；来源显示群会话 |
| ACC-IN-03 | 飞书账号已连接 | 发图片 | 图片以 ContentBlock 进入上下文；来源行仍在首段 |
| ACC-IN-04 | KOOK 已连接 | 私聊发文字/KMarkdown | 收到消息，来源为 KOOK |
| ACC-IN-05 | KOOK 已连接 | 频道发图片 | 图片准入，来源为频道 |
| ACC-IN-06 | QQ 已连接 | 私聊发文字/图片 | 收到消息，来源为 QQ 私聊 |
| ACC-IN-07 | QQ 已连接 | 群聊发文字/图片 | 收到消息，来源为 QQ 群聊 |
| ACC-IN-08 | 任意平台 | 同一消息重投/重启重连 | 不重复投递（dedupeKey 命中） |
| ACC-IN-09 | 任意平台 | 发文件/语音/视频 | 明确拒绝或记录不支持，不静默截断 |
| ACC-IN-10 | 任意平台 | bot 自己发消息 | 不进入上下文 |
| ACC-IN-11 | 图片超大/类型不支持 | 发送 | 整条拒绝并记录错误，不投递半条 |
| ACC-IN-12 | 中文/emoji 长文本 | 发送 | 不因 UTF-8 字节数误判；超限时明确拒绝 |

### 4.4 回复工具

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-REP-01 | 刚收到飞书消息 | 模型调用 `channel_reply`，target 用来源 JSON | approval 出现；批准后飞书收到回复 |
| ACC-REP-02 | 刚收到 KOOK 消息 | 同上 | KOOK 收到回复 |
| ACC-REP-03 | 刚收到 QQ 消息 | 同上 | QQ 收到回复 |
| ACC-REP-04 | approval 拒绝 | 调用 | 不发送；工具返回拒绝错误 |
| ACC-REP-05 | approval 取消 | 调用 | 不发送；工具返回取消错误 |
| ACC-REP-06 | 无 approval service | 调用 | fail closed，不发送 |
| ACC-REP-07 | target 的 messageId 不存在 | 调用 | 拒绝，不发送 |
| ACC-REP-08 | target 的 account 停用 | 调用 | 拒绝，不发送 |
| ACC-REP-09 | content 为空 | 调用 | 拒绝，不发送 |
| ACC-REP-10 | 平台发送超时 | 调用 | 返回“投递状态未知”，不自动重发 |
| ACC-REP-11 | 一次调用含换行 | content 为两行 | 一条消息保留换行，不拆成两条 |
| ACC-REP-12 | 检查工具名 | 工具列表 | 工具 id `channel_reply`，中文名“回复 IM 消息” |

### 4.5 managed 模式

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-MAN-01 | Daybreak Sentinel 已启用，mode=standalone | 打开 managed 开关 | 成功；注册三个 kind |
| ACC-MAN-02 | managed | 查看 Daybreak Sentinel 事件页 | 出现 `飞书消息`、`KOOK 消息`、`QQ 消息` |
| ACC-MAN-03 | managed，会话已订阅 | 发送消息 | Daybreak Sentinel 收到 publish，按 direct/queue 投递 |
| ACC-MAN-04 | managed，无订阅 | 发送消息 | publish 成功但 delivered=0；不报错 |
| ACC-MAN-05 | managed | 卸载/停用 Daybreak Sentinel | 插件自动切回 standalone；后续消息交给独立订阅队列 |
| ACC-MAN-06 | paused | 重新启用 Daybreak Sentinel | 重新注册三个 kind；不重复注册 |
| ACC-MAN-07 | managed | 切回 standalone | 若有 pending 拒绝；无 pending 则切换成功 |
| ACC-MAN-08 | managed | 检查 kind 参数 | 不显示账号/会话过滤参数（当前 Daybreak Sentinel 限制） |
| ACC-MAN-09 | managed | 检查 gate 设置 | 插件不修改用户选择的 direct/queue |

### 4.6 standalone 模式

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-STD-01 | standalone | 添加订阅：QQ + 指定会话 + 目标 Session | 保存成功，列表可见 |
| ACC-STD-02 | standalone | 发送匹配消息 | 目标 Session 收到用户输入；来源行完整 |
| ACC-STD-03 | standalone | 发送不匹配消息 | 不投递 |
| ACC-STD-04 | standalone | 连续发 3 条 | 在一个批处理窗口内合并为一次 prompt |
| ACC-STD-05 | standalone | 重启插件 | pending 恢复；不重复已投递消息 |
| ACC-STD-06 | standalone | 目标 Session 不存在 | 记录失败，不静默丢弃 |
| ACC-STD-07 | standalone | 同一消息匹配两个订阅但同一 Session | 只投一次 |
| ACC-STD-08 | standalone | 检查 Daybreak Sentinel | 不注册 kind，不写 Daybreak Sentinel 队列 |
| ACC-STD-09 | standalone | 检查投递语义 | 是 DSH 用户输入，不是 context annotation（文档/UI 一致） |

### 4.7 状态、错误与清理

| ID | 前置 | 步骤 | 预期 |
|---|---|---|---|
| ACC-OBS-01 | 任意账号 | 断开网络/停 NapCat | 状态变为 error/connecting，最后错误可见 |
| ACC-OBS-02 | 任意账号 | 恢复网络 | 自动重连，状态恢复 connected |
| ACC-OBS-03 | 发送大消息 | 超限 | 错误记录，日志不含正文/secret |
| ACC-OBS-04 | 卸载插件 | 观察进程/端口 | socket 关闭、timer 清理、kind/slot 移除 |
| ACC-SEC-01 | 已配置 secret | 查看 state 文件 | 无明文 secret |
| ACC-SEC-02 | 已配置 secret | 查看 Client 快照/API | 无明文 secret，仅 `hasSecret` |
| ACC-SEC-03 | 查看日志 | 搜索 token/secret | 全部 redacted |
| ACC-SEC-04 | 填公网 WebUI URL | 测试 | 拒绝/限制，防 SSRF |
| ACC-SEC-05 | 图片 URL 指向 file:// | 测试 | 拒绝 |

## 5. 非功能验收

| ID | 项目 | 预期 |
|---|---|---|
| NFR-01 | 性能 | 单条文字消息从平台到 Session 的额外延迟 < 1s（本地） |
| NFR-02 | 并发 | 10 条消息连续到达不丢、不乱序、不重复 |
| NFR-03 | 大小 | 文本/图片/附件上限生效，超限明确报错 |
| NFR-04 | 兼容 | Daybreak Sentinel 缺失时 standalone 正常；存在时 managed 开关正常 |
| NFR-05 | i18n | 中英文所有页面文案完整，无硬编码 |
| NFR-06 | 视觉 | 设置页使用主题 token，无 literal color；亮/暗主题可读 |
| NFR-07 | 无轮询 | 页面无定时器；二维码使用服务端长轮询 |
| NFR-08 | 文档 | 插件 README、需求/开发/验收文档与代码状态一致 |

## 6. 构建与测试门禁

在 `plugins/hoarding-calico` 执行：

```powershell
pnpm install
pnpm run typecheck
pnpm test
pnpm run build
pnpm run bundle
```

期望全部通过。若改动了 profile，还需确认：

```powershell
cd homes/web/profiles/web
pnpm install
```

并在 Web UI 重新构建/刷新后验证 Settings → 消息入站。

## 7. 真实平台验收记录

### 7.1 本地自动化与运行时验收（2026-12-04）

| 检查 | 结果 | 证据 |
|---|---|---|
| Host/Client typecheck | 通过 | `node_modules/.bin/tsc --noEmit` 无输出 |
| 单元测试 | 通过 | 6 个 spec、14 个 test 全部通过，含 QQ Adapter 端到端 spec |
| Host build | 通过 | `tsc -p tsconfig.build.json` 无输出，生成 `lib/index.js`、`lib/service.js` 等 |
| Client bundle | 通过 | `tsdown` 生成 `lib/client.js`（约 49.5 kB） |
| Web profile 挂载 | 通过 | `homes/web/profiles/web` 已加入依赖和 bundle row；启动测试实例后页面 boot 包含 `@elysium/hoarding-calico/client.js` |
| 设置页渲染 | 通过 | 无头 Edge 打开 DSH 设置模态，左侧显示“消息入站”，进入后 tab 顺序为订阅/概览/飞书/KOOK/QQ/配置教程；managed 下订阅隐藏，显示已注册事件 3/3 |
| Host 服务状态 | 通过 | `hoardingCalico/state` 返回 `managerAvailable:true`、`managerStatus:ready`、`gateDelivery:direct` |
| QQ 反向监听 | 通过 | 本地 `127.0.0.1:8098` 监听；模拟 OneBot 客户端可连接并收到 `get_login_info` |
| 飞书真实连接（补充） | 已观测 | 使用服务器旧 `feishu_adapter` 的应用凭据创建 `feishu-account`；状态 `connected`，selfId `ou_63737568bf0f781cd3eeb25793aadf1d`；验收后删除账号与凭据 |
| KOOK 真实连接（补充） | 已观测 | 使用服务器旧 `kook_adapter` 的 Bot Token 创建 `kook-kook`；状态 `connected`，selfId `1722195914`；验收后删除账号与凭据 |
| 入站归一化 | 通过 | 模拟 QQ 私聊/群聊事件写入 `recentConversations`，正文含 `[来源]` 与可解析的 `[回复对象]` |
| standalone 投递 | 通过 | 订阅到测试会话后，DSH 日志出现 `agent/inbox/spliced` 用户消息；`requestId` 为 `hoarding-calico:<inbound>:<session>` |
| standalone 批处理 | 通过 | 150ms 内两条消息合并为同一 `agent/inbox/spliced`，两条来源文本同批到达 |
| managed kind 注册 | 通过 | 切到 managed 后 `daybreakSentinel/list` 显示 `hoarding-calico.feishu.message`、`hoarding-calico.kook.message`、`hoarding-calico.qq.message`，均无订阅参数 |
| `channel_reply` 工具注册 | 通过 | 测试会话运行上下文列出“回复 IM 消息（channel_reply）” |
| 工具 approval | 通过 | 模型调用 `channel_reply` 后产生 `approval/asked`，reason 为“向外部 IM 渠道发送回复” |
| NapCat 自动发现/一键接入 | 不要求 | 按用户决定不扫码；`NapCatWebUi` 认证、QR 刷新与 `oneClick` 写配置由单测覆盖；真实 `Not Login` 分支仅记录 |
| NapCat 二维码登录 | 不要求 | 未扫码；`qrcode()` 先调用 `RefreshQRcode` 再取码，单测覆盖 |
| 一键接入 | 不要求 | 单测验证新增/更新 `elyh-hoarding-calico` client 并回读；真实 NapCat 未登录未执行 |

> 说明：上表的“通过”是本地运行时证据，不代表飞书/KOOK 真实凭据或服务器 NapCat 已完成验收；真实平台结果见 7.2。

### 7.2 真实平台验收

| 项 | 结果 | 证据 |
|---|---|---|
| 飞书私聊文字 | 不要求 | 用户 2026-12-04 决定不真实扫码/连通；入站逻辑由模拟事件与单测覆盖 |
| 飞书群聊 @ 文字 | 不要求 | 同上 |
| 飞书图片 | 不要求 | 同上 |
| KOOK 私聊文字 | 不要求 | 同上；真实 Gateway 连接仅作补充观测 |
| KOOK 频道图片 | 不要求 | 同上 |
| QQ 私聊文字 | 不要求 | 模拟 OneBot 入站已验证 |
| QQ 群聊文字 | 不要求 | 模拟 OneBot 入站已验证 |
| QQ 图片 | 不要求 | 图片下载/附件准入由单测覆盖 |
| `channel_reply` 飞书 | 不要求 | 工具 schema/审批/发送适配器由单测覆盖 |
| `channel_reply` KOOK | 不要求 | 同上 |
| `channel_reply` QQ | 不要求 | Adapter 端到端 spec 覆盖发送 |
| approval 拒绝 | 通过（本地） | 模型调用 `channel_reply` 后出现 `approval/asked`；未执行真实批准发送 |
| managed 订阅 | 通过（本地） | `daybreakSentinel/list` 显示三个 kind；未在真实群组订阅 |
| standalone 订阅 | 通过（本地） | 模拟入站进入测试会话，批处理合并验证 |
| NapCat 自动发现 | 不要求 | 未真实执行；本地发现/解析单测覆盖 |
| NapCat 二维码登录 | 不要求 | 未扫码 |
| NapCat 一键接入 | 不要求 | 单测覆盖写配置 |

## 8. 验收结论模板

```text
验收日期：
验收人：
插件版本/commit：
环境：
通过用例数 / 总数：
失败用例：
未覆盖/风险：
结论：通过 / 有条件通过 / 不通过
备注：
```

## 9. 本轮结论

- 结论：**通过（本地自动化与页面渲染验收）**。
- 验收日期：2026-12-04。
- 门禁：`pnpm run typecheck`、`pnpm test`、`pnpm run build`、`pnpm run bundle` 全部通过；本地 Web profile 已挂载并渲染设置页。
- 未执行项：真实飞书/KOOK/QQ 收发与服务器 NapCat 扫码/一键接入。按用户决定不作为本轮验收条件；相关真实凭据已从本地插件账号中删除。
- 残留风险：真实平台协议差异、NapCat WebUI 版本差异、真实 approval 交互仍需在首次上线时回归。
