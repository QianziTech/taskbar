import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { configureFeishu, loadConfig } from '../dist/config.js';
import { readCredentials, updateCredentials } from '../dist/credentials.js';
import {
  documentUrlBase,
  parseFeishuInput,
} from '../dist/adapters/feishu/links.js';
import { mapFields } from '../dist/adapters/feishu/setup.js';
import { fieldPlan, fieldTypes } from '../dist/adapters/feishu/config.js';
import {
  UserTokenSource,
  requestedScopes,
} from '../dist/adapters/feishu/auth.js';
import {
  apply,
  browse,
  completeLogin,
  configureBoardViews,
  createBase,
  createFolder,
  destinationView,
  inspect,
  integrationView,
  saveIntegration,
  startLogin,
} from '../dist/application/feishu-setup.js';

function workspace(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-setup-'));
  const root = path.join(directory, 'project');
  mkdirSync(root);
  const config = path.join(directory, 'config.json');
  const credentials = path.join(directory, 'credentials.json');
  writeFileSync(
    config,
    JSON.stringify({
      statePath: path.join(directory, 'state.sqlite'),
      projects: [{ id: 'demo', root, docsRoot: 'docs' }],
    }),
  );
  const old = process.env.TASKBAR_CREDENTIALS;
  process.env.TASKBAR_CREDENTIALS = credentials;
  t.after(() => {
    if (old === undefined) delete process.env.TASKBAR_CREDENTIALS;
    else process.env.TASKBAR_CREDENTIALS = old;
    rmSync(directory, { recursive: true, force: true });
  });
  return { directory, config, credentials };
}

function fieldSet(overrides = {}) {
  const base = fieldPlan.map((item, index) => ({
    field_id: `fld${index}${item.key}`,
    field_name: item.name,
    type: fieldTypes[item.key],
    description: { text: item.key },
  }));
  return base.map((item) => {
    const { type } = overrides[item.field_name] ?? {};
    return type === undefined ? item : { ...item, type };
  });
}

