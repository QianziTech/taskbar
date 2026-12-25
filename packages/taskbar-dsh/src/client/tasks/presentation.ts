import type { Task } from '../../contracts.js';
import { fromMarkdown } from 'mdast-util-from-markdown';

type Root = ReturnType<typeof fromMarkdown>;
type RootContent = Root['children'][number];

export const stateNames: Record<string, string> = {
  active: '进行中',
  implementation_reported: '待审查',
  needs_work: '待返工',
  formal_review: '审查中',
  substantive_review_pending: '待复检',
  review_blocked: '审查阻塞',
  accepted: '已验收',
  canceled: '已取消',
  superseded: '已替代',
  archived: '已归档',
};
export const taskState = (task: Task) =>
  task.area === 'archive' ? 'archived' : (task.state ?? 'unknown');

export function sortTasks(tasks: Task[]): Task[] {
  const rank = (priority: string | null) =>
    /^P[0-3]$/.test(priority ?? '') ? Number(priority!.slice(1)) : 4;
  return [...tasks].sort(
    (a, b) =>
      rank(a.priority) - rank(b.priority) ||
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.taskId.localeCompare(b.taskId),
  );
}

export function materialLabel(file: string, readme: string): string {
  const directory =
    readme.replaceAll('\\', '/').split('/').slice(0, -1).join('/') + '/';
  return file.startsWith(directory)
    ? file.slice(directory.length)
    : `外部材料 · ${file}`;
}

