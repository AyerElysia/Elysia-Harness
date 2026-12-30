# 渡尘之羽（Vicissitude-Plume）插件需求文档

> 状态：2026-12-23，v1.1 多分支扩展（逐工具调用目标分支、显式 createBranch、按分支缓存与同步、浏览页查看分支）；2026-12-25 增补每回合首步 `agent/pre-step` 事件自动 fast-forward、`wiki_commit` 提交前预检，以及 DSH 启动自动拉取与 `pullRepo`/两个手动「拉代码并重建索引」按钮契约（FR-SYNC-02/05/06/07/08/09、FR-UI-05、FR-BRANCH-06/07）；**已实现**（Host + Client；自动化测试/构建通过，真实 GUI/远程认证/进程 kill 注入未验收；详见[插件文档](../../plugins/vicissitude-plume.zh.md)）。
> 关联文档：[LLM Wiki 原始讨论（已被本方案收束）](README.zh.md) · [开发文档](DEVELOPMENT.zh.md) · [插件契约](../../plugins/vicissitude-plume.zh.md) · [插件架构图](diagrams/plugin-architecture.png) · [提交流程图](diagrams/plugin-commit-flow.png)。

## 1. 文档目的

本文定义泛用 DSH 插件 **Vicissitude-Plume（渡尘之羽）** 的产品边界、数据规则、界面和验收条件。它把 Karpathy 的 LLM Wiki 模式和本仓库 2026-11-18 的讨论收束成一个可独立安装的 DSH 插件：多仓库、会话选库、五个模型工具、Markdown + Git 原文和 SQLite 派生索引。

`llm-wiki` 是这项能力的通俗名称；正式显示名、包名、插件 id、目录和仓库名只使用 Vicissitude-Plume 这一套身份。

## 2. 背景与设计依据

传统按需检索每次从碎片重新拼答案。LLM Wiki 把整理前移：来源可回查，Wiki 页由模型持续维护、互相链接、可修订，好的答案再写回页面。对爱莉来说，维护单位是**概念页**：同一个对象或主题只有一个当前页，新经历优先修订它，而不是不断增加以时间命名的碎片文件。

2026-11-18 的讨论稿讨论过“记忆 Session / 学习 Session / 派工 / 维护指南”。这些都**不再是本插件的职责**：会话和预设由已有 Session 预设插件管理，工具开关由已有工具管理插件管理。本插件只使用标准 DSH 会话、工具和界面扩展点，不依赖 ElyH 的任何其它插件，也不假设会话群组或 ElyH 运行时。

权威记忆是 **Git 仓库里的 Markdown**，不是数据库里的私有记录。SQLite 只放在可删除、可重建的 `.cache/` 中用于搜索。

## 3. 产品定位

**一个泛用、可独立安装的 DSH 插件**：用户配置多个 Wiki 记忆仓库和 Git 凭据；创建会话时可以从下拉框选一个仓库；选中后，该会话的模型可使用 `wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint` 五个工具，并在每次调用时用可选 `branch` 参数选择目标分支（省略用仓库默认分支）；`wiki_commit` 可用 `createBranch: true` 显式新建分支。

### 3.1 产品原则

1. **仓库可多，会话选一；分支逐调用选择。** 每个会话最多绑定一个 Wiki 仓库（不绑定分支）；不同会话可以绑定相同或不同的仓库。五个模型工具每次调用都可用可选 `branch` 参数指定该仓库的本地分支，省略使用仓库默认分支（`repo.branch` 字段，语义为默认分支）；仓库默认分支不是唯一可读写的分支，也不需要切换会话或 worktree。
2. **不自动新建分支。** 新分支只能显式创建：`wiki_commit` 的 `createBranch: true` 必须同时给出 `branch`，从仓库默认分支 HEAD 创建并提交；不满足条件时返回带可用分支列表的明确错误。
3. **默认不选，工作区继承。** 新建会话默认“不使用”；同一工作区上次改变过的选择作为该工作区新会话的初始值。
4. **原文在 Git + Markdown，索引在 SQLite。** `.git` 和 `wiki/**.md` 是唯一权威；删除 `.cache/` 不丢记忆。搜索缓存按 (branch, head) 隔离。
5. **五个工具、一个写入口。** 所有写入都经 `wiki_commit` 形成一个 Git commit；不按 CRUD 拆成更多工具。
6. **本插件只管记忆；工具开关交给工具管理插件。** 工具统一登记为普通全局工具，本插件只按“这个会话选了哪个仓库”决定是否具备可用资格；逐项开关仍由现有工具管理插件完成。
7. **人的正文不被机器代写。** 插件不自动生成日记、主题页或结论；结构只提供必要机器字段。

### 3.2 非目标

不是 RAG 接入器、向量库或知识图谱；不是记忆 Session、学习 Session、记忆角色或派工系统；不是 Session 预设或工具管理插件；不创建会话；不调用模型；不自动总结对话或生成记忆正文。它只注入每仓库可编辑的记忆提示词文本与 Git 中 active `wiki/overview.md` 的短索引总览，是否注入由会话级两个独立开关控制；不维护自己的权限体系；不做跨仓库搜索与跨仓库链接。

## 4. 术语

| 术语 | 含义 |
|---|---|
| Wiki 仓库 | 一个独立的 Git 仓库，保存某个记忆库的 Markdown 原文、来源和提交历史 |
| 仓库配置 | 名称、地址（本地路径或远程 URL）、默认分支（`branch` 字段语义）、凭据引用、是否自动 push 等本机设置 |
| 默认分支 | `repo.branch`；工具调用省略 `branch` 时使用。不是唯一可访问的分支 |
| 目标分支 | 一次工具/浏览页调用解析出的本地分支：显式 `branch` 或默认分支 |
| 可用分支 | 仓库本地 `refs/heads/*` 列表；`wiki_lint`/浏览列表/浏览页返回并被错误消息与 details 列出 |
| Git 凭据 | 可被多个仓库复用的认证条目；访问令牌与密码由宿主凭据服务或系统凭据助手保管 |
| 会话绑定 SessionBinding | 一个 DSH Session 当前选择的 Wiki 仓库；值为 `repoId` 或 `null` |
| 工作区最近选择 WorkspaceDefault | 一个工作区最近一次被用户改变过的仓库选择，包括 `null` |
| 页面 Page | `wiki/**.md` 中的一份 Markdown，带稳定 `pageId` 与当前修订 |
| 修订 Revision | Git blob；页面的当前修订是目标分支 HEAD 中该文件的 blob OID |
| 变更集 ChangeSet | 一次 `wiki_commit` 对应的 Git commit（`changeSetId = commit SHA`） |
| 来源 Source | 可回查的原文或快照记录；存于 `sources/`、`raw/` 或经许可的 DSH 历史引用 |
| 派生缓存 | 每个仓库 `.cache/llm-wiki/search.sqlite` 等可删、可重建的数据 |

## 5. 角色与边界

