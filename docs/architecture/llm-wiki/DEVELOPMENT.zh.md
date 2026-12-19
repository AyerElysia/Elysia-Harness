# LLM Wiki 插件开发文档

> 状态：2026-12-19，v0.1 设计基线；**尚未实现**。本文说明怎么把[需求文档](REQUIREMENTS.zh.md)落成一个可独立安装的 DSH 插件。
> 关联：[LLM Wiki 讨论稿](README.zh.md) · [需求文档](REQUIREMENTS.zh.md) · [插件架构图](diagrams/plugin-architecture.png) · [提交流程图](diagrams/plugin-commit-flow.png)。

## 1. 目标与边界

暂定包名：`@trisetide/llm-wiki`；插件 id：`llm-wiki`；目录：仓库根 `llm-wiki/`（独立 git 子模块）。

它提供：

- 一个 Host 侧 Wiki 服务：权威存储、版本、来源、链接、搜索、可见性和检查；
- 5 个模型工具：`wiki_search`、`wiki_read`、`wiki_commit`、`wiki_history`、`wiki_lint`；
- 可选的二期 `wiki_request_review`，经 Daybreak-Sentinel 投递；
- 同包的一个只读 Web 记忆浏览页；
- 管理侧的导入器、恢复与导出能力（**不是模型工具**）。

它不提供：自动总结、向量库、知识图谱后端、Session 创建、定时心跳、新的上下文总线、全局开启开关、自动修改提示词。没有记忆 Session、Relay 或 UI 时，Host 与工具仍要工作。

实现必须遵守 [ElyH 插件开发规范](../elyh-plugin-spec.zh.md)：一个包同时拥有 Host 和强相关 Client、只改一行 bundle、不编辑 `dsh/`、所有注册在 `ctx.effect` 中释放、Client 只经 Connection RPC 访问 Host、不轮询。

## 2. 结构总览

![LLM Wiki 插件架构](diagrams/plugin-architecture.png)

```text
模型 Session / Client
      │ 工具调用 / RPC
      ▼
Tool Provider（5 个首版工具 + 1 个二期工具）
      │
      ▼
WikiService（Host，唯一权威）
  ├─ VisibilityGuard：调用者、scope、来源权限
  ├─ ChangeSetService：期望版本、幂等、原子提交
  ├─ SourceRegistry：来源引用、哈希、权限
  ├─ LinkResolver：稳定 pageId、链接与反链
  ├─ SearchIndex：FTS，可重建
  ├─ LintEngine：结构化检查与语义复核候选
  └─ GuideVersionProvider：提交时的指南版本
      │
      ▼
memoryRoot/store/wiki.sqlite  ← 唯一权威（WAL）
memoryRoot/exports/...        ← 按需生成的只读 Markdown 导出
```

可选的旁路：

- **Daybreak-Sentinel**：`wiki_request_review` 生成的请求只在这里排队、去重、注入；无服务时不注册这个工具，不创建私有事件总线。
- **DSH 原生 Skill**：记忆 Session 按需 `skill` 加载 Wiki 维护指南；指南候选放在扫描目录之外，采用后由宿主发布。
- **导入器**：只读旧资料，将原样正文和来源写入新库；不经过模型，不生成主题页。

## 3. 包布局

```text
llm-wiki/
  package.json                  # @trisetide/llm-wiki，dsh.bundle.patch，可选 dsh.client
  cordis.patch.yml              # 一条 bundle row，例如 elysia-llm-wiki
  README.md / README.en.md
  tsconfig.json / tsconfig.build.json
  tsdown.config.ts              # 有 Client 时
  src/
    index.ts                    # name / inject / Config / apply
    config.ts
    errors.ts
    db/
      database.ts               # node:sqlite、WAL、busy_timeout、schema 迁移
      schema.ts
    service/
      wiki-service.ts           # 对外 service；所有模板方法在这里编排
      pages.ts                  # 读页、修订链、别名
      changeset.ts              # 校验、事务、幂等、冲突
      sources.ts                # 来源登记、快照和解析
      links.ts                  # 链接解析、反链
      search.ts                 # FTS 查询、重建
      lint.ts
      visibility.ts
      export.ts                 # 只读 Markdown / 备份
      importer.ts               # 非模型工具，管理操作
      guides.ts                 # 可选指南版本读取
    tools/
      search.ts / read.ts / commit.ts / history.ts / lint.ts / review.ts
    review-bridge.ts            # 可选 Daybreak 适配
    client/
      index.ts / api.ts / WikiPage.tsx / ...
  tests/
    unit/ · host/ · client/ · acceptance/
```

