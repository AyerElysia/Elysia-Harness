# Elysium/Vicissitude-Plume（渡尘之羽）

> 状态：2026-12-24，**已实现（含 v1.1 多分支扩展）**（Host + Client 同包；`typecheck`、`test`、`build`、`bundle` 通过，含真实 DSH ToolsService/AgentLoop 集成测试；**未做**运行中 GUI 的真实浏览器交互、真实托管远程认证、进程 kill 注入验收。已加入 Web profile 的依赖与 bundle 清单，需 DSH 重载/重启后生效）。
> 需求：[Vicissitude-Plume 需求文档](../architecture/llm-wiki/REQUIREMENTS.zh.md) · 开发：[开发文档](../architecture/llm-wiki/DEVELOPMENT.zh.md) · 架构：[插件架构图](../architecture/llm-wiki/diagrams/plugin-architecture.png)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Vicissitude-Plume（渡尘之羽） |
| 包名 | `@trisetide/vicissitude-plume` |
| 插件 id | `vicissitude-plume` |
| 目录 | `vicissitude-plume/`（ElyH 根目录下的独立 git 子模块） |
| 仓库 | `https://github.com/TriSeTide/dsh-vicissitude-plume` |
| 角色 | 泛用 DSH 多仓库 LLM Wiki：仓库配置、顶部会话选库、每仓库可编辑的记忆提示词文本、会话级双开关控制的记忆提示词与 Git 短索引总览（DSH `systemPrompt` 双 section 注入）、5 个模型工具（逐调用可选 branch）、只读浏览页（查看分支）、设置页 |
| DSH 兼容 | `^0.4.0-rc.1` / Node `^24.22.3 || >=26.13.1` |
| 当前状态 | 已实现（v0.4.2；Host 服务 + Web Client；已加入 Web profile bundles） |

这是通用插件，不是 ElyH 专用组件。它不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego 或会话群组，也不要求安装任何其它 ElyH 插件。

## 2. 职责与非职责

**职责：**

- 管理多个 Wiki 仓库配置；为每个仓库引用共享或独立的 Git 凭据（HTTPS 访问令牌或密码保存在 DSH credentials，并可选保存归一化的 Git 服务器地址 `host`；SSH 委托 ssh-agent）。支持 `loginCredential` 通过系统 Git 凭据助手登录并保存令牌，失败保留凭据并由通用 Token 教程兜底。
- 校验并初始化空仓库；已存在的合法 Wiki 仓库直接接入；非空普通目录或普通 Git 仓库拒绝自动初始化。
- 记录 `sessionId → repoId | null` 与工作区最近一次改变过的选择（供新会话继承仓库）；`origin='subagent'` 的子代理（沿 `parentSession` 多层）不建立独立有效绑定，共享顶层根会话仓库与注入开关，父会话切换时联动全部存活子代理；普通 fork 不继承。每个顶层会话还在绑定中独立保存两个默认 `true` 的注入开关 `injectMemoryPrompt`、`injectOverview`，新会话不继承非默认开关，`workspace-defaults.json` 不保存开关。
- 每个仓库独立保存 `prompt: { text }` 记忆提示词文本（无每仓库启用开关、无固定字符上限；默认预置 `DEFAULT_WIKI_MEMORY_PROMPT`，旧状态缺 `prompt` 或非法值加载默认文本；旧 `{ enabled, text }` 记录迁移为只保留 `text`，包括空文本）。仅当会话选中该仓库且该会话 `injectMemoryPrompt=true` 时，通过每个 live Agent 的 `agent.ctx.systemPrompt.section(...)`（官方 DSH systemPrompt 扩展点，`name='vicissitude-plume:wiki-memory'`、`order=400`、`interpolate:false`）把该仓库文本注入系统提示词；未选库、开关关闭或插件卸载不注入，不写仓库文件、不作为用户消息、不走 `agent.inject`。
- 在会话顶部提供 compact 的仓库下拉选择器：空白新会话页注册 `conversation.hero.options`（order 35），已有会话标题栏右侧注册 `conversation.session.header.utilities`（order 85，位于群组选择器 order 90 左侧）；不注册 `conversation.input.left`。界面用 Wiki 书本图标 + 当前仓库文字 + chevron 的 `Menu` 下拉，默认“不使用 Wiki”，菜单列出不使用项、仓库名称/状态和不可用项，失败可重试；已选具体仓库时菜单最底部通过 `Menu` 的 `children` 渲染两个独立开关（`role=menuitemcheckbox`、`aria-checked`）：“自动注入记忆提示词”（`injectMemoryPrompt`）与“自动注入短索引总览”（`injectOverview`），选择“不使用 Wiki”时不显示，切换仓库保留会话值；保存调用 `setSessionInjection`，失败保留原状态并显示可重试错误。**会话顶部选库不带 branch**（会话只绑定仓库，不绑定分支）。Settings 仅保留“Wiki 记忆”一个 section；只读浏览页移到左侧栏 main panel（`sidebar.panellist` + `main`，id `vicissitude-plume-browser`，sidebar order 32），浏览页头部另有只读“查看分支”下拉（`browserBranch`，默认仓库默认分支、列 availableBranches；切换清旧页面/结果并防旧响应覆盖）。 添加/编辑仓库与凭据均使用可访问弹窗表单（`role=dialog`/`aria-modal`/唯一 `aria-labelledby` 标题 id、首字段聚焦、Tab 焦点陷阱、Escape/遮罩关闭、焦点还原、busy 禁止关闭、关闭清空状态）；保存/测试连接反馈在弹窗内显示，成功自动关闭，失败保留输入并显示错误。仓库卡片“删除”右侧另有“记忆提示词”按钮，使用同一 `ModalDialog` 打开该仓库提示词弹窗：多行文本框、恢复默认（恢复默认文本）、保存/取消；无每仓库启用开关、无必填或长度校验。
- 短索引总览是 Git 跟踪的默认分支 HEAD 上 active Markdown 页面 `wiki/overview.md` 的正文（直接读 Git blob，不用 SQLite、不在插件 state 另存内容、不自动创建、不截断、无字符数上限；缺失/空正文/已归档为空）。仅当会话选中仓库且 `injectOverview=true` 时，经同 Agent 的第二个独立 section（`name='vicissitude-plume:wiki-overview'`、`order=410`、`interpolate:false`，排在记忆提示词之后）注入；`wiki_commit` 成功后、选库、开关、仓库默认分支/配置变更，以及 DSH 启动自动拉取、每回合首步 pre-step 或手动「拉代码并重建索引」触发 fast-forward 改变默认分支 HEAD 后刷新缓存，卸载时移除。
- 注册 `wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint` 五个普通全局工具；按会话是否选库控制本插件这一层可用性。五个工具全部接受可选 `branch` 参数（省略使用仓库默认分支 `repo.branch`，字段语义为默认分支而非唯一可写分支），读取/搜索/历史/lint 按目标 branch HEAD 快照；`wiki_commit` 另有 `createBranch: boolean`，必须同时显式给不存在的 `branch` 才能从默认分支 HEAD 创建，绝不自动新建分支。`wiki_commit` 一次最多 200 条操作（含 `createSource`），并支持 `createSource` 原子写入不可变 `sources/<sourceId>.json` 与可选 `rawContent` 原文快照（`record.rawPath` 指向 `raw/`，同批 `sourceRefs` 可引用）。模型侧 WikiError 的 message 以 `[WIKI_CODE]` 开头，有 details 时附 ` details=<JSON>`（PTC 只保留 message，Web RPC 仍保留结构化 code/details）。
- 每次 `wiki_commit` 在仓库写锁内先做远端预检：通过 `RepoManager.gitForRepo()` 的既有凭据/askpass runner 执行通用 `git fetch --no-tags origin`，比较目标本地分支与 `refs/remotes/origin/<branch>`（`createBranch:true` 时先同步默认分支 HEAD 并检查远端目标分支不存在）。本地 HEAD 是远端 HEAD 祖先时先安全 fast-forward，再在新 HEAD 上做 snapshot、`baseRevision`、请求指纹、提交与 push；本地已领先则保留；历史分叉抛 `WIKI_REMOTE_DIVERGED`，fetch 认证/网络失败按 `WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED` 拒绝提交并记录状态，均不产生 commit 或覆盖文件；无 `origin` 的本地仓库照常提交。
- 以 Git + Markdown 为权威原文/版本，搜索缓存按 branch 隔离：默认分支沿用 `.cache/llm-wiki/search.sqlite`，其它分支在 `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`（SQLite FTS5 trigram，使用内置 `node:sqlite`），`.cache/` 仍被 ignore 且只放派生缓存。
- 远端的通用同步（不区分托管平台、无供应商 API）：`src/repo/remote-sync.ts` 经同一 `git fetch --no-tags origin` 比较本地分支与对应 remote tracking ref；只有本地 HEAD 是远端 HEAD 祖先时 fast-forward，本地领先保留，分叉标 `diverged`/`WIKI_REMOTE_DIVERGED`，fetch 失败不得宣称已同步且不吞掉本地领先的 `pending`。checked-out 分支复用 `pendingReconcile` + `git read-tree -m -u` 安全更新 index/worktree 并重建该分支搜索缓存；非 checked-out 分支只以 expected-old CAS 原子更新 `refs/heads/<branch>`、不 checkout、不碰 worktree，并重建该分支搜索缓存；fast-forward 后刷新 `WikiPromptInjector` 提示词/总览缓存。通用同步有四个触发点：DSH 启动/插件加载时非阻塞顺序拉取所有已配置仓库默认分支一次（`service.startupSync` 可等待）；已选仓库会话每回合首步 `agent/pre-step`；每次 `wiki_commit` 写前预检（目标分支）；手动 `pullRepo(repoId, branch?)`（设置页仓库卡片=默认分支、Wiki 浏览页=当前查看分支；成功包括 up-to-date/本地领先/无 origin 都强制 `search.ensureFresh`，同步错误也 best-effort 确保缓存；绝不 push）。提交成功后按目标 branch 自动非强制 push（`refs/heads/<branch>:refs/heads/<branch>`）；push 失败保留本地 commit 并按 branch 记 pending（默认分支兼容 `sync`，其它 `branchSync[branch]`）；push 时遇到的非快进/分叉只标记该 branch diverged，不 force；`retrySync(repoId, branch?)` 先 fetch/安全 fast-forward 再重试 push。

