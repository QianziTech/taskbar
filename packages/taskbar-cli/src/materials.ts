import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { localReferences } from './markdown.js';
import {
  message,
  posix,
  projectPath,
  referencePath,
  sourcePath,
  sourceLocation,
} from './paths.js';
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

export function excluded(relative: string): boolean {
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
      const absolute = sourcePath(project, relative);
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
      readFileSync(sourcePath(project, relative), 'utf8'),
    )) {
      let target = link.url;
      // Only files the reader cannot do without are required: embedded images and
      // binary attachments. Code, logs, config and ordinary documents are notices,
      // because 飞书 only needs readable body plus necessary assets.
      let required = link.image;
      try {
        // 与正文发布共用同一套归一化：查询串和片段不参与本地文件路径。
        const referenced = referencePath(relative, link.url);
        if (!referenced) continue;
        const absolute = sourceLocation(project, referenced);
        // 项目内路径统一折成相对项目根目录的写法，绝对引用与相对引用落到同一目标。
        const selectedPath = projectPath(project, absolute);
        target = selectedPath ?? posix(absolute);
        if (!selectedPath) {
          result.references.push({
            path: target,
            referencedBy: relative,
            reason: '引用位于项目范围外，未拉取；需要时显式加入 materials',
          });
          continue;
        }
        // 扩展名在读取前判定，缺失的图片/附件同样算必要缺口。
        required =
          link.image ||
          /\.(png|jpe?g|gif|bmp|webp|svg|pdf|docx?|xlsx?|pptx?|zip|7z|rar|tar|gz|tgz|csv|mp[34]|wav|mov)$/i.test(
            target,
          );
        const resolved = sourcePath(project, target);
        const stat = lstatSync(resolved);
        if (stat.isDirectory()) required = link.image;
        const selected = stat.isDirectory()
          ? [...files].some((file) => file.startsWith(`${target}/`))
          : files.has(target);
        if (!selected)
          (required ? result.unresolved : result.references).push({
            path: target,
            referencedBy: relative,
            reason: required
              ? '必要图片或附件未选入 materials'
              : '普通引用未选入材料范围；需要在飞书阅读时显式加入 materials',
          });
      } catch (error) {
        // 缺失的普通引用只是提示；必要图片/附件缺失才阻断。
        (required ? result.unresolved : result.references).push({
          path: target,
          referencedBy: relative,
          reason: message(error),
        });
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
