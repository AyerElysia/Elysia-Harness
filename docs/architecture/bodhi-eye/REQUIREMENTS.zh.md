# 善法之瞳（Elysium/Bodhi-Eye）需求与设计

> 状态：2026-12-29（含当日更正与命名），需求已记录；核心实现（分页/摘要/工具/权限/压缩目录/中文）完成，typecheck、2 文件 12 项测试与 build 通过；独立仓库已建并推送；pnpm-lock、profile 挂载与发布待后续。
> 关联：[ElyH 插件开发规范](../elyh-plugin-spec.zh.md) · 官方参考实现：`@deepseek-ai/dsh-tool-session-query`、`@deepseek-ai/dsh-session-query`、`@deepseek-ai/dsh-session-search`、`@deepseek-ai/dsh-tool-session-list`、`@deepseek-ai/dsh-session-title-llm`、`@deepseek-ai/dsh-auxiliary-model`。

## 1. 目标与定位

新增一个独立的 ElyH 只读插件，把**当前会话以及允许范围内的其他会话的原始对话日志**整理成「分页目录 + 每页摘要 + 可按轮/按页读原文 + 可搜索」的近期记忆层。它与现有两层记忆并列：

- 固定层：system prompt / AGENTS.md 等常驻指令；
- **Session 层（本插件）**：会话整个 conversation log / 原始轮次轨迹；近期、原始、完整；
- 外部层：Wiki 长期记忆（`vicissitude-plume`）。

名词按对话中确定的口径：`context` 指实际模型收到的提示词；`session` 指一个会话里所有 turn 的 trajectory（conversation log）。

插件按 Elysium 主题插件规范命名：显示名 **Elysium/Bodhi-Eye**（善法之瞳），包名 `@trisetide/bodhi-eye`，插件 id `bodhi-eye`，目录 `bodhi-eye/`，仓库 `TriSeTide/dsh-bodhi-eye`。插件不自动把会话内容写进 Wiki，不修改会话日志，不编辑 `dsh/dsh-0.4.0-rc.1/`。

## 2. 用户需求清单（2026-12-29 原始列表）

1. 要做目录、分页、摘要。
2. 要能按轮按页读内容。
3. 跨会话就用 cwd 内；但添加对 `daybreak-sentinel` 兼容：如果该会话已加入一个群组，那就允许群组内的 id 并查看对应 id 的会话。（2026-12-29 更正见 §2.1：群组为独占边界；列会话工具改名）
4. 列会话工具由本插件自己做一个（`daybreak-sentinel` 虽有列会话工具，但为了单独使用也能用，仍建议做一个工具）。
5. 没必要分两个工具，同一个工具填不同 `session` 参数就行；默认本会话就不填参数。
6. 搜索页也要优化。
7. 工具结果内容太多；官方做法有道理，但每次工具调用的一句概括介绍本次调用要保留。
8. 上下文压缩后要注入一次本会话的目录的系统提示词，用于告诉模型压缩前的会话记录的目录。
9. 要生成摘要和目录。
10. 要有中文，要解决日常用的差距。

## 2.1 2026-12-29 用户补充与更正

- **列会话工具改名**：本插件的列会话工具原名 `session_list`，与 `daybreak-sentinel` 已注册的工具 `session_list`（「列出会话群组成员」）重名；现改名为 **`session_memory_list`**（显示名仍是「列出会话」），不再注册 `session_list`。
- **命名（2026-12-29）**：按 Elysium 主题插件规范命名为 **Elysium/Bodhi-Eye（善法之瞳）**：包名 `@trisetide/bodhi-eye`、插件 id `bodhi-eye`、目录 `bodhi-eye/`、仓库 `TriSeTide/dsh-bodhi-eye`、bundle 行 `elysia-bodhi-eye`、辅助模型槽 `auxiliary-model-bodhi-eye-pages`（任务 `bodhi-eye-pages`）、系统提示 section `bodhi-eye:guide` / `bodhi-eye:directory`；早期工作名 `session-memory` 作废。
- **权限更正（群组为独占边界）**：当会话已加入一个 ElyH 会话群组（有 `daybreak-sentinel` 且查询到群组）时，可读范围**只有自己和同一群组的成员会话**，不再叠加同 cwd 的会话；未加入群组（或没有 `daybreak-sentinel`）时按同 cwd 的会话。`session_recall` 与 `session_memory_list` 共用这一规则。

