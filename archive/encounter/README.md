# 相遇

「相遇」是 Ship it Sunday #016 的现场交流工具。参赛者可以分享经历、需求或产品进展，查看围绕原帖生成的洞察，再按姓名牌名字和作者自愿公开的位置当面交流。了解当前实现见 [系统设计](docs/system-design.md)，了解后续规划见 [PRD](hackathon_social_prd.md)。

可以在广场点「写一条分享」，选择写作提示来讨论想法、招募体验者或介绍作品。体验链接可直接放在帖子正文里。

注册时使用姓名牌上的名字。在「我的」里点选当前桌位，按需补充位置说明，再选择是否公开。想找人时可从原帖点「找 TA」，也可以按姓名牌名字搜索或点地图上有人的桌位。

## 本地试用

需要 Node.js 24 或更高版本。应用使用 Node 自带的 SQLite，首次启动会创建数据库和表，无需安装额外依赖。

```powershell
npm --prefix app run manage -- --local seed
npm --prefix app run local
```

浏览器打开 [本地网站](http://127.0.0.1:8786/)，手动输入初始邀请码 `shipit001`。注册后可以先在广场预览几条帖子和评论，页面会显示解锁后能读多少内容。点击「写下我的第一条分享」，发布至少 20 个非空白字符后，即可浏览全部帖子、发表评论、查看 AI 洞察和找人。本地和线上各自保存数据库和活动设置。首次使用时运行 `seed` 导入调研种子。

在 Windows 上开发时，可用 `npm --prefix app run local:watch` 代替普通启动命令。修改 `app/src/` 或 `app/public/` 后，应用会自动重启。两个启动命令默认使用同一个本地端口。

## 正式配置

复制 `app/.env.example` 到 `app/.env` 按需配置。邀请码通过管理后台设置。以下命令在项目根目录运行。数据库、活动配置文件和备份等相对路径，由 npm 在 `app/` 目录下解析。

```powershell
npm --prefix app run manage -- seed
npm --prefix app start
```

| 配置 | 用途 |
| --- | --- |
| `HOST`、`PORT` | 应用监听地址和端口，默认 `127.0.0.1:8080`。 |
| `PUBLIC_BASE_URL` | 公网使用时填写最终 HTTPS 地址。用于表单同源校验，并开启 Secure 会话 Cookie。 |
| `DATABASE_PATH` | SQLite 数据库位置。正式部署建议用持久数据目录的绝对路径。 |
| `FIRST_POST_MIN_CHARS` | 首次投稿门槛。服务端和页面均按非空白字符计数。 |
| `CONTACT_TEXT` | 写入注册说明和「我的」页面的活动维护联系方式。 |
| `LLM_BASE_URL`、`LLM_API_KEY`、`LLM_MODEL` | 同时配置以启用 AI。地址为兼容 Chat Completions 的 API 前缀，应用会追加 `/chat/completions`。 |
| `AI_REFRESH_INTERVAL_SECONDS`、`AI_TIMEOUT_SECONDS` | 后台检查更新的间隔及模型调用超时。编辑或删除内容会使相关旧摘要失效。 |

正式会话默认保留三天。模型未配置时页面按关键词整理。有可用的历史洞察时，模型失败会保留该结果并显示更新状态。真实上线前确认模型服务、数据保留期限和参与者告知文案。

### 更新会场地图和活动阶段

应用默认使用 [会场桌位配置](app/config/event.example.json) 中的地图，按圆桌、斜桌和过道判断方向。修改布局时，在 `map.rows` 中按行排列桌位，过道用 `null`，沿用已有桌位的 ID。`map.note` 可描述方向，桌位的 `shape` 可标记圆桌 `round` 或斜桌 `slanted`。还可以设置活动阶段 `phase`、位置展示开关 `locationEnabled` 和带时区的截止时间 `locationEndsAt`。

```powershell
npm --prefix app run manage -- config config/event.example.json
```

登录首页和广场提示会随赛程切换。日程调整时，可以在同一配置文件中添加 `guidanceTimes`，按时间顺序设置 `morning`（上午开始）、`build`（开发开始）、`tryout`（开发中期）、`beforeDemo`（Demo 前）、`demo`（Demo 开始）。时间使用带时区的 ISO 格式，省略的字段沿用[默认赛程](app/src/storage.mjs)。

### 管理与备份

先在项目根目录初始化管理员账号。把「管理员用户名」换成你选的名字，在终端提示时输入两次密码，输入时不会回显，密码至少 12 个字符。

```powershell
npm --prefix app run manage -- --local admin-set "管理员用户名"
```

运行本地网站后，打开 [管理后台](http://127.0.0.1:8786/admin) 登录。使用正式数据库时，执行相同命令并省略 `--local`，再打开正式网站的 `/admin`。重复运行初始化命令会设置新的管理员账号和密码，并使旧后台会话失效。

后台可以新增或编辑参赛账号、重设参赛者密码、暂停或删除账号，查看、隐藏、恢复或删除帖子与评论，以及新增和编辑调研种子。「数据库」页可以下载 SQLite 备份和 JSON 导出。SQLite 备份含完整数据，请妥善保管。JSON 导出包含统计和当前可见的现场内容及调研种子。

要标记开发者，在「账号」中打开对应账号，点击「设为本站作者」。已解锁成员点击账号旁的标签，可以查看该作者主动公开的会场位置和仍公开的帖子。

「注册设置」页可以更换邀请码、暂停公开注册和调整注册总量上限。初始设置见 [系统设计](docs/system-design.md#账号会话与首次分享)。换码保存后，后续注册须填写新码。暂停或用完名额后，已有账号仍可登录。对外分享首页地址即可，请现场告知邀请码。

也可以在服务端使用以下命令，接在 `npm --prefix app run manage --` 后执行。

| 命令 | 用途 |
| --- | --- |
| `users`、`posts`、`comments`、`stats` | 查看账号、帖子、评论和汇总。现场内容与调研种子分别计数。 |
| `suspend <用户 ID>`、`restore <用户 ID>` | 暂停账号及其内容展示，或恢复访问。 |
| `remove-post <帖子 ID>`、`remove-comment <评论 ID>` | 处理违规内容。删除帖子时一同删除其评论。 |
| `seed [--replace]`、`seed-add <标题> <正文文件>`、`seed-edit <帖子 ID> <标题> <正文文件>` | 导入、补充或编辑调研种子。用 `seed --replace` 同步内置种子的正文和发布时间，沿用原帖链接。正文文件使用 UTF-8。 |
| `refresh-insights` | 排队生成洞察，由运行中的应用在下一次后台检查时执行。 |
| `backup data/backups/encounter.sqlite` | 在线备份数据库。每次使用新的目标文件名。 |
| `export` | 向标准输出导出统计与当前可见的投稿和评论，保留原文，排除位置、会话和密码哈希。 |
| `close-locations` | 关闭位置展示，清除已填的位置和交流状态。 |
| `purge --confirm` | 停止公开服务后，清理注册账号、会话、现场投稿、评论和缓存洞察。调研种子保留，备份与导出文件按告知的期限另行清理。 |

需要恢复时先停止所有使用该库的应用进程，将备份放到新的数据库路径，修改 `DATABASE_PATH` 后启动并验证登录、帖子和评论，再接回流量。

## VPS 启动与更新

生产目录及运维约定见 [项目入口](AGENTS.md)。在本地保留应用源代码，在 VPS 的发布目录放入完整 `app/`，用比赛专用账号运行。为该账号设置私有、可写的持久数据目录，配置 `DATABASE_PATH`。以该账号在发布目录执行 `npm --prefix app start`，再访问本机 `/health` 确认可用。

为比赛应用启用独立的本机反向代理和 Quick Tunnel，按 [申请临时域名](docs/vps-deployment.md#申请临时域名) 取得 HTTPS 地址，将地址写入 `PUBLIC_BASE_URL` 并重启应用。保持隧道进程独立运行。发二维码前按 [微信扫码步骤](docs/vps-deployment.md#用微信扫码验证) 验证实际手机上的注册、投稿、评论、刷新和找人。

后续更新用 [发布脚本](docs/vps-deployment.md#发布脚本)。脚本会备份数据库、在独立端口检查新版，再按 [赛中更新与回滚](docs/vps-deployment.md#赛中更新与回滚) 切换代理。

## 验证范围

```powershell
npm --prefix app test
```

自动检查覆盖邀请码校验、广场预览和解锁、帖子与评论权限、赛程提示、位置隐藏、模型降级，以及后台独立登录、内容管理、备份和导出。真实模型、现场地图、VPS 部署和微信扫码要在活动环境验证。[作品关联推荐](hackathon_social_prd.md#62-ai-发现交流机会)、交流确认和赛后回顾待开发。
