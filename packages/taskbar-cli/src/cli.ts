#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { loadConfig } from './config.js';
import { discover } from './packages.js';
import { collectMaterials } from './materials.js';
import { Store } from './store.js';
import { message } from './paths.js';

const help = `TaskBar 0.1.0 — 本地任务包接入

taskbar tasks list [--project <id>] [--task <id>] [--config <file>] [--json]
taskbar sync --dry-run [--project <id>] [--task <id>] [--config <file>] [--json]

默认配置 ~/.taskbar/config.json；项目路径相对于配置文件解析。
tasks list 保存本机身份映射；dry-run 不写数据库、源文件或外部目的地。
退出码：0 成功读取/预览；1 包冲突、解析或材料缺口；2 参数/配置错误或尚未实现的命令。
真实备份、飞书写入、restore、status 与定时同步尚未实施。`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      config: { type: 'string' },
      project: { type: 'string' },
      task: { type: 'string' },
      json: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help) {
    console.log(help);
    return;
  }
  if (values.version) {
    console.log('0.1.0');
    return;
  }
  const command = positionals.join(' ');
  if (command !== 'tasks list' && command !== 'sync')
    throw new Error(`不支持的命令: ${command || '(空)'}\n${help}`);
  if (command === 'sync' && !values['dry-run'])
    throw new Error('同步执行尚未实施；当前只支持 sync --dry-run');
  if (command === 'tasks list' && values['dry-run'])
    throw new Error('tasks list 不支持 --dry-run；只读预览请用 sync --dry-run');
  const config = loadConfig(values.config);
  const projects =
    values.project === undefined
      ? config.projects
      : config.projects.filter((p) => p.id === values.project);
  if (!projects.length) throw new Error(`未登记项目: ${values.project}`);
  const dryRun = command === 'sync';
  const store = await Store.open(config.statePath, dryRun);
  try {
    const discovered = projects.map((p) => discover(p, store));
    const errors = discovered.flatMap((result) => result.errors);
    const allTasks = discovered.flatMap((result) => result.tasks);
    const tasks =
      values.task === undefined
        ? allTasks
        : allTasks.filter((task) => task.taskId === values.task);
    if (values.task !== undefined && !tasks.length)
      errors.push({
        projectId: values.project ?? '*',
        path: '',
        message: `未找到选定任务: ${values.task}`,
      });
    if (!dryRun) store.save(tasks);
    const plans = dryRun
      ? tasks.map((task) => {
          const project = projects.find((p) => p.id === task.projectId);
          if (!project) throw new Error('任务项目未登记');
          return {
            task,
            publishable: task.conflicts.length === 0,
            fields: {
              project_id: task.projectId,
              task_id: task.taskId,
              title: task.title,
              module: task.module,
              state: task.state ?? '待确认',
              next_step: task.nextStep,
            },
            materials: collectMaterials(project, task),
            destinations: {
              backup: {
                status: 'not_configured',
                message: '待选择专用资料仓库；备份执行尚未实施',
              },
              feishu: {
                status: 'not_configured',
                message: '待选择 Base、字段和身份；看板写入尚未实施',
              },
            },
          };
        })
      : undefined;
    const incomplete =
      plans?.some((plan) => !plan.materials.completeSelection) ?? false;
    const ok = errors.length === 0 && !incomplete;
    const result = {
      ok,
      mode: dryRun ? 'dry-run' : 'list',
      taskCount: tasks.length,
      tasks,
      ...(plans ? { plans } : {}),
      errors,
    };
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(
        `${dryRun ? '同步预览' : '任务列表'}：${tasks.length} 个任务`,
      );
      for (const task of tasks)
        console.log(
          `${task.projectId}/${task.taskId}  ${task.state ?? '待确认'}  ${task.title}\n  ${task.readme}${task.conflicts.length ? '\n  身份冲突，禁止发布' : ''}`,
        );
      for (const plan of plans ?? []) {
        console.log(
          `\n${plan.task.taskId}：${plan.materials.files.length} 个选定文件`,
        );
        for (const file of plan.materials.files) console.log(`  ${file}`);
        console.log(`  拟发布字段：${JSON.stringify(plan.fields)}`);
        for (const issue of plan.materials.unresolved)
          console.log(`  未包含：${issue.path} — ${issue.reason}`);
        for (const issue of plan.materials.excluded)
          console.log(`  排除：${issue.path} — ${issue.reason}`);
      }
      if (dryRun)
        console.log('\n仅预览；备份仓库与飞书目标未配置，执行功能尚未实施。');
      for (const error of errors)
        console.error(`${error.projectId}/${error.path}: ${error.message}`);
    }
    process.exitCode = ok ? 0 : 1;
  } finally {
    store.close();
  }
}

try {
  await main();
} catch (error) {
  if (process.argv.includes('--json'))
    console.log(JSON.stringify({ ok: false, error: message(error) }));
  else console.error(message(error));
  process.exitCode = 2;
}
