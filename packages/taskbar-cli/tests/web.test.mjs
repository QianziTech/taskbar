import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
  renameSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { request } from 'node:http';
import { startWeb } from '../dist/server/http.js';
import { renderMarkdown } from '../web/markdown.ts';
import { schemas } from '../dist/api/schemas.js';
import { taskState, updatedLabel } from '../web/utils/format.ts';
import { acquireSync } from '../dist/application/sync-lock.js';

test('Web archive display combines directory and lifecycle state without changing the original state', () => {
  const legacy = { area: 'archive', state: 'accepted' };
  assert.equal(taskState(legacy), 'archived');
  assert.equal(legacy.state, 'accepted');
  assert.equal(taskState({ area: 'archive', state: null }), 'archived');
  assert.equal(taskState({ area: 'active', state: 'archived' }), 'archived');
  assert.equal(taskState({ area: 'active', state: null }), 'unknown');
});

const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));

async function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-web-'));
  const root = path.join(directory, 'project');
  const second = path.join(directory, 'second');
  mkdirSync(root);
  mkdirSync(second);
  const config = path.join(directory, 'config.json');
  const state = path.join(directory, 'state.sqlite');
  const settings = {
    statePath: state,
    projects: [
      {
        id: 'demo',
        root,
        docsRoot: 'docs',
        moduleDefinitions: {
          work: { name: '任务', description: '实施与验证' },
          empty: { name: '空分类' },
        },
      },
      { id: 'second', root: second, docsRoot: 'docs' },
    ],
  };
  writeFileSync(config, JSON.stringify(settings));
  function file(relative, content, project = root) {
    const target = path.join(project, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
    return target;
  }
  const readme = 'docs/work/active/task/README.md';
  const original =
    '---\ntask_id: T-1\nstate: active\n---\n# 本地测试\n\n## 下一步\n验证阅读。\n\n## 材料\n[附件](assets/data.bin)\n';
  file(readme, original);
  file('docs/work/active/task/assets/data.bin', Buffer.from([0, 255, 2, 1]));
  file('docs/work/active/task/danger.html', '<script>alert(1)</script>');
  file('docs/work/active/task/vector.svg', '<svg onload="alert(1)"></svg>');
  file('docs/other/archive/unknown/README.md', '# 未知状态\n');
  file(
    'docs/work/active/task/README.md',
    '---\ntask_id: T-1\nstate: needs_work\n---\n# 另一个项目\n',
    second,
  );
  // 凭据文件指向临时目录，避免读到本机真实 Secret 影响断言。
  const oldCredentials = process.env.TASKBAR_CREDENTIALS;
  process.env.TASKBAR_CREDENTIALS = path.join(directory, 'credentials.json');
  const web = await startWeb(config);
  t.after(async () => {
    await web.close();
    if (oldCredentials === undefined) delete process.env.TASKBAR_CREDENTIALS;
    else process.env.TASKBAR_CREDENTIALS = oldCredentials;
    rmSync(directory, { recursive: true, force: true });
  });
  const get = (route, init) => fetch(web.url + route, init);
  const post = (route, body = {}, extra = {}) =>
    get(route, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: web.url,
        ...extra,
      },
      body: JSON.stringify(body),
    });
  const run = (args) => {
    const result = spawnSync(
      process.execPath,
      [cli, ...args, '--config', config, '--json'],
      { encoding: 'utf8', cwd: directory },
    );
    return { code: result.status, data: JSON.parse(result.stdout) };
  };
  return {
    directory,
    root,
    config,
    state,
    settings,
    file,
    readme,
    original,
    web,
    get,
    post,
    run,
  };
}

test('HTTP preview matches CLI dry-run and writes neither SQLite nor source', async (t) => {
  const f = await fixture(t);
  const response = await f.post('/api/sync/preview', {
    projectId: 'demo',
    taskId: 'T-1',
  });
  assert.equal(response.status, 200);
  const preview = await response.json();
  assert.deepEqual(
    preview,
    f.run(['sync', '--dry-run', '--project', 'demo', '--task', 'T-1']).data,
  );
  assert.equal(existsSync(f.state), false);
  const feishuOnly = await (
    await f.post('/api/sync/preview', {
      projectId: 'demo',
      taskId: 'T-1',
      destination: 'feishu',
    })
  ).json();
  assert.deepEqual(Object.keys(feishuOnly.plans[0].destinations), ['feishu']);
  assert.equal(readFileSync(path.join(f.root, f.readme), 'utf8'), f.original);
  await f.get('/api/tasks');
  const before = readFileSync(f.state);
  await f.post('/api/sync/preview', { projectId: 'demo' });
  assert.deepEqual(readFileSync(f.state), before);
});