`src/index.ts` 不在模块加载时做 I/O。`apply()` 构造服务、打开/校验数据库、注册工具与可选适配器；所有副作用登记在 `ctx.effect` 中，释放时先停止接新调用，再等正在进行的写事务结束，最后关闭 DB。可选服务用 `ctx.inject([...], scope => ...)` 等待，不允许一次 `ctx.get()` 后永久返回。

## 4. 配置与路径

建议的 `cordis.patch.yml` 配置只放部署相关项：

```yaml
- insert:
    - id: elysia-llm-wiki
      name: '@trisetide/llm-wiki'
      config:
        memoryRoot: !!js dshHomePath('llm-wiki')
        scopeId: owner
        review: false
```

实际部署为了让 Web 与 TUI 读到同一份记忆，把 `memoryRoot` 指到两者都可访问的显式目录；例如 `[/home/ayerelysia/Elysia/Data/workspace/llm-wiki]` 仅作为示例。默认值由配置解析器显式补出，不能在 `run()` 内部偷偷用 `??` 兜底。

- `memoryRoot` 是用户数据目录，不放 profile、日志或凭据。
- `scopeId` 是首版唯一可见性域；工具参数不能改它。
- `review` 打开且 Daybreak-Sentinel 可用时才注册 `wiki_request_review`。
- 插件自己的其余运行状态放在 `dshHomePath('llm-wiki')`；Wiki 正文、修订、搜索都放 `memoryRoot`。

```text
<memoryRoot>/
  store/wiki.sqlite           # 权威：整页、修订、来源、变更集、索引（0600）
  exports/<exportId>/         # 按需导出的 Markdown 视图，不是权威
  imports/<runId>/            # 导入清单与报告，可供人工核对
  backups/                    # sqlite 一致性快照，可用 sqlite backup API 生成
```

**权威拒绝与导出混淆。** 模型看到的页面从 DB 读；`exports/` 的 Markdown 只是给人看或备份的投影。即使普通文件工具改了导出文件，下一次导出会被覆盖，`wiki_read` 也不会读到它。

## 5. 持久化选型

权威库使用一个本地 SQLite 文件（Node 24 的 `node:sqlite`，与 DSH 自带 SQLite 后端同代），独立维护 schema；`PRAGMA journal_mode=WAL`、`foreign_keys=ON`、写事务 `BEGIN IMMEDIATE`。为保证提交已落盘，使用 `synchronous=FULL`；如要调整，需用崩溃测试证明可接受。

**不复用 `ctx.storageDomain` 作为权威写入 API。** DSH 的领域 KV 保证单条读改写与批量删除的原子性，但多个 `put` 不在一个跨记录事务里（见 [DSH 存储子系统](../../../dsh/docs/subsystems/storage.zh.md)）；而这里必须把页面、修订、头指针、来源与链接放进一个多页变更集。另建插件拥有的 SQLite schema，才有一处能定义并测试提交边界。

### 5.1 逻辑表

表名只表达职责；最终 DDL 由实现确定，但以下约束必须保留：

| 表 | 内容与关键约束 |
|---|---|
| `meta` | `schema_version`、创建时间；迁移之前先备份并校验版本。 |
| `blobs` | `sha256` 主键，`bytes`、`mime`。正文修订和来源快照相内容寻址；写入后不可变。 |
| `pages` | `page_id`（`pg_` + ULID）、`scope_id`、当前 `title` / `kind` / `path`、`head_revision_id`、`status`（active / archived）、创建与更新时间。`(scope_id, path)` 唯一。 |
| `page_aliases` | `scope_id`、规范化后的 `alias`、`page_id`；同域不能有两个页面占同一别名。 |
| `revisions` | `revision_id`（`rv_` + ULID）、`page_id`、`parent_revision_id`、`change_set_id`、标题/路径/kind 的历史快照、`body_sha256`、`actor_session_id`、`created_at`、`guide_version?`；**只插入，不更新**。 |
| `changesets` | `change_set_id`（`cs_` + ULID）、`scope_id`、`idempotency_key`、`request_hash`、`result_json`、`actor_session_id`、`created_at`；`(scope_id,idempotency_key)` 唯一。 |
| `change_ops` | 每个变更集的有序操作：`op`、`page_id`、`old_revision_id`、`new_revision_id`。用于审计和导出，不为模型生成正文。 |
| `sources` | `source_id`（`src_` + ULID）、`scope_id`、`origin_kind`、`locator_json`、`content_sha256`、`snapshot_sha256?`、`captured_at`、`status`；不可变。 |
| `revision_sources` | 修订与来源的关联；一条来源可以支撑多个修订，一个修订可有多个来源。 |
| `revision_links` | 由某个修订正文解析出的内部链接：`from_revision_id`、`to_page_id`、`label?`。反向链接按当前 head 查询。 |
| `page_fts`（派生） | FTS5 虚表，只索引当前可见修订的标题、别名和正文；可删除重建。 |
| `guide_versions`（可选） | 已知生效指南的 `version_key`、内容 hash、启用时间、状态；未接入时 `revisions.guide_version` 可为空。 |