## 3. 设计

### 3.1 工具体面（中文、单工具 + 列会话）

- 主工具 `session_recall`（显示名「会话回忆」）：
  - `action`：`directory`（分页目录 + 每页摘要）、`read`（按页 / 按轮读原文）、`search`（搜索命中并按页归组）。
  - `session_id` 可选：省略即当前会话；填别的会话 id 即读该会话（跨会话不做第二个工具）。
  - `page`：`read` 时为目标页号；`turn`：读取某一轮；`from_page`：目录起始页；`query`：搜索词。
  - 全部只读；并发的同批读取安全（`host: 'independent'`）。
- 列会话工具 `session_memory_list`（显示名「列出会话」）：
  - 列出调用者有权读取的会话（同 cwd 的会话 + daybreak 群组成员 + 自己），含 `session_id`、标题、时间、页数/摘要线索等；按 offset/limit 分页。
  - 没有 `daybreak-sentinel` 时只按 cwd 过滤，插件独立可用。
- 中文：两个工具的中文显示名（经 `relentlessSword.registerToolName` 可选元数据，缺失时退回 id）、工具描述、参数说明、`presentCall` 卡片标题、返回文本、错误信息、系统提示词全部中文。`presentCall` 保留一句"本次调用做了什么"的概括（例：读会话第 3 页 / 搜索会话"…" / 查看会话目录）。

### 3.2 会话页模型

- 页由**连续 turn** 组成：`pageNo`（1 起）、`turnFrom`、`turnTo`、`seqFrom`、`seqTo`、`timeFrom`、`timeTo`、`closed`（是否已封页）。
- 分页预算：`turnsPerPage`（默认 8）或 `pageChars`（默认约 4000 字文本）先到先断；一页不拆 turn；最后一页是打开中的当前页。
- 原文内容口径（参考 `dsh-session-log-export` 的 `formatSessionMarkdown`）：人类 `user/message`（`source.kind === 'user'`，排除注入上下文与压缩 checkpoint）、`assistant/message` 的正文 `text` 块（不含 reasoning）、`tool/call`、`tool/result` 摘要；忽略 system/request/usage 等结构事件。`compaction/` 的事件只用于目录与压缩边界，不作为普通对话文本。
- 原始日志中已被 compaction 标为 shadowed 的旧事件照样计入（原始记录完整保留）。

### 3.3 摘要、目录与存储

- 每页摘要：1–3 句中文（约 ≤220 字），说明这一页聊了什么、关键结论/约定/事实/决定/待办。由官方辅助模型机制生成：`AuxiliaryModel.bindSlot(ctx, { id: 'bodhi-eye-pages', defaultModel: 'auxiliary', defaultEffort: 'lowest', ... }, 'bundle')`，`ctx.llm.prepareCall` + `call.stream`；配套偏好行 `auxiliary-model-bodhi-eye-pages`（`@deepseek-ai/dsh-auxiliary-model/slot`）。
- 无辅助模型 / 调用失败 / 超时时退化：用可读预览（首个人类提示 + 结尾回复摘句）充当临时候选，并标明摘要尚未生成；不失败整个工具调用。
- 摘要缓存：存在插件状态目录（`stateDir`，由 `dshHomePath('bodhi-eye')` 给出）下的 JSON 文件；按「页号 + 内容指纹（hash）」判新旧，旧内容失效重建；摘要生成请求记录（route/model/prompt 摘要/hash）也记录在状态里可追溯。
- 后台生成队列：工具被调用 / 收到会话事件 / 压缩发生时，对已封页的缺摘要页排队生成；目录调用等待一小段预算（`summaryWaitMs`），未完成的显示预览并在后续调用补齐。摘要文字不写回会话日志。
- 目录：按页列出 `第N页 · 轮a–b · seqx–y · 摘要`；支持 `from_page` 分页，默认每批 `directoryPageSize`（默认 30）页，带"还有更多，传 from_page=…"提示。

### 3.4 按轮/按页读内容

- `read page=N`：返回第 N 页的完整可读对话（Markdown 风格），包含各轮的人类提示、助手正文；工具调用以一行概括出现（工具名 + 参数摘要/调用介绍），**不再倾倒工具结果原文**（只给状态与字符数，如“结果 1200 字已省略”或错误摘要）。
- `read turn=N`：只读那一轮；`read` 不带 page/turn 时默认读当前（最后一页）或给出目录提示。
- 单次返回有字符上限（`maxReadChars`，默认约 6000）；超时在页/轮边界截断并提示按轮继续。工具结果/长文本一律不会原样塞进上下文。