function remote({ fields = fieldSet(), tables } = {}) {
  const calls = [];
  let current = [...fields];
  const tableList = tables ?? [{ table_id: 'tblTask', name: '任务' }];
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = (init.method ?? 'GET').toUpperCase();
    const route = url.pathname.replace('/open-apis', '');
    calls.push({ method, route });
    const success = (data) =>
      new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    if (route === '/oauth/v3/token')
      // token 端点按官方约定把令牌放在顶层，而不是 data 里。
      return new Response(
        JSON.stringify({ code: 0, access_token: 'TOKEN', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    if (route === '/bitable/v1/apps/baseToken')
      return success({
        app: {
          app_token: 'baseToken',
          name: '示例看板',
          url: 'https://demo.feishu.cn/base/baseToken',
        },
      });
    if (route === '/bitable/v1/apps/baseToken/tables')
      return success({ items: tableList, has_more: false });
    if (/^\/bitable\/v1\/apps\/baseToken\/tables\/[\w]+\/fields$/.test(route)) {
      if (method === 'POST') {
        const body = JSON.parse(init.body);
        const created = {
          field_id: `fldNew${current.length}`,
          field_name: body.field_name,
          type: body.type,
          description: body.description,
        };
        current = [...current, created];
        return success({ field: created });
      }
      return success({ items: current, has_more: false });
    }
    if (route === '/drive/v1/metas/batch_query')
      return success({
        metas: [
          {
            doc_token: 'folderToken',
            title: '任务根目录',
            url: 'https://demo.feishu.cn/drive/folder/folderToken',
          },
        ],
        failed_list: [],
      });
    throw new Error(`Unexpected API ${method} ${route}`);
  };
  return { fetch, calls, fields: () => current };
}

test('links resolve to tokens without asking the user for field ids', () => {
  assert.deepEqual(
    parseFeishuInput('https://demo.feishu.cn/base/O9pJbrc?table=tblABC'),
    {
      kind: 'base',
      token: 'O9pJbrc',
      domain: 'demo.feishu.cn',
      tableId: 'tblABC',
    },
  );
  assert.deepEqual(
    parseFeishuInput('https://demo.feishu.cn/drive/folder/Rxojf', 'folder'),
    { kind: 'folder', token: 'Rxojf', domain: 'demo.feishu.cn' },
  );
  assert.equal(parseFeishuInput('tblXYZ').tableId, 'tblXYZ');
  assert.equal(parseFeishuInput('O9pJbrc3taaAbts9RoEcwtc8nGh').kind, 'unknown');
  assert.throws(
    () => parseFeishuInput('https://evil.test/base/x'),
    /不是飞书地址/,
  );
  assert.throws(() => parseFeishuInput('tblABC', 'folder'), /不是文件夹/);
  assert.equal(
    documentUrlBase('Demo.Feishu.cn'),
    'https://demo.feishu.cn/docx/',
  );
});

test('field mapping prefers description keys, falls back to names, never reuses a column', () => {
  const fields = [
    { id: 'a', name: '标题', type: 1, description: 'title' },
    { id: 'b', name: '任务文件夹', type: 15, description: '样例说明' },
    {
      id: 'c',
      name: '优先级',
      type: 1,
      description: 'priority；空值代表未标注',
    },
    { id: 'd', name: '备注', type: 1, description: '' },
  ];
  const result = mapFields(fields);
  assert.equal(result.fieldIds.title, 'a');
  assert.equal(result.fieldIds.folder_url, 'b');
  assert.equal(result.fieldIds.priority, 'c');
  assert.ok(result.missing.includes('task_id'));
  assert.equal(result.fieldIds.task_id, undefined);
  assert.deepEqual(
    result.unused.map((item) => item.id),
    ['d'],
  );
  assert.deepEqual(
    result.mismatched.map((item) => item.key),
    ['priority'],
  );
});

test('credentials live in the local file, never in config.json', (t) => {
  const f = workspace(t);
  const view = saveIntegration(f.config, {
    appId: 'cli_testapp',
    identity: 'app',
    tenantDomain: 'demo.feishu.cn',
    appSecret: 'SECRETVALUE',
  });
  assert.equal(view.appId, 'cli_testapp');
  assert.equal(view.credentials.appSecretPresent, true);
  assert.equal(view.credentials.secretSource, 'file');
  const config = readFileSync(f.config, 'utf8');
  assert.ok(!config.includes('SECRETVALUE'));
  assert.equal(loadConfig(f.config).integrations.feishu.appId, 'cli_testapp');
  assert.equal(readCredentials(f.credentials).feishu.appSecret, 'SECRETVALUE');
});

test('blank optional settings are cleared and invalid saves preserve existing credentials', (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_original',
    appSecret: 'OLD',
    tenantDomain: 'demo.feishu.cn',
  });
  for (const input of [
    { appId: 'invalid' },
    { tenantDomain: 'bad.domain' },
    { env: { appId: 'bad-name' } },
  ]) {
    const configBefore = readFileSync(f.config);
    const credentialsBefore = readFileSync(f.credentials);
    assert.throws(() =>
      saveIntegration(f.config, { ...input, appSecret: 'NEW' }),
    );
    assert.deepEqual(readFileSync(f.config), configBefore);
    assert.deepEqual(readFileSync(f.credentials), credentialsBefore);
  }
  saveIntegration(f.config, { appId: 'cli_original', tenantDomain: '' });
  assert.equal(
    loadConfig(f.config).integrations.feishu.tenantDomain,
    undefined,
  );
  saveIntegration(f.config, { appId: '  ', tenantDomain: '  ' });
  assert.equal(loadConfig(f.config).integrations.feishu.appId, undefined);
  assert.equal(readCredentials(f.credentials).feishu.appSecret, 'OLD');
});