`revisions` 不指向可变行；新旧修订之间只通过 `parent_revision_id` 连接。`pages` 里的标题/路径/kind 是为了快速列目录的当前投影，必须与 head 修订的快照在同一个事务中更新。

### 5.2 链接语法与解析

首版正文可直接写 Markdown，内部引用约定为：

```text
[[pg_01...|显示文字]]
```

解析和入库规则：

- 只按 `pageId` 解析；不按标题、目录或旧路径解析。显示文字只是展示，不参与身份。
- `wiki_commit` 解析正文中的链接，生成新修订的 `revision_links` 行；未知/归档目标在线性校验中报错或警告（归档目标按悬空链接报告）。
- 同一批新建页没有已知 ID 时，调用可用临时键（如 `[[~new-topic|...]]`）写入；宿主先在内存为 `create` 分配稳定 `pageId`，提交时替换成真实 ID，再落库。替换只限链接的 ID 部分。
- 不改写普通 Markdown 链接文本；如果正文存在无法解析的 Wiki 链接，返回 `INVALID_LINK` 并以行号/片段解释，不把全文退回重试。

### 5.3 来源引用

`SourceRecord` 至少包括 `sourceId`、`originKind`、`locator`、`contentHash`、`capturedAt`、`visibilityScope` 和可选 `snapshotSha`。`locator` 可指向 DSH Session/事件、导入文件的原路径与行号，或获准的来源快照。来源只追加，不修改。

`wiki_commit` 的来源字段接受两种输入：已经存在的 `sourceId`；或由宿主/导入器已登记并可解析的 locator（仅当宿主有对应解析能力）。无解析能力的宿主必须要求 `sourceId`，并报 `SOURCE_UNAVAILABLE`，不能编造来源。正文中的来源引用在 `wiki_read` 返回时仍由宿主按当前权限解析。

## 6. `wiki_commit` 协议

这是唯一写入口。建议的模型输入形状（最终 JSON Schema 在实现时固化）：

```json
{
  "idempotencyKey": "caller-generated-stable-string",
  "operations": [
    { "op": "create", "tempKey": "new-topic", "title": "...", "kind": "topic", "path": "topics/...md", "body": "Markdown...", "sourceRefs": [] },
    { "op": "revise", "pageId": "pg_...", "baseRevision": "rv_...", "body": "Markdown...", "sourceRefs": ["src_..."] },
    { "op": "archive", "pageId": "pg_...", "baseRevision": "rv_..." },
    { "op": "restore", "pageId": "pg_...", "baseRevision": "rv_..." }
  ],
  "note": "可选，说明本次修订的依据"
}
```

约束：`operations` 非空；每个页面每批最多一个操作；`revise/archive/restore` 必带当前已知 `baseRevision`；`create` 的 `tempKey` 只在本次请求内有效。`kind` 是可选开放标签，不设封闭分类约束；`path` 是展示位置，不是身份，不合法路径拒绝，不作跨目录逃逸。`note` 可进入审计，不属于正文。

成功输出至少包含 `changeSetId`、每个操作的 `pageId`、新 `revisionId`（create/revise 时）、临时键到真实 ID 的映射，以及新 head 版本。冲突输出包含 `code: WIKI_VERSION_CONFLICT`、冲突页的 `pageId` 与当前修订的读取句柄（不拼一份自动合并后的全文）。

### 6.1 提交算法

