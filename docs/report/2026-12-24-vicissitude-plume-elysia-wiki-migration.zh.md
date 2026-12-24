# 爱莉记忆 Wiki 五工具迁移测试

> 日期：2026-12-24（Asia/Shanghai）。状态：**测试完成；5 个工具的五轮成功提交已自动推送；发现的问题按约定只记录、未改代码。**
>
> **后续（2026-12-24）**：上述 ISSUE-01 ~ ISSUE-04 已处理，修复验收见 [修复验收报告](2026-12-24-vicissitude-plume-migration-fixes.zh.md)。下文保留原始迁移测试记录。
>
> 仓库：`Elysia-Wiki`（`repo_d6634b4f20034629`），分支 `main`，迁移前 HEAD `5e42109a76c589cf16c96e0bdbcaf977bc759f6a`，最终 HEAD `d5b4b6933bf3106f840ed76644b596481c4782c2`。
> 需求与边界见 [LLM Wiki 需求](../architecture/llm-wiki/REQUIREMENTS.zh.md) 与 [Vicissitude-Plume 插件说明](../plugins/vicissitude-plume.zh.md)。

## 1. 目标与边界

把爱莉旧本地记忆里的 Markdown 文本迁入 `Elysia-Wiki`，同时验证五个工具（`wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint`）能否完成真实迁移与读回。

- 原始数据：`E:\Elysium-AyerElysia\Elysium\data\life_engine_workspace`（不在本仓库内，未修改）。
- 目标写入只有 `wiki_commit`；未直接编辑目标仓库文件，未运行 Git 写入命令。自动 push 由工具提交结果完成。
- 源文件的枚举、读取和哈希计算用本机文件工具；目标内容的读取、搜索、历史、lint 均由五个 Wiki 工具完成。仅为了确认 `note` 是否存在，最后只读查看过一次提交的 Git message。
- 本次没有创建分支；所有写入都落在默认分支 `main`。

### 纳入迁移的原始文本

| 类别（Wiki kind） | 原位置 | 页数 |
|---|---|---:|
| memory | `MEMORY.md` | 1 |
| soul | `SOUL.md` | 1 |
| user | `USER.md` | 1 |
| autobiography | `narrative/autobiography.md` | 1 |
| relationship | `notes/relationships/xiaoxi_relationship.md`、`xixi_relationship.md` | 2 |
| diary | `diaries/` 下的直接日记文件 | 35 |
| witness | `diaries/witness/**/*.md` | 204 |
| **合计** | | **245** |

原文本共 764,636 字节；迁移后连同 Index 共 246 页。旧 `MEMORY.md`、`SOUL.md`、`USER.md` 文件本身没有被写回原位置。

### 未纳入迁移的旧数据

`life_events.jsonl`、`life_events.sqlite3`、`.memory/`（SQLite/Chroma）、`runtime/`、`.life_*`、`thoughts/streams.json`、`skills/`、`todos.json`、`autonomy_intents*`、`curiosity_state.json`、`life_engine_context.json`，以及 `vibes/`、`received/`、`images/` 等二进制媒体。它们不是本次的 Markdown 文本记忆范围，或属于运行时状态；没有任何一条被写入 Wiki。

## 2. 页面映射与内容保留

- `MEMORY.md`、`SOUL.md`、`USER.md` → `wiki/core/同名文件`。
- `narrative/autobiography.md`、`notes/relationships/*.md` → 在各自原相对路径前加 `wiki/`。
- `diaries/<name>` → `wiki/diaries/<name>`；唯一例外 `diaries/2026-0`（原文件没有扩展名）→ `wiki/diaries/2026-0.md`。
- `diaries/witness/**` → `wiki/diaries/witness/**`，保留原年月/日期/哈希文件名。
- 普通文档标题取原文首个 `#` 标题；同一标题出现两次的“留着的灯”两页（`2026-08-12_afternoon.md` 与 `2026-08-12_quiet_evening.md`）追加了原文件名 stem 以区分。
- witness 标题为 `记忆见证 · <recorded_at 的日期时间> · <witness_id 前 11 字符>`；原 YAML frontmatter 与正文一起保留在页面 body 开头（作为正文文本，不是 Wiki 元数据）。
- 每页 body：**原文档文本 + 一段迁移页脚**。正文后空一行、用 `---` 分隔，再附 `迁移记录 · 原始文件：data/life_engine_workspace/<相对路径> · SHA-256 <原文件哈希>`。
- Wiki YAML frontmatter 的 `sources` 字段为空；没有把任何来源路径写进 `aliases`。

