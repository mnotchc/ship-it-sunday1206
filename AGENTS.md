每个新对话接手本项目时，先阅读 [系统设计](docs/system-design.md)。当前实现、行为约定和数据规则以系统设计为准。改动这些规则时，同步更新对应章节。

首次接手项目时，再阅读 [PRD](hackathon_social_prd.md)、[赛事资料](Ship-it-Sunday1206赛事资料.md) 和 [README](README.md)。规划后续功能时，参考 [PRD 的开发范围及验收清单](hackathon_social_prd.md#14-开发范围及验收清单)。

`选题/` 内的文件较大，仅在用户明确要求时读取。

应用代码在 `app/`。本地启动、配置和管理命令见 [README](README.md)，VPS 的应用和隧道操作见 [部署说明](docs/vps-deployment.md)。

比赛产品的生产部署目录是 VPS `racknerd1` 上的 `/opt/ship-it-web`。

除非用户另有要求，新功能在本地完成并通过验证后，默认创建 Git 提交，再按下文流程部署到 VPS。

所有部署到云端的网页和代码，必须先在本地编写并保留备份，再上传部署。更新比赛应用时，使用 [发布脚本](docs/vps-deployment.md#发布脚本)，按 [赛中更新与回滚](docs/vps-deployment.md#赛中更新与回滚) 保留临时隧道和持久数据。

在 VPS 上部署或调整比赛应用前，先阅读 [比赛应用的安全部署](docs/vps-deployment.md#比赛应用的安全部署)。开启临时隧道、排查微信扫码或赛后关闭服务时，参照 [VPS 部署与更新说明](docs/vps-deployment.md)。
