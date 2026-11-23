---
task_id: TB-ARCH-001
state: active
complexity: complex
review_policy: advisory
review_scope:
  - packages/taskbar-cli/src
  - packages/taskbar-cli/web
  - packages/taskbar-cli/tests
  - packages/taskbar-cli/scripts
  - packages/taskbar-cli/package.json
  - packages/taskbar-cli/tsconfig.json
  - packages/taskbar-cli/tsconfig.tools.json
  - packages/taskbar-cli/eslint.config.js
  - package-lock.json
review_base: 6804c7edb575ef1ad89c451abbf180ce6b9f2a61
priority: P2
---
# 本地看板与同步架构收敛

> 状态：进行中
> 立项日期：2026-11-08
> 最近更新：2026-11-23
> 关联任务：TB-INGEST-001、TB-BACKUP-001、TB-BOARD-001、TB-SCHEDULE-001
> 当前阶段：2026-11-09 已授权并实施 A/B 的共享查询、本地只读 Web、同步预览和 TUI；飞书手动同步、结果联动和进度已由 TB-BOARD-001 接通。2026-11-18 已实施 dev 环境下服务端与发布态页面的解耦（dev 只跑 API + Vite），包拆分提议待批准；整包继续 active。

## 目标

在现有本地任务归类与查看 CLI 之上，确定本地 Web 页面、回环 HTTP 服务、CLI、原件备份和飞书看板的职责与同步边界，为后续实施提供单一架构结论和可执行任务顺序，并落实本包承接的共享查询层、本地 Web 与 TUI。

## 依据

- [整体架构与实施阶段 v0.4](../../../整体架构与实施阶段_v0.4.md) §3、§4、§6～§12。
- [任务同步与多处存档设计 v0.3](../../../任务同步与多处存档设计_v0.3.md) §3～§10。
- [跨项目任务中枢与多层镜像同步台设计稿 v0.1](../../../跨项目任务中枢与多层镜像同步台｜设计稿_v0.1.docx) §1、§2、§5、§6、§8。
- 方案起点为 [TaskBar CLI](../../../../packages/taskbar-cli/README.md) 0.3.0 及 `packages/taskbar-cli/src` 的项目登记、任务发现、身份映射、材料扫描和 `sync --dry-run` 实现。
- [调研与方案比较](research.md)、[关键取舍](decisions.md)、[接口及实施计划](plan.md)。

## 需求依据

- 本地提供 CLI、Web 服务端和 Web 页面；服务在本机启动，仅监听回环地址。
- Web 页面、CLI 和服务端不能各自复制任务解析、身份和同步规则。
- 云端看板沿用原规划的飞书部分，作为与原件备份并列的同步目的地；两者分别报告结果。
- 备份、看板和后续定时入口复用同一同步应用逻辑，先手动、后定时，不提前建设远程中枢。

## 允许变更边界

- 可以改变：本地 Web 的进程组织、CLI 内的模块边界、同步执行顺序、目的地适配器和任务依赖顺序。
- 不得改变：本地任务包是正文与正式状态维护来源；任务身份继续使用 `(project_id, task_id)`；同步不自动修改源任务、正式状态、任务生命周期或人工备注。
- 2026-11-09 用户授权执行本包；本轮落实共享查询层、本地 Web 与 TUI。Git、飞书和定时实现仍由已有对应任务包承接，不重复立项或验收；未执行真实上传、建表或定时注册。

## 当前结论

### 本轮实施进度（2026-11-09）

- CLI、HTTP 和 TUI 共用应用查询、筛选、详情、材料检查与同步预览；原 CLI JSON 字段与身份规则保留。
- `taskbar web` 默认分配端口并仅监听 `127.0.0.1`；支持 `--config`、`--port`、`--open`。页面可查看多项目、分类、机器状态、active/archive、正文、图片和可下载附件。
- `taskbar tui` 提供项目/分类/状态菜单、打开原 Markdown、启动同包 Web 并跳转任务；非交互终端只输出列表。`list` / `tasks list` / `sync --dry-run` 新增 `--state`。
- A 仅定义目的地结果类型；未新增 SQLite 目的地表。Web 同步结果筛选和执行按钮明确停用，`POST /api/sync` 返回 501，`GET /api/sync/status` 返回 `available: false`；没有伪造同步成功或进度。
- 用户确认后已将普通文档引用与必要材料缺口分开；Vue 按组件/composable 拆分，API 使用 schema → OpenAPI → 前端生成类型，提供本地 Swagger UI。
- 验证与剩余项见 [verification](verification.md)。以下三端及同步架构结论继续作为 C/D/E 的接口依据。

### dev 环境与服务端耦合（2026-11-18 已实施）

