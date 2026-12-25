# TaskBar CLI

DSH 等非交互消费方可以使用 `taskbar projects --json` 枚举项目、`taskbar show <任务 ID> --project <项目> --json` 读取详情与材料清单，以及 `taskbar read <清单内相对路径> --project <项目> --task <任务 ID> --json` 读取 UTF-8 文本。所有命令支持 `--config`，与当前目录无关；`read` 不加 `--json` 输出原文，`--open` 经同一材料路径校验后在本机打开。图片可使用 `read ... --image --json`，返回 PNG/JPEG/GIF/WebP/AVIF/SVG/BMP 的 `dataUrl`，同样要求属于当前任务允许清单；不能与 `--open` 同用。必要材料缺口保留已有结果并退出 1，参数、身份冲突、越界与非文本读取退出 2。源正文和正式状态不变，详情仍沿用本机索引刷新规则。

启用独立正式文档根时，使用 `docgov --docs-root <正式 checkout> git-configure --source <源码 checkout>`（`--docs-root` 为 docgov 全局选项，放在子命令前）。TaskBar 读取该源码仓本地 `docgov.docsRoot` / `docgov.docsBranch`，所有源码 worktree 共用；未配置时保留原 `root + docsRoot`。任务及材料仍返回原逻辑路径，正文、附件、优先级写回和同步输入统一从正式根解析。正式根缺失或分支不符时报错，不自动切回旧副本。

