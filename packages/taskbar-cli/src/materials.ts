import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { localReferences } from './markdown.js';
import { message, posix, sourcePath, within } from './paths.js';
import type { MaterialIssue, Materials, ProjectConfig, Task } from './types.js';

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
    references: [],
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
    for (const link of localReferences(
      readFileSync(path.join(project.root, relative), 'utf8'),
    )) {
      let target = link.url;
      let referenceOnly = false;
      try {
        const decoded = decodeURIComponent(
          link.url.split(/[?#]/)[0] ?? '',
        ).replaceAll('\\', '/');
        if (!decoded) continue;
        const absolute = path.resolve(
          project.root,
          path.dirname(relative),
          decoded,
        );
        target = within(project.root, absolute)
          ? posix(path.relative(project.root, absolute))
          : posix(absolute);
        if (
          /^[a-z][a-z\d+.-]*:/i.test(decoded) ||
          !within(project.root, absolute)
        )
          throw new Error('引用超出已配置项目来源');
        // Ordinary documents and source-code citations do not imply backup selection.
        referenceOnly =
          !link.image &&
          /\.(md|markdown|txt|html?|[cm]?[jt]sx?|vue|py|java|rs|go|cs|cpp|c|h|sh|ps1)$/i.test(
            target,
          );
        const resolved = sourcePath(project.root, target);
        const stat = lstatSync(resolved);
        if (!link.image && stat.isDirectory()) referenceOnly = true;
        const selected = stat.isDirectory()
          ? [...files].some((file) => file.startsWith(`${target}/`))
          : files.has(target);
        if (!selected)
          (referenceOnly ? result.references : result.unresolved).push({
            path: target,
            referencedBy: relative,
            reason: referenceOnly
              ? '引用未选入材料范围'
              : '必要图片或附件未选入 materials',
          });
      } catch (error) {
        // Missing ordinary references are informational; unsafe paths remain blocking.
        const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
        (referenceOnly && missing ? result.references : result.unresolved).push(
          {
            path: target,
            referencedBy: relative,
            reason: message(error),
          },
        );
      }
    }
  }
  function merge(issues: MaterialIssue[]): MaterialIssue[] {
    const unique = new Map<string, MaterialIssue>();
    for (const issue of issues) {
      const key = issue.path;
      const previous = unique.get(key);
      const sources = new Set([
        ...(previous?.referencedByAll ?? []),
        ...(issue.referencedBy ? [issue.referencedBy] : []),
      ]);
      unique.set(key, {
        ...(previous ?? issue),
        ...(sources.size ? { referencedByAll: [...sources] } : {}),
      });
    }
    return [...unique.values()];
  }
  result.unresolved = merge(result.unresolved);
  const required = new Set(result.unresolved.map((issue) => issue.path));
  result.unresolved = merge([
    ...result.unresolved,
    ...result.references.filter((issue) => required.has(issue.path)),
  ]);
  result.references = merge(result.references).filter(
    (issue) => !required.has(issue.path),
  );
  result.files = [...files].sort();
  result.completeSelection = result.unresolved.length === 0;
  return result;
}
