import { loadConfig, selectProjects } from '../config.js';
import { discover } from '../packages.js';
import { collectMaterials } from '../materials.js';
import { Store } from '../store.js';
import { FeishuClient } from '../adapters/feishu/client.js';
import { FeishuPublisher } from '../adapters/feishu/publish.js';
import { credentials } from '../adapters/feishu/config.js';
import { acquireSync, isSyncBusy } from './sync-lock.js';
import { sourceFor } from './feishu-setup.js';
import { filterTasks } from './tasks.js';
import type { Selection, DestinationResult } from '../contracts.js';
import type { SyncResult } from '../sync-state.js';

export function unconfigured(destination: 'git' | 'feishu'): DestinationResult {
  return {
    destination,
    status: 'not_configured',
    lastSuccessAt: null,
    version: null,
    url: null,
    message:
      destination === 'git' ? 'Git 备份执行尚未接入' : '飞书未配置或未启用',
  };
}
export async function persistedResults(
  file: string,
  selection: Selection = {},
) {
  const config = loadConfig(file);
  const selected = selectProjects(config, selection.projectId);
  const store = await Store.open(config.statePath, true);
  try {
    return store
      .results(selection.projectId, selection.taskId)
      .filter(
        (result) =>
          selected.some((project) => project.id === result.projectId) &&
          (!selection.destination ||
            selection.destination === 'all' ||
            result.destination === selection.destination),
      );
  } finally {
    store.close();
  }
}
export async function syncStatus(file: string, selection: Selection = {}) {
  const config = loadConfig(file);
  const projects = selectProjects(config, selection.projectId);
  const running = isSyncBusy(config.statePath);
  const results = (await persistedResults(file, selection)).map((result) =>
    result.status === 'running' && !running
      ? {
          ...result,
          status: 'partial' as const,
          message: '上次同步进程已结束，结果未确认；请重新同步核对',
        }
      : result,
  );
  const destinations: DestinationResult[] = ['git', 'feishu'].map((value) => {
    const destination = value as 'git' | 'feishu';
    const last = results
      .filter((result) => result.destination === destination)
      .sort((a, b) => b.lastAttemptAt.localeCompare(a.lastAttemptAt))[0];
    if (last) return last;
    if (
      destination === 'feishu' &&
      projects.some((project) => project.destinations?.feishu?.enabled)
    )
      return {
        ...unconfigured(destination),
        status: 'pending',
        message: '已启用飞书，尚未发布',
      };
    return unconfigured(destination);
  });
  return {
    running,
    available: projects.some(
      (project) => project.destinations?.feishu?.enabled,
    ),
    destinations,
    results,
    message: running
      ? '正在同步'
      : '最近成功时间仅表示上次发布；预览和查询不联网',
  };
}

export class SyncService {
  constructor(
    private file: string,
    private transport: typeof fetch = fetch,
  ) {}
  start(selection: Selection = {}) {
    const config = loadConfig(this.file);
    selectProjects(config, selection.projectId);
    if (selection.module && selection.unclassified)
      throw new Error('module 与 unclassified 不能同时指定');
    const release = acquireSync(config.statePath);
    const completion = this.execute(selection).finally(release);
    return { completion };
  }
  private async execute(selection: Selection) {
    const config = loadConfig(this.file);
    const projects = selectProjects(config, selection.projectId);
    const store = await Store.open(config.statePath, false);
    const results: SyncResult[] = [];
    try {
      const found = projects.map((project) => discover(project, store));
      const errors = found.flatMap((item) => item.errors);
      const tasks = filterTasks(
        projects,
        found.flatMap((item) => item.tasks),
        selection,
      );
      store.save(tasks);
      if (selection.taskId && !tasks.length)
        errors.push({
          projectId: selection.projectId ?? '*',
          path: '',
          message: '未找到选定任务',
        });
      for (const project of projects) {
        const selected = tasks.filter((task) => task.projectId === project.id);
        let publisher: FeishuPublisher | undefined;
        let initError = '';
        if (
          selection.destination !== 'git' &&
          project.destinations?.feishu?.enabled &&
          selected.length
        ) {
          try {
            // 同步与「全局配置」共用同一份身份解析：appId 与身份来自
            // integrations.feishu，缺省才回落到项目级的旧字段。
            const { source } = sourceFor(
              this.file,
              this.transport,
              project.destinations.feishu.identity,
            );
            publisher = new FeishuPublisher(
              new FeishuClient(
                project.destinations.feishu,
                this.transport,
                undefined,
                source,
              ),
              store,
            );
            await publisher.initialize();
          } catch (error) {
            initError = error instanceof Error ? error.message : String(error);
          }
        }
        if (publisher && !initError)
          for (const task of selected)
            await publisher.publish(
              project,
              task,
              collectMaterials(project, task),
              true,
            );
        for (const task of selected) {
          const destinations =
            selection.destination && selection.destination !== 'all'
              ? [selection.destination]
              : (['git', 'feishu'] as const);
          for (const destination of destinations) {
            if (destination === 'feishu' && publisher && !initError) {
              results.push(
                await publisher.publish(
                  project,
                  task,
                  collectMaterials(project, task),
                ),
              );
            } else {
              const previous = store
                .results(project.id, task.taskId)
                .find((row) => row.destination === destination);
              const result: SyncResult = {
                ...unconfigured(destination),
                projectId: project.id,
                taskId: task.taskId,
                lastAttemptAt: new Date().toISOString(),
                lastSuccessAt: previous?.lastSuccessAt ?? null,
                url: previous?.url ?? null,
                status:
                  initError && destination === 'feishu'
                    ? 'failed'
                    : 'not_configured',
                message:
                  initError && destination === 'feishu'
                    ? initError
                    : unconfigured(destination).message,
                parts: {
                  fields: 'pending',
                  body: 'pending',
                  attachments: 'pending',
                },
                files: [],
              };
              store.saveResult(result);
              results.push(result);
            }
          }
        }
      }
      return {
        ok:
          errors.length === 0 &&
          results.some((row) => row.status === 'success') &&
          results.every(
            (row) =>
              row.status === 'success' ||
              ((!selection.destination || selection.destination === 'all') &&
                row.status === 'not_configured'),
          ),
        results,
        errors,
      };
    } finally {
      store.close();
    }
  }
}

export function feishuPreview(
  config: import('../adapters/feishu/config.js').FeishuConfig | undefined,
) {
  if (!config?.enabled)
    return { status: 'not_configured', message: '飞书未配置或未启用' };
  const present = credentials(config);
  return {
    status: 'pending',
    message:
      present.appIdPresent && present.appSecretPresent
        ? '将发布任务字段、逐文件正文、图片、原生 Mermaid 与必要附件；普通引用与外部目录只降级为路径说明，超过 20 MB 或必要材料缺失报告具体缺口'
        : '已启用，缺少运行凭据；预览不连接飞书',
  };
}
