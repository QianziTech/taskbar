import { taskOrder } from '../shared/activity.js';
import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { loadConfig, selectProjects } from '../config.js';
import { discover } from '../packages.js';
import { collectMaterials } from '../materials.js';
import { sourcePath } from '../paths.js';
import { Store } from '../store.js';
import { writePriorityMetadata } from '../priority.js';
import { parseTaskMarkdown } from '../markdown.js';
import { prioritySchema } from '../api/schemas.js';
import { searchTasks } from '../search.js';
import { moduleChoices, projectChoices } from '../browse.js';
import {
  SyncService,
  syncStatus,
  persistedResults,
  feishuPreview,
  gitDestinationStatus,
  unconfigured,
} from './sync.js';
import { runtimeCredentials } from './feishu-setup.js';
import type { Config, ProjectConfig, Task } from '../types.js';
import type {
  Selection,
  TaskList,
  TaskDetail,
  SyncPreview,
} from '../contracts.js';

function configuredProjects(config: Config, projectId?: string) {
  try {
    return selectProjects(config, projectId, false);
  } catch (error) {
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

function readConfig(file: string) {
  try {
    return loadConfig(file);
  } catch (error) {
    throw new ApplicationError(
      error instanceof Error ? error.message : String(error),
    );
  }
}

export class ApplicationError extends Error {
  constructor(
    message: string,
    public readonly status = 400,
  ) {
    super(message);
  }
}

export function filterTasks(
  projects: ProjectConfig[],
  tasks: Task[],
  selection: Selection,
): Task[] {
  const { module, unclassified, state, area, taskId } = selection;
  if (
    module !== undefined &&
    !projects.some(
      (project) =>
        (project.modules === undefined || project.modules.includes(module)) &&
        (project.moduleDefinitions?.[module] ||
          tasks.some(
            (task) => task.projectId === project.id && task.module === module,
          )),
    )
  )
    throw new ApplicationError(`未找到模块或模块不在配置选定范围内: ${module}`);
  return tasks
    .filter(
      (task) =>
        (module === undefined || task.module === module) &&
        (!unclassified || task.classification === null) &&
        (state === undefined ||
          (state === 'unknown' ? task.state === null : task.state === state)) &&
        (area === undefined || task.area === area) &&
        (taskId === undefined || task.taskId === taskId),
    )
    .sort(taskOrder());
}

export async function queryTasks(
  config: Config,
  projects: ProjectConfig[],
  selection: Selection = {},
  dryRun = false,
): Promise<TaskList> {
  const store = await Store.open(config.statePath, dryRun);
  try {
    const found = projects.map((project) => discover(project, store, !dryRun));
    const errors = found.flatMap((result) => result.errors);
    const allTasks = found.flatMap((result) => result.tasks);
    const tasks = filterTasks(projects, allTasks, selection);
    if (selection.taskId !== undefined && !tasks.length)
      errors.push({
        projectId: selection.projectId ?? '*',
        path: '',
        message: `未找到选定任务: ${selection.taskId}`,
      });
    if (!dryRun) store.save(tasks);
    return {
      ok: errors.length === 0,
      mode: 'list' as const,
      taskCount: tasks.length,
      tasks,
      errors,
    };
  } finally {
    store.close();
  }
}

export function syncPlans(
  config: Config,
  projects: ProjectConfig[],
  tasks: Task[],
): SyncPreview['plans'] {
  // 凭据状态按项目解析一次：离线预览必须与 sourceFor() 使用同一套全局配置、
  // 默认环境变量和本机凭据规则，否则接入完成后仍会误报缺少凭据。
  const credentialsByProject = new Map(
    projects.map((project) => [
      project.id,
      runtimeCredentials(config, project.destinations?.feishu?.identity),
    ]),
  );
  return tasks.map((task) => {
    const project = projects.find((p) => p.id === task.projectId);
    if (!project) throw new ApplicationError('任务项目未登记');
    return {
      task,
      publishable: task.conflicts.length === 0,
      fields: {
        project_id: task.projectId,
        task_id: task.taskId,
        title: task.title,
        module: task.module,
        classification: task.classification,
        state: task.state ?? '待确认',
        priority: task.priority,
        next_step: task.nextStep,
      },
      materials: collectMaterials(project, task),
      // 预览只说明将把哪些受管路径提交到存档仓，不复制文件、不导出索引。
      destinations: {
        backup: project.destinations?.git
          ? {
              status: 'pending',
              message: `将提交受管路径并推送到 ${project.destinations.git.remote}/${project.destinations.git.branch}；不复制文件`,
            }
          : {
              status: 'not_configured',
              message:
                'Git 目的地未配置：在项目配置添加 destinations.git（workdir、remote、branch）',
            },
        feishu: feishuPreview(
          project.destinations?.feishu,
          credentialsByProject.get(project.id) ?? {
            appIdPresent: false,
            appSecretPresent: false,
          },
        ),
      },
    };
  });
}

export class TaskApplication {
  constructor(public readonly configPath: string) {}

  projects() {
    return projectChoices(readConfig(this.configPath));
  }

  async tasks(selection: Selection = {}, dryRun = false) {
    const config = readConfig(this.configPath);
    return queryTasks(
      config,
      configuredProjects(config, selection.projectId),
      selection,
      dryRun,
    );
  }

  /**
   * 只读关键词检索：沿用任务身份、配置范围与退出码语义，不写库、不改源文件。
   * 关键词只负责找包，找到后仍按 README 的目标、范围与验收读取。
   */
  async search(query: string, selection: Selection = {}, limit = 10) {
    const value = query.trim();
    if (!value) throw new ApplicationError('检索需要关键词或任务 ID');
    if (!Number.isInteger(limit) || limit < 1)
      throw new ApplicationError('--limit 必须为正整数');
    const config = readConfig(this.configPath);
    const projects = configuredProjects(config, selection.projectId);
    const result = await queryTasks(config, projects, selection, true);
    const matches = searchTasks(projects, result.tasks, value, limit);
    return {
      ok: result.errors.length === 0,
      mode: 'search' as const,
      query: value,
      matchCount: matches.length,
      results: matches.map((match) => ({
        projectId: match.task.projectId,
        taskId: match.task.taskId,
        title: match.task.title,
        module: match.task.module,
        classification: match.task.classification,
        area: match.task.area,
        state: match.task.state,
        priority: match.task.priority,
        updatedAt: match.task.updatedAt,
        updatedAtPrecision: match.task.updatedAtPrecision,
        updatedAtSource: match.task.updatedAtSource,
        createdAt: match.task.createdAt,
        createdAtSource: match.task.createdAtSource,
        executedAt: match.task.executedAt,
        executedAtSource: match.task.executedAtSource,
        executedAtPrecision: match.task.executedAtPrecision,
        readme: match.task.readme,
        conflict: match.task.conflicts.length > 0,
        exactId: match.exactId,
        score: match.score,
        matched: match.matched,
      })),
      errors: result.errors,
    };
  }

  async modules(projectId: string) {
    const config = readConfig(this.configPath);
    const projects = configuredProjects(config, projectId);
    const project = projects[0];
    if (!project) throw new ApplicationError('未找到项目', 404);
    const result = await queryTasks(config, projects);
    return { ...result, modules: moduleChoices(project, result.tasks) };
  }

  async setPriority(
    projectId: string,
    taskId: string,
    priority: Task['priority'],
  ): Promise<Task> {
    const value = prioritySchema.safeParse(priority);
    if (!value.success)
      throw new ApplicationError('优先级必须为 P0、P1、P2、P3 或 null');
    const config = readConfig(this.configPath);
    const project = configuredProjects(config, projectId)[0];
    if (!project) throw new ApplicationError('未找到项目', 404);
    const store = await Store.open(config.statePath, false);
    try {
      // Resolve identity and read the latest source immediately before the synchronous write.
      const found = discover(project, store);
      const task = found.tasks.find((item) => item.taskId === taskId);
      if (!task) throw new ApplicationError(`未找到可编辑任务: ${taskId}`, 404);
      if (task.conflicts.length)
        throw new ApplicationError(`任务身份冲突: ${taskId}`, 409);
      const file = sourcePath(project, task.readme);
      const original = readFileSync(file, 'utf8');
      const content = writePriorityMetadata(
        original,
        value.data,
        new Date().toISOString(),
      );
      const parsed = parseTaskMarkdown(content);
      if (content !== original) writeFileSync(file, content, 'utf8');
      const updated: Task = {
        ...task,
        priority: parsed.priority,
        warnings: parsed.warnings,
        updatedAtPrecision: parsed.updatedAtPrecision ?? 'instant',
        updatedAtSource: parsed.updatedAt ? parsed.updatedAtSource : 'file',
        updatedAt: parsed.updatedAt ?? statSync(file).mtime.toISOString(),
      };
      try {
        store.save([updated]);
      } catch (error) {
        throw new ApplicationError(
          `原任务优先级已保存，但本机索引更新失败；刷新或重试以同步：${String(error)}`,
          500,
        );
      }
      return updated;
    } finally {
      store.close();
    }
  }

  async detail(projectId: string, taskId: string): Promise<TaskDetail> {
    const stored = await persistedResults(this.configPath, {
      projectId,
      taskId,
    });
    const config = readConfig(this.configPath);
    const projects = configuredProjects(config, projectId);
    const result = await queryTasks(config, projects, { projectId, taskId });
    const task = result.tasks[0];
    if (!task) throw new ApplicationError(`未找到选定任务: ${taskId}`, 404);
    if (task.conflicts.length)
      throw new ApplicationError(`任务身份冲突: ${taskId}`, 409);
    const project = projects[0];
    if (!project) throw new ApplicationError('未找到项目', 404);
    const gitStatus = project.destinations?.git
      ? await gitDestinationStatus(project, [task], false)
      : (stored.find((result) => result.destination === 'git') ??
        unconfigured('git'));
    const feishuStored = stored.find(
      (result) => result.destination === 'feishu',
    );
    return {
      task,
      materials: collectMaterials(project, task),
      errors: result.errors,
      destinations: [
        gitStatus,
        feishuStored ??
          (project.destinations?.feishu?.enabled
            ? {
                ...unconfigured('feishu'),
                status: 'pending' as const,
                message: '飞书已启用，尚无成功记录',
              }
            : unconfigured('feishu')),
      ],
    };
  }

  async materialPath(projectId: string, taskId: string, relative: string) {
    const detail = await this.detail(projectId, taskId);
    if (!detail.materials.files.includes(relative))
      throw new ApplicationError('材料不在该任务允许清单内', 404);
    const project = readConfig(this.configPath).projects.find(
      (p) => p.id === projectId,
    );
    if (!project) throw new ApplicationError('未找到项目', 404);
    return sourcePath(project, relative);
  }

  async material(projectId: string, taskId: string, relative: string) {
    return readFileSync(await this.materialPath(projectId, taskId, relative));
  }

  async preview(selection: Selection = {}): Promise<SyncPreview> {
    const config = readConfig(this.configPath);
    const projects = configuredProjects(config, selection.projectId);
    const result = await queryTasks(config, projects, selection, true);
    const plans = syncPlans(config, projects, result.tasks);
    const selectedPlans = plans.map((plan) => ({
      ...plan,
      destinations:
        selection.destination === 'git'
          ? { backup: plan.destinations.backup }
          : selection.destination === 'feishu'
            ? { feishu: plan.destinations.feishu }
            : plan.destinations,
    }));
    return {
      ...result,
      mode: 'dry-run' as const,
      ok: result.ok && plans.every((plan) => plan.materials.completeSelection),
      plans: selectedPlans,
    };
  }

  syncStatus(selection: Selection = {}) {
    return syncStatus(this.configPath, selection);
  }
  startSync(selection: Selection = {}) {
    return new SyncService(this.configPath).start(selection);
  }
}