test('CLI and HTTP share multi-project identities, state filters, categories and details', async (t) => {
  const f = await fixture(t);
  const all = await (await f.get('/api/tasks')).json();
  assert.equal(all.taskCount, 3);
  // The first read stores legacy identities; compare both adapters against that same state.
  assert.deepEqual(
    await (await f.get('/api/tasks')).json(),
    f.run(['tasks', 'list']).data,
  );
  const filtered = await (
    await f.get('/api/tasks?projectId=demo&state=active&module=work')
  ).json();
  assert.deepEqual(
    filtered.tasks,
    f.run([
      'list',
      '--project',
      'demo',
      '--state',
      'active',
      '--module',
      'work',
    ]).data.tasks,
  );
  const unknown = await (
    await f.get('/api/tasks?projectId=demo&state=unknown&area=archive')
  ).json();
  assert.equal(unknown.tasks[0].state, null);
  const modules = await (await f.get('/api/modules?projectId=demo')).json();
  assert.equal(
    modules.modules.find((item) => item.directory === 'empty').taskCount,
    0,
  );
  assert.equal(
    modules.modules.find((item) => item.directory === null).taskCount,
    1,
  );
  const detail = await (
    await f.get('/api/task?projectId=demo&taskId=T-1')
  ).json();
  assert.deepEqual(detail.task, filtered.tasks[0]);
  assert.equal(detail.task.nextStep, '验证阅读。');
  assert.equal(detail.materials.files.length, 4);
  assert.equal(detail.destinations[0].lastSuccessAt, null);
  assert.equal((await f.get('/api/tasks?projectId=missing')).status, 400);
  assert.equal(
    (await f.get('/api/task?projectId=demo&taskId=missing')).status,
    404,
  );
  const result = spawnSync(
    process.execPath,
    [
      cli,
      'tui',
      '--project',
      'demo',
      '--state',
      'active',
      '--config',
      f.config,
    ],
    { encoding: 'utf8', timeout: 5000 },
  );
  assert.equal(result.status, 0);
  assert.match(result.stdout, /本地测试/);
  assert.doesNotMatch(result.stdout, /选择编号/);
});

test('material API only serves selected files, rejects traversal and links, and downloads executable formats', async (t) => {
  const f = await fixture(t);
  const material = (relative) =>
    f.get(
      `/api/material?${new URLSearchParams({ projectId: 'demo', taskId: 'T-1', path: relative })}`,
    );
  f.file('secret.txt', 'outside task');
  f.file('docs/work/active/task/.env', 'TOKEN=secret');
  f.file('outside/secret.txt', 'outside junction');
  symlinkSync(
    path.join(f.root, 'outside'),
    path.join(f.root, 'docs/work/active/task/linked'),
    'junction',
  );
  const binary = await material('docs/work/active/task/assets/data.bin');
  assert.deepEqual(
    Buffer.from(await binary.arrayBuffer()),
    Buffer.from([0, 255, 2, 1]),
  );
  assert.match(binary.headers.get('content-disposition'), /^attachment/);
  for (const relative of [
    'secret.txt',
    '../../config.json',
    f.config,
    'docs/work/active/task/../../../../secret.txt',
    'docs/work/active/task/.env',
    'docs/work/active/task/linked/secret.txt',
    'docs/other/archive/unknown/README.md',
  ])
    assert.equal((await material(relative)).status, 404, relative);
  for (const relative of ['danger.html', 'vector.svg']) {
    const response = await material(`docs/work/active/task/${relative}`);
    assert.match(response.headers.get('content-disposition'), /^attachment/);
    assert.equal(
      response.headers.get('content-type'),
      'application/octet-stream',
    );
    assert.match(response.headers.get('content-security-policy'), /sandbox/);
  }
  assert.equal(readFileSync(path.join(f.root, f.readme), 'utf8'), f.original);
});

