# 调研

## 问题

现有 TaskBar 已能登记项目、按模块归类和读取任务，但还没有本地 Web、同步执行或飞书写入。需要决定 Web 页面、Web 服务端和 CLI 的部署关系，并把最初的“一个维护来源、多处独立保存”设计收敛为可实施的首期方案。

## 已确认客观事实

- `packages/taskbar-cli/` 当前版本为 0.3.0，已有 TypeScript CLI、任务发现、Markdown 状态解析、材料收集、SQLite 身份映射和 `sync --dry-run`。
- CLI 的 `list`、`tasks list` 和 `sync --dry-run` 共享发现结果，但尚无 HTTP 服务或静态页面入口。
- `sync` 当前除 `--dry-run` 外明确拒绝执行；Git 备份、飞书写入、`restore`、`status` 和定时模式均未实现。
- 早期设计稿将任务包保留为正式维护来源，中枢或同步程序负责索引与分发，飞书、GitHub/Codeup、Notion 和执行端是不同镜像或目的地；CLI、MCP 和后台服务共享字段映射与操作语义。
- v0.4 后续收敛曾暂不预建 HTTP API，但用户现在已明确要求本地 Web 页面和本地回环服务，因此该限制由本任务更新。

## 方案比较

| 方案 | 组成 | 判断 |
| --- | --- | --- |
| 完全三包 | CLI、独立 Web 服务包、独立 Web 页面包分别分发 | 可通过共享库复用规则，并非必然重复实现；但当前要额外管理服务启动、进程通信、共享包和版本配套，没有对应的独立部署需求 |
| CLI 内置服务与页面 | CLI 保留命令入口，包内新增应用服务、HTTP 适配器和页面构建产物，`taskbar web` 按需启动 | **采用**。职责分离，部署简单，CLI/Web 共享业务语义，未来可抽出远程服务 |
| 页面直接读本机文件/SQLite | 浏览器绕过服务访问源目录和数据库 | 不采用。浏览器权限、路径边界、跨平台和未来远程化都不清晰 |

## 技术推断与未确认项

- 本地服务只需在启动时监听回环地址；它不是常驻服务，普通 CLI 命令不启动它。
- 页面与服务端可以分别开发，产品分发由 CLI 包提供静态页面。默认端口采用系统分配，允许显式指定端口，见 plan；前端框架/渲染库的版本在代码实施时核实，不为形成架构方案提前安装。
- Git 与飞书必须消费同一批本地解析结果，同时保存各自的结果；不能把一个目的地的成功当作另一个目的地的成功。
- 飞书记录可以提供备份入口和共享材料，但完整备份能力要用真实正文、表格、代码、图片和附件样本取回验证。

## 前端实现选型

- 当前 `packages/taskbar-cli` 只有 Node.js + TypeScript CLI，没有页面源码、React/Vue 依赖或前端构建工具；页面技术栈可以从零选择。
- 本地页面的交互以列表筛选、任务详情、Markdown/附件阅读、同步预览、手动同步和结果展示为主，服务端边界已经确定为同源回环 HTTP API。
- Vite 适合承担页面开发服务器、`/api` 代理和静态构建；正式运行不依赖 Vite 进程，构建结果由 `taskbar web` 的 Node.js HTTP 服务托管。
- React 与 Vue 都提供 Vite + TypeScript 的开发路径；Vue 官方介绍模板、响应式状态与单文件组件，React 官方介绍 JSX 和函数组件。官方资料证明两者可行，不代表其中一个在所有项目上更简单或更快。
- 工程判断：TaskBar 当前以列表筛选、详情阅读和同步结果展示为主，采用 **Vue 3 + TypeScript**，使用 Composition API 与 `<script setup lang="ts">`。React + Vite 作为备选保留，只有维护者既有 React 标准或明确需要复用 React 组件时才重新评估。
- 选型状态：Vite + Vue 3 + TypeScript 已确定；依赖版本、组件库和 Markdown 渲染库在代码实施时再核实，不在本轮安装。

## 与基线冲突项

- v0.4 中“首期不预建 HTTP API”的原设计不再适用于本地 Web 需求；本任务仅新增回环本地服务，不提前建设远程 Hub。
- v0.3 中的中枢、四表、双向反馈和多存档端仍属于后续扩展；本任务只采用其单一维护来源、并列目的地、稳定身份和独立结果原则。

