import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  readdirSync,
  renameSync,
  existsSync,
  rmSync,
  symlinkSync,
  utimesSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { parseTaskMarkdown } from '../dist/markdown.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

test('invalid body priority is reported instead of silently treated as absent', () => {
  for (const value of ['P9', 'urgent', 'P1 extra', '']) {
    const parsed = parseTaskMarkdown(
      `# Legacy\n> 状态：进行中\n> 优先级：${value}\n`,
    );
    assert.equal(parsed.priority, null);
    assert.deepEqual(parsed.warnings, [
      '优先级应为 P0、P1、P2 或 P3，当前显示未标注',
    ]);
  }
  const parsed = parseTaskMarkdown('# Legacy\n> 状态：进行中\n');
  assert.equal(parsed.priority, null);
  assert.deepEqual(parsed.warnings, []);
});

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'project');
  mkdirSync(root);
  const config = path.join(directory, 'settings', 'config.json');
  mkdirSync(path.dirname(config));
  const settings = {
    statePath: '../state/state.sqlite',
    projects: [{ id: 'demo', root: '../project', docsRoot: 'docs' }],
  };
  function configure(update = {}) {
    settings.projects[0] = { ...settings.projects[0], ...update };
    writeFileSync(config, JSON.stringify(settings));
  }
  configure();
  function file(relative, content) {
    const target = path.join(root, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
    return target;
  }
  function task(name, content, area = 'active', module = 'module') {
    return file(`docs/${module}/${area}/${name}/README.md`, content);
  }
  function run(args, cwd = directory) {
    const child = spawnSync(
      process.execPath,
      [cli, ...args, '--config', config, '--json'],
      { cwd, encoding: 'utf8' },
    );
    assert.equal(child.error, undefined);
    assert.notEqual(child.stdout.trim(), '', child.stderr);
    return {
      code: child.status,
      data: JSON.parse(child.stdout),
      stderr: child.stderr,
    };
  }
  return {
    directory,
    root,
    config,
    settings,
    configure,
    file,
    task,
    run,
    state: path.join(directory, 'state', 'state.sqlite'),
  };
}

function sourceFiles(root) {
  const result = {};
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      if (entry.isDirectory()) visit(target);
      else if (entry.isFile())
        result[path.relative(root, target)] = readFileSync(target);
    }
  }
  visit(root);
  return result;
}

test('projects enumerates consistently inside and outside a project; show/read share the material boundary', (t) => {
  const f = fixture(t);
  const source = f.task(
    '中文 空格',
    '---\ntask_id: TB-DSH-TEST\nstate: active\n---\n# 材料测试\n',
  );
  const relative = 'docs/module/active/中文 空格/plan.md';
  const content = '\uFEFF# 原始材料\r\n保留换行。\r\n';
  f.file(relative, content);
  f.file('outside.md', '不可读取');
  const before = readFileSync(source);
  assert.deepEqual(f.run(['projects'], f.root).data, f.run(['projects']).data);
  assert.equal(f.run(['projects']).data.projects[0].id, 'demo');
  const shown = f.run(['show', 'TB-DSH-TEST', '--project', 'demo']);
  assert.equal(shown.code, 0);
  assert.ok(shown.data.materials.files.includes(relative));
  const read = f.run([
    'read',
    relative,
    '--project',
    'demo',
    '--task',
    'TB-DSH-TEST',
  ]);
  assert.equal(read.code, 0);
  assert.equal(read.data.text, content);
  assert.deepEqual(readFileSync(source), before);
  assert.equal(
    f.run(['read', 'outside.md', '--project', 'demo', '--task', 'TB-DSH-TEST'])
      .code,
    2,
  );
  assert.equal(
    f.run([
      'read',
      '../config.json',
      '--project',
      'demo',
      '--task',
      'TB-DSH-TEST',
    ]).code,
    2,
  );
  assert.equal(f.run(['show', 'TB-DSH-TEST']).code, 2);
  assert.equal(f.run(['projects', '--unknown']).code, 2);
});

test('image reads return selected bytes and reject unselected paths or incompatible options', (t) => {
  const f = fixture(t);
  f.task('images', '---\ntask_id: IMAGES\nstate: active\n---\n# 图片\n');
  const relative = 'docs/module/active/images/图片.png';
  const bytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ1cAAAAASUVORK5CYII=',
    'base64',
  );
  f.file(relative, bytes);
  f.file('outside.png', bytes);
  const read = (file, flags = ['--image']) =>
    f.run(['read', file, '--project', 'demo', '--task', 'IMAGES', ...flags]);
  const image = read(relative);
  assert.equal(image.code, 0);
  assert.equal(
    image.data.dataUrl,
    `data:image/png;base64,${bytes.toString('base64')}`,
  );
  assert.equal(read('outside.png').code, 2);
  assert.equal(read('docs/module/active/images/README.md').code, 2);
  assert.equal(read(relative, ['--image', '--open']).code, 2);
  assert.equal(read(relative, []).code, 2);
});

