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
import { localReferences, parseTaskMarkdown } from '../markdown.js';
import { excluded } from '../materials.js';
import { projectPath, referencePath } from '../paths.js';
import type { ProjectConfig } from '../types.js';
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
function findDirectory(
  destination: GitConfig,
  ref: string,
  files: string[],
  taskId: string,
  mappings: Record<string, string>,
): string | undefined {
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

function sharedReferences(
  project: ProjectConfig,
  file: string,
  content: Buffer,
) {
  const source = path.posix.join(project.docsRoot, file);
  const references: string[] = [];
  for (const link of localReferences(content.toString('utf8'))) {
    let target: string | undefined;
    try {
      target = referencePath(source, link.url);
    } catch (error) {
      if (error instanceof URIError) continue;
      throw error;
    }
    if (!target) continue;
    const relative = path.isAbsolute(target)
      ? projectPath(project, target)
      : target;
    if (!relative || excluded(relative)) continue;
    const registered = project.materials.some((material) => {
      const root = material.replace(/\/+$/, '');
      return relative === root || relative.startsWith(`${root}/`);
    });
    if (!registered) continue;
    const inside = path.posix
      .relative(project.docsRoot, relative)
      .replace(/\/+$/, '');
    if (inside && inside !== '..' && !inside.startsWith('../'))
      references.push(inside);
  }
  return references;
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
  const archive = await git.filesAt(destination, ref);
  const directory = findDirectory(
    destination,
    ref,
    archive,
    options.taskId,
    project.taskIdMappings,
  );
  if (!directory)
    throw new Error(`在 ${options.ref} 中未找到任务包: ${options.taskId}`);
  // Set 迭代会继续访问新加入的共享文档，同时去重循环引用。
  const files = new Set(
    archive.filter((file) => file.startsWith(`${directory}/`)),
  );
  const available = new Set(archive);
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
      if (project.materials.length && /\.md$/i.test(file)) {
        for (const reference of sharedReferences(project, file, content)) {
          if (available.has(reference)) {
            files.add(reference);
            continue;
          }
          const children = archive.filter(
            (entry) => entry.startsWith(`${reference}/`) && !excluded(entry),
          );
          if (!children.length)
            errors.push(`${file}：指定版本缺少共享材料 ${reference}`);
          for (const child of children) files.add(child);
        }
      }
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
