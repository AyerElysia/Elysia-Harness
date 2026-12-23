# Elysium/Vicissitude-Plume（渡尘之羽）

> 状态：2026-12-22，**已实现**（Host + Client 同包；`typecheck`、`test`、`build`、`bundle` 通过，含真实 DSH ToolsService/AgentLoop 集成测试；**未做**运行中 GUI 的真实浏览器交互、真实托管远程认证、进程 kill 注入验收。已加入 Web profile 的依赖与 bundle 清单，需 DSH 重载/重启后生效）。
> 需求：[Vicissitude-Plume 需求文档](../architecture/llm-wiki/REQUIREMENTS.zh.md) · 开发：[开发文档](../architecture/llm-wiki/DEVELOPMENT.zh.md) · 架构：[插件架构图](../architecture/llm-wiki/diagrams/plugin-architecture.png)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Vicissitude-Plume（渡尘之羽） |
| 包名 | `@trisetide/vicissitude-plume` |
| 插件 id | `vicissitude-plume` |
| 目录 | `vicissitude-plume/`（ElyH 根目录下的独立 git 子模块） |
| 仓库 | `https://github.com/TriSeTide/dsh-vicissitude-plume` |
| 角色 | 泛用 DSH 多仓库 LLM Wiki：仓库配置、顶部会话选库、5 个模型工具、侧栏只读浏览页、设置页 |
| DSH 兼容 | `^0.3.0-rc.4` / Node `^24.22.3 || >=26.13.1` |
| 当前状态 | 已实现（v0.2.0；Host 服务 + Web Client；已加入 Web profile bundles） |

这是通用插件，不是 ElyH 专用组件。它不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego 或会话群组，也不要求安装任何其它 ElyH 插件。

## 2. 职责与非职责

**职责：**

- 管理多个 Wiki 仓库配置；为每个仓库引用共享或独立的 Git 凭据（HTTPS 访问令牌或密码保存在 DSH credentials，并可选保存归一化的 Git 服务器地址 `host`；SSH 委托 ssh-agent）。支持 `loginCredential` 通过系统 Git 凭据助手登录并保存令牌，失败保留凭据并由通用 Token 教程兜底。
- 校验并初始化空仓库；已存在的合法 Wiki 仓库直接接入；非空普通目录或普通 Git 仓库拒绝自动初始化。
- 记录 `sessionId → repoId | null`，并保存每个工作区最近一次改变过的选择供新会话继承。
- 在会话顶部提供 compact 的仓库下拉选择器：空白新会话页注册 `conversation.hero.options`（order 35），已有会话标题栏右侧注册 `conversation.session.header.utilities`（order 85，位于群组选择器 order 90 左侧）；不注册 `conversation.input.left`。界面用 Wiki 书本图标 + 当前仓库文字 + chevron 的 `Menu` 下拉，默认“不使用 Wiki”，菜单列出不使用项、仓库名称/状态和不可用项，失败可重试。Settings 仅保留“Wiki 记忆”一个 section；只读浏览页移到左侧栏 main panel（`sidebar.panellist` + `main`，id `vicissitude-plume-browser`，sidebar order 32）。 添加/编辑仓库与凭据均使用可访问弹窗表单（`role=dialog`/`aria-modal`/唯一 `aria-labelledby` 标题 id、首字段聚焦、Tab 焦点陷阱、Escape/遮罩关闭、焦点还原、busy 禁止关闭、关闭清空状态）；保存/测试连接反馈在弹窗内显示，成功自动关闭，失败保留输入并显示错误。
- 注册 `wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint` 五个普通全局工具；按会话是否选库控制本插件这一层可用性。
- 以 Git + Markdown 为权威原文/版本，每个仓库独立的 `.cache/llm-wiki/search.sqlite` 为派生搜索缓存（SQLite FTS5 trigram，使用内置 `node:sqlite`）。
- 提交成功后按仓库设置自动非强制 push；push 失败保留本地 commit 并显示待同步；远程分叉时停止并标记 diverged。

**非职责：**