test('show returns partial materials; read rejects binary and identity conflicts', (t) => {
  const f = fixture(t);
  f.task(
    'broken-link',
    '---\ntask_id: DSH-MATERIAL\nstate: active\n---\n# 材料\n[缺失](assets/missing.pdf)\n',
  );
  const binary = 'docs/module/active/broken-link/data.bin';
  f.file(binary, Buffer.from([0, 255, 129]));
  const partial = f.run(['show', 'DSH-MATERIAL', '--project', 'demo']);
  assert.equal(partial.code, 1);
  assert.ok(partial.data.materials.files.includes(binary));
  assert.ok(partial.data.materials.unresolved.length);
  assert.equal(
    f.run(['read', binary, '--project', 'demo', '--task', 'DSH-MATERIAL']).code,
    2,
  );
  f.task(
    'duplicate',
    '---\ntask_id: DSH-MATERIAL\nstate: active\n---\n# 重复\n',
  );
  const conflict = f.run(['show', 'DSH-MATERIAL', '--project', 'demo']);
  assert.equal(conflict.code, 2);
  assert.match(conflict.data.error, /身份冲突/);
});

test('tasks sort by declared update then README mtime and expose optional priority without rewriting sources', (t) => {
  const f = fixture(t);
  const old = f.task(
    'z-old',
    '---\ntask_id: OLD\nstate: active\npriority: P0\nupdated_at: 2026-01-02\n---\n# Old\n> 最近更新：2026-12-01\n',
  );
  f.task(
    'a-new',
    '# New\n> 状态：进行中\n> 最近更新：2026-11-09\n> 优先级：P1\n',
  );
  f.task(
    'b-same',
    '---\ntask_id: SAME\nstate: active\nupdated_at: 2026-11-09T00:00:00Z\n---\n# Same\n',
  );
  const fallback = f.task(
    'fallback',
    '---\ntask_id: FALLBACK\nstate: active\npriority: urgent\nupdated_at: 2026-02-30\n---\n# Fallback\n',
  );
  utimesSync(old, new Date('2026-12-01'), new Date('2026-12-01'));
  utimesSync(fallback, new Date('2026-06-01'), new Date('2026-06-01'));
  const before = sourceFiles(f.root);
  const result = f.run(['tasks', 'list']);
  assert.equal(result.code, 0);
  const tasks = result.data.tasks;
  assert.deepEqual(
    tasks.map((item) => item.updatedAt),
    [
      '2026-11-09T00:00:00.000Z',
      '2026-11-09T00:00:00.000Z',
      '2026-06-01T00:00:00.000Z',
      '2026-01-02T00:00:00.000Z',
    ],
  );
  assert.deepEqual(
    tasks.slice(0, 2).map((item) => item.taskId),
    new Date('2026-11-09T00:00:00Z').getDate() === 9
      ? ['SAME', 'module-a-new']
      : ['module-a-new', 'SAME'],
  );
  const legacy = tasks.find((item) => item.taskId === 'module-a-new');
  assert.equal(legacy.priority, 'P1');
  assert.equal(legacy.updatedAtSource, 'body');
  assert.equal(tasks.at(-1).priority, 'P0');
  assert.equal(tasks.at(-1).updatedAtSource, 'frontmatter');
  assert.equal(tasks[2].priority, null);
  assert.equal(tasks[2].updatedAtSource, 'file');
  assert.equal(tasks[2].warnings.length, 2);
  assert.deepEqual(sourceFiles(f.root), before);
});

test('explicit config works from a different cwd and dry-run leaves source and state untouched', (t) => {
  const f = fixture(t);
  f.task(
    'new',
    '\uFEFF---\r\ntask_id: T-1\r\nstate: active\r\n---\r\n# 标题\r\n\r\n## 下一步\r\n继续实现。\r\n\r\n## 其他\r\n不要提取\r\n',
  );
  f.file(
    'docs/module/active/new/assets/data.bin',
    Buffer.from([0, 255, 129, 1]),
  );
  const before = sourceFiles(f.root);
  const result = f.run(['sync', '--dry-run']);
  assert.equal(result.code, 0);
  assert.equal(result.data.mode, 'dry-run');
  assert.equal(result.data.tasks[0].title, '标题');
  assert.equal(result.data.tasks[0].nextStep, '继续实现。');
  assert.equal(result.data.plans[0].materials.files.length, 2);
  assert.equal(
    result.data.plans[0].destinations.backup.status,
    'not_configured',
  );
  assert.equal(existsSync(f.state), false);
  assert.deepEqual(sourceFiles(f.root), before);
});

test('legacy identity survives title changes and active-to-archive moves without changing source', (t) => {
  const f = fixture(t);
  const file = f.task('old', '# 旧标题\n> 状态：进行中\n');
  let result = f.run(['tasks', 'list']);
  assert.equal(result.code, 0);
  assert.equal(result.data.tasks[0].taskId, 'module-old');
  writeFileSync(file, '# 新标题\n> 状态：已完成\n');
  mkdirSync(path.join(f.root, 'docs/module/archive'));
  renameSync(path.dirname(file), path.join(f.root, 'docs/module/archive/old'));
  const before = sourceFiles(f.root);
  result = f.run(['tasks', 'list']);
  assert.equal(result.code, 0);
  assert.equal(result.data.tasks[0].taskId, 'module-old');
  assert.equal(result.data.tasks[0].area, 'archive');
  assert.equal(result.data.tasks[0].state, 'accepted');
  assert.equal(result.data.tasks[0].title, '新标题');
  assert.deepEqual(sourceFiles(f.root), before);
  const db = new DatabaseSync(f.state, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 1);
  assert.equal(
    db.prepare('SELECT relative_directory FROM tasks').get().relative_directory,
    'docs/module/archive/old',
  );
  db.close();
  const stateBefore = readFileSync(f.state);
  assert.equal(f.run(['sync', '--dry-run']).code, 0);
  assert.deepEqual(readFileSync(f.state), stateBefore);
});

