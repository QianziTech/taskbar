# 调研：页面图表与任务材料查询

调研日期：2026-11-12。源码依据：TaskBar `399787ea2c7789a07b85ae3f63a7bc380716087a`，本机全局 CLI 报告版本 `0.6.0`。本轮进行了源码检查、现有 Markdown 渲染函数试验和 CLI 实际调用；没有安装 Mermaid，也没有进行浏览器图形或滚动验收。

## 1. diagram 在页面直接渲染

### 已确认事实

- [现有架构任务 README](../2026-11-08-本地看板与同步架构收敛/README.md) 包含真实 `mermaid` / `flowchart LR` 样本。原包 implementation 已明确 Mermaid 暂按代码展示。
- [web/markdown.ts](../../../../packages/taskbar-cli/web/markdown.ts) 使用 `markdown-it`，关闭原始 HTML，仅定制链接与图片；未定制 fence 或调用图表渲染器。依赖声明 `packages/taskbar-cli/package.json` 未包含 Mermaid，该文件仅为源码依据，不属于本任务交付附件。
- 本轮直接调用当前 `renderMarkdown` 渲染上述真实样本，得到 `mermaidFenceAsCode=true`、`hasSvg=false`，输出为 `<pre><code class="language-mermaid">…`。
- Mermaid 官方提供浏览器端 SVG 输出；可用 `render` 逐图渲染，或用 `run` 处理指定节点。动态正文应主动调用，`startOnLoad: false` 可关闭页面初次加载的自动扫描。来源：[Mermaid Usage](https://mermaid.js.org/config/usage.html)。

### 可行方案与取舍

建议只识别 `mermaid` fence，在阅读器完成正文挂载后调用 Mermaid；依赖随 Vite 构建产物分发，按需加载，不依赖 CDN、外部渲染站点或 Python。

继续保持源 HTML 关闭，并保留 Mermaid 的 `securityLevel: 'strict'`：官方说明该模式会编码标签并关闭图内点击。图表渲染不需要放宽现有 HTML 边界。来源：[Mermaid 配置](https://mermaid.js.org/config/schema-docs/config.html#securitylevel)。

优先逐图调用 `render`，成功后替换对应代码块，失败时保留源码并显示该图错误；渲染操作限定在当前阅读器内。复用阅读器现有请求编号，避免快速切换材料时旧图写入新正文。需要与 Vue DOM 更新配合，不能只在应用启动时执行一次。

本轮结论是技术可行，尚未验证 Mermaid 具体锁定版本、构建体积、现有图表语法兼容与浏览器实际效果。实施时选取满足项目 Node/Vite 条件的版本，验证真实流程图及错误图；PlantUML、Graphviz、独立 `.drawio` 等格式不在当前承诺内。

## 2. 通过超链接切换后返回顶部

### 根因与现状

- [MaterialReader.vue](../../../../packages/taskbar-cli/web/components/MaterialReader.vue) 的 `followMaterial` 拦截允许清单内的本地材料链接，调用 `preventDefault()` 后只发出 path；[TaskDetail.vue](../../../../packages/taskbar-cli/web/components/TaskDetail.vue) 仅更新 `currentPath`，因此不是浏览器完整页面导航，不能依赖其自动回顶。
- 阅读器在 path 改变后异步读取正文，没有显式 `scrollTo` 或 `scrollIntoView`。没有实测浏览器中的最终滚动坐标，不能断言每次都会保留完全相同的位置；浏览器还可能因内容高度变化自动夹紧位置。
- `renderMarkdown` 保留本地链接的 hash，但 `followMaterial` 不传递 `url.hash`。本轮渲染 `[plan](plan.md#验收标准)` 确认 href 含 hash，后续点击代码只保留 path。
- 本轮渲染 `## 标题` 得到 `<h2>标题</h2>`，没有 id；同页 `#标题` 也缺少实际标题目标。仅增加回顶无法同时兑现锚点导航。
- [TaskWorkspace.vue](../../../../packages/taskbar-cli/web/pages/TaskWorkspace.vue) 与 TaskDetail 当前没有固定高度的正文滚动容器；页面随内容增长，任务列表有自己的滚动。当前正文应处理 window 滚动，不应重置侧栏或列表位置。

### 建议行为

| 导航情况 | 建议落点 |
| --- | --- |
| 切换到无 hash 的另一材料 | 页面顶部，即当前滚动容器 top=0 |
| 同页 `#标题` 或跨文件 `文件.md#标题` | 内容就绪后滚到对应标题 |
| hash 不存在 | 回顶并给出轻量提示，不停留在旧正文位置 |
| 点击任务列表切换到另一任务 | 新详情就绪后回顶 |
| 同一任务保存优先级、普通正文刷新 | 不因 detail 对象变化无条件抢占滚动 |
| 外部链接、Ctrl/Meta/Shift 点击或下载 | 保留现有浏览器行为；不纳入材料切换回顶 |

建议导航时携带 `{path, hash}`，在正文加载并更新 DOM 后执行定位；Mermaid 渲染完成会影响布局，含图正文的锚点定位应放在图表处理之后，并检查当前请求仍有效。Vue 的 `nextTick` 等待 DOM 刷新，滚动可使用原生 `window.scrollTo({top: 0})`，无需引入路由库。依据：[Vue nextTick](https://vuejs.org/api/general.html#nexttick)、[MDN scrollTo](https://developer.mozilla.org/en-US/docs/Web/API/Window/scrollTo)。

标题 id 建议沿用文档使用的 GitHub 风格：中文保留、空格转连字符、重复标题顺序加后缀，并用当前项目实际链接验收。重复标题及编码 hash 是必要兼容场景；无需为回顶引入浏览历史管理。

## 3. 由 taskbar 向 skill 提供任务与物料查询

### 现有能力实测

本机 `taskbar --help` 可调用，版本为 `0.6.0`。本项目已登记为 `taskbar`，`任务包接入` 已存在于 moduleDefinitions，无需重复登记或修改本机配置。

```powershell
# 当前可用：稳定 ID、标题、模块、状态、README 入口
taskbar list --project taskbar --task TB-ARCH-001 --json

# 当前可用：材料清单和引用/缺口诊断，无需 Web 在线
taskbar sync --dry-run --project taskbar --task TB-ARCH-001 --json
```

首条退出 0，返回一个任务，classification 为 `任务包接入`。第二条退出 1，但仍完整返回六个包内文件、五条普通引用提示、一项必要附件缺口；缺口为架构原稿 DOCX 未选入 materials，并非 CLI 不可用。按现有契约处理部分结果，不能把退出 1 一律当作未知命令或退回全项目扫描。本轮保留原配置，不为调研补选无关附件。

当前 `list` 会维护本机 SQLite 身份索引；`sync --dry-run` 不写库、不改源文件或联网。以上“查询”不等于所有入口零写入，skill 应按实际命令行为选择。

### 尚缺的入口

- [cli.ts](../../../../packages/taskbar-cli/src/cli.ts) 参数表没有关键词查询参数，也没有 `show` / `read` 命令；`--task` 目前是精确 ID 匹配。
- 页面搜索目前只在 [useTaskBrowser.ts](../../../../packages/taskbar-cli/web/composables/useTaskBrowser.ts) 中按标题和 ID 过滤，CLI 与 HTTP 查询未共享该关键词行为。
- [TaskApplication](../../../../packages/taskbar-cli/src/application/tasks.ts) 已有 `detail()`、`materialPath()`、`material()`，包含任务材料清单和来源边界检查，可被 CLI 直接复用；不需要启动 HTTP 服务。
- skill 的 [TaskBar 联动说明](../../../../plugins/taskbar/skills/documentation-governance/references/taskbar-integration.md) 已用 `taskbar list` 联动；其 `docgov list` 只是 active 任务与状态列表，不是全文/物料搜索引擎。重复发现可交给 TaskBar，`prepare-review` 等生命周期专用材料采集仍保留在 docgov。

### 建议最小接口（拟议，尚不可运行）

```powershell
# 标题/ID 子串匹配，与现有页面一致；可与模块、状态等现有筛选组合
taskbar list --project taskbar --query "图表" --json

# 一次取得任务字段、材料清单和诊断，避免借用同步预览
taskbar show --project taskbar --task TB-READ-001 --json

# path 使用 show 返回的项目根相对路径；文本默认输出原文
taskbar read --project taskbar --task TB-READ-001 --path "docs/任务包接入/active/2026-11-12-页面图表与任务材料查询/research.md"
```

`list` 的关键词筛选放在共享查询层；`show` 复用 detail，`read` 复用 material 来源检查。先查询清单、再读取需要的文件，skill 不必独立扫描目录。物料定位先按返回路径/文件名筛选即可；全文搜索、附件正文提取、语义搜索和跨仓库扩范围没有当前必要性。

`read` 可支持 `--json` 返回文本内容和身份/路径；图片、DOCX 等二进制材料先由 show 提供路径和诊断，明确告知 read 不支持文本读取，不把它们当 UTF-8 输出或新增转换服务。实际图片查看和 Office/PDF 内容解析仍使用对应工具。

skill 集成建议：已登记项目且命令能力具备时优先使用 TaskBar；未安装或缺少新增命令时，保留当前直接读取源文档的路径，不自动安装/升级、不调用未知参数。只把“未知命令/参数”视为能力缺失，材料缺口退出 1 和配置错误应如实处理。修改范围仅为本仓库维护的 skill 源码，不自动同步全局或其他项目。

## 调研结论与限制

三个问题均可在当前架构内局部解决，没有发现需要中枢、独立扫描器或索引框架的理由。实施顺序及验收见 [plan.md](plan.md)。本轮完成的是事实确认与方案，产品代码和浏览器交互仍待实施及验证。

建包核对：`taskbar list --project taskbar --task TB-READ-001 --json` 识别到唯一任务，projectId 为 `taskbar`，classification 为 `任务包接入`，state 为 `active`。本包 dry-run 用于确认三份调研材料已被选入，不执行上传。