**非职责：**

- 不创建 Session，不管理预设，不做“记忆 Session / 学习 Session / 谁可以写”。
- 不提供工具的逐项开关；现有工具管理插件的行为不变。
- 不做 `wiki_request_review`、上下文事件订阅、时间引擎或 Daybreak-Sentinel 适配。
- 不自动总结或生成记忆，不做向量检索或自动推断关系边，不跨仓库搜索，不写 `SOUL.md` / `USER.md` / `MEMORY.md`。
- 不修改 `dsh/dsh-0.4.0-rc.1/`，不做自动 merge/rebase/force push；自动 fetch 与安全 fast-forward 仅按第 4 节四个触发点（DSH 启动、每回合首步 `agent/pre-step`、两个手动按钮、`wiki_commit` 预检/`retrySync`）发生，且仅限本地 HEAD 是远端 HEAD 祖先；不自动迁移旧 `Data/workspace`。

## 3. 包内结构（实际）

```text
vicissitude-plume/
  package.json  cordis.patch.yml  README.md  README.en.md
  tsconfig.base.json  tsconfig.base.client.json  tsconfig.json  tsconfig.build.json
  tsdown.config.ts  vitest.config.ts  vitest.shared.ts
  build/                    # 随包的 DSH Client closure-factory 打包预设
  src/
    index.ts                # Host 入口：name / inject / Config / apply
    errors.ts  types.ts  prompt.ts  state.ts  service.ts  tools.ts
    repo/                   # manager, branches, init, git, gitRepo, exec, credentials, host, reconcile, remote-sync
    wiki/                   # pages, snapshot, overview, search, service, commit
    client/                 # index, api, locales, RepoPicker, WikiIcon, SettingsPage, WikiBrowserPage, WikiGraph, graph-layout
  tests/                    # host, prompt, injection, repo, wiki, recovery, session, integration, credential-login, sync, client/client-ui/protocol spec（真实 Git/状态/Cordis/DSH systemPrompt + jsdom）
```

Host 用 `tsc` 构建到 `lib/index.js`；Client 由 `tsdown` 使用 vendored DSH Client 预设打包到 `lib/client.js`（browser closure factory，由 DSH roster 自动加载）。

## 4. 事件 / 触发器

没有自有上下文事件 kind，也不发布 Daybreak-Sentinel 事件。使用：