test('explicit rename mapping persists and cannot override a declared ID', (t) => {
  const f = fixture(t);
  const readme = f.task('old', '# 旧包\n> 状态：进行中\n');
  assert.equal(f.run(['tasks', 'list']).code, 0);
  renameSync(
    path.dirname(readme),
    path.join(f.root, 'docs/module/active/renamed'),
  );
  f.configure({ taskIdMappings: { 'module/active/renamed': 'module-old' } });
  let result = f.run(['tasks', 'list']);
  assert.equal(result.data.tasks[0].taskId, 'module-old');
  assert.equal(result.data.tasks[0].identitySource, 'mapping');
  f.configure({ taskIdMappings: {} });
  result = f.run(['tasks', 'list']);
  assert.equal(result.data.tasks[0].taskId, 'module-old');
  assert.equal(result.data.tasks[0].identitySource, 'stored');
  mkdirSync(path.join(f.root, 'docs/module/archive'));
  renameSync(
    path.join(f.root, 'docs/module/active/renamed'),
    path.join(f.root, 'docs/module/archive/renamed'),
  );
  result = f.run(['tasks', 'list']);
  assert.equal(result.data.tasks[0].taskId, 'module-old');
  assert.equal(result.data.tasks[0].identitySource, 'stored');
  assert.equal(result.data.tasks[0].area, 'archive');
  renameSync(
    path.join(f.root, 'docs/module/archive/renamed'),
    path.join(f.root, 'docs/module/active/renamed'),
  );
  f.task('renamed', '---\ntask_id: explicit\nstate: active\n---\n# 任务\n');
  f.configure({ taskIdMappings: { 'module/active/renamed': 'different' } });
  result = f.run(['sync', '--dry-run']);
  assert.equal(result.code, 1);
  assert.match(result.data.errors[0].message, /冲突/);
});

test('duplicates are reported before task selection and healthy packages remain available', (t) => {
  const f = fixture(t);
  for (const name of ['first', 'second'])
    f.task(name, '---\ntask_id: repeated\nstate: active\n---\n# 重复\n');
  f.task('normal', '---\ntask_id: healthy\nstate: needs_work\n---\n# 正常\n');
  f.task('broken', '---\ntask_id: one\ntask_id: two\n---\n# 无效\n');
  const result = f.run(['tasks', 'list']);
  assert.equal(result.code, 1);
  assert.equal(result.data.taskCount, 3);
  assert.equal(
    result.data.tasks.filter((task) => task.conflicts.length === 2).length,
    2,
  );
  assert.equal(result.data.errors.length, 2);
  const db = new DatabaseSync(f.state, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 1);
  assert.equal(
    db.prepare('SELECT task_id FROM tasks').get().task_id,
    'healthy',
  );
  db.close();
  const filtered = f.run(['sync', '--dry-run', '--task', 'repeated']);
  assert.equal(filtered.code, 1);
  assert.equal(
    filtered.data.plans.every((plan) => !plan.publishable),
    true,
  );
});

test('unknown states stay unknown even in archive and invalid frontmatter does not fall back silently', (t) => {
  const f = fixture(t);
  f.task('archived', '# 未知\n', 'archive');
  f.task('invalid', '---\nstate: mystery\n---\n# 无效状态\n> 状态：已完成\n');
  f.task('unclosed', '---\nstate: active\n# 未闭合');
  const result = f.run(['tasks', 'list']);
  assert.equal(result.code, 1);
  assert.equal(result.data.tasks.length, 2);
  assert.equal(
    result.data.tasks.every((task) => task.state === null),
    true,
  );
  assert.equal(
    result.data.tasks.find((task) => task.title === '无效状态').rawState,
    'mystery',
  );
});

test('attachments and explicit dependencies are listed and missing or unselected links are disclosed', (t) => {
  const f = fixture(t);
  f.task(
    'links',
    '# 链接\n> 状态：进行中\n[正文](../../../reference/guide.md)\n![图][img]\n[img]: assets/test%20image.png\n[外部](https://example.com)\n[丢失](assets/missing.pdf)\n',
  );
  f.file(
    'docs/module/active/links/assets/test image.png',
    Buffer.from([137, 80, 78, 71]),
  );
  f.file('docs/reference/guide.md', '# 依赖\n');
  f.file('docs/module/active/links/.env', 'EXAMPLE=private');
  let result = f.run(['sync', '--dry-run']);
  assert.equal(result.code, 1);
  let material = result.data.plans[0].materials;
  assert.equal(
    material.files.some((file) => file.endsWith('test image.png')),
    true,
  );
  assert.equal(
    material.files.some((file) => file.endsWith('.env')),
    false,
  );
  assert.equal(material.excluded.length, 1);
  assert.equal(material.unresolved.length, 1);
  assert.equal(material.references.length, 1);
  f.configure({ materials: ['docs/reference/guide.md'] });
  f.file('docs/module/active/links/assets/missing.pdf', 'pdf example');
  result = f.run(['sync', '--dry-run']);
  material = result.data.plans[0].materials;
  assert.equal(result.code, 0);
  assert.equal(material.completeSelection, true);
  assert.equal(material.files.length, 4);
});

