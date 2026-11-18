# 任务包接入

- [DSH 展示层接入设计 · TB-DSH-001](active/2026-11-18-DSH展示层接入设计/README.md)：从 DSH 浏览任务及材料。已完成 Skill 与单次 CLI 调用验证，Host／Client、静态资源和进程方案已记录，产品实现待授权。

- [页面图表与任务材料查询 · TB-READ-001](active/2026-11-12-页面图表与任务材料查询/README.md)：Mermaid 页面渲染、链接切换回顶/锚点、taskbar 向 skill 提供任务与物料查询；建包与调研完成，代码待实施。

- [优先级编辑与渠道字段 · TB-PRIORITY-001](archive/2026-11-09-优先级编辑与渠道字段/README.md)：TaskBar 页面编辑优先级，写回 README 和 SQLite，飞书补同步字段规划；同步 Warehousing skill。（已归档）

- [任务排序筛选与登记边界 · TB-BROWSE-001](archive/2026-11-09-任务排序筛选与登记边界/README.md)：更新时间倒序、优先级、默认隐藏归档和加载遮盖；本机登记局限只调查并记录方案。（已归档）

- [本地任务包只读接入 · TB-INGEST-001](active/2026-11-08-本地任务包只读接入/README.md)：P1 与 0.3.0 的项目登记、分类入口和目录感知列表已实现，19 个行为测试通过；未审查归档。
- [本地看板与同步架构收敛 · TB-ARCH-001](active/2026-11-08-本地看板与同步架构收敛/README.md)：CLI 内置回环 HTTP 服务、本地 Web 与 TUI、Git/飞书并列目的地及同步共同契约；共享查询、回环 Web、材料阅读、同步预览与 TUI 已实施；手动同步联动待 C/D。2026-11-18 已实施 [dev 环境解耦](active/2026-11-08-本地看板与同步架构收敛/dev-environment.md)（dev 只跑 API + Vite，发布态才分发页面）；[包拆分提议](active/2026-11-08-本地看板与同步架构收敛/package-split.md) 待批准，保持 active。
- [任务工具能力比较与接入方向](reference/2026-11-08-任务工具能力比较与接入方向.md)：2026-11-08 调查 Markdown、存储、TUI/Web、渠道同步及执行能力；现有 skill/任务包作为输入，TUI 与 Web 均纳入后续目标，尚未实施。
- [返回任务中心](../README.md)