- 不创建 Session，不管理预设，不做“记忆 Session / 学习 Session / 谁可以写”。
- 不提供工具的逐项开关；现有工具管理插件的行为不变。
- 不做 `wiki_request_review`、上下文事件订阅、时间引擎或 Daybreak-Sentinel 适配。
- 不自动总结或生成记忆，不做向量/知识图谱，不跨仓库搜索，不写 `SOUL.md` / `USER.md` / `MEMORY.md`。
- 不修改 `dsh/`，不自动 pull/rebase/force push，不自动迁移旧 `Data/workspace`。

## 3. 包内结构（实际）

```text
vicissitude-plume/
  package.json  cordis.patch.yml  README.md  README.en.md
  tsconfig.base.json  tsconfig.base.client.json  tsconfig.json  tsconfig.build.json
  tsdown.config.ts  vitest.config.ts  vitest.shared.ts
  build/                    # 随包的 DSH Client closure-factory 打包预设
  src/
    index.ts                # Host 入口：name / inject / Config / apply
    errors.ts  types.ts  state.ts  service.ts  tools.ts
    repo/                   # manager, init, git, gitRepo, exec, credentials, host, reconcile
    session/                # locator, bindings, tool-gate
    wiki/                   # pages, snapshot, search, service, commit
    client/                 # index, api, locales, RepoPicker, WikiIcon, SettingsPage, WikiBrowserPage
  tests/                    # host, repo, wiki, recovery, session, integration, credential-login, client/client-ui/protocol spec（真实 Git/状态/Cordis + jsdom）
```

Host 用 `tsc` 构建到 `lib/index.js`；Client 由 `tsdown` 使用 vendored DSH Client 预设打包到 `lib/client.js`（browser closure factory，由 DSH roster 自动加载）。

## 4. 事件 / 触发器

没有自有上下文事件 kind，也不发布 Daybreak-Sentinel 事件。使用：

- `session/created`：为新会话创建初始绑定（继承工作区默认）；
- `agent/created` / `agent/disposed`：维护每个 live Agent 的会话级 `tools.restrict({ deny: [五个 wiki 工具] })`，绑定为 null 时安装，选库后释放，卸载/销毁时释放；
- `agent/pre-step`：在步骤开始捕获当前绑定到该步骤的 pin；模型工具调用与页面切换只读此处 pin（无 toolStep 的直接调用回退到当前绑定），因此选库变更从下一步生效；
- UI RPC（选择仓库、添加/编辑仓库等）由 Connection RPC 触发；界面用 `settings.section`（仅 “Wiki 记忆”）、`main` + `sidebar.panellist`（Wiki 浏览）、`conversation.hero.options` 与 `conversation.session.header.utilities`（顶部选库）呈现；
- Client 侧同源刷新事件（window event + BroadcastChannel）用于本插件写入后互相唤醒；不使用定时器、不轮询。

## 5. 工具与 RPC

**模型工具（固定 5 个，均为普通全局工具，`host: 'independent'`）：**

| 工具 | 中文名 | 作用 |
|---|---|---|
| `wiki_search` | 搜索记忆 | 在当前仓库的 FTS 缓存（缺失/损坏/过期时从 HEAD 重建）中找候选；返回 pageId、标题、路径、当前 blob revision、摘要、命中字段；默认只搜 active，可 `includeArchived`，支持 kind 与 after/before 过滤 |
| `wiki_read` | 读取记忆 | 输入 pageId 或 sourceId；返回正文/来源、当前或旧 blob/commit 版本、链接/反链、来源引用；offset/limit 续读（默认 12000、上限 40000 字符） |
| `wiki_commit` | 提交记忆 | 唯一写入口；一个非空操作数组（create/revise/archive/restore）形成一个 Git commit；支持同批 `tempKey` 与 `[[~tempKey|label]]` 解析、别名/链接/来源校验、`baseRevision` 冲突整批拒绝、幂等键重放；安全 reconcile 不覆盖本地用户改动 |
| `wiki_history` | 记忆历史 | 按 pageId 列该页的 Git 提交链：commit、revision / previousRevision、时间、作者、`Actor-Session`、subject、diff（截断 6000 字符）；offset/limit 分页 |
| `wiki_lint` | 检查记忆 | 只读结构化检查：`dangling_link`、`invalid_link`、`missing_source`、`duplicate_alias`、`index_missing`、`index_omission`、`fts_missing`、`cache_stale`、`cache_corrupt` 等；另返回 advisory 候选；不改正文 |