test('selection is explicit and external paths and junctions are not traversed', (t) => {
  const f = fixture(t);
  f.task(
    'selected',
    '# 选定\n> 状态：进行中\n[越界](../../../../../secret.md)\n',
  );
  f.task('ignored', '# 不选\n> 状态：进行中\n', 'active', 'other');
  f.configure({ modules: ['module'] });
  const outside = path.join(f.directory, 'outside');
  mkdirSync(outside);
  writeFileSync(path.join(outside, 'private.txt'), 'not selected');
  symlinkSync(
    outside,
    path.join(f.root, 'docs/module/active/selected/link'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  const result = f.run(['sync', '--dry-run']);
  assert.equal(result.code, 1);
  assert.equal(result.data.tasks.length, 1);
  assert.equal(result.data.plans[0].materials.files.length, 1);
  assert.equal(result.data.plans[0].materials.unresolved.length, 1);
  assert.equal(result.data.plans[0].materials.references.length, 1);
  f.configure({ materials: ['../outside'] });
  assert.equal(f.run(['sync', '--dry-run']).code, 2);
});

test('bad selections, unknown options and unimplemented writes return actionable nonzero results', (t) => {
  const f = fixture(t);
  f.task('normal', '# 正常\n> 状态：进行中\n');
  assert.equal(f.run(['sync']).code, 1);
  assert.equal(f.run(['sync', '--dry-run', '--typo']).code, 2);
  assert.equal(f.run(['tasks', 'list', '--project', 'missing']).code, 2);
  assert.equal(f.run(['sync', '--dry-run', '--task', 'missing']).code, 1);
  f.configure({ moduels: ['module'] });
  const result = f.run(['sync', '--dry-run']);
  assert.equal(result.code, 2);
  assert.match(result.data.error, /moduels/);
});

test('project identities are separate and default config is independent of the current directory', (t) => {
  const f = fixture(t);
  f.task('normal', '---\ntask_id: same\nstate: active\n---\n# 相同 ID\n');
  f.settings.projects.push({ ...f.settings.projects[0], id: 'second' });
  f.configure();
  const result = f.run(['tasks', 'list']);
  assert.equal(result.code, 0);
  assert.equal(result.data.tasks.length, 2);
  const db = new DatabaseSync(f.state, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 2);
  db.close();
  const userDir = path.join(f.directory, 'user');
  mkdirSync(path.join(userDir, '.taskbar'), { recursive: true });
  writeFileSync(
    path.join(userDir, '.taskbar/config.json'),
    JSON.stringify({ projects: [{ id: 'default', root: f.root }] }),
  );
  const child = spawnSync(
    process.execPath,
    [cli, 'sync', '--dry-run', '--json'],
    {
      cwd: f.directory,
      encoding: 'utf8',
      env: { ...process.env, HOME: userDir, USERPROFILE: userDir },
    },
  );
  assert.equal(child.status, 0, child.stderr + child.stdout);
  assert.equal(JSON.parse(child.stdout).tasks[0].projectId, 'default');
  assert.equal(existsSync(path.join(userDir, '.taskbar/state.sqlite')), false);
});

test('init registers cwd without Git or docs and repeated init preserves existing configuration', (t) => {
  const f = fixture(t);
  rmSync(f.config);
  let result = f.run(['init'], f.root);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(result.data.registration, 'created');
  assert.equal(result.data.project.id, 'project');
  assert.equal(path.resolve(result.data.project.root), f.root);
  assert.equal(result.data.taskCount, 0);
  assert.deepEqual(readdirSync(f.root), []);
  const raw = JSON.parse(readFileSync(f.config, 'utf8'));
  raw.projects[0].materials = ['docs/reference.md'];
  raw.projects[0].tasks = [];
  raw.projects[0].taskIdMappings = { 'module/active/renamed': 'old-id' };
  writeFileSync(f.config, JSON.stringify(raw));
  const before = readFileSync(f.config);
  result = f.run(['init'], f.root);
  assert.equal(result.code, 0);
  assert.equal(result.data.registration, 'existing');
  assert.deepEqual(readFileSync(f.config), before);
  assert.equal(f.run(['list'], f.root).data.taskCount, 0);
  assert.equal(f.run(['sync', '--dry-run'], f.root).code, 1);
  result = f.run(['init', '--docs-root', 'different'], f.root);
  assert.equal(result.code, 2);
  assert.deepEqual(readFileSync(f.config), before);
});

test('init indexes existing packages without changing source and modules are explicitly classified', (t) => {
  const f = fixture(t);
  const readme = f.task(
    'legacy',
    '# 客户任务\n> 状态：进行中\n',
    'active',
    '客户甲',
  );
  f.task(
    'common',
    '---\ntask_id: common-id\nstate: active\n---\n# 共性问题\n',
    'active',
    '基础版',
  );
  f.file('docs/其他资料/info.md', '# 资料');
  const sourceBefore = sourceFiles(f.root);
  let result = f.run(['init'], f.root);
  assert.equal(result.code, 0);
  assert.equal(result.data.project.id, 'demo');
  assert.equal(result.data.taskCount, 2);
  assert.equal(
    result.data.tasks.every((task) => task.classification === null),
    true,
  );
  result = f.run(
    [
      'modules',
      'set',
      '客户甲',
      '--name',
      '客户甲定制',
      '--description',
      '客户定制项目',
    ],
    f.root,
  );
  assert.equal(result.code, 0);
  assert.equal(result.data.definition.description, '客户定制项目');
  assert.equal(
    f.run(['modules', 'set', '前端', '--description', '按技术端分类'], f.root)
      .code,
    0,
  );
  assert.equal(existsSync(path.join(f.root, 'docs/前端')), false);
  result = f.run(['list'], f.root);
  assert.equal(result.data.tasks.length, 2);
  const customer = result.data.tasks.find((task) => task.module === '客户甲');
  assert.equal(customer.classification, '客户甲定制');
  assert.equal(customer.taskId, '客户甲-legacy');
  assert.equal(
    result.data.tasks.find((task) => task.module === '基础版').classification,
    null,
  );
  assert.deepEqual(sourceFiles(f.root), sourceBefore);
  assert.equal(
    f.run(['modules', 'set', '客户甲', '--name', '客户甲新版'], f.root).code,
    0,
  );
  mkdirSync(path.join(f.root, 'docs/客户甲/archive'));
  renameSync(
    path.dirname(readme),
    path.join(f.root, 'docs/客户甲/archive/legacy'),
  );
  result = f.run(['init'], f.root);
  const archived = result.data.tasks.find((task) => task.module === '客户甲');
  assert.equal(archived.taskId, customer.taskId);
  assert.equal(archived.classification, '客户甲新版');
  const db = new DatabaseSync(f.state, { readOnly: true });
  assert.equal(db.prepare('SELECT count(*) AS n FROM tasks').get().n, 2);
  db.close();
});

test('init accepts an explicit path and docs root and preserves config-relative paths of other projects', (t) => {
  const f = fixture(t);
  const other = path.join(f.directory, '中文 项目');
  mkdirSync(path.join(other, '资料/前端/active/example'), { recursive: true });
  writeFileSync(
    path.join(other, '资料/前端/active/example/README.md'),
    '# 前端\n> 状态：进行中\n',
  );
  let result = f.run([
    'init',
    '中文 项目',
    '--project',
    'other',
    '--docs-root',
    '资料',
  ]);
  assert.equal(result.code, 0);
  assert.equal(result.data.taskCount, 1);
  const raw = JSON.parse(readFileSync(f.config, 'utf8'));
  assert.deepEqual(raw.projects[0], f.settings.projects[0]);
  assert.equal(raw.statePath, f.settings.statePath);
  assert.equal(raw.projects[1].docsRoot, '资料');
  const before = readFileSync(f.config);
  result = f.run(['init', f.root, '--project', 'other']);
  assert.equal(result.code, 2);
  const third = path.join(f.directory, 'third');
  mkdirSync(third);
  assert.equal(f.run(['init', third, '--project', 'other']).code, 2);
  assert.equal(f.run(['init', third, '--docs-root', '../outside']).code, 2);
  assert.deepEqual(readFileSync(f.config), before);
});

test('list uses the most specific registered root while tasks list and sync retain configured scope', (t) => {
  const f = fixture(t);
  f.task('parent', '# 父项目\n> 状态：进行中\n');
  f.file(
    'child/docs/module/active/child/README.md',
    '# 子项目\n> 状态：进行中\n',
  );
  const child = path.join(f.root, 'child');
  const nested = path.join(child, 'src');
  mkdirSync(nested);
  const result = f.run(['init'], child);
  assert.equal(result.code, 0);
  assert.equal(result.data.project.id, 'child');
  assert.equal(f.run(['list'], nested).data.tasks[0].projectId, 'child');
  assert.equal(f.run(['list'], f.root).data.tasks.length, 1);
  const outside = f.run(['list']);
  assert.equal(outside.data.mode, 'projects');
  assert.deepEqual(
    outside.data.projects.map((project) => project.id),
    ['demo', 'child'],
  );
  assert.equal(f.run(['list', '--all'], nested).data.tasks.length, 2);
  assert.equal(f.run(['tasks', 'list'], nested).data.tasks.length, 2);
  assert.equal(f.run(['sync', '--dry-run'], nested).data.tasks.length, 2);
  assert.equal(
    f.run(['list', '--project', 'demo'], nested).data.tasks[0].projectId,
    'demo',
  );
  assert.equal(f.run(['list', '--all', '--project', 'demo'], nested).code, 2);
  assert.equal(f.run(['modules', 'set', 'module']).code, 2);
  assert.equal(
    f.run(['modules', 'set', 'module', '--project', 'demo']).code,
    0,
  );
});

test('outside list shows registered projects without scanning tasks or creating state', (t) => {
  const f = fixture(t);
  f.task('broken', '---\nstate: active\n# 未闭合');
  const before = readFileSync(f.config);
  const result = f.run(['list']);
  assert.equal(result.code, 0);
  assert.equal(result.data.mode, 'projects');
  assert.equal(result.data.projects.length, 1);
  assert.equal(result.data.projects[0].id, 'demo');
  assert.equal(path.resolve(result.data.projects[0].root), f.root);
  assert.equal(result.data.tasks, undefined);
  assert.equal(existsSync(f.state), false);
  const text = spawnSync(
    process.execPath,
    [cli, 'list', '--config', f.config],
    {
      cwd: f.directory,
      encoding: 'utf8',
    },
  );
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /已登记项目：1 个项目/);
  assert.match(text.stdout, /--project <id> --modules/);
  assert.ok(text.stdout.includes(f.config.replaceAll('\\', '/')));
  assert.doesNotMatch(text.stdout, /任务列表|选择编号/);
  assert.equal(existsSync(f.state), false);
  assert.deepEqual(readFileSync(f.config), before);
  assert.equal(f.run(['list', '--all']).code, 1);
});

test('module navigation uses registered classifications and keeps unclassified and empty entries', (t) => {
  const f = fixture(t);
  f.task(
    'base',
    '---\ntask_id: B-1\nstate: active\n---\n# 共性问题\n',
    'active',
    '基础版',
  );
  f.task('legacy', '# 旧包\n> 状态：进行中\n', 'archive', '旧目录');
  f.configure({
    moduleDefinitions: {
      基础版: { name: '公共功能', description: '客户共性问题' },
      新客户: { name: '新客户' },
    },
  });
  const before = sourceFiles(f.root);
  const configBefore = readFileSync(f.config);
  const result = f.run(['list', '--project', 'demo', '--modules']);
  assert.equal(result.code, 0);
  assert.equal(result.data.mode, 'modules');
  assert.equal(result.data.projectId, 'demo');
  assert.equal(result.data.taskCount, 2);
  assert.deepEqual(result.data.modules, [
    {
      directory: '基础版',
      name: '公共功能',
      description: '客户共性问题',
      taskCount: 1,
    },
    { directory: '新客户', name: '新客户', description: '', taskCount: 0 },
    {
      directory: null,
      name: '未分类',
      description: '尚未登记分类的任务，保留原模块目录',
      taskCount: 1,
    },
  ]);
  assert.deepEqual(sourceFiles(f.root), before);
  assert.deepEqual(readFileSync(f.config), configBefore);
  const text = spawnSync(
    process.execPath,
    [cli, 'list', '--project', 'demo', '--modules', '--config', f.config],
    {
      cwd: f.directory,
      encoding: 'utf8',
    },
  );
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /公共功能 \[基础版\]（1）/);
  assert.match(text.stdout, /未分类（1）/);
  assert.match(text.stdout, /--module <目录>/);
  assert.ok(text.stdout.includes(f.config.replaceAll('\\', '/')));
  assert.doesNotMatch(text.stdout, /选择编号/);
  f.configure({ modules: ['基础版'], tasks: [] });
  const limited = f.run(['list', '--modules'], f.root);
  assert.equal(limited.code, 0);
  assert.equal(limited.data.taskCount, 0);
  assert.deepEqual(
    limited.data.modules.map((module) => module.directory),
    ['基础版'],
  );
});

