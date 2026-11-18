import { fieldPlan, fieldTypes, type FieldName } from './config.js';
import {
  FeishuClient,
  FeishuError,
  identifier,
  object,
  rows,
} from './client.js';

export interface TableSummary {
  id: string;
  name: string;
}

export interface RemoteField {
  id: string;
  name: string;
  type: number;
  description: string;
}

/** 云空间目录里的一个条目；只保留能作为目的地的类型，其余在适配层就被过滤。 */
export interface DriveFile {
  token: string;
  name: string;
  kind: 'folder' | 'base';
  url?: string;
}

export interface FieldMapping {
  fieldIds: Partial<Record<FieldName, string>>;
  /** 远端缺少的受管列，按创建顺序 */
  missing: FieldName[];
  /** 已绑定但类型与发布要求不符，需要在发布前修正 */
  mismatched: {
    key: FieldName;
    fieldId: string;
    expected: number;
    actual: number;
  }[];
  /** 未被任何受管列使用的远端字段，用于提示而不是自动接管 */
  unused: { id: string; name: string }[];
}

function description(value: unknown): string {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return '';
  const text = (value as Record<string, unknown>).text;
  return typeof text === 'string' ? text : '';
}

function canonical(descriptionText: string): string {
  // 既有表把规范键名写在字段说明里，可能附带说明文字，如 "priority；空值代表未标注"。
  const head = descriptionText.split(/[；;，,\s]/)[0] ?? '';
  return head.trim().toLowerCase();
}

const planByKey = new Map(fieldPlan.map((item) => [item.key, item]));
const knownKeys = new Set(fieldPlan.map((item) => item.key as string));

/**
 * 字段映射：先按字段说明里的规范键名，再按约定中文名，最后不做猜测。
 * 同一远端字段不会被两个受管列占用。
 */
export function mapFields(fields: RemoteField[]): FieldMapping {
  const fieldIds: Partial<Record<FieldName, string>> = {};
  const mismatched: FieldMapping['mismatched'] = [];
  const used = new Set<string>();
  const byKey = new Map<FieldName, RemoteField>();
  for (const field of fields) {
    const key = canonical(field.description);
    if (!knownKeys.has(key)) continue;
    const existing = byKey.get(key as FieldName);
    if (!existing) byKey.set(key as FieldName, field);
  }
  for (const item of fieldPlan) {
    const byDescription = byKey.get(item.key);
    const byName = fields.find(
      (field) => field.name.trim().toLowerCase() === item.name.toLowerCase(),
    );
    const field = byDescription ?? byName;
    if (!field || used.has(field.id)) continue;
    used.add(field.id);
    fieldIds[item.key] = field.id;
    const expected = fieldTypes[item.key];
    if (field.type !== expected)
      mismatched.push({
        key: item.key,
        fieldId: field.id,
        expected,
        actual: field.type,
      });
  }
  return {
    fieldIds,
    missing: fieldPlan
      .filter((item) => item.required && !fieldIds[item.key])
      .map((item) => item.key),
    mismatched,
    unused: fields
      .filter((field) => !used.has(field.id))
      .map((field) => ({ id: field.id, name: field.name })),
  };
}

export class Setup {
  constructor(private client: FeishuClient) {}

  /** 云空间根目录 token；应用身份与用户身份都可用，用于从"我的空间"开始浏览。 */
  async root(): Promise<string> {
    const data = await this.client.request(
      'GET',
      '/drive/explorer/v2/root_folder/meta',
      undefined,
      true,
    );
    return identifier(data.token ?? data.id);
  }

  /**
   * 列出目录内容。只返回文件夹与多维表格：
   * 快捷方式指向多维表格时按目标 token 走，避免用户选中后才发现解析不了。
   */
  async files(folderToken: string): Promise<{
    entries: DriveFile[];
    ignored: number;
  }> {
    // 只按修改时间倒序，不传名称排序：drive/v1/files 只接受 EditedTime/CreatedTime。
    const items = await this.client.list(
      `/drive/v1/files?folder_token=${encodeURIComponent(folderToken)}&page_size=200&order_by=EditedTime&direction=DESC`,
      'files',
    );
    const entries: DriveFile[] = [];
    let ignored = 0;
    for (const item of items) {
      const type = typeof item.type === 'string' ? item.type : '';
      const shortcut =
        item.shortcut_info && typeof item.shortcut_info === 'object'
          ? (item.shortcut_info as Record<string, unknown>)
          : undefined;
      const target = shortcut ? String(shortcut.target_type ?? '') : type;
      if (type === 'folder') {
        entries.push({
          token: identifier(item.token),
          name: typeof item.name === 'string' ? item.name : '',
          kind: 'folder',
          ...(typeof item.url === 'string' ? { url: item.url } : {}),
        });
        continue;
      }
      if (target === 'bitable') {
        entries.push({
          token: identifier(
            shortcut ? (shortcut.target_token ?? item.token) : item.token,
          ),
          name: typeof item.name === 'string' ? item.name : '',
          kind: 'base',
          // 快捷方式保留原链接：wiki 托管的表格要靠链接里的 token 继续解析。
          ...(typeof item.url === 'string' ? { url: item.url } : {}),
        });
        continue;
      }
      ignored += 1;
    }
    return {
      entries,
      ignored,
    };
  }

