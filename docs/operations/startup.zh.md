# ElyH 启动命令

> 2026-12-31 目录重构后：DSH 安装位于 `dsh/dsh-0.4.0-rc.1/`，harness home（`DSH_HOME`）位于 `dsh/home/`。

## 本机（Windows PowerShell）

```powershell
cd E:\Elysium-AyerElysia\Elysium\Elysium-Harness
$env:DSH_HOME = "E:\Elysium-AyerElysia\Elysium\Elysium-Harness\dsh\home"
node .\dsh\dsh-0.4.0-rc.1\apps\cli\lib\bin.js --profile web --port 49729
```

- 关闭本机（前台运行时 Ctrl+C；后台/分离进程按端口结束）：

```powershell
Get-NetTCPConnection -LocalPort 49729 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```

- 等价相对写法：`$env:DSH_HOME = "$PWD\dsh\home"`。
- `DSH_HOME` 只在启动 shell 里设置；不要写进 `.env`（app-boot 拒绝任何发现的 `DSH_*` 变量）。
- 本机模型提供商、端点与默认模型在 `dsh/home/cordis.patch.yml`（被忽略，由「设置 → 模型」页面写入）。
- 本机没有现成的 `scripts/dsh-web.sh` 运行环境时用上面的 node 命令；`scripts/dsh-web.sh` 是 bash 启动脚本（服务器/Linux 用）。

## 服务器（ayerelysia）

服务器仓库：`/home/ayerelysia/Elysia/Elysium/Elysium-Harness`。
服务器地址与端口不写进仓库，用本机私有记录或环境变量提供（下面用占位符表示）。

```powershell
$sshHost = '<user>@<host>'   # 实际值放在本机私有记录里
$sshPort = '<port>'

# 建立 3299 本地隧道（分离进程，关掉窗口不断）
Start-Process "$env:SystemRoot\System32\OpenSSH\ssh.exe" -WindowStyle Hidden -ArgumentList '-N','-L','3299:127.0.0.1:3299','-o','ServerAliveInterval=30','-o','ServerAliveCountMax=3','-o','ExitOnForwardFailure=yes','-o','StrictHostKeyChecking=no',$sshHost,'-p',$sshPort

# 启动 / 停止远端 web（脚本会设置 DSH_HOME=$ROOT/dsh/home 并打印带 token 的地址）
ssh $sshHost -p $sshPort "bash /home/ayerelysia/Elysia/Elysium/Elysium-Harness/scripts/dsh-web-start.sh"
ssh $sshHost -p $sshPort "bash /home/ayerelysia/Elysia/Elysium/Elysium-Harness/scripts/dsh-web-stop.sh"

# 清理本机残留的 ssh 后台任务
Get-Job | Where-Object { $_.State -eq 'Running' } | Stop-Job
Get-Job | Remove-Job
```

- 也可以直接运行 `scripts/dsh-web-tunnel.ps1 -SshHost $sshHost -SshPort $sshPort`；脚本也读 `ELYH_SSH_HOST` / `ELYH_SSH_PORT` 环境变量，远端脚本默认是 `Elysium-Harness/scripts/dsh-web-start.sh`。
- 重启：`scripts/dsh-web-restart.sh`；单独启动：`scripts/dsh-web.sh --no-open --port 3299`。
- 服务器地址、端口与带 token 的 URL 属于敏感信息，不要写进 Wiki 或提交。
