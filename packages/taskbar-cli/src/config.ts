import {
  mkdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { registeredDocsRoot, sameSourceRepository } from './docs-root.js';
import type {
  Config,
  FeishuIntegrationConfig,
  ModuleDefinition,
  ProjectConfig,
} from './types.js';
import { posix, within } from './paths.js';
import {
  parseFeishuConfig,
  type FeishuConfig,
} from './adapters/feishu/config.js';
import { parseGitConfig } from './adapters/git.js';

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${label} 必须是对象`);
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== 'string' || !value.trim())
    throw new Error(`${label} 必须是非空字符串`);
  return value;
}

function strings(value: unknown, label: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new Error(`${label} 必须是字符串数组`);
  return value.map((item, index) => string(item, `${label}[${index}]`));
}

function relative(value: unknown, label: string): string {
  const result = string(value, label).replaceAll('\\', '/');
  if (
    path.posix.isAbsolute(result) ||
    path.win32.isAbsolute(result) ||
    result.split('/').includes('..')
  ) {
    throw new Error(`${label} 必须是范围内的相对路径`);
  }
  return path.posix.normalize(result);
}

function knownKeys(
  value: Record<string, unknown>,
  keys: string[],
  label: string,
): void {
  for (const key of Object.keys(value)) {
    if (!keys.includes(key)) throw new Error(`${label} 不支持字段 ${key}`);
  }
}

export function configFile(explicit?: string): string {
  return path.resolve(
    explicit ?? path.join(homedir(), '.taskbar', 'config.json'),
  );
}

function readConfig(
  file: string,
  allowMissing = false,
): Record<string, unknown> {
  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    if (allowMissing) return { projects: [], statePath: 'state.sqlite' };
    throw new Error(
      `未找到配置: ${file}；请在项目目录运行 taskbar init${file === configFile() ? '' : ` --config "${file}"`}`,
    );
  }
  return object(
    JSON.parse(content.replace(/^\uFEFF/, '')) as unknown,
    'config',
  );
}

function moduleDirectory(value: unknown): string {
  const name = string(value, '模块目录');
  if (name === '.' || name === '..' || /[/\\:]/.test(name))
    throw new Error('模块目录必须是 docsRoot 下的单层目录名');
  return name;
}

const environmentName = /^[A-Za-z_][A-Za-z0-9_]*$/;

export function parseFeishuIntegration(
  value: unknown,
): FeishuIntegrationConfig {
  const item = object(value, 'integrations.feishu');
  knownKeys(
    item,
    ['appId', 'identity', 'tenantDomain', 'env'],
    'integrations.feishu',
  );
  const appId =
    item.appId === undefined
      ? undefined
      : string(item.appId, 'integrations.feishu.appId').trim();
  if (appId !== undefined && !/^cli_[A-Za-z0-9]+$/.test(appId))
    throw new Error('integrations.feishu.appId 应为 cli_ 开头的应用 ID');
  const tenantDomain =
    item.tenantDomain === undefined
      ? undefined
      : string(item.tenantDomain, 'integrations.feishu.tenantDomain')
          .trim()
          .toLowerCase();
  if (
    tenantDomain !== undefined &&
    !/^(?:[a-z0-9-]+\.)?(?:feishu\.cn|larksuite\.com)$/.test(tenantDomain)
  )
    throw new Error(
      'integrations.feishu.tenantDomain 必须是 <租户>.feishu.cn 或 <租户>.larksuite.com',
    );
  const identity = item.identity ?? 'app';
  if (identity !== 'app' && identity !== 'user')
    throw new Error('integrations.feishu.identity 只能是 app 或 user');
  let env: FeishuIntegrationConfig['env'];
  if (item.env !== undefined) {
    const raw = object(item.env, 'integrations.feishu.env');
    knownKeys(raw, ['appId', 'appSecret'], 'integrations.feishu.env');
    env = {};
    for (const key of ['appId', 'appSecret'] as const) {
      const candidate = raw[key];
      if (candidate === undefined) continue;
      const name = string(candidate, `integrations.feishu.env.${key}`).trim();
      if (!environmentName.test(name))
        throw new Error(`integrations.feishu.env.${key} 不是合法环境变量名`);
      env[key] = name;
    }
  }
  return {
    identity,
    ...(appId === undefined ? {} : { appId }),
    ...(tenantDomain === undefined ? {} : { tenantDomain }),
    ...(env === undefined ? {} : { env }),
  };
}

function parseConfig(raw: Record<string, unknown>, configPath: string): Config {
  knownKeys(raw, ['projects', 'statePath', 'integrations'], 'config');
  if (!Array.isArray(raw.projects)) throw new Error('projects 必须是数组');
  const base = path.dirname(configPath);
  const projects: ProjectConfig[] = raw.projects.map((value, index) => {
    const item = object(value, `projects[${index}]`);
    knownKeys(
      item,
      [
        'id',
        'root',
        'docsRoot',
        'modules',
        'moduleDefinitions',
        'tasks',
        'materials',
        'taskIdMappings',
        'destinations',
      ],
      `projects[${index}]`,
    );
    const root = realpathSync(path.resolve(base, string(item.root, 'root')));
    const docsPath = registeredDocsRoot(root);
    if (!statSync(root).isDirectory())
      throw new Error(`项目根不是目录: ${root}`);
    const modules = strings(item.modules, 'modules')?.map(moduleDirectory);
    const moduleDefinitions: Record<string, ModuleDefinition> = Object.create(
      null,
    ) as Record<string, ModuleDefinition>;
    for (const [directory, value] of Object.entries(
      object(item.moduleDefinitions ?? {}, 'moduleDefinitions'),
    )) {
      moduleDirectory(directory);
      const definition = object(value, `moduleDefinitions.${directory}`);
      knownKeys(
        definition,
        ['name', 'description'],
        `moduleDefinitions.${directory}`,
      );
      moduleDefinitions[directory] = {
        name: string(definition.name, '分类名称').trim(),
        ...(definition.description === undefined
          ? {}
          : { description: string(definition.description, '分类说明').trim() }),
      };
    }
    const tasks = strings(item.tasks, 'tasks');
    const destinations =
      item.destinations === undefined
        ? undefined
        : object(item.destinations, 'destinations');
    if (destinations)
      knownKeys(destinations, ['feishu', 'git'], 'destinations');
    const mappings: Record<string, string> = {};
    for (const [key, id] of Object.entries(
      object(item.taskIdMappings ?? {}, 'taskIdMappings'),
    )) {
      const normalized = relative(key, 'taskIdMappings 路径');
      const parts = normalized.split('/');
      if (parts.length !== 3 || !['active', 'archive'].includes(parts[1] ?? ''))
        throw new Error(`身份映射路径应为 模块/active|archive/任务: ${key}`);
      mappings[normalized] = string(id, `taskIdMappings.${key}`).trim();
    }
    return {
      id: string(item.id, 'id').trim(),
      root,
      docsRoot: relative(item.docsRoot ?? 'docs', 'docsRoot'),
      ...(docsPath ? { docsPath } : {}),
      ...(modules === undefined ? {} : { modules }),
      ...(item.moduleDefinitions === undefined ? {} : { moduleDefinitions }),
      ...(tasks === undefined ? {} : { tasks }),
      materials: (strings(item.materials, 'materials') ?? []).map((v) =>
        relative(v, 'materials'),
      ),
      taskIdMappings: mappings,
      ...(destinations
        ? {
            destinations: {
              ...(destinations.feishu === undefined
                ? {}
                : { feishu: parseFeishuConfig(destinations.feishu) }),
              ...(destinations.git === undefined
                ? {}
                : { git: parseGitConfig(destinations.git, base) }),
            },
          }
        : {}),
    };
  });
  if (new Set(projects.map((p) => p.id)).size !== projects.length)
    throw new Error('project id 重复');
  const statePath =
    raw.statePath === undefined
      ? path.join(homedir(), '.taskbar', 'state.sqlite')
      : path.resolve(base, string(raw.statePath, 'statePath'));
  for (const project of projects) {
    if (
      within(
        project.docsPath ?? path.resolve(project.root, project.docsRoot),
        statePath,
      )
    )
      throw new Error('statePath 不得位于源文档根内');
  }
  const integrations =
    raw.integrations === undefined
      ? {}
      : object(raw.integrations, 'integrations');
  if (integrations) knownKeys(integrations, ['feishu'], 'integrations');
  return {
    path: posix(configPath),
    statePath,
    projects,
    ...(integrations?.feishu === undefined
      ? {}
      : {
          integrations: { feishu: parseFeishuIntegration(integrations.feishu) },
        }),
  };
}

export function configureFeishuIntegration(
  file: string,
  value: FeishuIntegrationConfig | null,
): Config {
  const raw = readConfig(file);
  parseConfig(raw, file);
  const item = object(raw.integrations ?? {}, 'integrations');
  if (value === null) delete item.feishu;
  else item.feishu = parseFeishuIntegration(value);
  if (Object.keys(item).length) raw.integrations = item;
  else delete raw.integrations;
  return writeConfig(raw, file);
}

export function configureFeishu(
  file: string,
  projectId: string,
  value: FeishuConfig,
): Config {
  const raw = readConfig(file);
  const config = parseConfig(raw, file);
  const index = config.projects.findIndex(
    (project) => project.id === projectId,
  );
  if (index < 0) throw new Error(`未登记项目: ${projectId}`);
  const item = object((raw.projects as unknown[])[index], 'project');
  item.destinations = {
    ...object(item.destinations ?? {}, 'destinations'),
    feishu: parseFeishuConfig(value),
  };
  return writeConfig(raw, file);
}

export function loadConfig(explicit?: string): Config {
  const file = configFile(explicit);
  return parseConfig(readConfig(file), file);
}

function writeConfig(raw: Record<string, unknown>, file: string): Config {
  const config = parseConfig(raw, file);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(raw, null, 2)}\n`, 'utf8');
  return config;
}