| 主体 | 做什么 | 不做什么 |
|---|---|---|
| 配置用户 | 添加、编辑、删除多个 Wiki 仓库；选择共享或独立 Git 凭据；查看同步状态 | 不要求手工编辑数据库 |
| DSH Session | 创建时继承工作区选择，随后随时改该会话的仓库；被工具管理放行后调用 5 个工具 | 不跨仓库读写；不负责改别的 Session 的选择 |
| Vicissitude-Plume Host | 仓库配置、Git、会话绑定、工具可用性、权威读写、缓存与界面 RPC | 不管理 Session 预设、逐项工具开关、角色权限或“记忆 Session” |
| 工具管理插件（可选、现成） | 工具编辑模式、默认关闭、逐项开关 | 不归本插件所有；本插件不修改它的行为 |
| DSH | 会话、工作区、工具注册、会话作用域、凭据服务、Client Slot/RPC | 不被本插件修改 |
| Git 与系统 | 提交、历史、clone/push、凭据助手/系统钥匙串 | 凭据不写入仓库、配置或日志 |

## 6. 核心流程

1. 用户在设置页添加多个 Wiki 仓库。地址可以是本地路径或远程 Git URL；每个仓库可引用同一份或不同的 Git 凭据。
2. 添加后校验地址：空仓库初始化结构并做第一次 commit（有远程则 push）；已有的合法 Wiki 仓库直接接入；非空且不像 Wiki 的普通 Git 仓库拒绝自动初始化。
3. 进入空白新会话页时在顶部选项行显示仓库下拉选择器（`conversation.hero.options`）；已有会话在标题栏右侧 utilities 显示同一选择器（`conversation.session.header.utilities`）。初始值为该工作区上次改变过的选择，没有则为“不使用 Wiki”；会话创建后也可在顶部随时改。
4. 选好仓库后，模型在该会话可使用 5 个 Wiki 工具；未选仓库时这 5 个工具在该会话不可见、不可用。工具管理插件仍可逐项关闭。
5. 模型用 `wiki_search` 找页，`wiki_read` 读整页和来源，经 `wiki_commit` 一次提交多页变更；`wiki_history` 回看旧版，`wiki_lint` 报告问题。
6. 提交成功后该仓库有远程且开启自动 push 时推送；推送失败保留已生成的本地 commit，界面显示待同步。

## 7. 功能需求

### 7.1 多仓库与凭据

- **FR-REPO-01**：设置页必须支持添加、编辑、删除多个 Wiki 仓库，每个仓库有本地唯一 `repoId` 和显示名称。
- **FR-REPO-02**：每个仓库配置至少包括：名称、地址（本地路径或远程 Git 地址）、默认分支（`branch` 字段）、凭据引用（可空）、是否自动 push。默认分支只决定省略 `branch` 参数时的目标分支，不限制可读写的其它分支。每个仓库独立保存 Git 历史，不在仓库之间共享页面、缓存或链接。
- **FR-CRED-01**：Git 凭据是独立条目，可被多个仓库引用，也可为每个仓库配不同凭据。凭据不得写入仓库目录、插件配置或日志。
- **FR-CRED-02**：实际访问令牌或密码保存到 DSH 凭据服务或系统凭据存储（凭据助手／keychain）；设置界面不回显访问令牌或密码，只显示已配置或未配置。
- **FR-CRED-03**：远程认证优先使用系统 Git 凭据助手。需要有跨平台的界面兜底：系统不能弹窗或无凭据助手时，设置页能收集/保存凭据并测试连接；HTTPS 凭据可通过 `loginCredential` 触发系统 Git 登录；Git 子进程不能卡在 stdin/终端等待。
- **FR-CRED-05**：HTTPS 凭据可以有可选的 `host`（Git 服务器地址，接受域名或 URL，归一化为 hostname[:port] 保存）；旧 `credentials.json` 缺失 host 时为 null 并可经编辑补填。凭据快照展示 host，但不含密码/token。
- **FR-CRED-06**：提供 `loginCredential(credentialId)` Host RPC：该 credential 必须是 HTTPS 且有 host（否则返回结构化失败而不崩溃）。使用系统配置的 Git 凭据助手执行 `git credential fill`（stdin: protocol=https、host、username；不加 `-c credential.helper=`，不注入已存 secret 的 askpass，允许交互并把 GIT_TERMINAL_PROMPT 从 0 覆盖为 1、GCM_INTERACTIVE=always，安全 cwd，合理超时）。成功后解析 username/password（密码只在内存，不返回/不记录/不回显），经 DSH 凭据服务 `setSecret` 保存并必要时补 username，返回结构化结果 + 刷新后的 HostSnapshot。失败/取消/无 helper/超时保留已创建凭据、返回可读失败结果；Client 自动打开通用 Token 教程兜底。
- **FR-CRED-07**：HTTPS 凭据的 username 必填：Host `CredentialService.create/update` 对 HTTPS 空或纯空白 username 返回 `WIKI_INVALID_INPUT`；Client 表单对 HTTPS 用户名标 required 与“HTTPS 必填；SSH 可留空。”提示，并在用户名为空时禁用保存。SSH 可留空。旧 `CredentialMeta` 中 username=null 仍可读/显示（不强制迁移），但编辑 HTTPS 重新保存时必须补用户名。
- **FR-CRED-04**：不保存插件级 Git 提交身份（无身份字段、设置 UI 或 RPC）；提交作者/提交者使用仓库自身 Git 配置（`user.name`、`user.email`），push 仍使用所选 Git 凭据；遗留 `git-identity.json` 忽略且不改写。
- **FR-REPO-03**：删除一个仓库配置时，已绑定该仓库的 Session 显示“仓库不可用”，不得自动切到别的仓库；现有本地 Git 仓库文件不删除。
- **FR-REPO-04**：查看仓库时显示关键状态：是否初始化成功、默认分支、当前检出分支、可用本地分支列表、是否有未提交改动、默认分支待 push 提交数、最近错误；视图另带按分支的同步状态 `branchSync`（默认分支沿用兼容字段 `sync`）。

### 7.2 初始化与同步

