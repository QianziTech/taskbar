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
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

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
  assert.equal(material.unresolved.length, 2);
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
  assert.equal(result.data.plans[0].materials.unresolved.length, 2);
  f.configure({ materials: ['../outside'] });
  assert.equal(f.run(['sync', '--dry-run']).code, 2);
});

test('bad selections, unknown options and unimplemented writes return actionable nonzero results', (t) => {
  const f = fixture(t);
  f.task('normal', '# 正常\n> 状态：进行中\n');
  assert.equal(f.run(['sync']).code, 2);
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