## 3. 提交链

| 顺序 | 内容 | 操作数 | changeSetId / 新 HEAD | 父提交 |
|---:|---|---:|---|---|
| 1 | 核心档案、自传、关系笔记 | 6 | `21e34f9656a0bade8d589b3fef7f6973c63bb6a4` | `5e42109a76c589cf16c96e0bdbcaf977bc759f6a` |
| 2 | 原始日记 | 35 | `62587ada8a2ab19e0d4db1ff4e1fe16cfcf4e12a` | `21e34f9656a0bade8d589b3fef7f6973c63bb6a4` |
| 3 | witness 第一批 | 200 | `6db5b07cde641ba1c8109c57898d967a262f2cb8` | `62587ada8a2ab19e0d4db1ff4e1fe16cfcf4e12a` |
| 4 | witness 第二批 | 4 | `57d0a32705af8fe600c68a84054c8a94fb885015` | `6db5b07cde641ba1c8109c57898d967a262f2cb8` |
| 5 | 修订 `wiki/index.md`（revise，baseRevision = 初始 blob） | 1 | `d5b4b6933bf3106f840ed76644b596481c4782c2` | `57d0a32705af8fe600c68a84054c8a94fb885015` |

五次成功提交的 `wiki_commit` 结果均为 `branch: main`、`replayed: false`、`sync.state: "synced"`、`commitsAhead: 0`。Index 新 blob 为 `fc5fd57d41d9943d029859b7861c78392fec4a9d`。

首次尝试把 204 个 witness 放在一个 batch，被 200 条上限拒绝（见 ISSUE-01）；随后拆成 200 + 4 成功，未丢页。

## 4. 验证记录

### 4.1 `wiki_lint`

- 迁移前：`ok: true`、`pageCount: 1`、`sourceCount: 0`、`issues: []`。
- 核心 6 页后：`pageCount: 7`，`issues` 有 6 个 `index_omission` warning，advisory 6 条 `no_sources`。
- 35 篇日记后：`pageCount: 42`，`index_omission: 41`。
- witness 两批后、Index 重建前：`pageCount: 246`，`index_omission: 245`、advisory 245 条 `no_sources`。
- 重建 Index 后：`ok: true`、`pageCount: 246`、`sourceCount: 0`、`issues: []`、`counts: {}`、`advisory: 245`（全部是 `no_sources`）；`index` 显示 `{exists:true, fresh:true, pages:246}`。

结论：结构错误清零；`ok:true` **不代表**来源完整——245 个内容页没有结构化的 `sources`。

### 4.2 `wiki_read` 与续读

- `MEMORY.md` 对应页：`limit:500` 返回 `truncated:true`、`nextOffset:500`；随后完整读（上限 40000）与原文 + 页脚逐字符一致，`totalChars:9935`。
- witness `wit_57cb1bcfb6fe4ebd97a6c347bdfcc515` 对应页完整读回，正文与原 YAML、原文（仅 CRLF 归一为 LF）+ 页脚一致；`totalChars:1181`。
- Index：默认读 `totalChars:19622`、`truncated:true`、`nextOffset:12000`、`links:245`；从 `offset:12000` 续读到结尾（7622 字符，`truncated:false`），两段拼接严格等于写入时的 Index body。
- 以旧 revision `a36882146850cc183bff89f5ee6e5fc1f80f6d01` 调 `wiki_read` 成功拿到迁移前 Index 原正文（90 字符），`isCurrent:false`。
- 原始 `diaries/2026-0` 有 CRLF：写前读回的 `startsWith` 不成立，按统一换行后成立；见 OBS-01。