- **FR-INIT-01**：添加本地空目录或空仓库时，创建最小 Wiki 结构、`.gitignore` 和格式标识，进行一次初始 commit。
- **FR-INIT-02**：添加远程仓库时，先获取并检查；若远程是空仓库，初始化结构并提交；若已经是合法 Wiki，直接接入；若是有内容但不具 Wiki 格式的普通仓库，**拒绝自动初始化**并说明原因。
- **FR-INIT-03**：初始结构使用仓库根目录 `llm-wiki.json` 作为格式/版本标识（例如 `format: "llm-wiki"`, `version: 1`），并包含 `wiki/index.md` 的最小页面。
- **FR-SYNC-01**：`wiki_commit` 成功后：若配置了远程且 `autoPush` 为真，对**本次目标 branch** 自动 push（`refs/heads/<branch>:refs/heads/<branch>`）。推送失败不回滚本地 commit；该 branch 的状态置为待同步并显示错误，后续可按 branch 重试。禁止强制 push。
- **FR-SYNC-02**：远端同步只走通用 Git CLI（现有 `RepoManager` 凭据/askpass runner 的 `git fetch origin` + 本地分支与对应 remote tracking ref 比较），对所有 Git 远端/托管平台一视同仁，不得写供应商专用 API 或按 URL host 分支。仅当本地 HEAD 是远端 HEAD 的祖先时自动 fast-forward（或等价的安全快进），且本地 ref 用 expected-old CAS 更新；本地领先保留；两者历史分叉必须停下并在严格调用（提交前预检/retrySync/pullRepo）报 `WIKI_REMOTE_DIVERGED`，非严格同步（事件/启动）记 `diverged` 状态。绝不自动 merge、rebase 或 force push；fetch 认证/网络失败不得声称已同步，且不得吞掉本地领先的 pending/`commitsAhead`。
- **FR-SYNC-04**：同步状态按 branch 保持：`branch A` 的 pending/diverged 不能被 `branch B` 的成功推送或成功同步覆盖或丢失；默认分支的旧 `sync` 字段保持兼容；`retrySync(repoId, branch?)` 先验证指定 branch，再 fetch/安全 fast-forward，最后非强制 push（省略=默认分支）；失败仍按 branch 记录（认证/失败/分叉）并保留本地 commit。
- **FR-SYNC-03**：初始化、同步或提交后的工作区不是由 Git 正常检出的状态（脏工作区、未跟踪文件、冲突）时，不得静默覆盖；应给出可行动的错误状态。fast-forward 前必须检查 checked-out 工作区干净（含 staged/unstaged/untracked）；非 checked-out 分支不得 checkout 或触碰 worktree/index，只原子更新本地 ref。
- **FR-SYNC-05（事件触发的自动同步）**：在真实 DSH 事件 `agent/pre-step` 的每个新回合首步（`step === 1`）为当前会话选中的仓库同步默认分支：fetch 后本地落后则 fast-forward；同回合后续子步骤不得重复联网；不得用 `setInterval`/`setTimeout` 轮询。fast-forward 后必须重建该分支 SQLite 搜索缓存（`SearchService.ensureFresh`）并刷新 `WikiPromptInjector` 的提示词/总览缓存；未选库或本地仓库无 origin 时 no-op。网络/认证/分叉/脏工作区等失败只记录分支同步状态（不得让 `pre-step` 抛错阻塞对话）。DSH 在 `agent/pre-step` 之前完成本轮 `systemPrompt.assemble()`：若自动同步使总览落后一步，工具读取必须仍走最新 HEAD/重建缓存，不得返回 stale 数据；刷新后的提示词/总览从后续步骤生效。
- **FR-SYNC-06（wiki_commit 提交前预检）**：每次 `wiki_commit` 必须在 repo 写锁内、读取提交基线 HEAD 之前先做远端检查/安全 fast-forward：已有目标分支同步目标分支；省略 `branch` 同步默认分支；`createBranch:true` 同步默认分支 HEAD 并确认远端不存在同名目标分支（否则拒绝），随后才按新 HEAD 走原有 snapshot/baseRevision/请求指纹/幂等/commit/push 流程。本地领先继续提交；历史分叉返回 `WIKI_REMOTE_DIVERGED` 且不提交、不覆盖；fetch 认证/网络失败优先安全拒绝提交并给清晰错误、记录状态（不可盲目本地提交造成分叉）；无 origin 的本地仓库照常。严格预检失败时 HEAD、worktree、index 与远端保持不变（已记录的状态除外）。
- **FR-SYNC-07（快进后的工作区与缓存原子性）**：checked-out 分支 fast-forward 复用 `pendingReconcile`：先持久化 `{oldHead,newHead}`，`update-ref` CAS 成功后用 `git read-tree -m -u <oldHead> <newHead>` 安全推进 index/worktree（禁止 `checkout-index -f`/强制覆盖），失败保留 `pendingReconcile`/`recovery` 并记 `WIKI_RECOVERY_CONFLICT`，后续 reconcile 与 `repairRepo` 继续可用。成功或失败都必须重建/标记该分支搜索缓存与提示词缓存；非 checked-out 分支 fast-forward 不写 pending/recovery、不切分支，仅 CAS 本地 ref 并重建该分支缓存。
- **FR-SYNC-08（DSH 启动自动拉取）**：DSH 启动/加载插件时，`VicissitudePlumeService.init()` 在完成工具/提示词/门控启动后异步启动一次非阻塞的启动同步（公开可等待 `service.startupSync` Promise，真实挂载路径必触发），按顺序遍历当时所有已配置仓库：各在 `withRepoLock` 内用现有 `syncRemoteBranch` 非严格模式拉取该仓库默认分支一次。不得 await 阻塞 init 或让失败向外抛出/成为未处理 rejection；单仓库失败（fetch 认证/网络、分叉、脏工作区等）记录对应 branch 同步状态并继续其它仓库；无 origin 跳过；插件 dispose 后 `lifetime.signal` 取消并停止后续仓库；不依赖任何 Session 绑定。fast-forward 成功后必须重建 FTS 搜索缓存（由 sync/finishReconcile 的 `ensureFresh`）并刷新 `WikiPromptInjector` 提示词/总览缓存。不新增轮询。
- **FR-SYNC-09（`pullRepo` 手动拉取 RPC）**：新增 Host RPC `pullRepo(repoId, branch?)`（Client `api.pullRepo(repoId, signal, branch?)`，endpoint `vicissitudePlume/pullRepo`）与 `ENDPOINTS.pullRepo`。先 `resolveBranch` 校验目标分支（省略=仓库默认分支），在 `withRepoLock` 内调用严格 `syncRemoteBranch`：仅 fetch + 安全 fast-forward；分叉/fetch 认证/网络失败/dirty/untracked 等按现有 `WIKI_REMOTE_DIVERGED`/`WIKI_AUTH_FAILED`/`WIKI_GIT_FAILED`/`WIKI_WORKTREE_DIRTY`/`WIKI_RECOVERY_CONFLICT` 安全拒绝；绝不 push、merge、rebase、force。无论同步成功（包括 up-to-date、本地领先、无 origin）还是同步失败，都必须随后 best-effort 调用 `search.ensureFresh(repoId, targetBranch)` 确保索引与当前 HEAD 一致（失败时保留原始同步错误为报告错误），成功时 `prompt.refreshAll()` 并 `emitChange('repo-pulled', { repoId, branch })`，返回最新 HostSnapshot；失败也刷新提示词缓存。不能复用会 push 的 `retrySync`。

### 7.3 会话选库与继承

- **FR-BIND-01**：新会话的初始仓库选择 = 当前工作区的最近选择；若没有记录则为“不使用”。
- **FR-BIND-02**：用户在创建页或会话内改动仓库选择时，同时更新该 Session 绑定和该工作区最近选择（包括选回“不使用”）。其它无关的已存在 Session 不受影响；但该 Session 的所有子代理（`origin='subagent'`，沿 `parentSession` 可多层）共享其有效绑定，因此随根会话一起生效。
- **FR-BIND-03**：会话创建后下拉框仍存在并可随时修改。选择在重启后保留；界面显示当前选择及仓库不可用状态。
- **FR-BIND-04**：仓库选择的变化从下一个模型步骤生效；正在执行的模型步骤不中途换库。
- **FR-BIND-05**：一个 Session 最多绑定一个仓库；不存在跨库搜索、跨库链接或自动汇总。
- **FR-BIND-06**：工作区使用 DSH 提供的工作区身份；没有可识别身份时才以规范化的项目路径为工作区键，不能只按项目名匹配。
- **FR-BIND-07**：每个顶层会话绑定另存两个独立开关 `injectMemoryPrompt`、`injectOverview`，默认均为 `true`，仅属于该会话并持久化到 `session-bindings.json`；不得写入 `workspace-defaults.json`，新顶层会话继承工作区仓库选择时不得继承非默认开关（仍为 `true`）。切换仓库保留该会话开关值；选择「不使用 Wiki」（`null`）时无论开关值如何都不注入提示词/总览且五个工具保持隐藏，两开关在界面隐藏。**子代理共享**：`origin='subagent'` 且有 `parentSession` 的会话不建立自己的有效绑定，始终沿祖先链（含多层子代理）使用顶层根会话的仓库与两开关；父会话切换仓库或开关时全部存活子代理同步刷新（工具门控、提示词/总览与下一步 pin）；升级前遗留的子代理本地绑定不再生效；无 `origin='subagent'` 的普通 fork/side 不继承。

