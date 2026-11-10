import { z } from 'zod';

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
});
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
    summary: '同步执行（尚未接入，返回 501）',
    body: selectionSchema,
    response: null,
  },
  status: {
    method: 'get',
    path: '/api/sync/status',
    summary: '同步能力与最近结果（当前未接入）',
    query: emptyQuerySchema,
    response: 'SyncStatus',
  },
} as const;