### 4.3 `wiki_search`

- 核心档页创建后搜索“值得记住的事”：返回 1 条，命中 `wiki/core/MEMORY.md`，索引状态 `fresh`。
- 日记短语搜索返回候选（共 6 条），首条为对应 `wiki/diaries/2026-08-04-morning.md`；按 witness id `wit_57cb...` 搜索恰好返回该 witness 页。
- 数量较多后首次搜索会重建索引，状态返回 `fresh`/`rebuilt`；没有出现空结果兜底。

### 4.4 `wiki_history`、幂等与冲突

- `wiki_history` 读取核心页与 witness 页：各 1 个版本；Index 共 2 个版本（初始化 + 本次 revise），有 `changeSetId`、前后 revision、时间、作者 Session、subject、diff（大 diff 截到 6000 字符）。
- 将核心批次的相同 idempotencyKey 与完全相同请求重放：`replayed:true`，changeSetId 与 6 个 pageId 均与原结果一样，未生成新 commit。
- 用旧 Index `baseRevision` 再审一次：失败，message 为 `baseRevision conflict; nothing was committed: ... current is fc5f...`；HEAD 仍为 `d5b4...`。没有修改任何文件。
- 用 `sourceRefs:["legacy-life-engine-memory"]` 试建来源页：失败，message 为 `source is missing or unreadable at HEAD: legacy-life-engine-memory`；`pageCount` 仍为 1、`head` 未变，也没有创建探针页。

## 5. 发现的问题（按约定未修）

### ISSUE-01：`wiki_commit` 的 200 条 operations 上限没有写进契约