test('module filters and cwd grouping preserve task identities and configured scope', (t) => {
  const f = fixture(t);
  f.task(
    'base',
    '---\ntask_id: B-1\nstate: active\n---\n# 共性问题\n',
    'active',
    '基础版',
  );
  f.task('legacy', '# 旧任务\n> 状态：进行中\n', 'active', '旧目录');
  f.configure({
    moduleDefinitions: {
      基础版: { name: '公共功能' },
      空模块: { name: '空模块' },
    },
  });
  const nested = path.join(f.root, 'src');
  mkdirSync(nested);
  assert.equal(f.run(['list'], nested).data.taskCount, 2);
  const filtered = f.run(['list', '--module', '基础版'], nested);
  assert.equal(filtered.code, 0);
  assert.deepEqual(
    filtered.data.tasks.map((task) => task.taskId),
    ['B-1'],
  );
  const unclassified = f.run(['list', '--unclassified'], nested);
  assert.equal(unclassified.code, 0);
  assert.equal(unclassified.data.tasks[0].module, '旧目录');
  assert.equal(unclassified.data.tasks[0].classification, null);
  assert.equal(f.run(['list', '--module', '旧目录'], nested).data.taskCount, 1);
  assert.equal(f.run(['list', '--module', '空模块'], nested).data.taskCount, 0);
  const text = spawnSync(
    process.execPath,
    [cli, 'list', '--config', f.config],
    { cwd: nested, encoding: 'utf8' },
  );
  assert.equal(text.status, 0, text.stderr);
  assert.match(text.stdout, /demo \/ 公共功能 \[基础版\]（1）/);
  assert.match(text.stdout, /demo \/ 未分类 \[旧目录\]（1）/);
  assert.doesNotMatch(text.stdout, /选择编号|已登记项目/);
  assert.equal(f.run(['list', '--module', '公共功能'], nested).code, 2);
  assert.equal(f.run(['list', '--module', '不存在'], nested).code, 2);
  assert.equal(f.run(['list', '--module', '基础版']).code, 2);
  assert.equal(f.run(['list', '--task', 'B-1']).code, 2);
  assert.equal(
    f.run(['list', '--project', 'demo', '--module', '基础版']).code,
    0,
  );
  for (const args of [
    ['list', '--all', '--modules'],
    ['list', '--modules', '--task', 'B-1'],
    ['list', '--module', '基础版', '--unclassified'],
    ['tasks', 'list', '--module', '基础版'],
    ['sync', '--dry-run', '--modules'],
    ['init', '--unclassified'],
  ])
    assert.equal(f.run(args, nested).code, 2, args.join(' '));
  f.configure({ modules: ['旧目录'] });
  assert.equal(f.run(['list', '--module', '基础版'], nested).code, 2);
  assert.equal(f.run(['list'], nested).data.taskCount, 1);
});