- `agent/created` / `agent/disposed`：维护每个 live Agent（含子代理）的会话级 `tools.restrict({ deny: [五个 wiki 工具] })`，按有效绑定解析（子代理沿 `parentSession` 追溯到根会话）：有效仓库为 null 时安装，选库后释放，卸载/销毁时释放；父会话切换仓库后 `gate.reconcileAll()` 与 `prompt.refreshAll()` 同步覆盖全部存活后代；同时在每个 live Agent 的 `ctx.systemPrompt` 作用域注册两个本插件 section（`vicissitude-plume:wiki-memory` order 400、`vicissitude-plume:wiki-overview` order 410），同步 `text` 回调分别读取按会话缓存的生效文本（未选库、对应开关 false、记忆文本空白、总览缺失/空白/归档或记录缺失为 `''`），Agent 销毁或插件 dispose 时释放两个 section；
- `systemPrompt` 组装时机：DSH agent-loop 在 `agent/pre-step` 之前调用 `assemble()` 求值 section 回调；上下文压缩后的下一次已接纳模型尝试按 DSH admission 重建系统头时，活跃的非 complete section（含本插件两个 section）重新进入头节点，压缩后仍保留；`setRepoPrompt`/`updateRepo`/`addRepo`/`deleteRepo`/`setSessionRepo`/`setSessionInjection`、`toolCommit` 成功或失败收尾、`retrySync`、`pullRepo`、启动自动拉取以及每回合首步 pre-step 的 fast-forward 后同步刷新缓存文本（无轮询）。本轮第一步的 pre-step 自动同步发生在该步 `assemble()` 之后，所以该步系统提示词可能仍是快进前的总览（工具读取始终走最新 HEAD，不会 stale）；刷新后的提示词/总览缓存从下一步生效。已开始步骤的请求保持旧 pin。
- `agent/pre-step`：在步骤开始捕获当前绑定到该步骤的 pin；模型工具调用与页面切换只读此处 pin（无 toolStep 的直接调用回退到当前绑定），因此选库变更从下一步生效。同时只在每个新回合的 `step === 1` 为会话当前选中的仓库触发一次自动远端同步（`withRepoLock` 内 `syncRemoteBranch`）；同回合后续子步骤不重复 fetch，不使用 `setInterval`/`setTimeout` 轮询。网络/认证/分叉/脏工作区错误只写入分支同步状态并发出 `vicissitude-plume/change`（`repo-auto-synced` 或 `repo-sync-failed`），不抛错、不阻塞 `next()` 与对话；同步 fast-forward 后调用 `prompt.refreshAll()`；
- DSH 启动 / 插件加载：`VicissitudePlumeService.init()` 在工具/监听器/prompt 启动后把 `this.startupSync = this.runStartupSync()` 作为非阻塞异步任务启动（不 await，init 不等待网络/Git）；它读取当前已配置仓库列表，按顺序逐仓库在 `withRepoLock` 内以非严格 `syncRemoteBranch` 拉取默认分支一次，`lifetime.signal` 在插件 dispose 时取消，仓库被删除则跳过。无 origin 跳过，fetch/分叉/脏工作区等按失败记录 branch sync 状态并继续其它仓库；单个仓库失败绝不向外抛出。成功的 fast-forward 后 `prompt.refreshAll()` 并发出 `repo-startup-synced`（失败相关发 `repo-sync-failed`, `startup:true`）；`startupSync` 永远 resolve，供测试/调用方等待本轮完成。启动不依赖任何 Session 绑定。
- 手动拉取：`pullRepo(repoId, branch?)` Host RPC 先 `resolveBranch` 校验目标（省略=默认分支），在 `withRepoLock` 内严格 `syncRemoteBranch`：只安全 fast-forward，分叉/认证/网络/dirty 等按既有错误拒绝且不 push/merge/rebase/force；无论同步成功（包括 up-to-date/本地领先/no-origin）还是失败都随后调用 `search.ensureFresh(repoId, branch)` 确保该分支 SQLite 索引与 HEAD 一致（失败时保留原始同步错误为报告失败），再 `prompt.refreshAll()`；成功发出 `repo-pulled`（含 repoId/branch）并返回 HostSnapshot。设置页仓库卡片按钮调默认分支；Wiki 浏览页头部按钮调当前选中仓库与当前 activeBranch，busy 时 disabled/`aria-busy` 防重复点击，成功后重载 repo snapshot、列表/搜索、当前页和已加载 lint，失败显示脱敏错误；中英文按钮文案精确为「拉代码并重建索引」/“Pull code and rebuild index”。
- UI RPC（选择仓库、添加/编辑仓库等）由 Connection RPC 触发；界面用 `settings.section`（仅 “Wiki 记忆”）、`main` + `sidebar.panellist`（Wiki 浏览）、`conversation.hero.options` 与 `conversation.session.header.utilities`（顶部选库）呈现；
- Client 侧同源刷新事件（window event + BroadcastChannel）用于本插件写入后互相唤醒；不使用定时器、不轮询。

## 5. 工具与 RPC

**模型工具（固定 5 个，均为普通全局工具，`host: 'independent'`）：**

| 工具 | 中文名 | 作用 |
|---|---|---|
| `wiki_search` | 搜索记忆 | 可选 `branch`（省略=默认分支）；在目标 branch 的 FTS 缓存（缺失/损坏/过期时从该分支 HEAD 重建）中找候选；返回 `branch`、`head`、pageId、标题、路径、当前 blob revision、摘要、命中字段；默认只搜 active，可 `includeArchived`，支持 kind 与 after/before 过滤 |
| `wiki_read` | 读取记忆 | 输入 pageId 或 sourceId，可选 `branch`（省略=默认分支）；从目标 branch HEAD 快照读页面/来源，返回 `branch`、正文/来源、当前或旧 blob/commit 版本（给 `revision` 保持旧 revision 语义）、链接/反链、来源引用；offset/limit 续读（默认 12000、上限 40000 字符） |
| `wiki_commit` | 提交记忆 | 唯一写入口；可选 `branch`（省略=默认分支）与 `createBranch`；一个非空操作数组（最多 200 条；create/revise/archive/restore/createSource）形成一个 Git commit；createSource 原子写 sources/<sourceId>.json 与可选 rawContent 原文快照，sourceId 与 raw 路径不可覆盖，同批 sourceRefs 可引用同批来源（父提交=目标 branch 当前 head，新分支=默认分支 HEAD）；支持同批 `tempKey` 与 `[[~tempKey|label]]` 解析、别名/链接/来源校验、`baseRevision` 冲突整批拒绝、幂等键重放；`branch` 用 git check-ref-format 校验；不存在且未 createBranch 报 `WIKI_BRANCH_NOT_FOUND`（带可用分支列表）；`createBranch:true` 必须显式 branch 且该 branch 必须不存在（否则 `WIKI_BRANCH_REQUIRED` / `WIKI_BRANCH_EXISTS`）；对 `refs/heads/<branch>` CAS，非 checked-out 分支不换 worktree、不丢 dirty；checked-out 目标沿用 clean 检查与安全 reconcile |
| `wiki_history` | 记忆历史 | 按 pageId 与可选 `branch`（省略=默认分支）在目标分支上列该页 Git 提交链：commit、revision / previousRevision、时间、作者、`Actor-Session`、subject、note、diff（截断 6000 字符）；offset/limit 分页；返回 `branch` |
| `wiki_lint` | 检查记忆 | 可选 `branch`（省略=默认分支）；只读结构化检查目标分支：`dangling_link`、`invalid_link`、`missing_source`、`duplicate_alias`、`index_missing`、`index_omission`、`fts_missing`、`cache_stale`、`cache_corrupt` 等；返回 `branch`、`head`、`availableBranches` 与 advisory 候选；不改正文 |

**界面 RPC（`vicissitudePlume/*`，Client 只用 `connection.rpc.call('/api', endpoint, { args }, signal)`）：**

- `state`、`addRepo`、`updateRepo`（patch 可选 `prompt: { text? }` 部分字段）、`setRepoPrompt({repoId, prompt:{text}})`（提示词文本专用保存入口；RPC 校验 `prompt` 对象且 `text` 为字符串，允许空文本与任意长度，拒绝缺 `text`/非字符串/只有 `enabled` 的旧半套）、`deleteRepo`、`retrySync(repoId, branch?)`（可选 branch，省略=默认分支；先验证本地 branch 存在，再在写锁内 fetch/安全 fast-forward，最后非强制 push，并刷新提示词/总览缓存）、`pullRepo(repoId, branch?)`（可选 branch，省略=默认分支；只拉取/安全 fast-forward 并强制重建该分支搜索索引 + 刷新提示词缓存，不 push；返回 HostSnapshot）、`repairRepo`（安全重试待修复状态）、`testConnection`、`testRepo`；
- `addCredential`、`updateCredential`、`setCredentialSecret`、`clearCredentialSecret`、`deleteCredential`、`loginCredential`（系统 Git 凭据助手登录；返回 `{ok, message, code?, snapshot}`，不返回密码）；
- `getSessionRepo`、`setSessionRepo`、`setSessionInjection({sessionId, injectMemoryPrompt?, injectOverview?})`（校验提供的字段为布尔，保存会话开关并刷新注入缓存，返回 PickerSnapshot）；`PickerSnapshot` 含 `repoId`、`workspaceKey`、`injectMemoryPrompt`、`injectOverview`、`repos`；
- `browse`、`browserSearch`、`browserRead`、`browserHistory`、`browserLint`、`browserGraph`（只读浏览页使用；`browserGraph` 输入 `{ input: { repoId, branch?, includeArchived? } }` 返回分支 HEAD 的节点/真实 wikilink 边/来源关系与统计；输入均带可选 `branch`，browse 另带 `includeArchived`，返回结果带 `branch`；browse 返回 `availableBranches`，lint 返回 `availableBranches`）。`RepoView` 含 `availableBranches`、`branchSync` 与 `prompt: {text}`。