### 3.5 搜索

- 优先用 `ctx.sessionSearch.searchSession`（SQLite 全文索引）搜目标会话；无索引时退化用 `ctx.sessionQuery.filterEvents` 的文本扫描。
- 结果**按页归组**：每页显示页码、轮次范围、页摘要、至多若干条命中片段（字段/seq/片段）；每批最多 `maxSearchPages`（默认 8）页；提示可收窄关键词。
- 默认只搜当前会话；填 `session_id` 才搜别的会话（同样过权限）。
- 搜索的字段口径与官方一致（title/promt/response/thinking/tool-call，索引不包含 tool-result 时按可用索引）。

### 3.6 权限与跨会话

- 调用者来自 `exec.agent.session`（不信任模型自报身份）；先查可选 `daybreakSentinel` 的群组状态（`sessionList` 返回成员及 `groupName`）。
- **已加入 ElyH 会话群组**：可读范围 = 自己 + 同一群组的成员会话（独占；同 cwd 但不在本群组的会话不可读，也不列出）。
- **未加入群组**（或没有 `daybreak-sentinel` / 群组查询不可用降级）：可读范围 = 自己 + cwd 完全相同的会话；无 cwd 时只有自己。
- `session_memory_list` 只列出上述可读会话。
- 越权或不存在用统一中文错误与 `SESSION_MEMORY_UNAUTHORIZED`，不泄露目标是否存在。

### 3.7 压缩后目录系统提示词注入

- 每个 live Agent 注册一个系统提示 section（`name='bodhi-eye:directory'`，`interpolate: false`，固定 order，带 replacement/retirement 通知），文案初始为空；另有一条固定的中文使用说明 section（三层记忆定位 + 何时用 `session_recall`）。
- 监听 `session/event`：记住 `compaction/summary` 的 `shadowedRange`/`shadowedSeqs`；在 `compaction/end` 无 error 时（压缩完成一次）刷新该会话的目录文本，注入到 system prompt：说明上下文已压缩，并列出**压缩前本会话记录的页目录**（页号、轮次/seq 范围、摘要），提示模型缺细节用 `session_recall` 读原页/按轮读。
- 目录 text 在回调里读取当前缓存，压缩时更新一次；插件启动/Agent 创建时若会话已有压缩记录则同样注入。卸载时移除 section。
- 目录文本有字符上限，超出按页截断并提示用工具看完整目录。

### 3.8 中文与日常差距

- 工具、参数、结果、错误、系统提示、文档全中文；中文显示名影响编排/显示但不影响模型可见性。
- `session_memory_list` 返回内容可直接复制 session_id；`session_recall` 输出里说明下一步可怎么查。
- 失败不静默：稳定性错误码 + 可读中文说明；任何 LLM/索引不可用都退化到仍能用的路径。

## 4. 非目标与边界

- 不自动向 Wiki / 其他会话写入任何内容；只读。
- 不修改 DSH `session` 事件、`compaction` 行为或 `dsh/dsh-0.4.0-rc.1/` 源码。
- 不做新的全文索引（复用 `session-query` / `session-search`；缺索引时扫描退化）。
- 不跨群组、不跨 cwd 越权；无 daybreak-sentinel 时独立运行。
- 不把原始工具结果全文放进工具返回。

## 5. 验收

- 插件单独挂载与卸载：工具/dispose、监听/队列/定时器清理、系统提示 section 移除。
- 分页确定性、摘要缓存命中/失效、无 LLM 时退化预览。
- `directory` / `read page` / `read turn` / `search` / `session_memory_list` 的中文输出与大小界。
- 权限：已入群组时自己+同群组可读（同 cwd 不在群组不可读也不列出）；未入群组（或无 daybreak）时同 cwd 可读；无 cwd 只能自读；越权拒绝；`session_memory_list` 不列出范围外。
- 压缩后目录系统提示词内容正确并只随压缩刷新。
- 中文显示名经可选 `relentlessSword` 注册；没有编排插件时照常工作。
- `typecheck`、`test`、`build` 通过；交付 README 中英、插件文档与发布 workflow。