**界面 RPC（`vicissitudePlume/*`，Client 只用 `connection.rpc.call('/api', endpoint, { args }, signal)`）：**

- `state`、`addRepo`、`updateRepo`、`deleteRepo`、`retrySync`、`repairRepo`（安全重试待修复状态）、`testConnection`、`testRepo`；
- `addCredential`、`updateCredential`、`setCredentialSecret`、`clearCredentialSecret`、`deleteCredential`、`loginCredential`（系统 Git 凭据助手登录；返回 `{ok, message, code?, snapshot}`，不返回密码）；
- `getSessionRepo`、`setSessionRepo`；
- `browse`、`browserSearch`、`browserRead`、`browserHistory`、`browserLint`（只读浏览页使用）。

## 6. standalone / managed

不适用。本插件不是外部事件源，没有 managedBy 或 manage 开关；不依赖 Daybreak-Sentinel，也不提供 standalone 事件投递。

## 7. 状态与持久化

- 插件状态：`dshHomePath('vicissitude-plume')` 下 `repositories.json`（配置 + sync/recovery + `pendingReconcile` old/new HEAD 对）、`credentials.json`（credentialId/名称/类型/username/host，无访问令牌或密码；旧数据缺 host 归一化为 null）、`session-bindings.json`、`workspace-defaults.json`。写文件使用临时文件+rename，串行队列互斥。插件不再保存固定提交身份；遗留 `git-identity.json` 不读取、不改写。
- 每个 Wiki 仓库：`llm-wiki.json`、`.gitignore`、`wiki/**.md`、`sources/`、`raw/`、`.git/`；搜索缓存位于被忽略的 `.cache/llm-wiki/search.sqlite`。
- `host`：HTTPS 凭据的 Git 服务器地址（可选，域名或 URL，归一化为小写 hostname[:port]，拒绝非 https URL 与 URL 中 userinfo）；凭据编辑可补填旧条目的 host，凭据快照只含 host 与 `secretSet`。
- HTTPS 用户名：`username` 对 HTTPS 必填（`CredentialService.create/update` 空/纯空白 → `WIKI_INVALID_INPUT`），SSH 可留空；Client 表单对 HTTPS 标 `required`/`aria-required`、提示“HTTPS 必填；SSH 可留空。”且空用户名禁用保存。旧 `CredentialMeta` 的 `username=null` 仍可读/显示，编辑 HTTPS 重新保存需补用户名。
- 访问令牌与密码：只通过 `ctx.credentials.modifyRecord()` 写入 scope `vicissitude-plume` 的 grant record；HTTPS 通过仅在子进程环境里的随机 helper 读取，不写任何文件。`loginCredential(credentialId)` 校验 credential 为 HTTPS 且 host 非空；在 `stateDir/git-login` 的安全 cwd 用 `GIT_CEILING_DIRECTORIES` 阻断父仓库发现，运行系统配置的 `git credential fill`（不加 `-c credential.helper=`，不使用已存 secret 的 askpass；stdin 含 protocol=https、host、username；env 覆盖 `GIT_TERMINAL_PROMPT=1`、`GCM_INTERACTIVE=always`；timeout 120s）。成功后解析 username/password（密码只在内存，不返回/不记录/不回显），经 `CredentialService.setSecret` 存入 DSH 凭据服务并必要时补全 username；失败/取消/无 helper/超时保留已创建凭据，返回结构化 `{ok:false, code, message, snapshot}`。SSH 不存密码（使用系统 ssh-agent）。
- 远程仓库在本机 `stateDir/repos/<repoId>` 用 `git init` + `git remote add origin` + `ls-remote`/`fetch`/`checkout -B` 接入（不是 `git clone`）；本地仓库直接指向原路径。删除仓库配置不删除仓库文件或 clone。
- 额外审计 trailer：`Actor-Session:`、`Idempotency-Key:`、`Request-Fingerprint:`（sha256，用于同键异请求检测）。
- 提交身份：没有插件级身份字段、设置 UI 或 RPC；commit 的作者/提交者使用各仓库自身的 Git 配置（`user.name` / `user.email`），不注入固定身份覆盖；push 仍使用所选 Git 凭据。

## 8. 权限、隐私、安全

