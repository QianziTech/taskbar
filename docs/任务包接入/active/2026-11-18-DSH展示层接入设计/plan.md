# DSH 展示层实施设计

## 首版交互

在 DSH 中打开 TaskBar 面板，选择已登记项目，按模块或状态浏览任务。默认隐藏已归档任务，沿用现有 TaskBar 看板的排序和筛选。选择任务后，用已有任务身份读取详情、同步结果摘要和允许访问的材料清单，再按需读取选中的 Markdown。刷新时重新查询当前选择。二进制预览与附件传输先走现有打开材料的能力，接入时核对目标 DSH Host 是否支持原生打开以及路径授权。

首个切片只交付项目和任务列表、空态、错误和刷新。详情、Markdown 阅读及材料跳转用同一数据通路后续接上。复用 TB-READ-001 的链接定位和 Mermaid 语义时，先确认 DSH Client 已有的阅读能力及兼容性。将写优先级、运行同步和管理凭据留在各自现有入口。

## 组件职责

| 组件 | 职责 | 进入和退出 |
| --- | --- | --- |
| TaskBar CLI 与应用层 | 解析本机配置和选定范围，计算任务身份，读取索引与源文件，返回现有查询结果和诊断。详情和材料路径继续由 `TaskApplication.detail`、`materialPath` 和 `material` 核验。 | 一次调用完成后退出，沿用本机 SQLite 和现有错误语义。 |
| DSH 插件 Host | 读取本机配置中选定的 TaskBar 入口。接受有限的项目、模块、状态、任务或材料参数，调用固定 CLI 子命令并解析结构化结果，向 Client 返回展示字段与错误。 | 每次请求启动有超时的子进程。请求取消、面板关闭或插件卸载时，释放插件拥有的在途操作。 |
| DSH 插件 Client | 挂载 DSH 支持的界面 Slot，通过 DSH 提供且在目标版本验证可用的 Host 通路加载数据。处理列表、选择、加载、错误和 Markdown 阅读。 | 面板打开时加载，筛选或手动刷新时重新请求。丢弃已过期的响应，避免覆盖用户刚切换的选择。 |

数据流为 **DSH Client → DSH 插件 Host → TaskBar CLI → TaskBar 应用层**。Client 传逻辑 ID 和相对材料路径。Host 传递结构化结果和可阅读错误，保留 TaskBar 关于部分结果、缺失材料和身份冲突的语义。Windows 上以参数数组调用已配置的 Node 与 CLI 入口，兼容带空格和中文的路径，并让 stdout JSON 与 stderr 诊断分开。

DSH 插件拟作为独立可安装的 Cordis Bundle，声明 Host 入口与 Client 模块。首版通过实际消费方要求决定目录归属。独立 TaskBar Web 的 Vue 页面、Vite 构建和现有 OpenAPI 继续服务浏览器使用场景。若将来确实有可共享的展示逻辑，再按实际依赖评估抽取。DSH 动态插件适合先查 live Slot、Host/Client 能力和行为，分发交付以安装后的 Bundle 验收为准。[DSH Bundle 发布约定](https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.2.2-rc.5/docs/user/develop/basic/publish.md)

## 无 TaskBar Web 资源模式

- **首版默认**。DSH 提供自己的 Client 模块和浏览器外壳。所有 TaskBar 查询走按需 CLI，TaskBar 的 HTTP 服务、`dist/web` 和 Swagger UI 产物都可以缺席。
- **API-only 候选**。如果需要复用现有 HTTP 详情和材料接口，可由 DSH Host 在本机启动 `taskbar web --no-static --port 0`，并从启动 JSON 取得地址。当前开关关闭独立看板静态资源，`/api-docs` 仍由现有独立路由提供。若选择此模式且发布要求省去所有 Web 资源，再评估将 Swagger UI 同时退出 API-only 构建与路由。保留 JSON OpenAPI 契约按使用场景决定。
- **原有独立 Web**。用户可以继续按需启动 TaskBar 的回环 Web。该入口负责独立网页和现有同源 API，DSH Client 的网络请求走 DSH 通路。

## 进程取舍

| 模式 | 适用条件 | 本阶段决策 |
| --- | --- | --- |
| 每次查询调用 CLI | 用户打开面板、切换项目或点击刷新，操作可一次完成。 | 首版采用。使用现有 `tasks list --project … --json`；项目枚举需有明确的非交互契约，模块可复用 `list --project … --modules --json`。详情和文本材料接用 TB-READ-001 规划的 `show`、`read`。 |
| DSH Host 管理一个 API-only 子进程 | 代表性项目表现出高频请求、可感知的进程启动开销，或材料需要 HTTP 流式传输。 | 有实测理由时启用。每个 Host 复用一个进程，监听回环随机端口。Host 等待就绪、报告异常退出，并在卸载或关停时回收自己启动的进程。 |
| 独立常驻 TaskBar 服务 | 有其他独立客户端同时消费，或有必须跨越 DSH Host 生命周期的订阅。 | 保留为以后独立决策。首版读操作不依赖 DSH 关闭后的服务可用性。 |
| Host 进程内直接调用 TaskBar | TaskBar 提供稳定的公开应用层导出，且已有理由承担同进程依赖和版本绑定。 | 当前 CLI 未导出公共库接口。只有命令与 HTTP 边界均不合适时才重新评估。 |

单次命令仍可刷新 TaskBar 本机索引。列表和详情按需加载，避免由每行组件自行触发查询。采用哪种模式以真实盘符路径、代表性项目清单、详情及材料的耗时和交互体验为依据。定时同步由现有任务包管理，和展示面板的加载及退出独立。

## 实施顺序

1. 在支持的 DSH Web／Desktop 上确认实际 Slot、Client 构建格式和 Host 数据调用通路。用样例验证一个可安装 Bundle 能渲染入口、发起一次查询并显示结果。动态运行时工具若用于调试，记录实际的检查与最终挂载结果。
2. 接入项目、模块和任务列表。若项目枚举缺少稳定 CLI 形式，则用共享应用层补最小的机器可读入口。与 TB-READ-001 对齐详情、材料命令和响应，避免另一套同义查询。
3. 增加详情、Markdown 阅读和材料操作。实测真实任务包后记录单次调用是否够用。若观察到具体瓶颈，再对照 API-only 进程方案。

## 验收标准

- DSH 安装 Bundle 后可找到入口，在目标 Web／Desktop 界面完成真实的项目、任务与材料选择。覆盖 Client 实际渲染、重新选择和加载失败三条路径。
- 首版启动时没有 TaskBar HTTP 监听，也无需 `dist/web` 和 `dist/api-docs`。在 Windows 下从项目目录外通过指定配置读取中文路径中的同一任务，身份和材料结果与 TaskBar 现有入口相符。
- TaskBar 未安装、配置缺失、项目为空、CLI 返回部分数据或超时时，界面能区分并允许按需重试。读取不改任务正文和正式状态。关闭面板或卸载后可验证已发起的查询得到释放。
- 若后续选择 API-only，另外验收随机回环端口、就绪、重复打开复用、异常反馈、退出释放，以及所选模式对 Swagger UI 资源的处理。