test('device authorization survives a new CLI process and is bound to its application', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    identity: 'user',
  });
  const { deviceCode } = await startLogin(f.config, async () =>
    Response.json({
      device_code: 'device-cli',
      user_code: 'user-code',
      verification_uri: 'https://example.invalid',
      expires_in: 60,
      interval: 0.001,
    }),
  );
  saveIntegration(f.config, { appId: 'cli_changed' });
  await assert.rejects(
    completeLogin(f.config, deviceCode, async () =>
      assert.fail('must not call changed application'),
    ),
    /授权会话不存在/,
  );
  saveIntegration(f.config, { appId: 'cli_testapp' });
  const mock = path.join(f.directory, 'mock-fetch.mjs');
  writeFileSync(
    mock,
    `globalThis.fetch = async (input) => {
    const url = new URL(input);
    if (url.pathname === '/oauth/v3/token') return Response.json({ access_token: 'TEST_ACCESS', expires_in: 3600 });
    if (url.pathname === '/open-apis/authen/v1/user_info') return Response.json({ code: 0, data: { open_id: 'ou_cli' } });
    throw new Error('Unexpected network request');
  };`,
  );
  const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url));
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      pathToFileURL(mock).href,
      cli,
      'feishu',
      'login',
      '--device-code',
      deviceCode,
      '--config',
      f.config,
      '--json',
    ],
    { encoding: 'utf8', env: process.env },
  );
  assert.equal(child.status, 0, child.stderr + child.stdout);
  assert.equal(JSON.parse(child.stdout).credentials.user.openId, 'ou_cli');
  assert.equal(readCredentials(f.credentials).feishu.authorization, undefined);
  assert.ok(!child.stdout.includes('TEST_ACCESS'));
});

test('permission catalogue stays the single source for the granted scope list', (t) => {
  const f = workspace(t);
  saveIntegration(f.config, { appId: 'cli_testapp', appSecret: 'SECRET' });
  const view = integrationView(f.config);
  const items = view.permissions.flatMap((group) => group.items);
  assert.ok(view.permissions.length >= 4);
  assert.equal(
    new Set(items.map((item) => item.scope)).size,
    items.length,
    '清单里不应有重复 scope',
  );
  for (const item of items) {
    assert.match(item.scope, /^[a-z][a-z0-9:._]*$/);
    assert.ok(item.purpose.length > 0);
    assert.ok(['required', 'conditional', 'optional'].includes(item.need));
  }
  // 2026-11-18 实测漏掉的两条专项权限必须留在清单里。
  for (const scope of ['base:record:retrieve', 'docx:document.block:convert'])
    assert.ok(
      items.some((item) => item.scope === scope),
      scope,
    );
  // 凡标「必填」的都要在默认授权范围里，否则授权完仍然报 99991679。
  const granted = new Set(requestedScopes().split(/\s+/));
  assert.deepEqual(
    items
      .filter((item) => item.need === 'required' && !granted.has(item.scope))
      .map((item) => item.scope),
    [],
  );
});

test('environment variables win over the local secret file', (t) => {
  const f = workspace(t);
  saveIntegration(f.config, { appId: 'cli_testapp', appSecret: 'FILED' });
  const name = 'TB_SETUP_SECRET';
  const old = process.env[name];
  process.env[name] = 'FROM_ENV';
  t.after(() => {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  });
  saveIntegration(f.config, { env: { appSecret: name } });
  const view = integrationView(f.config);
  assert.equal(view.credentials.secretSource, 'env');
  assert.equal(view.env.appSecret, name);
});

test('inspection reads tables, fields and folder without writing anything', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const fake = remote();
  const result = await inspect(
    f.config,
    {
      base: 'https://demo.feishu.cn/base/baseToken',
      folder: 'https://demo.feishu.cn/drive/folder/folderToken',
    },
    fake.fetch,
  );
  assert.equal(result.base.name, '示例看板');
  assert.equal(result.table.id, 'tblTask');
  assert.equal(result.folder.token, 'folderToken');
  assert.equal(result.documentUrlBase, 'https://demo.feishu.cn/docx/');
  assert.deepEqual(result.mapping.missing, []);
  assert.ok(
    fake.calls.every(
      (call) =>
        call.method === 'GET' ||
        call.route === '/oauth/v3/token' ||
        call.route === '/drive/v1/metas/batch_query',
    ),
  );
  assert.equal(loadConfig(f.config).projects[0].destinations, undefined);
});