1. 解析并校验输入 schema；确定调用者真实 Session、scope 和当前配置；检查调用者能读到的 scope。
 2. 计算请求指纹（规范化后的完整参数哈希）。在事务外做一次快速幂等查找：已成功则直接返回存的 `result_json`；同键不同指纹则 `IDEMPOTENCY_MISMATCH`。
3. 在事务外完成昂贵且只读的工作：解析文内链接候选、校验正文大小、预解析已有来源引用。
 4. `BEGIN IMMEDIATE`。**在事务内再次按幂等键查询**（并发时以数据库唯一约束为准）；已有同指纹成功结果则回放，异指纹报错。然后重新读取所有被改页面的当前 head，与 `baseRevision` 逐一比对；任一不符立即 `ROLLBACK` 并返回冲突。**检查必须与写入在同一个事务内。**
5. 在事务内检查：临时键唯一；目标路径和别名在 scope 内不冲突（除非是同一页）；来源可解析且可见；链接目标存在/允许；归档/恢复状态合法。
 6. 生成新 `revisionId`（revise 的 parent 为旧 head）；对 create 预分配 `pageId` 并机械解析 `[[~tempKey|label]]`；写入 blobs、revisions、revision_sources、revision_links、change_ops，更新 pages 的当前头，写 changesets 的幂等结果。派生 FTS 可以和权威表在同一事务更新，也可以提交后标记 dirty 再重建；**它不能成为权威提交事实的来源，也不能把已 COMMIT 的成功说成失败。**
7. `COMMIT`。成功后更新进程内只读缓存（若有）、发 UI 更新事件；任何通知都只在提交点之后发生。
8. 提交结果未知（进程被杀、连接断开等）时不猜：调用者以同 `idempotencyKey` 重试；宿主从 changesets 返回已成功的结果，或确认尚未提交后再处理。

### 6.2 不变量与错误码

| 条件 | 结果 |
|---|---|
| 任一 `baseRevision` 不等于当前 head | `WIKI_VERSION_CONFLICT`，事务完全回滚 |
| 幂等键已用，请求指纹相同 | 返回原 `changeSetId` 与结果，不再写 |
| 幂等键已用，请求指纹不同 | `WIKI_IDEMPOTENCY_MISMATCH` |
| 正文/结果/参数超过配置上限 | `WIKI_LIMIT_EXCEEDED` |
| 页面或来源不可见 | `WIKI_NOT_FOUND` 或 `WIKI_FORBIDDEN`，不泄露对象是否存在 |
| 链接目标缺失/归档或别名冲突 | `WIKI_INVALID_LINK` / `WIKI_ALIAS_CONFLICT`，整批失败 |
| 存储无法读取或损坏 | `WIKI_STORE_UNAVAILABLE` / `WIKI_STORE_CORRUPT`；拒绝写入 |

错误要带 `retryable`、冲突对象及安全可展示的说明。`wiki_lint` 发现问题与 `wiki_commit` 的合法性检查是两层：前者只报告软问题；后者阻止破坏身份/链接完整性的硬错误。

## 7. 工具实现要点

### 7.1 `wiki_search`

- 输入 `query` 必需、`kind?`、`after?`、`before?`、`includeArchived?=false`、`limit?`（默认小值，有最硬上限）。
- 先限定 `scope_id` 和状态，再查 FTS；标题和别名加权。中文可用 FTS5 trigram；低于 trigram 最小长度的查询走标题/别名 LIKE 或短词回退，不因索引切词而漏掉。
- 输出候选为稳定 ID、标题、当前修订、短摘要和分数；不返回整页。没有命中时区分“无结果”与“索引不完整/正在重建”。
- 首版不生成嵌入，不联网；向量检索若以后加入，只能是可重建的派生检索，不能替代页面和引用。

### 7.2 `wiki_read`

- 输入 `ref`（`pg_...` 页面 ID 或 `src_...` 来源 ID）、可选 `revision` 与 `offset`/`limit` 或 cursor。页面版返回标题、正文、版本、时间、作者、链接/反链、来源引用；来源版返回获准原文或快照片段及定位信息。
- 结果大小有界；超限时返回 `truncated: true` 和可续读游标，不把整个大页塞进一次工具结果。
- 读页面旧修订必须仍然按当时权限检查；来源按当前可访问性检查。返回 `WIKI_SOURCE_UNAVAILABLE`，不得改用页面摘要假装原话。
- 读取响应带当前 `revision`，供后续 `wiki_commit` 当作 `baseRevision`。

### 7.3 `wiki_commit`

