# TaskBar

跨项目任务包同步、原始资料备份与可见看板；后续逐步扩展为任务中枢。当前阶段、实施顺序、阶段历史和任务入口以独立 `docs` 仓库（本工作区挂载于 `docs/`，不进入本仓库版本控制）中的 `docs/整体架构与实施阶段_v0.4.md`、`docs/README.md` 及各模块 README 为准。

本工作区是独立的 TaskBar 源码 Git 仓库；`.gitignore` 已排除依赖、构建产物、本地配置、SQLite、日志和资料备份工作目录，并整体忽略 `docs/`。源码提交/推送、`docs` 仓库维护、npm 发布及资料备份分别管理。项目边界与开发约定见 [AGENTS.MD](AGENTS.MD)，任务包与设计材料入口：

- [工作区约定](AGENTS.MD)：仓库边界、组件与实现约定、验证入口和提交规范。
- [任务中心](docs/README.md)：正式任务入口、进展、设计要素去向；`docs/整体架构与实施阶段_v0.4.md` 记录当前范围、模块分工、数据流、实施顺序与验收。
- [可选的任务包 skill](plugins/taskbar/skills/documentation-governance/SKILL.md)：沿用现有模板与生命周期，按需通过 `scripts/set-documentation-skill.ps1` 启用。
- 设计背景：`docs/任务包格式与skill接入约定_v0.1.md`、`docs/任务同步与多处存档设计_v0.3.md`、`docs/模块划分与现有能力复用_v0.2.md`、`docs/任务中枢与多端执行设计_v0.2.md`。

## 组件与组合方式

| 位置 | 职责 | 安装或启用方式与状态 |
| --- | --- | --- |
| 根目录 | 共享开发工具、Git hook、workspace 登记和批量命令 | 仅用于源码开发，`private: true`，不发布产品包 |
| `packages/taskbar-cli/` | 本地读取、CLI/TUI、内置回环 HTTP 服务/页面及同步适配 | 独立 CLI 包；已有本地读取与 Web/TUI、飞书手动同步与结果；Git 资料备份/取回与定时同步按后续任务包推进；npm 名称未定 |
| `packages/taskbar-dsh/` | DSH 原生任务阅读、Hook 工作区管理 | 独立 Bundle；通过 DSH Host 调用可选 CLI，Hook 管理不依赖 TaskBar 安装 |
| `packages/taskbar-hub/` | 集中协调、查询 API 和渠道入口 | 规划，可独立部署；尚未创建 |
| `packages/taskbar-host/` | 设备接入、Runtime 适配与执行交接 | 规划，可按设备安装；尚未创建 |
| `plugins/taskbar/` | 任务包和后续同步 skill | 独立按需启用；不作为 CLI 的运行前提 |

各组件可独立安装，也可按用户选择组合使用；未选用的模块不成为其他模块基础功能的安装前提，需要远端服务的功能在各模块文档中说明。安装开发依赖不会自动启动服务、启用 skill 或注册定时任务；组合启动入口在实际存在多个可运行组件并实施相应任务后提供。

仓库采用 monorepo + npm workspaces：根目录是私有的仓库管理包，维护共享工具、统一锁文件和批量命令；根工具不依赖任何业务组件的 `node_modules`。Node.js 组件共用根 `package-lock.json`，各自声明依赖，按需单独构建和打包；非 Node.js 组件采用自身工具链，按需纳入根入口。各组件职责与边界细节见 [AGENTS.MD](AGENTS.MD)。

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

按改动组件选择 workspace 验证入口；只开发一个组件时可只安装该 workspace，并加 `--include-workspace-root` 同时安装根提交检查工具：

```powershell
npm ci --workspace packages/taskbar-cli --include-workspace-root
npm run build --workspace packages/taskbar-cli
npm test --workspace packages/taskbar-cli

npm run build --workspace packages/taskbar-dsh
npm test --workspace packages/taskbar-dsh

python -m pytest plugins/taskbar/skills/documentation-governance/tests -q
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

任务包 Git 治理（独立正式 checkout、文档分支、阶段收尾、合入与发布）见 [任务包 Git 治理](plugins/taskbar/skills/documentation-governance/references/git-governance.md)，默认不会自动创建远端或执行飞书同步。

各任务包的阶段状态、实施结果与归档记录以 `docs/<模块>/` 下的任务包和模块 README 为准。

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