- 原状：`scripts/dev.mjs` 并行拉起 `tsc --watch`、`taskbar web --port 4317` 和 Vite `5173`；而 `src/server/http.ts` 启动即对外提供 `dist/web`，于是 dev 下的 4317 实际上是一个发布态静态站，页面无热更新。
- 已实测故障：Vite 页面 `#app` 空白。根因是 `web/vite.config.ts` 的代理键 `'/api'` 按前缀匹配，而前端源码目录为 `web/api/`，`/api/client.ts` 被转发到后端返回 404，入口 module 加载失败；换正则无效，属路径命名冲突。
- 归本包处理：§1 已定「开发用 Vite、产品运行由 `taskbar web` 提供页面」，原 dev 违反该结论，属架构边界落实而非新功能，不另立新包。`scripts/dev.mjs` 是 TB-BOARD-001 实施期的脚手架、未纳入该包验收，本包承接其后续调整。
- 已实施（方案与取舍见 [dev-environment](dev-environment.md)）：前端请求入口由 `web/api/` 改到 `web/lib/` 消除前缀碰撞；`taskbar web` 增加 `--no-static`，dev 下只应答 JSON，页面与 `/assets/*` 返回 404 与明确文案；`dev` 首次构建不再打包前端，并就绪探测改为 API + Vite 双服务。发布态（`taskbar web` 默认、`npm run dev:api`）行为不变。
- 验证：`build`/`typecheck`/`lint` 通过，测试 66/66；5173 页面恢复渲染、4317 不再返回 HTML、打包页面仍可读，记录见 [verification](verification.md)。
- 用户 2026-11-18 另提「`taskbar-web` 与 `taskbar-cli` 拆为两个包、构建时结合生成单一入口」：[package-split](package-split.md) 记录实测耦合清单、收益与代价、推荐形态与需同步改写的既有结论。该提议与本页 §1「暂不拆出独立包」冲突，**待批准**，本次未改代码结构、未改 AGENTS.md。

### 1. 三端职责分离，服务与页面随 CLI 包交付

逻辑上分为三端：

1. **CLI/TUI 端**：解析参数、提供终端浏览和同步入口，调用包内应用服务。普通命令直接调用业务函数，不要求 HTTP 服务先启动。
2. **本地 Web 服务端**：由 CLI 包内的 HTTP 适配器提供 JSON API 和静态资源服务；通过 `taskbar web` 按需启动，不随普通 CLI 命令常驻。
3. **Web 页面端**：在浏览器中运行，使用本地 HTTP API 获取项目、模块、任务、正文、附件和同步结果；不直接读取 SQLite 或本机文件系统。

交付上暂不拆出独立 `taskbar-web-server` 或 `taskbar-hub` 包。CLI 与服务端共用一个 npm 包和应用服务层，页面采用 Vite + Vue 3 + TypeScript，静态产物随 CLI 包分发。开发时使用 Vite dev server，产品运行仍由 `taskbar web` 提供本地服务；开发态的服务端只应答 JSON 接口，不承担页面分发，两者差异由显式开关表达（见 [dev-environment](dev-environment.md)）。

```mermaid
flowchart LR
    C[taskbar CLI] --> A[共享应用服务层]
    U[浏览器 Web 页面] <-->|同源 HTTP| S[taskbar web 本地服务]
    S --> A
    P[本地任务包] --> A
    A <--> D[SQLite 身份与目的地结果]
    A --> G[Git 原件备份]
    A --> F[飞书项目看板]
```

服务显式只绑定 `127.0.0.1`，第一版不提供改变监听地址的参数；`0.0.0.0`、`::` 和局域网监听不在范围。页面和 API 同源，服务校验 Host，写操作校验 Origin，不开放任意 CORS。只按项目/任务身份和已选相对路径取材料，不接受任意本机文件路径或 shell 命令。这些是本地文件读取与上传操作需要的边界，不增加账号系统。

### 2. 共享应用服务层是唯一业务入口

CLI 命令和 HTTP API 调用同一套应用服务：项目选择、任务发现、模块与状态筛选、任务详情、材料读取、同步预览、同步执行和结果汇总均不得在 CLI 与 Web 中各写一套规则。HTTP 层只负责请求校验、序列化和回环访问；页面只负责展示、筛选和发起用户已选择的操作。

首批 API 只覆盖项目与模块、任务列表/详情、范围内材料读取、同步预览、手动同步和结果查询，路径与语义见 [plan](plan.md)。普通查询更新本机任务索引可沿用现有行为；dry-run 不写数据库、不联网。未来远程中枢出现实际需求时再抽取共享代码，当前无需 HTTP 化普通 CLI。

### 3. 备份和飞书是并列目的地

本地任务包维护正文、正式状态和材料选择。同步应用读取同一批任务，分别调用：

- **Git 原件备份目的地**：按项目保存选定原文件、必要附件和可导出 `index.json`，使用普通 Git 差异、提交、推送和取回；不写业务源码仓库。
- **飞书看板目的地**：按项目使用独立 Base，先建一张任务表和必要视图，发布任务身份、模块、原状态、下一步、备份入口、备份情况和同步时间；维护字段使用 `field_id`，记录使用 `record_id`。