### 7.4 工具可用性与工具管理插件

- **FR-TOOL-01**：模型工具固定为五个：`wiki_search`（搜索记忆）、`wiki_read`（读取记忆）、`wiki_commit`（提交记忆）、`wiki_history`（记忆历史）、`wiki_lint`（检查记忆）。没有第六个工具。
- **FR-TOOL-02**：五个工具作为普通全局工具注册，使现有工具管理插件可以统一展示和开关。工具管理插件的“工具编辑模式默认关闭、逐项打开”行为保持不变；本插件不提供自己的逐工具开关。
- **FR-TOOL-03**：本插件按有效会话绑定控制可用资格：未选仓库时，这 5 个工具在该会话及其全部子代理不可见、不可调用；根会话选择了仓库时解除根及全部子代理的本层拦截。若工具管理插件关闭了某工具（在其掩码覆盖该会话或子代理时），它仍然不可用（restrict 掩码取交集）。
- **FR-TOOL-04**：不得把工具直接注册进某个 Agent/Session 的自有作用域来绕过普通全局工具管理。若用会话级工具过滤，它只负责“有无选择仓库”，不覆盖工具管理插件的开关；子代理的仓库继承也只用本插件自己的标准 `tools.restrict` 安装/释放，不释放或改写其它插件的掩码。
- **FR-TOOL-05**：模型调用工具时，在步骤开始时确定该会话的仓库；同一调用只作用于一个仓库，并通过可选 `branch` 参数作用于一个目标分支（省略=该仓库默认分支）。没有仓库、仓库不可用、目标分支不存在/非法或认证失败时返回结构化错误（分支错误附可用分支列表与 details），不静默换库或换分支。
- **FR-TOOL-06**：每个工具必须有中文显示名；卸载插件时工具、监听器、会话过滤和 UI 全部释放。

### 7.5 五个工具

- **FR-TOOL-SEARCH**：`wiki_search` 必需 `query`，可选 `branch`（省略=默认分支）；在**目标 branch 的 HEAD 快照**对应搜索索引中找候选，返回 `branch`、`head`、`pageId`、标题、当前修订、短摘要；不得输出整页或自动拼答案。默认只搜活动页，可显式包含归档页。
- **FR-TOOL-READ**：`wiki_read` 输入页面 ID 或来源引用，可选 `branch`（省略=默认分支）；从目标 branch HEAD 快照解析页面/来源。页面可另给 `revision` 读旧提交/blob（保持旧 revision 读取语义）。返回 `branch`、Markdown 正文、当前修订、链接/反链和来源引用；结果有大小上限与续读方式。只读。
- **FR-TOOL-COMMIT**：`wiki_commit` 一次接收非空操作列表（新建、修订、归档、恢复、创建来源），最多 200 条 operations（含 `createSource`），支持同批临时键；可选 `branch`（省略=默认分支）与 `createBranch`（必须显式给 branch、目标必须不存在，从默认分支 HEAD 创建并提交）。每次提交是一个 Git commit。详见第 7.6、7.7 节。
- **FR-TOOL-HISTORY**：`wiki_history` 按 `pageId` 与可选 `branch`（省略=默认分支）在目标分支上返回提交链、版本、时间、作者 Session、subject、提交 note、diff/旧版句柄，并返回 `branch`；没有 note 时为 `null`。只读。
- **FR-TOOL-LINT**：`wiki_lint` 可选 `branch`（省略=默认分支），报告目标分支的断链、悬空来源、重复别名、索引遗漏、缓存过期等；结果带 `branch`、`head` 与 `availableBranches`，只把语义级可疑项列给会话阅读；不得自动改正文。只读。

### 7.6 页面、链接与提交

- **FR-STORE-01**：仓库中的 `wiki/**.md` 是唯一正文原文；Git 提交和 blob 是版本；搜索缓存按 branch 隔离：默认分支沿用 `.cache/llm-wiki/search.sqlite`，其它分支在 `.cache/llm-wiki/branches/<slug>-<hash>/search.sqlite`；`.cache/` 必须被仓库的 `.gitignore` 排除，且仍只放派生缓存。
- **FR-PAGE-01**：每个页面用最小 YAML frontmatter 保存 `pageId`、`title`、可选 `kind`、`aliases`、`status`、`sources`；`pageId` 永久稳定，路径/标题不是身份；改名、移动不断旧链接。
- **FR-PAGE-02**：页面正文是自由 Markdown；目录、主题、文体和取舍由作者决定，插件不设固定分类或模板校验。`index.md` 是普通页面。
- **FR-PAGE-03**：内部链接使用 `[[pageId|显示文字]]` 并只按 `pageId` 解析；同一仓库内有效，跨仓库链接无效。
- **FR-SOURCE-01**：来源记录和可选原文快照保存在 `sources/`、`raw/`，记录定位、哈希、时间；来源不可变；来源缺失或不可读时必须明确报错。来源通过 `wiki_commit` 的 `op:"createSource"` 创建：`sourceId` 全局唯一（字母/数字开头，可含 `._-`，1-128 字符），`record` JSON 对象写入 `sources/<sourceId>.json`；若 `record.rawPath` 是新的 `raw/` 路径，可在同批用 `rawContent` 写原文快照；已有 sourceId 或 raw 路径拒绝覆盖。同批页面的 `sourceRefs` 可引用同批 `createSource` 的 sourceId。
- **FR-COMMIT-01**：所有写操作经 `wiki_commit` 形成一个 Git commit；正文、frontmatter、短索引、来源引用与链接在同一提交快照中一起生效。
- **FR-COMMIT-02**：修改已有页面必须带 `baseRevision`（当前页面的 Git blob OID）；任一页版本已变就整批拒绝并列冲突，不自动合并、不覆盖。幂等键重试只生效一次并返回同一 commit/结果。新提交的请求指纹固定包含目标 branch（并写 `Target-Branch:` trailer），默认分支切换后跨 branch 同 key 不得重放；旧版无 branch 指纹仅在显式冻结的 `legacyFingerprintBranch` 上以旧公式（note 先归一化）兼容。
- **FR-COMMIT-03**：每次提交先按 FR-SYNC-06 完成远端预检/安全快进，再以目标 branch 当前（预检后）commit 为父（新分支以预检后默认分支 HEAD 为父），在临时 Git index 上构造 tree 并 `commit-tree`，再以读取到的 old head 对 `refs/heads/<branch>` 做 expected-old `update-ref` CAS；新分支用 expected-absent（空 old）原子创建，不能原地覆盖。目标 branch 不是当前 checked-out 分支时不做 checkout/reset、不触碰工作区/索引，可在当前 worktree dirty 时独立完成；目标正是 checked-out 分支时沿用 worktree clean 检查、`pendingReconcile` 与安全 `read-tree -m -u` reconcile 流程。提交成功后才同步受影响的缓存/工作区；失败只能标记待修复，不能伪称 commit 失败。外部移动目标 ref 时 CAS 失败报 `WIKI_REF_CONFLICT`。
- **FR-COMMIT-04**：checked-out 目标分支工作区有未提交改动时不覆盖，报脏工作区；非 checked-out 目标分支不受当前工作区脏状态阻塞且绝不覆盖本地改动。提交信息记录作者 Session、幂等键等审计信息；不重写历史、不物理删除旧正文。
- **FR-INDEX-01**：每个分支的搜索索引用 SQLite FTS5 存储，可按 (branch, head) 维度从该分支 HEAD 的 Markdown 重建；重建失败或尚未追上目标 branch HEAD 时不得声称“没有记忆”。分支缓存互不混用。
- **FR-INDEX-02（v1 实现修正）**：派生数据只物化每个 (branch, head) 的 `pages` / `page_fts` / `index_meta`；链接/反链从目标 branch HEAD 按需解析，历史由 Git / `wiki_history` 提供。原设计的 `log.md`、`catalog.json` 与 `links` 表在 v1 **未实现**，不得当作已实现能力。

