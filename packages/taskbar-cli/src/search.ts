import { readFileSync } from 'node:fs';
import { sourcePath } from './paths.js';
import type { ProjectConfig, Task } from './types.js';

/**
 * 只读关键词检索：按任务 ID、标题、模块与目标段排序，不建索引、不写库。
 * 目标段先于全文命中，来自「检索效率」小样的结论；精确 ID 始终排在最前。
 */
export interface SearchMatch {
  task: Task;
  score: number;
  /** 命中的查询词，便于判断是否需要继续读全文。 */
  matched: string[];
  /** 查询整体与 task_id 相同，可直达该任务。 */
  exactId: boolean;
}

/** 只取描述「要做什么、做到什么程度」的章节，背景叙述留在正文层加权。 */
const targetHeading = /目标|需求|结论|范围|依据|问题/;
const asciiWord = /[a-z0-9][a-z0-9_.\-/]*/g;
const cjkRun = /[\u3400-\u9fff]+/g;
const fieldWeights = {
  title: 6,
  module: 4,
  target: 3,
  next: 1,
  body: 1,
};
/** 目标段只取前若干字符，保持排序依据稳定且可预测。 */
const targetLimit = 600;

export function queryTerms(query: string): string[] {
  const lower = query.toLowerCase();
  const terms = new Set<string>();
  for (const word of lower.match(asciiWord) ?? [])
    if (word.length > 1 || /\d/.test(word)) terms.add(word);
  for (const run of lower.match(cjkRun) ?? []) {
    if (run.length === 1) terms.add(run);
    else
      for (let index = 0; index < run.length - 1; index += 1)
        terms.add(run.slice(index, index + 2));
  }
  return [...terms];
}

/** 抽取标题为「目标/需求/结论」等章节的正文，作为排序材料。 */
export function targetSections(markdown: string): string {
  const lines = markdown.replace(/^\uFEFF/, '').split(/\r?\n/);
  const collected: string[] = [];
  let length = 0;
  let collecting = false;
  for (const line of lines) {
    const heading = /^(#{1,2})[ \t]+(.+?)[ \t]*$/.exec(line);
    if (heading) {
      collecting = heading[1] === '##' && targetHeading.test(heading[2] ?? '');
      continue;
    }
    const text = line.trim();
    if (!collecting || !text) continue;
    collected.push(text);
    length += text.length + 1;
    if (length >= targetLimit) break;
  }
  return collected.join('\n').slice(0, targetLimit);
}

function hits(text: string, term: string): number {
  if (!text || !term) return 0;
  const lower = text.toLowerCase();
  let count = 0;
  let from = 0;
  while (count < 3) {
    const index = lower.indexOf(term, from);
    if (index < 0) break;
    count += 1;
    from = index + term.length;
  }
  return count;
}

export function scoreTask(
  task: Task,
  query: string,
  terms: string[],
  markdown: string,
): SearchMatch {
  const target = targetSections(markdown);
  const body = markdown.replace(/^---[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '');
  const fields = [
    [task.title, fieldWeights.title],
    [task.module, fieldWeights.module],
    [task.classification ?? '', fieldWeights.module],
    [target, fieldWeights.target],
    [task.nextStep, fieldWeights.next],
    [body, fieldWeights.body],
  ] as const;
  let score = 0;
  const matched = new Set<string>();
  for (const [text, weight] of fields) {
    // 同一字段只扫一次：命中次数用于加权，命中词用于说明为什么排在这里。
    for (const term of terms) {
      const count = hits(text, term);
      if (!count) continue;
      score += count * weight;
      matched.add(term);
    }
  }
  // 整句命中标题或目标段时给稳定加成，避免只靠二元词偶然组合排在前面。
  const phrase = query.trim().toLowerCase();
  if (phrase && task.title.toLowerCase().includes(phrase)) score += 15;
  if (phrase && target.toLowerCase().includes(phrase)) score += 8;
  const exactId = task.taskId.toLowerCase() === phrase;
  return {
    task,
    score: matched.size ? score : 0,
    matched: [...matched].sort(),
    exactId,
  };
}

export function searchTasks(
  projects: ProjectConfig[],
  tasks: Task[],
  query: string,
  limit = 10,
): SearchMatch[] {
  const terms = queryTerms(query);
  const phrase = query.trim();
  // 精确 ID 不依赖分词：task_id 允许任意非空字符串（如 A、ЗАДАЧА），
  // 这类 ID 取不出关键词也必须能直达。
  if (!phrase) return [];
  const roots = new Map(projects.map((project) => [project.id, project.root]));
  const matches: SearchMatch[] = [];
  for (const task of tasks) {
    const root = roots.get(task.projectId);
    if (root === undefined) continue;
    let markdown = '';
    try {
      markdown = readFileSync(sourcePath(root, task.readme), 'utf8');
    } catch {
      // README 不可读时仍可按 ID、标题和模块排序，缺失正文不算检索失败。
      markdown = '';
    }
    const match = scoreTask(task, phrase, terms, markdown);
    if (match.score > 0 || match.exactId) matches.push(match);
  }
  return matches
    .sort(
      (a, b) =>
        Number(b.exactId) - Number(a.exactId) ||
        b.score - a.score ||
        b.task.updatedAt.localeCompare(a.task.updatedAt) ||
        a.task.projectId.localeCompare(b.task.projectId) ||
        a.task.taskId.localeCompare(b.task.taskId),
    )
    .slice(0, Math.max(1, limit));
}
