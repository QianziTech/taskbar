# TaskBar

跨项目任务包同步、原始资料备份与可见看板；后续逐步扩展为任务中枢。

当前已进入首期实施。[任务中心](docs/README.md) 汇总 5 个正式任务包、依赖和下一步。项目初始化及 P1 本地只读接入已有实现与验证；首期后续路径是：**本地任务包 → GitHub 等资料备份端 + 飞书多维表格看板**。

CLI 位于 [packages/taskbar-cli](packages/taskbar-cli/README.md)，采用 Node.js >=24.9.0 + TypeScript strict、Prettier 和 ESLint；运行时为编译后的 JavaScript，SQLite 使用 Node.js 内置实现。目前支持 `tasks list` 和 `sync --dry-run`：读取用户配置、发现任务、保存本机身份映射、展示字段和材料缺口。正式 npm 名称尚未确定，开发包 `taskbar-cli-local` 设为 private；已通过本地 tarball 的临时独立全局 prefix 安装验证，未发布或修改用户全局安装。

本工作区使用独立的 TaskBar 源码 Git 仓库，管理程序、开发配置和本项目任务包。`.gitignore` 已排除依赖、构建产物、本地配置、SQLite、日志和资料备份工作目录。跨项目任务原件后续保存在独立资料备份仓库；源码提交/推送、npm 发布及资料备份分别管理。

仓库按多组件组织：首期 CLI 工程已建立；后续中枢和设备接入程序按实际实施放入独立组件目录。仓库根保留总体文档和规范，skill 源码放在 `plugins/`；具体设计对应关系见架构方案第 11 节。

- [整体架构与实施阶段 v0.4](docs/整体架构与实施阶段_v0.4.md)：当前范围、模块分工、数据流、实施顺序与验收。
- [任务中心](docs/README.md)：正式任务入口、进展、设计要素去向。
- [工作区约定](AGENTS.MD)：本项目边界与开发方式。
- [可选的任务包 skill](plugins/taskbar/skills/documentation-governance/SKILL.md)：沿用现有模板与生命周期。
- [任务包格式与 skill 接入约定 v0.1](docs/任务包格式与skill接入约定_v0.1.md)：格式讨论与兼容背景。
- [任务同步与多处存档设计 v0.3](docs/任务同步与多处存档设计_v0.3.md)：双向协作与多目的地的扩展设计。
- [模块划分与现有能力复用 v0.2](docs/模块划分与现有能力复用_v0.2.md)、[任务中枢与多端执行设计 v0.2](docs/任务中枢与多端执行设计_v0.2.md)：后续中枢与执行接入参考。

任务包 skill 的唯一源码位于 `plugins/taskbar/skills/documentation-governance/`，沿用引入时采用的 Warehousing 版本。它是可选能力；TaskBar CLI 读取既有任务包不依赖 skill 安装。`plugins/taskbar/` 已包含最小插件清单，尚未安装、注册 marketplace 或发布。

需要在本仓库使用 skill 时，通过 PowerShell 7 手动创建对应入口；命令从仓库根运行：

```powershell
pwsh -File scripts/set-documentation-skill.ps1 -Harness codex
pwsh -File scripts/set-documentation-skill.ps1 -Harness claude-code
```

按所用 Agent 选择一条即可。脚本在 Windows 上创建目录 Junction，在其他系统创建符号链接；重复执行保留现有正确链接，遇到普通目录或其他目标会报错。链接位于 `.agents/skills/` 或 `.claude/skills/`，作为本地产物被 Git 忽略，新 checkout 默认不启用。追加 `-Disable` 可移除对应链接，保留 skill 源码：

```powershell
pwsh -File scripts/set-documentation-skill.ps1 -Harness codex -Disable
```

重新加载或重启对应 Agent 后使用。若已通过插件安装同一 skill，不再创建本地入口。链接操作不安装 Hook、不配置 reviewer，也不改用户全局设置。

现有初步设计物料保留原位。正式任务包已按 `docs/<模块>/active/YYYY-MM-DD-任务概要/` 建立，模块包括项目初始化、任务包接入、同步备份、飞书看板、定时同步。任务当前保持 active，实施结果写入对应 verification；本轮未启动生命周期审查或归档。

在仓库根运行：

```powershell
npm --prefix packages/taskbar-cli ci
npm --prefix packages/taskbar-cli run build
node packages/taskbar-cli/dist/cli.js tasks list --config packages/taskbar-cli/examples/config.json
node packages/taskbar-cli/dist/cli.js sync --dry-run --config packages/taskbar-cli/examples/config.json --json
```

示例仅登记本项目；预览遇到未选入的关联材料会返回退出码 1 和具体路径，不会自动扩展到其他项目。实际备份/推送、飞书客户端、新同步 skill 与定时运行仍待对应任务实施；目标仓库、Base、账号和自动操作范围尚未选定。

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
npm --prefix packages/taskbar-cli ci
git config --local core.hooksPath .githooks
```

`.githooks/commit-msg` 使用已安装的 `commitlint` 和 `packages/taskbar-cli/commitlint.config.mjs` 检查提交格式、类型与长度，失败时阻止提交。检查不会自动安装依赖；英文表达及类型是否准确仍需提交者结合实际改动核对。可在仓库根手动检查：

```powershell
'feat(cli): support explicit config paths' | npm --prefix packages/taskbar-cli run commitlint
```

Agent 仅在用户明确要求时提交，提交前核对暂存区，不得跳过 hook；提交授权不包含推送或发布。