### 7.7 多分支目标选择与显式创建（v1.1）

- **FR-BRANCH-01**：5 个模型工具 `wiki_search` / `wiki_read` / `wiki_commit` / `wiki_history` / `wiki_lint` 全部接受可选 `branch: string`；省略时使用仓库默认分支（`repo.branch`）；旧版不带 branch 的调用行为兼容。工具描述须明确 branch 可选、默认分支与 `createBranch` 语义。
- **FR-BRANCH-02**：`branch` 只接受本地 `refs/heads/<branch>` 分支名，用 `git check-ref-format refs/heads/<name>` 校验；拒绝空字符串、`HEAD`、`refs/...`、以 `-` 开头及含 rev 运算符的名字；绝不把任意 commit/blob/rev 当 branch 解析。非法名返回 `WIKI_INVALID_INPUT`。
- **FR-BRANCH-03**：目标 branch 不存在且未显式创建时返回 `WIKI_BRANCH_NOT_FOUND`，消息列出可用本地分支，details 带 `{ branch, defaultBranch, availableBranches }`；`wiki_lint` 结果/浏览列表与 RepoView 提供 `availableBranches`。
- **FR-BRANCH-04**：所有读操作按目标 branch 的 HEAD 快照：`wiki_search` 搜该分支缓存；`wiki_read` 读该分支页面/来源（同时给 `revision` 时保持旧 commit/blob 读取语义）；`wiki_history` 在该分支上跑历史；`wiki_lint` 检查该分支。结果都显式带 `branch`（读结果保留 head/revision/currentRevision）。
- **FR-BRANCH-05**：`wiki_commit` 可写任意已存在本地分支，父提交是该目标 branch 当前 commit；只有目标正是当前 checked-out 分支时才要求 worktree clean 并走旧 pendingReconcile/reconcile 流程；其它目标 branch 完全通过 Git 对象与 `refs/heads/<branch>` 更新完成，不切分支、不 checkout/reset，不触碰当前 worktree 或 index。
- **FR-BRANCH-06**：`wiki_commit` 可选 `createBranch: boolean`：为 true 时必须同时显式给 `branch`（否则 `WIKI_BRANCH_REQUIRED`），该 branch 必须不存在本地（否则 `WIKI_BRANCH_EXISTS`；远端跟踪分支已存在且本地不存在时以 `WIKI_REMOTE_DIVERGED` 拒绝自动创建），先按 FR-SYNC-06 同步默认分支 HEAD，再从该默认分支 HEAD 创建新分支并提交；以 expected-absent update-ref 原子创建，并发创建竞争报 `WIKI_REF_CONFLICT`。目标等于默认分支且不存在照常报错；默认分支不存在也报 `WIKI_BRANCH_NOT_FOUND`。`: false`/省略绝不自动创建。成功 `createBranch` 的同幂等键重试仍按 trailer 重放。
- **FR-BRANCH-07**：push 只针对目标 branch；同步状态按 branch 持久化（默认分支兼容沿用 `record.sync`，其它分支在 `record.branchSync[branch]`）。A 分支 pending/diverged 不被 B 分支成功覆盖；`retrySync(repoId, branch?)` 先 fetch/安全 fast-forward 再按分支重试 push；远程分叉只标记该 branch 且不 force push。带 `branch` 的 `wiki_commit` 同样在提交前同步该目标分支（FR-SYNC-06），非 checked-out 分支快进只更新 ref 与缓存、不换 worktree。
- **FR-BRANCH-08**：搜索缓存按 branch 区分（至少 (branch, head) 维度）；默认分支兼容旧路径 `.cache/llm-wiki/search.sqlite`，其它分支独立路径；`ensureFresh`、`search`、`inspectCache` 均 branch-aware；`.cache/` 仍被 ignore 且只放派生数据。
- **FR-BRANCH-09**：Wiki 浏览页（侧栏 main panel）提供只读的“查看分支”下拉：列出可用 branches，默认选中仓库默认 branch；browse/search/read/history/lint 请求都带 `branch`；切换 branch 清理旧页面/旧搜索结果/旧阅读状态，并防旧响应覆盖。会话顶部仓库选择器不增加 branch（会话仍只绑定仓库）。
- **FR-BRANCH-10**：RepoView 扩展 `availableBranches` 与 `branchSync`；browse/search/read/history/lint 的 Host/客户端返回类型均带 `branch`；旧 state 记录（无 branchSync）与旧版无 branch 调用兼容。

### 7.8 界面

