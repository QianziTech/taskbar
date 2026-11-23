/**
 * 飞书接口权限清单的唯一来源。文档 docs/飞书看板/SOP/飞书接入配置指南.md §2.1
 * 与全局配置页的「查看所需权限」都从这里取，避免三处各写一份。
 *
 * need 语义：
 * - required：提交链路必走，缺了会直接失败；
 * - conditional：只在特定动作（建 Base、Mermaid、归档移动）时用到；
 * - optional：能力增强（例如页内浏览选目的地、知识库链接），缺了可以换别的做法。
 *
 * default 表示是否包含在设备码授权的默认申请范围里。默认范围不能随便扩大：
 * 申请了应用未开通的 scope，授权页会直接报错。
 */
export type PermissionNeed = 'required' | 'conditional' | 'optional';

export interface PermissionItem {
  scope: string;
  purpose: string;
  call: string;
  need: PermissionNeed;
  hint?: string;
  default: boolean;
}

export interface PermissionGroup {
  id: string;
  title: string;
  detail: string;
  items: PermissionItem[];
}

export const permissionGroups: PermissionGroup[] = [
  {
    id: 'bitable-views',
    title: '多维表格：任务视图',
    detail:
      '新建看板或点击「配置任务视图」时使用，不在检查连接或日常同步中修改视图。',
    items: [
      {
        scope: 'base:view:read',
        purpose: '查找已有任务视图',
        call: 'GET .../tables/{table}/views',
        need: 'conditional',
        default: true,
      },
      {
        scope: 'base:view:write_only',
        purpose: '创建任务看板、配置筛选与分组',
        call: 'POST/PATCH .../views；PUT /base/v3/bases/{base}/tables/{table}/views/{view}/group',
        need: 'conditional',
        default: true,
      },
    ],
  },
  {
    id: 'bitable-read',
    title: '多维表格：读结构与字段',
    detail: '配置阶段「读取表与字段」与每次提交前的字段校验都会用到。',
    items: [
      {
        scope: 'base:app:read',
        purpose: '读多维表格基本信息',
        call: 'GET /bitable/v1/apps/{app}',
        need: 'required',
        default: true,
      },
      {
        scope: 'base:table:read',
        purpose: '列出数据表',
        call: 'GET /bitable/v1/apps/{app}/tables',
        need: 'required',
        default: true,
      },
      {
        scope: 'base:field:read',
        purpose: '读字段定义、做字段映射',
        call: 'GET .../tables/{table}/fields',
        need: 'required',
        default: true,
      },
    ],
  },
  {
    id: 'bitable-record',
    title: '多维表格：记录读写',
    detail: '按 task_id 查重、新建与更新任务记录。',
    items: [
      {
        scope: 'base:record:retrieve',
        purpose: '按 task_id 检索记录（提交前查重）',
        call: 'POST .../records/search',
        need: 'required',
        // 2026-11-18 实测：这条不补，字段能读、提交必失败。
        hint: 'base:record:read 不覆盖它，缺了报 99991679',
        default: true,
      },
      {
        scope: 'base:record:create',
        purpose: '新建任务记录',
        call: 'POST .../records/batch_create',
        need: 'required',
        default: true,
      },
      {
        scope: 'base:record:update',
        purpose: '更新已有任务记录',
        call: 'PUT .../records/{id}',
        need: 'required',
        default: true,
      },
      {
        scope: 'base:record:read',
        purpose: '读取记录内容（回读与兼容列表接口）',
        call: 'GET .../records',
        need: 'required',
        default: true,
      },
    ],
  },
  {
    id: 'docx',
    title: '云文档：正文',
    detail: '每份 Markdown 一个 Docx；转换、写入与重跑覆盖都在这组。',
    items: [
      {
        scope: 'docx:document:create',
        purpose: '新建正文文档',
        call: 'POST /docx/v1/documents',
        need: 'required',
        default: true,
      },
      {
        scope: 'docx:document.block:convert',
        purpose: 'Markdown 转飞书原生块',
        call: 'POST /docx/v1/documents/blocks/convert',
        need: 'required',
        // 2026-11-18 实测：缺它不会报错退出，只建出空文档。
        hint: '缺这条只能建出空文档，正文始终「部分完成」',
        default: true,
      },
      {
        scope: 'docx:document:readonly',
        purpose: '读正文块（重跑与回读校验）',
        call: 'GET /docx/v1/documents/{id}/blocks',
        need: 'required',
        default: true,
      },
      {
        scope: 'docx:document:write_only',
        purpose: '写、改、删正文块',
        call: 'POST/PATCH/DELETE .../blocks',
        need: 'required',
        default: true,
      },
    ],
  },
  {
    id: 'media',
    title: '素材与图表',
    detail: '图片与附件上传、Mermaid 图表的原生画板。',
    items: [
      {
        scope: 'docs:document.media:upload',
        purpose: '上传正文图片与附件（单文件 ≤ 20 MB）',
        call: 'POST /drive/v1/medias/upload_all',
        need: 'required',
        default: true,
      },
      {
        scope: 'board:whiteboard:node:create',
        purpose: '写入 Mermaid 原生画板',
        call: 'POST /board/v1/whiteboards/{id}/nodes',
        need: 'conditional',
        hint: '没有它 Mermaid 会降级为源码块',
        default: false,
      },
    ],
  },
  {
    id: 'drive',
    title: '云空间：目录与移动',
    detail: '读目录元数据、建任务文件夹、把文档移进任务目录。',
    items: [
      {
        scope: 'drive:drive.metadata:readonly',
        purpose: '读目录与文件元数据（「检查连接」会读根目录）',
        call: 'GET /drive/explorer/v2/meta',
        need: 'required',
        default: true,
      },
      {
        scope: 'space:folder:create',
        purpose: '建任务文件夹',
        call: 'POST /drive/v1/files/create_folder',
        need: 'required',
        default: true,
      },
      {
        scope: 'space:document:move',
        purpose: '把文档移动到任务文件夹',
        call: 'POST /drive/v1/files/{token}/move',
        need: 'conditional',
        hint: '目录重建或归档时才用',
        default: false,
      },
      {
        scope: 'drive:drive:readonly',
        purpose: '页内浏览云空间、直接选目的地',
        call: 'GET /drive/v1/files',
        need: 'optional',
        hint: '与下一条二选一；都没有时只能粘贴链接',
        default: false,
      },
      {
        scope: 'space:document:retrieve',
        purpose: '同上，另一条等效权限',
        call: 'GET /drive/v1/files',
        need: 'optional',
        hint: '与上一条二选一即可',
        default: false,
      },
    ],
  },
  {
    id: 'create',
    title: '新建 Base 与字段（按需）',
    detail: '只在页面里「新建多维表格并写入字段」时需要，已有 Base 可以不开。',
    items: [
      {
        scope: 'bitable:app',
        purpose: '新建多维表格、建表、删表',
        call: 'POST /bitable/v1/apps',
        need: 'conditional',
        hint: '也认它来通过记录检索',
        default: false,
      },
      {
        scope: 'base:field:create',
        purpose: '在表里补受管字段',
        call: 'POST .../tables/{table}/fields',
        need: 'conditional',
        // 保留在默认范围：新建 Base 时一次建好全部受管字段要用到。
        default: true,
      },
    ],
  },
  {
    id: 'wiki',
    title: '知识库链接（可选）',
    detail: '只有当 Base 或文件夹来自知识库时才需要。',
    items: [
      {
        scope: 'wiki:wiki:readonly',
        purpose: '把知识库节点解析成 Base / 文件夹 token',
        call: 'GET /wiki/v2/spaces/get_node',
        need: 'optional',
        hint: '未实测；非知识库资源不用开',
        default: false,
      },
    ],
  },
  {
    id: 'oauth',
    title: '用户身份长期运行',
    detail: '不要 token 手动续期时加这一条。',
    items: [
      {
        scope: 'offline_access',
        purpose: '刷新 user_access_token',
        call: 'OAuth 设备码与刷新',
        need: 'optional',
        hint: '另需在「安全设置」启用刷新 user_access_token',
        default: false,
      },
    ],
  },
];

/** 设备码授权默认申请范围：与清单里 default=true 的项保持一致。 */
export const defaultScopes = permissionGroups
  .flatMap((group) => group.items)
  .filter((item) => item.default)
  .map((item) => item.scope);