test('module filtering retains parse errors and cross-module identity conflicts', (t) => {
  const f = fixture(t);
  f.task('first', '---\ntask_id: duplicate\nstate: active\n---\n# 第一份\n');
  f.task(
    'second',
    '---\ntask_id: duplicate\nstate: active\n---\n# 第二份\n',
    'active',
    'other',
  );
  f.task('broken', '---\nstate: active\n# 未闭合', 'active', 'other');
  const result = f.run(['list', '--module', 'module'], f.root);
  assert.equal(result.code, 1);
  assert.equal(result.data.taskCount, 1);
  assert.equal(result.data.tasks[0].conflicts.length, 2);
  assert.equal(result.data.errors.length, 2);
  const menu = f.run(['list', '--modules'], f.root);
  assert.equal(menu.code, 1);
  assert.equal(menu.data.errors.length, 2);
});

test('first-use guidance and default init work without writing project files', (t) => {
  const f = fixture(t);
  rmSync(f.config);
  let result = f.run(['list']);
  assert.equal(result.code, 2);
  assert.match(result.data.error, /taskbar init/);
  assert.equal(existsSync(f.config), false);
  writeFileSync(f.config, JSON.stringify({ projects: [] }));
  result = f.run(['list']);
  assert.equal(result.code, 0);
  assert.equal(result.data.taskCount, 0);
  assert.match(result.data.message, /taskbar init/);
  const userDir = path.join(f.directory, 'user');
  mkdirSync(userDir);
  const env = { ...process.env, HOME: userDir, USERPROFILE: userDir };
  const help = spawnSync(process.execPath, [cli], {
    cwd: f.root,
    env,
    encoding: 'utf8',
  });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /taskbar init/);
  assert.equal(existsSync(path.join(userDir, '.taskbar')), false);
  const init = spawnSync(process.execPath, [cli, 'init', '--json'], {
    cwd: f.root,
    env,
    encoding: 'utf8',
  });
  assert.equal(init.status, 0, init.stderr);
  const data = JSON.parse(init.stdout);
  assert.equal(
    path.resolve(data.configPath),
    path.join(userDir, '.taskbar/config.json'),
  );
  assert.equal(existsSync(path.join(userDir, '.taskbar/state.sqlite')), true);
  assert.deepEqual(readdirSync(f.root), []);
});