  async tables(appToken: string): Promise<TableSummary[]> {
    const items = await this.client.list(
      `/bitable/v1/apps/${encodeURIComponent(appToken)}/tables?page_size=100`,
    );
    return items.map((item) => ({
      id: identifier(item.table_id),
      name: identifier(item.name),
    }));
  }

  async fields(appToken: string, tableId: string): Promise<RemoteField[]> {
    const items = await this.client.list(
      `/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/fields?page_size=100`,
    );
    return items.map((item) => ({
      id: identifier(item.field_id),
      name: identifier(item.field_name),
      type: typeof item.type === 'number' ? item.type : 0,
      description: description(item.description),
    }));
  }

  /** 创建受管列；调用方必须先让用户确认，不在连接检查里隐式执行。 */
  async createFields(
    appToken: string,
    tableId: string,
    keys: FieldName[],
  ): Promise<FieldName[]> {
    const created: FieldName[] = [];
    for (const key of keys) {
      const plan = planByKey.get(key);
      if (!plan) continue;
      await this.client.request(
        'POST',
        `/bitable/v1/apps/${encodeURIComponent(appToken)}/tables/${encodeURIComponent(tableId)}/fields`,
        {
          field_name: plan.name,
          type: fieldTypes[key],
          description: { text: key },
          ...(plan.select
            ? { property: { options: plan.select.map((name) => ({ name })) } }
            : {}),
        },
        true,
      );
      created.push(key);
    }
    return created;
  }

  /** 在多维表格里新建数据表；新表只带默认视图，受管列随后单独创建。 */
  async createTable(appToken: string, name: string): Promise<string> {
    const data = await this.client.request(
      'POST',
      `/bitable/v1/apps/${encodeURIComponent(appToken)}/tables`,
      {
        table: { name, default_view_name: '全部任务' },
      },
    );
    return identifier(data.table_id);
  }

  async createBase(
    name: string,
    folderToken: string | undefined,
  ): Promise<{ appToken: string; url?: string }> {
    const data = await this.client.request('POST', '/bitable/v1/apps', {
      name,
      ...(folderToken ? { folder_token: folderToken } : {}),
    });
    const app = object(data.app);
    return {
      appToken: identifier(app.app_token),
      ...(typeof app.url === 'string' ? { url: app.url } : {}),
    };
  }

  async createFolder(
    name: string,
    parent: string,
  ): Promise<{ token: string; url?: string }> {
    const data = await this.client.request(
      'POST',
      '/drive/v1/files/create_folder',
      { folder_token: parent, name },
      true,
    );
    return {
      token: identifier(data.token),
      ...(typeof data.url === 'string' ? { url: data.url } : {}),
    };
  }

  async folder(
    token: string,
  ): Promise<{ token: string; name: string; url?: string }> {
    const data = await this.client.request(
      'POST',
      '/drive/v1/metas/batch_query',
      {
        request_docs: [{ doc_token: token, doc_type: 'folder' }],
        with_url: true,
      },
      true,
    );
    if (rows(data.failed_list ?? []).length)
      throw new FeishuError('无法读取该文件夹，检查协作者权限');
    const meta = rows(data.metas)[0];
    if (!meta || meta.doc_token !== token)
      throw new FeishuError('文件夹元数据缺失或不匹配');
    return {
      token,
      name: typeof meta.title === 'string' ? meta.title : token,
      ...(typeof meta.url === 'string' ? { url: meta.url } : {}),
    };
  }

  /** wiki 链接需要解析为底层文档或多维表格 */
  async wiki(token: string): Promise<{ kind: string; token: string }> {
    const data = await this.client.request(
      'GET',
      `/wiki/v2/spaces/get_node?token=${encodeURIComponent(token)}`,
      undefined,
      true,
    );
    const node = object(data.node);
    return {
      kind: identifier(node.obj_type),
      token: identifier(node.obj_token),
    };
  }

  async base(
    appToken: string,
  ): Promise<{ appToken: string; name: string; url?: string }> {
    const data = await this.client.request(
      'GET',
      `/bitable/v1/apps/${encodeURIComponent(appToken)}`,
      undefined,
      true,
    );
    const app = object(data.app);
    return {
      appToken,
      name: identifier(app.name),
      ...(typeof app.url === 'string' ? { url: app.url } : {}),
    };
  }
}
