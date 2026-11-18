# 验证记录

## 结果

2026-11-09，A/B 的共享查询、本地只读 Web、同步预览、TUI 及独立分发已验证。整包仍待 Git/飞书执行联动，未申报完成或归档。

## 工程检查

仓库根执行：

```powershell
npm run typecheck
npm run lint
npm run format:check
npm test
git diff --check
```

- TypeScript / vue-tsc、ESLint、Prettier 全部通过。
- `npm test` 包含 tsc / Vite 构建，30 项测试全部通过：原 CLI 19 项、材料口径 3 项、Web / API 8 项。
- 新测试验证 CLI/API 的身份与字段一致性、多项目及模块/状态筛选、零任务分类、未知状态、源编辑与归档刷新、重复身份 409、预览不写 SQLite/源文件、Host/Origin/JSON 拒绝、目录穿越/符号链接/未选材料拒绝、HTML/SVG 下载、静态产物可达、端口冲突和 Markdown 脚本不执行。
- 新测试核实显式单目的地预览只返回该目的地；未配置端不会产生成功时间。
- 环境提示仍有现有 npm 用户配置 `allow-scripts` 警告和 Node.js `node:sqlite` 实验性提示；未修改全局配置。

## 页面和终端

使用仓库示例配置读取 6 个 TaskBar 任务，未接入其他业务项目。

- Playwright 在真实浏览器打开 `TB-ARCH-001` 深链接，分类筛选“任务包接入”得到 2 个任务；点击正文内实施计划链接后显示 `plan.md`。
- 同步预览成功返回该任务当次 7 个选定文件、27 项引用缺口，界面显示“预览发现待处理项”，执行按钮保持禁用。之后本包新增 implementation / verification，材料数随实际内容变化；上述数字仅为当次验证结果。
- 1440 × 980 桌面布局与 390 × 844 窄屏布局可用；窄屏 `document.documentElement.scrollWidth === innerWidth === 390`，没有页面横向溢出。
- TUI 在实际 PTY 中选择分类、任务，打开原 Markdown 的系统调用成功返回；选择 Web 操作后启动回环服务并产生对应任务深链接，浏览器读取该链接成功；输入 q 后 TUI 正常退出。未把系统打开成功等同于人工编辑器阅读验收。
- Vite 开发代理：GET 项目与同源 POST 预览均返回 200，外部 Origin POST 返回 403；正式服务不依赖 Vite。
- 浏览器检查期间发现 favicon 404，已在服务中返回 204；一次 Playwright CLI 子进程出现内存分配失败，关闭本轮多余浏览器实例后继续验证成功，不修改系统设置。
- 浏览器临时日志及页面图位于仓库 `.playwright-cli/` 和 `output/playwright/`。自动审批拒绝删除这些产物（仅返回 `blocked by policy`），因此保留未跟踪文件，未换工具绕过。

## 包外安装

在临时目录运行 `npm pack --workspace packages/taskbar-cli --pack-destination <临时目录>`，再用 `npm install --global --prefix <临时安装目录> <tarball> --ignore-scripts` 独立安装。没有覆盖用户全局安装。

- 安装后的 `taskbar web --config <显式示例配置> --json` 在非仓库目录启动，返回实际回环 URL。
- 页面 HTML、构建后的 JS / CSS 均返回 200，任务 API 返回 6 个任务且 `ok: true`。
- 包内包含 `dist/server`、`dist/application`、`dist/tui.js`、`dist/web/index.html` 和页面资源；运行无需源码 checkout 或前端开发服务器。
- 包外安装验证后仅修订了预览目的地选择和界面状态说明；最终源码已重新完成构建及 26 项回归，未执行正式发布。

## 验收对应与剩余项

| 原验收 | 当前证据与状态 |
| --- | --- |
| ARCH-01：CLI / Web 共用身份、分类、状态、下一步 | 应用层与 API/CLI 对比测试通过 |
| ARCH-02：回环监听、材料范围 | 启动与 Host / Origin / 路径测试通过 |
| ARCH-03：多项目、模块/状态、正文与附件 | API 测试、真实页面与下载测试通过；Mermaid 为源码展示 |
| ARCH-07：入口同步语义一致 | 只读预览已一致；真实执行与定时依赖 C/D/E |
| ARCH-08：TUI 查看、打开 Markdown、跳 Web | PTY 与浏览器验证通过，打开原文件的系统调用成功 |
| ARCH-04 / 05 / 06 / 09 及 B 的真实同步联动 | Git 取回、飞书、真实目的地结果、失败恢复、存储升级与定时仍未实施，由对应关联任务交付后继续验证 |

源文件没有被查询、预览或同步接口改写；本轮任务文档与源码的变动来自已授权实施。当前没有远端同步成功证据。

## 本轮材料口径与接口/组件整理验证