test('registration validates errors and preserves selection while reporting broken packages', (t) => {
  const f = fixture(t);
  f.task('healthy', '---\ntask_id: good\nstate: active\n---\n# 正常\n');
  f.task('broken', '---\nstate: active\n# 未闭合');
  f.task('not-selected', '# 另一个模块\n> 状态：进行中\n', 'active', 'other');
  f.configure({ modules: ['module'] });
  const result = f.run(['init'], f.root);
  assert.equal(result.code, 1);
  assert.equal(result.data.registration, 'existing');
  assert.equal(result.data.taskCount, 1);
  assert.equal(result.data.errors.length, 1);
  assert.equal(f.run(['modules', 'set', 'other'], f.root).code, 0);
  assert.equal(f.run(['list'], f.root).data.taskCount, 1);
  const before = readFileSync(f.config);
  assert.equal(f.run(['modules', 'set', '../outside'], f.root).code, 2);
  assert.equal(f.run(['init', '--dry-run'], f.root).code, 2);
  assert.equal(f.run(['init', 'a', 'b'], f.root).code, 2);
  assert.equal(f.run(['list', '--name', 'ignored']).code, 2);
  assert.deepEqual(readFileSync(f.config), before);
  writeFileSync(f.config, '{invalid');
  const invalid = readFileSync(f.config);
  assert.equal(f.run(['init'], f.root).code, 2);
  assert.deepEqual(readFileSync(f.config), invalid);
});

