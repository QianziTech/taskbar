# TaskBar 工作区约定

## 项目目标与边界

- TaskBar 聚合跨项目任务包、保存原始材料，并在飞书多维表格提供可见看板，后续按需发展为任务中枢。阶段范围、实施顺序和各模块当前状态以 `docs/整体架构与实施阶段_v0.4.md` 与任务中心 `docs/README.md` 为准（独立 `docs` 仓库以工作区挂载位于 `docs/`，不进入本仓库版本控制）。
- 任务包中的计划不等于外部操作授权；真实上传、远端仓库创建、飞书建表、定时任务注册或其他业务项目改动，须有对应请求授权。
- 双向编辑、反馈收集、中枢服务、Agent 派工、多端执行、Notion 和其他备份端属于后续阶段，按用户后续要求实施。

## 仓库与模块职责

- 本工作区是独立 TaskBar 源码 Git 仓库，管理源码、工程配置与规范；任务包与设计材料由独立 `docs` 仓库管理，跨项目任务原件进入独立资料备份仓库。源码 Git、docs 仓库、npm 分发、资料备份分别管理；初始化仓库不代表授权提交、推送或 npm 发布。
- TaskBar 是 monorepo：根目录负责整体规范、模块登记、共享开发工具和跨组件命令；`packages/` 下每个目录是独立组件，不默认创建嵌套 Git 仓库或 submodule。组件表与职责见根 [README](README.md)，标为规划的目录只在对应实施获准后创建，不预建空包。
- 根 `package.json` 为 `private: true`，通过 npm workspaces 登记已实现的 Node.js 组件，共用根 `package-lock.json`，不维护子包锁文件；根包不承载 CLI、中枢或设备接入业务。根工具不依赖任何业务组件的 `node_modules`；仅服务于单个组件的构建、测试和工具配置留在该组件。
- 已登记组件须声明自身实际运行/开发依赖、`bin`、`exports`、`files`、适用脚本（build、typecheck、lint、format、format:check、test）和 README，不依赖其他组件或根目录偶然安装的未声明运行依赖。非 Node.js 组件保留自己的构建及依赖管理方式。
- 各组件分发产物应可独立安装，只携带自身实际依赖，也支持按用户选择组合使用。CLI 的本地任务读取不依赖中枢、设备程序或 skill；可选集成只在明确配置和启用后生效。组合启动入口在实际存在多个可运行组件并实施相应任务后提供，不将 `npm ci` 描述为运行全部产品。
- 组件之间通过明确声明的包依赖或公开协议协作，不跨目录导入其他组件内部源码。已有两个实际使用方时再提取最小共享模块；通知、存储、供应商等适配器先放在实际使用组件内部。
- `plugins/taskbar/skills/documentation-governance/` 是任务包 skill 的维护来源，按需通过 `scripts/set-documentation-skill.ps1 -Harness codex|claude-code|workbuddy` 启用（追加 `-Disable` 停用）；沿用引入的 Warehousing 版本，不自动回写。skill 不是运行 CLI 的前置条件，新 checkout 不自动创建链接、安装插件、Hook 或 reviewer。同步 skill 与定时入口按后续任务包实施。
- 同步或备份成功不能改变任务状态、触发审查或归档，也不能授权 Agent 执行任务内容。

## 实现约定

