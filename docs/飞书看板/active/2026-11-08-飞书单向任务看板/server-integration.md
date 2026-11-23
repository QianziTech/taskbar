# 飞书同步工作流与 TaskBar 服务端接入方案

2026-11-16 实施接续：用户已选择自建应用身份并授权本地代码实施。开发分支已接通 F1/F2 和 F3 本地 CLI/Web，共用同步按 B1 契约落地；下文保留设计依据，当前使用方式以组件 README 为准。用户 OAuth、Git 适配和正式资源/查看者验收仍待实施或验证。

日期：2026-11-15。用户要求总结已验证样例、明确 TaskBar 服务端鉴权与接入。本文件为拟实施设计；命令、接口和配置除明确标注现有者外均尚未实现，不可直接粘贴到当前配置使用。实验结果见 [experiments](experiments.md)，发布规则见 [plan §4](plan.md#4-飞书发布适配层与多文件正文)。

## 1. 当前实现与本轮选择

当前服务端是 `packages/taskbar-cli` 内置的本地 HTTP 服务，不是规划中的 Hub：

- `src/server/http.ts` 的 `startWeb` 监听 `127.0.0.1`，默认端口由系统分配；校验 Host，非 GET/HEAD 请求要求同源 Origin 和 JSON，前端请求只访问同源服务。
- `src/config.ts` 从 `~/.taskbar/config.json` 或 `--config` 读取项目配置，严格拒绝未知字段；目前不支持 `destinations`，必须修改解析与配置写回后才能接入。
- `src/application/tasks.ts` 已提供任务查询、材料范围和离线预览；`src/server/routes.ts` 的 `POST /api/sync` 仍返回 501，status 是未接入结果。`src/api/schemas.ts` 是 Web API 类型生成入口。
- 单份真实样例已完成：README 逐文件转换为 Docx，Mermaid 创建为原生画板并导出图形和源码，图片素材回读一致，同包链接映射到已有远端 Markdown 文件。使用的是用户身份下的 lark-cli 编排，并非独立 Node.js 产品实现。

第一版建议采用“企业自建应用 + 应用身份”的长期运行方式，先验证该身份的 Base、Docx、图片、画板完整链路。它不需要扫码或用户 refresh token，适合后续定时调用。此为设计建议，不代表已经将当前用户身份改成应用身份；实施前由用户选定真实应用和资源归属。若必须继续使用现有用户目录，则选择 §5 的用户 OAuth 分支，只实现选定分支，不同时建设两套账号系统。

## 2. 鉴权边界与凭据归属

| 边界 | 方案 |
| --- | --- |
| 浏览器访问 TaskBar | 继续使用回环监听、精确 Host、同源 Origin 与 JSON 校验；不因飞书接入增加 TaskBar 用户登录系统。此边界信任当前本机用户，不声称能隔离其他本机进程 |
| TaskBar 调用飞书 | Token 只由 Node.js 后端获取与使用；前端只看到连接状态、身份类型、缺口和资源入口 |
| 飞书调用权限 | 应用发布/可用范围、API scope、目标 Base/目录 ACL 三层都要满足；拿到 token 不代表能写目标资源 |
| CLI/Web/定时 | 调用同一应用服务和凭据解析逻辑；相同 `--config`、OS 运行账号、环境变量与用户数据目录，不能分别维护发布状态 |
| 当前试验的 lark-cli | 保留为人工初始化/诊断工具；不解析其私有缓存，不提取现有 DPoP 凭据，不把 CLI XML 标签当作 OpenAPI 参数 |
| 未来远程部署 | 当前方案不允许将监听改为公网或局域网；远程 Hub 的登录/TLS/权限属于后续任务，不由本次接入隐式引入 |

App Secret 由运行 TaskBar 的进程环境提供。配置只存变量名；不进入源码、npm 包、SQLite 结果、资料仓库、前端构建变量或浏览器 localStorage。Web 首期不提供 App Secret 输入/读取接口，只显示指定变量是否可用。修改系统环境后需重启实际服务进程；计划任务必须用同一已配置账号和环境启动，不能假设交互终端环境自动继承。

## 3. 应用身份配置与 Token 生命周期

### 配置形态（拟议）

在已有项目对象中增加以下字段；保留项目 root、docsRoot、modules、materials 等现有选择范围：

```json
{
  "destinations": {
    "feishu": {
      "enabled": true,
      "appToken": "<该项目 Base token>",
      "tableId": "<任务表 ID>",
      "folderToken": "<应用创建的项目根文件夹 token>",
      "documentUrlBase": "https://<实际租户域名>/docx/",
      "identity": {
        "type": "app",
        "appIdEnv": "TASKBAR_FEISHU_APP_ID",
        "appSecretEnv": "TASKBAR_FEISHU_APP_SECRET"
      },
      "fieldIds": {
        "project_id": "<field_id>",
        "task_id": "<field_id>",
        "title": "<field_id>",
        "priority": "<field_id>",
        "folder_url": "<field_id>",
        "document_url": "<field_id>"
      }
    }
  }
}
```

`fieldIds` 是节选，完整受管列见 plan §3。`appToken` 是 Base 资源标识，不是 App ID 或访问凭据。`enabled` 缺省为 false，旧配置无 destinations 时本地查询仍正常；配置写入保留 init/modules set 已有字段。服务启动不联网、不上传；缺少凭据只使飞书端未就绪，不应阻断任务查看。语法错误报明确配置错误，网络与目标验证错误按目的地报告。

### 获取与续期

截至本次官方文档，推荐 `POST https://accounts.feishu.cn/oauth/v3/token`，`grant_type=client_credentials`，通过 `client_id` 与 `client_secret` 获取应用 token；响应读取 `access_token`、`expires_in` 和实际 `scope`。旧 `/auth/v3/tenant_access_token/internal` 已标记历史接口，其 `tenant_access_token/expire` 响应不能与 v3 混用。[A1]

实现时选择一种官方支持的客户端认证方式，不同时提交 Basic 和 body secret；优先标准表单编码。Token 在进程内按实际过期时间缓存（可提前 60 秒刷新），同进程并发请求复用同一刷新 Promise。应用身份没有用户 refresh token，过期重新获取；进程退出后不需持久化 access token。JWT 视为不透明字符串，不自行解析其签名或硬编码长度/两小时有效期。

认证过期可清缓存后取新 token；缺 scope、ACL、应用停用或错误凭据不循环重试，不自动换身份。业务写请求若结果未知，先按稳定映射查询再决定重试，不能因重新取 token 无条件重复创建对象。

## 4. 首次接入与权限验证

1. **选应用与身份**：由用户指定企业自建应用，确认安装/发布状态和可用范围；当前 `QZCLI Pro` 仅作为已用试验应用的事实，不自动选为生产目标。用户身份已获授权不证明应用身份拥有相同 scope。
2. **开通实际接口权限**：按最终采用的公开 API 文档申请记录读写、字段/表读取、Docx 创建/编辑/读取、目录创建/读取、素材上传/下载、画板创建/读取及后续必要更新权限。初始化建表/字段权限与日常发布权限分开；不申请聊天、通讯录搜索等无关能力。
3. **确定项目资源**：填入或经用户授权一次性创建 Base、任务表、字段和项目根目录。应用身份的 Docx 创建接口只允许应用创建的文件夹；旧用户创建目录不能未经验证直接复用，也不通过切身份绕过。[A4] 新应用根目录需明确授予真实查看者访问权，再用实际账号检查 Base、正文和附件。
4. **配置本机运行环境**：设置两个凭据环境变量，再在所选配置的项目中保存上节连接参数。迁移到其他机器或 OS 账号时重新提供环境/资源权限，不复制源码中的凭据。示例资源不自动转正或迁移。
5. **测试连接（只读）**：显式按钮/CLI 检查 token、Base/Table、完整字段 schema、根目录元数据与清单，并按 field_id 核对类型。scope 能从 token 确认的才报告已授予；ACL 读通过不证明写通过，未知能力显示“待试点验证”。
6. **试点发布（写入）**：用户显式保存 enabled=true（这一步不上传），仅选择一个真实任务，预览范围后点击同步；创建任务子目录、独立 Docx、图片、Mermaid 并回读。为普通“测试连接”偷偷建空文件不是允许的行为。
7. **常规同步**：试点确认后再按用户选择扩大任务范围；保存配置/启用自身不触发同步。enabled=false 时任何同步入口都跳过该目的地，显式指定它则返回未启用；定时机制另按已授权任务接入相同函数。

本次试验的 `space:document:retrieve` 缺口和 `search:docs:read` 待审批见 experiments；后续先实时核对。优先在已知根目录按稳定对象查询，不把全局文档搜索设为必需权限。精确 scope 以选定公开 API 的“支持身份/权限”字段为准，尤其不能将 Base v3 CLI scope 直接套到 bitable v1 产品接口。

### 页面设置与拟议接口

项目详情增加“飞书连接”：身份类型、App ID 环境变量名/Secret 环境变量名、Base/Table/根目录、字段映射、启用开关、连接状态。操作者看到“未配置 / 缺运行凭据 / 连接检查通过 / 权限不足 / 待试点验证”等具体提示；连接就绪与上次同步成功是不同信息。

| 拟议接口 | 职责与返回 |
| --- | --- |
| `GET /api/integrations/feishu?projectId=...` | 本机配置的非密钥字段、身份类型、是否存在所需凭据、最近连接诊断；不自动联网 |
| `PUT /api/integrations/feishu` | 保存选定项目的非密钥配置；校验字段/资源标识、保留其他配置，不创建远端资源；同步占用时返回 409 |
| `POST /api/integrations/feishu/check` | 以保存配置显式执行只读连接检查；返回分项结果与缺口，不返回 token |
| 现有 `POST /api/sync/preview` | 继续离线展示选定任务、目的地、拟转换文件及已知缺口 |
| 现有 `POST /api/sync`、`GET /api/sync/status` | 由 B1 接通共用执行/状态；POST 202、占用 409，结果按任务/目的地持久化，不另建飞书同步路由 |

CLI 拟提供 `taskbar feishu configure --project <id>` 与 `taskbar feishu check --project <id>`，复用相同应用服务；日常执行沿用 `taskbar sync --destination feishu --project <id>`。均支持显式 `--config`；当前这些接入命令尚不存在。CLI 直接调用业务层，不依赖启动 Web。

所有新增 HTTP schema 进入 `src/api/schemas.ts` 并通过 `npm run openapi` 生成页面类型。API 不接受浏览器任意指定本机凭据文件路径、任意上游请求地址或飞书凭据；固定官方 API 主机，链接展示使用校验过的实际租户域名。异常只返回脱敏操作/资源/错误，不将 token 端点原始响应及请求头转发前端。

## 5. 保留现有用户资源时的 OAuth 备选分支

此分支仅在用户选定 `identity.type=user` 后实施，不是应用身份首版的前置。不复用 CLI 的 device code 或官方 MCP 的 Public Client 配置；普通自建应用为 Confidential Client，v3 换码仍需其 App Secret。[A2]

1. 使用同一自建应用，在开发者后台登记固定回调 URL（例如 `http://127.0.0.1:41739/api/integrations/feishu/oauth/callback`）。默认随机 Web 端口不能当作已登记回调；用户分支用明确固定 `taskbar web --port 41739`，端口占用时报错。官方文档有 localhost 回调样例，最终精确地址须在目标应用验证通过。[A2][A3]
2. 页面通过同源 POST 发起授权；后端生成单次随机 state，绑定所选项目、应用、回调和短期有效期。按官方流程使用 PKCE S256，授权页传 challenge，换码时传对应 verifier；这是协议要求用途，不用于内容指纹。
3. 浏览器打开官方 authorize URL，用户在飞书完成授权；后端仅在固定 GET callback 校验 state、有效期和一次性使用后处理 code。回调允许正常跨站顶层导航，不放松其他写 API 的 Origin 校验；不接受任意 return URL，成功后 303 返回本地设置页，code/token 不进入前端日志。
4. 后端向 v3 token 端点提交 `grant_type=authorization_code`、client_id/secret、code、相同 redirect_uri 及 verifier。需要长期续期时请求 `offline_access` 并核对实际返回 scope；授权被拒、未授予必要能力或用户与预期不符时保持未就绪。[A2][A3]
5. Windows 方案将 refresh token 与必要的 token/期限信息作为一个凭据项保存在当前 OS 用户的系统凭据存储中，配置只保存 credentialRef；不在普通 config/SQLite 明文存放。CLI、Web、定时必须同一 OS 用户。该存储尚未实现，目标平台没有可用存储时明确不支持用户持久登录，不回退到明文文件。
6. 按 expires_in 续期；`grant_type=refresh_token` 的成功结果包含新的 refresh token，旧值立即失效且只能使用一次。[A5] 同一 credentialRef 的 CLI/Web 刷新必须共享最小跨进程占用，取得占用后重读凭据并整体保存新结果再释放；不能只做单进程 Promise。该占用仅服务一次性刷新契约，不新增通用调度系统。
7. 刷新响应丢失、令牌失效/撤销或保存失败时停止盲重试，提示重新授权；不假装旧 refresh token 仍可用。断开仅删除 TaskBar 自有本机凭据并禁用该连接，不删除远端文档或注销 lark-cli；撤销服务端授权由用户在飞书授权管理处理。

用户分支另提供同源 `POST .../oauth/start`、固定 `GET .../oauth/callback` 与 `POST .../disconnect`，CLI 授权入口可以启动同一个短时回环回调服务；刷新与实际 sync 不需要 Web 常驻。它们是可选身份接入 API，不是另一套同步业务 API。

## 6. 飞书同步端到端工作流

```text
本机接入配置 → 显式只读连接检查 → 选任务/材料 → 离线预览 → 用户发起同步
  → B1 共用占用与重新读取源
  → 获取所选身份 token，核对目标/字段及既有映射
  → 按 (project_id, task_id) 找回/创建记录、任务文件夹
  → 为每个选中 Markdown/附件创建或找回独立对象
  → 逐文件转换正文、原生图片、Mermaid 画板、文件/标题链接
  → 写入并回读必要内容，更新受管块；保留稳定 doc/file 身份
  → 保存逐文件结果及字段/正文/附件汇总，更新 Base 入口与说明
  → CLI 输出 / Web 查询持久化结果，释放占用
```

Git 与飞书各自执行、各自记录结果；Git 未配置或失败时飞书仍可执行。记录更新不写人工备注；正式状态仍来自源任务包，飞书编辑不回写。本地文件内容不改，远端转换产物不冒称原始字节。

适配顺序沿成功样例明确为：解析 Markdown AST → 保留正文顺序与软换行 → 按材料边界解析图片 → 收集 Mermaid 源码 → 取得所有选定文件映射 → 生成平台块及图片/画板对象 → 改写已知链接。样例的 XML 是 lark-cli 输入格式；产品应生成已选官方 API 所需的块/素材请求，不能直接将 `<whiteboard>` XML POST 给 Docx 接口。

Mermaid 结果计入 body_status，图片/附件结果计入 attachments_status；必要图文失败时总体为 partial，保留可读旧内容和原代码说明。只有必要交付全部成功才推进 lastSuccessAt；字段写成功、token 成功、画板 token 存在都不是整包成功。创建超时按对象映射恢复，禁止直接新建重复记录；当前样例只证实一次性创建和一次文本块局部修补，图表重复更新还没有验收。

## 7. 落地位置、实施顺序与直接验证

| 位置 | 必要改动 |
| --- | --- |
| `src/types.ts`、`src/config.ts` | destinations.feishu 非密钥配置、enabled/身份校验；保留现有配置写回与本地读取可用性 |
| `src/application/` | 接入配置/check 与 B1 同步编排；供 CLI/HTTP 共用，避免前端承担发布业务 |
| `src/adapters/feishu/` | token/client、字段记录、目录/文档/图片/画板及链接适配；按规模合并文件，不另建 npm 包 |
| `src/store.ts` | 按 plan 增量增加任务/文件映射与目的地结果；不保存 Secret/用户 refresh token |
| `src/api/schemas.ts`、`src/server/routes.ts`、Web | 非密钥接入设置、显式连接检查、同步预览与结果；修改 schema 后生成类型 |
| 组件现有测试 | 模拟 token/平台接口验证行为，相关源码检查；真实资源试点补足权限与阅读证据 |

先用选定身份验证公开 API 能创建同等原生画板与图片；然后实施 F1 的配置/鉴权/连接检查与 B1 共用执行，F2 逐文件转换与映射，最后 F3 Web/CLI/实际查看者联调。若应用身份或公开画板 API 无法复现实验，记录实际缺口并请用户选择用户身份或显式 CLI 依赖；不自动降为截图或切换账号。

直接验证至少包括：旧配置仍可查看；缺 Secret 的连接错误不泄露值；v3 access_token/expires_in 正确解析；Token 过期、缺 scope 与 ACL 分开反馈；测试连接无远端写入；Web 非同源设置/同步被拒绝；CLI/Web 同时写返回 busy；同任务重复发布不重复对象；图片/图表失败为 partial；真实查看者能阅读。用户身份被选中时再增加 state/PKCE/固定回调、一次性刷新竞争、凭据保存失败与重新授权场景。

## 官方依据

2026-11-15 读取官方 Markdown 文档；产品实现前核对所选 API 的身份与权限支持。只将公开事实用于方案，当前账号/资源能力以真实调用为准。

- [A1 自建应用 token（v3）](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/tenant_access_token.md)
- [A2 用户授权码换 token（v3）](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/get-user-access-token-v3.md)
- [A3 获取授权码与 state/PKCE](https://open.feishu.cn/document/common-capabilities/sso/api/obtain-oauth-code.md)
- [A4 创建 Docx 与应用目录限制](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document/create.md)
- [A5 用户 token 刷新（v3）](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/authentication-management/access-token/refresh-user-access-token-v3.md)

授权页部分说明仍提及旧 token 端点，而 v3 文档已明确 PKCE 参数；实施采用 v3 契约并验证完整回合，不将不同版本字段/响应混用。本文不设置真实环境变量、申请权限、修改现有应用配置或启用自动同步。
