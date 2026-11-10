import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { IdentityLookup, Task } from './types.js';

export class Store implements IdentityLookup {
  private constructor(private db: DatabaseSync | undefined) {}

  static async open(file: string, readOnly: boolean): Promise<Store> {
    if (readOnly && !existsSync(file)) return new Store(undefined);
    const { DatabaseSync } = await import('node:sqlite');
    if (!readOnly) mkdirSync(path.dirname(file), { recursive: true });
    const db = new DatabaseSync(file, { readOnly });
    if (!readOnly) {
      db.exec(`CREATE TABLE IF NOT EXISTS tasks (
      project_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      relative_directory TEXT NOT NULL,
      title TEXT NOT NULL,
      state TEXT,
      next_step TEXT NOT NULL,
      priority TEXT,
      PRIMARY KEY (project_id, task_id)
    )`);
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
}
