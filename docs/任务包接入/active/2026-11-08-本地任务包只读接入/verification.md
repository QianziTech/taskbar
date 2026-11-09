# 验证记录

日期：2026-11-08。实现：packages/taskbar-cli/src；测试：packages/taskbar-cli/tests/cli.test.mjs。

## 命令与结果

在 packages/taskbar-cli 执行 build、typecheck、lint、format:check 全部通过；`npm test` 9 个测试全部通过。

| 验收内容 | 实际测试证据 |
| --- | --- |
| 配置与工作目录无关，dry-run 无写入 | 从临时目录使用显式配置和模拟用户默认配置；对比源文件原字节，确认未创建 SQLite |
| 身份稳定 | 旧包改标题、active → archive 后仍为同一 ID，数据库保持一行；显式目录改名映射持久化后，即使移除配置再归档仍保持身份 |
| ID 规则与冲突 | 已有 ID 不允许被不同配置映射覆盖；两个重复候选均报告且不落库，健康包仍可读取；不同项目相同 ID 分别保存 |
| 状态与单包错误 | archive 下未知状态仍为待确认；非法 state 不以正文完成状态覆盖；重复 YAML 键和未闭合 frontmatter 按包报告 |
| 材料范围 | 包内二进制、带空格图片、引用式 Markdown 链接和显式关联材料被列出；未选入/不存在依赖报告后返回 1，补齐后返回 0 |
| 来源边界 | 模块选择限制发现范围，越界引用和目录 junction 不读取，.env 排除且有说明 |
| 失败结果 | 未实施写入、未知选项、无此项目、无此任务和拼错配置均返回明确非零状态 |

TaskBar 自身试用：list 返回全部 5 个任务，无解析或身份冲突；示例 dry-run 返回 5 个计划，各自列出未选入的交叉引用和未配置的目的地，退出 1。该结果准确表示当前材料选择存在缺口，不表示已备份，也不会自动读取 Warehousing 等其他来源。

## 实现选择与限制

- Node.js 内置 SQLite 只保存本机任务身份、当前路径和展示字段；备份和飞书映射列在相应任务实施时再增加。
- 无 review_base：当前源码仓库尚无首个提交，不猜测历史起点。
- Markdown 本地链接用于依赖提示，不分析 Word/PDF 内部链接、源码 import 或 HTML 标签；相关材料需显式配置。
- 外部来源绝对路径与符号链接不自动读取；跨项目资料接入及实际上传在后续授权范围内处理。
- 本包 P1 实施与验证完成，按工作区要求未自动启动独立审查/归档，保留 active。

## 0.2.0 首次登记与分类接入

日期：2026-11-08（America/Los_Angeles）。范围见 [init 方案](init-plan.md)。上述原 P1 结果保留为历史，本轮在其基础上新增能力。

- `npm test`：15/15 通过，包含原 9 项回归及 6 项初始化/分类/目录选择测试；测试中构建通过。
- 根命令 `npm run typecheck`、`npm run lint`、`npm run format:check` 全部通过；`git diff --check` 无空白错误。
- 初始化覆盖默认 cwd、显式含中文/空格路径、自定义文档根、默认用户配置、非 Git 空目录、重复执行保留原配置、不同目录 ID 冲突、无效配置不覆盖。
- 分类验证覆盖名称与说明登记、分类改名、未分类任务保留、登记与扫描范围互不替代，以及归档后旧 ID 和数据库行数不变；源文件按原字节比较保持不变。
- 查询验证覆盖项目子目录、嵌套项目最具体根、项目外汇总、--all/--project，以及旧 tasks list/sync 范围不变。没有 docs 时 init/list 可为空，sync 返回缺失错误。
- `npm pack --workspace packages/taskbar-cli --pack-destination .` 生成 `taskbar-cli-local-0.2.0.tgz`，11 个分发文件，仅编译产物、包说明、示例配置和 package.json。
- 已按用户授权执行 `npm install --global D:\Programing\TaskBar\taskbar-cli-local-0.2.0.tgz`，`npm list -g taskbar-cli-local --depth=0` 与 `taskbar --version` 均确认 0.2.0；实际入口为 `C:\Program Files\nodejs\taskbar.ps1`。安装前后用户现有 config.json 内容相同。
- 全局入口实测：在临时空项目运行 init，返回 created/0 个任务；写入测试任务、登记“前端”分类后 list 返回 1 个任务及正确分类；重复 init 返回 existing/1 个任务。
- Warehousing 试接入使用独立临时配置：init 读取 `D:\Warehousing` 的 86 个任务、0 个解析错误；从 `D:\Warehousing\docs\基础版` 调用 list 仍返回同一项目的 86 个任务。未登记分类时 classification 均为空，任务没有被隐藏；未修改 Warehousing 源文件或用户已有项目登记范围。