## 6. standalone / managed

不适用。本插件不是外部事件源，没有 managedBy 或 manage 开关；不依赖 Daybreak-Sentinel，也不提供 standalone 事件投递。

## 7. 状态与持久化

- 插件状态：`dshHomePath('vicissitude-plume')` 下 `repositories.json`（配置 + `branch` 默认分支 + `legacyFingerprintBranch` 旧指纹冻结分支 + `sync` 默认分支同步 + `branchSync` 非默认分支同步 + recovery + `pendingReconcile` old/new HEAD 对 + `prompt: {text}` 记忆提示词文本）、`credentials.json`（credentialId/名称/类型/username/host，无访问令牌或密码；旧数据缺 host 归一化为 null）、`session-bindings.json`（每个会话的 `repoId`、`injectMemoryPrompt`、`injectOverview`、`updatedAt`）、`workspace-defaults.json`（只含 `repoId` 与 `updatedAt`，不含开关）。写文件使用临时文件+rename，串行队列互斥。插件不再保存固定提交身份；遗留 `git-identity.json` 不读取、不改写。旧 `repositories.json` 缺 `prompt` 或 `text` 非字符串时归一化为默认文本；旧 `{enabled, text}` 迁移为 `{text}`（空文本保留）；`updateRepo` 未带 `prompt` 时保留原提示词；旧会话绑定缺开关字段时两者默认 `true`。
- 每个 Wiki 仓库：`llm-wiki.json`、`.gitignore`、`wiki/**.md`（可选 Git 跟踪的 `wiki/overview.md` 短索引总览）、`sources/`、`raw/`、`.git/`；搜索缓存按 branch 区分：默认分支兼容旧路径 `.cache/llm-wiki/search.sqlite`，其它 branch 在 `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`（sha256 branch 前 12 位）；都在被 ignore 的 `.cache/` 内，只放派生数据。总览内容不进入 state 或 SQLite。
- `host`：HTTPS 凭据的 Git 服务器地址（可选，域名或 URL，归一化为小写 hostname[:port]，拒绝非 https URL 与 URL 中 userinfo）；凭据编辑可补填旧条目的 host，凭据快照只含 host 与 `secretSet`。
- HTTPS 用户名：`username` 对 HTTPS 必填（`CredentialService.create/update` 空/纯空白 → `WIKI_INVALID_INPUT`），SSH 可留空；Client 表单对 HTTPS 标 `required`/`aria-required`、提示“HTTPS 必填；SSH 可留空。”且空用户名禁用保存。旧 `CredentialMeta` 的 `username=null` 仍可读/显示，编辑 HTTPS 重新保存需补用户名。
- 访问令牌与密码：只通过 `ctx.credentials.modifyRecord()` 写入 scope `vicissitude-plume` 的 grant record；HTTPS 通过仅在子进程环境里的随机 helper 读取，不写任何文件。`loginCredential(credentialId)` 校验 credential 为 HTTPS 且 host 非空；在 `stateDir/git-login` 的安全 cwd 用 `GIT_CEILING_DIRECTORIES` 阻断父仓库发现，运行系统配置的 `git credential fill`（不加 `-c credential.helper=`，不使用已存 secret 的 askpass；stdin 含 protocol=https、host、username；env 覆盖 `GIT_TERMINAL_PROMPT=1`、`GCM_INTERACTIVE=always`；timeout 120s）。成功后解析 username/password（密码只在内存，不返回/不记录/不回显），经 `CredentialService.setSecret` 存入 DSH 凭据服务并必要时补全 username；失败/取消/无 helper/超时保留已创建凭据，返回结构化 `{ok:false, code, message, snapshot}`。SSH 不存密码（使用系统 ssh-agent）。
- 远程仓库在本机 `stateDir/repos/<repoId>` 用 `git init` + `git remote add origin` + `ls-remote`/`fetch`/`checkout -B` 接入（不是 `git clone`）；本地仓库直接指向原路径。删除仓库配置不删除仓库文件或 clone。
- 额外审计 trailer：`Actor-Session:`、`Idempotency-Key:`、`Request-Fingerprint:`（sha256，用于同键异请求检测）、`Target-Branch:`（新提交的目标分支）。
- 请求指纹：所有新提交固定使用 `{operations, note: 归一化 note ?? null, branch: 目标分支}` 的指纹，因此默认分支切换后跨 branch 同 key 不会重放，原 branch 显式重试仍可重放；note 必须与旧代码一致地归一化（换行/制表符→空格、trim、slice 500）。旧版无 branch 指纹只在候选 commit 无 `Target-Branch` trailer、公式匹配且目标 branch 等于 state 中持久化的 `legacyFingerprintBranch`（旧 state 迁移时冻结为当时默认分支，之后不随默认分支变化）时接受；未显式给 branch 的旧版请求即使默认分支已切换，仍会从该冻结分支历史回放 legacy commit，保持升级前后重试行为一致。旧 `repositories.json` 缺 `branchSync`/`legacyFingerprintBranch` 时归一化为 `{}`/当前 branch。`WikiError.details`（如 `availableBranches/defaultBranch/branch`）经 `RemoteError.details` 传到 Client 的 `VicissitudePlumeRemoteError.details`。
- 提交身份：没有插件级身份字段、设置 UI 或 RPC；commit 的作者/提交者使用各仓库自身的 Git 配置（`user.name` / `user.email`），不注入固定身份覆盖；push 仍使用所选 Git 凭据。

## 8. 权限、隐私、安全

不建立自己的角色/可见性模型。使用本机 DSH 与文件权限；任何会话只读写其当前绑定仓库。所有 Git 参数走白名单式调用（`spawn` 无 shell），不能把用户输入拼成 shell；超时与 AbortSignal 有界；日志/错误信息对 URL 账号段脱敏。远程 URL 若含密码直接拒绝（提示改用凭据条目）。

## 9. 生命周期、失败与恢复

