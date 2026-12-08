# TaskBar

任务文档可通过 docgov 的 `git-configure` 登记独立正式 checkout；同一源码仓的 worktree 共享读取该根，任务草稿使用 `task/<ID>` 文档 worktree。`git-closeout` 仅提交本次任务范围，`git-integrate` 按范围合入，`git-publish` / `git-update` 发布及快进更新；自动提交与 Git Hook 默认关闭。配置与操作见 [任务包 Git 治理](plugins/taskbar/skills/documentation-governance/references/git-governance.md)，不会自动创建远端或执行飞书同步。

跨项目任务包同步、原始资料备份与可见看板；后续逐步扩展为任务中枢。

当前处于首期实施。任务包与设计材料位于独立的 `docs` 仓库（本工作区挂载于 `docs/`），任务中心为其中的 `docs/README.md`，汇总各阶段任务包、依赖与下一步。项目初始化与 P1 本地只读接入已有实现和验证，开发源码支持本地 Web/TUI 查看；2026-11-23 起第一阶段聚焦 **本地任务看板 + 飞书阅读副本 + 手动同步**；2026-12-08 起 Git 备份与取回接入任务包存档仓（提交受管路径、按版本取回），定时同步仍属下一阶段。

2026-11-10 确认任务包接入成功，后续按需优化。资料备份与飞书看板分别由 TB-BACKUP-001（`docs/同步备份/active/2026-11-08-原件备份与取回/README.md`）和 TB-BOARD-001（`docs/飞书看板/active/2026-11-08-飞书单向任务看板/README.md`）承接：Git 备份已接入共用手动同步（存档仓即目的地，不另建资料仓）；飞书已接入共用手动同步、应用身份适配与 CLI/Web 联动，2026-11-18 真实提交打通字段与附件，正文还差 `docx:document.block:convert` 一个权限，逐项清单见 `docs/飞书看板/SOP/飞书接入配置指南.md` §2.1。

本地看板与同步架构结论（`docs/任务包接入/active/2026-11-08-本地看板与同步架构收敛/README.md`）采用三端职责分离：Web 页面独立组织，HTTP 服务内置于 CLI 包，CLI 和服务端共享业务层。`taskbar web` 按需启动并只监听 `127.0.0.1`，页面静态资源随 CLI 分发；普通命令和定时同步不依赖 Web 服务。Git 与飞书是独立接收目的地，分别记录范围、版本与结果。本地查询与预览已实现；飞书执行及结果联动已在源码接通；Git 执行待对应任务实施。

CLI 位于 [packages/taskbar-cli](packages/taskbar-cli/README.md)，采用 Node.js >=24.9.0 + TypeScript strict、Prettier 与 ESLint；运行时为编译后的 JavaScript，SQLite 使用 Node.js 内置实现。当前 0.6.0 支持 `init` 当前目录登记、`modules set` 分类登记与目录感知的 `list`：项目内按分类列任务，项目外先选项目再选模块；`--all` 显式汇总，`--modules`、`--module`、`--unclassified` 提供分类入口与筛选。`tasks list` 与 `sync --dry-run` 保留汇总范围：发现任务、保存本机身份映射、展示字段与材料缺口。0.4.0 新增 `web` / `tui`、`--state` 状态筛选、OpenAPI/Swagger 与材料诊断区分，通过本地 tarball 安装试用。正式 npm 名称未定，开发包 `taskbar-cli-local` 为 private，经本地 tarball 更新本机安装，未发布 npm。

