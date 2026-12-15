import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { loadConfig } from '../config.js';
import * as git from '../adapters/git.js';
import { parseTaskMarkdown } from '../markdown.js';
import type { GitConfig } from '../adapters/git.js';

export interface RestoreOptions {
  configPath: string;
  projectId: string;
  taskId: string;
  ref: string;
  output: string;
  repository?: string;
}

export interface RestoreResult {
  ok: boolean;
  ref: string;
  taskId: string;
  projectId: string;
  directory: string;
  output: string;
  files: string[];
  errors: string[];
}

function destinationOf(configPath: string, options: RestoreOptions) {
  const config = loadConfig(configPath);
  const project = config.projects.find((item) => item.id === options.projectId);
  if (!project) throw new Error(`未登记项目: ${options.projectId}`);
  const configured = project.destinations?.git;
  const workdir = options.repository ?? configured?.workdir;
  if (!workdir)
    throw new Error('项目未配置 Git 目的地；请用 --repository 指定存档仓目录');
  return {
    project,
    destination: {
      workdir: path.resolve(workdir),
      remote: configured?.remote ?? 'origin',
      branch: configured?.branch ?? 'HEAD',
    },
  };
}

/**
 * 在指定版本里按现有身份规则定位任务包：frontmatter task_id、
 * taskIdMappings 或 discover 使用的 `${module}-${name}` 派生 ID。
 * 只读存档仓，不依赖本机 SQLite。
 */
async function findDirectory(
  destination: GitConfig,
  ref: string,
  taskId: string,
  mappings: Record<string, string>,
): Promise<string | undefined> {
  const files = await git.filesAt(destination, ref);
  const readmes = files.filter((file) => /(^|\/)README\.md$/i.test(file));
  for (const readme of readmes) {
    const directory = path.posix.dirname(readme);
    const match = /^([^/]+)\/(active|archive)\/([^/]+)$/.exec(directory);
    if (!match) continue;
    const text = git.readBlob(destination, ref, readme).toString('utf8');
    const parsed = parseTaskMarkdown(text);
    const mapped = mappings[directory];
    if (parsed.taskId && mapped && parsed.taskId !== mapped) continue;
    const identity = parsed.taskId ?? mapped ?? `${match[1]}-${match[3]}`;
    if (identity === taskId) return directory;
  }
  return undefined;
}

export async function restoreTask(
  options: RestoreOptions,
): Promise<RestoreResult> {
  const { destination, project } = destinationOf(options.configPath, options);
  const projectId = project.id;
  const output = path.resolve(options.output);
  if (existsSync(output) && statSync(output).isDirectory()) {
    const entries = readdirSync(output);
    if (entries.length)
      throw new Error(`输出目录已存在且不为空：${output}；请换一个新目录`);
  }
  const ref = await git.resolveRef(destination, options.ref);
  const directory = await findDirectory(
    destination,
    ref,
    options.taskId,
    project.taskIdMappings,
  );
  if (!directory)
    throw new Error(`在 ${options.ref} 中未找到任务包: ${options.taskId}`);
  const files = await git.filesAt(destination, ref, directory);
  const errors: string[] = [];
  const written: string[] = [];
  for (const file of files) {
    const target = path.resolve(output, file);
    const relative = path.relative(output, target);
    if (relative.startsWith('..') || path.isAbsolute(relative)) {
      errors.push(`${file}：路径超出输出目录`);
      continue;
    }
    try {
      const content = git.readBlob(destination, ref, file);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, content);
      written.push(file);
    } catch (error) {
      errors.push(
        `${file}：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
  return {
    ok: errors.length === 0 && written.length > 0,
    ref,
    taskId: options.taskId,
    projectId,
    directory,
    output,
    files: written,
    errors,
  };
}
