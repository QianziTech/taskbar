# 飞书同步机制预调研

调研日期：2026-11-10。读取本地源码、已安装 lark-cli 1.0.98 的帮助/能力说明及飞书官方公开文档；未读取账号密钥、验证登录、建表、创建文档或上传资料。以下区分官方接口事实、建议方案和待实测项。

## 本轮范围

任务包接入已成功，下一步采用现有 TB-BACKUP-001 与 TB-BOARD-001。飞书交付仍为每项目独立 Base、任务字段、可阅读的多文件正文与必要附件；Git 是并列目的地，其失败不阻断飞书。原状态与正文不从飞书回写，priority 回传继续留作后续。

## 接口路线比较

| 路线 | 调研结论 | 本轮建议 |
| --- | --- | --- |
| Node.js 直接调用公开 OpenAPI | 有记录查询/写入、字段、Docx 转换/块编辑、素材上传等公开接口；可独立于模型会话运行 | 作为产品实现路线，复用 Node 内置 fetch/FormData；只封装本任务所需 API |
| 调用 lark-cli 快捷命令 | 本机具备 base/docs 快捷命令；CellValue、分页、批量格式与公开 API 不相同，部分命令有额外权限处理 | 用于获授权后的资源初始化和人工诊断；不把交互 MCP 或 CLI 登录缓存当作 TaskBar 的隐含运行依赖 |
| 每次导入 Markdown 生成云文档 | 导入属于异步任务；CLI 的 target-token 追加目标仅声明适用于 bitable，不能据此假定可以稳定覆盖已有 Docx | 不作为持续同步主路径；保留既有 document_id，用块 API 更新 |
| 仅往表格塞正文或贴本机/Git 链接 | 公开记录 API 的文本列不渲染 Markdown；外链不等于飞书持有正文/附件 | 不满足既有完整阅读验收 |

本机 `lark-cli schema bitable.app_table_record.batch_create` 与 `schema docx.document.convert` 返回 Unknown service；`schema drive.files.upload_all` 返回 Unknown method。这只说明该版本的原生 schema 入口未暴露这些操作，不能推断快捷命令或官方 API 不存在。官方 HTML 页面部分无法抽取，已通过官方 llms 索引提供的 `.md` 正文核对，未用第三方文章替代接口契约。

## 已确认的公开 API 机制

| 事项 | 官方事实 | 对计划的影响 |
| --- | --- | --- |
| 稳定字段映射 | 字段查询返回 field_id、field_name 与类型；记录 fields 使用字段名作为键，查询条件也使用 field_name。[F1][F2][F4] | 配置保存 field_id；每轮查询 schema 后解析为当前字段名再调用，不能把本地字段 ID map 直接当请求体 |
| 记录查找 | search 支持 filter、page_token、has_more；单页上限 500。[F2] | 按 project_id/task_id 两个文本字段精确匹配，完整处理分页；零条、唯一、多条分别处理 |
| 批量写入 | 本次官方文档的 batch_create / batch_update 上限为 1,000 条；新增支持 UUIDv4 client_token。[F3] | 第一版建议每批 100 条串行，不追求接口上限；相同请求重试复用平台幂等标识 |
| 与 CLI 差异 | 已读 lark-base skill 的快捷命令单批为 200，单选是字符串数组；公开 API 示例单选为字符串、日期为毫秒时间戳、超链接为 text/link 对象 | 实现和测试固定使用选定的公开 API 契约；不混用两套上限与参数 |
| Markdown 转换 | convert 返回 first_level_block_ids、带父子关系的 blocks；支持标题、段落、列表、代码、引用、待办、图片和表格。[F5] | 多文件按原路径分章节组织；保留明确不支持的内容与限制，不让模型改写任务正文 |
| 转换后的插入 | descendants 接受临时 ID，返回真实块 ID 关系；单次最多 1,000 块。表格转换结果中的只读 merge_info 要移除。[F5][F6] | 按完整子树分批；过大子树需按块接口继续创建，不能任意截断 JSON 数组 |
| 图片 | 创建 Image Block 后，以该 block_id 为 parent_node 上传 docx_image，再 replace_image。[F5][F8] | 转换 Markdown 不等于图片上传成功，图片单独记录结果 |
| 附件 | 创建 File Block 可能返回外层 View Block；应取得内层 File Block ID，上传 docx_file 后 replace_file。[F8] | 不能拿文档 ID 或外层 View ID 代替附件挂载点；按相对路径记录素材映射 |
| 上传大小 | upload_all 素材接口上限 20 MB，更大文件走分片接口；素材与 Drive 普通文件是不同挂载方式。[F7] | 第一阶段先验收小样本；大附件不得静默遗漏，超过当前实现能力时报告 partial 并保留后续交付项 |
| 内容更新 | 新增/删除块是独立操作，删除以子块索引区间表达；编辑接口有原生 client_token 和文档版本参数。[F6][F9] | 同一文档串行；先准备新内容，再移除受管旧内容，不能承诺跨请求事务或绝对无中间状态 |
| 身份与所有者 | tenant_access_token 与 user_access_token 是两种身份。创建 Docx 的官方说明限制应用身份的 folder_token 仅指向应用创建的文件夹。[F10][F11] | 长期运行身份和正文存放位置必须一起选；不能认为 Base 可写就证明任意用户文件夹也可写 |

