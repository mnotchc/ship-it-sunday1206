首次接手项目时，必读 [PRD](hackathon_social_prd.md) 和 `Ship-it-Sunday1206赛事资料.md`，开发和验收以 [PRD 第 14 节](hackathon_social_prd.md#14-开发范围及验收清单) 为准。`README.md` 和 `docs/system-design.md` 如存在，也先阅读。

`选题/` 内的文件较大，仅在用户明确要求时读取。

原型代码在 `app/`。本地启动、配置和管理命令见 [README](README.md)，VPS 的应用和隧道操作见 [部署说明](docs/vps-deployment.md)。

比赛产品的生产部署目录是 VPS `racknerd1` 上的 `/opt/ship-it-web`。

所有部署到云端的网页和代码，必须先在本地编写并保留备份，再上传部署。更新比赛应用时，按 [赛中更新与回滚](docs/vps-deployment.md#赛中更新与回滚) 执行，保留临时隧道和持久数据。

在 VPS 上部署或调整比赛应用前，先阅读 [比赛应用的安全部署](docs/vps-deployment.md#比赛应用的安全部署)。开启临时隧道、排查微信扫码或赛后关闭服务时，参照 [VPS 部署与更新说明](docs/vps-deployment.md)。