当前本地试用版本为 0.6.0，支持最近活动排序、优先级编辑和 Web 组合筛选；包含 Web、TUI、OpenAPI/Swagger 和材料诊断区分，支持项目初始化登记、分类登记、任务发现、SQLite 身份映射和材料预览。运行需要 Node.js >=24.9.0；使用内置 `node:sqlite`，部分 Node.js 版本会输出实验性提示。开发分支已接入飞书逐文件发布、连接配置与 check、同步执行和结果查询；2026-11-18 的历史提交记录打通字段、附件与文件入口，当时正文缺转换权限；当前账号权限与阅读效果待实测，清单见 [接入配置指南 §2.1](../../docs/飞书看板/SOP/飞书接入配置指南.md#21-权限清单)。2026-12-08 起 Git 备份与取回接入存档仓：提交任务包受管路径并推送，`restore` 按版本取回到新目录；定时执行仍属下一阶段；覆盖上传与查看者阅读尚未验收。

> 文中的 `docs/` 路径（如 `../../docs/...`）指向独立的任务包与设计材料仓库，在 TaskBar 工作区以 `docs/` 挂载；这些文件不在本组件或本仓库的版本控制内。

## 首次使用与登记

0.6.0 可在任务详情选择优先级并点击“保存优先级”，支持 P0–P3 和未标注。`POST /api/task/priority` 接受 `{ projectId, taskId, priority }`，优先级实际变化时写回 README 的 `priority` 和 `updated_at`，并更新本机 SQLite；接口定义由同一 schema 生成。同步预览的 `fields.priority` 使用相同值，飞书单向发布已接入相同源值；远端编辑回传仍待后续任务。

源任务包是优先级的维护来源；DB 是本机索引，刷新会读取手工修改后的源值。旧 DB 在首次可写打开时增加 nullable priority 列，原身份与字段保留，dry-run 不迁移数据库。清空写入 `priority: null`，避免回落到旧正文优先级；缺少 frontmatter 的旧包会新增最小元数据块。YAML 元数据格式可能被规范化，注释、正文、BOM 和原换行方式保留；ID、正式状态和任务生命周期不变。归档任务也可调整优先级，历史审查记录保持原样。

只有保存按钮显式调用会写原件；查询和预览仍不改写源文件。写入失败不显示成功；原件已保存但 DB 失败时准确提示部分结果，普通刷新或重试可更新索引。写操作只处理配置范围内按双重身份定位的任务，拒绝非法值、重复身份和请求中的额外路径字段。

本地 Web 已按 [TB-ARCH-001](../../docs/任务包接入/active/2026-11-08-本地看板与同步架构收敛/README.md) 实施：页面独立组织，HTTP 与 CLI 共用查询层；共用手动执行、飞书目的地与 Git 存档仓备份已接入。

```powershell
taskbar web --config C:\TaskBar\config.json --open
taskbar tui --config C:\TaskBar\config.json
taskbar list --project my-project --state active
```

`web` 默认使用系统分配的空闲端口，打印准确 URL，前台运行并只绑定 `127.0.0.1`；Ctrl+C 关闭。可显式 `--port 4317`，占用时直接报错。只有 `--open` 才自动打开浏览器；`--json` 返回启动 URL。`--no-static` 只提供 JSON API、不分发 `dist/web` 页面，供开发时配合 Vite 使用；访问其 `/` 会返回“静态页面未启用”。页面默认汇总已配置项目的未归档任务；状态筛选中的“全部状态”包含归档，“已归档”同时包括 archive 目录和 archived 正式状态。可组合标题或 ID、模块、状态、优先级、三类日期范围和飞书最近结果。检索在当前范围内即时生效，同项多选取并集，日期按本地自然日包含首尾。拖动分隔线调整宽度，浏览器按站点保存，双击复位。窄屏使用“返回任务列表”继续浏览。使用 `/?projectId=<id>&taskId=<id>` 定位任务，归档深链接自动切到全部状态。

列表默认按更新和执行中较晚的时间倒序。立项日 `createdAt` 来自正文“立项日期”或有效的目录日期前缀。执行时间 `executedAt` 取包内 `execution-log.md` 最新的 docgov 执行记录，优先采用每条记录的结束时间，缺少时采用发生时间。自定义路径用 frontmatter 的 `execution_log` 声明包内相对路径。使用 `record-execution --finished-at now` 记录本轮收尾，重放保留首次结束时间。

更新时间优先读取 frontmatter 的 `updated_at`（YYYY-MM-DD 或带时区 ISO 时间），其次正文“最近更新/最后更新”，缺失或无效时回退 README 文件修改时间，并返回 `updatedAtSource`。旧正文无时区的时分按本地时间解释。`updatedAt` 保持 ISO 格式，`updatedAtPrecision: day` 表示原声明只有日期，按字面日期展示和筛选。同日精确时间排在纯日期之前，同值按项目、任务 ID 和目录稳定排序。文件回退会标注来源，文件时间可能受 clone/复制影响。

`priority: P0|P1|P2|P3` 为可选标识（紧急/高/普通/低），也兼容正文“优先级：P1”；缺失显示未标注，不改变时间排序。非法字段通过任务 warnings 提示，源文件不被改写。

卡片合并状态和位置展示，详情保留原状态；API 仍返回原始 state/area，CLI/API/同步默认选择范围保持兼容，页面的归档过滤不改源生命周期。项目路径、分类与旧 ID 映射仍只在本机配置/SQLite，换机与多人协作局限及后续方案见 [TB-BROWSE-001](../../docs/任务包接入/archive/2026-11-09-任务排序筛选与登记边界/README.md)。

材料仅从所选任务的允许清单读取：Markdown 禁用内嵌 HTML，已选本地链接可切换阅读，PNG/JPEG/GIF/WebP/AVIF 可预览，其他附件下载；HTML/SVG 原件不执行。外部图片不自动请求。`mermaid` 代码块在浏览器本地渲染为图表，支持 Mermaid 的流程图、时序图等语法；渲染器随包分发并按需加载，无需 CDN。单张图表失败时保留源码并显示错误，不影响其他正文与图表，原 Markdown 不变。正文、原始状态、下一步与材料诊断来自同一查询层。页面初次打开与手动刷新重新读源，不使用文件 watcher 或常驻推送。

`同步预览` 明示项目、任务和目的地，只检查字段与材料；不联网、不写数据库。已配置并启用飞书后，预览页可显式执行，CLI 与 HTTP 使用同一业务层。

`POST /api/sync` 返回 202，占用同一状态库时返回 409；`GET /api/sync/status` 提供逐任务、逐目的地和逐文件结果。页面仅执行期间轮询；列表可筛选飞书最近结果。最近成功时间表示上次完整发布，不能证明源文件未再改变。

`tui` 提供项目、分类、状态与任务菜单，可打开原 Markdown 或按需启动 Web 并跳转选中任务。TUI 退出时关闭它启动的 Web；普通终端浏览不依赖 Web。输入 q、空行或 Ctrl+C 退出；非交互终端只输出列表。可用 `--project`、`--module`、`--state`、`--task` 预设范围。`list`、`tasks list` 和 `sync --dry-run` 同样支持 `--state <机器状态>`，`unknown` 表示无法确认的状态。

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

## 只读检索

按线索找包时用 `search`，不必从工作区根递归搜索。它默认覆盖所有已登记项目，读取 README 的标题、模块与目标段排序，不建索引、不写状态库、不改源文件。

```powershell
taskbar search TB-RETRIEVAL-001          # 精确 ID 优先，命中的 ID 排在最前
taskbar search 扫完又扫 屏幕一直转圈      # 中文按二元词匹配，标题/目标段权重高于正文
taskbar search 飞书 看板 --project taskbar --limit 5 --json
```

排序依次为精确 ID、加权得分、更新时间。输出含 `projectId`、`taskId`、标题、模块、分类、`state`、`area`、优先级、README 路径、命中的查询词和身份冲突标记；多候选时据此选择，再按 README 的目标、范围与验收读取。`--state`、`--area` 可收窄范围（`unknown` 表示待确认状态），`--limit` 默认 10。未命中返回 `matchCount: 0` 与退出码 0；解析错误仍按项目报告并以退出码 1 结束。关键词只用于找包，不替代正文读取。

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

从仓库根验证 TaskBar 自己的任务包，开发配置放在仓库根 `.taskbar/config.json`（未纳入版本库）：

```powershell
node packages/taskbar-cli/dist/cli.js tasks list --config .taskbar/config.json
node packages/taskbar-cli/dist/cli.js sync --dry-run --config .taskbar/config.json --json
```

首次使用按 `examples/config.json` 复制一份到 `.taskbar/config.json`，再填入本机路径与飞书目的地。`examples/config.json` 只是占位模板（`replace_*`、`fld_*`，飞书目的地 `enabled: false`），不含真实租户域名、Base、表、文件夹或字段 ID，照抄只用于验证格式与只读命令。示例中的相对路径针对本仓库源码位置，复制到用户目录后需要修改。示例只选择三个公共材料；其他任务包及设计稿的引用会按实际情况报告为未选入或缺失，不自动扩展来源。list 的状态库放在仓库 `.taskbar/`，已被 Git 忽略；dry-run 不创建它。

开发页面使用 Vite + Vue 3 + TypeScript，`npm run build` 同时构建 Node.js 和 `dist/web`，`typecheck` 包含 `vue-tsc`，`lint` 包含页面源码。前端开发依赖编译后进入静态资源，不增加安装包的 Node.js 运行依赖。

### 一键开发命令

```powershell
npm run dev
```

`dev` 用一个进程编排完整的回环开发环境，无需先手动构建或开两个终端：

1. 若 `dist/cli.js` 或 `web/lib/schema.d.ts`（前端生成类型）不存在，先依次运行 `tsc`、`openapi`；已有产物则跳过。`dev` 不打包前端，页面由 Vite 直接提供。
2. 启动 `tsc --watch` 增量编译后端到 `dist`。
3. 启动 `node dist/cli.js web --no-static` 只提供 JSON API；监听 `dist`，产物变化后防抖重启，避免占用旧端口。
4. 启动 Vite 前端开发服务并开启热更新，`/api` 代理到后端 API。
5. API 与 Vite 都就绪后再打印地址并尝试打开浏览器；Ctrl+C 或 SIGTERM 时统一关闭所有子进程。

默认配置为仓库根 `.taskbar/config.json`（本机开发配置，已被 Git 忽略），不存在时回退 `examples/config.json` 占位示例——此时飞书目的地关闭，只可做只读浏览。前端 `127.0.0.1:5173`、API `127.0.0.1:4317`。可用环境变量覆盖：`TASKBAR_CONFIG` 指定配置，`TASKBAR_DEV_API_PORT` / `TASKBAR_DEV_WEB_PORT` 调整端口（前端代理会同步到新 API 端口）。不需要浏览器时加 `--no-open`；Vite 配置使用 `strictPort: true`，端口被占用时直接报错。

开发态与发布态的页面来源是分开的：`dev` 下服务端只应答 JSON，访问 API 端口的 `/` 会返回“静态页面未启用”；页面只由 Vite 提供。需要检查打包后的页面时用 `npm run dev:api`，它会带 `--no-static` 以外的默认参数启动，继续从 `dist/web` 提供同源页面。

临时验证单个 CLI 命令用 `dev:cli`：它先执行 `tsc` 再运行 `dist/cli.js`，参数通过 `--` 透传，因此不必手工 build：

```powershell
npm run dev:cli -- tasks list --config ../../.taskbar/config.json --json
npm run dev:cli -- sync --dry-run --config ../../.taskbar/config.json --json
```

若只需要前端热更新、后端由 `dev:api` 或其他进程提供，可单独运行 `npm run dev:web`。Vite 固定监听 `127.0.0.1:5173`，把 `/api` 代理到 `127.0.0.1:4317`；可用 `TASKBAR_API_URL` 指向另一回环端口，其 hostname 必须是 `127.0.0.1`。正式运行由 `taskbar web` 提供同源页面，不需要 Vite。

前端请求入口放在 `web/lib/` 而不是 `web/api/`：Vite 的代理键按前缀匹配，源码目录若叫 `api`，浏览器请求 `/api/client.ts` 会被当作接口转发到后端而 404，页面因入口模块加载失败变成空白。

包名暂为 `taskbar-cli-local`，`private: true`，尚未发布 npm；命令名固定 `taskbar`。在组件目录执行 `npm pack`，或在根执行 `npm pack --workspace packages/taskbar-cli`，会先编译，仅打包 dist（含 web 静态资源）、包说明和仅含占位值的配置示例。安装该 tarball 后可在任意目录调用 `taskbar`，不依赖源码 checkout、根开发工具、其他组件或 Python。发布前另行确定 npm 名称并完成相应发布准备。

## API 与页面维护

`src/api/schemas.ts` 是请求校验、HTTP DTO 和接口定义的维护来源；后端返回类型由 schema 推导。`src/server/http.ts` 管监听/访问边界/静态资源，`src/server/routes.ts` 管路由及输入校验，`src/application/` 管业务查询与预览。普通 CLI 直接调用应用层。

```powershell
npm run openapi --workspace packages/taskbar-cli
```

该命令离线生成 `dist/openapi.json`、`web/lib/schema.d.ts` 和本地 Swagger UI 资源；`build` 自动调用它。不手改生成类型。服务提供 `/api/openapi.json` 和 `/api-docs`，页面右上角可打开文档；Swagger 资源随 npm 包分发，不从 CDN 加载，在线校验器关闭。执行 API 声明 202 / 409；设置和优先级的请求体引用各自 schema，同一路径的 GET / PUT 均保留。

前端通过 `web/lib/client.ts` 的 `openapi-fetch` 使用生成的 `paths`，请求参数、body 和返回类型来自同一 OpenAPI。`web/lib/types.ts` 只导出生成类型的别名；不再在 Vue 中用 `api<T>()` 断言响应。运行时入参由 Zod 校验；响应不逐请求增加重复校验，应用返回类型和接口测试核对实际数据。

页面分工：

| 位置                                                     | 职责                             |
| -------------------------------------------------------- | -------------------------------- |
| `web/App.vue`                                            | 挂载工作区页面                   |
| `web/pages/TaskWorkspace.vue`                            | 布局和组件事件连接               |
| `web/components/TaskList.vue`、`TaskTimes.vue`           | 项目/模块导航、筛选和列表        |
| `web/components/TaskDetail.vue`                          | 详情头和阅读/材料/预览切换       |
| `web/components/MaterialReader.vue`                      | 正文与附件读取、阅读链接         |
| `web/components/TaskMaterials.vue`、`MaterialIssues.vue` | 选定文件、必要缺口和普通引用来源 |
| `web/components/SyncPreviewPanel.vue`                    | 预览范围、调用与结果             |
| `web/composables/useTaskBrowser.ts`                      | 查询、筛选和异步页面状态         |
| `web/lib/`                                               | 生成类型及统一请求入口           |

组件样式放在各自 `style scoped`；全局 token/基础样式留在 `web/style.css`，Markdown 生成内容样式单独放 `web/styles/markdown.css`。不因拆组件引入全局状态库或多页面路由。

Node.js、浏览器和 Vite 工具分别由 `tsconfig.json`、`web/tsconfig.json`、`tsconfig.tools.json` 检查。浏览器仅使用生成契约，ESLint 禁止它导入后端 `src` 或 `node:*`。修改接口时先改 schema/路由，再运行 `npm run openapi`，最后更新 client 和需要该能力的组件；工程检查使用既有 typecheck/lint/test。

## 配置

默认读取 `~/.taskbar/config.json`，`--config` 覆盖默认位置。所有相对路径相对于配置文件所在目录；不会随终端工作目录变化。`npm run dev` 在本仓库优先使用未纳入版本库的 `.taskbar/config.json`，缺失时回退 `examples/config.json`；`examples/` 下两个文件都只是占位模板（`replace_*`、`fld_*`，飞书目的地默认关闭），仅供格式参考，不含真实租户域名、Base、表、文件夹、字段或应用 ID，不要把它们当作可直接使用的运行时配置。下面是用户配置结构示例，路径需要按实际位置填写：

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
- `materials` 为项目根下显式选择的文件或目录，递归纳入；任务包内文件默认纳入。Markdown 链接（含图片、引用式链接和编码路径）按必要附件缺口与普通引用提示分开报告。不会跟随链接自动扩大文件选择范围。
- `taskIdMappings` 的键相对于 docsRoot，格式为 `模块/active|archive/任务目录`；值为需要接续的 ID。不能覆盖 README 已有的不同 ID。
- `statePath` 默认 `~/.taskbar/state.sqlite`，不得放在源文档根内；它属于机器数据，不随 npm 包升级覆盖。
- 只接受当前支持的配置字段，拼错选定范围时直接报错。可选 `destinations.feishu` 仅接收下述非密钥配置；`destinations.git` 接收 `workdir`、`remote`、`branch`，指向任务包存档仓，提交受管路径即备份，不复制第二份。旧配置无需修改。
- `projects: []` 为尚未登记项目的有效空配置。无参数调用显示帮助，缺配置的查询提示运行 `taskbar init`，不会隐式注册当前目录。

## 身份、状态与材料

### 飞书连接与手动发布

支持自建应用身份（`client_credentials`）与用户身份（设备码 OAuth）。凭据分两层：**全局** `integrations.feishu` 保存 App ID、身份、租户域名与环境变量名，**项目** `destinations.feishu` 只保存发布到哪（Base、表、根文件夹、字段映射）。App Secret 与用户令牌存在本机凭据文件（默认 `~/.taskbar/credentials.json`，`0600`，可用 `TASKBAR_CREDENTIALS` 覆盖），环境变量存在时优先；两者都不写入项目配置、不进入资料备份、不返回页面。仍直接调用 OpenAPI，不读取 lark-cli 的登录缓存。

Web 入口分两层：顶部「全局设置」是整页视图，填凭据 →（用户身份）授权 → 查看项目目的地总表与权限清单；「飞书应用」卡片的「查看所需权限」会按组列出 scope、用途与调用接口，并用当前 App ID 拼好开放平台申请链接（必填 / 本组 / 含可选三种入口），可一键复制清单——权限清单来自 `src/adapters/feishu/permissions.ts`，与《飞书接入配置指南》§2.1 同源。项目选择器旁的「项目设置」是弹窗，可「从账号选择表格 / 文件夹」逐层浏览云空间直接选，也可粘贴链接 → 确认字段映射 → 保存并启用。**不需要手抄 Base token、Table ID、文件夹 token 或 field_id**：链接里的 token 与租户域名会被解析，表和字段会被读取，字段按说明里的规范键名或约定中文名自动映射，缺失列逐项列出并要求显式勾选才创建。浏览需要云空间读取权限（`drive:drive:readonly` 或 `space:document:retrieve`）；缺权限时弹窗列出所需 scope 与官方申请链接，粘贴链接的路径始终可用。任务「同步预览」里的飞书卡片只显示状态，并给出「配置本项目」与「全局配置」两个跳转。

权限是按接口授予的，不是按「多渠道表格/云文档」整包授予：能读表、能写字段之后，记录检索与 Markdown 转换仍可能各自缺权限。完整对照见 [接入配置指南 §2.1](../../docs/飞书看板/SOP/飞书接入配置指南.md#21-权限清单)，报错码见 [§2.3](../../docs/飞书看板/SOP/飞书接入配置指南.md#23-报错对照)。补完权限要「发布版本 + 重新授权用户身份」，两步都做完才生效。

```powershell
taskbar feishu settings --json
"cli_xxxxxxxx" | taskbar feishu set --app-id cli_xxxxxxxx --secret-stdin
taskbar feishu browse
taskbar feishu create-base --name "TaskBar 看板" [--folder "https://<租户>.feishu.cn/drive/folder/xxxx"]
taskbar feishu create-folder --name "TaskBar 资料" [--folder "https://<租户>.feishu.cn/drive/folder/父目录"]
taskbar feishu inspect --base "https://<租户>.feishu.cn/base/xxxx" --folder "https://<租户>.feishu.cn/drive/folder/xxxx"
taskbar feishu import --project my-project --base "https://<租户>.feishu.cn/base/xxxx" --folder "https://<租户>.feishu.cn/drive/folder/xxxx"
taskbar feishu login
taskbar feishu login --device-code <code>
taskbar feishu logout
taskbar feishu configure --project my-project --settings ./feishu.json
taskbar feishu check --project my-project
taskbar sync --destination feishu --project my-project --task T-1
taskbar sync --destination git --project my-project --task T-1
taskbar status --project my-project --task T-1
taskbar restore --project my-project --task T-1 --ref <commit> --output D:/restore/T-1
```

`feishu browse` 只读列目录；`feishu create-base` 会真的建多维表格，并在建表时一次写好「任务」表与全部受管列（首列「任务标题」作为索引列），随后删掉飞书自带的默认「数据表」，`feishu create-folder` 会真的建目录，二者都只在明确需要时执行。`feishu set` 的 Secret 用 `--secret-stdin` 从标准输入读取，避免留在 shell 历史。`import` 默认启用目的地并写入解析出的 `fieldIds`；缺字段时先报错，加 `--create-missing-fields` 才写远端结构，加 `--disable` 只保存不启用。全部命令支持 `--config <file>`，示例省略。保存与检查都不发布，启用后仍需显式 `sync`；`check` 只获取 token、读取字段和根目录，读取成功不证明写权限与查看者可读。未配置目的地不会阻断另一个已启用目的地；显式选择未启用端返回失败结果。接入步骤与权限清单见 [飞书接入配置指南](../../docs/飞书看板/SOP/飞书接入配置指南.md)。

必填字段见示例：身份、标题、模块、原状态、下一步与结果说明为文本，优先级和三个分项状态为单选，两个入口为超链接，last_sync_at 为日期。**单选列写中文**：优先级为「紧急/高/普通/低」；任务状态由 frontmatter 机器状态经 `src/states.ts` 映射（`active`→进行中、`archived`→已归档、`review_blocked`→审查阻塞），未识别状态落「待确认」；分项状态经 `statusLabel` 映射为「成功/部分完成/失败/未覆盖/不适用」，SQLite 仍保存 `success/partial/…` 机器值。字段定义与选项在 `src/adapters/feishu/config.ts`：任务状态列允许飞书自动扩项，分项状态列按固定词表校验，写错直接报错。字段重命名不影响映射，因为映射按 `field_id` 保存；类型不符直接报错，不在发布时改表。

每任务一个目录、每 Markdown 一份同名 Docx；图片嵌入文档，Mermaid 使用原生画板 API 并保留源码，附件保留原字节并覆盖同一对象。已选任务先准备所有文件入口再转换链接；未选中的引用、锚点与 HTML 嵌入保留为可读的路径说明并计入备注，不判失败。源文件和正式状态不改写。SQLite 增量保存映射与分项结果；同状态库的 CLI/Web 互斥。**成功判定以正文为准**：字段与正文写入成功即 `success` 并推进 `lastSuccessAt`，上下文附件缺失只记在 `attachments_status` 与 `sync_message`（完整上下文以原件或 Git 为准）；正文转换、图片或 Mermaid 写入失败仍为 `partial`。Git 结果与飞书结果分开记录；备份链接与版本取自存档仓的实际提交。

当前限制：单文件/图片上传 1 字节至 20 MB；正文按 1000 块分批插入，**单个块子树超过 1000 块**则整个文件不发布并报缺口；HTML 嵌入、无法确认的文件重命名与锚点只作说明，不阻断正文。对象创建结果未知时先查候选或重放平台幂等请求，不能确定时停止创建。改变应用/Base/Table/根目录会要求明确重新接入，不自动复用旧映射。真实应用权限、附件 `file_token` 覆盖行为及网页/手机阅读仍需在正式目标试点；权限清单与报错对照见 [飞书接入配置指南 §2.1](../../docs/飞书看板/SOP/飞书接入配置指南.md#21-权限清单)，本地模拟测试不替代该验收。

任务身份为 `(project_id, task_id)`。README 中合法 `task_id` 优先；旧包沿用 docgov 的 `模块名-目录名`，不将 active/archive 纳入 ID。`tasks list` 写入本机映射，显式改名映射保存后可删除该配置项；改标题或正常归档不产生新身份。目录改名与跨模块移动须显式映射，不按标题猜测。

优先读取合法 frontmatter 状态；旧包只按 docgov 明确的正文状态词映射。非法 frontmatter 状态保留原值并显示“待确认”，不以正文或 archive 位置冒充确认。原位置单独展示，源文件不被改写。

`sync --dry-run` 输出文件相对路径、拟发布字段、必要材料缺口、引用提示与未配置的目的地。`completeSelection` 只看必要缺口（内嵌图片与二进制附件），引用提示不影响它；两者都不表示已备份。不会解析 Word/PDF 内部链接、源码 import 或 Markdown HTML 标签。缓存、构建输出、SQLite、日志、`.env`、`*.local.json` 明确排除；选定范围不应包含其他形式的凭据文件。

材料诊断分两类，分类依据是「飞书阅读是否非它不可」：

- `unresolved`：选定范围内的显式材料读取失败、内嵌图片或二进制附件（pdf/docx/xlsx/pptx/zip/7z/rar/tar/gz/csv/音视频）缺失或未选入、范围内出现符号链接或目录联接。影响 `completeSelection` 与 dry-run 退出码。
- `references`：普通文档、源码、配置、日志、外部 URL 与项目外路径的引用。只提示，不改变材料完整性与退出码。理由是飞书只承担可读正文与必要素材，完整上下文以原件或 Git 为准。需要某份文档也随飞书交付时，显式加入 `materials`。

外部 URL（含 `codex://` 等自定义 scheme）不产生缺口；盘符路径按本地路径解析，只有真正落在项目之外才归入提示。跨任务链接按提示处理，不影响正文状态。

选择范围内遇到符号链接或目录联接仍是缺口：不读取、不展开，也不因指向项目外而放行。诊断按目标路径合并，保留首个 `referencedBy` 与完整 `referencedByAll`；同一文件不同锚点不重复计数。公共材料仍会附在每个选中任务下，跨任务统计按任务分别计数。引用提示不会自动开放文件读取，也不会被复制上传。

重复 ID 的所有候选均标记不可发布，不保存其新映射；其他正常任务仍返回。单包语法错误按包报告，不把整体结果写成成功。

## 输出与退出码

`--json` 输出一份 JSON 到 stdout，错误信息不混入成功记录。Node.js 的运行时提示位于 stderr。

| 退出码 | 含义                                                              |
| ------ | ----------------------------------------------------------------- |
| 0      | 成功列出或生成预览；不表示远端已备份                              |
| 1      | 部分任务解析/身份冲突/必要材料缺口，JSON 仍包含可读任务及具体错误 |
| 2      | 参数、配置、数据库错误，或命令尚未实现                            |

`sync` 执行已启用的选定目的地，`--destination feishu` 可独立于 Git 执行；未启用的显式目的地、部分失败或占用返回 1。保存配置、查询和 dry-run 不上传。本组件不会调用 docgov 生命周期、修改任务状态或安装计划任务。

## 2026-11-23 第一阶段修复

第一阶段为本地看板、飞书阅读副本与手动同步；Git 备份与取回已接入同一手动执行。同步 skill 和定时入口仍属下一阶段。

- 新建 Base 配置全部任务、按状态分栏、资料待处理三个视图；已有目的地使用「配置任务视图」或 `taskbar feishu views --project <id>`。重复运行复用视图，按视图报告失败；日常同步不修改视图。
- 全局 App ID/租户域名可留空；Secret 留空表示不修改。保存前验证全部集成参数，非法请求保留原配置和凭据。
- Web 用户授权后自动更新结果；普通 `taskbar feishu login` 等待授权完成。`--json` 返回设备码，仍可用 `--device-code` 在新进程接续；临时授权保存在现有凭据文件，绑定应用与配置，到期要求重发。
- `status` 支持模块、原状态、active/archive 范围，项目摘要汇总全部任务；中断结果统一显示未确认，页面不会把轮询超时当成功。
- 视图操作需要额外权限，查看全局配置的按需权限组。正式账号、视图效果与网页/手机阅读仍须实际验收。
