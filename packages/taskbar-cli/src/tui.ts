import { TaskApplication } from './application/tasks.js';
import { SyncService } from './application/sync.js';
import { choose, printTasks } from './browse.js';
import { openTarget } from './open.js';
import { startWeb } from './server/http.js';
import { message } from './paths.js';
import type { Selection } from './contracts.js';

export async function runTui(
  configPath: string,
  initial: Selection,
): Promise<void> {
  const app = new TaskApplication(configPath);
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    const result = await app.tasks(initial);
    printTasks(result.tasks);
    for (const error of result.errors) console.error(error.message);
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  const selection = { ...initial };
  if (!selection.projectId) {
    const projects = app.projects();
    if (!projects.length) {
      console.log('暂无项目，请先运行 taskbar init。');
      return;
    }
    console.log('\nTaskBar · 项目');
    projects.forEach((project, i) =>
      console.log(`  ${i + 1}. ${project.id}  ${project.root}`),
    );
    const index = await choose(projects.length);
    if (index === undefined) return;
    selection.projectId = projects[index]!.id;
  }
  if (!selection.module) {
    const { modules } = await app.modules(selection.projectId);
    console.log('\n分类\n  1. 全部任务');
    modules.forEach((module, i) =>
      console.log(`  ${i + 2}. ${module.name}（${module.taskCount}）`),
    );
    const index = await choose(modules.length + 1);
    if (index === undefined) return;
    const module = modules[index - 1];
    if (module) {
      if (module.directory === null) selection.unclassified = true;
      else selection.module = module.directory;
    }
  }
  if (!selection.state) {
    const result = await app.tasks(selection);
    const states = [
      ...new Set(result.tasks.map((task) => task.state ?? 'unknown')),
    ];
    console.log('\n状态\n  1. 全部状态');
    states.forEach((state, i) =>
      console.log(
        `  ${i + 2}. ${state === 'unknown' ? '待确认' : state}（${result.tasks.filter((task) => (task.state ?? 'unknown') === state).length}）`,
      ),
    );
    const index = await choose(states.length + 1);
    if (index === undefined) return;
    const state = states[index - 1];
    if (state) selection.state = state;
  }
  let web: Awaited<ReturnType<typeof startWeb>> | undefined;
  try {
    while (true) {
      const result = await app.tasks(selection);
      console.log(`\n${selection.projectId} · ${result.taskCount} 个任务`);
      for (const error of result.errors) console.error(error.message);
      if (!result.tasks.length) {
        console.log('此筛选范围暂无任务。');
        return;
      }
      result.tasks.forEach((task, i) =>
        console.log(
          `  ${i + 1}. [${task.state ?? '待确认'}] ${task.title}\n     ${task.taskId} · ${task.classification ?? '未分类'} / ${task.module}`,
        ),
      );
      const index = await choose(result.tasks.length);
      if (index === undefined) return;
      const task = result.tasks[index]!;
      console.log(
        `\n${task.title}\n下一步：${task.nextStep || '未填写'}\n  1. 打开原 Markdown\n  2. 在 Web 查看此任务\n  3. 同步此任务（已配置目的地）\n  4. 返回任务列表`,
      );
      const action = await choose(4);
      if (action === undefined) return;
      try {
        if (action === 0)
          await openTarget(
            await app.materialPath(task.projectId, task.taskId, task.readme),
          );
        if (action === 1) {
          web ??= await startWeb(configPath);
          const url = `${web.url}/?${new URLSearchParams({ projectId: task.projectId, taskId: task.taskId })}`;
          console.log(`${url}\n本地服务在 TUI 退出时关闭。`);
          await openTarget(url);
        }
        if (action === 2) {
          console.log('正在同步…');
          const result = await new SyncService(configPath).start({
            projectId: task.projectId,
            taskId: task.taskId,
          }).completion;
          for (const row of result.results)
            console.log(
              `  ${row.destination === 'git' ? 'Git' : '飞书'}：${row.status}${row.message ? ` — ${row.message}` : ''}`,
            );
          if (!result.ok) console.error('部分目的地未完成；详见上方结果。');
        }
      } catch (error) {
        console.error(message(error));
      }
    }
  } finally {
    await web?.close();
  }
}
