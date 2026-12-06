# Social Seating

Social Seating 是面向线下活动参会者的自主选座工具。参会者可以查看场地和公开资料，预约或换座，也可以把选座 Context Prompt 复制给自己的 AI，再回到网站确认座位。

## 项目入口

| 需要了解 | 维护位置 |
| --- | --- |
| 产品范围、开发顺序与验收 | [Social Seating MVP PRD](SocialSeating_MVP_PRD.md)，先看执行摘要，再按任务看实现约束和验收章节。 |
| 本地启动和选座演示 | [README](README.md) |
| 报名身份、主办方权限与座位规则 | [系统设计](docs/system-design.md)，修改登录、选座或场地配置时查阅。 |
| 赛事背景与会场参考 | [赛事资料](Ship-it-Sunday1206赛事资料.md)、[会场座位图](会场座位.png)。 |
| VPS 部署参考 | [部署与回滚](docs/vps-deployment.md)，配置公网访问或准备首版发布时查阅。 |
| 旧「相遇」项目 | [归档入口](archive/encounter/AGENTS.md)，需要查历史实现时再读。 |

## 开发与交付

- 先跑通同一场活动的选座与冲突处理，再按 PRD 补资料授权、Context Prompt、优先同桌和换座。座位状态以服务端事务为准，Context 只包含按规则可导出的资料。
- MVP 的 AI 入口是复制 Prompt 到用户自己的 AI，网站侧负责生成有授权的上下文和处理用户确认后的选座操作。
- 产品代码、活动配置、静态资源和测试统一放在 `app/`。
- 除非用户另有要求，通过本地验证后创建 Git 提交，再直接部署并切换 VPS 上的 Social Seating。常规上线及为此重启本项目应用服务已获授权，无需逐次确认。Social Seating 使用独立的应用目录和数据库。
- 首版代码交付后，根据实际实现逐步补充 `README.md` 和 `docs/system-design.md`。