不建立自己的角色/可见性模型。使用本机 DSH 与文件权限；任何会话只读写其当前绑定仓库。所有 Git 参数走白名单式调用（`spawn` 无 shell），不能把用户输入拼成 shell；超时与 AbortSignal 有界；日志/错误信息对 URL 账号段脱敏。远程 URL 若含密码直接拒绝（提示改用凭据条目）。

## 9. 生命周期、失败与恢复

- 所有工具注册、工具过滤、监听器、RPC/服务与 UI 注册都在 Cordis effect/ctx 生命周期内，卸载时释放；状态与仓库保留。
- 仓库缺失/删除：绑定仍保留但显示不可用；工具调用返回 `WIKI_REPO_UNAVAILABLE`，不自动换库。
- 状态机：`ready` / `needs-auth` / `sync-pending` / `sync-failed` / `diverged` / `unavailable` / `error`；视图中另有 `initialized`、`currentBranch`、`dirty`、`commitsAhead`、`lastError`、`recovery`。
- 写入前置检查：`WIKI_WORKTREE_DIRTY`（工作区有任何改动/未跟踪文件）、`WIKI_BRANCH_MISMATCH`、`WIKI_VERSION_CONFLICT`、`WIKI_IDEMPOTENCY_MISMATCH`、`WIKI_INVALID_LINK`、`WIKI_ALIAS_CONFLICT`、`WIKI_SOURCE_UNAVAILABLE` 等；任何失败都不产生 commit。
- 提交用临时 Git index 写对象，`update-ref HEAD <new> <oldHead>` CAS；**在 update-ref 之前**持久化 `pendingReconcile {oldHead,newHead}`。HEAD 切换后用 `git read-tree -m -u <oldHead> <newHead>` 安全推进 index/worktree（绝不 `checkout-index -f`）；它遇到任何冲突或本地改动会失败并保持文件不动。任何更新工作区/缓存的失败都不报 commit 失败，而是写 `recovery` 标记并保留 pending 对；下一次 `wiki_commit` 先 reconcile：仅在 index 仍等于旧树、无 unstaged/untracked 改动时安全 fast-forward，否则抛 `WIKI_RECOVERY_CONFLICT` 且不改动任何文件。用户手动恢复工作区后可用 `repairRepo` 或下一次 `wiki_commit` 继续。
- 搜索缓存缺失、损坏或 `index_meta.head != HEAD` 时从 HEAD 重建；失败返回 `WIKI_INDEX_DEGRADED` 而不是空结果。
- 自动 push 失败：本地 commit 保留，状态写 pending / needs-auth（认证类错误码），错误信息脱敏；`retrySync` 可重试；远程非快进或分叉 → `diverged`，不自动 pull/merge/rebase、force push。

## 10. 测试与验收

`pnpm test`（vitest，真实 Git 临时仓库/裸远程仓库/真实状态文件/Cordis Context；`@deepseek-ai/dsh-agent-loop-testkit` 挂载真实 DSH ToolsService/AgentLoop）：

