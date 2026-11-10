#!/usr/bin/env node
import { parseArgs } from 'node:util';
import {
  loadConfig,
  registerModule,
  registerProject,
  selectProjects,
} from './config.js';
import { discover } from './packages.js';
import { queryTasks, filterTasks, syncPlans } from './application/tasks.js';
import { startWeb } from './server/http.js';
import { openTarget } from './open.js';
import { runTui } from './tui.js';
import { Store } from './store.js';
import { message } from './paths.js';
import {
  choose,
  moduleChoices,
  printModules,
  printProjects,
  printTasks,
  projectChoices,
} from './browse.js';

const help = `TaskBar 0.5.0 — 本地任务看板

taskbar init [路径] [--project <id>] [--docs-root <目录>] [--config <file>] [--json]
taskbar modules set <模块目录> [--name <分类名称>] [--description <说明>] [--project <id>] [--config <file>] [--json]
taskbar list [--all | --project <id>] [--modules | --module <目录> | --unclassified] [--task <id>] [--config <file>] [--json]
taskbar tasks list [--project <id>] [--task <id>] [--config <file>] [--json]
taskbar web [--config <file>] [--port <0..65535>] [--open]
taskbar tui [--project <id>] [--module <目录>] [--state <状态>] [--task <id>] [--config <file>]
taskbar sync --dry-run [--project <id>] [--task <id>] [--config <file>] [--json]

任务列表和预览支持 --state <机器状态>，unknown 表示待确认。
默认配置 ~/.taskbar/config.json；项目路径相对于配置文件解析。
首次使用：在项目目录运行 taskbar init，默认登记当前目录，不要求 Git 仓库。
分类与建包由 Agent/任务包 skill 维护；modules set 只登记分类，不创建目录或任务。
list 在项目内默认按分类列出所属项目任务；项目外先选项目，再选模块分类。
--modules 查看分类入口；--module 按原目录筛选；--unclassified 查看未分类任务。
--json 或非交互终端不等待选择；--all 与 tasks list 显式汇总全部任务。
list 读取任务与 tasks list 保存本机身份映射；dry-run 不写数据库、源文件或外部目的地。
退出码：0 成功读取/预览；1 包冲突、解析或材料缺口；2 参数/配置错误或尚未实现的命令。
真实备份、飞书写入、restore、status 与定时同步尚未实施。`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    options: {
      config: { type: 'string' },
      project: { type: 'string' },
      'docs-root': { type: 'string' },
      name: { type: 'string' },
      description: { type: 'string' },
      all: { type: 'boolean', default: false },
      modules: { type: 'boolean', default: false },
      module: { type: 'string' },
      unclassified: { type: 'boolean', default: false },
      task: { type: 'string' },
      state: { type: 'string' },
      port: { type: 'string' },
      open: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
    allowPositionals: true,
    strict: true,
  });
  if (values.help || (!positionals.length && !values.version)) {
    console.log(values.json ? JSON.stringify({ ok: true, help }) : help);
    return;
  }
  if (values.version) {
    console.log('0.5.0');
    return;
  }
  const command = positionals.join(' ');
  if (command === 'web') {
    if (
      values.project ||
      values.task ||
      values.module ||
      values.modules ||
      values.unclassified ||
      values.all ||
      values.state ||
      values['dry-run'] ||
      values['docs-root'] ||
      values.name ||
      values.description
    )
      throw new Error('web 仅支持 --config、--port、--open、--json');
    if (values.port !== undefined && !/^\d+$/.test(values.port))
      throw new Error('端口必须为 0..65535 的整数');
    const web = await startWeb(
      loadConfig(values.config).path,
      values.port === undefined ? 0 : Number(values.port),
    );
    console.log(
      values.json
        ? JSON.stringify({ ok: true, mode: 'web', url: web.url })
        : `TaskBar 本地看板：${web.url}\nCtrl+C 关闭服务。`,
    );
    const stop = () => {
      void web.close().catch((error: unknown) => {
        console.error(message(error));
        process.exitCode = 2;
      });
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    if (values.open) {
      try {
        await openTarget(web.url);
      } catch (error) {
        console.error(message(error));
      }
    }
    return;
  }
  if (values.port !== undefined || values.open)
    throw new Error('--port 和 --open 仅用于 web');
  if (command === 'tui') {
    if (
      values.json ||
      values.all ||
      values.modules ||
      values.unclassified ||
      values['dry-run'] ||
      values['docs-root'] ||
      values.name ||
      values.description
    )
      throw new Error(
        'tui 仅支持 --config、--project、--module、--state、--task',
      );
    await runTui(loadConfig(values.config).path, {
      ...(values.project === undefined ? {} : { projectId: values.project }),
      ...(values.module === undefined ? {} : { module: values.module }),
      ...(values.state === undefined ? {} : { state: values.state }),
      ...(values.task === undefined ? {} : { taskId: values.task }),
    });
    return;
  }
  if (
    values.state !== undefined &&
    !['list', 'tasks list', 'sync'].includes(command)
  )
    throw new Error('--state 仅用于任务查询或预览');
  const moduleOptions =
    Number(values.modules) +
    Number(values.module !== undefined) +
    Number(values.unclassified);
  if (moduleOptions && command !== 'list')
    throw new Error('--modules、--module 和 --unclassified 仅用于 list');
  if (
    moduleOptions > 1 ||
    (moduleOptions && values.all) ||
    (values.modules && values.task !== undefined)
  )
    throw new Error(
      '--modules、--module、--unclassified 不能互相组合或与 --all 同用；--modules 不能与 --task 同用',
    );
  if (positionals[0] === 'init') {
    if (
      positionals.length > 2 ||
      values.task !== undefined ||
      values['dry-run'] ||
      values.all ||
      values.name !== undefined ||
      values.description !== undefined
    )
      throw new Error(
        'init 只支持一个路径及 --project、--docs-root、--config、--json',
      );
    const registration = registerProject({
      ...(positionals[1] === undefined ? {} : { directory: positionals[1] }),
      ...(values.project === undefined ? {} : { projectId: values.project }),
      ...(values['docs-root'] === undefined
        ? {}
        : { docsRoot: values['docs-root'] }),
      ...(values.config === undefined ? {} : { config: values.config }),
    });
    const store = await Store.open(registration.config.statePath, false);
    try {
      const found = discover(registration.project, store, true);
      store.save(found.tasks);
      const result = {
        ok: found.errors.length === 0,
        mode: 'init',
        registration: registration.created ? 'created' : 'existing',
        configPath: registration.config.path,
        project: registration.project,
        taskCount: found.tasks.length,
        tasks: found.tasks,
        errors: found.errors,
      };
      if (values.json) console.log(JSON.stringify(result, null, 2));
      else {
        console.log(
          `${registration.created ? '已登记' : '已登记，复用原配置'}：${registration.project.id}\n项目目录：${registration.project.root}\n配置：${registration.config.path}\n发现 ${found.tasks.length} 个任务；分类与新任务由 Agent 使用任务包 skill 维护。`,
        );
        console.log(
          found.tasks.length
            ? '运行 taskbar list 查看任务；未登记分类的任务显示为未分类。'
            : '暂无任务，可由 Agent 在文档根下创建首个任务包。',
        );
        for (const error of found.errors)
          console.error(`${error.path}: ${error.message}`);
      }
      process.exitCode = result.ok ? 0 : 1;
    } finally {
      store.close();
    }
    return;
  }
  if (positionals[0] === 'modules' && positionals[1] === 'set') {
    const directory = positionals[2];
    if (
      positionals.length !== 3 ||
      directory === undefined ||
      values.task !== undefined ||
      values['dry-run'] ||
      values.all ||
      values['docs-root'] !== undefined
    )
      throw new Error(
        '用法：taskbar modules set <模块目录> [--name <分类名称>] [--description <说明>] [--project <id>] [--config <file>] [--json]',
      );
    const result = registerModule({
      directory,
      ...(values.name === undefined ? {} : { name: values.name }),
      ...(values.description === undefined
        ? {}
        : { description: values.description }),
      ...(values.project === undefined ? {} : { projectId: values.project }),
      ...(values.config === undefined ? {} : { config: values.config }),
    });
    if (values.json)
      console.log(
        JSON.stringify(
          {
            ok: true,
            mode: 'module',
            projectId: result.projectId,
            directory,
            definition: result.definition,
            configPath: result.config.path,
          },
          null,
          2,
        ),
      );
    else
      console.log(
        `已登记分类：${result.projectId}/${directory} → ${result.definition.name}\n配置：${result.config.path}`,
      );
    return;
  }
  if (command !== 'tasks list' && command !== 'list' && command !== 'sync')
    throw new Error(`不支持的命令: ${command || '(空)'}\n${help}`);
  if (
    values['docs-root'] !== undefined ||
    values.name !== undefined ||
    values.description !== undefined
  )
    throw new Error('此命令不支持 --docs-root、--name 或 --description');
  if (values.all && (command !== 'list' || values.project !== undefined))
    throw new Error('--all 仅用于 list，且不能与 --project 同用');
  if (command === 'sync' && !values['dry-run'])
    throw new Error('同步执行尚未实施；当前只支持 sync --dry-run');
  if (command !== 'sync' && values['dry-run'])
    throw new Error('tasks list 不支持 --dry-run；只读预览请用 sync --dry-run');
  const config = loadConfig(values.config);
  let projects = selectProjects(
    config,
    values.project,
    command === 'list' && !values.all,
  );
  if (!config.projects.length) {
    const hint = `尚未登记项目；请在项目目录运行 taskbar init --config "${config.path}"`;
    if (values.task !== undefined) throw new Error(hint);
    if (values.json)
      console.log(
        JSON.stringify({
          ok: true,
          mode: command === 'sync' ? 'dry-run' : 'list',
          taskCount: 0,
          tasks: [],
          errors: [],
          message: hint,
        }),
      );
    else console.log(hint);
    return;
  }
  const interactive =
    !values.json && process.stdin.isTTY && process.stdout.isTTY;
  let browseModules = values.modules;
  if (!projects.length) {
    if (
      values.task !== undefined ||
      values.module !== undefined ||
      values.unclassified
    )
      throw new Error('当前目录不在已登记项目内；请用 --project 指定项目');
    const choices = projectChoices(config);
    if (values.json) {
      console.log(
        JSON.stringify(
          { ok: true, mode: 'projects', projects: choices },
          null,
          2,
        ),
      );
      return;
    }
    printProjects(choices);
    if (!interactive) {
      console.log(
        '选择项目后查看分类：taskbar list --project <id> --modules' +
          (values.config === undefined ? '' : ` --config "${config.path}"`),
      );
      return;
    }
    const selected = await choose(choices.length);
    if (selected === undefined) return;
    const project = config.projects[selected];
    if (!project) return;
    projects = [project];
    browseModules = true;
  }
  const dryRun = command === 'sync';
  {
    const querySelection = {
      ...(values.project === undefined ? {} : { projectId: values.project }),
      ...(values.module === undefined ? {} : { module: values.module }),
      unclassified: values.unclassified,
      ...(values.task === undefined ? {} : { taskId: values.task }),
      ...(values.state === undefined ? {} : { state: values.state }),
    };
    const found = await queryTasks(
      config,
      projects,
      browseModules ? {} : querySelection,
      dryRun,
    );
    const errors = found.errors;
    const allTasks = found.tasks;
    let module = values.module;
    let unclassified = values.unclassified;
    if (browseModules) {
      const project = projects[0];
      if (!project) throw new Error('请先选择项目');
      const modules = moduleChoices(project, allTasks);
      if (values.json) {
        console.log(
          JSON.stringify(
            {
              ok: errors.length === 0,
              mode: 'modules',
              projectId: project.id,
              taskCount: allTasks.length,
              modules,
              errors,
            },
            null,
            2,
          ),
        );
        process.exitCode = errors.length ? 1 : 0;
        return;
      }
      printModules(project, modules, allTasks.length);
      if (!interactive) {
        const options = ` --project "${project.id}"${values.config === undefined ? '' : ` --config "${config.path}"`}`;
        console.log(
          `查看模块：taskbar list${options} --module <目录>\n查看未分类：taskbar list${options} --unclassified\n查看全部：taskbar list${options}`,
        );
        for (const error of errors)
          console.error(`${error.projectId}/${error.path}: ${error.message}`);
        process.exitCode = errors.length ? 1 : 0;
        return;
      }
      const selected = await choose(modules.length + 1);
      if (selected === undefined) {
        for (const error of errors)
          console.error(`${error.projectId}/${error.path}: ${error.message}`);
        process.exitCode = errors.length ? 1 : 0;
        return;
      }
      if (selected > 0) {
        const selection = modules[selected - 1];
        module = selection?.directory ?? undefined;
        unclassified = selection?.directory === null;
      }
    }
    const tasks = browseModules
      ? filterTasks(projects, allTasks, {
          ...(module === undefined ? {} : { module }),
          unclassified,
          ...(values.task === undefined ? {} : { taskId: values.task }),
          ...(values.state === undefined ? {} : { state: values.state }),
        })
      : allTasks;
    if (browseModules && values.task !== undefined && !tasks.length)
      errors.push({
        projectId: values.project ?? '*',
        path: '',
        message: `未找到选定任务: ${values.task}`,
      });
    const plans = dryRun ? syncPlans(projects, tasks) : undefined;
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
      if (!tasks.length)
        console.log('暂无任务；可由 Agent 使用任务包 skill 创建任务包。');
      if (command === 'list') printTasks(tasks);
      else
        for (const task of tasks)
          console.log(
            `[${task.classification ?? '未分类'}] ${task.projectId}/${task.taskId}  ${task.state ?? '待确认'}  ${task.title}\n  ${task.readme}${task.conflicts.length ? '\n  身份冲突，禁止发布' : ''}`,
          );
      for (const plan of plans ?? []) {
        console.log(
          `\n${plan.task.taskId}：${plan.materials.files.length} 个选定文件`,
        );
        for (const file of plan.materials.files) console.log(`  ${file}`);
        console.log(`  拟发布字段：${JSON.stringify(plan.fields)}`);
        for (const issue of plan.materials.unresolved)
          console.log(`  未包含：${issue.path} — ${issue.reason}`);
        for (const issue of plan.materials.references)
          console.log(`  引用提示：${issue.path} — ${issue.reason}`);
        for (const issue of plan.materials.excluded)
          console.log(`  排除：${issue.path} — ${issue.reason}`);
      }
      if (dryRun)
        console.log('\n仅预览；备份仓库与飞书目标未配置，执行功能尚未实施。');
      for (const error of errors)
        console.error(`${error.projectId}/${error.path}: ${error.message}`);
    }
    process.exitCode = ok ? 0 : 1;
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
