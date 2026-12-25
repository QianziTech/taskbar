import { loadConfig, selectProjects } from '../config.js';
import { discover } from '../packages.js';
import { collectMaterials } from '../materials.js';
import { Store } from '../store.js';
import { sourcePath, type SourceRoot } from '../paths.js';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { FeishuClient } from '../adapters/feishu/client.js';
import { FeishuPublisher } from '../adapters/feishu/publish.js';
import * as git from '../adapters/git.js';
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
import type { Materials, ProjectConfig, Task } from '../types.js';

const gitMissingMessage =
  'Git 目的地未配置：在项目配置添加 destinations.git（workdir、remote、branch）';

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
    message: destination === 'git' ? gitMissingMessage : '飞书未配置或未启用',
  };
}

/** 存档仓受管范围：允许提交的文件清单与逐任务缺失项。 */
interface ManagedGitScope {
  /** 存档仓视角的允许文件清单：只含现存、未排除的材料。 */
  files: string[];
  /** 缺失或不在存档范围内的受管路径（项目视角）。 */
  missing: string[];
  missingByTask: Map<string, string[]>;
  /** 至少有一个受管任务目录或共享材料在存档仓中。 */
  present: boolean;
}

function workdirRelative(
  project: ProjectConfig,
  relative: string,
): string | null {
  const prefix = `${project.docsRoot.replace(/\/+$/, '')}/`;
  const normalized = relative.replaceAll('\\', '/');
  if (!normalized.startsWith(prefix)) return null;
  const inside = normalized.slice(prefix.length);
  return inside || null;
}

/**
 * 受管范围 = 所选任务目录与配置的共享材料，但提交只按材料过滤后的文件清单进行：
 * 被排除的凭据不会被目录级 add 带走，缺失的受管路径按任务单独记录。
 */
function collectGitScope(
  project: ProjectConfig,
  tasks: Task[],
  includeMaterials: boolean,
  materialsFor: (task: Task) => Materials,
): ManagedGitScope {
  const workdir = project.destinations?.git?.workdir;
  const existsInWorkdir = (inside: string) =>
    !workdir || existsSync(path.resolve(workdir, inside));
  const files = new Set<string>();
  const missingByTask = new Map<string, string[]>();
  const allMissing = new Set<string>();

  const missingMaterials: string[] = [];
  let present = false;
  if (includeMaterials) {
    for (const material of project.materials) {
      const inside = workdirRelative(project, material);
      if (inside !== null && existsInWorkdir(inside)) {
        present = true;
        continue;
      }
      missingMaterials.push(material);
      allMissing.add(material);
    }
  }

  for (const task of tasks) {
    const gaps = [...missingMaterials];
    const insideDirectory = workdirRelative(project, task.relativeDirectory);
    if (insideDirectory !== null && existsInWorkdir(insideDirectory)) {
      present = true;
    } else {
      gaps.push(task.relativeDirectory);
      allMissing.add(task.relativeDirectory);
    }
    const taskPrefix = `${task.relativeDirectory}/`;
    for (const file of materialsFor(task).files) {
      if (
        !includeMaterials &&
        file !== task.relativeDirectory &&
        !file.startsWith(taskPrefix)
      )
        continue;
      const inside = workdirRelative(project, file);
      if (inside !== null && existsInWorkdir(inside)) files.add(inside);
    }
    if (gaps.length) missingByTask.set(task.taskId, gaps);
  }
  return {
    files: [...files].sort(),
    missing: [...allMissing],
    missingByTask,
    present,
  };
}