- `tests/repo.spec.ts`：本地空目录初始化、已有合法 Wiki 接入、非空普通目录与非空普通 Git 仓库拒绝且不改动、空远程初始化+首次 push、合法远程接入、非 Wiki 远程拒绝、共享/独立凭据不落盘、自动 push 成功、push 失败保留本地 commit 并重试、远程分叉不 force、`stateDir` 位于父 Git 工作树时的远程/本地初始化、首次 push 被拒保留仓库并标记待同步、提交使用仓库 Git 配置且忽略 legacy `git-identity.json`。
- `tests/wiki.spec.ts`：批量提交与临时链接/trailer、幂等重放与同键异指纹拒绝、旧 `baseRevision` 整批拒绝、旧版可读、历史、归档/恢复、空操作/非法链接/别名冲突/缺来源/路径逃逸/同页重复等失败零提交、脏工作区拒绝、FTS 缓存删除/损坏重建、短查询回退、来源与原文快照读取与缺来源 lint、lint 不改正文。
- `tests/session.spec.ts`：工作区继承（含 null）、路径回退（workspaceRegistry 缺失）、重启恢复、工具门控 restrict/release、步骤 pin、RPC 服务层选择/调用/删除后不可用。
- `tests/host.spec.ts`：在真实 DSH `ToolsService`（testkit 依赖）中挂载/卸载两轮，恰好注册 5 个工具且释放干净；快照、服务和 manager 不暴露固定提交身份。
- `tests/integration.spec.ts`：真实 DSH ToolsService/AgentLoop：预存在会话在选择 A 后不受影响、新会话继承 workspace 默认、外部 `tools.restrict` 与我们的门控交集、通过 `ctx.tools.execute` 真正执行全部 5 个工具；可选 `relentlessSword.registerToolName` 中文名注册与释放。
- `tests/recovery.spec.ts`：update-ref 前/后崩溃（pending 对）恢复、dirty-check→checkout 竞态下用户编辑不被覆盖、recovery 标记 + 用户编辑时拒绝提交并保留文件、手动还原后安全恢复、update-ref CAS 冲突（外部 HEAD 移动）。
- `tests/client.spec.ts`：RPC endpoint/args 映射、错误码透传、snapshot 归一化、中英 locale 键一致、服务端渲染冒烟、槽位注册断言（`conversation.hero.options` + `conversation.session.header.utilities`、无 `conversation.input.left`、仅一个 `settings.section`、`main` 与 `sidebar.panellist` 同 id `vicissitude-plume-browser`）。
- `tests/protocol.spec.ts`：用真实 `createWebConnectionRpc` 解析 Gateway 形响应，验证 `RemoteError.details` 为对象、错误码与 message 到达 client API，缺 details 时仍复现旧协议错误。
- `tests/credential-login.spec.ts`：临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper`（不触发真实 GCM）：成功解析并保存 secret 到 DSH 凭据、更新 username、快照/状态文件不泄露密码、helper 收到 protocol/host/username 且 env 允许交互；helper 失败保留凭据并返回可读失败；缺 host/SSH/未知 id/非法 host 的结构化错误；旧 `credentials.json` 无 host 兼容且可编辑补填；host 归一化；HTTPS username 必填、SSH 可空、旧数据 username=null 仍可读且编辑需补。
- `tests/client-ui.spec.ts`：jsdom 交互测试：凭据 Token 教程弹窗/自动打开/焦点陷阱/Esc/重开与系统登录失败自动打开教程；带 host 添加后自动调用 `loginCredential`、pending 状态、成功提示、失败重试；已有 https+host 的“系统登录”按钮重试；无 host 不调用登录并打开教程；仓库保存 pending 的 aria-busy、加载文案、spinner 与状态提示、成功关闭、失败恢复并保留输入；顶部 RepoPicker 菜单按钮默认“不使用 Wiki”、菜单项/状态、切换与失败重试；Wiki 浏览页 main 两栏布局、Markdown 渲染、自动加载、旧响应不覆盖新选择、搜索提交与含归档刷新/清空回页面。 HTTPS 空用户名禁用保存、SSH 可留空并保存、旧 username=null 编辑需补用户名。 添加仓库/添加凭据打开 dialog 而不再内联；编辑仓库/凭据复用同一 dialog；Escape/遮罩关闭并还原触发按钮焦点、Tab 焦点陷阱、busy 不可关闭、保存成功关闭、失败保持弹窗并在弹窗内显示错误；测试连接成功/失败在弹窗内可见。

**已知验证边界**：未在运行中的 DSH Web GUI 内做真实浏览器交互验收（只做了 Cordis/真实 DSH 工具注册表挂载、Client bundle 构建、服务端渲染 smoke 与 jsdom 交互测试）；真实系统 Git 凭据助手（GCM/Keychain/libsecret 的系统弹窗或终端交互）仅用临时 `GIT_CONFIG_GLOBAL` + fake helper 验证，尚未在真实 GCM GUI 上验收；真实远程（网络托管）认证只验证了本地裸仓库 `file://` 路径；未对 1 万页规模做压力测试；崩溃测试是在进程内用测试钩子模拟（不是真实 kill 进程），但覆盖了 update-ref 前/后状态。打开中的“Wiki 浏览”页在模型提交后不会收到 Host 主动推送（无轮询），需焦点刷新/手动刷新/切换页面重新读取。

## 11. 边界与迁移