test('server enforces loopback Host, same-origin JSON and accurate unavailable sync status', async (t) => {
  const f = await fixture(t);
  assert.equal(f.web.server.address().address, '127.0.0.1');
  const badHost = await new Promise((resolve, reject) => {
    const req = request(
      f.web.url + '/api/projects',
      { headers: { Host: 'evil.test' } },
      (response) => {
        response.resume();
        response.on('end', () => resolve(response.statusCode));
      },
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(badHost, 403);
  assert.equal(
    (await f.post('/api/sync/preview', {}, { Origin: 'https://evil.test' }))
      .status,
    403,
  );
  assert.equal(
    (
      await f.get('/api/sync/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      })
    ).status,
    403,
  );
  assert.equal(
    (await f.post('/api/sync/preview', {}, { 'Content-Type': 'text/plain' }))
      .status,
    400,
  );
  assert.equal(
    (
      await f.get('/api/sync/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Origin: f.web.url },
        body: '{',
      })
    ).status,
    400,
  );
  assert.equal(
    (await f.post('/api/sync/preview', { config: 'other.json' })).status,
    400,
  );
  assert.equal((await f.get('/api/tasks?area=other')).status, 400);
  const before = await (await f.get('/api/sync/progress')).json();
  assert.equal(before.run, null);
  assert.equal((await f.post('/api/sync', { projectId: 'demo' })).status, 202);
  while ((await (await f.get('/api/sync/status')).json()).running)
    await new Promise((resolve) => setTimeout(resolve, 10));
  const status = await (await f.get('/api/sync/status')).json();
  assert.equal(status.running, false);
  assert.equal(status.available, false);
  assert.ok(
    status.destinations.every((item) => item.status === 'not_configured'),
  );
  // 整项目触发（不带 taskId）也要留下可查的进度，且结束后不再标记为进行中。
  const progress = await (await f.get('/api/sync/progress')).json();
  assert.ok(progress.run);
  assert.equal(progress.run.scope.projectId, 'demo');
  assert.equal(progress.run.scope.taskId, null);
  assert.equal(progress.run.status, 'partial');
  assert.ok(progress.run.tasks.length >= 1);
  assert.equal(progress.run.counts.tasks, progress.run.tasks.length);
  assert.ok(progress.run.counts.files >= 1);
  assert.ok(
    progress.run.tasks.every((task) => task.status !== 'running'),
    '结束后不应有任务仍标记为进行中',
  );
  assert.ok(
    progress.run.tasks.every((task) =>
      task.files.every((file) => file.status !== 'uploading'),
    ),
  );
  await assert.rejects(startWeb(f.config, f.web.server.address().port), {
    code: 'EADDRINUSE',
  });
  assert.equal(f.run(['web', '--port', '-1']).code, 2);
  assert.equal(f.run(['web', '--port', '65536']).code, 2);
});

test('refresh reads edited and archived sources and conflicts remain visible across filters', async (t) => {
  const f = await fixture(t);
  await f.get('/api/tasks');
  f.file(f.readme, '---\ntask_id: T-1\nstate: accepted\n---\n# 更新标题\n');
  mkdirSync(path.join(f.root, 'docs/work/archive'), { recursive: true });
  renameSync(
    path.join(f.root, 'docs/work/active/task'),
    path.join(f.root, 'docs/work/archive/task'),
  );
  const detail = await (
    await f.get('/api/task?projectId=demo&taskId=T-1')
  ).json();
  assert.equal(detail.task.title, '更新标题');
  assert.equal(detail.task.state, 'accepted');
  assert.equal(detail.task.area, 'archive');
  f.file(
    'docs/other/active/duplicate/README.md',
    '---\ntask_id: T-1\n---\n# 重复\n',
  );
  const list = await (
    await f.get('/api/tasks?projectId=demo&module=work')
  ).json();
  assert.ok(list.errors.some((item) => /重复/.test(item.message)));
  assert.equal(list.tasks[0].conflicts.length, 2);
  assert.equal(
    (await f.get('/api/task?projectId=demo&taskId=T-1')).status,
    409,
  );
});

test('packaged static entry loads assets while source files and arbitrary paths are unavailable', async (t) => {
  const f = await fixture(t);
  const response = await f.get('/');
  assert.equal(response.status, 200);
  // Mermaid emits SVG styles; scripts and external resources remain same-origin.
  const csp = response.headers.get('content-security-policy');
  assert.match(csp, /(?:^|; )style-src 'self' 'unsafe-inline'(?:;|$)/);
  assert.match(csp, /(?:^|; )script-src 'self'(?:;|$)/);
  assert.match(csp, /(?:^|; )connect-src 'self'(?:;|$)/);
  const html = await response.text();
  const script = /src="([^"]+\.js)"/.exec(html)?.[1];
  const css = /href="([^"]+\.css)"/.exec(html)?.[1];
  assert.ok(script);
  assert.ok(css);
  assert.equal((await f.get(script)).status, 200);
  assert.match((await f.get(css)).headers.get('content-type'), /text\/css/);
  for (const route of [
    '/src/cli.ts',
    '/config.json',
    '/assets/%2e%2e%2fcli.js',
    '/assets/%2e%2e%5ccli.js',
  ])
    assert.equal((await f.get(route)).status, 404);
});