/** 状态只读本机已有的远端 ref，不在轮询里联网 fetch。 */
export async function gitDestinationStatus(
  project: ProjectConfig,
  tasks: Task[],
  includeMaterials = true,
): Promise<DestinationResult> {
  const destination = project.destinations?.git;
  if (!destination) return unconfigured('git');
  try {
    const { head, remoteKnown } = await git.inspect(destination);
    const scope = collectGitScope(project, tasks, includeMaterials, (task) =>
      collectMaterials(project, task),
    );
    if (!scope.present)
      return {
        destination: 'git',
        status: 'source_missing',
        lastSuccessAt: null,
        version: null,
        url: null,
        message: '所选任务目录在存档仓中不存在',
      };
    const paths = scope.files;
    const suffix = scope.missing.length
      ? `；${scope.missing.length} 项受管路径不在存档仓中`
      : '';
    const newest = await git.lastCommit(destination, paths);
    const version = newest?.sha ?? head;
    const url = await git.commitUrl(destination, version);
    const lastSuccessAt = newest?.committedAt ?? null;
    const dirty = await git.changed(destination, paths);
    if (dirty.length)
      return {
        destination: 'git',
        status: 'pending',
        lastSuccessAt,
        version,
        url,
        message: `待备份：${dirty.length} 项受管路径有未提交改动${suffix}`,
      };
    const { ahead, behind } = remoteKnown
      ? await git.counts(destination)
      : { ahead: 0, behind: 0 };
    if (behind > 0)
      return {
        destination: 'git',
        status: 'outdated',
        lastSuccessAt,
        version,
        url,
        message: `远端有更新：落后 ${behind} 个提交，执行同步会先 rebase${suffix}`,
      };
    if (ahead > 0)
      return {
        destination: 'git',
        status: 'pending_push',
        lastSuccessAt,
        version,
        url,
        message: `已提交未推送：${ahead} 个提交待推送${suffix}`,
      };
    if (!remoteKnown)
      return {
        destination: 'git',
        status: 'pending',
        lastSuccessAt,
        version,
        url,
        message: `尚未获取 ${destination.remote}/${destination.branch}，执行同步时先 fetch${suffix}`,
      };
    if (scope.missing.length)
      return {
        destination: 'git',
        status: 'partial',
        lastSuccessAt,
        version,
        url,
        message: `部分完成：${scope.missing.length} 项受管路径不在存档仓中；其余已备份在 ${destination.remote}/${destination.branch}`,
      };
    return {
      destination: 'git',
      status: 'success',
      lastSuccessAt,
      version,
      url,
      message: `已备份在 ${destination.remote}/${destination.branch}`,
    };
  } catch (error) {
    return {
      destination: 'git',
      status: 'failed',
      lastSuccessAt: null,
      version: null,
      url: null,
      message: error instanceof Error ? error.message : String(error),
    };
  }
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
async function selectedTasks(
  config: import('../types.js').Config,
  projects: ProjectConfig[],
  selection: Selection,
): Promise<Task[]> {
  const store = await Store.open(config.statePath, true);
  try {
    return filterTasks(
      projects,
      projects.flatMap((project) => discover(project, store).tasks),
      selection,
    );
  } finally {
    store.close();
  }
}

const gitStatusOrder = [
  'failed',
  'source_missing',
  'pending',
  'outdated',
  'pending_push',
  'partial',
  'not_configured',
  'success',
];

function combineGit(rows: DestinationResult[]): DestinationResult {
  const first = rows[0] ?? unconfigured('git');
  if (rows.length === 1) return first;
  const status =
    gitStatusOrder.find((value) => rows.some((row) => row.status === value)) ??
    first.status;
  const detail = rows.find((row) => row.status === status && row.message);
  return {
    destination: 'git',
    status: status as DestinationResult['status'],
    version: rows.find((row) => row.version)?.version ?? null,
    url: rows.find((row) => row.url)?.url ?? null,
    lastSuccessAt: rows.find((row) => row.lastSuccessAt)?.lastSuccessAt ?? null,
    message: detail?.message ?? first.message,
  };
}

export async function syncStatus(file: string, selection: Selection = {}) {
  const config = loadConfig(file);
  const projects = selectProjects(config, selection.projectId);
  const running = isSyncBusy(config.statePath);
  const results = await persistedResults(file, selection);
  const gitProjects = projects.filter((project) => project.destinations?.git);
  const tasks = gitProjects.length
    ? await selectedTasks(config, gitProjects, selection)
    : [];
  const liveGit = gitProjects.length
    ? combineGit(
        await Promise.all(
          gitProjects.map((project) =>
            gitDestinationStatus(
              project,
              tasks.filter((task) => task.projectId === project.id),
            ),
          ),
        ),
      )
    : undefined;
  const destinations: DestinationResult[] = ['git', 'feishu'].map((value) => {
    const destination = value as 'git' | 'feishu';
    if (destination === 'git' && liveGit) return liveGit;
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
      (project) =>
        project.destinations?.feishu?.enabled || project.destinations?.git,
    ),
    destinations,
    results,
    message: running
      ? '正在同步'
      : 'Git 状态按存档仓提交与远端分支判定；最近成功时间仅表示上次发布',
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

function gitSyncResult(
  project: ProjectConfig,
  task: Task,
  status: SyncResult['status'],
  text: string,
  attemptedAt: string,
  materials: Materials,
  extra: {
    version?: string | null;
    url?: string | null;
    lastSuccessAt?: string | null;
  } = {},
): SyncResult {
  const done = status === 'success';
  return {
    destination: 'git',
    projectId: project.id,
    taskId: task.taskId,
    status,
    lastAttemptAt: attemptedAt,
    lastSuccessAt: extra.lastSuccessAt ?? null,
    version: extra.version ?? null,
    url: extra.url ?? null,
    message: text,
    parts: {
      fields: done ? 'success' : 'pending',
      body: done ? 'success' : 'pending',
      attachments: done ? 'success' : 'pending',
    },
    files: materials.files.map((file) => ({
      path: file,
      status: done ? 'success' : 'pending',
      url: null,
      message: '',
    })),
  };
}

/**
 * 存档仓本身即备份目的地：一次提交覆盖本项目所选任务，记录只由提交承载。
 * 不复制文件，也不产生索引；失败只落到结果里，不在仓内留假成功。
 */
async function backupGit(
  project: ProjectConfig,
  tasks: Task[],
  materialsFor: (task: Task) => Materials,
): Promise<Map<string, SyncResult>> {
  const destination = project.destinations?.git;
  const attemptedAt = new Date().toISOString();
  if (!destination)
    return new Map(
      tasks.map((task) => [
        task.taskId,
        gitSyncResult(
          project,
          task,
          'not_configured',
          gitMissingMessage,
          attemptedAt,
          materialsFor(task),
        ),
      ]),
    );
  const scope = collectGitScope(project, tasks, true, materialsFor);
  const results = (
    status: SyncResult['status'],
    text: string,
    extra: {
      version?: string | null;
      url?: string | null;
      lastSuccessAt?: string | null;
    } = {},
  ) => {
    const mapped = new Map<string, SyncResult>();
    for (const task of tasks) {
      const gaps = scope.missingByTask.get(task.taskId);
      if (gaps?.length && status !== 'failed' && status !== 'source_missing') {
        const message =
          status === 'success'
            ? `部分完成：未备份 ${gaps.join('、')}；其余受管路径已备份`
            : `部分完成：未备份 ${gaps.join('、')}；${text}`;
        mapped.set(
          task.taskId,
          gitSyncResult(
            project,
            task,
            'partial',
            message,
            attemptedAt,
            materialsFor(task),
          ),
        );
        continue;
      }
      mapped.set(
        task.taskId,
        gitSyncResult(
          project,
          task,
          status,
          text,
          attemptedAt,
          materialsFor(task),
          extra,
        ),
      );
    }
    return mapped;
  };
  if (!scope.present)
    return results('source_missing', '所选任务目录在存档仓中不存在');
  let pending: string | undefined;
  try {
    const { head, remoteKnown } = await git.inspect(destination);
    if (!remoteKnown) await git.fetch(destination);
    if ((await git.counts(destination)).ahead > 0) {
      // 推送失败时保留当前工作区，避免每次重试都把新改动积成提交。
      pending = head;
      if (remoteKnown) await git.fetch(destination);
      const { ahead, behind } = await git.counts(destination);
      if (ahead > 0) {
        if (behind > 0) {
          await git.rebaseOntoRemote(destination);
          pending = await git.head(destination);
        }
        await git.push(destination);
        if (!(await git.contains(destination, pending)))
          return results('pending_push', '已有提交尚未确认推送', {
            version: pending,
          });
      }
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (pending)
      return results('pending_push', `已有提交未推送：${text}`, {
        version: pending,
      });
    return results('failed', `存档仓不可用：${text}`);
  }
  // 已有提交处理完毕后，再提交本轮受管改动并对齐远端。
  // 工作区其他未提交改动仍会让 rebase 失败，这正是需要的保护。
  let committed = false;
  const paths = scope.files;
  const dirty = await git.changed(destination, paths);
  if (dirty.length) {
    const subject = `backup(${project.id}): ${tasks
      .map((task) => task.taskId)
      .join(', ')}`;
    const body = `${tasks.map((task) => `- ${task.taskId} ${task.title}`).join('\n')}\n\n同步时间：${attemptedAt}`;
    try {
      committed =
        (await git.commitPaths(destination, paths, subject, body)) !== null;
    } catch (error) {
      return results(
        'failed',
        error instanceof Error ? `提交失败：${error.message}` : String(error),
      );
    }
  }
  let head: string;
  try {
    await git.fetch(destination);
    const { behind } = await git.counts(destination);
    if (behind > 0) await git.rebaseOntoRemote(destination);
    head = await git.head(destination);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    return results(
      committed ? 'pending_push' : 'failed',
      committed ? `已提交未推送：${text}` : text,
      { version: null },
    );
  }
  const { ahead } = await git.counts(destination);
  if (ahead > 0) {
    try {
      await git.push(destination);
    } catch (error) {
      return results(
        'pending_push',
        `已提交未推送：${error instanceof Error ? error.message : String(error)}`,
        { version: head },
      );
    }
  }
  const newest = await git.lastCommit(destination, paths);
  const version = committed || ahead > 0 ? head : (newest?.sha ?? head);
  const onRemote = await git.contains(destination, version);
  const short = version.slice(0, 7);
  if (!onRemote)
    return results('pending_push', `已提交未确认推送：${short}`, { version });
  const url = await git.commitUrl(destination, version);
  return results(
    'success',
    committed || pending ? `已提交并推送 ${short}` : `无变化，已在 ${short}`,
    {
      version,
      url,
      lastSuccessAt: newest?.committedAt ?? attemptedAt,
    },
  );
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
        // Git 备份按项目一次完成：一次提交覆盖本项目所选任务，
        // 避免逐任务提交把同一批文档拆成多条历史。
        const gitResults =
          selection.destination !== 'feishu' &&
          project.destinations?.git &&
          selected.length
            ? await backupGit(project, selected, (task) =>
                materialsFor(project, task),
              )
            : new Map<string, SyncResult>();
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
            } else if (destination === 'git' && gitResults.has(task.taskId)) {
              const result = gitResults.get(task.taskId)!;
              store.saveResult(result);
              taskResults.push(result);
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
              : taskResults.some((row) => row.status === 'partial')
                ? 'partial'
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