- **FR-UI-01**：仅一个 Settings section（“Wiki 记忆”）含“Wiki 仓库”和“Git 凭据”两个管理区域，支持添加、编辑、删除、测试连接和查看同步状态；仓库卡片显示 `availableBranches` 与每个非默认分支的 `branchSync` 状态/待推送数/错误，`pending`/`diverged` 的非默认分支有按该 branch 调用的 `retrySync` 按钮，默认分支原有状态与重试入口保持不变；每个仓库卡片另有手动「拉代码并重建索引」按钮（FR-UI-05）。保存仓库按钮在初始化/提交期间显示保存中/正在初始化并保存、spinner 与 aria 状态。HTTPS 凭据表单显示可选 Git 服务器地址输入（含 hint）；新增带 host 的 HTTPS 凭据成功后自动请求 `loginCredential` 并显示“正在请求系统登录…”：成功显示成功状态并刷新 snapshot，失败显示可读错误并自动打开现有 Token 教程；无 host 不调用登录并明确走教程；已有 https+host 条目有“系统登录”按钮可重试；凭据列表显示 host；HTTPS 用户名标必填（required/aria-required）并显示提示，空用户名禁用保存，SSH 可留空。 添加/编辑仓库与凭据统一在可访问弹窗中完成（`role=dialog`、`aria-modal`、`aria-labelledby` 唯一标题 id；打开聚焦首字段/对话框、Tab 陷阱、Escape 与遮罩可关闭并把焦点还原到触发按钮；busy 时禁止关闭；关闭清空表单状态/测试结果；保存与测试连接成功/失败均在弹窗内可读，保存成功自动关闭并显示 notice，失败保持弹窗与输入）。已选具体仓库时下拉菜单最底部显示两个独立 `menuitemcheckbox` 开关（中文标签精确为「自动注入记忆提示词」「自动注入短索引总览」，英文 `Auto-inject memory prompt` / `Auto-inject short index overview`），选择「不使用 Wiki」时隐藏；切换开关调用 `setSessionInjection` 保存并即时更新，保存失败保留原状态并显示可重试错误。
- **FR-UI-02**：空白新会话页顶部选项行（`conversation.hero.options`，order 35）与已有会话标题栏右侧 utilities（`conversation.session.header.utilities`，order 85）互补显示同一个 compact 图标+文字+下拉 `Menu` 选择器；不注册 `conversation.input.left`。默认“不使用 Wiki”，选项包含 noRepo 和各仓库名称、状态/不可用项；选择须即时反映到会话绑定与工作区最近选择。
- **FR-UI-03**：v1 提供页面内容只读的记忆浏览页，注册为左侧栏 main panel（`sidebar.panellist` + `main`，同 id `vicissitude-plume-browser`，sidebar order 32），不是 Settings section。桌面两栏（左侧可滚动/粘性页面与搜索结果列表、右侧阅读详情），窄屏单列；正文安全 Markdown 渲染（共享 `MarkdownText`），元数据/差异/lint 折叠；首次进入/切换仓库自动加载，选中页面有 loading 且旧响应不覆盖新选择；搜索 Enter/按钮、无 query 回页面、含归档刷新；保留旧 revision、续读、历史分页、link/backlink/source 跳转与 lint。浏览页头部另有只读“查看分支”下拉（`browserBranch`，默认仓库默认分支、列出可用 branches）；切换分支清理旧页面/结果/阅读状态并防旧响应覆盖；browse/search/read/history/lint 请求全部带 branch。未手动选过分支时跟随配置默认分支变化，显式选过后在其仍可用时保留；目标 branch HEAD 未返回前只显示加载占位、不得回退显示 worktree 的旧 HEAD。头部还有「拉代码并重建索引」按钮（FR-UI-05），它只做通用 fetch + 安全 fast-forward 与缓存重建，不提供直接编辑 MD 的 UI。
- **FR-UI-04**：Client 只通过 Connection RPC 访问 Host，不直接访问仓库文件或缓存，不轮询；所有界面文案有中英文 locale，采用 DSH 现有 UI 规则；加载/错误/空状态可读可操作，使用 role=status/aria-live/aria-busy 与可访问名称。
- **FR-UI-05（手动「拉代码并重建索引」按钮）**：设置页每个仓库卡片动作行与 Wiki 浏览页头部各有一个按钮，可见文案与可访问名称一致：中文精确「拉代码并重建索引」，英文 “Pull code and rebuild index”（busy 文案中英文进入 locale：pullingRepo/pullDone）。设置页按钮调用 `pullRepo(repo.repoId, signal)`（省略 branch=默认分支）；浏览页按钮使用当前选中仓库与当前 activeBranch（点「查看分支」选定或默认）调用 `pullRepo(repoId, signal, activeBranch)`。点击期间按钮 `disabled` 且 `aria-busy`（浏览页同时禁用仓库/分支下拉），防重复点击只发一次 RPC；设置页完成后应用返回的 HostSnapshot 并显示成功通知，失败显示真实错误且恢复按钮；浏览页成功后必须重新加载仓库快照、当前列表/搜索（沿用搜索词/归档状态）、当前选中页面与已加载的 lint（避免继续显示旧 HEAD 或旧缓存标记），并显示成功状态；失败以可见 `role=alert` 显示真实脱敏错误并恢复按钮。中英文 locale 键完整；两个入口的 RPC 不 push，错误语义同 FR-SYNC-09。

### 7.9 生命周期与依赖

- **FR-LIFE-01**：一个包 `@trisetide/vicissitude-plume`，包含 Host 与强相关 Web Client；不依赖 ElyH 的其它插件或按名称检查它们是否存在。
- **FR-LIFE-02**：工具注册、作用域过滤、每个 Agent 的记忆提示词与短索引总览两个 `systemPrompt` section、监听器、UI slot 和 RPC 都在 `ctx.effect`/Agent 作用域中释放；卸载后无残留，数据（含每个仓库的提示词文本与会话开关）保留。重新加载后仓库配置和会话绑定恢复。
- **FR-LIFE-03**：安装后未选择任何仓库的会话不显示 5 个 Wiki 工具，也不注入记忆提示词或短索引总览；插件不得设全局“启用记忆”开关或修改别人的工具开关。
### 7.10 每仓库记忆提示词与短索引总览

