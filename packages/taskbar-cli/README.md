# TaskBar CLI

当前版本 0.3.0：支持项目初始化登记、分类登记、按目录归属或项目/模块菜单浏览任务，以及首期 P1 的任务发现、SQLite 身份映射、字段和材料预览。运行需要 Node.js >=24.9.0；使用内置 `node:sqlite`，部分 Node.js 版本会输出实验性提示。实际备份、飞书发布、状态查询、取回和定时执行尚未实现。

## 首次使用与登记

本地 Web 的规划见 [TB-ARCH-001](../../docs/任务包接入/active/2026-11-08-本地看板与同步架构收敛/README.md)：页面独立组织，HTTP 服务和 CLI 共用本组件业务层，拟以 `taskbar web` 按需启动、只监听 `127.0.0.1`。当前 0.3.0 尚无该命令。

在需要接入的项目目录运行：

```powershell
taskbar init
taskbar list
```

`init` 默认登记当前目录，不向上寻找 Git 根；项目可以包含多个仓库和客户分支，也可以没有 Git 或任务文档。默认项目 ID 为目录名的小写形式，文档根为 `docs`。配置缺失时自动创建 `~/.taskbar/config.json`，新配置的 SQLite 放在配置旁的 `state.sqlite`。已有配置中的路径、材料和范围选择保持原值。

也可从其他目录显式登记，或指定项目 ID、文档根和配置文件：

```powershell
taskbar init D:\Warehousing --project warehousing
taskbar init . --project my-project --docs-root documents --config C:\TaskBar\config.json
```

命令中的项目路径相对当前目录解析；保存的新项目根是绝对路径。配置文件内原有相对路径仍相对配置文件解析。重复执行复用相同目录的原 ID 与配置，并再次发现任务；不同目录使用同一 ID 时要求通过 `--project` 选其他 ID，不覆盖登记。对已登记目录传入不同 ID 或文档根会报错，避免另建重复项目或改变任务身份。

登记后扫描已选范围中的现有任务，沿用原 ID、状态与 SQLite 映射。单包错误和重复 ID 返回退出码 1，同时保留健康任务的结果；项目登记已经保存。空项目可先登记，`init` 和列表显示暂无任务，不创建 `docs` 或空任务模板；同步预览仍报告文档根缺失。新任务、正文、分类决策和生命周期由 Agent 使用对应 skill 维护。

`taskbar list` 在已登记项目及其子目录选择最具体的匹配根，直接按模块分类列出所属项目的任务；即使当前位于某个模块子目录，默认范围仍是所属项目。同一目录历史上登记了多个 ID 时要求用 `--project` 明确选择。

在未登记路径运行时，先显示所有已登记项目（ID 与路径），输入编号选择项目后，再显示模块分类、用途说明和任务数；选择模块或“全部任务”后输出任务列表。输入 `q`、空行或 Ctrl+C 退出。即使只有一个项目，也先展示项目入口。查看项目列表时不扫描任务或打开 SQLite；选择项目后才读取其已配置范围并更新本机索引。

```powershell
# 从任意路径直接看某个项目的分类菜单
taskbar list --project warehousing --modules
# 按原模块目录筛选，展示名称可与目录名不同
taskbar list --project warehousing --module 基础版
taskbar list --project warehousing --unclassified
# 指定项目全部任务，或显式汇总所有项目任务
taskbar list --project warehousing
taskbar list --all
```

分类菜单复用 `moduleDefinitions`，包括已登记但没有任务的分类；未登记分类的任务进入“未分类”，原目录名仍可见。`--module` 使用目录名，支持查询已有未分类任务所在目录；不更改配置中的 `modules`/`tasks` 范围。解析错误与重复 ID 仍在项目已选范围内报告，不因列表筛选隐藏。