- 所有工具注册、工具过滤、监听器、RPC/服务与 UI 注册都在 Cordis effect/ctx 生命周期内，卸载时释放；状态与仓库保留。
- 仓库缺失/删除：绑定仍保留但显示不可用；工具调用返回 `WIKI_REPO_UNAVAILABLE`，不自动换库。
- 状态机：`ready` / `needs-auth` / `sync-pending` / `sync-failed` / `diverged` / `unavailable` / `error`；视图中另有 `initialized`、`currentBranch`、`availableBranches`、`dirty`、`commitsAhead`、`lastError`、`recovery`、`branchSync`（`sync` 仍为默认分支状态）。
- 分支规则：`branch` 用 `git check-ref-format refs/heads/<name>` 校验（拒绝空、`HEAD`、`refs/`、前导 `-`、rev 语法）；不存在 → `WIKI_BRANCH_NOT_FOUND`（消息和 details 列 `availableBranches`）；`createBranch:true` 缺 branch → `WIKI_BRANCH_REQUIRED`；已存在却 createBranch → `WIKI_BRANCH_EXISTS`；默认分支不存在/目标=默认且不存在照常报错。`wiki_lint`/browse 的 `availableBranches` 供模型发现分支。
- 写入前置检查：每次 `wiki_commit` 进入快照前先在写锁内做远端预检（目标分支，或 `createBranch` 的默认分支 HEAD）。本地 HEAD 是远端 HEAD 祖先时先 fast-forward；已领先保留；历史分叉 `WIKI_REMOTE_DIVERGED`；fetch 认证/网络失败 `WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED`；checked-out 分支 worktree dirty/untracked、`pendingReconcile`/`recovery` 不安全时 `WIKI_WORKTREE_DIRTY`/`WIKI_RECOVERY_CONFLICT`。严格预检失败都不产生 commit、不移动本地 ref、不覆盖文件，状态记入对应 branch `sync`。之后保留 `WIKI_VERSION_CONFLICT`、`WIKI_IDEMPOTENCY_MISMATCH`、`WIKI_INVALID_LINK`、`WIKI_ALIAS_CONFLICT`、`WIKI_SOURCE_UNAVAILABLE` 等，任何失败都不产生 commit。目标为其它已存在分支时不受当前 worktree dirty 阻塞且完全不碰它。
- 提交用临时 Git index 写对象，对 `refs/heads/<target>` 做 `update-ref <new> <oldHead>` CAS：已有分支 old=该分支 head，新分支 old=空（expected-absent，原子创建，不能覆盖）；父提交分别是目标分支 head 或默认分支 HEAD（均取自远端预检之后的新 HEAD）。**只有目标正是 checked-out 分支时**才在 update-ref 前持久化 `pendingReconcile {oldHead,newHead}` 并在更新后用 `git read-tree -m -u <oldHead> <newHead>` 安全推进 index/worktree（绝不 `checkout-index -f`）；冲突时保留文件并写 `recovery`；下一次 `wiki_commit` 或同步先 reconcile，仅在 index 仍等于旧树、无 unstaged/untracked 改动时安全 fast-forward，否则抛 `WIKI_RECOVERY_CONFLICT` 且不改文件，可用 `repairRepo` 重试。非 checked-out 目标不写 pending/recovery、不 checkout/reset，仅刷新该分支派生缓存（失败可延迟重建）。
- 远端 fast-forward 与提交共用上述 crash-safe 机制：checked-out 分支 fast-forward 前先确认 `inspectWorktree` 干净相对 HEAD（否则 `WIKI_WORKTREE_DIRTY`，不移动 ref、不覆盖任何 dirty/untracked 文件），再写 `pendingReconcile {oldHead,newHead}`，`git update-ref refs/heads/<branch> <remoteHead> <oldHead>` CAS 后用 `git read-tree -m -u` 安全推 worktree/index 并 `search.ensureFresh` 重建该分支缓存；若安全切换/缓存阻塞则保留 `pendingReconcile`/`recovery` 并记 `WIKI_RECOVERY_CONFLICT`，严格预检会拒绝提交。非 checked-out 分支只做同样的 update-ref CAS（无 pending）、不 checkout、不碰 worktree/index，再重建该分支缓存。失败恢复继续由既有 reconcile 逻辑处理。
- 搜索缓存缺失、损坏或 `index_meta.head != <目标 branch HEAD>` 时从该分支 HEAD 快照重建；失败返回 `WIKI_INDEX_DEGRADED` 而不是空结果；`ensureFresh/search/inspectCache` 都带 branch（默认分支常量旧路径，其它分支独立路径）。
- 自动 push 按目标 branch 进行：`git push origin refs/heads/<target>:refs/heads/<target>`，成功更新对应的 `refs/remotes/origin/<target>`。push 失败：本地 commit 保留，该 branch 状态写 pending / needs-auth（认证类错误码），错误信息脱敏；默认分支状态在 `sync`，其它分支在 `branchSync[branch]`，互不覆盖；`retrySync(repoId, branch?)` 先 fetch/安全 fast-forward 再重试指定分支（省略=默认分支）。push 时遇到非快进/分叉（例如预检后远端又移动）→ 只把该 branch 标 `diverged` 并记录 `WIKI_REMOTE_DIVERGED` 文案“automatic merge, rebase, and force-push are disabled — automatic fast-forward happens before the next commit or retry, otherwise reconcile manually”；不自动 merge/rebase、不 force push。fetch/FF 失败时保留本地领先的 pending 与 `commitsAhead`，不把状态宣称 synced。
- 设置页仓库卡片（多分支 UI）：显示 `availableBranches`；对每个非默认分支展示 `branchSync` 状态（已同步/待同步/同步失败/已分叉/未同步）、待推送数与该分支 `lastError`/`lastErrorCode`，`pending`/`diverged` 行提供按该 branch 调用的 `retrySync` 按钮（aria-label `retrySync: branch`）。默认分支的现有状态芯片与 `retrySync` 按钮行为保持不变；`branchSync` 为空时不渲染分支同步块。每个仓库卡片动作行新增「拉代码并重建索引」按钮（调用 `pullRepo(repoId)` 默认分支，busy 时 disabled + `aria-busy`，复用 `run` 显示 `pullDone` 成功通知或真实失败错误并应用返回的 HostSnapshot，同时触发本地 notifyChanged）；Wiki 浏览页头部新增同名按钮（调 `pullRepo(repoId, signal, activeBranch)`，busy 时禁用仓库/分支下拉，成功后重载列表/当前页/lint，失败 `role=alert` 可见）。`service.toolCommit` 每次成功（含重放）后 `emitChange('tool-commit', {repoId, branch, createdBranch, replayed, changeSetId})`；`pullRepo` 成功 `emitChange('repo-pulled', {repoId, branch})`；启动自动拉取发出 `repo-startup-synced`/`repo-sync-failed`。浏览页未手动选分支时跟随默认分支变化，目标 branch HEAD 未返回前只显示加载占位、不回退到 worktree HEAD。

## 10. 测试与验收

`pnpm test`（vitest，真实 Git 临时仓库/裸远程仓库/真实状态文件/Cordis Context；`@deepseek-ai/dsh-agent-loop-testkit` 挂载真实 DSH ToolsService/AgentLoop）：