Node.js 24.9.0 的 SQLite 实验性提示及 npm 既有 allow-scripts 配置提示仍会出现，本轮未屏蔽或改全局配置。首次安装验证命令因自动审批检查返回 blocked by policy 而未执行；移除递归清理步骤后的验证通过，临时验证目录保留在 `%TEMP%/taskbar-installed-70bc43d4d33b44b68641356ac9853e13`。本轮没有触发模型审查、归档、远端发布或推送，任务继续 active。

## TaskBar skill 配套说明

2026-11-08 按用户要求补充 documentation-governance 的可选联动：分类依据、手动配置、Agent 接入与建包、名称调整、旧包移动身份映射、只读和失败处理。现有生命周期脚本、Hook 与 reviewer 配置未改。

- TaskBar 源码和 Warehousing `.agents/skills/documentation-governance`、`.claude/skills/documentation-governance` 均通过 skill-creator 的 quick_validate；实际文档引用与 agents/openai.yaml 校验通过。
- 使用已安装 0.2.0 CLI 在隔离目录按说明验证：登记不创建源目录，新旧任务保留原内容和状态，未分类任务可见，旧包改名配合 taskIdMappings 保持原 ID，分类更新不扩大 modules 选择。验证通过；这是文档命令与文件行为验证，未启动另一 Agent 或模型审查。
- 仅同步本次 5 个 skill 文件到 Warehousing 两端，逐文件核对与源一致；Claude 副本原有 scripts/_tmp_input.json 保留。两个目标均不在 Git 仓库内，版本提交在 TaskBar 源码仓库完成。未修改 Warehousing 业务源码、真实任务、用户 TaskBar 配置或全局 skill。

## 0.3.0 项目选择与模块浏览

2026-11-08 接续用户对 list 的反馈，实施 [浏览方案](init-plan.md#030-项目与模块浏览)。

- `npm test`：19/19 通过，含原有回归与项目入口、分类菜单、模块筛选、未分类、空分类、范围限制和冲突报告。测试中构建通过；`npm run typecheck`、`npm run lint`、`npm run format:check`、`git diff --check` 均通过。
- 未登记路径的文本/JSON 调用只返回已登记项目，不扫描损坏任务或创建 SQLite；非交互输出提供继续查询的参数，保留显式 config。项目根、子目录与嵌套根选择、旧 tasks list/sync 范围仍通过回归。
- 分类以登记定义为依据，显示名称可不同于目录；零任务分类保留，未分类任务可查询。筛选不扩大 modules/tasks 配置，重复 ID 与其他模块的解析错误仍报告。测试确认配置与源文件内容不因浏览而改写。
- 真实 Windows 终端：从 `D:\Programing` 运行 list，显示 warehousing/taskbar 两个登记项目；输入无效编号会重新提示，选择 Warehousing 后显示 10 个分类与全部任务入口，选择台湾返回 2 个任务；`q` 可正常退出。
- 打包 `taskbar-cli-local-0.3.0.tgz`，包含 12 个分发文件（新增 dist/browse.js），无新增运行依赖。按此前授权更新 `C:\Program Files\nodejs` 的全局安装；`taskbar --version` 与 `npm list -g taskbar-cli-local --depth=0` 确认 0.3.0，安装前后用户 config.json 内容相同。
- 已安装命令验证：项目外 JSON 返回项目列表；Warehousing 分类列表为 10 类、86 个任务、0 个解析错误；台湾模块为 2 个任务；在 `D:\Warehousing\docs\基础版` 直接 list 仍显示所属项目的 86 个任务。已安装版本的交互流程选择泉州，正确显示 0 个任务。

本轮按已有登记读取 Warehousing，未修改业务源文件、任务包或分类配置；读取任务时按 CLI 原有约定更新本机 SQLite 索引。SQLite 实验性提示与 npm allow-scripts 提示仍存在。完整 TUI/Web、状态筛选等继续保留后续范围，任务包保持 active，不触发生命周期审查或归档。