- **FR-PROMPT-01**：每个 Wiki 仓库独立保存 `prompt: { text: string }` 记忆提示词文本（取消每仓库 `enabled` 字段/开关，不再设置固定字符上限）。新建仓库与缺失/非法提示词的旧状态默认预置当前确认的默认记忆提示词（`DEFAULT_WIKI_MEMORY_PROMPT`，含「让记忆连成网」的 `[[pageId|文字]]` 正文引用指引；用户可自行编辑，升级不自动覆盖已保存文本）；旧 `repositories.json` 缺少 `prompt` 或 `text` 非字符串时加载默认文本；旧 round1 `{ enabled, text }` 记录迁移为只保留 `text`，保存的空文本保留；`updateRepo` 未带 `prompt` 时保留原文本。
- **FR-PROMPT-02**：会话级两个独立开关 `injectMemoryPrompt`、`injectOverview` 默认均为 `true`，保存在会话绑定（`session-bindings.json`）并在重启后保留；`workspace-defaults.json` 只保存 `repoId`/时间，不存开关；新会话继承仓库选择但开关始终默认 `true`。切换仓库保留该会话开关值；`repoId=null` 时两开关界面隐藏，且无论取值如何均不注入任何文本、五个工具保持隐藏。
- **FR-PROMPT-03**：仅当会话当前选中仓库且 `injectMemoryPrompt=true` 时，通过 DSH 官方 `systemPrompt` 扩展点按 Agent 作用域注入记忆提示词 section（`vicissitude-plume:wiki-memory`，order 400，`interpolate:false`，保留 `{{...}}` 字面量），来源为仓库设置中的 `prompt.text`（空白文本不注入）。不得使用 `agent.inject` 或用户消息，不得轮询。选库会话（含继承工作区选库的新会话）在会话开始时首次组装即注入；上下文压缩后的下一次模型尝试由 DSH 按当前活跃 section 重建系统头，提示词必须仍在。
- **FR-PROMPT-04**：仅当会话当前选中仓库且 `injectOverview=true` 时，通过同一 Agent 的第二个独立 `systemPrompt.section`（`vicissitude-plume:wiki-overview`，order 410，排在记忆提示词之后，`interpolate:false`）注入短索引总览。来源必须是所选仓库**默认分支 HEAD** 上 active Markdown 页面 `wiki/overview.md` 的正文，直接读取 Git blob；不是 SQLite 或插件 state 副本，不自动创建，不设字符数上限、不截断。页面缺失、正文为空/纯空白或已归档时该 section 为空。`wiki_commit` 成功后以及选库、开关、仓库默认分支/配置变更、DSH 启动自动拉取/每回合首步 pre-step/手动 `pullRepo` 的 fast-forward 改变默认分支 HEAD 后、卸载时刷新或移除；会话开始、继承选库的新会话、压缩后都要仍在。两 section 互相独立，任一开关关闭只撤回对应 section。
- **FR-PROMPT-05**：设置页每个仓库卡片在现有“编辑/测试连接/删除”之后（“删除”右侧）提供“记忆提示词”按钮（英文 `Memory prompt`），点击打开共用 `ModalDialog` 弹窗：预填当前文本的可编辑多行文本框、恢复默认（恢复默认文本）、保存、取消；无每仓库启用/关闭开关，不因空文本或长度禁用保存。沿用 `role=dialog`/`aria-modal`/`aria-labelledby`/焦点陷阱/Escape/焦点还原/busy 禁止关闭；中英文 locale 完整；不得改变原“编辑仓库”弹窗既有行为。
- **FR-PROMPT-06**：新增 Host RPC `setSessionInjection({ sessionId, injectMemoryPrompt?, injectOverview? })`（Client `api.setSessionInjection(sessionId, patch, signal)`），校验提供的字段为布尔并同步刷新注入缓存；`getSessionRepo`/`setSessionRepo`/`setSessionInjection` 返回的 `PickerSnapshot` 含 `injectMemoryPrompt`、`injectOverview`；顶部共享 `RepoPicker`（hero 与 header 两处）在已选具体仓库时于菜单最底部渲染两个可独立切换、可访问的开关，默认均选中；无库时不显示；切换仓库保留值；保存失败保留显示值并显示可重试错误。
- **FR-PROMPT-07**：提示词配置持久化在插件 `stateDir/repositories.json`，重启保留。Host RPC `setRepoPrompt({repoId, prompt})`（Client `api.setRepoPrompt(repoId, prompt, signal)`）校验 `prompt` 为对象且 `text` 为字符串，允许空文本与任意长度；`updateRepo` 的 patch 可带部分 `prompt: { text? }`，未带时保留原提示词。校验失败返回 `WIKI_INVALID_INPUT` 且不覆盖已存配置或其他字段。修改提示词文本、会话开关、切换选库（含另一仓库或 `null`）、`wiki_commit` 成功修改总览、DSH 启动自动拉取/每回合首步 pre-step/手动 `pullRepo`/`retrySync` 的 fast-forward 改变默认分支 HEAD 后，后续模型步骤应看到相应新文本/空文本，并与五工具门控、session binding、`agent/pre-step` pin 在相同步骤边界生效；首步 pre-step 同步晚于该步组装时，该步工具仍读最新 HEAD，新总览从下一步生效；已开始步骤保持旧 pin。插件 dispose/卸载必须释放全部 Agent 作用域的两个 system prompt section 与监听器，之后新建 Agent 不得再注册；提示词配置、会话开关与仓库数据保留。
- **FR-PROMPT-06**：插件 dispose/卸载必须释放全部 Agent 作用域的 system prompt section 与监听器，之后新建 Agent 也不得再注册；提示词配置与仓库数据保留。

## 8. 非功能要求、权限与隐私

- **原子与恢复**：一次提交一个 Git commit；校验、构造失败不产生 commit；目标 branch ref 切换后 Git 对象是权威，缓存和工作区可重建；多分支下按 branch 的 CAS 与 per-branch 缓存/同步互不干扰。
- **规模与性能**：目标每仓库约 1 万页、总正文 100 MB 以内；读页与搜索达到本地交互级，搜索缓存重建不阻塞启动。
- **兼容**：DSH `^0.4.0-rc.1`、Node `^24.22.3 || >=26.13.1`；不修改 `dsh/dsh-0.4.0-rc.1/`；使用标准 DSH 工具、会话作用域、凭据、Client Slot 和 RPC。
- **权限与隐私**：不建立额外的角色/可见性系统；使用本机 DSH 与文件权限。访问令牌或密码只保存在宿主凭据存储或系统 keychain；日志不输出正文、凭据和完整 remote URL（URL 中的账号信息要脱敏）。
- **跨平台**：Windows、macOS、Linux 都应能完成凭据配置、连接测试和自动 push；系统凭据助手是首选，UI 兜底不可少。
- **可读可带走**：没有插件，仓库仍可用普通 Git 和 Markdown 工具打开，历史和原文不依赖插件缓存。

## 9. 验收

