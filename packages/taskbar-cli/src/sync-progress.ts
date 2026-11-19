/**
 * 一次同步运行的可读进度。
 *
 * 与 `sync_results` 的区别：结果记录「这次同步成不成功」，进度记录「正在做什么」。
 * 两者分开保存，进度不是审计日志，只在最近若干次运行内保留。
 */
export type SyncPhase = 'discover' | 'prepare' | 'body' | 'done';
export type SyncRunStatus = 'running' | 'success' | 'partial' | 'failed';
export type SyncTaskStatus =
  | 'pending'
  | 'running'
  | 'success'
  | 'partial'
  | 'failed';
export type SyncFileStatus = 'pending' | 'uploading' | 'success' | 'failed';

export interface SyncFileProgress {
  path: string;
  bytes: number;
  status: SyncFileStatus;
  message: string;
}

export interface SyncTaskProgress {
  projectId: string;
  taskId: string;
  title: string;
  status: SyncTaskStatus;
  phase: SyncPhase;
  /** 当前处理中的文件；阶段切换或任务结束时清空。 */
  currentFile: string | null;
  files: SyncFileProgress[];
  message: string;
}

export interface SyncCounts {
  tasks: number;
  done: number;
  failed: number;
  files: number;
  filesDone: number;
  filesFailed: number;
}

export interface SyncRun {
  id: string;
  startedAt: string;
  updatedAt: string;
  finishedAt: string | null;
  status: SyncRunStatus;
  scope: {
    projectId: string | null;
    taskId: string | null;
    destination: string;
  };
  phase: SyncPhase;
  message: string;
  tasks: SyncTaskProgress[];
  counts: SyncCounts;
}

/** publish 逐文件上报的事件，供 SyncService 折算成任务级进度。 */
export interface FileProgressEvent {
  phase: 'prepare' | 'body';
  file: string;
  bytes: number;
  status: 'start' | 'success' | 'failed';
  message: string;
}

export interface RunTaskSeed {
  projectId: string;
  taskId: string;
  title: string;
  files: { path: string; bytes: number }[];
}

function stamp(): string {
  return new Date().toISOString();
}

export function startRun(
  tasks: RunTaskSeed[],
  scope: SyncRun['scope'],
): SyncRun {
  const now = stamp();
  return {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    startedAt: now,
    updatedAt: now,
    finishedAt: null,
    status: 'running',
    scope,
    phase: 'discover',
    message: '',
    tasks: tasks.map((task) => ({
      ...task,
      status: 'pending',
      phase: 'discover',
      currentFile: null,
      // 先按材料清单铺满文件，总数从第一秒起就是真的，不再随上传进度增长。
      files: task.files.map((file) => ({
        ...file,
        status: 'pending' as const,
        message: '',
      })),
      message: '',
    })),
    counts: {
      tasks: tasks.length,
      done: 0,
      failed: 0,
      files: 0,
      filesDone: 0,
      filesFailed: 0,
    },
  };
}

export function countRun(run: SyncRun): SyncCounts {
  const counts: SyncCounts = {
    tasks: run.tasks.length,
    done: 0,
    failed: 0,
    files: 0,
    filesDone: 0,
    filesFailed: 0,
  };
  for (const task of run.tasks) {
    if (task.status !== 'pending' && task.status !== 'running')
      counts.done += 1;
    if (task.status === 'failed') counts.failed += 1;
    // 正文阶段不重复登记文件，计数仍以「准备」阶段登记的上传项为准。
    for (const file of task.files) {
      counts.files += 1;
      if (file.status === 'success') counts.filesDone += 1;
      if (file.status === 'failed') counts.filesFailed += 1;
    }
  }
  return counts;
}

/** 每次落库前更新计数与时间，保证存下来的就是展示用的形态。 */
export function touch(run: SyncRun): SyncRun {
  run.updatedAt = stamp();
  run.counts = countRun(run);
  return run;
}

/**
 * 进程已退出但进度仍标记运行时，如实降级为「结果未确认」，
 * 不把中断当成成功，也不回写库。
 */
export function settleRun(run: SyncRun, busy: boolean): SyncRun {
  if (run.status !== 'running' || busy) return run;
  return {
    ...run,
    status: 'partial',
    phase: 'done',
    message: '上次同步进程已结束，进度未确认；请重新同步核对',
    tasks: run.tasks.map((task) =>
      task.status === 'running'
        ? {
            ...task,
            status: 'partial',
            phase: 'done',
            currentFile: null,
            message: '结果未确认',
          }
        : task,
    ),
  };
}

export function findTask(
  run: SyncRun,
  projectId: string,
  taskId: string,
): SyncTaskProgress | undefined {
  return run.tasks.find(
    (task) => task.projectId === projectId && task.taskId === taskId,
  );
}