`--json` 或输入/输出不是交互终端时不等待选择。项目外的 `list --json` 返回 `mode: "projects"` 和 `projects`；用 `--project <id> --modules --json` 获取 `mode: "modules"`、分类目录/名称/说明/任务数，未分类入口的 `directory` 为 `null`。随后用 `--project <id> --module <目录> --json` 或 `--unclassified` 获取任务。非交互文本输出提供相同的后续命令，并保留显式 `--config`。

`--modules`、`--module`、`--unclassified` 互斥且仅用于 `list`，不能与 `--all` 同用；`--modules` 不与 `--task` 同用。在项目外直接按任务/模块筛选时须指定项目。原有 `taskbar tasks list` 和 `sync --dry-run` 保持全部已配置项目范围。原先依赖项目外 `list` 汇总任务的脚本请改为 `list --all` 或 `tasks list`；显式 `--project ... --json` 的任务结果格式不变。

## Agent 维护分类

模块是项目定义的分类，可以按客户定制、共性功能、业务领域、前端/后端等组织。以 Warehousing 为例，客户定制项目各设模块，`基础版` 处理共性问题。Agent 读取项目约定和 `docs/README.md` 后决定分类、维护任务目录，再调用：

```powershell
taskbar modules set 基础版 --name 基础版 --description "客户共性问题" --project warehousing
taskbar modules set 上海飞云 --description "客户定制项目" --project warehousing
```

`modules set` 写入本机项目配置的 `moduleDefinitions`，键为 `docsRoot` 下模块目录名，值为分类名称和可选说明。重复调用更新指定分类，省略名称/说明时保留原值。它不创建或移动目录，不改变 `modules`/`tasks` 扫描范围，也不安装 skill。可在对应项目目录省略 `--project`，在项目外必须指定。

`moduleDefinitions` 只决定分类显示；未登记分类的任务仍被读取，`classification` 为 `null`，文本显示“未分类”，原目录名仍在 `module` 中。`init` 不把任意文件夹自动解释为分类，不依赖模型执行扫描。历史资料按原样读取，新分类由 Agent 按项目实际需求登记。

## 开发与调用

从仓库根安装本组件及共享开发工具；各 workspace 共用根 `package-lock.json`，本组件不单独维护锁文件：

```powershell
npm ci --workspace packages/taskbar-cli --include-workspace-root
```

安装后在本组件目录执行：

```powershell
npm run build
npm run typecheck
npm run lint
npm run format:check
npm test
```

也可在仓库根用 `npm run build --workspace packages/taskbar-cli`、`npm test --workspace packages/taskbar-cli` 选择本组件；根 `npm ci` 和批量检查命令覆盖全部已登记组件。Git hook 与 commitlint 由仓库根维护，不属于 CLI 的开发或运行依赖。

从仓库根验证 TaskBar 自己的任务包：

```powershell
node packages/taskbar-cli/dist/cli.js tasks list --config packages/taskbar-cli/examples/config.json
node packages/taskbar-cli/dist/cli.js sync --dry-run --config packages/taskbar-cli/examples/config.json --json
```

示例中的相对路径针对本仓库源码位置，复制到用户目录后需要修改。示例只选择三个公共材料；其他任务包及设计稿的引用会按实际情况报告为未选入或缺失，不自动扩展来源。list 的状态库放在仓库 `.taskbar/`，已被 Git 忽略；dry-run 不创建它。

包名暂为 `taskbar-cli-local`，`private: true`，尚未发布 npm；命令名固定 `taskbar`。在组件目录执行 `npm pack`，或在根执行 `npm pack --workspace packages/taskbar-cli`，会先编译，仅打包 dist、包说明和无凭据的配置示例。安装该 tarball 后可在任意目录调用 `taskbar`，不依赖源码 checkout、根开发工具、其他组件或 Python。发布前另行确定 npm 名称并完成相应发布准备。

## 配置

默认读取 `~/.taskbar/config.json`，`--config` 覆盖默认位置。所有相对路径相对于配置文件所在目录；不会随终端工作目录变化。下面是用户配置结构示例，路径需要按实际位置填写：

