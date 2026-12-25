import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import type {
  Diagnostic,
  IdentityLookup,
  ProjectConfig,
  Task,
} from './types.js';
import { message, posix, sourcePath } from './paths.js';
import { parseTime, compareTime, type TaskTime } from './shared/activity.js';
import { parseTaskMarkdown } from './markdown.js';

function lastExecution(directory: string, log: unknown, warnings: string[]) {
  let latest: TaskTime | undefined;
  let source: Task['executedAtSource'] = null;
  try {
    const name = log ?? 'execution-log.md';
    if (
      typeof name !== 'string' ||
      path.isAbsolute(name) ||
      name.split(/[\\/]/).includes('..')
    )
      throw new Error('execution_log 应为包内相对路径');
    if (log || existsSync(path.join(directory, name))) {
      const content = readFileSync(sourcePath(directory, name), 'utf8');
      // Only complete docgov records qualify. Ignore surrounding notes and broken blocks.
      for (const block of content.split(/^<!-- docgov-execution /m).slice(1)) {
        const end = block.search(/^<!-- \/docgov-execution -->\r?$/m);
        if (end < 0 || !/^\[.+\] -->\r?\n## 执行记录\r?$/m.test(block))
          continue;
        const record = block.slice(0, end);
        const start = parseTime(/^- \*\*发生时间\*\* (.+)$/m.exec(record)?.[1]);
        const finish = parseTime(
          /^- \*\*结束时间\*\* (.+)$/m.exec(record)?.[1],
        );
        const time =
          finish && (!start || compareTime(finish, start) >= 0)
            ? finish
            : start;
        if (!time) continue;
        const order = latest ? compareTime(time, latest) : 1;
        if (order > 0 || (order === 0 && time === finish)) {
          latest = time;
          source = time === finish ? 'finish' : 'occurrence';
        }
      }
    }
  } catch (error) {
    warnings.push('执行日志读取失败：' + message(error));
  }
  return {
    executedAt: latest?.value ?? null,
    executedAtPrecision: latest?.precision ?? null,
    executedAtSource: source,
  };
}

export function discover(
  project: ProjectConfig,
  store: IdentityLookup,
  allowMissingDocs = false,
): { tasks: Task[]; errors: Diagnostic[] } {
  const tasks: Task[] = [];
  const errors: Diagnostic[] = [];
  try {
    // Registration may precede the first task created by an Agent.
    if (
      allowMissingDocs &&
      !existsSync(project.docsPath ?? path.join(project.root, project.docsRoot))
    ) {
      if (project.modules?.length || project.tasks?.length)
        throw new Error(
          `文档根不存在，无法读取已选定范围: ${project.docsRoot}`,
        );
      return { tasks, errors };
    }
    const docs = sourcePath(project, project.docsRoot);
    const modules =
      project.modules ??
      readdirSync(docs, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name);
    for (const module of modules.sort()) {
      try {
        const modulePath = sourcePath(
          project,
          path.join(project.docsRoot, module),
        );
        for (const area of ['active', 'archive'] as const) {
          if (!existsSync(path.join(modulePath, area))) continue;
          const areaPath = sourcePath(
            project,
            path.join(project.docsRoot, module, area),
          );
          for (const entry of readdirSync(areaPath, {
            withFileTypes: true,
          }).sort((a, b) => a.name.localeCompare(b.name))) {
            if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
            const relativeDirectory = posix(
              path.join(project.docsRoot, module, area, entry.name),
            );
            try {
              const taskPath = sourcePath(project, relativeDirectory);
              const readme = posix(path.join(relativeDirectory, 'README.md'));
              const readmePath = sourcePath(project, readme);
              const parsed = parseTaskMarkdown(
                readFileSync(readmePath, 'utf8'),
              );
              const mapped =
                project.taskIdMappings[posix(path.relative(docs, taskPath))];
              if (parsed.taskId && mapped && parsed.taskId !== mapped)
                throw new Error('taskIdMappings 与已有 task_id 冲突');
              const stored =
                parsed.taskId || mapped
                  ? undefined
                  : store.find(project.id, relativeDirectory);
              const createdAt =
                parsed.createdAt ??
                parseTime(
                  /^(\d{4}-\d\d-\d\d)(?:-|$)/.exec(entry.name)?.[1],
                )?.value.slice(0, 10) ??
                null;
              tasks.push({
                projectId: project.id,
                taskId:
                  parsed.taskId ??
                  mapped ??
                  stored ??
                  `${module}-${entry.name}`,
                identitySource: parsed.taskId
                  ? 'frontmatter'
                  : mapped
                    ? 'mapping'
                    : stored
                      ? 'stored'
                      : 'derived',
                title: parsed.title || entry.name,
                module,
                classification:
                  project.moduleDefinitions?.[module]?.name ?? null,
                area,
                relativeDirectory,
                readme,
                state: parsed.state,
                rawState: parsed.rawState,
                stateSource: parsed.stateSource,
                priority: parsed.priority,
                createdAt,
                createdAtSource: parsed.createdAt
                  ? 'body'
                  : createdAt
                    ? 'directory'
                    : null,
                ...lastExecution(
                  taskPath,
                  parsed.executionLog,
                  parsed.warnings,
                ),
                updatedAtPrecision: parsed.updatedAtPrecision ?? 'instant',
                updatedAt:
                  parsed.updatedAt ?? statSync(readmePath).mtime.toISOString(),
                updatedAtSource: parsed.updatedAt
                  ? parsed.updatedAtSource
                  : 'file',
                nextStep: parsed.nextStep,
                warnings: parsed.warnings,
                conflicts: [],
              });
            } catch (error) {
              errors.push({
                projectId: project.id,
                path: relativeDirectory,
                message: message(error),
              });
            }
          }
        }
      } catch (error) {
        errors.push({
          projectId: project.id,
          path: module,
          message: message(error),
        });
      }
    }
  } catch (error) {
    errors.push({
      projectId: project.id,
      path: project.docsRoot,
      message: message(error),
    });
  }
  const groups = new Map<string, Task[]>();
  for (const task of tasks)
    groups.set(task.taskId, [...(groups.get(task.taskId) ?? []), task]);
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const task of group)
      task.conflicts = group.map((item) => item.relativeDirectory);
    errors.push({
      projectId: project.id,
      path: group.map((t) => t.relativeDirectory).join(', '),
      message: `task_id 重复: ${group[0]?.taskId}`,
    });
  }
  const selected =
    project.tasks === undefined
      ? tasks
      : tasks.filter((task) => project.tasks?.includes(task.taskId));
  for (const id of project.tasks ?? []) {
    if (!tasks.some((task) => task.taskId === id))
      errors.push({
        projectId: project.id,
        path: project.docsRoot,
        message: `配置选定的任务不存在: ${id}`,
      });
  }
  return { tasks: selected, errors };
}