## 对计划的影响

现有 P2 原件备份、P3 飞书看板和 P4 定时同步不再各自隐含一套入口；它们都依赖本任务定义的应用服务、目的地结果模型和同步顺序。P2/P3 可以在本地 Web 完成前开发适配器，但 Web 的一键同步必须在共享同步服务可用后接入。B 阶段页面按 Vite + Vue 3 + TypeScript 构建，静态产物进入 CLI 包的 `dist/web/`。

## 来源与证据

- 最初 Word 设计稿已通过读取 `word/document.xml` 核对正文，原文件未修改。保留其 §2 多目的地直连、§3 正式状态归属、§5 接收者可读材料、§6 稳定身份与映射、§8 本地先行的原则；协作回收、远程中枢和执行端不随本轮恢复实施。
- v0.3 §3.1～3.2 区分摘要、正文、必要附件、完整原件；§7.2 各端结果独立；§8.4 从完整副本取回。v0.4 §6.3 保留普通 Git 历史与合并提交节奏。
- Node.js 官方 `net` 文档核对：省略 host 会监听未指定地址，端口 0 由系统分配。实施必须显式传入 `127.0.0.1`，不能只依赖默认值。来源：`https://nodejs.org/api/net.html` 的 `server.listen`。
- 飞书记录、文档和附件的精确接口、限额、身份续期与租户权限留到适配实施核实；本轮未调用账号、创建资源或把设计推断写成平台运行证据。
- 2026-11-09 核对 Vite 官方文档：`https://vite.dev/guide/static-deploy.html`、`https://vite.dev/config/server-options.html#server-proxy`。静态构建输出可由其他服务托管，开发服务器支持按路径代理；`vite preview` 用于本地预览，不作为正式运行服务。
- 2026-11-09 核对 Vue 官方文档：`https://vuejs.org/guide/introduction.html`、`https://vuejs.org/guide/typescript/overview.html`。支持单文件组件、Composition API 和 Vite + TypeScript；Vite 构建只转译，采用 Vue 时类型检查另用 `vue-tsc`。
- 2026-11-09 核对 React 官方文档：`https://react.dev/learn/build-a-react-app-from-scratch`、`https://react.dev/learn/writing-markup-with-jsx`。支持 Vite 的 `react-ts` 入口及 JSX 组件；路由、数据获取等按实际需要组织，采用 React 不要求引入 SSR 或另一个服务端。

## 2026-11-09：同类项目和本机工程参考

本机只读证据：`D:/Warehousing/Warehousing-Fe/openapi.config.ts` 与 `Warehousing-Monitor-Fe/openapi.config.ts` 从后端 Swagger 生成服务/类型；Monitor 后端 `src/main.ts` 创建 Swagger 文档，前端使用 `views/`、`components/` 和统一 API 入口。借鉴契约生成和职责分层，TaskBar 继续保留单包 Node.js HTTP，不搬入 NestJS、权限系统或全局状态库。

在线一手来源：

- Vue 官方组件与 composable 文档：`https://vuejs.org/guide/essentials/component-basics`、`https://vuejs.org/guide/reusability/composables`。组件管理 UI，composable 管状态逻辑。
- OpenAPI TypeScript / openapi-fetch：`https://openapi-ts.dev/introduction`、`https://openapi-ts.dev/openapi-fetch/`。从 OpenAPI 生成 paths，按路径推导参数与返回类型，替换页面中的任意 `api<T>` 断言。
- Zod JSON Schema：`https://zod.dev/json-schema`。schema 复用为运行时输入校验、TypeScript 类型及 JSON Schema 转换输入。
- Swagger UI：`https://swagger.io/docs/open-source-tools/swagger-ui/usage/installation/`。分发本地静态资源，关闭远端 validator，不依赖 CDN。
- 同类任务管理项目 Vikunja：`https://github.com/go-vikunja/vikunja/blob/main/.agents/docs/api.md` 与 `https://vikunja.io/docs/api-documentation/`。参考生成 client、查询/composable、组件分层；未引入其缓存框架、权限或生成检查体系。

实施选择：一个 schema 来源，HTTP 路由使用同一输入定义；生成 OpenAPI 和前端类型；客户端集中请求；现有工程检查及接口测试验证，无新快照或漂移框架。
