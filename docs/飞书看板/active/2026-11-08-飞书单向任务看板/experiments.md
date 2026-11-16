# 飞书展示实验与当前进度

记录日期：2026-11-15。汇总本会话截至该日已执行的实验；各次操作未单独记录准确时间，不以记录日期冒充全部操作发生日期。以下资源由用户授权，通过 `lark-cli 1.0.98 --as user` 创建，页面结论来自当前企业账号下的 Edge 实际查看。它们不是 TaskBar 同步适配器的输出，也不是整包验收。

## 1. 多维表格与合并正文样例

- [TaskBar · 飞书同步示例](https://dcnvno78mjgq.feishu.cn/base/O9pJbrc3taaAbts9RoEcwtc8nGh)：Base token 为 `O9pJbrc3taaAbts9RoEcwtc8nGh`，任务表 ID 为 `tblkKJDynAiTB5tm`。
- 初始 19 个字段涵盖身份、模块/分类、源状态/展示状态、priority、下一步、正文入口、备份情况及分项发布结果；4 个视图为任务总览、状态看板、按模块查看、同步明细。
- 原任务 ID 与状态沿用源包；未标注优先级保持空值，未伪造备份链接或完整成功时间。后续为目录样例新增“任务文件夹”“README.md”两列；读取时发现用户已有“负责人”列，调整可见列时保留。

| 任务 | 记录 ID | 正文入口及导入范围 |
| --- | --- | --- |
| TB-BOARD-001 | `reczz28ZqSk4fSUA` | [合并 Docx](https://dcnvno78mjgq.feishu.cn/docx/QDSudxH8ToLBq8xnVmqcnHZgnzh)：README、plan、research |
| TB-BACKUP-001 | `reczz28ZqSk4fika` | [合并 Docx](https://dcnvno78mjgq.feishu.cn/docx/DeZRd3YmroZ42OxHlt1cqocxnwe)：README、plan、research |
| TB-PRIORITY-001 | `reczz28ZqSk4dTfo` | [合并 Docx](https://dcnvno78mjgq.feishu.cn/docx/Zp3hdGA7lo9Xt5x3uPTc6JecnFe)：README、verification |

`base +record-list` 回读为 3 条，`has_more=false`；`base +view-list` 确认 4 个视图及分组/可见列。`docs +fetch` 确认各文件章节存在，前两份正文分别读到 6 和 5 个表格。合并样例保留正文内容，但相对链接当时转成源路径说明，范围外材料与附件未上传，正文状态标为部分完成。

该样例验证了用户身份下 Base/Docx 可写和 API 可读，没有验证重复同步、异常恢复、逐文件 Docx 更新或手机阅读。

## 2. 原始 Markdown 目录样例

按用户提出的文件组织方式，创建 [Markdown 示例根目录](https://dcnvno78mjgq.feishu.cn/drive/folder/RxojfPskhlFZ6RdQA95ctW3xnDg)，保留 `docs/飞书看板/active/2026-11-08-飞书单向任务看板/` 层级。目标[任务文件夹](https://dcnvno78mjgq.feishu.cn/drive/folder/KuPTfB3OslxrChdzIu5cVVrKnnd)中分别上传：

| 文件 | 远端入口 | 实验时字节数 | 回读结果 |
| --- | --- | --- | --- |
| README.md | [原文件](https://dcnvno78mjgq.feishu.cn/file/Fs9rbofnUoE7dExR9wWcwi1hnQc) | 7367 | 与上传时本地源文件逐字节一致 |
| plan.md | [原文件](https://dcnvno78mjgq.feishu.cn/file/ReW9bvDFYou43gxHthPciKIOnwe) | 12478 | 与上传时本地源文件逐字节一致 |
| research.md | [原文件](https://dcnvno78mjgq.feishu.cn/file/V579b6VglokmpXxIl7BcWFM4nte) | 9633 | 与上传时本地源文件逐字节一致 |

使用 `drive +create-folder` 分层创建，`markdown +create --file` 上传，`markdown +fetch --output` 下载并直接比较字节，未修改源文件。表格 TB-BOARD-001 行已添加文件夹和 README 入口，旧合并 Docx 留作比较。

README 的 `drive +preview --list-only` 返回空候选列表；这只能说明该接口未提供转换产物，不能据此认定网页不支持 Markdown。后续实际网页已显示 Markdown 标题、表格和任务列表。

本轮文档修改后，上述远端样例保留上传时内容，尚未重新同步；字节一致结论仅针对当时输入。

## 3. 图片、Mermaid 与相对链接实验

选取 [TB-ARCH-001 源 README](../../../任务包接入/active/2026-11-08-本地看板与同步架构收敛/README.md)，其中包含真实 Mermaid 流程图。源包没有图片，另使用项目既有 `output/playwright/taskbar-mermaid-real.png`（同一图的本地渲染截图，12565 字节）作为测试素材；新增测试页明确标注其不属于源包原文，不将补充素材冒称原任务材料。

- [远端任务目录](https://dcnvno78mjgq.feishu.cn/drive/folder/KJcQfH8l0lwx1hdT8xLcGNIGndd)：路径为 `docs/任务包接入/active/2026-11-08-本地看板与同步架构收敛/`。
- 已分别上传 README、plan、research、decisions、implementation、verification 共 6 个原始 Markdown 文件，创建实际测试使用的 assets 子目录。
- [原 README](https://dcnvno78mjgq.feishu.cn/file/RIjhb9RrKonw3TxhGIhcgpZ0nMd)、[独立测试页](https://dcnvno78mjgq.feishu.cn/file/S5n7bLA87oBNknxTsFAc8CbQnUd)、[PNG 文件](https://dcnvno78mjgq.feishu.cn/file/LXxzb6qsBovS7IxBPKxc8lUdnJX)。6 个文件和 PNG 有上传成功响应，但未完成逐字节回读验证。

测试页包含：

```markdown
![相对路径架构图](assets/taskbar-mermaid-real.png)
[同目录 README](README.md)
[飞书 PNG 文件入口](https://dcnvno78mjgq.feishu.cn/file/LXxzb6qsBovS7IxBPKxc8lUdnJX)
![飞书文件 URL 架构图](https://dcnvno78mjgq.feishu.cn/file/LXxzb6qsBovS7IxBPKxc8lUdnJX)
```

另包含从源 README 摘取的 `mermaid` 代码块（`flowchart LR`，CLI/Web/应用层/SQLite/Git/飞书关系），以及两行 Markdown 表格、已勾选/未勾选任务项。

| 测试项 | 当前账号网页实测 | 结论范围 |
| --- | --- | --- |
| 标题、引用、表格、任务列表 | 正常显示；截图可见表格和勾选状态 | 当前样例通过，不代表所有 Markdown 语法 |
| `assets/...png` 相对图片 | 直接显示 `![...](assets/...)` 文本 | 未自动绑定同目录素材 |
| 飞书 `/file/` URL 放入图片语法 | 显示 Markdown 文本及链接，未显示图片 | 普通文件入口未成为可嵌入图片地址；未测试公开图片直链 |
| `mermaid` fenced block | 页面显示 Plain Text 代码块，无流程图 | 原生 `.md` 页面本次未自动转图；不代表 Docx/画板不支持 |
| `README.md` 相对链接 | 浏览器可访问性树中的目标为 `http://readme.md/` | 已发现错误解析，未点击该外部域名 |
| PNG 独立打开 | 已上传，尝试点击前浏览器工具停止 | 没有独立图片打开成功证据 |

浏览器工具因无法可靠确认当前 URL 而停止。此后未绕过限制继续 UI 操作，也未把 TB-ARCH-001 追加到示例表；它目前只在上述文件夹中。页面观察记录在本节，未将截图保存为仓库文件。

## 4. 身份、权限与尚未完成项

- 试验使用企业应用 `QZCLI Pro` 下的用户身份；登录完成后 `auth check` 确认 Base/Docx 创建、记录及视图所需权限，另确认建文件夹和文件上传/下载权限。没有切换个人账号或将 Bot 身份冒充用户身份。
- 授权完成时 `search:docs:read` 仍待管理员审批；读取目录清单遇到 `space:document:retrieve` 缺失。未为此扩大授权；已有明确资源 token 的上传、回读不等于目录恢复能力可用。以上是当时状态，后续实施需要重新核对。
- 当前材料只证明一次性手动创建/上传与有限阅读行为。未完成 TaskBar F1/F2 代码、SQLite 发布映射、长期非交互身份、重复发布、原生图表创建/更新、手机阅读或完整附件验收。

## 5. 对适配方案的影响与下一步

按用户 2026-11-15 的要求，将“飞书提交时适配”记入 [plan §4](plan.md#4-飞书发布适配层与多文件正文)：保持目录和文件划分，在飞书方向逐 Markdown 生成独立 Docx，图片使用原生图片块，Mermaid 采用待实测的原生画板路线，文件和锚点链接按远端映射重写。`.md` 原件保存与云文档阅读是不同交付，不能因上传成功宣称阅读等价。

本节记录时计划使用同一材料验证独立 Docx；后续用户授权“先实现一份看看效果”，已执行范围见下节。公开 API 与 CLI 快捷命令的能力差异仍须确认后再进入产品实现。

## 6. 独立 Docx + 原生图片/画板样例（2026-11-15）

用户授权后，已在 TB-ARCH-001 的既有远端任务文件夹创建 [README.md 原生图文适配样例](https://dcnvno78mjgq.feishu.cn/docx/CCwndkuQ2omjB3xgm5gcXZLJnEf)。这是一次性发布实验，尚未实现 TaskBar 产品适配器。

- 输入为源 README 完整正文与 frontmatter，使用已有 `mdast-util-from-markdown` 解析并转成飞书 XML；原 Mermaid 源码直接写入 `<whiteboard type="mermaid">`，正文同时保留源码供对照。额外 PNG 仍明确标注为同图测试素材，不冒充源 README 自带图片。
- 同包 research/decisions/plan/verification 链接改为先前上传的对应 `.md` 文件入口；范围外引用显示未发布路径。尚未验证跨 Docx 链接和标题锚点跳转。
- `docs +script parse` 返回 `assessment.status=passed`；`docs +create --parent-token KJcQfH8l0lwx1hdT8xLcGNIGndd` 创建成功，返回一个画板块和一个图片块，无局部失败警告。
- 文档 ID：`CCwndkuQ2omjB3xgm5gcXZLJnEf`；画板 token：`ApOlwh73ihM5Uzbrv4Tc5G6anXh`；图片素材 token：`DXCPbST5UopKEmxLD8McCnAbnfe`。
- `whiteboard +export --output-type preview` 成功，已查看服务端导出的图形：CLI、Web、共享服务层、SQLite、Git 和飞书各节点与连线可读。导出画布下方存在较多空白，文档内显示高度仍需网页检查。
- `whiteboard +export --output-type source` 返回 `syntax_type=mermaid` 及原流程图源码，确认并非仅上传一张栅格图。
- `docs +fetch --detail full` 确认正文、图片/画板对象与远端文件链接。发现引用段的软换行在 XML 转换中合并，已用同文档局部 `block_replace` 改为 `<br/>` 并回读验证（文档 revision 5）；产品转换需要保留该类换行。
- `docs +media-download` 下载图片素材为 PNG，12565 字节，与本地源 PNG 直接比较一致。
- 当前浏览器窗口最小化，工具未能读取页面，因此本次证明原生对象创建、服务端图形渲染与素材回读成功，不宣称文档网页布局、手机阅读、点击链接或重复图表更新均已通过。

实验草稿和回读产物在工作区 `draft_0ce0a85f_folder/`，属于本次 CLI 草稿，不是产品源码或自动同步组件；源任务文件未改写。下一步先由用户查看样例布局，再验证图表更新和独立 Node.js API 接入；无需重复创建另一份文档。