```json
{
  "statePath": "state.sqlite",
  "projects": [
    {
      "id": "my-project",
      "root": "../projects/my-project",
      "docsRoot": "docs",
      "modules": ["任务包接入"],
      "moduleDefinitions": {
        "任务包接入": { "name": "任务包接入", "description": "按功能范围分类" }
      },
      "materials": ["docs/reference/接口.md"],
      "taskIdMappings": {
        "任务包接入/active/改名后的目录": "原有任务ID"
      }
    }
  ]
}
```

- `id`、`root` 必填，项目 ID 唯一；`docsRoot` 默认 `docs`。
- `modules` 可省略，表示已登记文档根下全部模块；空数组表示不选模块。
- `moduleDefinitions` 为明确登记的分类及说明，与 `modules` 筛选独立；不填写时任务显示为未分类，仍保留原模块目录。名称变更不改变任务 ID。
- `tasks` 可选，列出选定任务 ID；空数组表示不选任务。`--project`、`--task` 进一步收窄配置范围。重复 ID 在已选模块内检查，不通过 `--task` 隐藏冲突。
- `materials` 为项目根下显式选择的文件或目录，递归纳入；任务包内文件默认纳入。Markdown 链接（含图片、引用式链接和编码路径）中的本地依赖未选入、缺失、越界或为符号链接时，会列出原因。不会跟随链接自动扩展到其他项目。
- `taskIdMappings` 的键相对于 docsRoot，格式为 `模块/active|archive/任务目录`；值为需要接续的 ID。不能覆盖 README 已有的不同 ID。
- `statePath` 默认 `~/.taskbar/state.sqlite`，不得放在源文档根内；它属于机器数据，不随 npm 包升级覆盖。
- 只接受当前支持的配置字段，拼错选定范围时直接报错。备份与飞书配置留待对应实现，不在 P1 接受无效的目的地配置。
- `projects: []` 为尚未登记项目的有效空配置。无参数调用显示帮助，缺配置的查询提示运行 `taskbar init`，不会隐式注册当前目录。

## 身份、状态与材料

任务身份为 `(project_id, task_id)`。README 中合法 `task_id` 优先；旧包沿用 docgov 的 `模块名-目录名`，不将 active/archive 纳入 ID。`tasks list` 写入本机映射，显式改名映射保存后可删除该配置项；改标题或正常归档不产生新身份。目录改名与跨模块移动须显式映射，不按标题猜测。

优先读取合法 frontmatter 状态；旧包只按 docgov 明确的正文状态词映射。非法 frontmatter 状态保留原值并显示“待确认”，不以正文或 archive 位置冒充确认。原位置单独展示，源文件不被改写。

`sync --dry-run` 输出文件相对路径、拟发布字段、缺失材料和未配置的目的地。`completeSelection` 仅表示选定材料及可识别的 Markdown 本地链接没有已知缺口，不表示已备份；不会解析 Word/PDF 内部链接、源码 import 或 Markdown HTML 标签。缓存、构建输出、SQLite、日志、`.env`、`*.local.json` 明确排除；选定范围不应包含其他形式的凭据文件。

重复 ID 的所有候选均标记不可发布，不保存其新映射；其他正常任务仍返回。单包语法错误按包报告，不把整体结果写成成功。

## 输出与退出码

`--json` 输出一份 JSON 到 stdout，错误信息不混入成功记录。Node.js 的运行时提示位于 stderr。

| 退出码 | 含义                                                                  |
| ------ | --------------------------------------------------------------------- |
| 0      | 成功列出或生成预览；不表示远端已备份                                  |
| 1      | 部分任务解析/身份冲突/选定材料依赖缺口，JSON 仍包含可读任务及具体错误 |
| 2      | 参数、配置、数据库错误，或命令尚未实现                                |

`sync` 缺少 `--dry-run` 时会明确拒绝。P2～P4 的实施要求见仓库任务中心；本组件不会调用 docgov 生命周期、修改任务状态或安装计划任务。
