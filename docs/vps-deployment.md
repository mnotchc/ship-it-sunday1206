# Social Seating 的 VPS 部署参考

Social Seating 在 VPS 上使用独立目录、数据库和本机端口。公网 HTTPS 入口由 Social Seating 自己的 Cloudflare Quick Tunnel 提供，启动方式见[选座站点](#选座站点)。

可以先用只监听 `127.0.0.1` 的测试页验证通路。Cloudflare 会分配一个 `*.trycloudflare.com` 地址，拿到链接的人都能打开测试页，适合放可公开的演示内容。 [Cloudflare Quick Tunnel 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)

## 公网访问用到的端口

访客访问临时域名时，连接的是 Cloudflare 的 HTTPS `443` 端口。VPS 上的 `cloudflared` 主动向 Cloudflare 的 `7844` 端口建立出站连接。VPS 无需为这个临时隧道额外开放公网入站端口。 [Cloudflare 官方端口说明](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/configure-tunnels/tunnel-with-firewall/)

## 应用与数据隔离

1. **用独立的非 root 账号运行应用。** 为 Social Seating 分配自己的应用目录、持久数据库、日志和发布备份目录，只授予运行需要的权限。
2. **只监听 VPS 本机的独立端口。** 将应用绑定到 `127.0.0.1` 上的空闲端口。临时测试可以直接回源到应用端口，正式使用时按 [赛中更新与回滚](#赛中更新与回滚) 固定回源地址。记录本次应用和隧道的服务名或进程 ID，活动结束时按记录关闭。
3. **用标注清楚的示例数据验收。** 公开访问前，按 [PRD 的验收标准](../SocialSeating_MVP_PRD.md#13-验收标准与测试用例) 检查参会者身份、资料可见性、选座冲突和换座授权。

## 选座站点

应用目录为 `/opt/social-seating/releases/`，每个版本单独放置。`social-seating` 服务以同名非 root 账号运行，监听 `127.0.0.1:18766`，使用 `/opt/social-seating/data/seating.sqlite`。发布时把 [`app.py`](../app.py)、[`venue.py`](../venue.py)、[`event.json`](../event.json) 和 [`static/`](../static/) 上传到新版本目录，持久数据库继续放在 `data/`。

在 VPS 上从当前版本目录启动实例，使用系统自带的 Python。

```bash
systemd-run --unit=social-seating --uid=social-seating --working-directory="$(pwd)" \
  --property=Restart=on-failure --property=NoNewPrivileges=yes \
  /usr/bin/python3 -B app.py --db /opt/social-seating/data/seating.sqlite serve --secure-cookie
curl -fsS http://127.0.0.1:18766/healthz
```

应用启动后，单独启动 `social-seating-tunnel`。从它的日志读取本次生成的 HTTPS 域名，等到出现 `Registered tunnel connection` 后即可分发。重新启动隧道会生成新的域名。

```bash
systemd-run --unit=social-seating-tunnel --uid=social-seating --working-directory=/opt/social-seating \
  --property=NoNewPrivileges=yes /opt/argo-proxy/cloudflared tunnel --no-autoupdate \
  --url http://127.0.0.1:18766 --metrics 127.0.0.1:18767
journalctl -u social-seating-tunnel -n 30 --no-pager
```

使用 HTTPS 访问时保持 `--secure-cookie`。从当前应用版本目录，在交互式终端运行以下命令创建管理员账号或重置密码。

```bash
runuser -u social-seating -- python3 -B app.py --db /opt/social-seating/data/seating.sqlite admin
```

然后访问站点的 `/admin`，创建或关联报名记录，参会者即可用自己的报名姓名和邮箱登录。

关闭该站点时，先运行 `systemctl stop social-seating-tunnel`，再运行 `systemctl stop social-seating`。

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

「相遇」在 2026 年 12 月 6 日用 VPS 上的测试页和隧道验证过这条链路。手机通过移动数据在微信内首次登录，关闭网页后再次扫码，直接显示「已登录」。

## 申请时遇到 429

如果在申请域名时收到 `429: Tunnelstore request failed`，先等一会儿再试。仍然报错时，优先确认 `cloudflared` 申请域名时走的实际出口。

2026 年 12 月 6 日的实测中，Windows 上的申请请求经本机 SOCKS 代理 `127.0.0.1:10808` 发出。机场出口和 WARP 出口都收到 `429`，换成 VPS 原生出口后拿到域名，随后手机关闭代理、使用流量在微信扫码成功。在 VPS 上启动隧道时，以 VPS 发起注册请求的实际出口为准。

## 赛中更新与回滚

发二维码前，让 Quick Tunnel 回源到比赛专用的本机反向代理。发布时保持 `cloudflared` 运行并沿用这个回源地址，原域名和二维码可以继续使用。

为 Social Seating 使用项目专用的本机代理。隧道回源到这个固定代理地址，代理再转发到当前版本的应用端口。更新应用时，只调整项目专用代理里的转发目标。

旧版「相遇」的 [Nginx 配置](../archive/encounter/app/deploy/nginx.conf) 展示了这一做法。示例中的 `ship-it-web-proxy.service` 和 `127.0.0.1:18816` 属于「相遇」。

### 发布脚本

旧版「相遇」的 [发布脚本](../archive/encounter/app/deploy/deploy-vps.ps1) 提供了可借鉴的顺序。先做只读预检，再测试和打包本地代码。上传后备份数据库，在独立端口启动并验证新版。通过检查后平滑切换代理，再从公网核对版本和登录保护。公网检查失败时切回旧版。

Social Seating 的发布脚本和验收命令等首版交付后补充，数据检查以活动、座位、预约和资料权限为准。旧脚本的具体参数及适用目录见[「相遇」发布脚本说明](../archive/encounter/docs/vps-deployment.md#发布脚本)。

### 接手与手工排查

先通过运行中的服务确认实际使用的运行时、应用路径、配置和持久数据库。通过 Social Seating 的代理服务启动命令确认 Nginx 当前读取的配置，再平滑重载该代理。新发布目录里的配置和当前生效路径可能不同。

跨 SSH 的多行操作从本地脚本传入 Bash，减少 PowerShell 与远程 Shell 两次解析造成的引号和分号问题。远端会统一换行，以免 PowerShell 管道附加的回车被 Bash 当成命令。排查时按脚本输出的阶段定位，日志检查限定在比赛应用的服务范围内。

公网验收检查首页、健康状态和权限保护。手机端按 [微信扫码步骤](#用微信扫码验证) 验证，并用测试账号走一遍进入活动、选座和刷新后的座位状态。

### 手工切换与回滚

1. **先验证新版。** 在另一个 `127.0.0.1` 端口启动新版，旧版继续接流量。确认新版通过健康和权限检查，选座等写入操作用独立测试数据验证。
2. **再切换流量。** 把反向代理的目标改到新版端口并平滑重载，等旧版处理完手头的请求。短暂保留旧版进程和静态资源。 [Nginx 平滑重载说明](https://nginx.org/en/docs/control.html)
3. **有问题就切回。** 把反向代理的目标改回旧版端口，再平滑重载。

保持本项目持久数据库和会话配置的连续性。上线前检查数据库迁移与回滚版本的兼容性，确认目标版本仍能正确执行当前的预约、换座和资料授权规则，再切换流量。

手工回滚需要找到切换前的版本、端口和代理配置。旧应用如果已经停止，先用原发布目录、端口和本项目持久数据库启动旧应用，确认健康后再恢复代理配置。数据库备份用于单独恢复数据。

## 结束测试或比赛

1. **先关闭本次专用的临时隧道。** 前台运行时，在这个 `cloudflared` 终端按 `Ctrl+C`。后台运行时，按启动记录核对进程命令和工作目录，再对该进程执行 `kill -TERM`，或停止对应的专用服务。隧道停止后，临时地址随即失效。 [Cloudflare Quick Tunnel 文档](https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/)
2. **再停止比赛应用或测试页。** 前台运行时按 `Ctrl+C`。后台运行时，核对应用的进程 ID 或服务名，再关闭对应进程或服务。若启用了比赛专用的反向代理，也将它关闭。测试时用 `ss -ltn 'sport = :18765'` 确认端口已停止监听，比赛应用用它实际监听的端口。
3. **回收本次测试留下的文件。** 确认进程退出后，把测试脚本、临时配置、日志和 PID 文件移入回收站。下次启动 Quick Tunnel 后，使用新地址重新生成二维码。
