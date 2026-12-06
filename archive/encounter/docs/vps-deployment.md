# 比赛应用的 VPS 部署与更新

用 Cloudflare Quick Tunnel 把 VPS 上的测试页临时开放给手机访问。测试页只监听 VPS 的 `127.0.0.1`，手机通过 Cloudflare 分配的 `*.trycloudflare.com` HTTPS 地址扫码访问，无需自有域名。拿到链接的人都能打开页面，测试页只放可公开的内容。 [Cloudflare Quick Tunnel 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## 公网访问用到的端口

访客访问临时域名时，连接的是 Cloudflare 的 HTTPS `443` 端口。VPS 上的 `cloudflared` 主动向 Cloudflare 的 `7844` 端口建立出站连接。VPS 无需为这个临时隧道额外开放公网入站端口。 [Cloudflare 官方端口说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/)

## 比赛应用的安全部署

1. **用独立的非 root 账号运行应用。** 为比赛应用单独建一个系统账号，例如 `ship-it-web`，并用该账号启动应用进程。授予它运行所需的代码读取权限，以及应用自身数据和日志目录的写入权限。生产部署路径见 [项目 AGENTS.md](../AGENTS.md)。
2. **只监听 VPS 本机的独立端口。** 将应用绑定到 `127.0.0.1` 上的空闲端口。临时测试可以直接回源到应用端口，比赛期间按 [赛中更新与回滚](#赛中更新与回滚) 固定回源地址。启动时记下本次应用和隧道各自的进程 ID 或服务名，赛后按记录关闭。
3. **使用正式的登录校验和演示数据。** 上线前移除硬编码的测试账号。需要登录的页面和 API 都在后端验证访问权限。

## 在 VPS 上启动测试页

需要 VPS 上有 `python3` 和 `cloudflared`。已经部署过 Argo 的 VPS 可以复用 `/opt/argo-proxy/cloudflared` 这个可执行文件，直接启动一个新的进程。其他机器可以按系统架构下载 Linux 版。 [cloudflared 官方下载](https://developers.cloudflare.com/tunnel/downloads/)

在电脑终端运行 `ssh racknerd1`。登录 VPS 后运行下面的命令。测试页在内存里生成，关闭进程即可结束。如果提示测试端口 `18765` 已被占用，换一个空闲端口，并同步调整后续的 `curl` 和隧道命令。

```bash
python3 - <<'PY'
from http.server import BaseHTTPRequestHandler, HTTPServer


class TestPage(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.end_headers()
        self.wfile.write('<h1>隧道访问成功</h1>'.encode('utf-8'))


HTTPServer(('127.0.0.1', 18765), TestPage).serve_forever()
PY
```

## 申请临时域名

保持测试页运行。在另一个电脑终端运行 `ssh racknerd1`，登录同一台 VPS。先确认本机访问能看到「隧道访问成功」。

```bash
curl -fsS http://127.0.0.1:18765/
```

再把这个地址交给 `cloudflared`。如果复用 Argo 的可执行文件，把命令开头的 `cloudflared` 换成 `/opt/argo-proxy/cloudflared`。

```bash
cloudflared tunnel --no-autoupdate --url http://127.0.0.1:18765
```

如果 VPS 上已经有要测试的网页，直接将上面两条命令中的地址改为该网页在 VPS 上实际监听的本机地址。

等终端输出 `https://…trycloudflare.com` 临时地址，并显示 `Registered tunnel connection`。保持这个终端运行，再用电脑打开完整的 HTTPS 地址确认页面能加载。

## 用微信扫码验证

1. 在电脑上把完整的临时 HTTPS 地址生成二维码。Chrome 可以从右上角菜单进入分享选项，再选择「创建二维码」。 [Chrome 二维码分享说明](https://support.google.com/chrome/answer/10051760?co=GENIE.Platform%3DDesktop&hl=en-001)
2. 手机上关闭代理和 Wi-Fi，使用移动数据，打开微信扫一扫。
3. 看到「隧道访问成功」，就确认了这台手机可以通过当前的移动网络，在微信里打开临时测试页。

## 在微信里验证登录状态

给测试页加一个用临时账号登录的表单。登录成功时，让服务端设置有效期为 24 小时的 Cookie，属性为 `Path=/; Max-Age=86400; Secure; HttpOnly; SameSite=Lax`。首页根据本次请求是否带有登录 Cookie 显示「未登录」或「已登录」，并返回 `Cache-Control: no-store`，确保每次打开都向服务端确认状态。

1. 关闭手机代理和 Wi-Fi，用移动数据扫同一个 HTTPS 地址的二维码。首次看到「未登录」时，用测试账号登录。
2. 关闭微信内的网页，再扫同一个二维码。如果直接显示「已登录」，说明这次打开时微信带回了上次保存的 Cookie。
3. 测试 Cookie 只对设置它的主机名有效。重新申请临时域名后，用新二维码重新登录和验证。

2026 年 12 月 6 日，测试页和隧道都部署在 VPS 上。手机通过移动数据在微信内首次登录，关闭网页后再次扫码，直接显示「已登录」。

## 申请时遇到 429

如果在申请域名时收到 `429: Tunnelstore request failed`，先等一会儿再试。仍然报错时，优先确认 `cloudflared` 申请域名时走的实际出口。

2026 年 12 月 6 日的实测中，Windows 上的申请请求经本机 SOCKS 代理 `127.0.0.1:10808` 发出。机场出口和 WARP 出口都收到 `429`，换成 VPS 原生出口后拿到域名，随后手机关闭代理、使用流量在微信扫码成功。在 VPS 上启动隧道时，以 VPS 发起注册请求的实际出口为准。

## 赛中更新与回滚

发二维码前，让 Quick Tunnel 回源到比赛专用的本机反向代理。发布时保持 `cloudflared` 运行并沿用这个回源地址，原域名和二维码可以继续使用。

比赛应用的 [Nginx 配置](../app/deploy/nginx.conf) 由 `ship-it-web-proxy.service` 独立运行。隧道回源到 `127.0.0.1:18816`，代理再转发到新版应用所在端口。更新后端时，只在这份项目专用配置中调整转发目标。

### 发布脚本

面向已经运行的比赛网站。从项目根目录在 PowerShell 执行。要从其他目录运行，可直接指定脚本的绝对路径。脚本会从自身所在目录定位项目。

```powershell
.\app\deploy\deploy-vps.ps1 -Check
.\app\deploy\deploy-vps.ps1 -Release '20261206-example'
.\app\deploy\deploy-vps.ps1 -Check -Against '20261206-example'
```

- `-Check` 只读核对当前后端、代理配置、公网首页和后台登录保护。
- `-Release` 给这次发布指定一个未使用过的名字。脚本先跑本地测试并打包应用，再备份线上 SQLite，启动候选版本并核对原账号、帖子和评论，最后平滑切换代理。公网健康检查会核对实际响应的发布名。切换后的检查失败时，会尝试切回仍运行的旧版。结果会给出备份和发布目录。
- `-Check -Against` 在发布后通过对应的发布前备份复查账号、帖子和评论。若发布后有正常的内容删除，记录数差异需要结合管理员操作核对。

### 接手与手工排查

先通过运行中的服务确定 Node.js、应用路径、配置和持久数据库。比赛服务使用项目目录里的 Node.js 运行时。通过 `ship-it-web-proxy.service` 的启动命令确认 Nginx 当前读取的配置，再平滑重载比赛专用代理。新发布目录里的配置和当前生效路径可能不同。

跨 SSH 的多行操作从本地脚本传入 Bash，减少 PowerShell 与远程 Shell 两次解析造成的引号和分号问题。远端会统一换行，以免 PowerShell 管道附加的回车被 Bash 当成命令。排查时按脚本输出的阶段定位，日志检查限定在比赛应用的服务范围内。

注册页按后台设置显示开放、暂停或名额已满。手工验收先确认当前注册状态，保留管理员设置。脚本使用首页、健康检查和后台登录保护做公网验收，微信扫码和真实手机操作仍按 [微信扫码步骤](#用微信扫码验证)检查。

### 手工切换与回滚

1. **先验证新版。** 在另一个 `127.0.0.1` 端口启动新版，旧版继续接流量。用测试账号确认新版能登录、读取内容并完成核心操作。
2. **再切换流量。** 把反向代理的目标改到新版端口并平滑重载，等旧版处理完手头的请求。短暂保留旧版进程和静态资源。 [Nginx 平滑重载说明](https://nginx.org/en/docs/control.html)
3. **有问题就切回。** 把反向代理的目标改回旧版端口，再平滑重载。

新旧版本共用同一份持久数据库、会话存储和签名密钥，发布与回滚都沿用这些数据。赛中的数据库变更要保证旧版仍能读写，用户才能带着原登录状态继续使用。

回滚时确认目标版本能执行当前的隐藏状态、邀请码、暂停注册和名额设置，确保已处理的内容和注册入口继续遵循当前规则。

发布完成后需手工回滚时，可在该次发布目录查看 `previous-release.txt` 和 `nginx.previous.conf`。旧应用如果已经停止，先用原发布目录、端口和持久数据库启动旧应用，确认健康后再恢复代理配置。数据库备份用于单独恢复数据。

## 结束测试或比赛

1. **先关闭本次专用的临时隧道。** 前台运行时，在这个 `cloudflared` 终端按 `Ctrl+C`。后台运行时，按启动记录核对进程命令和工作目录，再对该进程执行 `kill -TERM`，或停止对应的专用服务。隧道停止后，临时地址随即失效。 [Cloudflare Quick Tunnel 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
2. **再停止比赛应用或测试页。** 前台运行时按 `Ctrl+C`。后台运行时，核对应用的进程 ID 或服务名，再关闭对应进程或服务。若启用了比赛专用的反向代理，也将它关闭。测试时用 `ss -ltn 'sport = :18765'` 确认端口已停止监听，比赛应用用它实际监听的端口。
3. **回收本次测试留下的文件。** 确认进程退出后，把测试脚本、临时配置、日志和 PID 文件移入回收站。下次启动 Quick Tunnel 后，使用新地址重新生成二维码。