test('OpenAPI and Swagger assets are local and describe the actual query, error and unavailable execution contracts', async (t) => {
  const f = await fixture(t);
  const document = await (await f.get('/api/openapi.json')).json();
  assert.equal(document.openapi, '3.1.0');
  assert.equal(Object.keys(document.paths).length, 24);
  assert.ok(document.paths['/api/settings/feishu'].get);
  assert.ok(document.paths['/api/settings/feishu/drive/folder'].post);
  assert.ok(document.paths['/api/settings/feishu/base'].post);
  assert.ok(document.paths['/api/integrations/feishu/import'].post);
  assert.ok(document.paths['/api/integrations/feishu/views'].post.requestBody);
  assert.ok(document.paths['/api/task/priority'].post.requestBody);
  assert.ok(document.paths['/api/sync'].post.responses['202']);
  assert.equal(document.paths['/api/sync'].post.responses['501'], undefined);
  assert.ok(document.paths['/api/sync/progress'].get);
  assert.ok(document.components.schemas.SyncRun.properties.counts);
  assert.ok(document.components.schemas.Materials.properties.references);
  const query = document.paths['/api/task'].get.parameters;
  assert.ok(query.find((parameter) => parameter.name === 'projectId').required);
  for (const [route, schema] of [
    ['/api/projects', schemas.Projects],
    ['/api/tasks', schemas.TaskList],
    ['/api/modules?projectId=demo', schemas.Modules],
    ['/api/task?projectId=demo&taskId=T-1', schemas.TaskDetail],
    ['/api/sync/status', schemas.SyncStatus],
  ])
    assert.equal(
      schema.safeParse(await (await f.get(route)).json()).success,
      true,
      route,
    );
  assert.equal(
    schemas.SyncPreview.safeParse(
      await (await f.post('/api/sync/preview', { projectId: 'demo' })).json(),
    ).success,
    true,
  );
  const bad = await f.get('/api/task?projectId=demo&taskId=T-1&config=other');
  assert.equal(bad.status, 400);
  assert.equal(schemas.Error.safeParse(await bad.json()).success, true);
  for (const route of [
    '/api-docs',
    '/api-docs/init.js',
    '/api-docs/swagger-ui-bundle.js',
    '/api-docs/swagger-ui.css',
  ])
    assert.equal((await f.get(route)).status, 200, route);
  assert.equal((await f.get('/api-docs/../../package.json')).status, 404);
  assert.equal(existsSync(path.join(f.root, 'openapi.json')), false);
});

test('Markdown keeps HTML inert and only renders links and images within allowed material paths', () => {
  const base = 'docs/work/active/task/README.md';
  const files = [
    base,
    'docs/work/active/task/plan.md',
    'docs/work/active/task/picture.png',
  ];
  const html = renderMarkdown(
    '---\ntask_id: T-1\n---\n# 标题\n<script>alert(1)</script>\n\n[计划](plan.md) [外部](https://example.com) [缺失](secret.txt) [脚本](javascript:alert(1))\n\n![图](picture.png) ![外部图](https://evil.test/a.png) ![svg](vector.svg)',
    base,
    files,
    'demo',
    'T-1',
  );
  assert.doesNotMatch(
    html,
    /<script>|href="javascript:|src="https:\/\/evil|src="[^"]*vector\.svg|task_id: T-1/,
  );
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /href="\/api\/material\?projectId=demo/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /图片未预览/);
  assert.match(html, /class="unavailable-link"/);
});

