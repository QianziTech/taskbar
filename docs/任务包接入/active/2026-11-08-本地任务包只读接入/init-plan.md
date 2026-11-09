# 当前目录注册与分类登记方案

日期：2026-11-08。接续 Warehousing 只读试运行反馈；用户授权记录方案、更新对应代码、测试后更新本机已安装的 TaskBar，并提交本次改动。

## 已确认约定

- `taskbar init` 通常注册执行命令的当前目录；可显式提供其他路径，不自动向上改选 Git 根。
- 注册根是任务工作区，可以包含多个项目、代码仓库和客户分支。Warehousing 注册为一个工作区，不自动把每个仓库或 worktree 分拆登记。
- 模块分类由项目需要决定。Warehousing 的 docs 主要按客户定制项目分类，基础版处理客户共性问题；其他项目可以按功能点、前后端或业务领域分类。
- 分类、建包和持续维护通常由 Agent 使用对应任务包 skill 完成。CLI 负责确定性的登记、发现和展示，不自行决定分类语义或生成任务正文。
- 接入已有任务保留其 ID、正文和正式状态；TaskBar 注册不等于 docgov adopt，不补写旧任务 frontmatter。

## 实施范围

| 入口 | 行为 |
| --- | --- |
| `taskbar init [路径]` | 默认登记当前目录，默认文档根 docs，支持 --project、--docs-root、--config、--json；保存配置后发现并索引现有任务 |
| 重复 init | 相同目录沿用原 ID、文档根、材料及选择范围，不重建项目；不同目录同名 ID 明确报错，使用 --project 区分 |
| `taskbar modules set <目录>` | Agent 明确登记或更新分类名称与说明；不创建或移动任务目录 |
| `taskbar list` | 项目内选择最具体的已登记根，项目外汇总，支持 --all 或 --project；保留文本与 JSON 输出 |
| 首次调用 | 无参数给帮助，缺配置提示 init，空配置与空项目显示下一步 |

现有 `tasks list`、`sync --dry-run` 继续读取配置中的全部选定项目，显式 --project/--task 继续收窄；目录感知不改变已有同步范围。未出现 docs 时 init/list 可为空，sync 仍报告文档根缺失；已配置具体模块或任务却缺失时不报空态成功。

配置在本机 `~/.taskbar/config.json` 或显式 --config；新建配置的 statePath 为配置旁 state.sqlite，原有路径值不改写。命令参数中的项目路径相对当前目录解析，登记保存绝对根；配置文件内原有相对路径仍相对配置文件。

`moduleDefinitions` 以模块目录名为键，保存 name 与可选 description；原 `modules` 字段继续只表示扫描范围。登记分类不改变扫描范围。没有分类定义的任务保留可见入口，新增展示字段 `classification: null`，原 `module` 目录与任务身份不变。分类改名不移动文件，不改变 task_id。

例如由 Agent 结合项目约定维护分类：

```powershell
taskbar init D:\Warehousing --project warehousing
taskbar modules set 基础版 --description "客户共性问题" --project warehousing
taskbar modules set 上海飞云 --description "客户定制项目" --project warehousing
```

以上为使用示例；本次安装验证使用隔离临时配置，不修改 Warehousing 原件或用户已有登记范围。单包错误返回 1，并保留已保存的项目登记与健康任务索引；配置或参数错误返回 2，不覆盖有误配置。

## 实现位置与验证

- `config.ts`：复用原校验，增加缺配置提示、配置写入、项目注册、分类登记和目录选择。
- `cli.ts`：新增命令与首次引导，沿用现有发现和 SQLite 存储；`types.ts`/`packages.ts` 增加独立分类字段。
- 继续使用现有 npm workspace、编译、测试与 tarball 分发，不新增运行依赖或服务。
- 验证当前目录/显式目录、非 Git 空项目、重复初始化保留配置、中文路径、ID 冲突、嵌套根选择、分类与筛选分离、归档身份不变、源文件不写入、单包失败与缺配置。
- 工程检查后打包 0.2.0，更新本机现有 `C:\Program Files\nodejs` 下的 taskbar-cli-local，通过实际全局命令验证版本和 init/list/modules set。用户已授权安装与提交，不推送或发布。

## 本次之外

本次只补首次接入及其分类接口。完整交互 TUI/Web、模块和状态筛选、自动同步、任务派发、源引用修复、docgov 生命周期维护增强及 SQLite 警告处理继续保留为原反馈中的后续工作。现有 skill 规则与安装方式保持不变，原任务包保持 active；详细结果写入 verification。

## 0.3.0 项目与模块浏览

用户接续明确：未登记路径的 `taskbar list` 先显示所有已登记项目，选择项目后再根据模块分类调取任务；已登记项目及其子路径默认显示归属项目的任务。以上 0.2.0 的“项目外汇总”由本节替代，显式 `--all` 和旧 `tasks list` 仍保留汇总行为。

- 普通终端使用两级编号菜单：项目 → 模块分类/全部任务 → 任务列表。复用现有配置与发现逻辑，使用 Node.js readline，不增加运行依赖或常驻服务。
- 项目内及子目录直接按分类分组列任务，选择最具体的登记根；`--modules` 可进入分类菜单，`--module <目录>`、`--unclassified` 可直接筛选。无需把 Warehousing 内的业务仓库或客户分支拆为独立项目。
- JSON 与非交互终端不提问。项目列表返回 mode=projects，分类列表返回 mode=modules；显式选择项目/模块后沿用原任务 JSON。原依赖项目外 list 汇总的脚本应改用 list --all 或 tasks list。
- 模块使用 moduleDefinitions，保留配置允许的空分类；未登记分类的任务保持可见。原 modules/tasks 扫描选择不变；分类名称不同于目录名时两者均展示，筛选参数使用目录名。
- 项目列表只读登记；选择项目后读取该项目原已选范围并保存索引，筛选不隐藏其中的解析/身份冲突错误。源文件与配置不改写。
- 验证未登记路径、已登记根与子目录、嵌套项目、非交互与 JSON、未分类、空分类、原范围与身份兼容，并用 Warehousing 实际分类走通终端选择。验证后按此前授权更新本机 CLI 并提交，不发布或推送。
