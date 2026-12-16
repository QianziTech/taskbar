import { loadConfig, selectProjects } from '../config.js';
import { discover } from '../packages.js';
import { collectMaterials } from '../materials.js';
import { Store } from '../store.js';
import { sourcePath, type SourceRoot } from '../paths.js';
import { statSync } from 'node:fs';
import { FeishuClient } from '../adapters/feishu/client.js';
import { FeishuPublisher } from '../adapters/feishu/publish.js';
import { acquireSync, isSyncBusy } from './sync-lock.js';
import { sourceFor } from './feishu-setup.js';
import { filterTasks } from './tasks.js';
import {
  startRun,
  touch,
  settleRun,
  findTask,
  type FileProgressEvent,
  type SyncRun,
  type SyncTaskProgress,
} from '../sync-progress.js';
import type { Selection, DestinationResult } from '../contracts.js';
import type { SyncResult } from '../sync-state.js';
import type { Materials } from '../types.js';

function sizeOf(root: SourceRoot, file: string): number {
  try {
    return statSync(sourcePath(root, file)).size;
  } catch {
    return 0;
  }
}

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
    const scoped =
      selection.module !== undefined ||
      selection.unclassified ||
      selection.state !== undefined ||
      selection.area !== undefined;
    const tasks = scoped
      ? filterTasks(
          selected,
          selected.flatMap((project) => discover(project, store).tasks),
          selection,
        )
      : undefined;
    const running = isSyncBusy(config.statePath);
    return store
      .results(selection.projectId, selection.taskId)
      .filter(
        (result) =>
          selected.some((project) => project.id === result.projectId) &&
          (!tasks ||
            tasks.some(
              (task) =>
                task.projectId === result.projectId &&
                task.taskId === result.taskId,
            )) &&
          (!selection.destination ||
            selection.destination === 'all' ||
            result.destination === selection.destination),
      )
      .map((result) =>
        result.status === 'running' && !running
          ? {
              ...result,
              status: 'partial' as const,
              message: '上次同步进程已结束，结果未确认；请重新同步核对',
            }
          : result,
      );
  } finally {
    store.close();
  }
}
export async function syncStatus(file: string, selection: Selection = {}) {
  const config = loadConfig(file);
  const projects = selectProjects(config, selection.projectId);
  const running = isSyncBusy(config.statePath);
  const results = await persistedResults(file, selection);
  const destinations: DestinationResult[] = ['git', 'feishu'].map((value) => {
    const destination = value as 'git' | 'feishu';
    const rows = results.filter((result) => result.destination === destination);
    if (rows.length === 1) return rows[0]!;
    if (rows.length) {
      const status = rows.some((row) => row.status === 'running')
        ? 'running'
        : rows.every((row) => row.status === rows[0]!.status)
          ? rows[0]!.status
          : 'partial';
      const successful = rows.filter((row) => row.status === 'success').length;
      const failed = rows.filter((row) => row.status === 'failed').length;
      const detail = rows.find(
        (row) => row.status !== 'success' && row.message,
      );
      return {
        destination,
        status,
        version: null,
        url: null,
        lastSuccessAt:
          status === 'success' && rows.every((row) => row.lastSuccessAt)
            ? rows.map((row) => row.lastSuccessAt!).sort()[0]!
            : null,
        message: `${rows.length} 个任务：成功 ${successful}，失败 ${failed}，其他 ${rows.length - successful - failed}${detail ? `；${detail.taskId}：${detail.message}` : ''}`,
      };
    }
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

/** 最近一次同步的运行进度；进程已退出时如实降级，不伪造成功。 */
export async function syncProgress(
  file: string,
): Promise<{ run: SyncRun | null }> {
  const config = loadConfig(file);
  const store = await Store.open(config.statePath, true);
  try {
    const run = store.latestRun();
    if (!run) return { run: null };
    return { run: settleRun(run, isSyncBusy(config.statePath)) };
  } finally {
    store.close();
  }
}

/**
 * 把逐文件事件折算成任务级进度。上传阶段登记文件清单，
 * 正文阶段只更新「当前文件」，不重复计数。
 */
function recordFile(
  progress: SyncTaskProgress,
  event: FileProgressEvent,
): void {
  if (event.phase === 'body') {
    progress.phase = 'body';
    progress.currentFile = event.status === 'start' ? event.file : null;
    return;
  }
  progress.phase = 'prepare';
  let entry = progress.files.find((file) => file.path === event.file);
  if (!entry) {
    entry = {
      path: event.file,
      bytes: event.bytes,
      status: 'uploading',
      message: '',
    };
    progress.files.push(entry);
  }
  if (event.bytes) entry.bytes = event.bytes;
  if (event.status === 'start') {
    entry.status = 'uploading';
    progress.currentFile = event.file;
  } else {
    entry.status = event.status === 'failed' ? 'failed' : 'success';
    entry.message = event.message;
    progress.currentFile = null;
  }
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
    let run: SyncRun | undefined;
    const flush = () => {
      if (run) store.saveRun(touch(run));
    };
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
      // 材料清单扫描一次：既用于进度里的文件总数，也用于两遍发布，
      // 避免同一轮同步重复读盘导致清单与进度不一致。
      const materialCache = new Map<string, Materials>();
      const materialsFor = (
        project: (typeof projects)[number],
        task: (typeof tasks)[number],
      ) => {
        const key = `${project.id}/${task.taskId}`;
        let found = materialCache.get(key);
        if (!found) {
          found = collectMaterials(project, task);
          materialCache.set(key, found);
        }
        return found;
      };
      run = startRun(
        tasks.map((task) => {
          const project = projects.find((item) => item.id === task.projectId)!;
          return {
            projectId: task.projectId,
            taskId: task.taskId,
            title: task.title,
            files: materialsFor(project, task).files.map((file) => ({
              path: file,
              bytes: sizeOf(project, file),
            })),
          };
        }),
        {
          projectId: selection.projectId ?? null,
          taskId: selection.taskId ?? null,
          destination: selection.destination ?? 'all',
        },
      );
      store.pruneRuns(5);
      flush();
      // 批量同步按任务判断是否需要上传；显式选定任务时始终重新发布正文。
      const incremental = selection.taskId === undefined;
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
        // 第一遍只准备字段与附件，让所有文件先有远端地址；
        // 正文引用的跨任务链接依赖这一遍的结果，因此不合并成单遍。
        if (publisher && !initError)
          for (const task of selected) {
            const progress = run && findTask(run, project.id, task.taskId);
            if (progress) {
              progress.status = 'running';
              progress.phase = 'prepare';
              progress.currentFile = null;
              run.phase = 'prepare';
              flush();
            }
            await publisher.publish(
              project,
              task,
              materialsFor(project, task),
              {
                prepareOnly: true,
                incremental,
                onFiles: (event) => {
                  if (!progress) return;
                  recordFile(progress, event);
                  flush();
                },
              },
            );
          }
        for (const task of selected) {
          const destinations =
            selection.destination && selection.destination !== 'all'
              ? [selection.destination]
              : (['git', 'feishu'] as const);
          const progress = run && findTask(run, project.id, task.taskId);
          const taskResults: SyncResult[] = [];
          for (const destination of destinations) {
            if (destination === 'feishu' && publisher && !initError) {
              if (progress) progress.phase = 'body';
              taskResults.push(
                await publisher.publish(
                  project,
                  task,
                  materialsFor(project, task),
                  {
                    incremental,
                    onFiles: (event) => {
                      if (!progress) return;
                      recordFile(progress, event);
                      flush();
                    },
                  },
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
              taskResults.push(result);
            }
          }
          results.push(...taskResults);
          if (progress) {
            const failed = taskResults.some((row) => row.status === 'failed');
            const succeeded = taskResults.some(
              (row) => row.status === 'success',
            );
            progress.status = failed
              ? 'failed'
              : succeeded
                ? 'success'
                : 'partial';
            progress.phase = 'done';
            progress.currentFile = null;
            // 跳过的任务本轮没有上传任何文件，进度里也不留待上传项。
            if (taskResults.some((row) => row.skipped)) progress.files = [];
            progress.message = taskResults
              .filter(
                (row) =>
                  row.skipped || (row.status !== 'success' && row.message),
              )
              .map((row) => row.message)
              .join('；');
            flush();
          }
        }
      }
      const ok =
        errors.length === 0 &&
        results.some((row) => row.status === 'success') &&
        results.every(
          (row) =>
            row.status === 'success' ||
            ((!selection.destination || selection.destination === 'all') &&
              row.status === 'not_configured'),
        );
      if (run) {
        run.phase = 'done';
        run.finishedAt = new Date().toISOString();
        run.status = ok
          ? 'success'
          : results.some((row) => row.status === 'failed')
            ? 'failed'
            : 'partial';
        run.message = tasks.length
          ? `${tasks.length} 个任务 · ${results.filter((row) => row.status === 'success').length} 项成功`
          : '没有可同步的任务';
        for (const task of run.tasks)
          if (task.status === 'pending') {
            task.status = 'partial';
            task.phase = 'done';
            task.message = '未执行';
          }
        flush();
      }
      return { ok, results, errors };
    } catch (error) {
      if (run) {
        run.phase = 'done';
        run.finishedAt = new Date().toISOString();
        run.status = 'failed';
        run.message = error instanceof Error ? error.message : String(error);
        for (const task of run.tasks)
          if (task.status === 'running' || task.status === 'pending') {
            task.status = 'failed';
            task.phase = 'done';
            task.currentFile = null;
            task.message = run.message;
          }
        flush();
      }
      throw error;
    } finally {
      store.close();
    }
  }
}

export function feishuPreview(
  config: import('../adapters/feishu/config.js').FeishuConfig | undefined,
  present: { appIdPresent: boolean; appSecretPresent: boolean },
) {
  if (!config?.enabled)
    return { status: 'not_configured', message: '飞书未配置或未启用' };
  return {
    status: 'pending',
    message:
      present.appIdPresent && present.appSecretPresent
        ? '将发布任务字段、逐文件正文、图片、原生 Mermaid 与必要附件；普通引用与外部目录只降级为路径说明，超过 20 MB 或必要材料缺失报告具体缺口'
        : '已启用，缺少运行凭据；预览不连接飞书',
  };
}
