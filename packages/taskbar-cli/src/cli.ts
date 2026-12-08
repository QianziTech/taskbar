#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { queryCommand } from './query-cli.js';
import { readFileSync } from 'node:fs';
import { SyncService, syncStatus } from './application/sync.js';
import { SyncBusyError } from './application/sync-lock.js';
import { saveFeishuSettings, checkFeishu } from './application/feishu.js';
import {
  apply,
  browse,
  completeLogin,
  createBase,
  createFolder,
  inspect,
  integrationView,
  logout,
  saveIntegration,
  configureBoardViews,
  startLogin,
} from './application/feishu-setup.js';
import { TaskApplication } from './application/tasks.js';
import { parseFeishuInput } from './adapters/feishu/links.js';
import { selectionSchema } from './api/schemas.js';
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
import { restoreTask } from './application/restore.js';

const help = `TaskBar 0.6.0 — 本地任务看板

taskbar init [路径] [--project <id>] [--docs-root <目录>] [--config <file>] [--json]
taskbar modules set <模块目录> [--name <分类名称>] [--description <说明>] [--project <id>] [--config <file>] [--json]
taskbar list [--all | --project <id>] [--modules | --module <目录> | --unclassified] [--task <id>] [--config <file>] [--json]
taskbar search <关键词或 ID> [--project <id>] [--state <状态>] [--area active|archive] [--limit <条数>] [--config <file>] [--json]
taskbar tasks list [--project <id>] [--task <id>] [--config <file>] [--json]
taskbar projects [--config <file>] [--json]
taskbar show <任务 ID> --project <id> [--config <file>] [--json]
taskbar read <材料相对路径> --project <id> --task <任务 ID> [--open | --image --json] [--config <file>] [--json]
taskbar web [--config <file>] [--port <0..65535>] [--open] [--no-static]
taskbar tui [--project <id>] [--module <目录>] [--state <状态>] [--task <id>] [--config <file>]
taskbar sync [--dry-run] [--destination git|feishu|all] [--project <id>] [--task <id>] [--config <file>] [--json]
taskbar status [--project <id>] [--task <id>] [--config <file>] [--json]
taskbar restore --project <id> --task <id> --ref <commit> --output <新目录> [--repository <存档仓目录>] [--config <file>] [--json]
taskbar feishu settings [--config <file>] [--json]
taskbar feishu set --app-id <cli_...> [--identity app|user] [--tenant <域名>] [--secret-stdin] [--config <file>]
taskbar feishu inspect --base <链接> --folder <链接> [--table <表 ID>] [--config <file>] [--json]
taskbar feishu browse [--folder <文件夹链接或 token>] [--config <file>] [--json]
taskbar feishu create-folder --name <名称> [--folder <父目录链接>] [--config <file>] [--json]
taskbar feishu create-base --name <名称> [--folder <所在文件夹链接>] [--config <file>] [--json]
taskbar feishu import --project <id> --base <链接> --folder <链接> [--table <表 ID>] [--create-missing-fields] [--disable] [--config <file>]
taskbar feishu login [--device-code <code>] [--config <file>] [--json]
taskbar feishu views --project <id> [--config <file>] [--json]
taskbar feishu logout [--config <file>]
taskbar feishu configure --project <id> --settings <非密钥 JSON 文件> [--config <file>]
taskbar feishu check --project <id> [--config <file>]

任务列表和预览支持 --state <机器状态>，unknown 表示待确认。
默认配置 ~/.taskbar/config.json；项目路径相对于配置文件解析。
首次使用：在项目目录运行 taskbar init，默认登记当前目录，不要求 Git 仓库。
分类与建包由 Agent/任务包 skill 维护；modules set 只登记分类，不创建目录或任务。
list 在项目内默认按分类列出所属项目任务；项目外先选项目，再选模块分类。
--modules 查看分类入口；--module 按原目录筛选；--unclassified 查看未分类任务。
--json 或非交互终端不等待选择；--all 与 tasks list 显式汇总全部任务。
list 读取任务与 tasks list 保存本机身份映射；dry-run 不写数据库、源文件或外部目的地。
search 只读检索任务包：精确 ID 优先，其次标题、模块和目标段；关键词只用于找包。
search 可跨已登记项目；--state 用机器状态，unknown 表示待确认。
退出码：0 成功读取/预览；1 包冲突、解析或材料缺口；2 参数/配置错误或尚未实现的命令。
飞书凭据保存在本机凭据文件，项目只保存目的地；保存配置和预览不上传。
feishu set 的 Secret 用 --secret-stdin 从标准输入读取，避免留在 shell 历史里。
feishu inspect/import 直接接受浏览器链接，不需要手抄 Base token 或 field_id。
feishu browse 只读列出云空间里的多维表格与文件夹，供直接选择目的地。
feishu create-folder/create-base 会真的在飞书里建目录或表格，只在明确需要时执行。
Git 备份把任务包受管路径提交并推送到存档仓；restore 从指定版本取回到新目录；定时同步尚未实施。`;

