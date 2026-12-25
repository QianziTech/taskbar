import assert from 'node:assert/strict';
import test from 'node:test';
import {
  sortTasks,
  materialLabel,
  resolveMaterial,
  taskPrompt,
  referencedImages,
  resolveTaskLink,
  preserveFragments,
  headingIndex,
} from '../dist/client/tasks/presentation.js';

test('reader follows task directories and documents across filtered modules', () => {
  const source = {
    projectId: 'p',
    readme: 'docs/m/active/P2/README.md',
    conflicts: [],
  };
  const target = {
    projectId: 'p',
    readme: 'docs/m/active/原包/README.md',
    conflicts: [],
  };
  const tasks = [source, target];
  const follow = (url) =>
    resolveTaskLink(source, source.readme, [source.readme], tasks, url);
  for (const url of ['../原包/', '../原包/README.md']) {
    assert.deepEqual(follow(url), {
      task: target,
      file: target.readme,
      anchor: '',
    });
  }
  assert.deepEqual(follow('../原包/regression.md#独立发布和集成'), {
    task: target,
    file: 'docs/m/active/原包/regression.md',
    anchor: '独立发布和集成',
  });
  assert.equal(follow('#%E9%AA%8C%E6%94%B6').file, source.readme);
  assert.equal(follow('../原包副本/README.md'), undefined);
  assert.equal(follow('../原包/%2e%2e/secret'), undefined);
  assert.equal(follow('../原包/README.md#%GG'), undefined);
  target.conflicts = ['duplicate'];
  assert.equal(follow('../原包/README.md'), undefined);
});

test('native file links retain heading fragments without changing code or web links', () => {
  const text =
    '[跳转](#验收) [说明][doc] [外链](https://example.org/#a) `[代码](#x)`\n\n[doc]: plan.md#步骤';
  const result = preserveFragments(text);
  assert.match(result, /\[跳转\]\(%23/);
  assert.match(result, /plan.md%23/);
  assert.ok(result.includes('https://example.org/#a'));
  assert.ok(result.includes('`[代码](#x)`'));
  assert.equal(headingIndex(['任务', '1. 验收', '1. 验收'], '1-验收-1'), 2);
  assert.equal(headingIndex(['任务'], '缺失'), -1);
});

test('priority outranks date; recent updates break ties and ungraded stays last', () => {
  const tasks = [
    { taskId: 'none', priority: null, updatedAt: '2026-11-30' },
    { taskId: 'normal', priority: 'P2', updatedAt: '2026-11-29' },
    { taskId: 'urgent-old', priority: 'P0', updatedAt: '2026-11-20' },
    { taskId: 'urgent-new', priority: 'P0', updatedAt: '2026-11-28' },
    { taskId: 'high', priority: 'P1', updatedAt: '2026-11-28' },
    { taskId: 'low', priority: 'P3', updatedAt: '2026-11-28' },
  ];
  assert.deepEqual(
    sortTasks(tasks).map((t) => t.taskId),
    ['urgent-new', 'urgent-old', 'high', 'normal', 'low', 'none'],
  );
  assert.equal(tasks[0].taskId, 'none');
});

test('image discovery resolves reference and inline images without reading code examples', () => {
  const base = 'docs/m/active/t/README.md';
  const files = ['docs/m/active/t/a.png', 'docs/m/active/t/图 片.png'];
  const text =
    '![one](a.png)\n![two][ref]\n\n[ref]: %E5%9B%BE%20%E7%89%87.png\n\n```md\n![fake](b.png)\n```\n![missing](missing.png)';
  assert.deepEqual(referencedImages(text, base, files), files);
});

test('material paths stay distinct and encoded relative links resolve inside the task', () => {
  const readme = 'docs/模块/active/task/README.md';
  assert.equal(
    materialLabel('docs/模块/active/task/assets/a.png', readme),
    'assets/a.png',
  );
  assert.equal(
    materialLabel('docs/模块/active/other/plan.md', readme),
    '外部材料 · docs/模块/active/other/plan.md',
  );
  assert.equal(
    resolveMaterial(readme, './assets/%E5%9B%BE.png'),
    'docs/模块/active/task/assets/图.png',
  );
  assert.equal(resolveMaterial(readme, '../../../../../../secret'), undefined);
  assert.equal(resolveMaterial(readme, 'file:///C:/secret'), undefined);
});

test('task startup follows the current state and never starts terminal or conflicted tasks', () => {
  const task = {
    taskId: 'T-1',
    title: '任务',
    readme: 'docs/m/active/t/README.md',
    state: 'active',
    area: 'active',
    conflicts: [],
  };
  assert.match(taskPrompt(task), /仅授权调研或设计/);
  assert.match(taskPrompt({ ...task, state: 'needs_work' }), /返工/);
  assert.match(
    taskPrompt({ ...task, state: 'substantive_review_pending' }),
    /缺少授权时先确认/,
  );
  for (const state of [
    'archived',
    'canceled',
    'superseded',
    'formal_review',
    null,
  ])
    assert.equal(taskPrompt({ ...task, state }), undefined);
  assert.equal(taskPrompt({ ...task, area: 'archive' }), undefined);
  assert.equal(taskPrompt({ ...task, conflicts: ['duplicate'] }), undefined);
});
