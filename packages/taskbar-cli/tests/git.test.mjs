import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

function git(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-git-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = path.join(directory, 'project');
  const docs = path.join(root, 'docs');
  const remote = path.join(directory, 'remote.git');
  mkdirSync(docs, { recursive: true });
  const config = path.join(directory, 'settings', 'config.json');
  mkdirSync(path.dirname(config));
  const settings = {
    statePath: '../state/state.sqlite',
    projects: [
      {
        id: 'demo',
        root: '../project',
        docsRoot: 'docs',
        destinations: {
          git: {
            workdir: '../project/docs',
            remote: 'origin',
            branch: 'main',
          },
        },
      },
    ],
  };
  writeFileSync(config, JSON.stringify(settings));
  execFileSync('git', ['init', '--bare', '-b', 'main', remote]);
  git(docs, ['init', '-b', 'main']);
  git(docs, ['config', 'user.email', 'test@example.com']);
  git(docs, ['config', 'user.name', 'TaskBar Test']);
  git(docs, ['remote', 'add', 'origin', remote]);
  writeFileSync(path.join(docs, 'README.md'), '# 存档仓\n');
  git(docs, ['add', '--', 'README.md']);
  git(docs, ['commit', '-m', 'init']);
  git(docs, ['push', '-u', 'origin', 'HEAD:refs/heads/main']);

  function file(relative, content) {
    const target = path.join(docs, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
    return target;
  }
  function run(args) {
    const child = spawnSync(
      process.execPath,
      [cli, ...args, '--config', config, '--json'],
      { cwd: directory, encoding: 'utf8' },
    );
    assert.notEqual(child.stdout.trim(), '', child.stderr);
    return {
      code: child.status,
      data: JSON.parse(child.stdout),
      stderr: child.stderr,
    };
  }
  return { directory, root, docs, remote, config, settings, file, run, git };
}

test('git 备份只提交受管路径并推送，重复执行不产生空提交', (t) => {
  const f = fixture(t);
  f.file(
    'module/active/task-a/README.md',
    '---\ntask_id: TB-A\nstate: active\n---\n# 任务 A\n',
  );
  f.file('other/notes.md', '不属于任务包\n');
  f.git(f.docs, ['add', '--', 'other/notes.md']);
  f.git(f.docs, ['commit', '-m', 'unrelated']);
  f.git(f.docs, ['push', 'origin', 'HEAD:refs/heads/main']);
  // 他人未提交改动：本轮不得带走。
  writeFileSync(path.join(f.docs, 'other/notes.md'), '不属于任务包\n改过\n');

  let result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  const row = result.data.results.find((item) => item.destination === 'git');
  assert.equal(row.status, 'success');
  assert.match(row.version, /^[0-9a-f]{40}$/);
  assert.match(row.message, /已提交并推送/);

  const names = f
    .git(f.docs, ['show', '--name-only', '--format=', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(names, ['module/active/task-a/README.md']);
  assert.match(
    f.git(f.docs, ['status', '--porcelain']),
    /other\/notes\.md/,
    '他人的未提交改动应保持原样',
  );
  const remoteHead = execFileSync(
    'git',
    ['--git-dir', f.remote, 'rev-parse', 'refs/heads/main'],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(remoteHead, row.version);

  const before = f.git(f.docs, ['rev-list', '--count', 'HEAD']);
  result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 0);
  assert.match(result.data.results[0].message, /无变化/);
  assert.equal(f.git(f.docs, ['rev-list', '--count', 'HEAD']), before);
});

test('重试先推送已有提交，断网期间不累积，恢复后再提交新内容', (t) => {
  const f = fixture(t);
  const file = 'module/active/task/README.md';
  const readme = '---\ntask_id: TB-RETRY\n---\n# 任务\n';
  const sync = () => f.run(['sync', '--destination', 'git']).data.results[0];
  f.file(file, readme);
  git(f.docs, [
    'remote',
    'set-url',
    '--push',
    'origin',
    path.join(f.directory, 'offline'),
  ]);
  const first = sync();
  assert.equal(first.status, 'pending_push');
  const pending = git(f.docs, ['rev-parse', 'HEAD']);
  assert.equal(first.version, pending);
  // 单分支克隆的默认 fetch 规则可能不含备份分支。
  git(f.docs, [
    'config',
    'remote.origin.fetch',
    '+refs/heads/other:refs/remotes/origin/other',
  ]);
  git(f.docs, ['branch', '-dr', 'origin/main']);
  for (const update of ['修改一', '修改二']) {
    f.file(file, readme + update);
    const retry = sync();
    assert.equal(retry.status, 'pending_push');
    assert.equal(git(f.docs, ['rev-parse', 'HEAD']), pending);
    assert.equal(retry.version, pending);
  }
  git(f.docs, ['remote', 'set-url', '--push', 'origin', f.remote]);
  // 拒绝新提交，验证它不会阻断已有提交送达。
  const hooks = path.join(f.directory, 'hooks');
  mkdirSync(hooks);
  writeFileSync(path.join(hooks, 'pre-commit'), '#!/bin/sh\nexit 1\n', {
    mode: 0o755,
  });
  git(f.docs, ['config', 'core.hooksPath', hooks]);
  assert.equal(sync().status, 'failed');
  const remote = (...args) =>
    git(f.directory, ['--git-dir', f.remote, ...args]);
  assert.equal(remote('rev-parse', 'main'), pending);
  git(f.docs, ['config', '--unset', 'core.hooksPath']);
  assert.equal(sync().status, 'success');
  assert.equal(remote('show', `main:${file}`), readme + '修改二');
  assert.equal(remote('rev-parse', 'main^'), pending);
});

test('存档仓缺少全部选定路径时不推送无关提交', (t) => {
  const f = fixture(t);
  const archive = path.join(f.directory, 'archive');
  git(f.directory, ['clone', f.remote, archive]);
  f.settings.projects[0].destinations.git.workdir = '../archive';
  writeFileSync(f.config, JSON.stringify(f.settings));
  f.file('module/active/task/README.md', '# 任务\n');
  const before = git(archive, ['rev-parse', 'HEAD']);
  git(archive, [
    '-c',
    'user.email=test@example.com',
    '-c',
    'user.name=Test',
    'commit',
    '--allow-empty',
    '-m',
    'other',
  ]);
  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.data.results[0].status, 'source_missing');
  assert.equal(
    git(f.directory, ['--git-dir', f.remote, 'rev-parse', 'main']),
    before,
  );
});

test('本机落后远端时先 rebase 再推送，status 反映待备份与已备份', (t) => {
  const f = fixture(t);
  f.file(
    'module/active/task-b/README.md',
    '---\ntask_id: TB-B\nstate: active\n---\n# 任务 B\n',
  );
  f.run(['sync', '--destination', 'git']);

  // 另一台机器推进远端。
  const other = path.join(f.directory, 'other-clone');
  execFileSync('git', ['clone', f.remote, other], { encoding: 'utf8' });
  git(other, ['config', 'user.email', 'other@example.com']);
  git(other, ['config', 'user.name', 'Other']);
  writeFileSync(path.join(other, 'elsewhere.md'), '# 其他机器\n');
  git(other, ['add', '--', 'elsewhere.md']);
  git(other, ['commit', '-m', 'other machine']);
  git(other, ['push', 'origin', 'HEAD:refs/heads/main']);

  writeFileSync(
    path.join(f.docs, 'module/active/task-b/README.md'),
    '---\ntask_id: TB-B\nstate: active\n---\n# 任务 B\n\n补充说明。\n',
  );
  const pending = f.run(['status']);
  assert.equal(
    pending.data.destinations.find((item) => item.destination === 'git').status,
    'pending',
  );

  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  assert.match(result.data.results[0].message, /已提交并推送/);
  assert.equal(
    f.git(f.docs, ['log', '-1', '--format=%s']),
    'backup(demo): TB-B',
  );
  const log = f.git(f.docs, ['log', '--format=%s', 'origin/main']);
  assert.match(log, /other machine/);

  const done = f.run(['status']);
  const gitRow = done.data.destinations.find(
    (item) => item.destination === 'git',
  );
  assert.equal(gitRow.status, 'success');
  assert.equal(gitRow.version, f.git(f.docs, ['rev-parse', 'HEAD']));
});

test('rebase 冲突时中止并如实报未推送，不强推', (t) => {
  const f = fixture(t);
  f.file(
    'module/active/task-c/README.md',
    '---\ntask_id: TB-C\nstate: active\n---\n# 任务 C\n\n原文。\n',
  );
  f.run(['sync', '--destination', 'git']);

  const other = path.join(f.directory, 'other-clone');
  execFileSync('git', ['clone', f.remote, other], { encoding: 'utf8' });
  git(other, ['config', 'user.email', 'other@example.com']);
  git(other, ['config', 'user.name', 'Other']);
  const target = path.join(other, 'module/active/task-c/README.md');
  writeFileSync(
    target,
    '---\ntask_id: TB-C\nstate: active\n---\n# 任务 C\n\n远端改写。\n',
  );
  git(other, ['add', '--', 'module/active/task-c/README.md']);
  git(other, ['commit', '-m', 'remote edit']);
  git(other, ['push', 'origin', 'HEAD:refs/heads/main']);
  const remoteBefore = execFileSync(
    'git',
    ['--git-dir', f.remote, 'rev-parse', 'refs/heads/main'],
    { encoding: 'utf8' },
  ).trim();

  writeFileSync(
    path.join(f.docs, 'module/active/task-c/README.md'),
    '---\ntask_id: TB-C\nstate: active\n---\n# 任务 C\n\n本机改写。\n',
  );
  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 1);
  assert.equal(result.data.results[0].status, 'pending_push');
  assert.match(result.data.results[0].message, /rebase 中止/);
  assert.equal(existsSync(path.join(f.docs, '.git', 'rebase-merge')), false);
  const remoteAfter = execFileSync(
    'git',
    ['--git-dir', f.remote, 'rev-parse', 'refs/heads/main'],
    { encoding: 'utf8' },
  ).trim();
  assert.equal(remoteAfter, remoteBefore, '冲突时不得改变远端');
});

test('restore 从指定版本取回任务包到新目录，字节一致', (t) => {
  const f = fixture(t);
  const content = Buffer.from(
    '---\ntask_id: TB-D\nstate: active\n---\n# 任务 D\n\n二进制附件说明\n',
  );
  f.file('module/active/task-d/README.md', content);
  f.file('module/active/task-d/assets/data.bin', Buffer.from([0, 255, 1]));
  f.run(['sync', '--destination', 'git']);
  const ref = f.git(f.docs, ['rev-parse', 'HEAD']);
  const output = path.join(f.directory, 'restored');
  const result = f.run([
    'restore',
    '--project',
    'demo',
    '--task',
    'TB-D',
    '--ref',
    ref,
    '--output',
    output,
  ]);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  assert.equal(
    readFileSync(path.join(output, 'module/active/task-d/README.md')).length,
    content.length,
  );
  assert.deepEqual(
    [
      ...readFileSync(
        path.join(output, 'module/active/task-d/assets/data.bin'),
      ),
    ],
    [0, 255, 1],
  );
  const again = f.run([
    'restore',
    '--project',
    'demo',
    '--task',
    'TB-D',
    '--ref',
    ref,
    '--output',
    output,
  ]);
  assert.equal(again.code, 2);
});

test('restore 按指定版本递归取回引用的共享材料，并报告缺失项', (t) => {
  const f = fixture(t);
  f.settings.projects[0].materials = ['docs/shared', 'docs/图片/a b.png'];
  writeFileSync(f.config, JSON.stringify(f.settings));
  const readme =
    '---\ntask_id: TB-S\n---\n# 共享\n[普通链接](foo%.md)\n[说明](../../../shared/guide.md#start)\n[目录](../../../shared/folder/)\n';
  f.file('module/active/task/README.md', readme);
  f.file('shared/guide.md', '![图](../图片/a%20b.png?v=1)\n[循环](guide.md)\n');
  f.file('shared/unused.txt', '其他任务');
  f.file('shared/folder/nested/other.txt', '子目录');
  f.file('shared/folder/.env', 'exclude');
  const sync = () => f.run(['sync', '--destination', 'git']).data.results[0];
  const incomplete = sync().version ?? git(f.docs, ['rev-parse', 'HEAD']);
  f.file('图片/a b.png', Buffer.from([0, 255, 3]));
  const ref = sync().version;
  f.file('图片/a b.png', Buffer.from([42]));
  f.file('shared/guide.md', '工作区新版');
  const restore = (version, output) =>
    f.run([
      'restore',
      '--project',
      'demo',
      '--task',
      'TB-S',
      '--ref',
      version,
      '--output',
      output,
    ]);
  const output = path.join(f.directory, 'restored');
  const result = restore(ref, output);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  assert.deepEqual(result.data.files.sort(), [
    'module/active/task/README.md',
    'shared/folder/nested/other.txt',
    'shared/guide.md',
    '图片/a b.png',
  ]);
  assert.deepEqual(
    [...readFileSync(path.join(output, '图片/a b.png'))],
    [0, 255, 3],
  );
  const missing = restore(incomplete, path.join(f.directory, 'missing'));
  assert.equal(missing.code, 1);
  assert.equal(missing.data.ok, false);
  assert.match(missing.data.errors.join(' '), /图片\/a b.png/);
});

test('备份不提交被排除的凭据，status 不因未跟踪文件变待备份', (t) => {
  const f = fixture(t);
  f.file(
    'module/active/task-f/README.md',
    '---\ntask_id: TB-F\nstate: active\n---\n# 任务 F\n',
  );
  f.file('module/active/task-f/.env', 'SECRET=1\n');
  f.file('module/active/task-f/config.local.json', '{"secret":true}\n');
  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  assert.equal(result.data.results[0].status, 'success');
  const names = f
    .git(f.docs, ['show', '--name-only', '--format=', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(names, ['module/active/task-f/README.md']);
  assert.equal(
    existsSync(path.join(f.docs, 'module/active/task-f/.env')),
    true,
    '被排除的源文件保持原样',
  );
  const status = f.run(['status']);
  const row = status.data.destinations.find(
    (item) => item.destination === 'git',
  );
  assert.equal(row.status, 'success', row.message);
});

test('删除源附件不会传播到存档仓', (t) => {
  const f = fixture(t);
  f.file(
    'module/active/task-g/README.md',
    '---\ntask_id: TB-G\nstate: active\n---\n# 任务 G\n',
  );
  f.file('module/active/task-g/assets/keep.txt', 'keep');
  f.run(['sync', '--destination', 'git']);
  rmSync(path.join(f.docs, 'module/active/task-g/assets/keep.txt'));
  writeFileSync(
    path.join(f.docs, 'module/active/task-g/README.md'),
    '---\ntask_id: TB-G\nstate: active\n---\n# 任务 G\n\n更新\n',
  );
  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 0, JSON.stringify(result.data));
  const names = f
    .git(f.docs, ['show', '--name-only', '--format=', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(names, ['module/active/task-g/README.md']);
  assert.equal(
    execFileSync(
      'git',
      [
        '--git-dir',
        f.remote,
        'cat-file',
        '-e',
        'refs/heads/main:module/active/task-g/assets/keep.txt',
      ],
      { encoding: 'utf8' },
    ),
    '',
  );
  const status = f.run(['status']);
  const row = status.data.destinations.find(
    (item) => item.destination === 'git',
  );
  assert.equal(row.status, 'success', row.message);
});

test('中文任务目录与附件可以备份并取回', (t) => {
  const f = fixture(t);
  const readme = '---\ntask_id: TB-中文\nstate: active\n---\n# 中文任务\n';
  f.file('模块/active/任务-甲/README.md', readme);
  f.file('模块/active/任务-甲/附件/说明.txt', '内容\n');
  const sync = f.run(['sync', '--destination', 'git']);
  assert.equal(sync.code, 0, JSON.stringify(sync.data));
  assert.equal(sync.data.results[0].status, 'success');
  const ref = f.git(f.docs, ['rev-parse', 'HEAD']);
  const output = path.join(f.directory, 'restored-中文');
  const restored = f.run([
    'restore',
    '--project',
    'demo',
    '--task',
    'TB-中文',
    '--ref',
    ref,
    '--output',
    output,
  ]);
  assert.equal(restored.code, 0, JSON.stringify(restored.data));
  assert.equal(
    readFileSync(path.join(output, '模块/active/任务-甲/README.md'), 'utf8'),
    readme,
  );
  assert.equal(
    readFileSync(
      path.join(output, '模块/active/任务-甲/附件/说明.txt'),
      'utf8',
    ),
    '内容\n',
  );
});

test('restore 按映射与派生身份定位无 task_id 的旧任务包', (t) => {
  const f = fixture(t);
  f.file('module/active/task-a/README.md', '# 任务 A\n');
  f.file('module/active/renamed/README.md', '# 旧包\n');
  f.settings.projects[0].taskIdMappings = {
    'module/active/renamed': 'old-id',
  };
  writeFileSync(f.config, JSON.stringify(f.settings));
  const sync = f.run(['sync', '--destination', 'git']);
  assert.equal(sync.code, 0, JSON.stringify(sync.data));
  assert.deepEqual(sync.data.results.map((item) => item.taskId).sort(), [
    'module-task-a',
    'old-id',
  ]);
  const ref = f.git(f.docs, ['rev-parse', 'HEAD']);
  for (const [taskId, directory] of [
    ['module-task-a', 'module/active/task-a'],
    ['old-id', 'module/active/renamed'],
  ]) {
    const output = path.join(f.directory, `restored-${taskId}`);
    const result = f.run([
      'restore',
      '--project',
      'demo',
      '--task',
      taskId,
      '--ref',
      ref,
      '--output',
      output,
    ]);
    assert.equal(result.code, 0, JSON.stringify(result.data));
    assert.equal(
      existsSync(path.join(output, directory, 'README.md')),
      true,
      taskId,
    );
  }
});

test('部分选定任务不在存档仓时逐任务标记成功与部分完成', (t) => {
  const f = fixture(t);
  const archive = path.join(f.directory, 'archive');
  execFileSync('git', ['clone', f.remote, archive], { encoding: 'utf8' });
  git(archive, ['config', 'user.email', 'archive@example.com']);
  git(archive, ['config', 'user.name', 'Archive']);
  f.settings.projects[0].destinations.git.workdir = '../archive';
  writeFileSync(f.config, JSON.stringify(f.settings));

  const a = '---\ntask_id: TB-A\nstate: active\n---\n# 任务 A\n';
  const b = '---\ntask_id: TB-B\nstate: active\n---\n# 任务 B\n';
  f.file('module/active/task-a/README.md', a);
  f.file('module/active/task-b/README.md', b);
  mkdirSync(path.join(archive, 'module/active/task-a'), { recursive: true });
  writeFileSync(path.join(archive, 'module/active/task-a/README.md'), a);

  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 1, JSON.stringify(result.data));
  const rows = new Map(result.data.results.map((item) => [item.taskId, item]));
  assert.equal(rows.get('TB-A').status, 'success');
  assert.match(rows.get('TB-A').version, /^[0-9a-f]{40}$/);
  assert.equal(rows.get('TB-B').status, 'partial');
  assert.match(rows.get('TB-B').message, /部分完成/);
  assert.equal(rows.get('TB-B').version, null);
  assert.equal(rows.get('TB-B').lastSuccessAt, null);
  const names = git(archive, ['show', '--name-only', '--format=', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(names, ['module/active/task-a/README.md']);

  const status = f.run(['status']);
  const row = status.data.destinations.find(
    (item) => item.destination === 'git',
  );
  assert.equal(row.status, 'partial', row.message);
});

test('共享材料缺失时任务标记部分完成，已有内容仍提交', (t) => {
  const f = fixture(t);
  const archive = path.join(f.directory, 'archive');
  execFileSync('git', ['clone', f.remote, archive], { encoding: 'utf8' });
  git(archive, ['config', 'user.email', 'archive@example.com']);
  git(archive, ['config', 'user.name', 'Archive']);
  f.settings.projects[0].destinations.git.workdir = '../archive';
  f.settings.projects[0].materials = ['docs/shared/guide.md'];
  writeFileSync(f.config, JSON.stringify(f.settings));

  const readme = '---\ntask_id: TB-H\nstate: active\n---\n# 任务 H\n';
  f.file('module/active/task-h/README.md', readme);
  f.file('shared/guide.md', '# 共享材料\n');
  mkdirSync(path.join(archive, 'module/active/task-h'), { recursive: true });
  writeFileSync(path.join(archive, 'module/active/task-h/README.md'), readme);

  const result = f.run(['sync', '--destination', 'git']);
  assert.equal(result.code, 1, JSON.stringify(result.data));
  const row = result.data.results.find((item) => item.taskId === 'TB-H');
  assert.equal(row.status, 'partial');
  assert.match(row.message, /部分完成/);
  assert.match(row.message, /docs\/shared\/guide\.md/);
  assert.equal(row.version, null);
  assert.equal(row.lastSuccessAt, null);
  const names = git(archive, ['show', '--name-only', '--format=', 'HEAD'])
    .split('\n')
    .filter(Boolean);
  assert.deepEqual(names, ['module/active/task-h/README.md']);

  const status = f.run(['status']);
  const gitRow = status.data.destinations.find(
    (item) => item.destination === 'git',
  );
  assert.equal(gitRow.status, 'partial', gitRow.message);
});

test('destinations.git 校验：缺字段或非法分支被拒绝', (t) => {
  const f = fixture(t);
  f.file('module/active/task-e/README.md', '# 任务 E\n');
  for (const value of [
    { workdir: '../project/docs', remote: 'origin' },
    { workdir: '../project/docs', remote: 'origin', branch: '-bad' },
    { workdir: '../project/docs', remote: 'origin', branch: 'main', extra: 1 },
  ]) {
    f.settings.projects[0].destinations = { git: value };
    writeFileSync(f.config, JSON.stringify(f.settings));
    const result = f.run(['list']);
    assert.equal(result.code, 2, JSON.stringify(value));
    assert.match(
      result.data.error,
      /destinations\.git|destinations 不支持字段/,
    );
  }
});
