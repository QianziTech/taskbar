import { z } from 'zod';
import { feishuConfigSchema } from '../adapters/feishu/config.js';

const text = z.string();
const id = z.string().trim().min(1);
export const selectionSchema = z.strictObject({
  projectId: id.optional(),
  module: id.optional(),
  unclassified: z.boolean().optional(),
  state: id.optional(),
  area: z.enum(['active', 'archive']).optional(),
  taskId: id.optional(),
  destination: z.enum(['git', 'feishu', 'all']).optional(),
});
export const projectQuerySchema = z.strictObject({ projectId: id });
export const taskQuerySchema = projectQuerySchema.extend({ taskId: id });
export const prioritySchema = z.enum(['P0', 'P1', 'P2', 'P3']).nullable();
export const priorityUpdateSchema = taskQuerySchema.extend({
  priority: prioritySchema,
});
export const materialQuerySchema = taskQuerySchema.extend({ path: id });
export const emptyQuerySchema = z.strictObject({});
export const diagnosticSchema = z.object({
  projectId: text,
  path: text,
  message: text,
});
const precision = z.enum(['day', 'minute', 'instant']);
export const taskSchema = z.object({
  projectId: text,
  taskId: text,
  identitySource: z.enum(['frontmatter', 'mapping', 'stored', 'derived']),
  title: text,
  module: text,
  classification: text.nullable(),
  area: z.enum(['active', 'archive']),
  relativeDirectory: text,
  readme: text,
  state: text.nullable(),
  rawState: text.nullable(),
  stateSource: z.enum(['frontmatter', 'body', 'unknown']),
  priority: prioritySchema,
  updatedAt: text.describe(
    '更新时间：updated_at、正文最近更新，缺失或无效时用 README 修改时间',
  ),
  updatedAtSource: z.enum(['frontmatter', 'body', 'file']),
  updatedAtPrecision: precision.describe('day 表示原日历日，忽略 ISO 时间部分'),
  createdAt: text.nullable().describe('立项日 YYYY-MM-DD'),
  createdAtSource: z.enum(['body', 'directory']).nullable(),
  executedAt: text.nullable(),
  executedAtPrecision: precision.nullable(),
  executedAtSource: z.enum(['finish', 'occurrence']).nullable(),
  nextStep: text,
  warnings: z.array(text),
  conflicts: z.array(text),
});
export const materialIssueSchema = z.object({
  path: text,
  reason: text,
  referencedBy: text.optional(),
  referencedByAll: z.array(text).optional(),
});
export const materialsSchema = z.object({
  files: z.array(text),
  excluded: z.array(materialIssueSchema),
  unresolved: z.array(materialIssueSchema),
  references: z
    .array(materialIssueSchema)
    .describe('普通文档或源码引用提示，不影响 completeSelection'),
  completeSelection: z.boolean().describe('必要材料无已知缺口；不代表已同步'),
});
export const destinationResultSchema = z.object({
  destination: z.enum(['git', 'feishu']),
  status: z.enum([
    'not_configured',
    'pending',
    'running',
    'success',
    'partial',
    'failed',
    'source_missing',
    'pending_commit',
    'pending_push',
    'outdated',
  ]),
  lastSuccessAt: text.nullable(),
  version: text.nullable(),
  url: text.nullable(),
  message: text,
});
export const taskListSchema = z.object({
  ok: z.boolean(),
  mode: z.literal('list'),
  taskCount: z.number().int(),
  tasks: z.array(taskSchema),
  errors: z.array(diagnosticSchema),
});
export const taskDetailSchema = z.object({
  task: taskSchema,
  materials: materialsSchema,
  errors: z.array(diagnosticSchema),
  destinations: z.array(destinationResultSchema),
});
export const moduleSummarySchema = z.object({
  directory: text.nullable(),
  name: text,
  description: text,
  taskCount: z.number().int(),
});
export const projectSummarySchema = z.object({
  id: text,
  root: text,
  docsRoot: text,
});
export const projectsSchema = z.object({
  projects: z.array(projectSummarySchema),
});
export const modulesSchema = taskListSchema.extend({
  modules: z.array(moduleSummarySchema),
});
const plannedDestination = z.object({ status: text, message: text });
export const syncPlanSchema = z.object({
  task: taskSchema,
  publishable: z.boolean(),
  fields: z.object({
    project_id: text,
    task_id: text,
    title: text,
    module: text,
    classification: text.nullable(),
    state: text,
    priority: prioritySchema,
    next_step: text,
  }),
  materials: materialsSchema,
  destinations: z.object({
    backup: plannedDestination.optional(),
    feishu: plannedDestination.optional(),
  }),
});
export const syncPreviewSchema = taskListSchema.extend({
  mode: z.literal('dry-run'),
  plans: z.array(syncPlanSchema),
});
export const syncStatusSchema = z.object({
  running: z.boolean(),
  available: z.boolean(),
  destinations: z.array(destinationResultSchema),
  message: text,
  results: z.array(
    destinationResultSchema.extend({
      projectId: text,
      taskId: text,
      lastAttemptAt: text,
      parts: z.object({ fields: text, body: text, attachments: text }),
      files: z.array(
        z.object({
          path: text,
          status: text,
          url: text.nullable(),
          message: text,
        }),
      ),
    }),
  ),
});
const syncPhaseSchema = z.enum(['discover', 'prepare', 'body', 'done']);
export const syncFileProgressSchema = z.object({
  path: text,
  bytes: z.number().int().nonnegative(),
  status: z.enum(['pending', 'uploading', 'success', 'failed']),
  message: text,
});
export const syncTaskProgressSchema = z.object({
  projectId: text,
  taskId: text,
  title: text,
  status: z.enum(['pending', 'running', 'success', 'partial', 'failed']),
  phase: syncPhaseSchema,
  currentFile: text.nullable().describe('当前处理中的文件，空闲时为空'),
  files: z.array(syncFileProgressSchema),
  message: text,
});
export const syncRunSchema = z.object({
  id: text,
  startedAt: text,
  updatedAt: text,
  finishedAt: text.nullable(),
  status: z.enum(['running', 'success', 'partial', 'failed']),
  scope: z.object({
    projectId: text.nullable(),
    taskId: text.nullable(),
    destination: text,
  }),
  phase: syncPhaseSchema,
  message: text,
  tasks: z.array(syncTaskProgressSchema),
  counts: z.object({
    tasks: z.number().int(),
    done: z.number().int(),
    failed: z.number().int(),
    files: z.number().int(),
    filesDone: z.number().int(),
    filesFailed: z.number().int(),
  }),
});
export const syncProgressSchema = z.object({
  run: syncRunSchema.nullable().describe('最近一次同步进度；没有运行时为空'),
});
export const feishuIdentitySchema = z.object({
  kind: z.enum(['app', 'user']),
  appIdPresent: z.boolean(),
  appSecretPresent: z.boolean(),
  secretSource: z.enum(['env', 'file', 'missing']),
  user: z
    .object({
      openId: text,
      name: text.optional(),
      expiresAt: z.number(),
      refreshExpiresAt: z.number(),
      scope: text,
    })
    .nullable(),
});
export const feishuDestinationSchema = z.object({
  id: text,
  name: text,
  enabled: z.boolean(),
  appToken: text.nullable(),
  tableId: text.nullable(),
  folderToken: text.nullable(),
  documentUrlBase: text.nullable(),
  baseUrl: text.nullable(),
  folderUrl: text.nullable(),
  mappedFields: z.number().int(),
});
export const guideStepSchema = z.object({
  id: text,
  title: text,
  status: z.enum(['done', 'todo', 'unknown']),
  detail: text,
});
export const permissionItemSchema = z.object({
  scope: text,
  purpose: text,
  call: text,
  need: z.enum(['required', 'conditional', 'optional']),
  hint: text,
});
export const permissionGroupSchema = z.object({
  id: text,
  title: text,
  detail: text,
  items: z.array(permissionItemSchema),
});
export const feishuIntegrationSchema = z.object({
  appId: text,
  identity: z.enum(['app', 'user']),
  tenantDomain: text,
  env: z.object({ appId: text, appSecret: text }),
  credentials: feishuIdentitySchema,
  scope: text,
  configPath: text,
  credentialsPath: text,
  projects: z.array(feishuDestinationSchema),
  guide: z.array(guideStepSchema),
  permissions: z.array(permissionGroupSchema),
});
export const feishuSettingsSchema = z.object({
  projectId: text,
  config: feishuConfigSchema.nullable(),
  destination: feishuDestinationSchema,
  identity: feishuIdentitySchema,
  diagnostic: z
    .object({ ok: z.boolean(), message: text, checkedAt: text })
    .nullable(),
});
export const feishuUpdateSchema = projectQuerySchema.extend({
  config: feishuConfigSchema,
});
export const feishuIntegrationUpdateSchema = z.strictObject({
  appId: text.optional(),
  identity: z.enum(['app', 'user']).optional(),
  tenantDomain: text.optional(),
  env: z
    .object({ appId: text.optional(), appSecret: text.optional() })
    .optional(),
  appSecret: text.optional(),
});
export const feishuLoginSchema = z.object({
  deviceCode: text,
  userCode: text,
  verificationUrl: text,
  expiresAt: z.number(),
  interval: z.number(),
});
export const feishuLoginCompleteSchema = z.strictObject({ deviceCode: id });
export const feishuTokenSchema = z.strictObject({ accessToken: id });
export const feishuDestinationInputSchema = z.strictObject({
  base: id,
  tableId: id.optional(),
  folder: id,
});
export const feishuImportSchema = feishuDestinationInputSchema.extend({
  projectId: id,
  enabled: z.boolean().optional(),
  createMissingFields: z.boolean().optional(),
});
const materialFieldSchema = z.object({
  id: text,
  name: text,
  type: z.number().int(),
  key: text.nullable(),
});
export const feishuInspectionSchema = z.object({
  base: z.object({
    token: text,
    name: text,
    url: text.nullable(),
  }),
  tables: z.array(z.object({ id: text, name: text })),
  table: z.object({ id: text, name: text }).nullable(),
  fields: z.array(materialFieldSchema),
  mapping: z.object({
    fieldIds: z.record(text, text),
    missing: z.array(text),
    mismatched: z.array(
      z.object({
        key: text,
        fieldId: text,
        expected: z.number().int(),
        actual: z.number().int(),
      }),
    ),
    unused: z.array(z.object({ id: text, name: text })),
  }),
  folder: z.object({ token: text, name: text, url: text.nullable() }),
  documentUrlBase: text,
  issues: z.array(text),
});
export const feishuApplySchema = z.object({
  inspection: feishuInspectionSchema,
  settings: feishuDestinationSchema,
  created: z.array(text),
});
export const feishuCreatedFolderSchema = z.object({
  token: text,
  name: text,
  url: text.nullable(),
});

