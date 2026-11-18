# dev 环境：服务端与页面耦合的解除

> 状态：**已实施**（2026-11-18 完成 S1/S2/S3，验证证据见下）
> 记录日期：2026-11-18
> 归属：TB-ARCH-001；对应 [README](README.md) §1「三端职责分离」与 [plan](plan.md) §B

## 为什么放在本包

README §1 已定「开发时使用 Vite dev server，产品运行仍由 `taskbar web` 提供本地服务」，即开发态与发布态的页面来源本应分离。现有 `scripts/dev.mjs` 让 `taskbar web` 在 dev 中同时充当生产静态站，是对该结论的偏离，属于本包架构边界的落实，不另立新包。`review_scope` 已覆盖 `src`、`web`、`scripts`，无需扩展审查范围。

`scripts/dev.mjs` 是 TB-BOARD-001 实施期间的开发脚手架（新增未提交），未纳入该包验收与 `review_scope`；本包承接其后续架构调整，双方不重复验收同一文件。

## 现状

- 根 `npm run dev` → `packages/taskbar-cli/scripts/dev.mjs`，并行拉起三个进程：`tsc --watch`、`taskbar web --config … --port 4317`、Vite `5173`。
- `src/server/http.ts` 启动即读取 `dist/web/index.html`，并把 `/assets/*` 作为静态资源对外提供。因此 4317 在 dev 下就是一个发布态静态站，挂的是上一次 `vite build` 的产物。
- 该页面响应头含 `Content-Security-Policy: … connect-src 'self'`，HMR 的 WebSocket 无法连通，改动不会热更新——看上去"像 production"是准确描述，不是错觉。
- `dev.mjs` 只 `waitFor(4317)` 就自动打开 `5173`，不等待 Vite 就绪。

## 已实测故障（2026-11-18）

Vite 页面空白，`#app` 为空，控制台仅有资源加载失败。

- 根因：`web/vite.config.ts` 的代理键 `'/api'` 是前缀匹配（编译为 `^/api`），而前端源码目录恰为 `web/api/`（`client.ts`、`types.ts`、`schema.d.ts`）。`App.vue` 的 `./api/client` 在浏览器侧变成 `/api/client.ts`，被转发到 4317，后端返回 `{"ok":false,"error":"接口或请求方法不存在"}`；后端未启动时为 502。入口 module 加载失败，整条 import 链中断。
- 换成正则 `'^/api/'` 同样失效：`/api/client.ts` 依旧匹配同一前缀。这是路径命名冲突，不是正则写窄就能解决。
- 旁证：仅在代理上加 bypass，把 `.ts`/`.vue` 请求交回 Vite，5173 页面立即正常渲染且 HMR 正常；同一时刻 4317 也能正常渲染构建产物。即这一处冲突是唯一故障点，前端实现本身没有其他问题。
- 观测手段为无头浏览器抓取控制台与 DOM，未改动源码。

## 目标

1. dev 只跑「API + Vite」：Vite 提供页面与热更新，API 只提供 JSON 接口，不再顺带扮演静态站。
2. 发布态保持现状：`taskbar web` 仍从 `dist/web` 提供同源页面，CSP 与 Host/Origin 校验不变，CLI 包分发形态不变。
3. 两种形态的差异由显式开关或构建形态决定，不依赖"dev 里也能打开一份旧构建"这类隐含行为。

## 候选方案（评估时记录，已于 2026-11-18 选定）

- S1 消除前缀碰撞：`web/api/` 改名（如 `web/lib/`），或前端 client 走独立前缀（如 `/dev-api` + rewrite），或把代理收紧到后端真实路由清单。
- S2 静态服务与 API 分离：`taskbar web` 增加显式开关（如 `--no-static`）或 dev 专用入口，dev 下仅提供 JSON 接口。
- S3 dev 就绪判定：等 Vite 实际可用后再打开浏览器，或改为同时等待两个端口。

注意 S1 与 S2 不可互相替代：只做 S2（dev 下 API 不提供页面）时，`/api/client.ts` 仍会被代理转发到后端而失败；只做 S1 则 4317 依旧在 dev 中暴露发布态页面。§目标 1 需要两者同时成立。

## 已采用的方案（2026-11-18）

- **S1 目录改名**：`web/api/` → `web/lib/`（`client.ts`、`types.ts`、`schema.d.ts`），消除与代理键 `/api` 的前缀碰撞。选改名而非代理 `bypass` 或路由白名单：后两者靠"源码请求不转发"的约定维持，新增非常规请求时要回看；改名是一次性机械改动，且顺带理顺了"前端源码目录叫 api"的歧义。未采用"独立前缀 `/dev-api`"，因为发布态页面同样走同源 `/api`，会在构建时引入环境分支。
- **S2 静态服务显式开关**：`startWeb(configPath, port, { staticPages })` 增加选项，`taskbar web --no-static` 关闭页面分发；此时不再读取 `dist/web/index.html`（构建产物缺失也能启动），`/`、`/index.html`、`/assets/*` 返回 404 与明确文案"静态页面未启用：开发时请使用 Vite 开发服务器"。默认 `staticPages: true`，发布态行为不变；`taskbar tui` 的跳转仍带页面。
- **S3 就绪判定**：`dev.mjs` 改为探测 `/api/openapi.json`（页面不再可用作探测点），并在打开浏览器前额外等待 Vite。
- **dev 首次构建裁剪**：`dev` 只跑 `tsc` + `openapi`，不再 `vite build`；仅 `dev:api` 需要 `dist/web` 时才构建。

改动位置：`src/server/http.ts`（选项与静态分支）、`src/cli.ts`（`--no-static` 解析、帮助、参数边界、启动文案与 `staticPages` 回显）、`scripts/dev.mjs`（`--no-static`、构建裁剪、双服务就绪探测）、`scripts/openapi.mjs`（输出改 `web/lib/schema.d.ts`）、`web/lib/*` 与 13 个页面文件的 import、`eslint.config.js` 提示文案、根与组件 README 的开发说明。

## 验证（2026-11-18）

- `npm run build`、`npm run typecheck`（含 `vue-tsc`）、`npm run lint` 均通过；`npm run test` 66/66 通过。
- `npm run dev`：日志显示 API 以"仅 JSON 接口"启动、Vite 就绪后才打印地址；`4317` 的 `/` 返回 404 + `"静态页面未启用：开发时请使用 Vite 开发服务器"`，`/api/openapi.json`、`/api/projects` 返回 200。
- `5173`：`/` 200、`/lib/client.ts` 200（由 Vite 提供，未被代理吞掉）、`/api/projects` 200（代理通）；无头浏览器抓取 `#app` 已渲染出工作区 DOM，与修复前空白形成对照。
- `npm run dev:api`：仍从 `dist/web` 提供同源页面，`/` 200 `text/html`、`/assets/*` 200，打包页面 `#app` 正常渲染。
- 参数边界：`list --no-static` 报"仅用于 web"；`web --help` 列出 `--no-static`。

## 剩余事项

- dev 下 4317 未做说明页，只返回 JSON 404 与文案，避免多维护一份页面；若日后直接访问造成困惑再补。
- 代理未收紧到后端真实路由清单，改写目录后不再冲突；新增前端目录只要不以 `api` 开头即可。
- 包拆分提议仍待批准，见 [package-split](package-split.md)；本次只解决 dev 耦合，未改变单包结构。