- **事实**：一次传 204 个 create，`wiki_commit` 抛错：`operations must be a non-empty array of at most 200 entries`。该次无提交（随后第一批 witness 的 parent 仍是日记提交）。
- **实现**：[commit.ts:403-405](../../vicissitude-plume/src/wiki/commit.ts#L403-L405) 写死 `> 200` 校验；[工具定义](../../vicissitude-plume/src/tools.ts#L103-L111) 只写 `Non-empty batch; at most one operation per page`，本仓库 `docs/architecture/llm-wiki/` 的 requirements/development 中没有“200”条上限。
- **影响**：批量迁移被中断一次；模型无法在调用前从描述预知。虽然报错信息本身清楚，还是多消耗一轮。
- **当前绕行**：拆为 200 + 4 两个有独立 idempotencyKey 的批次，成功；没有数据损失。
- **待决策**：至少在工具描述与需求中补上 200 条上限，或在错误中带上当前条数；是否提高上限另定。

### ISSUE-02：五个工具无法创建/导入 `sources/` 记录，`sourceRefs` 不可用于本次迁移

- **事实**：迁移前 `sourceCount: 0`；`wiki_commit` 的 operation 只有 `create/revise/archive/restore` 四类，最多只能传 `sourceRefs` 去引用**已经存在**的 source id。没有 `source` 写入操作（[operation schema](../../vicissitude-plume/src/tools.ts#L24-L38)）。
- **实测**：带 `sourceRefs:["legacy-life-engine-memory"]` 的 create 被拒绝：`source is missing or unreadable at HEAD: legacy-life-engine-memory`；HEAD 与页数未变。
- **结果**：245 个迁移页的 Wiki 元数据 `sources: []`；`wiki_lint` 最终 `ok:true`，但 245 条 advisory 全是 `no_sources`；`sourceCount:0`。
- **当前绕行**：把原相对路径与 SHA-256 作为页脚写进每页正文；witness 原 YAML 也放在 body 中。可搜索、可读，但它不是结构化的 source、不经过 `sourceRefs` 校验，也不是单独不可变的原文快照。
- **影响**：如果“来源可回查”要求使用 `sources/` + `sourceRefs`，这一次只能做到文本层面的出处；五个工具内没有补齐路径。
- **待决策**：是否增加 source 导入/创建能力（或在 Wiki 仓库预置合法 source），以及如何在不破坏现有校验的前提下回填。

### ISSUE-03：`wiki_history` 读不到 `wiki_commit` 的 note，只能看到通用 subject

- **事实**：五次提交都传了 `note`。`wiki_history` 返回的版本字段有 `changeSetId/revision/previousRevision/timestamp/isoTime/authorName/authorEmail/actorSession/subject/diff/isCurrent`，**没有 note/message 字段**；`subject` 只是 `wiki: create 6`、`wiki: revise 1` 等自动摘要。
- **核对**：只读查看提交 message 可看到 note 确实在 Git commit 正文中（[commit.ts:544-546](../../vicissitude-plume/src/wiki/commit.ts#L544-L546) 写入，而 `wiki_history` 只返回 `subject = 第一行`）。
- **影响**：五工具使用者在版本历史里看不到“这批迁移做了什么”的自定义说明；只能看到通用计数。数据未丢，但可观测性不足。
- **待决策**：在 `wiki_history` 的版本项返回 note/commit message；或让 subject 采用 note；或在文档中明确 note 只用于 Git 审计。

### ISSUE-04：PTC 层捕获到的 `ToolCallError` 只有 message，无结构化 error code/details

- **事实**：通过 PTC `tools.wiki_commit` 捕获到的错误只有 `name: "ToolCallError"`、`toolName`、`message`；`code`、`details` 均读不到。`Object.getOwnPropertyNames(error)` 为 `stack/message/name/toolName`。
- **影响**：一次批量超过 200、sourceRefs 不可用、baseRevision 冲突在模型/脚本侧都只能靠中文文案判断，无法稳定按 `WIKI_INVALID_OPERATION` / `WIKI_SOURCE_UNAVAILABLE` / `WIKI_VERSION_CONFLICT` 分支。底层有结构化错误，但 PTC surface 没有带出来。
- **待决策**：确认是 PTC bridge 的预期裁剪还是遗漏；若是遗漏，透传 code/details。

## 6. 其他观察（未视为插件缺陷）

- **OBS-01 CRLF 归一**：原始 witness/部分日记含 CRLF；`wiki_read` 通过 `splitFrontmatter` 把 CRLF 转成 LF 后返回正文。语义无损；如果未来要求字节级保留原文，必须另行约定，且页脚里的 SHA-256 是对**原文件**的哈希，不是 `wiki_read` 返回字符串的哈希。
- **OBS-02 原始数据文件名**：`diaries/2026-0` 没有 `.md` 扩展名，但正文是 2026-08-07 的日记，且首行标题与另一篇同名风格的日记不同。只按 `*.md` 扫描会漏；本次已手动作为 `wiki/diaries/2026-0.md` 迁入。
- **OBS-03 旧 MEMORY.md 的失效引用**：原文提到 `notes/memory_archive/2026-04-25_pre_cleanup_memory_archive.md` 与 `MEMORY_GUIDE.md`，这两个路径在旧数据目录中不存在；原文按原样保留（是反引号文本，不是 Wiki 链接，因此 `wiki_lint` 不会报 dangling_link）。
- **OBS-04 大 Index 需要续读**：19,622 字的 Index 默认 12,000 字上限会 `truncated:true`，已用 `offset` 成功续读；这是续读设计正常工作的表现，不是数据丢失。
- **OBS-05 很多 `no_sources` advisory**：`wiki_lint` 的 `ok` 只看 error，不看 advisory；所以 issue 列表空、ok 为 true 不能用来证明来源完整。判断来源完整应同时看 `sourceCount` 与 advisory 中的 `no_sources`。

## 7. 结论

五工具迁移成功：245 页（加 Index 246 页）已写入并推送到 `main`，全文可按原路径、标题和内容搜索/读回，旧版 Index 可读，冲突与幂等行为符合预期。**结构 lint 没有 error，但来源元数据仍为空（245 条 `no_sources`），且 200 条批量上限、note 不可见、PTC 错误不结构化是本次记录的问题。** 按用户要求，本文只记录，未改任何代码或契约文件；下一步由维护者决定修复优先级。