test('missing columns require explicit confirmation before creating fields', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const partial = remote({
    fields: fieldSet().filter(
      (item) => item.description.text !== 'sync_message',
    ),
  });
  const input = {
    base: 'https://demo.feishu.cn/base/baseToken',
    folder: 'https://demo.feishu.cn/drive/folder/folderToken',
  };
  await assert.rejects(
    apply(f.config, 'demo', input, partial.fetch),
    /缺少受管字段/,
  );
  assert.equal(
    partial.calls.filter(
      (call) => call.method === 'POST' && call.route.endsWith('/fields'),
    ).length,
    0,
  );
  assert.equal(loadConfig(f.config).projects[0].destinations, undefined);

  const result = await apply(
    f.config,
    'demo',
    { ...input, createMissingFields: true },
    partial.fetch,
  );
  assert.deepEqual(result.created, ['sync_message']);
  assert.equal(result.settings.tableId, 'tblTask');
  const destination = loadConfig(f.config).projects[0].destinations.feishu;
  assert.equal(destination.enabled, true);
  assert.equal(destination.documentUrlBase, 'https://demo.feishu.cn/docx/');
  // 说明里带规范键名的列全部映射，包括非必需列，发布时才按需使用。
  assert.equal(Object.keys(destination.fieldIds).length, fieldPlan.length);
});

test('saved destination can be turned back into paste-ready links', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const empty = destinationView(loadConfig(f.config).projects[0]);
  assert.equal(empty.baseUrl, null);
  assert.equal(empty.folderUrl, null);

  await apply(
    f.config,
    'demo',
    {
      base: 'https://demo.feishu.cn/base/baseToken',
      folder: 'https://demo.feishu.cn/drive/folder/folderToken',
    },
    remote().fetch,
  );
  const view = destinationView(loadConfig(f.config).projects[0]);
  // 弹窗「修改目的地」用这两个链接回填输入框，用户不必再翻飞书。
  assert.equal(view.baseUrl, 'https://demo.feishu.cn/base/baseToken');
  assert.equal(
    view.folderUrl,
    'https://demo.feishu.cn/drive/folder/folderToken',
  );
});

test('device login requests offline access and accepts a token without refresh credentials', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    identity: 'user',
  });
  let polls = 0;
  const fetch = async (input, init) => {
    switch (new URL(input).pathname) {
      case '/oauth/v1/device_authorization': {
        assert.ok(
          init.body.get('scope').split(/\s+/).includes('offline_access'),
        );
        return Response.json({
          device_code: 'device-test',
          user_code: 'test',
          verification_uri: 'https://accounts.feishu.cn/test',
          expires_in: 60,
          interval: 0.001,
        });
      }
      case '/oauth/v3/token':
        assert.equal(init.body.get('device_code'), 'device-test');
        return Response.json(
          ++polls === 1
            ? { error: 'authorization_pending' }
            : { code: 0, access_token: 'ACCESS', expires_in: 7200 },
        );
      case '/open-apis/authen/v1/user_info':
        assert.equal(init.headers.Authorization, 'Bearer ACCESS');
        return Response.json({ code: 0, data: { open_id: 'ou_test' } });
      default:
        assert.fail(`unexpected URL: ${input}`);
    }
  };
  const { deviceCode } = await startLogin(f.config, fetch);
  const status = await completeLogin(f.config, deviceCode, fetch);
  const token = readCredentials(f.credentials).feishu.user;
  assert.equal(polls, 2);
  assert.equal(token.accessToken, 'ACCESS');
  assert.equal(token.refreshToken, '');
  assert.equal(status.credentials.user.openId, 'ou_test');
  assert.equal(status.credentials.user.refreshExpiresAt, 0);
  const source = new UserTokenSource(token, 'cli_testapp', 'SECRET');
  assert.equal(await source.accessToken(), 'ACCESS');
});