test('search ranks exact IDs first, prefers target sections and stays read-only', (t) => {
  const f = fixture(t);
  f.task(
    'tray-spin',
    '---\ntask_id: tray-spin\nstate: active\n---\n# 托盘页面刷新\n\n## 目标\n\n点完继续后屏幕一直转圈，扫完又扫也不返回。\n\n## 范围\n\n只调整前端提示。\n',
  );
  f.task(
    'led-board',
    '---\ntask_id: led-board\nstate: active\n---\n# LED 显示屏接入\n\n## 目标\n\n扫码信息显示在屏幕上。\n\n## 背景\n\n现场屏幕一直转圈，扫完又扫没有新内容。\n',
  );
  f.task(
    'unrelated',
    '---\ntask_id: unrelated\nstate: archive\n---\n# 无关任务\n\n## 目标\n\n库存盘点。\n',
    'archive',
  );
  const phrase = f.run(['search', '扫完又扫 屏幕一直转圈']);
  assert.equal(phrase.code, 0);
  assert.equal(phrase.data.mode, 'search');
  assert.ok(phrase.data.matchCount >= 2);
  assert.equal(
    phrase.data.results.some((item) => item.taskId === 'unrelated'),
    false,
  );
  assert.equal(phrase.data.results[0].taskId, 'tray-spin');

  const exact = f.run(['search', 'unrelated']);
  assert.equal(exact.code, 0);
  assert.equal(exact.data.results[0].taskId, 'unrelated');
  assert.equal(exact.data.results[0].exactId, true);

  const limited = f.run(['search', '扫完又扫', '--limit', '1']);
  assert.equal(limited.data.results.length, 1);
  const archived = f.run(['search', '扫完又扫', '--area', 'archive']);
  assert.deepEqual(archived.data.results, []);

  // 检索只读：未建的索引库不会因一次检索被创建。
  assert.equal(existsSync(f.state), false);
  assert.deepEqual(readFileSync(f.config, 'utf8'), JSON.stringify(f.settings));
  assert.equal(f.run(['search']).code, 2);
  assert.equal(f.run(['search', '托盘', '--limit', '0']).code, 2);
  assert.equal(f.run(['search', '托盘', '--all']).code, 2);
  assert.equal(f.run(['list', '--limit', '3']).code, 2);
});

test('exact task IDs without keyword tokens still resolve directly', (t) => {
  const f = fixture(t);
  f.task(
    'single-letter',
    '---\ntask_id: A\nstate: active\n---\n# 短 ID 任务\n',
  );
  f.task(
    'cyrillic',
    '---\ntask_id: ЗАДАЧА\nstate: active\n---\n# 西里尔字母 ID 任务\n',
  );
  // 单个字母与纯西里尔字母都取不出关键词，仍应按 task_id 直达。
  for (const query of ['A', 'a']) {
    const result = f.run(['search', query]);
    assert.equal(result.code, 0);
    assert.equal(result.data.matchCount, 1, query);
    assert.equal(result.data.results[0].taskId, 'A');
    assert.equal(result.data.results[0].exactId, true);
  }
  for (const query of ['ЗАДАЧА', 'задача']) {
    const result = f.run(['search', query]);
    assert.equal(result.code, 0);
    assert.equal(result.data.matchCount, 1, query);
    assert.equal(result.data.results[0].taskId, 'ЗАДАЧА');
    assert.equal(result.data.results[0].exactId, true);
  }
  // 无关键词且不构成精确 ID 的查询仍不返回任何任务。
  const unmatched = f.run(['search', 'Б']);
  assert.equal(unmatched.code, 0);
  assert.equal(unmatched.data.matchCount, 0);
  assert.deepEqual(unmatched.data.results, []);
});

test('execution finish competes with declared updates across tasks and log order', (t) => {
  const f = fixture(t);
  const stamp = (time) => '2026-12-24T' + time + ':00-08:00';
  function log(at, finish) {
    return (
      '<!-- docgov-execution ["entry", "codex", "' +
      at +
      '"] -->\n## 执行记录\n\n- **发生时间** ' +
      stamp(at) +
      '\n' +
      (finish ? '- **结束时间** ' + stamp(finish) + '\n' : '') +
      '<!-- /docgov-execution -->\n'
    );
  }
  f.task(
    '2026-12-23-main',
    '---\ntask_id: Z-main\nstate: active\nupdated_at: 2026-12-24\nexecution_log: notes/history.md\n---\n# Main\n',
  );
  f.file(
    'docs/module/active/2026-12-23-main/notes/history.md',
    log('14:20', '14:40') + log('12:00'),
  );
  f.task(
    'related',
    '---\ntask_id: A-related\nstate: active\nupdated_at: ' +
      stamp('14:35') +
      '\n---\n# Related\n',
  );
  f.task(
    'other',
    '---\ntask_id: C\nstate: active\nupdated_at: ' +
      stamp('14:36') +
      '\n---\n# Other\n> 立项日期：2026-12-22\n',
  );
  const list = () => f.run(['tasks', 'list']).data.tasks;
  const items = list();
  assert.deepEqual(
    items.map((t) => t.taskId),
    ['Z-main', 'C', 'A-related'],
  );
  assert.equal(items[0].executedAtSource, 'finish');
  assert.equal(items[0].updatedAtPrecision, 'day');
  assert.equal(items[0].createdAt, '2026-12-23');
  assert.equal(items[1].createdAt, '2026-12-22');
  f.file('docs/module/active/related/execution-log.md', log('14:50'));
  assert.deepEqual(
    list().map((t) => t.taskId),
    ['A-related', 'Z-main', 'C'],
  );
  assert.equal(list()[0].executedAtSource, 'occurrence');
});
