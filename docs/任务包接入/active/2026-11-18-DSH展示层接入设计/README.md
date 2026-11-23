---
task_id: TB-DSH-001
state: active
complexity: complex
review_policy: advisory
review_scope: []
---
# DSH 展示层接入设计

> 状态：计划中
>
> 立项日期：2026-11-18
>
> 最近更新：2026-11-18
>
> 当前阶段：工具链与 Host 查询已验证，产品方案已起草，待实施。

## 目标

把 TaskBar 的本地任务展示接入 DeepSeek Harness。用户在 DSH 查看项目、任务和材料时，沿用 TaskBar 的项目登记、稳定任务身份和材料读取规则。

## 需求依据

用户要求先安装并实测 DSH 插件开发 Skill，再为 TaskBar 展示接入建立任务包。设计覆盖 DSH Host／Client 解耦、无 TaskBar Web 资源的运行方式，以及后台常驻与单次命令的取舍。

## 依据

- [TB-ARCH-001](../2026-11-08-本地看板与同步架构收敛/README.md) 定义了共享应用层与本地 Web。其 [dev 环境](../2026-11-08-本地看板与同步架构收敛/dev-environment.md) 已实现 `--no-static`，[前端拆包](../2026-11-08-本地看板与同步架构收敛/package-split.md) 仍待批准。
- [TB-READ-001](../2026-11-12-页面图表与任务材料查询/plan.md) 已规划由 TaskBar CLI 提供统一详情和文本材料读取。DSH 接入可作为这些接口的消费方。
- DSH Host 负责本机进程与数据访问，DSH Client 负责界面与交互。源码插件的 Client 产物由 DSH 模块加载器交付。[DSH 客户端模块](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/packages/client/modules/README.md)

## 允许变更边界

- 本轮交付是开发环境验证与[实施设计](plan.md)。后续首版范围为 DSH 原生只读展示与查询接入。
- 现有 TaskBar Web、TUI、同步写入与任务生命周期沿各自任务维护。DSH 进程模式、客户端入口和后续包拆分按实际验证结果决定。

## 当前结论

拟让 DSH Client 通过 Host 查询 TaskBar。首版每次操作调用一次 CLI，可在没有 TaskBar HTTP 监听和独立页面构建产物的情况下运行。需要高频查询、持续推送或处理体积较大的材料时，再用代表性数据比较 Host 管理的 API-only 子进程。

| 已验证链路 | 结果 |
| --- | --- |
| Codex Skill 发现 | `w2112515/dsh-plugin-development@4dab80c` 已安装。Codex App Server 的 `skills/list` 返回用户级 Skill 已启用。 |
| DSH Bundle 加载 | 使用 [DSH 0.2.2-rc.5](https://github.com/deepseek-ai/deepseek-harness/releases/tag/dsh-v0.2.2-rc.5) 与隔离 Web Profile。Skill Bundle 从本地 tarball 安装，`--dump-config` 可见 Skill 行和 `cordis` 预设。真实 Host 能读取已注册的 Skill 正文及随包参考文件。 |
| 创造模式 | 通过运行中的 DSH Host 创建 `agentPreset: 'cordis'` 的真实会话，其 Skill 目录包含 `dsh-plugin-development`。验证止于会话创建与 Skill 发现。 |
| 单次 TaskBar 查询 | 同一 DSH Host 通过 `node <TaskBar CLI 入口> tasks list --project demo --config <临时配置> --json` 读取样例任务 `TB-DEMO-001`。Web 启动地址返回 HTTP 200，结束测试进程后端口释放。 |
| TaskBar 无页面模式 | 源码构建的 CLI 使用 `web --no-static` 时，列表和详情 API 返回 200，`/` 与 `/assets/main.js` 返回 404，`/api-docs` 仍返回 200。当前全局安装的 TaskBar 0.6.0 帮助未列出该开关，测试使用仓库构建。 |

样例使用临时项目、临时 SQLite 和隔离 DSH Profile。模型驱动的动态插件调试、TaskBar Client Slot 渲染、Desktop 验收与真实规模查询还需在实施阶段验证。

## 下一步

批准实施后，按 [实施设计](plan.md) 完成项目与任务列表的首个端到端切片，随后接入详情及 Markdown 材料。