export function registerProject(options: {
  directory?: string;
  projectId?: string;
  docsRoot?: string;
  config?: string;
}): { config: Config; project: ProjectConfig; created: boolean } {
  const file = configFile(options.config);
  const raw = readConfig(file, true);
  const config = parseConfig(raw, file);
  const root = realpathSync(path.resolve(options.directory ?? process.cwd()));
  if (!statSync(root).isDirectory()) throw new Error(`项目根不是目录: ${root}`);
  const matches = config.projects.filter(
    (project) => path.relative(project.root, root) === '',
  );
  const existing =
    options.projectId === undefined
      ? matches[0]
      : matches.find((project) => project.id === options.projectId);
  if (matches.length) {
    if (!existing || (matches.length > 1 && options.projectId === undefined))
      throw new Error(
        `此目录已登记为 ${matches.map((p) => p.id).join(', ')}；请用 --project 指定已有 ID`,
      );
    if (
      options.docsRoot !== undefined &&
      relative(options.docsRoot, 'docsRoot') !== existing.docsRoot
    )
      throw new Error(
        `项目 ${existing.id} 已使用文档根 ${existing.docsRoot}；init 不覆盖已有配置`,
      );
    return { config, project: existing, created: false };
  }
  const id = string(
    options.projectId ?? path.basename(root).toLowerCase(),
    'project id（可用 --project 指定）',
  ).trim();
  if (config.projects.some((project) => project.id === id))
    throw new Error(
      `项目 ID 已被其他目录使用: ${id}；请用 --project 指定其他 ID`,
    );
  const item = {
    id,
    root: posix(root),
    docsRoot: relative(options.docsRoot ?? 'docs', 'docsRoot'),
    moduleDefinitions: {},
  };
  (raw.projects as unknown[]).push(item);
  const updated = writeConfig(raw, file);
  const project = updated.projects.find((p) => p.id === id);
  if (!project) throw new Error(`配置中未找到刚登记的项目: ${id}`);
  return { config: updated, project, created: true };
}

