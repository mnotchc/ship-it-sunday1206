# 「相遇」项目归档

本目录保存「相遇」的最后一版源码和文档。开发 Social Seating 时从[项目入口](../../AGENTS.md)开始。

查看旧版实现、行为约定和数据规则时，先读 [系统设计](docs/system-design.md)。

旧版需求见 [PRD](hackathon_social_prd.md)，现场背景见 [赛事资料](../../Ship-it-Sunday1206赛事资料.md)，本地运行方式见 [README](README.md)。

应用代码在 `app/`。本地启动、配置和管理命令见 [README](README.md)，VPS 的应用和隧道操作见 [部署说明](docs/vps-deployment.md)。

比赛产品的生产部署目录是 VPS `racknerd1` 上的 `/opt/ship-it-web`。

所有部署到云端的网页和代码，必须先在本地编写并保留备份，再上传部署。更新比赛应用时，使用 [发布脚本](docs/vps-deployment.md#发布脚本)，按 [赛中更新与回滚](docs/vps-deployment.md#赛中更新与回滚) 保留临时隧道和持久数据。

在 VPS 上部署或调整比赛应用前，先阅读 [比赛应用的安全部署](docs/vps-deployment.md#比赛应用的安全部署)。开启临时隧道、排查微信扫码或赛后关闭服务时，参照 [VPS 部署与更新说明](docs/vps-deployment.md)。