interface FeishuValues {
  config?: string | undefined;
  project?: string | undefined;
  json?: boolean | undefined;
  base?: string | undefined;
  folder?: string | undefined;
  name?: string | undefined;
  table?: string | undefined;
  identity?: string | undefined;
  tenant?: string | undefined;
  'device-code'?: string | undefined;
  'app-id'?: string | undefined;
  'secret-stdin'?: boolean | undefined;
  'create-missing-fields'?: boolean | undefined;
  disable?: boolean | undefined;
  settings?: string | undefined;
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin)
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  return Buffer.concat(chunks).toString('utf8').trim();
}

async function feishuCommand(
  command: string,
  sub: string | undefined,
  values: FeishuValues,
): Promise<void> {
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  const configPath = () => loadConfig(values.config).path;
  switch (command) {
    case 'feishu settings':
      print(integrationView(configPath()));
      return;
    case 'feishu views': {
      if (!values.project) throw new Error('请使用 --project 指定项目');
      const result = await configureBoardViews(configPath(), values.project);
      print(result);
      if (result.issues.length) process.exitCode = 1;
      return;
    }
    case 'feishu set': {
      if (
        values['app-id'] === undefined &&
        values.identity === undefined &&
        values.tenant === undefined &&
        !values['secret-stdin']
      )
        throw new Error(
          '用法：taskbar feishu set --app-id <cli_...> [--identity app|user] [--tenant <域名>] [--secret-stdin]',
        );
      if (
        values.identity !== undefined &&
        !['app', 'user'].includes(values.identity)
      )
        throw new Error('--identity 只能是 app 或 user');
      const secret = values['secret-stdin'] ? await readStdin() : undefined;
      const result = saveIntegration(configPath(), {
        ...(values['app-id'] === undefined ? {} : { appId: values['app-id'] }),
        ...(values.identity === undefined
          ? {}
          : { identity: values.identity as 'app' | 'user' }),
        ...(values.tenant === undefined ? {} : { tenantDomain: values.tenant }),
        ...(secret === undefined ? {} : { appSecret: secret }),
      });
      print(result);
      return;
    }
    case 'feishu inspect': {
      if (!values.base || !values.folder)
        throw new Error(
          '用法：taskbar feishu inspect --base <多维表格链接> --folder <文件夹链接> [--table <表 ID>]',
        );
      print(
        await inspect(configPath(), {
          base: values.base,
          folder: values.folder,
          ...(values.table === undefined ? {} : { tableId: values.table }),
        }),
      );
      return;
    }
    case 'feishu browse': {
      const raw = values.folder?.trim();
      print(
        await browse(
          configPath(),
          raw ? { folder: parseFeishuInput(raw, 'folder').token } : {},
        ),
      );
      return;
    }
    case 'feishu create-folder': {
      if (!values.name)
        throw new Error(
          '用法：taskbar feishu create-folder --name <名称> [--folder <父目录链接>]',
        );
      print(
        await createFolder(configPath(), {
          name: values.name,
          ...(values.folder === undefined ? {} : { parent: values.folder }),
        }),
      );
      return;
    }
    case 'feishu create-base': {
      if (!values.name)
        throw new Error(
          '用法：taskbar feishu create-base --name <名称> [--folder <所在文件夹链接>]',
        );
      print(
        await createBase(configPath(), {
          name: values.name,
          ...(values.folder === undefined ? {} : { folder: values.folder }),
        }),
      );
      return;
    }
    case 'feishu import': {
      if (!values.project || !values.base || !values.folder)
        throw new Error(
          '用法：taskbar feishu import --project <id> --base <多维表格链接> --folder <文件夹链接> [--table <表 ID>] [--create-missing-fields]',
        );
      const result = await apply(configPath(), values.project, {
        base: values.base,
        folder: values.folder,
        ...(values.table === undefined ? {} : { tableId: values.table }),
        enabled: !values.disable,
        createMissingFields: Boolean(values['create-missing-fields']),
      });
      print(result);
      return;
    }
    case 'feishu login': {
      if (values['device-code']) {
        print(await completeLogin(configPath(), values['device-code']));
        return;
      }
      const start = await startLogin(configPath());
      if (values.json) {
        print(start);
        return;
      }
      console.log(
        `请在浏览器打开：${start.verificationUrl}\n用户码：${start.userCode}\n正在等待授权，完成后会自动保存登录结果。`,
      );
      print(await completeLogin(configPath(), start.deviceCode));
      return;
    }
    case 'feishu logout':
      print(logout(configPath()));
      return;
    case 'feishu configure': {
      if (!values.project) throw new Error('请使用 --project 指定项目');
      if (!values.settings)
        throw new Error('请使用 --settings 指定非密钥 JSON 文件');
      print(
        saveFeishuSettings(
          configPath(),
          values.project,
          JSON.parse(readFileSync(values.settings, 'utf8')) as unknown,
        ),
      );
      return;
    }
    case 'feishu check': {
      if (!values.project) throw new Error('请使用 --project 指定项目');
      const result = await checkFeishu(configPath(), values.project);
      print(result);
      if (result.diagnostic?.ok === false) process.exitCode = 1;
      return;
    }
    default:
      throw new Error(
        `不支持的飞书命令: ${sub === undefined ? '(空)' : command}\n${help}`,
      );
  }
}