export const feishuCreatedBaseSchema = z.object({
  appToken: text,
  name: text,
  url: text.nullable(),
  tableId: text.nullable(),
  created: z.array(text),
  missing: z.array(text),
  removed: z.array(text).describe('已删除的飞书默认数据表'),
  residue: z.array(text).describe('未能删除的默认数据表，需人工清理'),
  views: z.object({ configured: z.array(text), issues: z.array(text) }),
});
export const feishuBoardViewsSchema = z.object({
  configured: z.array(text),
  issues: z.array(text),
});

export const feishuCreateFolderSchema = z.object({
  name: text,
  parent: text.optional(),
});

export const feishuCreateBaseSchema = z.object({
  name: text,
  folder: text.optional(),
});

export const feishuDriveSchema = z.object({
  folder: z
    .object({ token: text, name: text, url: text.nullable() })
    .nullable(),
  entries: z.array(
    z.object({
      token: text,
      name: text,
      kind: z.enum(['folder', 'base']),
      url: text.nullable(),
    }),
  ),
  ignored: z.number().int(),
  permission: z.object({ scopes: z.array(text), grantUrl: text }).nullable(),
  message: text.nullable(),
});
export const syncAcceptedSchema = z.object({ accepted: z.literal(true) });
export const errorSchema = z.object({ ok: z.literal(false), error: text });