test('Feishu settings use same-origin requests, omit secrets and refuse configuration during sync', async (t) => {
  const f = await fixture(t);
  const settings = {
    enabled: false,
    appToken: 'app',
    tableId: 'table',
    folderToken: 'folder',
    documentUrlBase: 'https://demo.feishu.cn/docx/',
    identity: {
      type: 'app',
      appIdEnv: 'TB_MISSING_APP_ID',
      appSecretEnv: 'TB_MISSING_SECRET',
    },
    fieldIds: Object.fromEntries(
      [
        'project_id',
        'task_id',
        'title',
        'module',
        'state',
        'priority',
        'next_step',
        'folder_url',
        'document_url',
        'fields_status',
        'body_status',
        'attachments_status',
        'last_sync_at',
        'sync_message',
      ].map((key) => [key, `fld_${key}`]),
    ),
  };
  const put = (origin = f.web.url) =>
    f.get('/api/integrations/feishu', {
      method: 'PUT',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId: 'demo', config: settings }),
    });
  assert.equal((await put('https://foreign.test')).status, 403);
  const release = acquireSync(f.state);
  try {
    assert.equal((await put()).status, 409);
    assert.equal(
      (await f.post('/api/sync', { projectId: 'demo' })).status,
      409,
    );
  } finally {
    release();
  }
  assert.equal((await put()).status, 200);
  const read = await (
    await f.get('/api/integrations/feishu?projectId=demo')
  ).json();
  assert.deepEqual(read.config, settings);
  assert.equal(read.identity.appSecretPresent, false);
  assert.equal(read.identity.kind, 'app');
  assert.equal(
    (
      await f.post(
        '/api/integrations/feishu/check',
        { projectId: 'demo' },
        { Origin: 'https://foreign.test' },
      )
    ).status,
    403,
  );
  const check = await (
    await f.post('/api/integrations/feishu/check', { projectId: 'demo' })
  ).json();
  assert.equal(check.diagnostic.ok, false);
  assert.match(check.diagnostic.message, /App ID|运行凭据/);
  assert.equal(check.identity.kind, 'app');
  assert.equal(check.identity.appSecretPresent, false);
});

test('local update labels retain calendar dates and show exact local minutes', (t) => {
  const original = process.env.TZ;
  t.after(() => {
    if (original) process.env.TZ = original;
    else delete process.env.TZ;
  });
  process.env.TZ = 'America/Los_Angeles';
  const declared = {
    updatedAtSource: 'frontmatter',
    updatedAtPrecision: 'instant',
  };
  assert.equal(
    updatedLabel({ ...declared, updatedAt: '2026-12-25T05:57:24.000Z' }),
    '2026-12-24 21:57',
  );
  assert.equal(
    updatedLabel({
      ...declared,
      updatedAt: '2026-12-24T00:00:00.000Z',
      updatedAtPrecision: 'day',
    }),
    '2026-12-24',
  );
});

test('filters combine local calendar days, per-project modules, status and missing priority', async () => {
  const { dateRange, defaultFilters, matches, moduleKey } = await import(
    '../web/utils/filters.ts'
  );
  const { taskOrder } = await import('../dist/shared/activity.js');
  const filters = defaultFilters();
  const task = {
    title: '主任务',
    projectId: 'demo',
    taskId: 'T-2',
    module: 'same',
    area: 'active',
    priority: null,
    state: 'active',
    createdAt: '2026-12-20',
    updatedAt: '2026-12-24T00:00:00.000Z',
    updatedAtPrecision: 'day',
    executedAt: new Date(2026, 11, 24, 0, 0, 0).toISOString(),
    executedAtPrecision: 'instant',
    relativeDirectory: 'a',
  };
  filters.modules = [moduleKey(task)];
  filters.search = 't-2';
  filters.states = ['active', 'accepted'];
  filters.priorities = ['P2', 'none'];
  filters.syncState = 'success';
  filters.dates.createdAt = dateRange('7', new Date(2026, 11, 26));
  filters.dates.updatedAt = dateRange('1', new Date(2026, 11, 24));
  filters.dates.executedAt = {
    from: '2026-12-24',
    to: '2026-12-24',
    preset: 'custom',
  };
  assert.ok(matches(task, filters, 'success'));
  assert.ok(!matches(task, filters, 'failed'));
  for (const change of [
    { area: 'archive' },
    { priority: 'P3' },
    { projectId: 'another' },
    { executedAt: null },
    { createdAt: '2026-12-19' },
    { updatedAt: '2026-12-25' },
  ])
    assert.ok(!matches({ ...task, ...change }, filters, 'success'));
  const dayOnly = { ...task, executedAt: null, taskId: 'T-10' };
  const later = {
    ...task,
    taskId: 'T-11',
    priority: 'P1',
    executedAt: new Date(2026, 11, 24, 0, 0, 1).toISOString(),
  };
  const other = { ...task, projectId: 'another' };
  assert.deepEqual([dayOnly, task, other, later].sort(taskOrder()), [
    later,
    other,
    task,
    dayOnly,
  ]);
  assert.deepEqual([dayOnly, task, later].sort(taskOrder('taskId', true)), [
    task,
    dayOnly,
    later,
  ]);
  assert.deepEqual([task, later, dayOnly].sort(taskOrder('priority', false)), [
    later,
    task,
    dayOnly,
  ]);
  assert.deepEqual([dayOnly, later, task].sort(taskOrder('executedAt', true)), [
    task,
    later,
    dayOnly,
  ]);
});