安装后在项目目录运行 `taskbar init`，再运行 `taskbar list`。项目根可包含多个仓库；分类与建包由 Agent 使用对应 skill 维护，CLI 不自动按客户、功能或前后端替项目决定分类。具体命令、配置和兼容规则见 [CLI 说明](packages/taskbar-cli/README.md#首次使用与登记)。

本工作区使用独立的 TaskBar 源码 Git 仓库，管理程序与开发配置；本项目任务包与设计材料由独立的 `docs` 仓库管理，以工作区挂载方式位于 `docs/`，不进入本仓库版本控制。`.gitignore` 已排除依赖、构建产物、本地配置、SQLite、日志和资料备份工作目录，并整体忽略 `docs/`。跨项目任务原件后续保存在独立资料备份仓库；源码提交/推送、`docs` 仓库维护、npm 发布及资料备份分别管理。

仓库采用 monorepo + npm workspaces：根目录是私有的仓库管理包，维护共享工具、统一锁文件和批量命令；`packages/` 中的组件分别维护自身代码、依赖、构建与分发入口。各组件可独立安装，也可按需组合使用；独立安装不要求拆成多个 Git 仓库。具体设计对应关系见架构方案第 11 节。

文档材料位于独立的 `docs` 仓库，以下路径均为其工作区挂载位置：

- `docs/整体架构与实施阶段_v0.4.md`：当前范围、模块分工、数据流、实施顺序与验收。
- `docs/README.md`：任务中心，正式任务入口、进展、设计要素去向。
- [工作区约定](AGENTS.MD)：本项目边界与开发方式。
- [可选的任务包 skill](plugins/taskbar/skills/documentation-governance/SKILL.md)：沿用现有模板与生命周期。
- `docs/任务包格式与skill接入约定_v0.1.md`：格式讨论与兼容背景。
- `docs/任务同步与多处存档设计_v0.3.md`：双向协作与多目的地的扩展设计。
- `docs/模块划分与现有能力复用_v0.2.md`、`docs/任务中枢与多端执行设计_v0.2.md`：后续中枢与执行接入参考。

## 组件与组合方式

0.6.0 新增 TaskBar 详情中的优先级编辑：保存到原 README 和 SQLite，同步预览携带 priority；飞书编辑仅纳入后续字段与回传规划。见 TB-PRIORITY-001（`docs/任务包接入/archive/2026-11-09-优先级编辑与渠道字段/README.md`）。其他源正文和正式状态继续只读。

0.5.0 已增加：任务按更新时间倒序，增加可选 P0–P3 优先级；Web 默认隐藏归档，通过全部状态查看，筛选读取期间显示遮盖。任务包 skill 增加首次模块登记核对和 `prepare-review --check-size --json` 只读范围诊断；本机登记存储保持现状。见 TB-BROWSE-001（`docs/任务包接入/archive/2026-11-09-任务排序筛选与登记边界/README.md`）与 TB-DOCGOV-001（`docs/文档治理/archive/2026-11-09-首次模块登记与审查范围诊断/README.md`）。

| 位置 | 职责 | 安装或启用方式与状态 |
| --- | --- | --- |
| 根目录 | 共享开发工具、Git hook、workspace 登记和批量命令 | 仅用于源码开发，`private: true`，不发布产品包 |
| `packages/taskbar-cli/` | 本地读取、CLI/TUI、内置回环 HTTP 服务/页面及同步适配 | 已有本地 CLI、Web 和 TUI，Web 可编辑优先级；已接入飞书手动同步及结果查询，真实资源验收待进行；npm 名称未定 |
| `packages/taskbar-hub/` | 集中协调、查询 API 和渠道入口 | 规划，可独立部署；尚未创建 |
| `packages/taskbar-dsh/` | DSH 原生任务阅读、Hook 工作区管理 | 独立 Bundle；通过 DSH Host 调用可选 CLI，Hook 管理不依赖 TaskBar 安装 |
| `packages/taskbar-host/` | 设备接入、Runtime 适配与执行交接 | 规划，可按设备安装；尚未创建 |
| `plugins/taskbar/` | 任务包和后续同步 skill | 独立按需启用；不作为 CLI 的运行前提 |

当前可以单独使用 CLI、单独启用任务包 skill，或同时使用两者。后续中枢、设备程序和 CLI 按明确配置连接，未选用的模块不成为其他模块基础功能的安装前提；需要远端服务的功能在各模块文档中说明。安装开发依赖不会自动启动服务、启用 skill 或注册定时任务；统一启动多个运行组件的入口将在相应组件实施后提供。

根工具不依赖任何业务组件的 `node_modules`。Node.js 组件共用根 `package-lock.json`，各自声明依赖，按需单独构建和打包；非 Node.js 组件采用自身工具链，按需纳入根入口。实际出现共享代码需求后再提取共享包。

工具分层参考 [Changesets 的私有根包与公共脚本](https://github.com/changesets/changesets/blob/main/package.json) 和 [commitlint 的根级工具配置](https://github.com/conventional-changelog/commitlint/blob/master/package.json)。本项目沿用 npm，通过其原生 workspaces 实现组件登记、统一安装和按模块执行。

## 源码开发

需要 Node.js >=24.9.0、npm >=11。从仓库根安装共享工具和全部已登记的 Node.js 组件，并执行批量检查：

```powershell
npm ci
npm run hooks:install
npm run build
npm run typecheck
npm run lint
npm run format:check
npm test
```

只开发一个组件时，可选择安装和检查该 workspace；`--include-workspace-root` 同时安装根提交检查工具：

```powershell
npm ci --workspace packages/taskbar-cli --include-workspace-root
npm run build --workspace packages/taskbar-cli
npm test --workspace packages/taskbar-cli
```

只维护文档或 skill 物料时，可仅安装根工具：`npm ci --workspaces=false`。所有安装方式均使用根锁文件；在组件目录仍可运行其 `npm run build` 等脚本。当前根批量命令汇总 CLI 与 DSH Bundle，后续新增 Node.js 组件时显式加入根 `workspaces`。

CLI 的独立打包方式为 `npm pack --workspace packages/taskbar-cli`；包内保留其 `files` 声明的产物与必要包元数据，安装时按自身声明获取运行依赖。得到 tarball 后可用 `npm install -g <tarball 路径>` 独立安装，不要求 clone 本仓库或安装根开发工具。

DSH 接入单独使用 `npm pack --workspace packages/taskbar-dsh`，安装与兼容性见 [DSH Bundle 说明](packages/taskbar-dsh/README.md)。它复用 TaskBar 的 `projects`、`show`、`read` 查询，不启动 TaskBar Web；Hook 仍由任务包 skill 处理。

### 开发命令

开发时无需先手动构建、再分别开两个终端。根命令转发到 CLI workspace：

```powershell
npm run dev          # API（仅 JSON）+ Vite 热更新；页面只由 Vite 提供
npm run dev:cli -- list --json --config .taskbar/config.json
npm run dev:api      # 只启动后端（含构建页面）+ 增量编译，用于检查打包页面
npm run dev:web      # 只启动 Vite 前端（需另有 API 在 4317）
```

`dev` 使用仓库根 `.taskbar/config.json` 作为开发配置（已登记本仓库，且被 Git 忽略、不进入版本库）；该文件不存在时回退 `packages/taskbar-cli/examples/config.json` 占位示例，此时飞书目的地关闭、只可只读浏览。首次使用把示例复制到 `.taskbar/config.json` 再填本机路径与飞书目的地。`dev` 先按需首次构建（仅 tsc 与 openapi 契约，不打包前端），再并行运行后端编译、API 与 Vite；API 以 `--no-static` 启动，只应答 JSON 接口，页面与热更新全部由 Vite 提供。改后端 TS 自动重编译并重启 API，改前端实时热更新，只监听回环地址，Ctrl+C 全部退出。可用 `TASKBAR_CONFIG` 指定其他配置，`TASKBAR_DEV_API_PORT` / `TASKBAR_DEV_WEB_PORT` 调整端口；`--no-open` 不自动打开浏览器（workspace 内 `npm run dev -- --no-open`）。`dev:api` 保留构建页面，用于检查打包后的控制台；`dev:cli` 每次先编译后端再运行命令，参数用 `--` 透传，适合临时验证单个命令。细节见 [CLI 说明](packages/taskbar-cli/README.md#开发与调用)。

## 可选 skill

任务包 skill 的唯一源码位于 `plugins/taskbar/skills/documentation-governance/`，以引入时采用的 Warehousing 版本为基础，已补充 [TaskBar 分类与任务包联动](plugins/taskbar/skills/documentation-governance/references/taskbar-integration.md)：手动和 Agent 使用相同登记入口，建包、分类调整和任务移动时维护索引与稳定身份。它是可选能力；TaskBar CLI 读取既有任务包不依赖 skill 安装。`plugins/taskbar/` 已包含最小插件清单，尚未安装、注册 marketplace 或发布。

需要在本仓库使用 skill 时，通过 PowerShell 7 手动创建对应入口；命令从仓库根运行：

```powershell
pwsh -File scripts/set-documentation-skill.ps1 -Harness codex
pwsh -File scripts/set-documentation-skill.ps1 -Harness claude-code
pwsh -File scripts/set-documentation-skill.ps1 -Harness workbuddy
```

按所用 Agent 选择一条即可。脚本在 Windows 上创建目录 Junction，在其他系统创建符号链接；重复执行保留现有正确链接，遇到普通目录或其他目标会报错。链接位于 `.agents/skills/`、`.claude/skills/` 或 `.workbuddy/skills/`，作为本地产物被 Git 忽略，新 checkout 默认不启用。追加 `-Disable` 可移除对应链接，保留 skill 源码：

```powershell
pwsh -File scripts/set-documentation-skill.ps1 -Harness codex -Disable
```

重新加载或重启对应 Agent 后使用。若已通过插件安装同一 skill，不再创建本地入口。链接操作不安装 Hook、不配置 reviewer，也不改用户全局设置。

多 Harness 的 Hook 配置生成、Pi/DSH/OpenCode/Cline 扩展及部分支持边界见 [Hook 入口与验收状态](plugins/taskbar/skills/documentation-governance/hooks/README.md)。默认不启用，真实客户端与 reviewer 验收按端记录；安装器的 `all` 仍只表示 Codex 和 Claude Code。

Hook 使用 skill 自带的只读工作区检测，默认限定安装时选定的工作区；显式全局模式逐会话检测，项目/端禁用优先。TaskBar 不作为任务包识别或本地操作的前置条件。任务检索依次使用 TaskBar、`docgov search`、限域文件工具；准确路径直接读取。

设计物料与正式任务包位于独立 `docs` 仓库，任务包按 `docs/<模块>/active/YYYY-MM-DD-任务概要/` 建立，模块包括项目初始化、任务包接入、同步备份、飞书看板、定时同步。任务当前保持 active，实施结果写入对应 verification；本轮未启动生命周期审查或归档。

在仓库根运行：

```powershell
npm ci --workspace packages/taskbar-cli --include-workspace-root
npm run build --workspace packages/taskbar-cli
node packages/taskbar-cli/dist/cli.js tasks list --config .taskbar/config.json
node packages/taskbar-cli/dist/cli.js sync --dry-run --config .taskbar/config.json --json
```

这里的 `.taskbar/config.json` 是本机开发配置，未纳入版本库；缺失时从 `packages/taskbar-cli/examples/config.json` 复制后再填值。示例仅登记本项目，不会自动扩展到其他项目，且只含占位值（`replace_*`、`fld_*`，飞书目的地关闭），不能直接用于正式同步。`sync --dry-run` 只在存在必要材料缺口（内嵌图片、二进制附件）时返回退出码 1；代码、配置、日志与普通文档引用只作提示，不改变退出码。实际备份/推送、飞书正式资源与定时运行仍待验收；目标仓库、Base、账号和自动操作范围尚未最终确定。

## Git 提交规范

提交信息采用 Conventional Commits，格式为 `<type>[(scope)][!]: <English description>`。简述使用英文，正文可使用中文；简述应准确说明改动，避免 `update code` 等空泛表述。

| 类型 | 用途 |
| --- | --- |
| `feat` | 新增功能 |
| `fix` | 修复错误 |
| `docs` | 仅修改文档 |
| `refactor` | 重构代码，不增加功能或修复错误 |
| `perf` | 性能优化 |
| `test` | 添加或修改测试 |
| `style` | 不改变代码含义的格式调整 |
| `build` | 构建系统、依赖调整 |
| `ci` | 持续集成配置 |
| `chore` | 其他维护工作 |
| `revert` | 撤销之前的提交 |

`scope` 可选，使用实际模块名；不兼容变更使用 `!`，并在正文说明影响和迁移方式。界面效果修改按目的选择 `feat` 或 `fix`，不归入代码格式类型 `style`。

```text
feat(cli): support explicit config paths
fix(sync): prevent duplicate board records
docs: clarify local development setup
```

在仓库根安装开发依赖并启用本仓库的提交检查；每个新 checkout 均需执行：

```powershell
npm ci --workspaces=false
npm run hooks:install
```

`.githooks/commit-msg` 使用根开发依赖中的 `commitlint` 和根 `commitlint.config.mjs` 检查提交格式、类型与长度，失败时阻止提交；无需安装任何业务组件。若已通过 `npm ci` 安装全部依赖，无需再单独安装根工具。`hooks:install` 只设置当前仓库的 `core.hooksPath`。检查不会自动安装依赖；英文表达及类型是否准确仍需提交者结合实际改动核对。可在仓库根手动检查：

```powershell
'feat(cli): support explicit config paths' | npm run commitlint
```

Agent 仅在用户明确要求时提交，提交前核对暂存区，不得跳过 hook；提交授权不包含推送或发布。