- `tests/repo.spec.ts`：本地空目录初始化、已有合法 Wiki 接入、非空普通目录与非空普通 Git 仓库拒绝且不改动、空远程初始化+首次 push、合法远程接入、非 Wiki 远程拒绝、共享/独立凭据不落盘、自动 push 成功、损坏远端 fetch 在提交前被拒绝且不改 HEAD/worktree、push 被拒时保留本地 commit 并重试、落后 clone 在 wiki_commit 内先 fast-forward 再提交、真正本地/远端正向分叉时拒绝且不 merge/rebase/force、`stateDir` 位于父 Git 工作树时的远程/本地初始化、首次 push 被拒保留仓库并标记待同步、提交使用仓库 Git 配置且忽略 legacy `git-identity.json`。
- `tests/branches.spec.ts`：默认 branch 回退（search/read/history/list/lint/commit）；非 checked-out 分支上读/搜/历史/lint/commit 不改 worktree、保留 dirty 与父提交；两 branch 缓存路径与搜索结果隔离、删一个缓存不扰动另一个；不存在 branch 错误消息/details 的 availableBranches、非法/rev 名拒绝；createBranch 从默认 HEAD 创建/幂等重放/重复/缺 branch/已存在/默认缺失；non-checked-out 分支 CAS 与并发创建；目标 branch push、A pending 不被 B 覆盖、按 branch retrySync、fetch 失败保留本地 ahead pending、per-branch diverged 不 force；非 main 默认分支；旧 state 缺 branchSync/legacyFingerprintBranch 与默认分支切换状态迁移；**默认分支切换后跨 branch 同 key 拒绝而显式原 branch 仍重放、legacy 无 branch 指纹仅按冻结 legacyFingerprintBranch 与归一化 note 接受、新指纹 note 归一化与 Target-Branch trailer、toolCommit 成功 emitChange**。
- `tests/sync.spec.ts`：两个独立 harness/state 共用裸远程的真实 Git 场景：真实 DSH `agent/pre-step` 首步自动 fetch+fast-forward、重建 FTS 搜索缓存与提示词/总览缓存、同回合后续 step 不重复 fetch、fetch 网络失败不抛错只记 failed、`retrySync` 拉后推；DSH 启动真实挂载（重建 ctx/plugin 模拟重启）按顺序拉取所有已配置仓库默认分支、`service.startupSync` 可等待、重建 FTS 与 overview、无 origin/坏远端失败记录且不影响其它仓库；手动 `pullRepo` 的 up-to-date 强制重建缺失缓存、changed fast-forward、本地领先保留 pending 且绝不 push（断言裸远端未变）、分叉/认证失败拒绝且仍确保当前 HEAD 缓存新鲜、no-origin 成功；未先走事件的 wiki_commit 在工具内先 fetch/FF 再提交（parent=远端新 HEAD、push 成功）；createBranch 预检默认 HEAD；真正分叉拒绝且 HEAD/工作树/裸远端可检查；dirty/untracked checked-out 不覆盖（分别在恢复 tracked 后仍由 untracked 阻塞）；非 checked-out 分支 ref-only fast-forward 不换 worktree 且重建该分支缓存与定向提交；非 GitHub HTTPS URL 通过 `url.*.insteadOf` 映射到裸远程证明只走通用 git fetch。
- `tests/wiki.spec.ts`：批量提交与临时链接/trailer、幂等重放与同键异指纹拒绝、旧 `baseRevision` 整批拒绝、旧版可读、历史、归档/恢复、空操作/非法链接/别名冲突/缺来源/路径逃逸/同页重复等失败零提交、脏工作区拒绝、FTS 缓存删除/损坏重建、短查询回退、来源与原文快照读取与缺来源 lint、lint 不改正文。
- `tests/session.spec.ts`：工作区继承（含 null）、路径回退（workspaceRegistry 缺失）、重启恢复、工具门控 restrict/release、步骤 pin、RPC 服务层选择/调用/删除后不可用。
- `tests/prompt.spec.ts`：默认提示词逐字与默认文本、旧状态/`prompt` 缺失及 round1 `{enabled,text}` 迁移为纯文本、`normalizeStoredPrompt` 保留空文本/长文本并清理非法值、`setRepoPrompt` 持久化与重启恢复、`updateRepo` 保留与部分 patch 校验、空文本/超长文本允许、非法类型拒绝且不覆盖已存配置、会话双开关默认 true/持久化/旧 state 缺省/不写 workspace-defaults/切仓库保留开关。
- `tests/injection.spec.ts`：真实 DSH `SystemPrompt` + AgentLoop：未选库/未绑定会话两个 section 均无文本且无 Wiki 工具；选库注入记忆提示词与 Git 默认分支 HEAD 的 `wiki/overview.md`（`interpolate:false` 保留 `{{provider}}` 字面量）；`wiki_commit` 创建/修订/归档/空正文/恢复总览后立即刷新且 25k+ 字符不截断；继承工作区选库的新 Agent 首次组装即注入且开关默认 true（不继承旧会话 false）；会话两个开关分别独立、切换仓库保留、置 null 隐藏且不注入、`setSessionInjection` 非法类型拒绝；pre-step pin 保持当前步骤旧库且下一步组装/pin 用新库；另以真实 DSH `SystemPrompt`/`Session` admission 与 `compaction/summary` + `replace`/`reset` 重建流程验证压缩后两个 section 都在、无重复更新、压缩后修改提示词/总览仍生效；默认分支配置切换与脏工作区不覆盖 Git HEAD 来源；插件 dispose 清理所有 Agent 作用域的 section 且之后新建 Agent 无残留。
- `tests/host.spec.ts`：在真实 DSH `ToolsService`（testkit 依赖）中挂载/卸载两轮，恰好注册 5 个工具且释放干净；快照、服务和 manager 不暴露固定提交身份；5 工具 schema 均有 branch，wiki_commit 有 createBranch，描述含默认分支/createBranch 语义。
- `tests/integration.spec.ts`：真实 DSH ToolsService/AgentLoop：预存在会话在选择 A 后不受影响、新会话继承 workspace 默认、外部 `tools.restrict` 与我们的门控交集、通过 `ctx.tools.execute` 真正执行全部 5 个工具；在 feature 分支上 createBranch + commit + search/read/history/lint 都带 branch，且默认分支搜索隔离；可选 `relentlessSword.registerToolName` 中文名注册与释放。
- `tests/recovery.spec.ts`：update-ref 前/后崩溃（pending 对）恢复、dirty-check→checkout 竞态下用户编辑不被覆盖、recovery 标记 + 用户编辑时拒绝提交并保留文件、手动还原后安全恢复、update-ref CAS 冲突（外部 HEAD 移动）。
- `tests/client.spec.ts`：RPC endpoint/args 映射（含 browse/search/read/history/lint 的 branch 与 retrySync branch、`pullRepo(repoId, signal?, branch?)` 的 endpoint/可选 branch/快照归一化）、错误码与 details 透传、snapshot 归一化、中英 locale 键一致（含 defaultBranch/browserBranch、`pullRepo` 精确「拉代码并重建索引」/“Pull code and rebuild index”、pullingRepo/pullDone）、服务端渲染冒烟、槽位注册断言（`conversation.hero.options` + `conversation.session.header.utilities`、无 `conversation.input.left`、仅一个 `settings.section`、`main` 与 `sidebar.panellist` 同 id `vicissitude-plume-browser`）。
- `tests/protocol.spec.ts`：用真实 `createWebConnectionRpc` 解析 Gateway 形响应，验证 `RemoteError.details` 为对象、错误码与 message 到达 client API，缺 details 时仍复现旧协议错误。
- `tests/credential-login.spec.ts`：临时 `GIT_CONFIG_GLOBAL` + fake `credential.helper`（不触发真实 GCM）：成功解析并保存 secret 到 DSH 凭据、更新 username、快照/状态文件不泄露密码、helper 收到 protocol/host/username 且 env 允许交互；helper 失败保留凭据并返回可读失败；缺 host/SSH/未知 id/非法 host 的结构化错误；旧 `credentials.json` 无 host 兼容且可编辑补填；host 归一化；HTTPS username 必填、SSH 可空、旧数据 username=null 仍可读且编辑需补。
- `tests/client-ui.spec.ts`：jsdom 交互测试：凭据 Token 教程弹窗/自动打开/焦点陷阱/Esc/重开与系统登录失败自动打开教程；带 host 添加后自动调用 `loginCredential`、pending 状态、成功提示、失败重试；已有 https+host 的“系统登录”按钮重试；无 host 不调用登录并打开教程；仓库保存 pending 的 aria-busy、加载文案、spinner 与状态提示、成功关闭、失败恢复并保留输入；顶部 RepoPicker 菜单按钮默认“不使用 Wiki”、菜单项/状态、切换与失败重试（无 branch 控件）；Wiki 浏览页 main 两栏布局、Markdown 渲染、自动加载、旧响应不覆盖新选择、搜索提交与含归档刷新/清空回页面；**浏览页“查看分支”下拉默认仓库默认分支、列 availableBranches、切换后 browse/search/read/history/lint 均带 branch、切分支清旧页面/结果并忽略旧响应、未手动选分支时跟随默认分支变化、手动选过则保留、目标 HEAD 未返回前只显示加载占位不回退 worktree HEAD**。 HTTPS 空用户名禁用保存、SSH 可留空并保存、旧 username=null 编辑需补用户名。 添加仓库/添加凭据打开 dialog 而不再内联；编辑仓库/凭据复用同一 dialog；Escape/遮罩关闭并还原触发按钮焦点、Tab 焦点陷阱、busy 不可关闭、保存成功关闭、失败保持弹窗并在弹窗内显示错误；测试连接成功/失败在弹窗内可见。**Settings 仓库卡片显示 availableBranches、逐非默认分支 branchSync 状态/错误/待推送数，pending/diverged 分支可按 branch 调 retrySync（aria-label 带 branch），默认分支重试仍不传 branch**。**记忆提示词设置与顶部会话双开关**：设置页提示词弹窗只含多行文本、恢复默认、保存/取消，无每仓库启用开关或字符上限；仓库选择器在已选具体仓库时菜单最底部渲染两个独立 `menuitemcheckbox` 开关（中文标签精确为「自动注入记忆提示词」「自动注入短索引总览」），无库时隐藏，切换仓库保留会话值，保存失败保留原状态并显示重试错误；新增 `tests/client.spec.ts` 的 `setSessionInjection` endpoint/参数/归一化与 locale key 断言覆盖双开关独立保存、显示/隐藏、异常处理。**手动「拉代码并重建索引」按钮**：Wiki 浏览页使用当前 activeBranch 调 `pullRepo(repoId, signal, branch)`，pending 时 disabled/aria-busy/pullingRepo 文案且重复点击不重发，成功后重载列表/当前页/已加载 lint 并显示 pullDone，失败显示可见 role=alert 真实错误并恢复按钮；设置页仓库卡片用默认分支（省略 branch）调 `pullRepo(repoId, signal)`，同样验证 busy/aria-busy、重复点击保护、HostSnapshot 刷新（commitsAhead/status/lastError 更新）、pullDone 与失败提示。