export type Task = z.infer<typeof taskSchema>;
export type Diagnostic = z.infer<typeof diagnosticSchema>;
export type MaterialIssue = z.infer<typeof materialIssueSchema>;
export type Materials = z.infer<typeof materialsSchema>;
export type Selection = z.infer<typeof selectionSchema>;
export type DestinationResult = z.infer<typeof destinationResultSchema>;
export type TaskList = z.infer<typeof taskListSchema>;
export type TaskDetail = z.infer<typeof taskDetailSchema>;
export type ModuleSummary = z.infer<typeof moduleSummarySchema>;
export type ProjectSummary = z.infer<typeof projectSummarySchema>;
export type SyncPreview = z.infer<typeof syncPreviewSchema>;

// Schemas are the source for runtime input validation, backend DTOs and OpenAPI.
export const schemas = {
  Selection: selectionSchema,
  EmptyQuery: emptyQuerySchema,
  ProjectQuery: projectQuerySchema,
  TaskQuery: taskQuerySchema,
  PriorityUpdate: priorityUpdateSchema,
  MaterialQuery: materialQuerySchema,
  Task: taskSchema,
  Diagnostic: diagnosticSchema,
  MaterialIssue: materialIssueSchema,
  Materials: materialsSchema,
  DestinationResult: destinationResultSchema,
  TaskList: taskListSchema,
  TaskDetail: taskDetailSchema,
  ModuleSummary: moduleSummarySchema,
  ProjectSummary: projectSummarySchema,
  Projects: projectsSchema,
  Modules: modulesSchema,
  SyncPreview: syncPreviewSchema,
  SyncStatus: syncStatusSchema,
  SyncProgress: syncProgressSchema,
  SyncRun: syncRunSchema,
  SyncTaskProgress: syncTaskProgressSchema,
  SyncFileProgress: syncFileProgressSchema,
  FeishuConfig: feishuConfigSchema,
  FeishuSettings: feishuSettingsSchema,
  FeishuUpdate: feishuUpdateSchema,
  FeishuIdentity: feishuIdentitySchema,
  FeishuDestination: feishuDestinationSchema,
  FeishuIntegration: feishuIntegrationSchema,
  FeishuIntegrationUpdate: feishuIntegrationUpdateSchema,
  FeishuLogin: feishuLoginSchema,
  FeishuLoginComplete: feishuLoginCompleteSchema,
  FeishuToken: feishuTokenSchema,
  FeishuDestinationInput: feishuDestinationInputSchema,
  FeishuImport: feishuImportSchema,
  FeishuInspection: feishuInspectionSchema,
  FeishuApply: feishuApplySchema,
  FeishuDrive: feishuDriveSchema,
  FeishuCreatedFolder: feishuCreatedFolderSchema,
  FeishuCreatedBase: feishuCreatedBaseSchema,
  FeishuBoardViews: feishuBoardViewsSchema,
  FeishuCreateFolder: feishuCreateFolderSchema,
  FeishuCreateBase: feishuCreateBaseSchema,
  SyncAccepted: syncAcceptedSchema,
  Error: errorSchema,
};