export function resolveMaterial(
  file: string,
  target: string,
): string | undefined {
  if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(target)) return undefined;
  const parts = file.replaceAll('\\', '/').split('/').slice(0, -1);
  let decoded: string;
  try {
    decoded = decodeURIComponent(target.split(/[?#]/)[0]);
    if (/^(?:[a-z][\w+.-]*:|[/\\])/i.test(decoded)) return undefined;
  } catch {
    return undefined;
  }
  for (const part of decoded.replaceAll('\\', '/').split('/')) {
    if (part === '..') {
      if (!parts.length) return undefined;
      parts.pop();
    } else if (part && part !== '.') parts.push(part);
  }
  return parts.join('/');
}

export interface Reading {
  task: Task;
  file: string;
  anchor: string;
  scrollTop?: number;
}

export function resolveTaskLink(
  task: Task,
  file: string,
  files: string[],
  tasks: Task[],
  target: string,
): Reading | undefined {
  const path = target.startsWith('#') ? file : resolveMaterial(file, target);
  if (!path) return;
  let anchor = '';
  try {
    if (target.includes('#'))
      anchor = decodeURIComponent(target.slice(target.indexOf('#') + 1));
  } catch {
    return;
  }
  for (const candidate of tasks) {
    if (candidate.projectId !== task.projectId) continue;
    const directory = candidate.readme.slice(
      0,
      candidate.readme.lastIndexOf('/'),
    );
    if (path !== directory && !path.startsWith(directory + '/')) continue;
    if (candidate.conflicts.length) return;
    return {
      task: candidate,
      file: path === directory ? candidate.readme : path,
      anchor,
    };
  }
  if (files.includes(path)) return { task, file: path, anchor };
}

// DSH removes fragments before decoding the file path. Preserve local destinations
// through that decoding step, leaving Markdown examples and external URLs intact.
export function preserveFragments(text: string): string {
  if (!text.includes('#')) return text;
  let result = '';
  let cursor = 0;
  const visit = (node: Root | RootContent) => {
    if (
      (node.type === 'link' || node.type === 'definition') &&
      node.url.includes('#') &&
      !/^(?:[a-z][\w+.-]*:|[/\\])/i.test(node.url)
    ) {
      const start = node.position?.start.offset;
      const end = node.position?.end.offset;
      if (start === undefined || end === undefined) return;
      const raw = text.slice(start, end);
      const offset = raw.indexOf(
        node.url,
        node.type === 'link' ? raw.indexOf('](') + 2 : raw.indexOf(']:') + 2,
      );
      if (offset < 0) return;
      result +=
        text.slice(cursor, start + offset) +
        node.url.replaceAll('%', '%25').replaceAll('#', '%23');
      cursor = start + offset + node.url.length;
    } else if ('children' in node) {
      for (const child of node.children) visit(child);
    }
  };
  visit(fromMarkdown(text));
  return result + text.slice(cursor);
}

export function headingIndex(headings: string[], anchor: string): number {
  const slug = (value: string) =>
    value
      .trim()
      .toLowerCase()
      .replace(/[^\p{Letter}\p{Number}\p{Mark}\s_-]/gu, '')
      .replace(/\s/g, '-');
  const wanted = slug(anchor);
  const used = new Set<string>();
  return headings.findIndex((heading) => {
    const base = slug(heading);
    let id = base;
    let suffix = 0;
    while (used.has(id)) id = base + '-' + ++suffix;
    used.add(id);
    return id === wanted || heading.trim() === anchor;
  });
}
export const isImage = (file: string) =>
  /\.(png|jpe?g|gif|webp|avif|svg|bmp)$/i.test(file);
export const isText = (file: string) =>
  /\.(md|markdown|txt|json|ya?ml|csv|tsv|xml|html|css|[cm]?js|tsx?|py|ini|toml|sql|sh|ps1)$/i.test(
    file,
  );

export function referencedImages(
  text: string,
  file: string,
  files: string[],
): string[] {
  const tree = fromMarkdown(text);
  const definitions = new Map<string, string>();
  const destinations: string[] = [];
  const visit = (node: Root | RootContent, images: boolean) => {
    if (
      !images &&
      node.type === 'definition' &&
      !definitions.has(node.identifier)
    )
      definitions.set(node.identifier, node.url);
    if (images && node.type === 'image') destinations.push(node.url);
    if (images && node.type === 'imageReference') {
      const url = definitions.get(node.identifier);
      if (url) destinations.push(url);
    }
    if ('children' in node)
      for (const child of node.children) visit(child, images);
  };
  visit(tree, false);
  visit(tree, true);
  return [
    ...new Set(
      destinations
        .map((target) => resolveMaterial(file, target))
        .filter(
          (path): path is string =>
            !!path && files.includes(path) && isImage(path),
        ),
    ),
  ];
}

export function workspacePath(path: string): string {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path))
    return path.replaceAll('\\', '/').replace(/\/+$/, '').toLowerCase();
  return path.replace(/\/+$/, '') || '/';
}

export function taskPrompt(task: Task): string | undefined {
  if (task.area !== 'active' || task.conflicts.length) return undefined;
  const actions: Record<string, string> = {
    active:
      '读取任务包目标、范围和计划，按已批准范围继续执行；若任务仅授权调研或设计，先完成该阶段，不自行扩大实施授权。',
    needs_work: '读取任务包和已有审查反馈，针对原验收缺口返工并验证。',
    implementation_reported:
      '核对任务包交付与验证证据，按 documentation-governance 的既有规则继续低成本实现审查。',
    review_blocked:
      '检查任务包记录的审查阻塞原因，先解决缺失证据或配置；需要人工选择时明确说明。',
    substantive_review_pending:
      '读取任务包和现有审查结果，说明待复检事项；高级复检须按已有明确授权执行，缺少授权时先确认。',
    accepted:
      '核对任务包的整体目标、已验收范围与剩余事项，依照 documentation-governance 判断是否具备归档条件，不以局部通过代替整包完成。',
  };
  const action = actions[task.state ?? ''];
  return action
    ? `请使用 documentation-governance 处理任务包「${task.title}」（${task.taskId}）。\n任务路径：${task.readme}\n当前状态：${stateNames[taskState(task)] ?? task.state}\n${action}`
    : undefined;
}