见第 6 节。注册成普通工具，不在插件内维护 enabled 状态。模型工具调用只调用 WikiService；不得从工具里直接写文件或 SQL。

### 7.4 `wiki_history`

按 `pageId` 列出版本链摘要，按游标分页；diff 仅针对相邻修订，返回差异或足够读旧版的修订 ID/句柄。正文读取仍经 `wiki_read`，不把多页全文复制进历史响应。

### 7.5 `wiki_lint`

- 结构化部分在 Host 实现；返回固定编码的 findings：`dangling_link`、`missing_source`、`duplicate_alias`、`index_missing`、`index_stale`、`alias_conflict`、`fts_missing` 等。
- “同主题疑似重复”“语义过时”只能作为需要阅读的提示，禁止工具内自动调用模型后修改正文。记忆 Session 用维护指南阅读候选并自行决定。
- 只读，不写 audit 之外的状态；输出有页面上限和游标。

### 7.6 `wiki_request_review`（二期）

输入 `reason`、可选 `pageIds` / `sourceRefs`、可选 `maxBytes`。宿主要检查这些引用可见、预算有界，生成请求 ID 并保存请求行（如果部署有请求表）。调用 Daybreak-Sentinel 的 `registerContextKind` 注册 `llm-wiki.review-requested`，`publish` 的内容只含获准摘要与引用，不夹带完整私密原文。

不要用本插件创建记忆 Session；它由用户在群组中用现成 `session_create` 创建。请求投递只走 Daybreak 的订阅、队列与可见性；无该服务时不注册本工具。未实现前不把 `llm-wiki.review-requested` 说成已经存在。

## 8. 读取、搜索与权限

### 8.1 调用者身份

- 工具执行从真实执行上下文取 `sessionId`、调用 ID 和 preset（可获取多少取多少）；这些不是模型参数。
- 请求的 `scope_id` 来自服务配置；首版不提供跨域选择。用户或模型说“换一个可见性域”不改配置。
- 任何按标题/ID 的直接读取、历史、反链与来源读取都在 Host 重新做可见性过滤；搜索在返回前过滤，不先取全文再靠 UI 隐藏。

### 8.2 可见性

首版每个对象只有一个 `scope_id`，并必须来自当前配置。将来支持多域前，不应在当前 schema 上偷偷实现“跨域统一搜索”。无权访问的对象对模型统一表现为不存在（不返回标题、计数和 snippet）；诊断日志也不能带正文。

### 8.3 读取与搜索一致性

读请求在单一 SQLite 读快照中完成，至少保证同一次 `wiki_read` 里 head、链接和来源互相一致。搜索索引可以略滞后于刚提交的修订，但必须记录索引状态；正在重建时不得宣称“确认没有”。提交完成后再发 UI 刷新，不在提交前通知。

## 9. 指南、检查与学习边界

- 维护指南是普通 DSH Skill，目录放扫描根之外作为候选；生效版由宿主按现有 skill 机制发布。插件不实现另一套 skill registry，也不新增模型工具来编辑它。
- 记忆 Session 在整理任务开始时加载指定指南版本。若 Host 能拿到已加载版本的 digest，则写入 `revisions.guide_version`；拿不到就写空并标记未知，不能由模型参数自称。版本化属于审计信息，不改变正文。
- 学习 Session 的候选评估属于后续流程；可以读 Wiki、复制到隔离副本跑正例和反例，但不能在候选验收时直接改当前 Wiki。
- `wiki_lint` 的语义发现只是复核入口；真正的“哪句过时”由爱莉阅读，再由 `wiki_commit` 形成新修订。

## 10. 导入器与运维

导入器是 Host 管理面（独立脚本或受保护 RPC），**不注册为模型工具**。第一步只做清单和报告，第二步才写入新库。

1. 只读遍历指定旧根，记录绝对/相对路径、字节数、mtime、UTF-8 可读性、SHA-256、检测到的 frontmatter/既有来源字段。
2. 运维配置决定映射：日期日记与 `notes/` 的 Markdown 可作为原样页面（带原始路径、原时间、内容哈希、`import:<runId>` 作者）；带 `source_event_ids` 的 witness 作为来源证据或原样页面，不能自动升格成主题页；`streams.json` 等结构数据默认只列清单，是否导入需单独映射。
3. 导入以自己的导入键 `(origin, path, sha256)` 去重。正文不改写、不补写、不自动摘要；原始时间能从文件名/metadata 确认就保留，不能确认就记录未知，不猜。
4. 导入到新 `memoryRoot`，绝不写回 `Data/workspace`；导入前做 SQLite 一致性备份，失败时保留报告和未改的原数据。
5. 小资料域验收后再考虑更大范围。不要用一次模型请求“整理全部 5,113 个文件”。

