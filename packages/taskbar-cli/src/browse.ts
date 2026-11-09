import { createInterface } from 'node:readline';
import type { Config, ProjectConfig, Task } from './types.js';

export function projectChoices(config: Config) {
  return config.projects.map((project) => ({
    id: project.id,
    root: project.root,
    docsRoot: project.docsRoot,
  }));
}

export function moduleChoices(project: ProjectConfig, tasks: Task[]) {
  const modules = Object.entries(project.moduleDefinitions ?? {})
    .filter(([directory]) => project.modules?.includes(directory) ?? true)
    .map(([directory, definition]) => ({
      directory: directory as string | null,
      name: definition.name,
      description: definition.description ?? '',
      taskCount: tasks.filter((task) => task.module === directory).length,
    }));
  const unclassified = tasks.filter((task) => task.classification === null);
  if (unclassified.length)
    modules.push({
      directory: null,
      name: '未分类',
      description: '尚未登记分类的任务，保留原模块目录',
      taskCount: unclassified.length,
    });
  return modules;
}

// Both menus use numbers so they work in ordinary terminals without a TUI dependency.
export async function choose(count: number): Promise<number | undefined> {
  const input = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  input.on('SIGINT', () => input.close());
  const prompt = `选择编号 [1-${count}]（q 退出）：`;
  process.stdout.write(prompt);
  try {
    for await (const line of input) {
      const value = line.trim();
      if (!value || value.toLowerCase() === 'q') return undefined;
      const index = /^\d+$/.test(value) ? Number(value) - 1 : -1;
      if (index >= 0 && index < count) return index;
      process.stdout.write(`请输入 1-${count} 的编号，或 q 退出。\n${prompt}`);
    }
    return undefined;
  } finally {
    input.close();
  }
}

export function printProjects(
  projects: ReturnType<typeof projectChoices>,
): void {
  console.log(`已登记项目：${projects.length} 个项目`);
  for (const [index, project] of projects.entries())
    console.log(`  ${index + 1}. ${project.id}\n     ${project.root}`);
}

export function printModules(
  project: ProjectConfig,
  modules: ReturnType<typeof moduleChoices>,
  taskCount: number,
): void {
  console.log(`模块分类：${project.id}`);
  console.log(`  1. 全部任务（${taskCount}）`);
  for (const [index, module] of modules.entries())
    console.log(
      `  ${index + 2}. ${module.name}${module.directory && module.name !== module.directory ? ` [${module.directory}]` : ''}（${module.taskCount}）${module.description ? ` — ${module.description}` : ''}`,
    );
}

export function printTasks(tasks: Task[]): void {
  const groups = new Map<string, Task[]>();
  for (const task of tasks) {
    const key = JSON.stringify([task.projectId, task.module]);
    const group = groups.get(key) ?? [];
    group.push(task);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) continue;
    console.log(
      `\n${first.projectId} / ${first.classification ?? '未分类'}${first.classification === first.module ? '' : ` [${first.module}]`}（${group.length}）`,
    );
    for (const task of group)
      console.log(
        `  ${task.taskId}  ${task.state ?? '待确认'}  ${task.title}\n    ${task.readme}${task.conflicts.length ? '\n    身份冲突，禁止发布' : ''}`,
      );
  }
}