**已知验证边界**：未在运行中的 DSH Web GUI 内做真实浏览器交互验收（只做了 Cordis/真实 DSH 工具注册表挂载、Client bundle 构建、服务端渲染 smoke 与 jsdom 交互测试）；真实系统 Git 凭据助手（GCM/Keychain/libsecret 的系统弹窗或终端交互）仅用临时 `GIT_CONFIG_GLOBAL` + fake helper 验证，尚未在真实 GCM GUI 上验收；真实远程（网络托管）认证与通用 fetch 只验证了本地裸仓库 `file://` 路径及 `insteadOf` 映射的非 GitHub HTTPS URL，未接入真实托管服务或供应商 API；未对 1 万页规模做压力测试；崩溃测试是在进程内用测试钩子模拟（不是真实 kill 进程），但覆盖了 update-ref 前/后状态。打开中的“Wiki 浏览”页在模型提交后不会收到 Host 主动推送（无轮询），需焦点刷新/手动刷新/切换页面重新读取。

## 11. 边界与迁移

这是对 2026-11-18 LLM Wiki 讨论稿的收束：去掉记忆 Session、学习 Session、派工、可见性域和 `wiki_request_review`；加入通用 DSH 的多仓库配置、Git 凭据、会话选库和工具管理共存。旧 `Data/workspace` 迁移不在 v1 范围内。

**实现偏差 / 限制（明确列出）**：

