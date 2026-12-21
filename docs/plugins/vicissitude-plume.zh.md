# Elysium/Vicissitude-Plume（渡尘之羽）

> 状态：2026-12-21，**规划（仓库已初始化，功能尚未实现、未挂载任何 profile）**。
> 需求：[Vicissitude-Plume 需求文档](../architecture/llm-wiki/REQUIREMENTS.zh.md) · 开发：[开发文档](../architecture/llm-wiki/DEVELOPMENT.zh.md) · 架构：[插件架构图](../architecture/llm-wiki/diagrams/plugin-architecture.png)。

## 1. 身份与状态

| 项 | 值 |
|---|---|
| 显示名 | Elysium/Vicissitude-Plume（渡尘之羽） |
| 包名 | `@trisetide/vicissitude-plume` |
| 插件 id | `vicissitude-plume` |
| 目录 | `vicissitude-plume/`（ElyH 根目录下的独立 git 子模块） |
| 仓库 | `https://github.com/TriSeTide/dsh-vicissitude-plume` |
| 角色 | 泛用 DSH 多仓库 LLM Wiki：仓库配置、会话选库、5 个模型工具、只读浏览页 |
| DSH 兼容 | `^0.3.0-rc.4` / Node `^24.22.3 || >=26.13.1` |
| 当前状态 | 仅初始化仓库与设计文档；**无模型工具、无 UI、无存储实现** |

这是通用插件，不是 ElyH 专用组件。它不依赖 Daybreak-Sentinel、Relentless-Sword、Flawless-Ego 或会话群组，也不要求安装任何其它 ElyH 插件。

## 2. 职责与非职责

**职责：**

- 管理多个 Wiki 仓库配置；为每个仓库引用共享或独立的 Git 凭据。
- 校验并初始化空仓库；已存在的合法 Wiki 仓库直接接入；非空普通 Git 仓库拒绝自动初始化。
- 记录 `sessionId → repoId | null`，并保存每个工作区最近一次改变过的选择供新会话继承。
- 提供会话级选择下拉（新会话页与会话内都保留），以及只读的记忆浏览页。
- 注册 `wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint` 五个普通全局工具；按会话是否选库控制本插件这一层可用性。
- 以 Git + Markdown 为权威原文/版本，每个仓库独立的 `.cache/llm-wiki/search.sqlite` 为派生搜索缓存。
- 提交成功后按仓库设置自动 push；push 失败保留本地 commit 并显示待同步。

**非职责：**

- 不创建 Session，不管理预设，不做“记忆 Session / 学习 Session / 谁可以写”。
- 不提供工具的逐项开关；现有工具管理插件的行为不变。
- 不做 `wiki_request_review`、上下文事件订阅、时间引擎或 Daybreak-Sentinel 适配。
- 不自动总结或生成记忆，不做向量/知识图谱，不跨仓库搜索，不写 `SOUL.md` / `USER.md` / `MEMORY.md`。
- 不修改 `dsh/`，不自动 pull/rebase/force push，不自动迁移旧 `Data/workspace`。

## 3. 包内结构（目标）

```text
vicissitude-plume/
  package.json
  cordis.patch.yml
  README.md / README.en.md
  src/
    index.ts                 # Host 入口（name / inject / Config / apply）
    repo/                    # 仓库注册表、Git、凭据、初始化、同步
    session/                 # 绑定、工作区默认、工具可用性 gate
    wiki/                    # 页面、提交、历史、来源、链接、搜索缓存、lint
    client/                  # 设置页、会话选择器、只读浏览页
  tests/
  tsconfig*.json / tsdown.config.ts / vitest.config.ts
  build/harness/...          # 有 dsh.client 时的客户端打包预设
```

初始仓库目前只包含占位 Host 入口与契约测试；`src/client` 等按 Elysian 规范在实现时补齐。

## 4. 事件 / 触发器

没有自有上下文事件 kind，也不发布 Daybreak-Sentinel 事件。只使用 DSH 生命周期钩子：`agent/created` / `agent/disposed` 维护每个 live Agent 的会话工具过滤，以及 UI RPC 的用户操作（选择仓库、添加仓库等）。不创建定时器或后台心跳。

## 5. 工具与 RPC

**模型工具（固定 5 个）：**

| 工具 | 中文名 | 作用 |
|---|---|---|
| `wiki_search` | 搜索记忆 | 在当前仓库找候选页，返回 pageId、标题、修订、摘要 |
| `wiki_read` | 读取记忆 | 读当前或旧版正文、链接/反链与来源引用 |
| `wiki_commit` | 提交记忆 | 唯一写入口；一批操作形成一个 Git commit |
| `wiki_history` | 记忆历史 | Git 提交链、作者、时间与 diff |
| `wiki_lint` | 检查记忆 | 报告断链、缺来源、重复别名、缓存过期等，不自动改 |

**界面 RPC（规划）：** 仓库列表/增删改查、测试连接、凭据条目管理、获取/设置会话仓库、获取工作区默认、搜索/读页/历史/来源/lint 浏览。Client 只经 Connection RPC 访问 Host，不直接读仓库或 SQLite。

## 6. standalone / managed

不适用。本插件不是外部事件源，没有 managedBy 或 manage 开关；不依赖 Daybreak-Sentinel，也不提供 standalone 事件投递。

## 7. 状态与持久化

- 插件状态：`dshHomePath('vicissitude-plume')` 下 `repositories.json`、`credentials.json`（无秘密）、`session-bindings.json`、`workspace-defaults.json`。
- 每个 Wiki 仓库：`llm-wiki.json`、`.gitignore`、`wiki/**.md`、`sources/`、`raw/`、`.git/`；搜索缓存位于被忽略的 `.cache/llm-wiki/search.sqlite`。
- 凭据秘密：DSH 凭据服务或系统 keychain/凭据助手，绝不在仓库、插件配置或日志中。

## 8. 权限、隐私、安全

不建立自己的角色/可见性模型。使用本机 DSH 与文件权限；任何会话只读写其当前绑定仓库。所有 Git 参数走白名单式调用，不能把用户输入拼成 shell；取消/超时要有界。日志脱敏，不输出 secret 或含账号的 remote URL。

## 9. 生命周期、失败与恢复

- 所有工具注册、工具过滤、监听器和 UI 注册使用 `ctx.effect`，卸载时释放；状态与仓库保留。
- 仓库缺失/删除：绑定仍保留但显示不可用；本次步骤调用返回 `WIKI_REPO_UNAVAILABLE`，不自动换库。
- Git 工作区脏、baseRevision 过期、远程分叉、push 失败：明确状态和重试路径；绝不覆盖、不 force、不把成功 commit 说成失败。
- 搜索缓存缺失或损坏：从 HEAD 重建；重建失败时报告 degraded，不当作空记忆。
- 自动 push 失败：本地 commit 保留，显示待同步与错误。

## 10. 测试与验收

按需求文档 AC-01 至 AC-11。重点覆盖：多仓库与共享/独立凭据、初始化规则、会话继承（含 `null`）、工具门与现有工具管理插件共存、Git 提交冲突/幂等、缓存重建、自动 push 失败保留 commit、卸载清理。未实现前不得把这些能力写成可用。

## 11. 边界与迁移

这是对 2026-11-18 LLM Wiki 讨论稿的收束：去掉记忆 Session、学习 Session、派工、可见性域和 `wiki_request_review`；加入通用 DSH 的多仓库配置、Git 凭据、会话选库和工具管理共存。旧 `Data/workspace` 迁移不在 v1 范围内。
