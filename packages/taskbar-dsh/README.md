# TaskBar for DeepSeek Harness

独立安装的 DSH Bundle。侧栏 `TaskBar` 提供任务只读查询与当前 profile 的 Hook 工作区管理。各版本使用同一个看板包，独立 Hook 可配套安装。

| DSH 版本                                    | 兼容范围                                               |
| ------------------------------------------- | ------------------------------------------------------ |
| `0.2.2-rc.5`、`0.2.3-alpha.3`               | 保留已有支持                                           |
| `0.3.0-rc.2`、`0.3.0-rc.5`、`0.4.0-alpha.1` | 预发布版，按宿主要求选择 Node，验证使用 Node `24.22.3` |
| `0.3.1`、`0.4.0`                            | 目标版本已列入安装范围，待正式版发布后复验             |

## 功能与边界

- 项目、模块、状态及名称/ID 筛选，默认隐藏归档。每页 10 项，按 P0、P1、P2、P3、未定级排序，同级按更新时间倒序。翻页保留当前材料和阅读位置。
- Markdown 相对链接可打开同一项目下已登记的任务目录、README 和目标任务清单中的材料。带章节锚点时定位对应标题，点击“返回上一处”可回到原文。阅读区显示任务 ID，同包材料使用短路径，包外材料明确标记。
- 读取诊断、材料缺口与普通引用默认仅显示数量，点击打开详情弹窗。普通引用仍不计入必要材料缺口，不因此扩大选定范围。
- 文本通过 DSH 原生 Markdown 组件阅读，Mermaid 由随包渲染器显示；允许清单中的图片材料和 Markdown 相对图片直接预览。图表失败显示错误和源码，其他二进制材料可本机打开。
- 查询逐次调用 CLI，不启动 TaskBar HTTP 服务，不依赖 CLI 的 `dist/web` 或 `dist/api-docs`。CLI 需要本仓库新增的 `projects`、`show`、`read` 命令；旧版会显示具体错误。查询可能更新 TaskBar 的本机 SQLite 索引，不修改任务正文和正式状态。
- Hook 工作区读取当前 profile 中 `taskbar-docgov-dsh` 的既有条目。新增、编辑文档根、启停、移除及全局模式直接更新这些条目，无第二份名单。重复保存同一目录复用条目。
- 检测调用已安装 skill 的 `docgov detect-workspace`。支持情况、项目/端禁用及配置启用分别显示；TaskBar 未安装或配置不可用不影响检测和 Hook 管理。
- Host 使用 DSH Connection 的已认证、仅 owner 可访问的精确路由，保存复用 DSH profile 文件锁、patch 合成与 Loader 重载。保存和重载结果分别返回，失败不会误报已生效。
- `taskbar-docgov-dsh` Bundle 自身需已安装在同一 profile。新增配置优先选工作区现有 skill；Python 与 `hook_entry.py` 的安装位置由既有条目或安装配置提供。
- 任务所在项目已加入 DSH 工作区、任务未归档/取消/替代、无身份冲突且当前状态可处理时，显示“在本工作区开启任务”。按状态生成提示词并追加到原生新对话草稿，保留现有内容；用户确认发送后才执行，不自动绑定或推进状态。
- 看板按工作区主目录匹配项目根。DSH 0.4 允许多个工作区使用同一主目录，此时先按名称和 ID 选择目标。附加目录不会作为新对话的起始目录。会话入口优先沿用该会话所属工作区。
- 任务包 Hook Bundle 独立提供新对话的“查看工作区任务”和会话 `TaskBar` 标签，不依赖全局 CLI 或本看板 Bundle。它读取既有 DSH 会话绑定与任务包 Markdown；需要同时使用包含 `scripts/dsh_context.py` 的 skill。选中任务只是阅读预览，正式绑定仍由发送消息后的既有 Hook 处理。
- 全局模式会与其他启用的工作区条目重复处理同一会话，因此启用前需停用其他条目。移除 bundle 自带的默认 Hook 条目时还原为空的停用模板；profile 自增条目则删除。

## 构建与安装

Client 源码按职责组织：`src/client.tsx` 只注册 DSH Slot，`client/Panel.tsx` 负责页面切换，`client/tasks/` 维护任务列表与材料阅读，`client/workspaces/` 维护工作区列表及编辑表单，`client/shared/` 复用请求、取消和诊断显示。构建后仍交付 DSH 要求的单个 `dist/client.js` 入口。

`src/dsh-compat.ts` 集中适配两个宿主差异：alpha.3 使用 `parseEntryYaml` 和 `ctx[Context.root]`，rc.5 使用宿主导出的 `entryListSchema` 和 `ctx.root`。配置业务仍只有一条写入路径；新版 `configEditor.insert` 不接受初始 disabled 状态，不能直接覆盖当前“配置与启停一起保存”的契约，因此本轮继续复用两版均提供的锁、合成和 Loader 重载。未遇到受支持接口时明确报错，不启用版本豁免。

React 与 JSX runtime 保持 external，由宿主提供 React 18/19；类型分别在 rc.5 依赖与 alpha.3 + `@types/react` 19.3.2 下验证。同一 tarball 已在两版隔离 Web/profile 完成任务阅读、工作区编辑/检测/启停/移除及无 CLI 场景验证。用户实际 Desktop profile 和模型驱动 Hook 整体验收仍待完成。

从 TaskBar 仓库根执行：

```powershell
npm ci
npm run build --workspace packages/taskbar-dsh
npm run typecheck --workspace packages/taskbar-dsh
npm run lint --workspace packages/taskbar-dsh
npm test --workspace packages/taskbar-dsh
npm pack --workspace packages/taskbar-dsh
```

tarball 内含编译后的 Host、Client 和 patch，不需要用户执行 TypeScript 构建。已有 Hook Bundle 的 profile 可安装：

```powershell
dsh plugin --profile <目标 profile> add --ignore-scripts ./taskbar-dsh-0.2.0.tgz
```

首次使用 Hook 时另安装 `plugins/taskbar/skills/documentation-governance/hooks/dsh` 所生成的包，并按其安装说明配置本机 skill。Desktop 的 profile 由 Electron 管理，遵守其原生安装和重载入口，不用普通 CLI 启动保留的 desktop profile。

默认从全局 npm 安装位置发现 `taskbar` 的 JavaScript 入口。其他安装位置或开发构建，可在所选 profile 覆盖本插件配置：

```yaml
- id: taskbar-panel
  config:
    cliEntry: 'D:/TaskBar/packages/taskbar-cli/dist/cli.js'
    configPath: 'D:/TaskBar/settings/config.json'
    # node: 'C:/Program Files/nodejs/node.exe'
    # python: 'C:/Python312/python.exe'
    # hookScript: 'D:/skills/documentation-governance/scripts/hook_entry.py'
    timeoutMs: 30000
```

不填写 `configPath` 时沿用 CLI 的用户配置。普通界面只编辑工作区、文档根、启用与全局模式，不接受任意命令、Python 脚本或其他插件 ID。进程参数使用数组；面板关闭、请求取消或 Bundle 卸载会取消查询。当前 Host 的 CLI 查询串行执行，避免并行刷新同一 SQLite 索引产生锁冲突。

安装后在侧栏打开 TaskBar；若只管理 Hook，可直接切换到“Hook 工作区”。配置保存后查看逐条运行状态；`宿主已加载` 仅证明该 Hook 实例已加载，实际会话仍受 skill 的工作区关系、禁用声明和任务意图限制，不表示完成验收或授权执行任务。