async function main(): Promise<void> {
  if (await queryCommand(process.argv.slice(2))) return;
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
      destination: { type: 'string' },
      settings: { type: 'string' },
      base: { type: 'string' },
      folder: { type: 'string' },
      table: { type: 'string' },
      identity: { type: 'string' },
      tenant: { type: 'string' },
      'device-code': { type: 'string' },
      'app-id': { type: 'string' },
      'secret-stdin': { type: 'boolean', default: false },
      'create-missing-fields': { type: 'boolean', default: false },
      disable: { type: 'boolean', default: false },
      area: { type: 'string' },
      limit: { type: 'string' },
      ref: { type: 'string' },
      output: { type: 'string' },
      repository: { type: 'string' },
      port: { type: 'string' },
      open: { type: 'boolean', default: false },
      'no-static': { type: 'boolean', default: false },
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
    console.log('0.6.0');
    return;
  }
  const command = positionals.join(' ');
  if (positionals[0] === 'feishu') {
    if (values['dry-run'])
      throw new Error('--dry-run 仅用于 sync；飞书配置命令不会执行预览');
    await feishuCommand(command, positionals[2], values);
    return;
  }
  if (['sync', 'status'].includes(command)) {
    if (
      values.modules ||
      values.all ||
      values.name ||
      values.description ||
      values['docs-root'] ||
      values.open ||
      values.port ||
      values['no-static'] ||
      values.ref ||
      values.output ||
      values.repository
    )
      throw new Error('此命令含不支持的选项');
    if (values.module && values.unclassified)
      throw new Error('module 与 unclassified 不能同时指定');
    if (command !== 'sync' && values['dry-run'])
      throw new Error('--dry-run 仅用于 sync');
    if (values.settings) throw new Error('--settings 仅用于 feishu configure');
    const config = loadConfig(values.config);
    const selected = selectionSchema.parse({
      ...(values.project ? { projectId: values.project } : {}),
      ...(values.task ? { taskId: values.task } : {}),
      ...(values.module ? { module: values.module } : {}),
      ...(values.unclassified ? { unclassified: true } : {}),
      ...(values.state ? { state: values.state } : {}),
      ...(values.area ? { area: values.area } : {}),
      ...(values.destination ? { destination: values.destination } : {}),
    });
    const result =
      command === 'status'
        ? await syncStatus(config.path, selected)
        : values['dry-run']
          ? await new TaskApplication(config.path).preview(selected)
          : await new SyncService(config.path).start(selected).completion;
    console.log(JSON.stringify(result, null, 2));
    if ('ok' in result && !result.ok) process.exitCode = 1;
    return;
  }
  if (command === 'restore') {
    if (
      values.modules ||
      values.all ||
      values.module ||
      values.unclassified ||
      values.state ||
      values.area ||
      values.limit ||
      values.port ||
      values.open ||
      values['no-static'] ||
      values['dry-run'] ||
      values.destination ||
      values.settings ||
      values.base ||
      values.folder ||
      values.table ||
      values.identity ||
      values.tenant ||
      values['device-code'] ||
      values['app-id'] ||
      values['secret-stdin'] ||
      values['create-missing-fields'] ||
      values.disable ||
      values['docs-root'] ||
      values.name ||
      values.description
    )
      throw new Error(
        'restore 仅支持 --project、--task、--ref、--output、--repository、--config 和 --json',
      );
    if (!values.project || !values.task || !values.ref || !values.output)
      throw new Error(
        '用法：taskbar restore --project <id> --task <id> --ref <commit> --output <新目录> [--repository <存档仓目录>]',
      );
    const result = await restoreTask({
      configPath: loadConfig(values.config).path,
      projectId: values.project,
      taskId: values.task,
      ref: values.ref,
      output: values.output,
      ...(values.repository === undefined
        ? {}
        : { repository: values.repository }),
    });
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else
      console.log(
        `已从 ${result.ref.slice(0, 7)} 取回 ${result.files.length} 个文件到 ${result.output}`,
      );
    for (const error of values.json ? [] : result.errors) console.error(error);
    process.exitCode = result.ok ? 0 : 1;
    return;
  }
  if (
    values.destination ||
    values.settings ||
    values.ref !== undefined ||
    values.output !== undefined ||
    values.repository !== undefined ||
    (values.area && positionals[0] !== 'search') ||
    values.base ||
    values.folder ||
    values.table ||
    values.identity ||
    values.tenant ||
    values['device-code'] ||
    values['app-id'] ||
    values['secret-stdin'] ||
    values['create-missing-fields'] ||
    values.disable
  )
    throw new Error(
      '--destination、--settings、--area（检索时除外）、--base、--folder、--table、--identity、--tenant、--device-code、--secret-stdin、--create-missing-fields 和 --disable 只用于相应同步/飞书命令；--ref、--output、--repository 仅用于 restore',
    );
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
      throw new Error(
        'web 仅支持 --config、--port、--open、--no-static、--json',
      );
    if (values.port !== undefined && !/^\d+$/.test(values.port))
      throw new Error('端口必须为 0..65535 的整数');
    const staticPages = !values['no-static'];
    const web = await startWeb(
      loadConfig(values.config).path,
      values.port === undefined ? 0 : Number(values.port),
      { staticPages },
    );
    console.log(
      values.json
        ? JSON.stringify({ ok: true, mode: 'web', url: web.url, staticPages })
        : staticPages
          ? `TaskBar 本地看板：${web.url}\nCtrl+C 关闭服务。`
          : `TaskBar 本地 API：${web.url}（静态页面未启用，开发时请使用 Vite）\nCtrl+C 关闭服务。`,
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
  if (values.port !== undefined || values.open || values['no-static'])
    throw new Error('--port、--open 和 --no-static 仅用于 web');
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
  if (values.limit !== undefined && positionals[0] !== 'search')
    throw new Error('--limit 仅用于 search');
  if (positionals[0] === 'search') {
    if (
      values.all ||
      values.modules ||
      values.module !== undefined ||
      values.unclassified ||
      values.task !== undefined ||
      values['dry-run'] ||
      values['docs-root'] !== undefined ||
      values.name !== undefined ||
      values.description !== undefined ||
      values.destination !== undefined ||
      values.settings !== undefined
    )
      throw new Error(
        'search 仅支持关键词、--project、--state、--area、--limit、--config 和 --json',
      );
    const query = positionals.slice(1).join(' ').trim();
    if (!query)
      throw new Error(
        '用法：taskbar search <关键词或 ID> [--project <id>] [--state <状态>] [--area active|archive] [--limit <条数>] [--config <file>] [--json]',
      );
    const limit = values.limit === undefined ? 10 : Number(values.limit);
    if (!Number.isInteger(limit) || limit < 1)
      throw new Error('--limit 必须为正整数');
    const result = await new TaskApplication(
      loadConfig(values.config).path,
    ).search(
      query,
      {
        ...(values.project === undefined ? {} : { projectId: values.project }),
        ...(values.state === undefined ? {} : { state: values.state }),
        ...(values.area === undefined
          ? {}
          : { area: values.area as 'active' | 'archive' }),
      },
      limit,
    );
    if (values.json) console.log(JSON.stringify(result, null, 2));
    else {
      console.log(`检索「${result.query}」：${result.matchCount} 个任务`);
      if (!result.matchCount)
        console.log(
          '未命中；可改用任务 ID、更短的关键词，或用 --project 收窄/放宽范围。',
        );
      for (const [index, item] of result.results.entries()) {
        console.log(
          `\n  ${index + 1}. ${item.taskId}  ${item.state ?? '待确认'}  ${item.title}`,
        );
        console.log(
          `     ${item.projectId} / ${item.classification ?? '未分类'} [${item.module}]  ${item.area}${item.priority ? `  ${item.priority}` : ''}${item.exactId ? '  精确 ID 命中' : ''}${item.conflict ? '  身份冲突' : ''}`,
        );
        console.log(`     ${item.readme}`);
        if (!item.exactId && item.matched.length)
          console.log(`     命中：${item.matched.join('、')}`);
      }
      for (const error of result.errors)
        console.error(`${error.projectId}/${error.path}: ${error.message}`);
    }
    process.exitCode = result.ok ? 0 : 1;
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
    const plans = dryRun ? syncPlans(config, projects, tasks) : undefined;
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
        console.log(
          '\n仅预览；执行时按已配置目的地提交推送或发布，未配置端不会执行。',
        );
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
  process.exitCode = error instanceof SyncBusyError ? 1 : 2;
}
