import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runJson, query } from '../dist/query.js';
import { fileURLToPath } from 'node:url';

function script(t, text) {
  const dir = mkdtempSync(path.join(tmpdir(), 'taskbar-query-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, '中文 space.mjs');
  writeFileSync(file, text);
  return file;
}
test('CLI adapter preserves partial results and keeps stderr separate', async (t) => {
  const file = script(
    t,
    'console.error("diagnostic"); console.log(JSON.stringify({ok:false,tasks:[{taskId:"A"}],errors:[{message:"missing"}]}));process.exitCode=1',
  );
  const result = await query(
    { cliEntry: file },
    'tasks',
    { project: '中文 project' },
    new AbortController().signal,
  );
  assert.equal(result.tasks[0].taskId, 'A');
  assert.equal(result.ok, false);
});
test('invalid CLI configuration and non-JSON output report the actual cause', async (t) => {
  const file = script(
    t,
    'console.log(JSON.stringify({ok:false,error:"config broken"}));process.exitCode=2',
  );
  await assert.rejects(
    query({ cliEntry: file }, 'projects', {}, new AbortController().signal),
    /config broken/,
  );
  const text = script(t, 'console.log("old CLI help")');
  await assert.rejects(
    query({ cliEntry: text }, 'projects', {}, new AbortController().signal),
    /没有返回 JSON/,
  );
  await assert.rejects(
    query(
      { cliEntry: file },
      'sync',
      { project: 'demo' },
      new AbortController().signal,
    ),
    /未知查询/,
  );
});
test('closing a caller cancels its child; timeout releases a stalled child', async (t) => {
  const file = script(t, 'setInterval(()=>{},1000)');
  const controller = new AbortController();
  const pending = runJson(process.execPath, [file], controller.signal);
  controller.abort(new Error('panel closed'));
  await assert.rejects(pending, /panel closed/);
  await assert.rejects(
    runJson(process.execPath, [file], new AbortController().signal, 100),
    /查询超时/,
  );
});
test('fixed operations pass paths as individual argv values', async (t) => {
  const file = script(t, 'console.log(JSON.stringify(process.argv.slice(2)))');
  const args = await query(
    { cliEntry: file, configPath: 'C:/目录/config file.json' },
    'read',
    { project: '项目', task: '任务', path: 'docs/中文 a.md' },
    new AbortController().signal,
  );
  assert.deepEqual(args, [
    'read',
    'docs/中文 a.md',
    '--task',
    '任务',
    '--project',
    '项目',
    '--json',
    '--config',
    'C:/目录/config file.json',
  ]);
});

test('module selections work through the real CLI, including unclassified tasks', async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-module-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const module of ['甲', '乙']) {
    const dir = path.join(directory, 'docs', module, 'active', 'task');
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      path.join(dir, 'README.md'),
      `---\ntask_id: ${module}\nstate: active\n---\n# ${module}\n`,
    );
  }
  const configPath = path.join(directory, 'taskbar.json');
  writeFileSync(
    configPath,
    JSON.stringify({
      statePath: path.join(directory, 'state.sqlite'),
      projects: [
        {
          id: 'demo',
          root: directory,
          docsRoot: 'docs',
          moduleDefinitions: { 甲: { name: '模块甲' } },
        },
      ],
    }),
  );
  const config = {
    configPath,
    cliEntry: fileURLToPath(
      new URL('../../taskbar-cli/dist/cli.js', import.meta.url),
    ),
  };
  const signal = new AbortController().signal;
  assert.deepEqual(
    (
      await query(config, 'tasks', { project: 'demo', module: '甲' }, signal)
    ).tasks.map((t) => t.taskId),
    ['甲'],
  );
  assert.deepEqual(
    (
      await query(
        config,
        'tasks',
        { project: 'demo', module: '__unclassified' },
        signal,
      )
    ).tasks.map((t) => t.taskId),
    ['乙'],
  );
  assert.equal(
    (await query(config, 'tasks', { project: 'demo' }, signal)).tasks.length,
    2,
  );
});
