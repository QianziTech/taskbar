import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig, selectProjects } from '../dist/config.js';
import { TaskApplication } from '../dist/application/tasks.js';
import { sourcePath } from '../dist/paths.js';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
const git = (root, ...args) =>
  execFileSync('git', ['-C', root, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();

test('explicit cwd registration wins over a longer sibling worktree and ambiguous fallback refuses', (t) => {
  const f = fixture(t);
  const third = path.join(f.dir, 'source-third');
  git(f.source, 'worktree', 'add', '-b', 'third', third);
  const configuration = JSON.parse(readFileSync(f.config, 'utf8'));
  configuration.projects.push({
    id: 'feature',
    root: f.second,
    docsRoot: 'docs',
  });
  writeFileSync(f.config, JSON.stringify(configuration));
  const config = loadConfig(f.config);
  const previous = process.cwd();
  try {
    process.chdir(f.source);
    assert.equal(selectProjects(config, undefined, true)[0].id, 'demo');
    process.chdir(f.second);
    assert.equal(selectProjects(config, undefined, true)[0].id, 'feature');
    process.chdir(third);
    assert.throws(
      () => selectProjects(config, undefined, true),
      /多个已登记项目/,
    );
    assert.equal(selectProjects(config, 'demo', true)[0].id, 'demo');
  } finally {
    process.chdir(previous);
  }
});
function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'taskbar-docs-root-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source');
  const formal = path.join(dir, 'formal docs');
  for (const root of [source, formal]) {
    mkdirSync(root);
    git(root, 'init', '-b', 'master');
    git(root, 'config', 'user.name', 'Test');
    git(root, 'config', 'user.email', 'test@example.invalid');
    writeFileSync(path.join(root, '.gitignore'), '.taskbar/\n');
    git(root, 'add', '.gitignore');
    git(root, 'commit', '-m', 'initial');
  }
  const second = path.join(dir, 'source-two');
  git(source, 'worktree', 'add', '-b', 'feature', second);
  const relative = 'docs/m/active/中文 task';
  const task = path.join(formal, 'm/active/中文 task');
  mkdirSync(task, { recursive: true });
  writeFileSync(
    path.join(task, 'README.md'),
    '---\ntask_id: ROOT-1\nstate: active\n---\n# 正式任务\n![image](asset.png)\n',
  );
  writeFileSync(path.join(task, 'asset.png'), Buffer.from([137, 80, 78, 71]));
  git(formal, 'add', '.');
  git(formal, 'commit', '-m', 'task');
  git(source, 'config', '--local', 'docgov.docsRoot', formal);
  git(source, 'config', '--local', 'docgov.docsBranch', 'master');
  const config = path.join(dir, 'config.json');
  writeFileSync(
    config,
    JSON.stringify({
      statePath: path.join(dir, 'state.sqlite'),
      projects: [{ id: 'demo', root: source, docsRoot: 'docs' }],
    }),
  );
  const run = (cwd) =>
    JSON.parse(
      execFileSync(
        process.execPath,
        [cli, 'list', '--json', '--config', config],
        { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
      ),
    );
  return { dir, source, second, formal, task, relative, config, run };
}

test('source worktrees read the same formal task and attachments; drafts remain isolated', async (t) => {
  const f = fixture(t);
  const a = f.run(f.source),
    b = f.run(f.second);
  assert.equal(a.tasks[0].taskId, 'ROOT-1');
  assert.deepEqual(a.tasks, b.tasks);
  assert.equal(a.tasks[0].readme, f.relative + '/README.md');
  const app = new TaskApplication(f.config);
  assert.deepEqual(
    await app.material('demo', 'ROOT-1', f.relative + '/asset.png'),
    Buffer.from([137, 80, 78, 71]),
  );
  assert.equal(
    (await app.detail('demo', 'ROOT-1')).materials.completeSelection,
    true,
  );
  const draft = path.join(f.dir, 'draft');
  git(f.formal, 'worktree', 'add', '-b', 'task/ROOT-1', draft);
  writeFileSync(
    path.join(draft, 'm/active/中文 task/README.md'),
    '---\ntask_id: ROOT-1\nstate: active\n---\n# 草稿改动\n',
  );
  assert.equal(f.run(f.second).tasks[0].title, '正式任务');
  git(draft, 'add', '.');
  git(draft, 'commit', '-m', 'phase');
  git(f.formal, 'merge', '--ff-only', 'task/ROOT-1');
  assert.equal(f.run(f.source).tasks[0].title, '草稿改动');
  assert.equal(f.run(f.second).tasks[0].title, '草稿改动');
  await app.setPriority('demo', 'ROOT-1', 'P1');
  assert.match(
    readFileSync(path.join(f.task, 'README.md'), 'utf8'),
    /priority: P1/,
  );
});

test('shared roots reject wrong formal branches and links leaving the document root', async (t) => {
  const f = fixture(t);
  const app = new TaskApplication(f.config);
  await assert.rejects(
    app.material('demo', 'ROOT-1', '../config.json'),
    /清单/,
  );
  const external = path.join(f.dir, 'secret');
  mkdirSync(external);
  writeFileSync(path.join(external, 'secret.txt'), 'secret');
  symlinkSync(external, path.join(f.task, 'escape'), 'junction');
  const project = loadConfig(f.config).projects[0];
  assert.throws(
    () => sourcePath(project, f.relative + '/escape/secret.txt'),
    /符号链接/,
  );
  git(f.formal, 'switch', '-c', 'draft-only');
  assert.throws(() => loadConfig(f.config), /不在 master/);
});