export function selectProjects(
  config: Config,
  id?: string,
  useCwd = false,
): ProjectConfig[] {
  if (id !== undefined) {
    const project = config.projects.find((p) => p.id === id);
    if (!project) throw new Error(`未登记项目: ${id}`);
    return [project];
  }
  if (useCwd) {
    const cwd = realpathSync(process.cwd());
    const direct = config.projects.filter((p) => within(p.root, cwd));
    const candidates = direct.length
      ? direct
      : config.projects.filter(
          (p) => !!p.docsPath && sameSourceRepository(p.root, cwd),
        );
    if (!direct.length && candidates.length > 1)
      throw new Error(
        '当前源码 worktree 对应多个已登记项目；请用 --project 指定',
      );
    const matches = candidates.sort((a, b) => b.root.length - a.root.length);
    const closest = matches[0];
    if (closest) {
      if (matches[1] && path.relative(closest.root, matches[1].root) === '')
        throw new Error('当前目录对应多个已登记项目；请用 --project 指定');
      return [closest];
    }
    return [];
  }
  return config.projects;
}

export function registerModule(options: {
  directory: string;
  name?: string;
  description?: string;
  projectId?: string;
  config?: string;
}): {
  config: Config;
  projectId: string;
  directory: string;
  definition: ModuleDefinition;
} {
  const file = configFile(options.config);
  const raw = readConfig(file);
  const config = parseConfig(raw, file);
  const selected = selectProjects(config, options.projectId, true);
  const project = selected[0];
  if (!project || selected.length !== 1)
    throw new Error('请在已登记项目目录运行，或用 --project 指定项目');
  if (
    options.projectId === undefined &&
    !within(project.root, realpathSync(process.cwd()))
  )
    throw new Error('当前目录不在已登记项目内；请用 --project 指定项目');
  const directory = moduleDirectory(options.directory);
  const previous = project.moduleDefinitions?.[directory];
  const description = options.description ?? previous?.description;
  const definition: ModuleDefinition = {
    name: string(
      options.name ?? previous?.name ?? directory,
      '分类名称',
    ).trim(),
    ...(description === undefined
      ? {}
      : { description: string(description, '分类说明').trim() }),
  };
  const item = object(
    (raw.projects as unknown[])[config.projects.indexOf(project)],
    'project',
  );
  item.moduleDefinitions = {
    ...object(item.moduleDefinitions ?? {}, 'moduleDefinitions'),
    [directory]: definition,
  };
  return {
    config: writeConfig(raw, file),
    projectId: project.id,
    directory,
    definition,
  };
}