export const endpoints = {
  projects: {
    method: 'get',
    path: '/api/projects',
    summary: '已登记项目',
    query: emptyQuerySchema,
    response: 'Projects',
  },
  modules: {
    method: 'get',
    path: '/api/modules',
    summary: '项目模块与未分类入口',
    query: projectQuerySchema,
    response: 'Modules',
  },
  tasks: {
    method: 'get',
    path: '/api/tasks',
    summary: '查询当前源任务',
    query: selectionSchema,
    response: 'TaskList',
  },
  task: {
    method: 'get',
    path: '/api/task',
    summary: '任务详情与材料诊断',
    query: taskQuerySchema,
    response: 'TaskDetail',
  },
  priority: {
    method: 'post',
    path: '/api/task/priority',
    summary: '修改任务优先级，写回 README 并刷新本机索引；null 表示未标注',
    body: priorityUpdateSchema,
    response: 'Task',
  },
  material: {
    method: 'get',
    path: '/api/material',
    summary: '读取允许清单内的原件',
    query: materialQuerySchema,
    response: null,
  },
  preview: {
    method: 'post',
    path: '/api/sync/preview',
    summary: '只读同步预览，不写库、不联网',
    body: selectionSchema,
    response: 'SyncPreview',
  },
  sync: {
    method: 'post',
    path: '/api/sync',
    summary: '启动选定任务同步；202 已接受，409 状态库正在使用',
    body: selectionSchema,
    response: 'SyncAccepted',
    status: 202,
  },
  status: {
    method: 'get',
    path: '/api/sync/status',
    summary: '同步能力与持久化结果；最近成功不代表源始终一致',
    query: selectionSchema,
    response: 'SyncStatus',
  },
  progress: {
    method: 'get',
    path: '/api/sync/progress',
    summary: '最近一次同步的逐任务与逐文件进度；进程中断时如实标注',
    query: emptyQuerySchema,
    response: 'SyncProgress',
  },
  feishuSettings: {
    method: 'get',
    path: '/api/integrations/feishu',
    summary: '非密钥飞书配置及凭据是否存在，不联网',
    query: projectQuerySchema,
    response: 'FeishuSettings',
  },
  feishuConfigure: {
    method: 'put',
    path: '/api/integrations/feishu',
    summary: '保存非密钥飞书配置，不上传',
    body: feishuUpdateSchema,
    response: 'FeishuSettings',
  },
  feishuCheck: {
    method: 'post',
    path: '/api/integrations/feishu/check',
    summary: '显式检查鉴权、字段和目录读取，不写远端',
    body: projectQuerySchema,
    response: 'FeishuSettings',
  },
  feishuInspect: {
    method: 'post',
    path: '/api/integrations/feishu/inspect',
    summary: '解析链接并读取表、字段与文件夹，不写远端也不保存',
    body: feishuDestinationInputSchema,
    response: 'FeishuInspection',
  },
  feishuImport: {
    method: 'post',
    path: '/api/integrations/feishu/import',
    summary: '按链接导入项目目的地并自动映射字段；缺字段需显式确认创建',
    body: feishuImportSchema,
    response: 'FeishuApply',
  },
  feishuIntegration: {
    method: 'get',
    path: '/api/settings/feishu',
    summary: '全局飞书接入设置、凭据状态、各项目目的地与权限指南',
    query: emptyQuerySchema,
    response: 'FeishuIntegration',
  },
  feishuIntegrationSave: {
    method: 'put',
    path: '/api/settings/feishu',
    summary: '保存 App ID、身份、租户域名与 App Secret（本机凭据文件）',
    body: feishuIntegrationUpdateSchema,
    response: 'FeishuIntegration',
  },
  feishuClearSecret: {
    method: 'post',
    path: '/api/settings/feishu/clear-secret',
    summary: '删除本机保存的 App Secret，不改其他配置',
    body: emptyQuerySchema,
    response: 'FeishuIntegration',
  },
  feishuLogin: {
    method: 'post',
    path: '/api/settings/feishu/login',
    summary: '发起设备码授权，返回用户需要打开的授权地址',
    body: emptyQuerySchema,
    response: 'FeishuLogin',
  },
  feishuLoginComplete: {
    method: 'post',
    path: '/api/settings/feishu/login/complete',
    summary: '等待用户完成授权并保存用户令牌',
    body: feishuLoginCompleteSchema,
    response: 'FeishuIntegration',
  },
  feishuToken: {
    method: 'post',
    path: '/api/settings/feishu/token',
    summary: '备用入口：粘贴用户访问令牌并读取身份',
    body: feishuTokenSchema,
    response: 'FeishuIntegration',
  },
  feishuLogout: {
    method: 'post',
    path: '/api/settings/feishu/logout',
    summary: '清除本机保存的用户令牌，不影响远端授权',
    body: emptyQuerySchema,
    response: 'FeishuIntegration',
  },
  feishuDrive: {
    method: 'get',
    path: '/api/settings/feishu/drive',
    summary: '只读列出云空间目录，供直接选择多维表格与根文件夹',
    query: z.object({ folder: text.optional() }),
    response: 'FeishuDrive',
  },
  feishuCreateFolder: {
    method: 'post',
    path: '/api/settings/feishu/drive/folder',
    summary: '新建任务根文件夹（显式写操作）',
    query: emptyQuerySchema,
    body: feishuCreateFolderSchema,
    response: 'FeishuCreatedFolder',
  },
  feishuCreateBase: {
    method: 'post',
    path: '/api/settings/feishu/base',
    summary: '新建多维表格并写入受管字段（显式写操作）',
    query: emptyQuerySchema,
    body: feishuCreateBaseSchema,
    response: 'FeishuCreatedBase',
  },
  feishuBoardViews: {
    method: 'post',
    path: '/api/integrations/feishu/views',
    summary: '创建或修复全部任务、状态看板和资料待处理视图',
    body: projectQuerySchema,
    response: 'FeishuBoardViews',
  },
} as const;
