import { readFileSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { Config, ProjectConfig } from './types.js';
import { posix, within } from './paths.js';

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

export function loadConfig(explicit?: string): Config {
  const configPath = path.resolve(
    explicit ?? path.join(homedir(), '.taskbar', 'config.json'),
  );
  const raw = object(
    JSON.parse(
      readFileSync(configPath, 'utf8').replace(/^\uFEFF/, ''),
    ) as unknown,
    'config',
  );
  knownKeys(raw, ['projects', 'statePath'], 'config');
  if (!Array.isArray(raw.projects) || raw.projects.length === 0)
    throw new Error('projects 至少包含一个项目');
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
        'tasks',
        'materials',
        'taskIdMappings',
      ],
      `projects[${index}]`,
    );
    const root = realpathSync(path.resolve(base, string(item.root, 'root')));
    if (!statSync(root).isDirectory())
      throw new Error(`项目根不是目录: ${root}`);
    const modules = strings(item.modules, 'modules');
    if (
      modules?.some(
        (name) => name === '.' || name === '..' || /[/\\]/.test(name),
      )
    )
      throw new Error('modules 必须为模块目录名');
    const tasks = strings(item.tasks, 'tasks');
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
      ...(modules === undefined ? {} : { modules }),
      ...(tasks === undefined ? {} : { tasks }),
      materials: (strings(item.materials, 'materials') ?? []).map((v) =>
        relative(v, 'materials'),
      ),
      taskIdMappings: mappings,
    };
  });
  if (new Set(projects.map((p) => p.id)).size !== projects.length)
    throw new Error('project id 重复');
  const statePath =
    raw.statePath === undefined
      ? path.join(homedir(), '.taskbar', 'state.sqlite')
      : path.resolve(base, string(raw.statePath, 'statePath'));
  for (const project of projects) {
    if (within(path.resolve(project.root, project.docsRoot), statePath))
      throw new Error('statePath 不得位于源文档根内');
  }
  return { path: posix(configPath), statePath, projects };
}
