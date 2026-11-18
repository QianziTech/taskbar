import { z } from 'zod';
import { displayStates } from '../../states.js';

const resource = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+$/, '资源 ID 只能包含字母、数字、下划线和短横线');
const environment = z
  .string()
  .regex(/^[A-Za-z_][A-Za-z0-9_]*$/, '请输入环境变量名');
export const fieldTypes = {
  project_id: 1,
  task_id: 1,
  title: 1,
  module: 1,
  classification: 1,
  state: 1,
  display_state: 3,
  priority: 3,
  next_step: 1,
  folder_url: 15,
  document_url: 15,
  backup_url: 15,
  backup_commit: 1,
  backup_status: 3,
  fields_status: 3,
  body_status: 3,
  attachments_status: 3,
  last_sync_at: 5,
  sync_message: 1,
} as const;
export type FieldName = keyof typeof fieldTypes;

/**
 * 受管列的默认名称与创建顺序。飞书表沿用这组中文名，字段说明保存规范键名，
 * 因此自动映射同时支持"说明即键名"与"名称匹配"两种既有表结构。
 */
export const fieldPlan: readonly {
  key: FieldName;
  name: string;
  required: boolean;
  select?: readonly string[];
}[] = [
  { key: 'project_id', name: '项目 ID', required: true },
  { key: 'task_id', name: '任务 ID', required: true },
  { key: 'title', name: '任务标题', required: true },
  { key: 'module', name: '模块', required: true },
  { key: 'classification', name: '分类', required: false },
  { key: 'state', name: '原状态', required: true },
  {
    key: 'display_state',
    name: '任务状态',
    required: false,
    select: displayStates,
  },
  {
    key: 'priority',
    name: '优先级',
    required: true,
    select: ['紧急', '高', '普通', '低'],
  },
  { key: 'next_step', name: '下一步', required: true },
  { key: 'folder_url', name: '任务文件夹', required: true },
  { key: 'document_url', name: '任务正文', required: true },
  { key: 'backup_url', name: '备份链接', required: false },
  { key: 'backup_commit', name: '备份版本', required: false },
  {
    key: 'backup_status',
    name: '备份情况',
    required: false,
    select: ['成功', '部分完成', '未覆盖', '失败', '不适用'],
  },
  {
    key: 'fields_status',
    name: '字段发布',
    required: true,
    select: ['成功', '部分完成', '未覆盖', '失败', '不适用'],
  },
  {
    key: 'body_status',
    name: '正文发布',
    required: true,
    select: ['成功', '部分完成', '未覆盖', '失败', '不适用'],
  },
  {
    key: 'attachments_status',
    name: '附件发布',
    required: true,
    select: ['成功', '部分完成', '未覆盖', '失败', '不适用'],
  },
  { key: 'last_sync_at', name: '最近完整同步', required: true },
  { key: 'sync_message', name: '同步说明', required: true },
];

/**
 * 发布分项状态 → 看板中文文案。库里记机器状态（success/partial/…），
 * 单选列只接受这组固定选项，未识别状态落到「未覆盖」而不是新建选项。
 */
export const statusLabels: Record<string, string> = {
  success: '成功',
  partial: '部分完成',
  failed: '失败',
  pending: '未覆盖',
  not_configured: '不适用',
  source_missing: '失败',
  outdated: '部分完成',
};
export const statusLabel = (value: string): string =>
  statusLabels[value] ?? '未覆盖';

const fieldIds = z
  .strictObject({
    project_id: resource,
    task_id: resource,
    title: resource,
    module: resource,
    classification: resource.optional(),
    state: resource,
    display_state: resource.optional(),
    priority: resource,
    next_step: resource,
    folder_url: resource,
    document_url: resource,
    backup_url: resource.optional(),
    backup_commit: resource.optional(),
    backup_status: resource.optional(),
    fields_status: resource,
    body_status: resource,
    attachments_status: resource,
    last_sync_at: resource,
    sync_message: resource,
  })
  .refine(
    (value) =>
      new Set(Object.values(value)).size === Object.values(value).length,
    'field_id 不得重复',
  );

/**
 * 项目级目的地。运行身份与凭据属于全局集成配置，这里只描述"发布到哪"。
 * `identity` 为 2026-11-16 前旧配置的兼容字段，新写入不再生成。
 */
export const feishuConfigSchema = z.strictObject({
  enabled: z.boolean().default(false),
  appToken: resource,
  tableId: resource,
  folderToken: resource,
  documentUrlBase: z.string().refine((value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        /^(?:[a-z0-9-]+\.)?(?:feishu\.cn|larksuite\.com)$/i.test(
          url.hostname,
        ) &&
        !url.port &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash &&
        url.pathname === '/docx/'
      );
    } catch {
      return false;
    }
  }, '正文地址必须是实际飞书租户的 https://<租户>.feishu.cn/docx/'),
  identity: z
    .strictObject({
      type: z.enum(['app', 'user']),
      appIdEnv: environment.optional(),
      appSecretEnv: environment.optional(),
    })
    .optional(),
  fieldIds,
});
export type FeishuConfig = z.infer<typeof feishuConfigSchema>;

export function parseFeishuConfig(value: unknown): FeishuConfig {
  const result = feishuConfigSchema.safeParse(value);
  if (!result.success)
    throw new Error(
      '飞书配置无效: ' +
        result.error.issues
          .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
          .join('; '),
    );
  return result.data;
}

export function credentials(config: FeishuConfig) {
  return {
    appIdPresent: Boolean(process.env[config.identity?.appIdEnv ?? '']?.trim()),
    appSecretPresent: Boolean(
      process.env[config.identity?.appSecretEnv ?? '']?.trim(),
    ),
  };
}