这是对 2026-11-18 LLM Wiki 讨论稿的收束：去掉记忆 Session、学习 Session、派工、可见性域和 `wiki_request_review`；加入通用 DSH 的多仓库配置、Git 凭据、会话选库和工具管理共存。旧 `Data/workspace` 迁移不在 v1 范围内。

**实现偏差 / 限制（明确列出）**：

- 设置页只保留 `settings.section` id `vicissitude-plume`（order 70，label `navMemory`，“Wiki 记忆”）；只读 Wiki 浏览页改为左侧栏 main panel：`sidebar.panellist` 与 `main` 共用 id/key `vicissitude-plume-browser`，sidebar order 32，label `navBrowser`，`WikiIcon` 接收 size 属性。
- 顶部选库槽位：`conversation.hero.options`（id `vicissitude-plume-repo-picker-hero`，order 35）用于空白新会话 hero，`conversation.session.header.utilities`（id `vicissitude-plume-repo-picker-header`，order 85）用于已有会话标题栏右侧；不注册 `conversation.input.left`。DSH 在 blank/hideChrome 时不渲染 header utilities，hero.options 只在 blank hero 且有 sessionId 时渲染，二者互补且不重复。
- 不保存固定 Git 提交身份：Host 不再读写 `git-identity.json`（遗留文件忽略），无 `identity` 快照字段/`setIdentity` RPC；提交作者/提交者使用仓库自身 Git 配置，push 仍使用所选凭据。Client 设置页不再有提交身份区块，RPC 类型/locale/测试已移除。
- 浏览页布局与交互：全宽/全高 main 页面，桌面两栏（左侧可滚动/粘性页面与搜索结果列表，右侧阅读区），窄屏单列；首次进入/切换仓库自动加载页面并处理竞态，选中页面 loading 且旧响应不覆盖新选择；正文用共享 `MarkdownText`，技术元数据/差异/lint 折叠；搜索 Enter/按钮、空 query 回页、含归档 toggle 刷新当前列表或结果；保留旧版、续读/历史分页、link/backlink/source 跳转与 lint。
- **FR-INDEX-02**：v1 只物化 `.cache/llm-wiki/search.sqlite` 的 `pages` / `page_fts` / `index_meta`；未实现 `log.md`、`catalog.json` 与 `links` 表。链接/反链从 HEAD 按需解析，历史由 Git / `wiki_history` 提供（文档已同步修正）。
- 已有合法 Wiki 接入时若 HEAD 的 `.gitignore` 缺少 `.cache/` 且工作区干净，会追加一行 `.cache/` 并生成一个只含 `.gitignore` 的提交；工作区脏时退回 `.git/info/exclude` 且不改文件。
- 远程默认分支不再硬编码 main：`ls-remote --symref` 推断 remote HEAD，再回退 main/master/唯一分支；没有可判定分支时报 `WIKI_BRANCH_MISMATCH`。
- 5 个工具的中文名通过可选 `ctx.inject(['relentlessSword'])` → `registerToolName` 注册（无该插件时不报错、不硬依赖）。
- `push` 的 diverged 只匹配 genuine non-fast-forward / fetch-first / remote-ahead 文案，不再把任意 rejected 当分叉。
- 仓库 `location` 不支持就地修改（需删除配置后重新添加）；名称、分支、凭据引用、autoPush 可编辑。
- SSH 凭据不保存密码，只使用系统 ssh-agent / 已知 key；HTTPS 才在 DSH credential 中保存访问令牌或密码。系统 Git 登录是可选辅助流程：没有可用 helper、无弹窗、取消或超时时保留凭据并由通用 Token 教程兜底，不宣称必然弹窗。
- 没有创建/编辑来源的 UI 或工具；`sources/<id>.json` 与 `raw/` 由用户通过 Git 写入，`wiki_commit` 只校验并引用它们（按需求）。
- 工作区身份优先 `workspaceRegistry` 的 workspace id（按成员或规范化路径匹配），否则以规范化真实路径作键。
- Host→Client 没有通用事件流订阅：同浏览器内本插件写入通过 window/BroadcastChannel 事件刷新，模型侧写入需要聚焦/手动刷新。
- `pnpm` 引擎告警：本机 Node 22.20 低于声明的 Node `^24.22.3`，测试仍通过（内置 `node:sqlite` 给出 ExperimentalWarning）。