飞书首期完整交付必须包含可阅读正文和必要共享附件；建议每任务一个受管云文档组织实际多文件正文，任务表链接到该文档。Git 负责原字节保全，飞书负责云端阅读副本；仅有摘要/外链只能算阶段成果。飞书是否进一步构成原件备份，仍以它是否持有所选原文件、索引且可实际取回判断，转换正文不等于保留原件。

Git 和飞书各自保存成功、失败、旧版本和待补项。Git 失败不阻止飞书发布摘要，但飞书必须显示备份未完成或仍指向旧版本；飞书失败不撤销已完成的 Git 备份。单次同步不能使用一个总体成功标记覆盖任一目的地失败。

### 4. 一次同步的顺序

```text
读取配置与选定范围
  → 发现任务、核对身份、收集材料缺口
  → 执行 Git 备份并确认本地提交/远端 ref
  → 生成本轮备份结果
  → 创建或更新飞书记录与可读入口
  → 分别保存 Git、飞书的映射和结果
  → 返回按任务与目的地拆分的摘要和退出状态
```

同步始终从本地源重新读取；不让飞书反向成为 Git 的来源，也不让 Git 记录覆盖本地正式状态。重跑依靠 `(project_id, task_id)`、备份工作目录和已保存的外部映射接续；映射丢失时按稳定身份查找，重复候选必须报告。

### 5. SQLite 只扩展为必要的映射和结果存储

用户配置保存来源选择、备份工作目录/远端、飞书 Base/Table/field 映射与凭据引用；SQLite 在现有任务索引旁增补目的地记录/doc/file 映射、最近确认结果、版本、时间和错误。两者职责不混用。备份导出索引只保存恢复所需的身份、相对路径、材料范围与缺口，不导出凭据、本机绝对路径或轮询时间。无新哈希、指纹、快照、事件总线、通用队列或中枢数据库。

### 6. 实施顺序

1. 先抽取 CLI 与 HTTP/Web 共用的应用服务和结果模型，保持现有 `list`、`tasks list`、`sync --dry-run` 兼容。
2. 再实现回环本地 Web：多项目、模块/状态筛选、任务详情、Markdown 与附件阅读、同步预览；确认页面不能越过配置范围读取文件。
3. 随后实现 Git 原件备份和取回，用临时本地 bare 仓库验证算法，再接用户选定的专用远端。
4. 在备份结果可表达后实现飞书适配器和真实小样本验证；每项目独立 Base，一张任务表起步。
5. 接通 Web 的手动上传按钮，再实现同步 skill 和 Windows Task Scheduler。CLI/Web 同步占用随手动同步一并交付，定时复用它。TUI 保留简要概览、状态筛选、打开原 Markdown 和跳 Web 的既定范围。

上述是推荐开发次序；依赖的是接口和实现产物，不要求 Git 配置成功、Web 持续在线或任务先归档。单独选飞书时可直接从本地源发布。

## 当前限制与待输入

- 本地 Web、HTTP、TUI、预览、飞书写入、结果筛选和执行进度已接通；2026-11-23 用户将 Git 备份/取回与定时移至下一阶段，飞书实际阅读验收仍待完成。
- 真实备份需要专用资料仓库、分支、允许范围和运行凭据。
- 真实飞书联调需要 Base 或建表位置、查看者、发布范围、字段权限和长期运行身份。
- 本会话前一轮只读核对发现 91 个任务、0 个解析错误/身份冲突，74 个任务报告材料或引用缺口（TaskBar 5、Warehousing 69）；这是当次扫描结果。正文与附件必须据实际样本落实，不能把缺口任务算完整同步。
- 远程中枢、多设备访问、双向编辑、Notion 和执行端继续属于后续范围。

## 下一步

飞书 Web 执行、结果筛选与进度已接通；第一阶段继续核对实际查看者的阅读与同步结果。Git 原件备份/取回、定时接入已于 2026-11-23 转入下一阶段，后续复用现有应用层。整包保持 active，未申报归档。

开发验证阶段使用仓库示例配置和隔离的临时安装目录。用户后续授权的代码分组提交及 0.4.0 本机安装试用已落实，结果见 verification；全局项目配置和其他业务项目不在修改范围。

dev 环境（2026-11-18 已完成）：`web/lib/` 消除了与 `/api` 代理的前缀冲突，`taskbar web --no-static` 让 dev 下的服务端只应答 JSON，`npm run dev` 现在只起 API 与 Vite，发布态行为不变；见 [dev-environment](dev-environment.md) 与 [verification](verification.md)。待用户决定的是 [package-split](package-split.md) 的包拆分提议（需同步改 §1、AGENTS.md 组件表与 `review_scope`），未批准前保持单包结构。
