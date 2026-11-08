# TaskBar CLI

当前交付首期 P1：本地任务发现、SQLite 身份映射、字段和材料预览。运行需要 Node.js >=24.9.0；使用内置 `node:sqlite`，部分 Node.js 版本会输出实验性提示。实际备份、飞书发布、状态查询、取回和定时执行尚未实现。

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
- `tasks` 可选，列出选定任务 ID；空数组表示不选任务。`--project`、`--task` 进一步收窄配置范围。重复 ID 在已选模块内检查，不通过 `--task` 隐藏冲突。
- `materials` 为项目根下显式选择的文件或目录，递归纳入；任务包内文件默认纳入。Markdown 链接（含图片、引用式链接和编码路径）中的本地依赖未选入、缺失、越界或为符号链接时，会列出原因。不会跟随链接自动扩展到其他项目。
- `taskIdMappings` 的键相对于 docsRoot，格式为 `模块/active|archive/任务目录`；值为需要接续的 ID。不能覆盖 README 已有的不同 ID。
- `statePath` 默认 `~/.taskbar/state.sqlite`，不得放在源文档根内；它属于机器数据，不随 npm 包升级覆盖。
- 只接受当前支持的配置字段，拼错选定范围时直接报错。备份与飞书配置留待对应实现，不在 P1 接受无效的目的地配置。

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