test('expired user token refreshes once and persists the new refresh token', async (t) => {
  const f = workspace(t);
  updateCredentials(
    () => ({
      feishu: {
        appSecret: 'SECRET',
        user: {
          accessToken: 'OLD',
          expiresAt: Date.now() - 1000,
          refreshToken: 'OLD_REFRESH',
          refreshExpiresAt: Date.now() + 86400000,
          scope: 'base:table:read',
          openId: 'ou_test',
        },
      },
    }),
    f.credentials,
  );
  const calls = [];
  const fetch = async (input, init) => {
    calls.push(String(input));
    const body = new URLSearchParams(String(init.body));
    assert.equal(body.get('grant_type'), 'refresh_token');
    assert.equal(body.get('refresh_token'), 'OLD_REFRESH');
    return new Response(
      JSON.stringify({
        code: 0,
        access_token: 'NEW',
        expires_in: 3600,
        refresh_token: 'NEW_REFRESH',
        refresh_token_expires_in: 7200,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const stored = [];
  const source = new UserTokenSource(
    readCredentials(f.credentials).feishu.user,
    'cli_testapp',
    'SECRET',
    (token) => {
      stored.push(token);
      updateCredentials(
        (current) => ({
          ...current,
          feishu: { ...current.feishu, user: token },
        }),
        f.credentials,
      );
    },
    fetch,
  );
  assert.equal(await source.accessToken(), 'NEW');
  assert.equal(stored[0].refreshToken, 'NEW_REFRESH');
  assert.equal(
    readCredentials(f.credentials).feishu.user.refreshToken,
    'NEW_REFRESH',
  );
  assert.equal(calls.length, 1);
});

test('configuration rejects unknown integration fields instead of silently ignoring them', (t) => {
  const f = workspace(t);
  saveIntegration(f.config, { appId: 'cli_testapp' });
  const raw = JSON.parse(readFileSync(f.config, 'utf8'));
  raw.integrations.feishu.unknown = true;
  writeFileSync(f.config, JSON.stringify(raw));
  assert.throws(() => loadConfig(f.config), /不支持字段 unknown/);
});

function driveRemote({ permission = false } = {}) {
  const calls = [];
  const fetch = async (input) => {
    const url = new URL(String(input));
    const route = url.pathname.replace('/open-apis', '');
    calls.push({ route, folder: url.searchParams.get('folder_token') });
    if (route === '/oauth/v3/token')
      return new Response(
        JSON.stringify({ code: 0, access_token: 'TOKEN', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    if (permission)
      return new Response(
        JSON.stringify({
          code: 99991672,
          msg: 'Access denied. One of the following scopes is required: [drive:drive, drive:drive:readonly]. 点击链接申请并开通任一权限即可：https://open.feishu.cn/app/cli_testapp/auth?q=drive:drive&token_type=tenant',
        }),
        { status: 400, headers: { 'Content-Type': 'application/json' } },
      );
    const success = (data) =>
      new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    if (route === '/drive/explorer/v2/root_folder/meta')
      return success({ token: 'nodROOT', id: 'nodROOT' });
    if (route === '/drive/v1/files') {
      if (url.searchParams.get('folder_token') === 'fldSub')
        return success({
          files: [{ token: 'basInner', name: '子目录里的表', type: 'bitable' }],
          has_more: false,
        });
      return success({
        files: [
          { token: 'fldSub', name: '子目录', type: 'folder' },
          { token: 'basMain', name: '任务看板', type: 'bitable' },
          { token: 'docOne', name: '说明文档', type: 'docx' },
          {
            token: 'sctShortcut',
            name: 'wiki 里的表',
            type: 'shortcut',
            shortcut_info: { target_type: 'bitable', target_token: 'basWiki' },
          },
        ],
        has_more: false,
      });
    }
    if (route === '/drive/v1/metas/batch_query')
      return success({
        metas: [
          {
            doc_token: 'fldSub',
            title: '子目录',
            url: 'https://demo.feishu.cn/drive/folder/fldSub',
          },
        ],
        failed_list: [],
      });
    throw new Error(`Unexpected API ${route}`);
  };
  return { fetch, calls };
}

test('browsing lists folders and bitables so links need not be pasted', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const remoteDrive = driveRemote();

  const root = await browse(f.config, {}, remoteDrive.fetch);
  assert.deepEqual(
    root.entries.map((entry) => [entry.kind, entry.token, entry.name]),
    [
      ['folder', 'fldSub', '子目录'],
      ['base', 'basMain', '任务看板'],
      // 快捷方式按目标 token 走，避免选中 wiki 链接后无法继续解析。
      ['base', 'basWiki', 'wiki 里的表'],
    ],
  );
  assert.equal(root.ignored, 1);
  assert.equal(root.folder.name, '我的空间');
  assert.equal(
    root.entries[0].url,
    'https://demo.feishu.cn/drive/folder/fldSub',
  );
  assert.equal(root.entries[1].url, 'https://demo.feishu.cn/base/basMain');
  assert.equal(root.permission, null);

  const sub = await browse(f.config, { folder: 'fldSub' }, remoteDrive.fetch);
  assert.equal(sub.folder.name, '子目录');
  assert.deepEqual(
    sub.entries.map((entry) => entry.token),
    ['basInner'],
  );
});

test('missing drive scope returns a grant link instead of a dead end', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const result = await browse(
    f.config,
    {},
    driveRemote({ permission: true }).fetch,
  );
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.permission.scopes, [
    'drive:drive',
    'drive:drive:readonly',
  ]);
  assert.match(result.permission.grantUrl, /cli_testapp\/auth\?q=drive:drive/);
  assert.match(result.message, /粘贴链接/);
});

function creatingRemote({ createTableError } = {}) {
  const tableBodies = [];
  const deleted = [];
  let attempts = 0;
  // 新建多维表格自带一张默认「数据表」，建表接口必须先建我们的表再删它
  let tables = [{ table_id: 'tblDefault', name: '数据表' }];
  const fields = [];
  const views = [
    { view_id: 'vewNew', view_name: '全部任务', view_type: 'grid' },
  ];
  const viewWrites = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const route = url.pathname.replace('/open-apis', '');
    const method = init.method ?? 'GET';
    const ok = (data) =>
      new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    const viewsRoute = '/bitable/v1/apps/basNew/tables/tblNew/views';
    if (route === viewsRoute) {
      if (method === 'GET') return ok({ items: views, has_more: false });
      const body = JSON.parse(init.body);
      const view = { view_id: `vew${views.length}`, ...body };
      views.push(view);
      return ok({ view });
    }
    if (
      route.startsWith(viewsRoute + '/') ||
      route.startsWith('/base/v3/bases/basNew/tables/tblNew/views/')
    ) {
      viewWrites.push({ route, method, body: JSON.parse(init.body) });
      return ok({});
    }
    if (route === '/oauth/v3/token')
      return new Response(
        JSON.stringify({ code: 0, access_token: 'TOKEN', expires_in: 3600 }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    if (route === '/drive/explorer/v2/root_folder/meta')
      return ok({ token: 'nodROOT' });
    if (route === '/drive/v1/files/create_folder') {
      const body = JSON.parse(String(init.body ?? '{}'));
      assert.equal(body.folder_token, 'nodROOT');
      assert.equal(body.name, 'TaskBar 资料');
      return ok({
        token: 'fldNew',
        url: 'https://demo.feishu.cn/drive/folder/fldNew',
      });
    }
    if (route === '/bitable/v1/apps' && method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}'));
      assert.equal(body.name, 'TaskBar 看板');
      // 没指定文件夹时不传 folder_token，让表格落在我的空间
      assert.equal(body.folder_token, undefined);
      return ok({
        app: {
          app_token: 'basNew',
          url: 'https://demo.feishu.cn/base/basNew',
        },
      });
    }
    if (route === '/bitable/v1/apps/basNew/tables' && method === 'POST') {
      const body = JSON.parse(String(init.body ?? '{}'));
      tableBodies.push(body);
      attempts += 1;
      if (createTableError && attempts === 1)
        return new Response(
          JSON.stringify({ code: createTableError, msg: 'WrongRequestBody' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      assert.equal(body.table.name, '任务');
      // 视图名必须与 fields 一起提交，单独传会被判 1254001
      assert.equal(body.table.default_view_name, '全部任务');
      assert.ok(body.table.fields.length > 1);
      fields.length = 0;
      body.table.fields.forEach((field, index) =>
        fields.push({
          field_id: `fld${index}`,
          field_name: field.field_name,
          type: field.type,
          description: field.description,
        }),
      );
      tables = [...tables, { table_id: 'tblNew', name: '任务' }];
      return ok({ table_id: 'tblNew', default_view_id: 'vewNew' });
    }
    if (route === '/bitable/v1/apps/basNew/tables' && method === 'GET')
      return ok({ items: tables, has_more: false });
    if (
      route === '/bitable/v1/apps/basNew/tables/tblNew/fields' &&
      method === 'GET'
    )
      return ok({ items: fields, has_more: false });
    if (
      route === '/bitable/v1/apps/basNew/tables/tblDefault' &&
      method === 'DELETE'
    ) {
      deleted.push('tblDefault');
      tables = tables.filter((item) => item.table_id !== 'tblDefault');
      return ok({});
    }
    throw new Error(`Unexpected API ${method} ${route}`);
  };
  return {
    fetch,
    tableBodies,
    deleted,
    tables: () => tables,
    views,
    viewWrites,
    fields,
  };
}

test('creating a folder falls back to the drive root as parent', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const remote = creatingRemote();
  const created = await createFolder(
    f.config,
    { name: 'TaskBar 资料' },
    remote.fetch,
  );
  assert.deepEqual(created, {
    token: 'fldNew',
    name: 'TaskBar 资料',
    url: 'https://demo.feishu.cn/drive/folder/fldNew',
  });
});

test('creating a base lays out our table first and removes the built-in one', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const remote = creatingRemote();
  const created = await createBase(
    f.config,
    { name: 'TaskBar 看板' },
    remote.fetch,
  );

  assert.equal(created.appToken, 'basNew');
  assert.equal(created.tableId, 'tblNew');
  assert.equal(created.url, 'https://demo.feishu.cn/base/basNew');
  assert.equal(created.created.length, fieldPlan.length);
  assert.deepEqual(created.missing, []);
  // 新建多维表格自带默认「数据表」：首列索引列删不掉，只能整张删掉
  assert.deepEqual(created.removed, ['数据表']);
  assert.deepEqual(created.residue, []);
  assert.deepEqual(created.views, {
    configured: ['全部任务', '任务状态', '资料待处理'],
    issues: [],
  });
  assert.equal(remote.views.length, 3);
  const stateId = remote.fields.find(
    (field) => field.description.text === 'display_state',
  ).field_id;
  assert.deepEqual(
    remote.viewWrites.find((call) => call.route.endsWith('/group')).body,
    { group_config: [{ field: stateId, desc: false }] },
  );
  const pending = remote.viewWrites.find((call) => call.route.endsWith('/vew2'))
    .body.property.filter_info;
  assert.equal(pending.conjunction, 'or');
  assert.equal(pending.conditions.length, 6);
  assert.ok(
    pending.conditions.every(
      (condition) => !condition.field_id.includes('backup'),
    ),
  );
  const fieldIds = mapFields(
    remote.fields.map((field) => ({
      id: field.field_id,
      name: field.field_name,
      type: field.type,
      description: field.description.text,
    })),
  ).fieldIds;
  configureFeishu(f.config, 'demo', {
    enabled: true,
    appToken: 'basNew',
    tableId: 'tblNew',
    folderToken: 'root',
    documentUrlBase: 'https://demo.feishu.cn/docx/',
    fieldIds,
  });
  await configureBoardViews(f.config, 'demo', remote.fetch);
  assert.equal(remote.views.length, 3, '重跑复用已有视图');
  assert.deepEqual(remote.deleted, ['tblDefault']);
  assert.deepEqual(
    remote.tables().map((item) => item.table_id),
    ['tblNew'],
  );

  const payload = remote.tableBodies.at(-1).table;
  // 首列是索引列，只能放文本列；否则会退回飞书默认列并永久残留
  assert.equal(payload.fields[0].field_name, '任务标题');
  assert.equal(payload.fields[0].type, 1);
  assert.equal(
    new Set(payload.fields.map((item) => item.field_name)).size,
    fieldPlan.length,
  );
  // 字段说明写规范键名，单选列带选项，发布时才能按 key 找到列。
  assert.deepEqual(
    payload.fields.map((item) => item.description.text).sort(),
    fieldPlan.map((item) => item.key).sort(),
  );
  const select = payload.fields.find((item) => item.property?.options?.length);
  assert.ok(select, '至少一个单选列带选项');
  assert.ok(select.property.options.every((option) => option.name));
});

test('a rejected field description falls back to the same table without it', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const remote = creatingRemote({ createTableError: 1254001 });
  const created = await createBase(
    f.config,
    { name: 'TaskBar 看板' },
    remote.fetch,
  );
  assert.equal(remote.tableBodies.length, 2);
  assert.ok(remote.tableBodies[0].table.fields[0].description);
  // 重试时不带说明，映射退回按约定中文名匹配，仍能全部识别
  assert.ok(
    remote.tableBodies[1].table.fields.every(
      (item) => item.description === undefined,
    ),
  );
  assert.deepEqual(created.missing, []);
  assert.equal(created.tableId, 'tblNew');
});

test('a table id from another base falls back instead of blocking inspection', async (t) => {
  const f = workspace(t);
  saveIntegration(f.config, {
    appId: 'cli_testapp',
    appSecret: 'SECRET',
    tenantDomain: 'demo.feishu.cn',
  });
  const single = remote();
  const result = await inspect(
    f.config,
    {
      base: 'https://demo.feishu.cn/base/baseToken',
      folder: 'https://demo.feishu.cn/drive/folder/folderToken',
      tableId: 'tblVGUlo5P76ngSb',
    },
    single.fetch,
  );
  assert.equal(result.table.id, 'tblTask');
  assert.match(result.issues.join('\n'), /tblVGUlo5P76ngSb/);

  // 多张表时无法猜测，报错要列出可选表，而不是只说"没有数据表"
  const multiple = remote({
    tables: [
      { table_id: 'tblTask', name: '任务' },
      { table_id: 'tblOther', name: '备注' },
    ],
  });
  await assert.rejects(
    inspect(
      f.config,
      {
        base: 'https://demo.feishu.cn/base/baseToken',
        folder: 'https://demo.feishu.cn/drive/folder/folderToken',
        tableId: 'tblVGUlo5P76ngSb',
      },
      multiple.fetch,
    ),
    /任务（tblTask）.*备注（tblOther）/,
  );
  // 链接里的 table 参数优先于旧表单值
  const linked = remote({
    tables: [
      { table_id: 'tblTask', name: '任务' },
      { table_id: 'tblOther', name: '备注' },
    ],
  });
  const byLink = await inspect(
    f.config,
    {
      base: 'https://demo.feishu.cn/base/baseToken?table=tblOther',
      folder: 'https://demo.feishu.cn/drive/folder/folderToken',
      tableId: 'tblVGUlo5P76ngSb',
    },
    linked.fetch,
  );
  assert.equal(byLink.table.id, 'tblOther');
});
