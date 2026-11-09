# 实施记录

## 2026-11-09：共享查询与本地查看

本轮按用户“授权执行”实施 A/B 的可独立交付部分，保留开始时已有的 README、plan、research 和 decisions 修改。

- `src/application/tasks.ts` 抽取任务发现、范围筛选、详情、材料读取、预览字段与材料计划；CLI / HTTP / TUI 复用。`src/contracts.ts` 导出由 API schema 推导的后端 DTO 与目的地结果类型。
- `src/server/http.ts` 提供回环 HTTP 服务、静态文件和查询 API。显式绑定 `127.0.0.1`；校验 Host，POST 校验同源 Origin / JSON；材料必须属于任务允许清单并通过真实路径检查。
- `web/` 使用 Vite + Vue 3 + TypeScript，提供项目/模块/状态/位置筛选、标题/ID 搜索、任务深链接、原状态/下一步、Markdown、图片、原件下载、材料缺口和同步预览。禁用源 HTML 和外部图片加载；Mermaid 保留代码展示。
- `src/tui.ts` 提供编号菜单、状态概览、打开原 Markdown、按需启动 Web 并跳转任务；复用现有终端选择方式。`src/open.ts` 使用进程参数和环境变量传递路径，不把任务路径拼接为 shell 表达式。
- `taskbar web` 默认端口 0，支持 `--port` 和 `--open`；普通 CLI 不启动 HTTP。原有列表 JSON 与 `sync --dry-run` 的 `backup` / `feishu` 字段保留。增加 `--state` 和 `tui`，原 19 项回归全部保留。
- Node.js / 页面各自使用 TypeScript 配置；构建输出 `dist` 和 `dist/web`，npm 包携带两者。Vue、Markdown 渲染、Vite 等均为构建开发依赖；安装后的 Node.js 运行依赖包含任务解析库和输入校验用 Zod。

## 依赖与保留范围

- 未新增 SQLite 目的地映射/结果表，未扩展目的地配置；由 TB-BACKUP-001 / TB-BOARD-001 按实际执行需求交付。
- `POST /api/sync` 明确返回 501；`GET /api/sync/status` 返回 `available: false` 与未配置结果。页面停用执行、真实结果筛选，未启动运行轮询；不把接口占位当作同步交付。
- Web 真实手动同步、目的地结果筛选与执行期间轮询仍属于本包的待接通项；C/D/E 原验收未删除或降级。
- 开发阶段未修改全局配置或全局已安装 CLI；用户后续已授权本地提交及 0.4.0 安装试用，见 verification。推送、npm 发布、真实上传、飞书建表和计划任务注册不在本次范围。
- 本轮为阶段实施，保留 `state: active`。未调用 `report-complete` / `formal-review` / `finalize`，不输出完成 Hook 标记。

## 2026-11-09：材料口径与维护边界调整

用户确认普通文档引用只提示，必要材料缺失或越界仍算缺口，并要求规范 Vue / API / TypeScript / Swagger。

- `localReferences` 保留链接是否为图片；`collectMaterials` 区分必要缺口与普通引用，按目标合并并保存多个引用来源。`completeSelection` 只受必要缺口影响，不扩大读取或上传范围。
- 新增 `src/api/schemas.ts`，以 Zod 维护运行时输入校验、DTO 与端点。`scripts/openapi.mjs` 离线生成 OpenAPI 3.1、前端类型和本地 Swagger UI；页面统一使用 `openapi-fetch`。后端响应类型与接口测试约束数据，无额外全局框架。
- `App.vue` 仅挂载工作区；页面按导航/列表/详情/阅读/材料/预览拆分。查询状态移入 composable，API 与格式化工具独立；组件拥有自己的样式。
- Node.js、浏览器与构建工具使用各自 TypeScript 配置，ESLint 限制浏览器跨层导入。新增接口按 schema → 生成类型 → client → 页面维护，不手工修改生成文件。
- 本机参考 WCS/Monitor 的后端 Swagger 与 `openapi.config.ts` 生成服务模式，在线参考见 research。只读取参考项目，没有修改其他项目。

## 2026-11-09：本机试用交付

用户授权分组提交并安装。材料修正与本地 Web/TUI/API 实现分别提交，版本升级为 0.4.0；生成 tarball 后更新既有全局 CLI，并在仓库外验证命令、页面、API 和 Swagger。默认项目配置保持原样，安装结果见 verification。真实同步和整包归档仍未完成。