普通 Drive 上传公开文档本轮未列出覆盖已有 file_token 的请求参数，而本机 CLI shortcut 文档声称支持覆盖。因此不把 CLI 的覆盖语义推定为公共 HTTP 能力；首版附件优先用已明确的 Docx 素材上传与块替换接口。[F7][F12]

## 建议的对象与内容组织

- 每项目一份普通 Base、一张任务表；每任务一个受管 Docx。正文放在该项目确认的文档文件夹中，表格列保存稳定正文入口。
- Base 的目录内嵌 Docx 不是首版依赖。普通 Base 和普通云文档链接已能实现目标，避免将快捷命令专属能力当成必需条件。
- 任务身份一直使用 `(project_id, task_id)`；SQLite 保存当前 Base/Table、record_id、document_id，以及源相对路径对应的章节/图片/附件块与 token。
- Markdown 正文按 README、plan、research 等原文件组织；目录和每个文件标题显示原相对路径。展示转换不能改写源文件；Git 仍保存原始字节。
- 图片在正文内呈现，其他必要附件在 Docx 中可打开/下载。跨文件链接指向已确认的文件章节，跨任务链接只有选定任务有远端映射时才改写；不自动扩展上传范围。
- 云文档受 TaskBar 管理，人工协作备注放在不受管的表格列。首期不合并人工改写的云文档正文。

## 尚未验证的事项

1. 真实租户中 Base、Docx 和附件的操作者权限及目标查看者可达性。不能以应用上传成功替代手机用户阅读验收。
2. 复杂 Markdown、长文档、表格、相对锚点、图片格式和必要附件的实际转换效果；Mermaid 当前作为代码保留并明确限制，不能声称图表已经等价呈现。
3. document_id 映射丢失或创建响应超时后的精确找回。Docx 创建文档没有与记录一样可直接依赖的业务主键约束；需要借助记录中的链接、受管文件夹及稳定身份标记核对，歧义时停止新建。
4. 同一文件块重复上传/替换、素材留存与容量变化，以及大文件分片。先用真实小文件验证，不承诺覆盖普通 Drive 文件的能力。
5. 身份选择：建议长期自动化使用显式授权的自建应用身份；若用户要求继续用户身份，先确认独立进程的 OAuth 获取/刷新途径。两者不得自动切换，也不为短期 token 手写一套通用账号系统。

## 官方来源

以下均在 2026-11-10 读取；接口上限不是对所有快捷命令或未来版本的承诺。

- [F0：官方云文档 API 索引](https://open.feishu.cn/llms-docs/zh-CN/llms-docs.txt)
- [F1：列出字段](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-field/list.md)
- [F2：查询记录](https://open.feishu.cn/document/docs/bitable-v1/app-table-record/search.md)
- [F3：新增多条记录](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/batch_create.md)；[更新多条记录](https://open.feishu.cn/document/server-docs/docs/bitable-v1/app-table-record/batch_update.md)
- [F4：多维表格数据结构](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/bitable/development-guide/bitable-structure.md)
- [F5：Markdown/HTML 转文档块](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/document-docx/docx-v1/document/convert.md)
- [F6：创建嵌套块](https://open.feishu.cn/document/docs/docs/document-block/create-2.md)
- [F7：上传素材](https://open.feishu.cn/document/server-docs/docs/drive-v1/media/upload_all.md)；[素材概述与挂载点](https://open.feishu.cn/document/server-docs/docs/drive-v1/media/introduction.md)
- [F8：文档常见问题，图片/文件插入](https://open.feishu.cn/document/docs/docs/faq.md)；[更新块](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document-block/patch.md)
- [F9：删除块](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document-block/batch_delete.md)
- [F10：创建文档](https://open.feishu.cn/document/server-docs/docs/docs/docx-v1/document/create.md)
- [F11：自建应用获取 tenant_access_token](https://open.feishu.cn/document/server-docs/authentication-management/access-token/tenant_access_token_internal.md)
- [F12：Drive 普通文件上传](https://open.feishu.cn/document/server-docs/docs/drive-v1/upload/upload_all.md)

方案见 [plan.md](plan.md)。现阶段可进入本地代码实现与模拟接口验证的准备；真实目标与身份尚未指定，本轮不进行外部操作。
