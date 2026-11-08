import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { localLinks } from './markdown.js';
import { message, posix, sourcePath, within } from './paths.js';
import type { Materials, ProjectConfig, Task } from './types.js';

const ignoredDirectories = new Set([
  '.git',
  'node_modules',
  'dist',
  'coverage',
  '.taskbar',
  '__pycache__',
  '.pytest_cache',
]);

function excluded(relative: string): boolean {
  const parts = relative.split('/');
  const name = parts.at(-1) ?? '';
  return (
    parts.some((part) => ignoredDirectories.has(part)) ||
    /^\.env(?:\.|$)/.test(name) ||
    /(?:\.local\.json|\.sqlite(?:-.*)?|\.log|\.py[co])$/i.test(name)
  );
}

export function collectMaterials(
  project: ProjectConfig,
  task: Task,
): Materials {
  const files = new Set<string>();
  const result: Materials = {
    files: [],
    excluded: [],
    unresolved: [],
    completeSelection: true,
  };
  function collect(relative: string): void {
    relative = posix(path.normalize(relative));
    if (excluded(relative)) {
      result.excluded.push({
        path: relative,
        reason: '凭据、本机配置或运行产物不属于任务资料',
      });
      return;
    }
    try {
      const absolute = sourcePath(project.root, relative);
      const stat = lstatSync(absolute);
      if (stat.isDirectory()) {
        for (const entry of readdirSync(absolute).sort())
          collect(posix(path.join(relative, entry)));
      } else if (stat.isFile()) files.add(relative);
      else
        result.unresolved.push({
          path: relative,
          reason: '不是普通文件或目录',
        });
    } catch (error) {
      result.unresolved.push({ path: relative, reason: message(error) });
    }
  }
  collect(task.relativeDirectory);
  for (const material of project.materials) collect(material);
  for (const relative of files) {
    if (!/\.md$/i.test(relative)) continue;
    for (const link of localLinks(
      readFileSync(path.join(project.root, relative), 'utf8'),
    )) {
      try {
        const decoded = decodeURIComponent(
          link.split(/[?#]/)[0] ?? '',
        ).replaceAll('\\', '/');
        if (!decoded) continue;
        const absolute = path.resolve(
          project.root,
          path.dirname(relative),
          decoded,
        );
        if (
          /^[a-z][a-z\d+.-]*:/i.test(decoded) ||
          !within(project.root, absolute)
        )
          throw new Error('引用超出已配置项目来源');
        const target = posix(path.relative(project.root, absolute));
        const resolved = sourcePath(project.root, target);
        const stat = lstatSync(resolved);
        const selected = stat.isDirectory()
          ? [...files].some((file) => file.startsWith(`${target}/`))
          : files.has(target);
        if (!selected)
          result.unresolved.push({
            path: target,
            referencedBy: relative,
            reason: '依赖未选入 materials',
          });
      } catch (error) {
        result.unresolved.push({
          path: link,
          referencedBy: relative,
          reason: message(error),
        });
      }
    }
  }
  result.files = [...files].sort();
  result.completeSelection = result.unresolved.length === 0;
  return result;
}