- **AC-01 多仓库配置**：添加两个仓库并分别成功初始化；一个共享凭据、一个独立凭据都能使用；带 host 的 HTTPS 凭据可通过 `loginCredential` 使用系统 Git 凭据助手登录并保存访问令牌，失败保留凭据；访问令牌或密码不会进入仓库、配置文件或快照。
- **AC-02 初始化规则**：空本地仓库、空远程仓库、已有合法 Wiki 仓库都能接入；非空普通 Git 仓库被拒绝且未被改动。
- **AC-03 会话选择**：新会话默认无仓库；同一工作区上次选择后，新会话继承；会话内可改选择；已有会话不被别的会话选择影响；重启后仍保留。
- **AC-04 工具可见性**：未选库的会话看不到、不能调用 5 个工具；选库后可用；子代理（含多层）共享根会话的有效绑定：根开则子代理/孙代理的 5 个工具皆可见可用，根关则整棵会话树一起隐藏，父切换后已存活后代同步，普通 fork 不继承，遗留子代理本地绑定不生效；若外部工具管理插件对根或子代理再 `tools.restrict` 关闭某个工具，该工具仍不可用且释放后恢复；工具管理插件默认行为未改。
- **AC-05 跨会话找回**：在另一个会话、重启后，对新库运行 `wiki_search` / `wiki_read` 能读回同一条记忆和来源。
- **AC-06 版本与冲突**：同一页修订出新版后旧版仍可读；旧版全文可通过 Git 找回；并发提交基于旧 `baseRevision` 时第二个整批失败，无新 commit。
- **AC-07 幂等与崩溃**：同幂等键重试只生成一个 commit；在提交前、中、后终止进程，HEAD 只可能是完整旧态或完整新态。
- **AC-08 自动 push 与远端同步**：有远程的仓库提交成功后自动 push；人为制造 push 失败时本地 commit 保留，界面显示待同步，重试可恢复。两个独立 clone/state 共用一个裸远程时：A push 后 B 的回合首步 `agent/pre-step` 自动 fetch+fast-forward 并重建 SQLite 搜索与提示词/总览缓存（同回合后续 step 不重复 fetch）；B 未走事件直接 `wiki_commit` 时先在工具内 fetch/FF 再提交，parent 为远端新 HEAD 且 push 成功；B 本地领先保留 pending/提交；两边分叉时 `wiki_commit` 报 `WIKI_REMOTE_DIVERGED` 且 HEAD/worktree/远端不变；checked-out dirty/untracked 不覆盖；非 checked-out 分支只更新 ref 不换 worktree；无 origin 不受影响；fetch 网络/认证失败拒绝提交并记录，不宣称同步成功；所有远端用同一通用 Git CLI（含非 GitHub URL 经 `insteadOf` 映射验证），无供应商 API/轮询。
- **AC-09 只读浏览**：从左侧栏打开 main 浏览页可自动加载页面并看搜索、Markdown 正文、来源、历史 diff 和 lint；不直接读 Git/缓存，不轮询。
- **AC-10 可卸载与独立运行**：卸载后无残留工具/限制/监听器/UI；没有 ElyH 其它插件时，上述能力仍成立。
- **AC-11 缓存重建**：删掉 `.cache/llm-wiki/` 后搜索仍能从 Markdown 重建；Git 历史与正文不受影响。
- **AC-12 多分支**：五个工具都能用 `branch` 读取/搜索/历史/lint/提交非 checked-out 分支且不改变当前 worktree（dirty 也保留）；`wiki_commit` 无 branch 仍用默认分支旧流程；`createBranch` 从默认分支 HEAD 原子创建并拒绝重复/缺 branch/非法名；分支不存在时列出可用 branches；两个 branch 的搜索缓存互不混；branch A push 失败 pending 不被 branch B 成功覆盖，可按 branch 重试；浏览页“查看分支”下拉切换会让所有请求带 branch 并防旧响应覆盖。
- **AC-13 记忆提示词与短索引总览**：每个仓库默认带逐字默认提示词文本且无 per-repo 启用开关/字符上限；设置页“记忆提示词”按钮打开可访问弹窗，可编辑多行文本、恢复默认并保存/取消；顶部共享选库菜单在已选仓库时显示两个独立会话开关（中文标签精确为「自动注入记忆提示词」「自动注入短索引总览」），默认 true、持久化、切换仓库保留、选择「不使用 Wiki」时隐藏且不注入，新会话不继承非默认开关；两个开关分别控制真实 DSH `systemPrompt` 的两个 Agent 作用域 section；总览来自所选仓库默认分支 HEAD 的 active `wiki/overview.md` 正文（缺失/空/归档为空，无字符上限/截断，不落 state/SQLite），`wiki_commit` 修改、选库、开关、默认分支/配置变更后刷新，压缩后两 section 都重建且无重复，dispose 清理全部 section 与监听；旧 state 缺失/round1 `{enabled,text}` 正确迁移、非法 RPC 输入被拒绝且不覆盖；中英 locale 完整；仓库文件、既有用户数据与 `homes` 配置不变。
- **AC-14 启动自动拉取与手动按钮**：DSH 启动真实挂载插件时非阻塞地对所有已配置仓库默认分支触发一次同步（`service.startupSync` 可等待），落后仓库 fast-forward 并重建 FTS/提示词/总览；无 origin 跳过，坏仓库记 failed 且不影响其它仓库；`pullRepo` 在 up-to-date 且缓存缺失时也重建、本地领先保持 pending 且不 push、真正分叉/认证失败安全拒绝且仍确保当前 HEAD 缓存新鲜、无 origin 成功；Wiki 浏览页（当前分支）与设置页仓库卡片（默认分支）均有中文精确「拉代码并重建索引」/英文 “Pull code and rebuild index” 按钮，忙碌时 disabled+aria-busy 防重复点击，成功后浏览器重载列表/当前页/已加载 lint 与 HEAD 标签、设置页应用新 HostSnapshot 并显示成功通知，失败显示真实可见错误并恢复按钮；完整测试为 15 files / 131 tests。

## 10. 首版不做

不迁移旧 `Data/workspace`（导入器另做需求）；不做自动摘要、自动生成主题或关系；不做向量检索或自动推断关系边（只读图谱可视化使用显式 wikilink，另允许明确标注的同目录布局辅助线）；不做跨仓库搜索/链接；不做多人共享或云同步；不做自动 merge/rebase/force push；自动 fetch 与安全 fast-forward 仅按 FR-SYNC-05/06/08/09 的四个触发点（每回合首步 `agent/pre-step`、DSH 启动自动拉取、两个手动按钮、`wiki_commit` 预检；另 `retrySync`）发生且仅限本地 HEAD 是远端 HEAD 祖先；不做 Session 预设和逐项工具开关；不创建会话、记忆 Session 或 `wiki_request_review`；不写任何 `SOUL` / `USER` / `MEMORY`。
## 11. 知识图谱可视化（2026-12-26 增补）

- **FR-GRAPH-01（图谱数据）**：Host 必须从所选分支 HEAD 的同一只读快照生成图谱：节点为页面（默认仅 active，可选 includeArchived），边为正文 `[[pageId|label]]` 的真实 wikilink（按 source/target/label 去重，悬空目标不进入边，Self-loop 不计为邻居）；返回 degree/inDegree/outDegree/orphan/sourceCount、kinds 与 stats。分支参数走同一 `resolveBranch`；图只读，不写 state、SQLite 或仓库；新 RPC 使用 Client API 与错误脱敏。
- **FR-GRAPH-02（图谱界面）**：Wiki 只读浏览页提供「页面 / 图谱」切换；2D SVG 图按 kind 着色、节点大小随连接度√缩放；支持全局图与以选中页为焦点的局部图（深度 1–3）、kind/关键词筛选、显示孤立页、是否包含归档页、缩放、平移、适配、悬停高亮邻居、点击节点打开对应原页面、快速跳转。默认可显示的同目录结构辅助线必须与真实 wikilink 线型区分（虚线）并在 UI 标为“非引用”、可关闭；不能引入外部网络/CDN，不修改内容。布局使用确定性 2D 力导向；246 节点规模必须可用。
- **FR-GRAPH-03（提示词引用）**：默认提示词包含「让记忆连成网」指引，教模型对相关已有页面用 `[[目标页面的 pageId|显示文字]]` 在正文里建立真实引用（确认 pageId、只链接真实相关页、不只靠 Index、修订时保留并补齐）；不自动改写用户已保存的提示词。
- **AC-15 知识图谱**：从实际 Wiki 可打开图谱看到页面与真实 wikilink 的结构（当前 246 页、245 条真实引用、234 条同目录辅助线），点击节点进入原页面，返回后可切局部图；筛选、搜索、孤立页、归档页、缩放/平移/适配与错误重试可用；只读不写。测试须覆盖数据去重/度数与孤立、归档/分支、同目录辅助线与局部子图、布局确定性/边界与局部锚点居中、图谱 UI 切换/拖拽平移（不崩溃且 viewBox 更新）、过滤/搜索/缩放/局部图、点击打开页面与错误恢复。完整测试基线为 15 files / 128 tests；另已在 Playwright Chromium 中连接真实 Elysia-Wiki（246 页、245 条真实引用）验收全局图、拖拽、悬停高亮、点击打开页面与局部图。
