# DSH 与插件的本机隐私数据清单

> 口径：2026-12-31，按当前 `.gitignore` 与 `dsh/home/` 实际目录核对。目的是让仓库跟踪“可复现的配置与插件启用状态”，把“一台机器的隐私与运行态”留在本机且不被跟踪。

## 目录约定

- `dsh/dsh-0.4.0-rc.1/`：DSH 0.4.0-rc.1 整份源码，普通文件夹，不是子模块。
- `dsh/home/`：DSH 的 harness home（`DSH_HOME`），唯一一个 home。
- 跟踪的文件只有：`dsh/home/profiles/web/package.json`（依赖与 `dsh.profile.bundles` 启用列表）、`dsh/home/profiles/web/cordis.patch.yml`（插件行覆盖/开关）、`dsh/home/profiles/web/pnpm-workspace.yaml`、`dsh/home/.credentials.example.yaml`、`dsh/home/cordis.patch.example.yml`。
- 模型提供商、端点、默认模型写在 `dsh/home/cordis.patch.yml`（被忽略）；它正是 DSH「设置 → 模型」页面写入的 home 层，位置保持 DSH 原生预期，不改路径。

## DSH 自身（`dsh/home/`，全部不被 Git 跟踪）

| 路径 | 内容 | 性质 |
|---|---|---|
| `dsh/home/.credentials.yaml` | API Key / 插件凭据（按 ref 名保存） | 密钥，绝不提交 |
| `dsh/home/cordis.patch.yml` | 本机模型提供商、endpoint、默认模型 | 机器本地配置 |
| `dsh/home/.anonymous-user-id` | 匿名遥测 ID | 本机标识 |
| `dsh/home/sessions/` | 会话日志（完整对话内容） | 隐私数据 |
| `dsh/home/requests/` | 请求归档（完整模型请求） | 隐私数据 |
| `dsh/home/logs/` | 运行日志 | 运行态 |
| `dsh/home/storages/` | 工作区、会话投影等存储 | 运行态 |
| `dsh/home/attachments/` | 上传的图片与文件 | 隐私数据 |
| `dsh/home/standing-prompts/`、`dsh/home/standing-prompt-backups/` | 主体提示词与备份 | 私有内容 |
| `dsh/home/agents/` | `DSH_AGENTS_HOME` 指向的 agent 目录 | 本机数据 |
| `dsh/home/cache/`、`dsh/home/themes/` | 缓存与主题 | 运行态 |
| `dsh/home/remote-web-ui-*.json`、`dsh/home/remote-web-ui-registry/` | 远程 Web UI 注册信息 | 运行态 |
| `dsh/home/profiles/web/node_modules/`、`pnpm-lock.yaml` | 已安装插件依赖与锁文件 | 可重建 |
| `dsh/home/profiles/web/cordis.yml`、`compatibility.json`、`*.lock` | 加载器生成物 | 运行态 |
| `dsh/home/profiles/web/.plugin-manager/` | 插件管理器操作日志 | 运行态 |
| `dsh/home/profiles/web/.dsh-market/`、`dsh/home/dsh-market/` | 插件市场缓存与遥测 | 运行态 |
| `dsh/home/ds-harness-remote/`、`dsh/home/.ds-harness-remote-migration/` | 设备密钥、服务器凭据、受信设备、迁移暂存 | 密钥 |
| `dsh/home/dsh-livestream/` | 直播舞台设置与 token、媒体缓存 | 运行态/凭据 |
| `dsh/home/ayla-app/` | Ayla 登录与刷新状态 | 凭据 |
| `dsh/home/*.mjs`、`dsh/home/tmp-update-test/`、`*.log`、`*.bak-*` | 一次性脚本、验证树、日志、备份 | 临时产物 |
| `dsh/home/capability-core/`、`dsh/home/capability-host/`、`dsh/home/preset-manager/` | 旧版本遗留状态 | 迁移参考 |

## 插件自身的状态目录（`dsh/home/<plugin>/`，全部不被 Git 跟踪）

| 插件 | 路径与文件 | 内容 |
|---|---|---|
| Bodhi-Eye | `dsh/home/bodhi-eye/summaries.json` | 会话分页摘要缓存 |
| Daybreak-Sentinel | `dsh/home/daybreak-sentinel/daybreak-sentinel-state.json` | 订阅、队列、事件日志、定时器/预设、会话群组 |
| Flawless-Ego | `dsh/home/flawless-ego/presets.json`（及备份） | Agent 预设、提示词正文、工具组 |
| Hoarding-Calico | `dsh/home/hoarding-calico/hoarding-calico-state.json` | 渠道账号配置、订阅、游标、队列、最近入站与错误；密钥本身走 DSH 凭据 |
| Relentless-Sword | `dsh/home/relentless-sword/relentless-sword-state.json`、`orchestration.json` | 会话工具面、启用/禁用工具、工具预设、编排模式 |
| Trickster-Contraption | `dsh/home/trickster-contraption/` | Ayla CLI 配置、会话、状态数据库与解包运行时 |
| Vicissitude-Plume | `dsh/home/vicissitude-plume/`：`repositories.json`、`credentials.json`、`git-identity.json`、`session-bindings.json`、`workspace-defaults.json`、`repos/`、`git-helper/`、`git-login/` | Wiki 仓库配置与提示词、凭据元数据、会话绑定、工作区最近选择 |

插件凭据（如 `hoarding-calico/<accountId>`、Wiki HTTPS Token）统一保存在 `dsh/home/.credentials.yaml`，不进入插件状态目录。

## 仓库根部的其他本机文件

| 路径 | 内容 | 状态 |
|---|---|---|
| `AGENTS.local.md` / `CLAUDE.local.md` | 本机私有会话上下文 | 忽略 |
| `.env`、`.env.*`（`.env.*.example` 除外） | 环境凭据 | 忽略 |
| `data/elysia/` | 个人 Elysia 数据镜像 | 忽略（`data/example/` 跟踪） |
| `archive/` | 冻结旧实现与基准 | 跟踪（其中 Breeze 解包目录等另按规则忽略） |
| `tmp/`、`tmp2/`、`*.log` | 临时与日志 | 忽略 |

## 核对命令

```sh
git status --short --ignored dsh/home
git ls-files dsh/home
```
