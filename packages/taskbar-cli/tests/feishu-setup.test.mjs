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

import { loadConfig } from '../dist/config.js';
import { readCredentials, updateCredentials } from '../dist/credentials.js';
import {
  documentUrlBase,
  parseFeishuInput,
} from '../dist/adapters/feishu/links.js';
import { mapFields } from '../dist/adapters/feishu/setup.js';
import { fieldPlan, fieldTypes } from '../dist/adapters/feishu/config.js';
import { UserTokenSource } from '../dist/adapters/feishu/auth.js';
import {
  apply,
  browse,
  createBase,
  createFolder,
  destinationView,
  inspect,
  integrationView,
  saveIntegration,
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
    if (route === '/bitable/v1/apps/baseToken/tables/tblTask/fields') {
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

function creatingRemote() {
  const fieldBodies = [];
  const fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    const route = url.pathname.replace('/open-apis', '');
    const method = init.method ?? 'GET';
    const ok = (data) =>
      new Response(JSON.stringify({ code: 0, data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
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
      assert.equal(body.table.name, '任务');
      return ok({ table_id: 'tblNew' });
    }
    if (
      route === '/bitable/v1/apps/basNew/tables/tblNew/fields' &&
      method === 'POST'
    ) {
      const body = JSON.parse(String(init.body ?? '{}'));
      fieldBodies.push(body);
      return ok({ field: { field_id: `fld${fieldBodies.length}` } });
    }
    if (
      route === '/bitable/v1/apps/basNew/tables/tblNew/fields' &&
      method === 'GET'
    )
      return ok({
        items: fieldBodies.map((body, index) => ({
          field_id: `fld${index}`,
          field_name: body.field_name,
          type: body.type,
          description: body.description,
        })),
        has_more: false,
      });
    throw new Error(`Unexpected API ${method} ${route}`);
  };
  return { fetch, fieldBodies };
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

test('creating a base writes every managed field with canonical keys', async (t) => {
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

  // 字段说明写规范键名，单选列带选项，发布时才能按 key 找到列。
  assert.deepEqual(
    remote.fieldBodies.map((body) => body.description.text),
    fieldPlan.map((item) => item.key),
  );
  const select = remote.fieldBodies.find(
    (body) => body.property?.options?.length,
  );
  assert.ok(select, '至少一个单选列带选项');
  assert.ok(select.property.options.every((option) => option.name));
});