其他运维能力：用 SQLite backup API（不是直接复制正在写的 WAL 文件）做一致性快照；检查 `integrity_check`；从权威库重建 FTS 与 catalog。导出 Markdown 可通过 `exports/<exportId>/` 生成当前页面对应文件，只读、可丢弃。

## 11. UI 与生命周期

首版 Web 页只读：

- 搜索框和结果列表；页面正文；链接/反链；来源引用列表；某页版本链与 diff；`wiki_lint` 结果。
- Client 通过 Connection RPC 调 Host 的查询端点（例如 `llmWiki/search`、`llmWiki/read`、`llmWiki/history`、`llmWiki/lint`；名称最终随宿主约定）。不读取 `memory_root` 的文件或 SQLite。
- 页面在提交/重建后通过事件或显式刷新更新，不设 setInterval。UI 文案中英 locale 齐全。

生命周期要求：

- `apply` 时等待 DB 和服务就绪，装完工具后返回；注册 `ctx.tools.register`、可选 `relentlessSword.registerToolName`（中文显示名，纯展示）、可选 `daybreakSentinel.registerContextKind` 的返回 dispose 一律交给 `ctx.effect`。
- `wiki_request_review` 的 kind 只在 Daybreak 服务可用且配置开启时注册；服务晚到时用 `ctx.inject`，不首次检测不到就永久退出。
- 卸载时停止新调用，等已开始的提交完成，再关闭连接；再挂载从头恢复，旧数据仍在。
- 不写任何 `SOUL.md` / `USER.md` / `MEMORY.md`，不改旧 standing prompt。

## 12. 测试计划

### 12.1 单元

- 链接解析、别名规范化、路径校验、ID/ULID 生成；
- 事务：baseline 相等正常提交、任一 stale 全回滚、同键重放返回原结果、同键异指纹拒绝、空操作/非法操作拒绝；
- 读旧修订、diff、归档与恢复不丢正文；
- FTS 查询与完整重建；搜索不返回归档/越权页；
- 来源登记、哈希、权限隔离、不可读时 `SOURCE_UNAVAILABLE`；
- 在提交的每个步骤注入失败/取消，检查只存在完整旧态或完整新态。

### 12.2 Host 集成与 Client

- 在临时 profile 里真实装载/卸载插件，断言 5 个工具注册和释放、中文显示名有/无编排插件时的回退。
- 无 Daybreak-Sentinel：核心 5 工具可用，不注册 review 工具，不发私总线。有 Daybreak 时验证 kind 注册、publish 与卸载清理。
- Client：通过 RPC 渲染搜索/读页/历史/来源/检查；不直接访问文件；不轮询；有中英 locale。
- 记录模型的搜索结果、错误、冲突提示等快照，不把内部实现词泄漏给模型。

### 12.3 验收

按[需求文档第 11 节](REQUIREMENTS.zh.md#11-验收)的 AC-01 至 AC-10 在临时目录实跑。真实记忆接入不在自动化验收范围内，需另行取得用户授权。

## 13. 实施顺序

| 里程碑 | 可交付 | 通过条件 |
|---|---|---|
| M0 规则与清单 | 数据合同、schema 草案、导入 dry-run 报告 | 原目录未动；能给出文件数、来源数、不可读项、重复/去重报告 |
| M1 只读骨架 | 只读权威库、FTS、`wiki_search` / `wiki_read` | 小样本能找到页、读正文、读来源；FTS 可重建 |
| M2 写闭环 | `wiki_commit` / `wiki_history`、幂等、冲突、恢复 | 多页原子提交与 AC-04/05/06 通过；无自动合并 |
| M3 可维护 | `wiki_lint`、只读浏览页、指南版本记录 | AC-03/07/08/09 通过；UI 只经 RPC |
| M4 可选回顾 | Daybreak 的 review 工具与事件 | 无该服务时核心不退化；不创建 Session |

第一轮 `v1` 的目标是 M0–M3 的核心；向量检索、知识图谱、多可见性域、跨机同步、自动摘要都不在首版路径上。真实数据的首次导入必须单独批准并留有可恢复快照。