- `npm run openapi`、Node.js / Vite 工具 / vue-tsc 类型检查、ESLint、Prettier 和包含构建的 30 项测试均通过。
- 材料测试覆盖普通文档和源码提示、相同目标的多锚点/多来源合并、必要图片/附件未选入或缺失、显式材料缺失、越界仍阻断完整性。选定文件没有扩大。
- 在本轮修改任务文档之前，对相同本机默认配置只读扫描：92 个任务、0 个解析诊断；旧口径 75 个任务有缺口、451 条记录，新口径 19 个任务有必要缺口、32 条必要缺口、351 条普通引用提示。这是当次内容的对比，后续源文件变化后数量可变。
- 同时示例配置下 TB-ARCH-001 从 27 条混合提示（17 个目标）调整为 4 项必要缺口、13 项普通引用提示；4 项为 1 份未选 DOCX 和 3 项项目外路径，真实缺口保留。
- API 测试检查 8 个端点、必填 query、错误 schema、实际响应符合 schema、本地 Swagger 静态资源、越界拒绝及未实现同步只有 501、不宣称 202 成功。
- 真实浏览器确认拆分后深链接与材料页正常，普通引用显示全部引用位置；Swagger 页面正确加载 OpenAPI 3.1 和 8 个端点，`GET /api/projects` 的 Try it out / Execute 实际返回 200，控制台无错误。
- 更新 tarball 在临时独立 prefix 安装后，页面、`/api/openapi.json`、Swagger 页面及 JS/CSS 全部返回 200；Zod 声明为运行依赖，Swagger 静态资源随包携带，不依赖源码或开发服务器。之后仅补齐“显式缺失材料与普通引用指向同一目标”时的引用来源合并，TypeScript 与 3 项材料测试复测通过。
- 最终完整工程检查再次通过，30 项测试全绿。包外浏览器调用同步预览显示“9 个选定文件 / 4 项材料缺口 / 13 项引用提示”；390px 窄屏 `scrollWidth === innerWidth`，没有横向溢出。测试服务与本轮浏览器已关闭，未更新本机全局安装。

## 2026-11-09：分组提交与本机 0.4.0 试用安装

按用户“完成这部分的分点提交并安装到本机，以供后续试用”的授权执行：

- `9fd05ed`：`fix(materials): separate reference notices from required dependencies`，材料缺口/引用提示分离与直接相关测试。
- `fd2abb8`：`feat(cli): add local web and terminal browsers with OpenAPI contracts`，共享查询、回环服务、组件化 Vue、TUI、OpenAPI/Swagger、工程配置及 0.4.0 版本。
- 文档、计划与本记录随独立 docs 提交保存；不提交 `.playwright-cli/` 和 `output/playwright/` 的临时产物。

0.4.0 的 typecheck、lint、format:check 及包含 build 的 30 项测试全部通过，Git commit-msg hook 正常执行，无跳过。

`npm pack --workspace packages/taskbar-cli` 生成仓库根 `taskbar-cli-local-0.4.0.tgz`（Git 忽略的本地分发包），随后安装到已有 npm 全局前缀 `C:/Program Files/nodejs`。最初的 npmmirror 请求对两个间接依赖返回 500，停止该次重试后，仅本次安装使用 `--registry=https://registry.npmjs.org`；未修改全局 npm 配置。

安装后验证：

- `taskbar --version` 为 `0.4.0`；`npm ls -g taskbar-cli-local --depth=0` 确认相同版本。
- 在系统临时目录调用全局 `taskbar web --json`，成功返回回环 URL。使用已有默认配置，项目列表仍包含 `warehousing`、`taskbar`，不重新登记或修改项目配置。
- 首页、构建 JS/CSS、Swagger HTML/JS/CSS 均返回 200；`/api/openapi.json` 版本为 `0.4.0`。
- 仅查询 TaskBar 项目，6 个任务、`ok: true`；TB-ARCH-001 同源 POST 预览返回 200，当次默认材料范围为 1 项必要缺口、3 项普通引用提示。
- 测试服务已关闭。后续可在任意目录运行 `taskbar web --open` 或 `taskbar tui`；Swagger 从页面的 API 文档入口进入。

未推送、发布 npm、上传任务资料或启用定时同步。本包继续 active，真实 Git/飞书执行依赖保持不变。

## 2026-11-18：dev 环境解耦（`/api` 前缀冲突与静态页面分离）

按用户“先做 /api 前缀冲突问题修复跟静态服务 dev 分离，拆包暂时不做”的授权执行，方案与取舍见 [dev-environment](dev-environment.md)：

- 现象与根因：`npm run dev` 下 Vite 页面空白。代理键 `'/api'` 按前缀匹配，前端源码目录 `web/api/` 使 `/api/client.ts` 被转发到后端，入口模块 404，`#app` 为空；后端未启动时为 502。换正则无效，属路径命名冲突。
- 改动：`web/api/` → `web/lib/`（含 `schema.d.ts` 生成路径与 13 个页面文件 import）；`startWeb` 增加 `staticPages` 选项与 `taskbar web --no-static`，关闭时不读取 `dist/web/index.html`，页面与 `/assets/*` 返回 404 与明确文案；`dev.mjs` 传 `--no-static`、`dev` 首次构建只跑 `tsc` + `openapi`、改以 `/api/openapi.json` 判断 API 就绪并额外等待 Vite；README 两处开发说明与 `eslint` 提示同步更新。
- 工程检查：`build`、`typecheck`（含 `vue-tsc`）、`lint` 通过；`npm run test` **66/66** 通过。
- 运行证据：`npm run dev` 日志为“仅 JSON 接口”，4317 与 5173 均就绪后才打印地址；4317 `/` 返回 404 + `"静态页面未启用：开发时请使用 Vite 开发服务器"`，`/api/openapi.json`、`/api/projects` 为 200；5173 `/lib/client.ts` 200（不再被代理吞掉）、`/api/projects` 200；无头浏览器确认 5173 `#app` 渲染出工作区 DOM。
- 发布态未回归：`npm run dev:api` 下 4317 `/` 为 200 `text/html`、`/assets/*` 200，打包页面 `#app` 同样渲染正常；`taskbar web` 默认仍分发页面。
- 参数边界：`list --no-static` 报“仅用于 web”，`web --help` 列出该选项。
- 未做：包拆分（`packages/taskbar-web`）按用户决定暂缓，提议留在 [package-split](package-split.md)；未提交、未发布、未更新本机全局安装。