- 设置页只保留 `settings.section` id `vicissitude-plume`（order 70，label `navMemory`，“Wiki 记忆”）；只读 Wiki 浏览页改为左侧栏 main panel：`sidebar.panellist` 与 `main` 共用 id/key `vicissitude-plume-browser`，sidebar order 32，label `navBrowser`，`WikiIcon` 接收 size 属性。
- 顶部选库槽位：`conversation.hero.options`（id `vicissitude-plume-repo-picker-hero`，order 35）用于空白新会话 hero，`conversation.session.header.utilities`（id `vicissitude-plume-repo-picker-header`，order 85）用于已有会话标题栏右侧；不注册 `conversation.input.left`。DSH 在 blank/hideChrome 时不渲染 header utilities，hero.options 只在 blank hero 且有 sessionId 时渲染，二者互补且不重复。
- 不保存固定 Git 提交身份：Host 不再读写 `git-identity.json`（遗留文件忽略），无 `identity` 快照字段/`setIdentity` RPC；提交作者/提交者使用仓库自身 Git 配置，push 仍使用所选凭据。Client 设置页不再有提交身份区块，RPC 类型/locale/测试已移除。
- 浏览页布局与交互：全宽/全高 main 页面，桌面两栏（左侧可滚动/粘性页面与搜索结果列表，右侧阅读区），窄屏单列；首次进入/切换仓库自动加载页面并处理竞态，选中页面 loading 且旧响应不覆盖新选择；头部只读“查看分支”下拉列 availableBranches 并默认仓库默认分支，切换时清空并重新加载、所有请求带 branch；正文用共享 `MarkdownText`，技术元数据/差异/lint 折叠；搜索 Enter/按钮、空 query 回页、含归档 toggle 刷新当前列表或结果；保留旧版、续读/历史分页、link/backlink/source 跳转与 lint。
- **FR-INDEX-02**：v1 只物化每个 (branch, head) 缓存的 `pages` / `page_fts` / `index_meta`；未实现 `log.md`、`catalog.json` 与 `links` 表。链接/反链从目标分支 HEAD 按需解析，历史由 Git / `wiki_history` 提供（文档已同步修正）。
- 已有合法 Wiki 接入时若 HEAD 的 `.gitignore` 缺少 `.cache/` 且工作区干净，会追加一行 `.cache/` 并生成一个只含 `.gitignore` 的提交；工作区脏时退回 `.git/info/exclude` 且不改文件。
- 远程默认分支不再硬编码 main：`ls-remote --symref` 推断 remote HEAD，再回退 main/master/唯一分支；没有可判定分支时报 `WIKI_BRANCH_MISMATCH`。
- 远端自动同步是通用 Git CLI，有四个触发点：DSH 启动/加载插件时非阻塞顺序拉取所有已配置仓库默认分支（`init` 不 await，`service.startupSync` 可等待；每个仓库独立 try/catch、lifetime abort 生效、delete/无 origin 跳过）；已选仓库会话每回合首步的 `agent/pre-step`；两个手动按钮（设置页仓库卡片默认分支 / Wiki 浏览页当前分支，`pullRepo` RPC）；每次 `wiki_commit` 预检；另 `retrySync` 先拉后推。不引入轮询、不写 GitHub/GitLab 等供应商 API、不按 URL host 分支；所有远端（含本地 `file://`、ssh、https 与 `insteadOf` 改写）走同一 `RepoManager.gitForRepo()` 凭据/askpass runner。启动期间无 Session 绑定也能运行；第一回合首个 pre-step 的自动同步晚于该步 `systemPrompt.assemble()`，所以新总览从下一步提示词生效，但该步工具读/搜/提交始终使用 fast-forward 后的最新 HEAD 与重建缓存。`pullRepo` 成功或失败都确保该分支搜索缓存新鲜（严格同步错误优先保留为失败结果）；按钮/启动/retry 均不 push（仅 `wiki_commit` 成功后的 autoPush 与 `retrySync` 会 push）。本地领先保持 pending；分叉、fetch 失败、dirty/untracked 均不覆盖文件且不自动 merge/rebase/force push。
- 5 个工具的中文名通过可选 `ctx.inject(['relentlessSword'])` → `registerToolName` 注册（无该插件时不报错、不硬依赖）。
- `push` 的 diverged 只匹配 genuine non-fast-forward / fetch-first / remote-ahead 文案，不再把任意 rejected 当分叉。
- 仓库 `location` 不支持就地修改（需删除配置后重新添加）；名称、默认分支（`branch` 字段）、凭据引用、autoPush 可编辑；修改默认分支会迁移 `sync`/`branchSync` 状态以不丢失同步记录。
- 多分支保守取舍：默认分支的缓存路径保持 `.cache/llm-wiki/search.sqlite` 以兼容旧缓存；其它分支按 `branches/<slug>-<sha256前12位>/search.sqlite`。非 checked-out 分支提交不写 `pendingReconcile`/`recovery`（ref 更新原子，无需亦不可碰 worktree），仅刷新该分支缓存，失败可延迟重建。新提交幂等指纹固定含目标 branch 并写 `Target-Branch` trailer；旧版无 branch 指纹只对冻结的 `legacyFingerprintBranch` 接受（迁移时取当时默认分支，不随默认分支切换改变），两种公式的 note 都先归一化。`createBranch:true` 成功提交后同键重试会按 trailer 回放而不再报分支已存在。`branch` 必须是合法本地分支名，不接受任意 commit/rev；`wiki_lint`/browse 的 availableBranches 是模型发现其它分支的入口。会话顶部仓库选择器不增加 branch；分支选择只在工具参数与只读浏览页。`service.toolCommit` 成功发 host `vicissitude-plume/change`（`tool-commit`，含 repoId/branch），同浏览器内 Host 事件到 window 事件的转发取决于宿主；无推送时仍靠窗口聚焦/手动刷新。
- SSH 凭据不保存密码，只使用系统 ssh-agent / 已知 key；HTTPS 才在 DSH credential 中保存访问令牌或密码。系统 Git 登录是可选辅助流程：没有可用 helper、无弹窗、取消或超时时保留凭据并由通用 Token 教程兜底，不宣称必然弹窗。
- 没有专用的来源 UI；v0.2.2 起来源可由 `wiki_commit` 的 `createSource` 原子写入 `sources/<id>.json` 与可选 `rawContent` 原文快照（或继续由用户经 Git 添加）。来源写入后不可变，不存在编辑/删除操作；页面通过 `sourceRefs` 校验并引用已有来源。
- 工作区身份优先 `workspaceRegistry` 的 workspace id（按成员或规范化路径匹配），否则以规范化真实路径作键。
- 记忆提示词与总览：每仓库 `prompt: {text}` 默认带逐字默认文本（含「让记忆连成网」的 `[[pageId|文字]]` 正文引用指引）、无每仓库启用开关与字符上限，可在设置页仓库卡片“记忆提示词”弹窗编辑/恢复默认/取消。注入由会话级 `injectMemoryPrompt`、`injectOverview` 两个独立开关（默认 true，持久化在 session binding，`workspace-defaults.json` 不保存）控制，仅经每个 Agent 的 `ctx.systemPrompt.section`（DSH 作用域覆盖/更新/退役语义由 DSH 管理）注册 `vicissitude-plume:wiki-memory`（order 400）与 `vicissitude-plume:wiki-overview`（order 410，排在记忆提示词之后），不使用 `agent.inject` 用户消息、不轮询、不写仓库。总览读取所选仓库默认分支 HEAD 的 active `wiki/overview.md` 正文（Git blob，不缓存内容、不自动创建、不截断、无字符上限；缺失/空/归档为空）。DSH 在每步 `agent/pre-step` 前组装提示词，缓存刷新在 RPC 完成（含 `pullRepo`/`retrySync`）、`wiki_commit` 成功/失败收尾、DSH 启动自动拉取或每回合首步 pre-step 的 fast-forward 后同步，因此文本/开关/换库/置空/默认分支变更与工具门控在下一步骤边界一致；本轮首步的同步晚于该步组装，新总览从下一步生效，该步工具读取仍是最新 HEAD；已开始步骤保持旧 pin；压缩后 DSH 按活跃 section 重建两个 section。删除仓库配置后绑定仍保留但记录缺失不注入两段文本，工具调用继续返回 `WIKI_REPO_UNAVAILABLE`。
- Host→Client 没有通用事件流订阅：同浏览器内本插件写入通过 window/BroadcastChannel 事件刷新，模型侧写入需要聚焦/手动刷新。
- `pnpm` 引擎告警：本机 Node 22.20 低于声明的 Node `^24.22.3`，测试仍通过（内置 `node:sqlite` 给出 ExperimentalWarning）。
## 知识图谱（只读浏览页，2026-12-26 增补）

- **只读图谱数据**：`src/wiki/graph.ts` 的 `GraphService.graph(repoId, {branch?, includeArchived?})` 从所选分支 HEAD 的 snapshot 构建节点/边：节点为 active 页面（可选含归档），真实 wikilink 取自正文 `[[pageId|label]]`，同源/目标/文字去重，悬空目标忽略；输出 `degree`/`inDegree`/`outDegree`/`orphan`/`sourceCount`、kind 计数与整体统计，且只读、不写 state/SQLite。
- **RPC**：`browserGraph`（Client `api.graph`）只读返回上述图；与 `browse` 共用分支解析。
- **浏览页切换**：Wiki 只读浏览页头部有「页面 / 图谱」切换；图谱模式（`WikiGraph.tsx`）用零外部依赖的 2D SVG 展示：全局图与以当前页面为中心的局部图（深度 1–3）、kind 着色/按度缩放、kind/关键词筛选、显示孤立页/归档页、按钮缩放/拖拽平移/适配、悬停高亮邻居并显示连接数与来源数、点击节点打开原页面、快速跳转下拉。默认另有**同目录结构辅助线**（浅色虚线，可在侧栏关闭，明确不是真实引用；每目录按度选一个锚点，跳过已有真实边的节点对）。布局由 `graph-layout.ts` 确定性力导向计算（局部图固定焦点居中并做碰撞分离）；标签在顶层独立图层按优先级贪心防重叠，预算随缩放增加；性能上连线按样式桶合并为少量 `<path>`（`strokeOpacity` 代替逐线 `opacity` 层），拖拽/滚轮通过 rAF 直写 SVG `viewBox`（平移帧零 React 重渲染），节点与工具栏/侧栏用 `React.memo` 与稳定回调隔离，悬停事件委托避免逐节点闭包；无第三方图库或 CDN。
- **提示词引用指引**：`DEFAULT_WIKI_MEMORY_PROMPT` 新增「让记忆连成网」段：写到已有且相关页面时正文用 `[[目标页面的 pageId|显示文字]]` 引用，先确认 pageId，只链接真实存在且相关的页面，修订时保留并补齐引用；不自动改写已保存的自定义提示词（可在仓库设置恢复默认或手改）。
- **测试**：`tests/graph.spec.ts` 覆盖图数据/分支/归档/度数与布局/局部图；`tests/client.spec.ts` 与 `tests/client-ui.spec.ts` 追加 endpoint 与图谱模式 UI 测试（切换、真实边/虚线、节点打开页面、kind/搜索/孤立/辅助线/归档过滤、缩放/适配、局部图与错误重试）。图谱本身只读，不改 Wiki。