- TaskBar CLI 采用 Node.js + TypeScript（strict、Prettier、ESLint），作为 npm 全局包分发，命令入口 `taskbar`，npm 包名/作用域在发布前确定。工程位于 `packages/taskbar-cli/`，分发编译后的 JavaScript，运行不依赖 TypeScript 开发工具或 Python；docgov 继续作为任务包生命周期 Python 工具维护，不成为普通同步的运行依赖。
- 本地 Web 按需由 CLI 内置服务启动，仅监听回环地址，页面与 API 同源；CLI、HTTP 适配器和页面按职责分开，CLI 直接复用业务层，不要求 Web 在线。首期不建设常驻远程中枢。Git、SQLite 和 Windows Task Scheduler 的模块职责保留。
- CLI 默认读取用户目录 `~/.taskbar/config.json`，支持显式 `--config`；项目根目录均从登记配置解析，不随当前工作目录改变。SQLite、备份工作目录和凭据不存入全局 npm 包目录，升级包时保留用户数据。
- 任务身份使用 `(project_id, task_id)`，保留已有 ID；旧包缺少 ID 时按设计建立兼容映射，不批量改写源材料。
- 源任务包是首期内容与正式状态的维护来源。Git 原件备份与飞书阅读副本是并列接收目的地，分别记录结果；飞书完整交付包含选定字段、可阅读正文与必要附件，Git 保存原字节及可导出索引，Git 未配置或失败不阻断飞书独立发布。
- 仅处理显式配置的项目、文档根和选定范围，保留源目录结构与文件内容；依赖附件、跨目录引用纳入实际备份范围。凭据及本机绝对路径配置不纳入资料备份，凭据使用本机环境变量或已有登录方式。
- 备份与定时复用普通 Git 差异和历史：只可在后续已授权的专用资料仓库提交与推送，不在业务源码仓库自动提交，不传播删除或强制推送；按项目合并提交并控制频率；失败时先推送已有提交，不在每次重试制造本地提交；待备份/待提交/待推送不得标记为远端已备份。当前资料工作目录只保留最新待提交内容；大附件按需选择存储方式，不用压缩或忽略文件掩盖未备份。定时扫描、备份提交与任务生命周期互相独立。
- 不得自行增加哈希、指纹、快照框架、自建门禁、审计框架或通用调度基础设施。

## 工作方式与交付

- 正式任务包位于独立 `docs` 仓库：`docs/<模块>/active/YYYY-MM-DD-任务概要/`，归档进入同模块 `archive/`；模块维护入口 README，稳定设计/操作按需进入 `reference/`、`SOP/`。初始模块为任务包接入、同步备份、飞书看板、定时同步，中枢与执行接入在实际开展时再建；不按每个文件或阶段机械建包，不提前生成空目录与空模板。启用任务包 skill 时，由它维护正文、范围、验收和生命周期。
- 默认简体中文，保持简单实现、最小修改，保留无关文件与未提交变更；明确局部任务直接完成，不自动委派、不自动启动生命周期审查或 Hook。
- 修改同步行为时验证直接相关场景：身份稳定、原文件可取回、看板记录不重复、失败结果准确、源文件不被改写。
- 设计与实现进度分别记录，未实现的命令、配置、skill 和线上资源明确标为拟议。未经当前请求授权，不安装全局 skill、不修改其他项目或全局配置、不提交本项目、不上传、不发布、不部署、不额外写长期记忆。

## 验证入口

从仓库根按改动范围选择验证：

```powershell
npm run build --workspace packages/taskbar-cli && npm test --workspace packages/taskbar-cli
npm run build --workspace packages/taskbar-dsh && npm test --workspace packages/taskbar-dsh
python -m pytest plugins/taskbar/skills/documentation-governance/tests -q
```

根 `npm run build` / `typecheck` / `lint` / `format:check` / `test` 汇总所有已登记 workspace；只维护文档或 skill 时可仅安装根工具 `npm ci --workspaces=false`。完整开发命令与组件安装方式见根 [README](README.md)。

## Git 提交规范

- 只有用户明确要求时才执行 Git 提交；提交授权不包含推送或发布。
- 提交信息采用 Conventional Commits：`<type>[(scope)][!]: <English description>`，简述使用英文、准确描述实际改动，正文可使用中文。`type` 使用小写，仅允许 `feat`、`fix`、`docs`、`refactor`、`perf`、`test`、`style`、`build`、`ci`、`chore`、`revert`；类型选择与 `scope` 规则见根 [README](README.md#git-提交规范)。不兼容变更使用 `!` 并在正文说明影响和迁移方式。
- 提交前检查暂存区，确保内容与用户授权及提交信息一致；不得为通过检查跳过 Git hook。根 `.githooks/commit-msg` 使用根开发依赖的 `commitlint` 与 `commitlint.config.mjs` 检查格式、类型和长度，只安装根工具即可执行检查。
