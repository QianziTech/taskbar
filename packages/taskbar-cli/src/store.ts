import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { IdentityLookup, Task } from './types.js';
import type { FeishuTaskState, SyncResult } from './sync-state.js';
import type { SyncRun } from './sync-progress.js';

export class Store implements IdentityLookup {
  private constructor(private db: DatabaseSync | undefined) {}

  static async open(file: string, readOnly: boolean): Promise<Store> {
    if (readOnly && !existsSync(file)) return new Store(undefined);
    const { DatabaseSync } = await import('node:sqlite');
    if (!readOnly) mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file, { readOnly });
    if (!readOnly) {
      db.exec(`CREATE TABLE IF NOT EXISTS sync_results (
        project_id TEXT NOT NULL, task_id TEXT NOT NULL, destination TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(project_id, task_id, destination));
        CREATE TABLE IF NOT EXISTS feishu_tasks (
        project_id TEXT NOT NULL, task_id TEXT NOT NULL, data TEXT NOT NULL,
        PRIMARY KEY(project_id, task_id));`);
      db.exec(`CREATE TABLE IF NOT EXISTS tasks (
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      relative_directory TEXT NOT NULL,
      title TEXT NOT NULL,
      state TEXT,
      next_step TEXT NOT NULL,
      priority TEXT,
      PRIMARY KEY (project_id, task_id)
    );
      CREATE TABLE IF NOT EXISTS sync_runs (
      run_id TEXT PRIMARY KEY,
      started_at TEXT NOT NULL,
      data TEXT NOT NULL)`);
      if (
        !db
          .prepare('PRAGMA table_info(tasks)')
          .all()
          .some((column) => column.name === 'priority')
      )
        db.exec('ALTER TABLE tasks ADD COLUMN priority TEXT');
    }
    return new Store(db);
  }

  find(projectId: string, relativeDirectory: string): string | undefined {
    const otherArea = relativeDirectory.replace(
      /\/(active|archive)\/([^/]+)$/,
      (_match, area: string, name: string) =>
        `/${area === 'active' ? 'archive' : 'active'}/${name}`,
    );
    const rows =
      this.db
        ?.prepare(
          'SELECT task_id FROM tasks WHERE project_id = ? AND relative_directory IN (?, ?)',
        )
        .all(projectId, relativeDirectory, otherArea) ?? [];
    if (rows.length > 1)
      throw new Error(
        `同一路径有多个历史身份，请显式设置 taskIdMappings: ${relativeDirectory}`,
      );
    const id = rows[0]?.task_id;
    return typeof id === 'string' ? id : undefined;
  }

  save(tasks: Task[]): void {
    if (!this.db) throw new Error('未打开可写数据库');
    const db = this.db;
    db.exec('BEGIN');
    try {
      const statement =
        db.prepare(`INSERT INTO tasks (project_id, task_id, relative_directory, title, state, next_step, priority)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(project_id, task_id) DO UPDATE SET relative_directory=excluded.relative_directory,
        title=excluded.title, state=excluded.state, next_step=excluded.next_step, priority=excluded.priority`);
      for (const task of tasks) {
        if (!task.conflicts.length)
          statement.run(
            task.projectId,
            task.taskId,
            task.relativeDirectory,
            task.title,
            task.state,
            task.nextStep,
            task.priority,
          );
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  close(): void {
    this.db?.close();
  }

  private hasTable(table: string): boolean {
    return Boolean(
      this.db
        ?.prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name=?",
        )
        .get(table),
    );
  }
  feishu(projectId: string, taskId: string): FeishuTaskState | undefined {
    if (!this.hasTable('feishu_tasks')) return undefined;
    const row = this.db
      ?.prepare(
        'SELECT data FROM feishu_tasks WHERE project_id=? AND task_id=?',
      )
      .get(projectId, taskId);
    return row ? (JSON.parse(String(row.data)) as FeishuTaskState) : undefined;
  }
  saveFeishu(projectId: string, taskId: string, state: FeishuTaskState): void {
    this.db
      ?.prepare(
        'INSERT INTO feishu_tasks VALUES(?,?,?) ON CONFLICT(project_id,task_id) DO UPDATE SET data=excluded.data',
      )
      .run(projectId, taskId, JSON.stringify(state));
  }
  results(projectId?: string, taskId?: string): SyncResult[] {
    if (!this.hasTable('sync_results')) return [];
    return (this.db?.prepare('SELECT data FROM sync_results').all() ?? [])
      .map((row) => JSON.parse(String(row.data)) as SyncResult)
      .filter(
        (row) =>
          (projectId === undefined || row.projectId === projectId) &&
          (taskId === undefined || row.taskId === taskId),
      );
  }
  saveResult(result: SyncResult): void {
    this.db
      ?.prepare(
        'INSERT INTO sync_results VALUES(?,?,?,?) ON CONFLICT(project_id,task_id,destination) DO UPDATE SET data=excluded.data',
      )
      .run(
        result.projectId,
        result.taskId,
        result.destination,
        JSON.stringify(result),
      );
  }
  saveRun(run: SyncRun): void {
    this.db
      ?.prepare(
        'INSERT INTO sync_runs VALUES(?,?,?) ON CONFLICT(run_id) DO UPDATE SET started_at=excluded.started_at, data=excluded.data',
      )
      .run(run.id, run.startedAt, JSON.stringify(run));
  }
  latestRun(): SyncRun | undefined {
    if (!this.hasTable('sync_runs')) return undefined;
    const row = this.db
      ?.prepare('SELECT data FROM sync_runs ORDER BY started_at DESC LIMIT 1')
      .get();
    return row ? (JSON.parse(String(row.data)) as SyncRun) : undefined;
  }
  /** 只保留最近若干次运行，进度不是审计历史。 */
  pruneRuns(keep: number): void {
    if (!this.hasTable('sync_runs')) return;
    this.db
      ?.prepare(
        'DELETE FROM sync_runs WHERE run_id NOT IN (SELECT run_id FROM sync_runs ORDER BY started_at DESC LIMIT ?)',
      )
      .run(keep);
  }
}
