import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
  renameSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { Store } from '../dist/store.js';
import { loadConfig, registerModule } from '../dist/config.js';
import { TaskApplication } from '../dist/application/tasks.js';
import {
  SyncService,
  syncStatus,
  syncProgress,
} from '../dist/application/sync.js';
import { acquireSync, SyncBusyError } from '../dist/application/sync-lock.js';
import { saveFeishuSettings, checkFeishu } from '../dist/application/feishu.js';
import { saveIntegration } from '../dist/application/feishu-setup.js';
import { FeishuClient } from '../dist/adapters/feishu/client.js';
import { FeishuPublisher } from '../dist/adapters/feishu/publish.js';
import { fieldTypes, fieldPlan } from '../dist/adapters/feishu/config.js';
import { adaptMarkdown } from '../dist/adapters/feishu/documents.js';
import { collectMaterials } from '../dist/materials.js';
import { discover } from '../dist/packages.js';

const settings = () => ({
  enabled: true,
  appToken: 'base',
  tableId: 'table',
  folderToken: 'root',
  documentUrlBase: 'https://demo.feishu.cn/docx/',
  identity: {
    type: 'app',
    appIdEnv: 'TB_TEST_APP',
    appSecretEnv: 'TB_TEST_SECRET',
  },
  fieldIds: Object.fromEntries(
    Object.keys(fieldTypes).map((key) => [key, `fld_${key}`]),
  ),
});

// 2026-11-16 之后保存的目的地不再带旧 identity 字段：凭据只存在于全局配置、
// 默认环境变量或本机凭据文件。
function withoutLegacyIdentity(f) {
  const destination = settings();
  delete destination.identity;
  saveFeishuSettings(f.config, 'demo', destination);
}

function withEnv(t, name, value) {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
}

function fakeFeishu() {
  let serial = 0;
  const next = (prefix) => `${prefix}${++serial}`;
  const calls = [];
  const records = [];
  const files = new Map([
    [
      'root',
      {
        token: 'root',
        type: 'folder',
        name: 'Root',
        parent_token: '',
        url: 'https://demo.feishu.cn/drive/folder/root',
      },
    ],
  ]);
  const documents = new Map();
  const requests = new Map();
  const boards = new Map();
  // 单选列的选项与真实建表一致（来自 fieldPlan），避免测试里的词表比线上宽松。
  const planOptions = new Map(fieldPlan.map((item) => [item.key, item.select]));
  const fields = Object.entries(fieldTypes).map(([name, type]) => ({
    field_id: `fld_${name}`,
    field_name: `列_${name}`,
    type,
    property: {
      options: (planOptions.get(name) ?? ['未覆盖']).map((name) => ({
        name,
      })),
    },
  }));
  const controls = {
    fileMetadataFail: false,
    fileTimeout: false,
    imageFail: false,
    finalFail: false,
    createTimeout: false,
    docTimeout: false,
    duplicate: false,
    renameField: false,
    authFail: false,
    insertTimeout: false,
    mermaidFail: false,
    recordsDenied: false,
    searchFail: false,
  };
  const success = (data) => Response.json({ code: 0, data });
  const error = (code, msg = 'permission denied', status = 400) =>
    Response.json({ code, msg }, { status });
  const text = (node) => node.value ?? node.children?.map(text).join('') ?? '';
  const fetch = async (url, init = {}) => {
    url = new URL(url);
    const method = init.method ?? 'GET';
    const body =
      init.body instanceof FormData
        ? init.body
        : init.body instanceof URLSearchParams
          ? Object.fromEntries(init.body)
          : init.body
            ? JSON.parse(init.body)
            : {};
    const p = url.pathname.replace('/open-apis', '');
    calls.push({ p, method, body });
    if (url.hostname === 'accounts.feishu.cn') {
      if (controls.authFail)
        return Response.json(
          { code: 20002, error_description: 'SECRET should not leak' },
          { status: 400 },
        );
      assert.equal(body.grant_type, 'client_credentials');
      assert.equal(body.client_secret, 'SECRET');
      return Response.json({
        code: 0,
        access_token: 'TOKEN',
        expires_in: 3600,
      });
    }
    assert.equal(init.headers.Authorization, 'Bearer TOKEN');
    if (p.endsWith('/fields')) {
      if (controls.renameField)
        fields.find((f) => f.field_id === 'fld_title').field_name = '改名标题';
      return success({
        items: url.searchParams.has('page_token')
          ? fields.slice(8)
          : fields.slice(0, 8),
        has_more: !url.searchParams.has('page_token'),
        page_token: 'fields2',
      });
    }
    if (p.endsWith('/records/search')) {
      if (controls.searchFail) return error(1254302, 'record search failed');
      const matching = records.filter((record) =>
        body.filter.conditions.every(
          (c) => record.fields[c.field_name] === c.value[0],
        ),
      );
      if (controls.duplicate && matching.length)
        return success({
          items: url.searchParams.has('page_token')
            ? [{ ...matching[0], record_id: 'duplicate' }]
            : matching,
          has_more: !url.searchParams.has('page_token'),
          page_token: 'records2',
        });
      return success({ items: matching, has_more: false });
    }
    if (p.endsWith('/records') && method === 'GET') {
      if (controls.recordsDenied)
        return error(
          99991679,
          'Unauthorized. You do not have permission to perform the requested operation on the resource. required one of these privileges under the user identity: [bitable:app, bitable:app:readonly, base:record:retrieve]',
        );
      return success({ items: records.slice(0, 1), has_more: false });
    }
    if (p.endsWith('/records/batch_create')) {
      const key = url.searchParams.get('client_token');
      if (requests.has(key)) return success(requests.get(key));
      const created = body.records.map((record) => ({
        ...record,
        record_id: next('rec'),
      }));
      records.push(...created);
      const result = { records: structuredClone(created) };
      requests.set(key, result);
      if (controls.createTimeout) {
        controls.createTimeout = false;
        throw new Error('lost response');
      }
      return success(result);
    }
    if (p.endsWith('/records/batch_update')) {
      if (controls.finalFail && body.records[0].fields['列_last_sync_at'])
        return error(1254302);
      for (const record of body.records)
        Object.assign(
          records.find((row) => row.record_id === record.record_id).fields,
          record.fields,
        );
      return success({ records: body.records });
    }
    if (
      p === '/drive/v1/metas/batch_query' &&
      controls.fileMetadataFail &&
      body.request_docs[0].doc_type === 'file'
    ) {
      controls.fileMetadataFail = false;
      return success({ failed_list: body.request_docs });
    }
    if (p === '/drive/v1/metas/batch_query')
      return success({
        metas: body.request_docs.map(({ doc_token }) => ({
          doc_token,
          url: files.get(doc_token)?.url,
        })),
        failed_list: [],
      });
    if (p === '/drive/v1/files' && method === 'GET')
      return success({
        files: [...files.values()].filter(
          (file) => file.parent_token === url.searchParams.get('folder_token'),
        ),
        has_more: false,
      });
    if (p === '/drive/v1/files/create_folder') {
      const token = next('folder');
      const url = `https://demo.feishu.cn/drive/folder/${token}`;
      files.set(token, {
        token,
        name: body.name,
        parent_token: body.folder_token,
        type: 'folder',
        url,
      });
      return success({ token, url });
    }
    if (p.endsWith('/move')) {
      files.get(p.split('/').at(-2)).parent_token = body.folder_token;
      return success({ task_id: 'move' });
    }
    if (p === '/drive/v1/files/task_check')
      return success({ status: 'success' });
    if (p.startsWith('/drive/v1/files/') && method === 'PATCH') {
      files.get(p.split('/').at(-1)).name = body.new_title;
      return success({});
    }
    if (p === '/drive/v1/files/upload_all') {
      assert.ok(body instanceof FormData);
      const token = body.get('file_token') ?? next('file');
      files.set(token, {
        token,
        name: body.get('file_name'),
        parent_token: body.get('parent_node'),
        type: 'file',
        url: `https://demo.feishu.cn/file/${token}`,
        bytes: new Uint8Array(await body.get('file').arrayBuffer()),
      });
      if (controls.fileTimeout) {
        controls.fileTimeout = false;
        throw new Error('upload response lost');
      }
      return success({ file_token: token });
    }
    if (p === '/docx/v1/documents') {
      const id = next('doc');
      files.set(id, {
        token: id,
        name: body.title,
        parent_token: body.folder_token,
        type: 'docx',
        url: `https://demo.feishu.cn/docx/${id}`,
      });
      documents.set(id, {
        revision: 1,
        blocks: [{ block_id: id, block_type: 1, children: [] }],
      });
      if (controls.docTimeout) {
        controls.docTimeout = false;
        throw new Error('document created but response lost');
      }
      return success({ document: { document_id: id } });
    }
    if (p === '/docx/v1/documents/blocks/convert') {
      const blocks = fromMarkdown(body.content).children.map((node) => ({
        block_id: next('temp'),
        block_type: node.type === 'code' ? 14 : 2,
        [node.type === 'code' ? 'code' : 'text']: {
          elements: [{ text_run: { content: text(node) } }],
        },
      }));
      return success({
        first_level_block_ids: blocks.map((block) => block.block_id),
        blocks,
      });
    }
    const match = /^\/docx\/v1\/documents\/([^/]+)(.*)$/.exec(p);
    if (match) {
      const [, id, rest] = match;
      const doc = documents.get(id);
      if (!doc) return error(1770002);
      if (!rest)
        return success({
          document: { document_id: id, revision_id: doc.revision },
        });
      if (rest === '/blocks')
        return success({ items: doc.blocks, has_more: false });
      if (rest.endsWith('/descendant')) {
        const key = url.searchParams.get('client_token');
        if (requests.has(key)) return success(requests.get(key));
        const relations = body.descendants.map((block) => ({
          temporary_block_id: block.block_id,
          block_id: next('block'),
        }));
        const mapping = new Map(
          relations.map((row) => [row.temporary_block_id, row.block_id]),
        );
        const created = body.descendants.map((block) => ({
          ...block,
          block_id: mapping.get(block.block_id),
          ...(block.children
            ? { children: block.children.map((id) => mapping.get(id)) }
            : {}),
          ...(block.block_type === 43
            ? { board: { token: next('board') } }
            : {}),
        }));
        doc.blocks.push(...created);
        doc.blocks[0].children.push(
          ...body.children_id.map((id) => mapping.get(id)),
        );
        doc.revision++;
        const response = {
          block_id_relations: relations,
          children: created,
          document_revision_id: doc.revision,
        };
        requests.set(key, response);
        if (controls.insertTimeout) throw new Error('lost insert response');
        return success(response);
      }
      if (rest.endsWith('/children/batch_delete')) {
        assert.equal(
          Number(url.searchParams.get('document_revision_id')),
          doc.revision,
        );
        const removed = doc.blocks[0].children.splice(
          body.start_index,
          body.end_index - body.start_index,
        );
        doc.blocks = doc.blocks.filter(
          (block) => !removed.includes(block.block_id),
        );
        doc.revision++;
        return success({});
      }
      const block = doc.blocks.find(
        (block) => block.block_id === rest.split('/').at(-1),
      );
      if (!block) return error(1770002);
      if (method === 'PATCH') {
        block.image = { token: body.replace_image.token };
        doc.revision++;
      }
      return success({ block });
    }
    if (p === '/drive/v1/medias/upload_all') {
      if (controls.imageFail) return error(1061004);
      assert.equal(body.get('parent_type'), 'docx_image');
      assert.ok(JSON.parse(body.get('extra')).drive_route_token);
      return success({ file_token: next('media') });
    }
    if (p.endsWith('/nodes/plantuml')) {
      if (controls.mermaidFail) return error(2890002, 'invalid mermaid');
      assert.equal(body.syntax_type, 2);
      assert.equal(body.style_type, 1);
      boards.set(p.split('/')[4], [{ id: 'node' }]);
      return success({ node_id: 'node' });
    }
    if (p.startsWith('/board/') && p.endsWith('/nodes'))
      return success({
        nodes: boards.get(p.split('/')[4]) ?? [],
        has_more: false,
      });
    throw new Error(`Unexpected API ${method} ${p}`);
  };
  return { fetch, calls, controls, records, files, documents, fields };
}

async function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-feishu-'));
  const root = path.join(directory, 'project');
  mkdirSync(root);
  const config = path.join(directory, 'config.json');
  const state = path.join(directory, 'state.sqlite');
  writeFileSync(
    config,
    JSON.stringify({
      statePath: state,
      projects: [{ id: 'demo', root, docsRoot: 'docs' }],
    }),
  );
  function file(relative, content) {
    const absolute = path.join(root, relative);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, content);
  }
  const taskPath = 'docs/work/active/task';
  file(
    `${taskPath}/README.md`,
    '---\ntask_id: T-1\nstate: active\npriority: P1\n---\n# Title\n\n[Plan](plan.md)\n\n![Picture](image.png)\n\n```mermaid\nflowchart LR\n A --> B\n```\n',
  );
  file(`${taskPath}/plan.md`, '# Plan\n\n[README](README.md)\n');
  file(`${taskPath}/image.png`, Buffer.from([1, 2, 3, 4]));
  file(`${taskPath}/附件.bin`, Buffer.from([0, 255, 2]));
  const oldApp = process.env.TB_TEST_APP,
    oldSecret = process.env.TB_TEST_SECRET;
  const oldCredentials = process.env.TASKBAR_CREDENTIALS;
  process.env.TB_TEST_APP = 'APP';
  process.env.TB_TEST_SECRET = 'SECRET';
  // 凭据文件必须隔离，否则本机真实 Secret 会污染断言。
  process.env.TASKBAR_CREDENTIALS = path.join(directory, 'credentials.json');
  t.after(() => {
    if (oldApp === undefined) delete process.env.TB_TEST_APP;
    else process.env.TB_TEST_APP = oldApp;
    if (oldSecret === undefined) delete process.env.TB_TEST_SECRET;
    else process.env.TB_TEST_SECRET = oldSecret;
    if (oldCredentials === undefined) delete process.env.TASKBAR_CREDENTIALS;
    else process.env.TASKBAR_CREDENTIALS = oldCredentials;
    rmSync(directory, { recursive: true, force: true });
  });
  saveFeishuSettings(config, 'demo', settings());
  const remote = fakeFeishu();
  async function publish() {
    const project = loadConfig(config).projects[0];
    const store = await Store.open(state, false);
    try {
      const task = discover(project, store).tasks[0];
      store.save([task]);
      const publisher = new FeishuPublisher(
        new FeishuClient(
          project.destinations.feishu,
          remote.fetch,
          async () => {},
        ),
        store,
      );
      await publisher.initialize();
      return await publisher.publish(
        project,
        task,
        collectMaterials(project, task),
      );
    } finally {
      store.close();
    }
  }
  return { directory, root, config, state, taskPath, file, remote, publish };
}

test('publishes each file with native Mermaid and image, preserves bytes, identity and manual columns across reruns and archive', async (t) => {
  const f = await fixture(t);
  const original = readFileSync(path.join(f.root, f.taskPath, 'README.md'));
  let result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.equal(result.files.length, 4);
  assert.equal(f.remote.records.length, 1);
  assert.equal(f.remote.documents.size, 2);
  const tokens = [...f.remote.files.keys()];
  const docs = [...f.remote.documents.keys()];
  f.remote.records[0].fields.manual_notes = 'Keep me';
  f.remote.controls.renameField = true;
  f.file(
    `${f.taskPath}/README.md`,
    original
      .toString()
      .replace('priority: P1', 'priority: null')
      .replace('# Title', '# New title'),
  );
  mkdirSync(path.join(f.root, 'docs/work/archive'), { recursive: true });
  renameSync(
    path.join(f.root, f.taskPath),
    path.join(f.root, 'docs/work/archive/renamed'),
  );
  result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.deepEqual([...f.remote.documents.keys()], docs);
  assert.equal(f.remote.records.length, 1);
  assert.equal(f.remote.records[0].fields.manual_notes, 'Keep me');
  assert.equal(f.remote.records[0].fields['列_priority'], null);
  assert.equal(f.remote.records[0].fields['改名标题'], 'New title');
  for (const token of tokens) assert.ok(f.remote.files.has(token));
  assert.equal(
    [...f.remote.files.values()].filter((file) => file.name === '附件.bin')
      .length,
    1,
  );
  for (const doc of f.remote.documents.values())
    assert.equal(
      doc.blocks.filter((block) => JSON.stringify(block).includes('TaskBar '))
        .length,
      2,
    );
  assert.ok(f.remote.calls.some((call) => call.p.endsWith('/nodes/plantuml')));
  assert.match(
    readFileSync(
      path.join(f.root, 'docs/work/archive/renamed/README.md'),
      'utf8',
    ),
    /!\[Picture\]\(image.png\)/,
  );
});

test('lost create responses recover original records and documents; duplicate identity across pages prevents writes', async (t) => {
  const f = await fixture(t);
  f.remote.controls.createTimeout = true;
  f.remote.controls.docTimeout = true;
  const first = await f.publish();
  assert.equal(first.status, 'partial');
  const count = f.remote.documents.size;
  const second = await f.publish();
  assert.equal(second.status, 'success', second.message);
  assert.equal(f.remote.records.length, 1);
  assert.equal(f.remote.documents.size, count);
  f.remote.controls.duplicate = true;
  const writes = f.remote.calls.filter(
    (call) => call.method !== 'GET' && !call.p.endsWith('/search'),
  ).length;
  const duplicate = await f.publish();
  assert.equal(duplicate.status, 'failed');
  assert.match(duplicate.message, /重复/);
  assert.equal(
    f.remote.calls.filter(
      (call) =>
        call.method !== 'GET' &&
        !call.p.endsWith('/search') &&
        !call.p.endsWith('/token'),
    ).length,
    writes - 2,
  );
});

test('image and final status failures remain partial, preserve old readable blocks and last full success', async (t) => {
  const f = await fixture(t);
  const success = await f.publish();
  assert.equal(success.status, 'success', success.message);
  const oldBlocks = [
    ...f.remote.documents.values(),
  ][0].blocks[0].children.slice();
  f.remote.controls.imageFail = true;
  const partial = await f.publish();
  assert.equal(partial.status, 'partial');
  // 正文内嵌图片属于正文可读性，不再占用附件分项。
  assert.equal(partial.parts.body, 'partial');
  assert.equal(partial.parts.attachments, 'success');
  assert.equal(partial.lastSuccessAt, success.lastSuccessAt);
  for (const id of oldBlocks)
    assert.ok(
      [...f.remote.documents.values()][0].blocks.some(
        (block) => block.block_id === id,
      ),
    );
  f.remote.controls.imageFail = false;
  f.remote.controls.finalFail = true;
  const failedStatus = await f.publish();
  assert.equal(failedStatus.status, 'partial');
  assert.equal(failedStatus.parts.fields, 'failed');
  assert.equal(failedStatus.parts.body, 'success');
  assert.equal(failedStatus.lastSuccessAt, success.lastSuccessAt);
  f.remote.controls.finalFail = false;
  assert.equal((await f.publish()).status, 'success');
});

test('board state column receives the Chinese label instead of the machine state', async (t) => {
  const f = await fixture(t);
  const result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  // 单选列是给人看的，写机器状态会被飞书当成新选项（或直接报缺少选项）。
  assert.equal(f.remote.records[0].fields['列_display_state'], '进行中');
  assert.equal(f.remote.records[0].fields['列_state'], 'active');
});

test('access check surfaces a missing record-read scope before the first submit', async (t) => {
  const f = await fixture(t);
  f.remote.controls.recordsDenied = true;
  const checked = await checkFeishu(f.config, 'demo', f.remote.fetch);
  assert.equal(checked.diagnostic.ok, false);
  assert.match(checked.diagnostic.message, /base:record:retrieve/);
  f.remote.controls.recordsDenied = false;
  const passed = await checkFeishu(f.config, 'demo', f.remote.fetch);
  assert.equal(passed.diagnostic.ok, true, passed.diagnostic.message);
});

test('configuration preserves project fields, preview stays offline and checks perform no remote mutations', async (t) => {
  const f = await fixture(t);
  registerModule({
    directory: 'work',
    name: 'Work',
    projectId: 'demo',
    config: f.config,
  });
  assert.equal(
    loadConfig(f.config).projects[0].destinations.feishu.appToken,
    'base',
  );
  const preview = await new TaskApplication(f.config).preview();
  assert.equal(preview.plans[0].destinations.feishu.status, 'pending');
  assert.equal(f.remote.calls.length, 0);
  const checked = await checkFeishu(f.config, 'demo', f.remote.fetch);
  assert.equal(checked.diagnostic.ok, true, checked.diagnostic.message);
  assert.equal(f.remote.records.length, 0);
  assert.equal(f.remote.documents.size, 0);
  assert.ok(
    f.remote.calls.every(
      (call) =>
        call.method === 'GET' ||
        call.p === '/oauth/v3/token' ||
        call.p === '/drive/v1/metas/batch_query',
    ),
  );
  const output = JSON.stringify(checked);
  assert.ok(!output.includes('"SECRET"'));
  assert.ok(!output.includes('"TOKEN"'));
  const before = readFileSync(f.config);
  assert.throws(() =>
    saveFeishuSettings(f.config, 'demo', {
      ...settings(),
      appSecret: 'SECRET',
    }),
  );
  assert.deepEqual(readFileSync(f.config), before);
});

test('same state file excludes concurrent CLI/Web work, independent Git unconfigured status is retained', async (t) => {
  const f = await fixture(t);
  const release = acquireSync(f.state);
  try {
    assert.throws(
      () => new SyncService(f.config, f.remote.fetch).start(),
      SyncBusyError,
    );
    assert.throws(
      () => saveFeishuSettings(f.config, 'demo', settings()),
      SyncBusyError,
    );
    assert.equal((await syncStatus(f.config)).running, true);
  } finally {
    release();
  }
  // Missing credentials must affect only this destination and never touch source material.
  delete process.env.TB_TEST_SECRET;
  const result = await new SyncService(f.config, f.remote.fetch).start({
    projectId: 'demo',
  }).completion;
  assert.equal(result.ok, false);
  assert.equal(
    result.results.find((row) => row.destination === 'git').status,
    'not_configured',
  );
  assert.equal(
    result.results.find((row) => row.destination === 'feishu').status,
    'failed',
  );
  assert.equal((await syncStatus(f.config)).running, false);
});

test('status aggregates mixed task results, honors selection and settles interrupted task details', async (t) => {
  const f = await fixture(t);
  f.file(
    'docs/other/archive/old/README.md',
    '---\ntask_id: T-2\nstate: archived\n---\n# Old',
  );
  const store = await Store.open(f.state, false);
  const row = (taskId, status, second) => ({
    projectId: 'demo',
    taskId,
    destination: 'feishu',
    status,
    lastAttemptAt: `2026-11-23T10:00:0${second}Z`,
    lastSuccessAt: status === 'success' ? '2026-11-23T10:00:00Z' : null,
    version: null,
    url: 'https://example.invalid',
    message: status,
    parts: { fields: status, body: status, attachments: status },
    files: [],
  });
  store.saveResult(row('T-1', 'failed', 0));
  store.saveResult(row('T-2', 'success', 1));
  store.close();
  const mixed = await syncStatus(f.config, { projectId: 'demo' });
  const summary = mixed.destinations.find(
    (item) => item.destination === 'feishu',
  );
  assert.equal(summary.status, 'partial');
  assert.equal(summary.lastSuccessAt, null);
  assert.equal(summary.url, null);
  assert.match(summary.message, /成功 1，失败 1/);
  const archived = await syncStatus(f.config, {
    projectId: 'demo',
    module: 'other',
    area: 'archive',
    state: 'archived',
  });
  assert.deepEqual(
    archived.results.map((item) => item.taskId),
    ['T-2'],
  );
  assert.equal(
    archived.destinations.find((item) => item.destination === 'feishu').status,
    'success',
  );
  assert.equal(
    (
      await syncStatus(f.config, {
        projectId: 'demo',
        module: 'work',
        area: 'archive',
      })
    ).results.length,
    0,
  );
  const changed = await Store.open(f.state, false);
  changed.saveResult(row('T-1', 'running', 2));
  changed.close();
  const detail = await new TaskApplication(f.config).detail('demo', 'T-1');
  assert.equal(
    detail.destinations.find((item) => item.destination === 'feishu').status,
    'partial',
  );
});

test('publishing reports one start and one terminal event per file in each phase', async (t) => {
  const f = await fixture(t);
  const project = loadConfig(f.config).projects[0];
  const store = await Store.open(f.state, false);
  try {
    const task = discover(project, store).tasks[0];
    store.save([task]);
    const publisher = new FeishuPublisher(
      new FeishuClient(
        project.destinations.feishu,
        f.remote.fetch,
        async () => {},
      ),
      store,
    );
    await publisher.initialize();
    const events = [];
    await publisher.publish(project, task, collectMaterials(project, task), {
      onFiles: (event) => events.push(event),
    });
    const inPhase = (phase, status) =>
      events
        .filter((event) => event.phase === phase && event.status === status)
        .map((event) => event.file);
    // 上传阶段：每个文件先 start 后终态，且顺序一致，进度不会回跳。
    const prepareStart = inPhase('prepare', 'start');
    const prepareEnd = events
      .filter((event) => event.phase === 'prepare' && event.status !== 'start')
      .map((event) => event.file);
    assert.equal(prepareStart.length, 4);
    assert.deepEqual(prepareStart, prepareEnd);
    assert.deepEqual(inPhase('prepare', 'failed'), []);
    // 字节数取自磁盘，进度面板据此显示文件大小而不是猜测。
    assert.ok(events.every((event) => event.bytes > 0));
    // 正文阶段只覆盖需要写文档的 Markdown，附件不重复上报。
    const bodyStart = inPhase('body', 'start');
    assert.ok(bodyStart.length >= 1);
    assert.ok(bodyStart.every((file) => file.endsWith('.md')));
    assert.deepEqual(bodyStart, inPhase('body', 'success'));
  } finally {
    store.close();
  }
});

test('sync persists a queryable run snapshot with per-file outcome', async (t) => {
  const f = await fixture(t);
  const result = await new SyncService(f.config, f.remote.fetch).start({
    projectId: 'demo',
  }).completion;
  assert.equal(result.ok, true, JSON.stringify(result.errors));
  const { run } = await syncProgress(f.config);
  assert.ok(run);
  assert.equal(run.status, 'success');
  assert.equal(run.phase, 'done');
  assert.equal(run.scope.projectId, 'demo');
  assert.equal(run.scope.taskId, null);
  assert.equal(run.counts.tasks, 1);
  assert.equal(run.counts.done, 1);
  const [task] = run.tasks;
  assert.equal(task.status, 'success');
  assert.equal(task.phase, 'done');
  assert.equal(task.currentFile, null);
  // 文件清单来自材料清单，结束时每项都必须是终态，不能残留「上传中」。
  assert.equal(run.counts.files, 4);
  assert.equal(run.counts.filesDone, 4);
  assert.ok(task.files.every((file) => file.status === 'success'));
  assert.ok(task.files.every((file) => file.bytes > 0));
});

test('sync resolves the App ID from global integration settings, not only the environment', async (t) => {
  const f = await fixture(t);
  // 模拟「全局配置」页保存 appId 的真实形态：项目目的地只留环境变量名，
  // appId 只在 integrations.feishu 里，且对应环境变量未设置。
  const config = JSON.parse(readFileSync(f.config, 'utf8'));
  config.projects[0].destinations.feishu.identity = {
    type: 'app',
    appSecretEnv: 'TB_TEST_SECRET',
  };
  config.integrations = {
    feishu: { appId: 'cli_global', identity: 'app' },
  };
  writeFileSync(f.config, JSON.stringify(config));
  delete process.env.TB_TEST_APP;
  const result = await new SyncService(f.config, f.remote.fetch).start({
    projectId: 'demo',
  }).completion;
  const feishu = result.results.find((row) => row.destination === 'feishu');
  assert.doesNotMatch(feishu.message, /App ID/);
  assert.equal(feishu.status, 'success', feishu.message);
  assert.ok(f.remote.calls.some((call) => call.p === '/oauth/v3/token'));
});

test('token calls are shared, errors redact credentials, and changed destination cannot reuse existing objects', async (t) => {
  const f = await fixture(t);
  const client = new FeishuClient(settings(), f.remote.fetch, async () => {});
  await Promise.all([client.accessToken(), client.accessToken()]);
  assert.equal(
    f.remote.calls.filter((call) => call.p === '/oauth/v3/token').length,
    1,
  );
  f.remote.controls.authFail = true;
  await assert.rejects(
    new FeishuClient(settings(), f.remote.fetch).accessToken(),
    (error) => !error.message.includes('SECRET'),
  );
  f.remote.controls.authFail = false;
  assert.equal((await f.publish()).status, 'success');
  saveFeishuSettings(f.config, 'demo', { ...settings(), tableId: 'other' });
  const result = await f.publish();
  assert.equal(result.status, 'failed');
  assert.match(result.message, /重新接入/);
  assert.equal(f.remote.records.length, 1);
});

test('Markdown preserves code, rewrites only selected references and degrades unresolved anchors to notes', () => {
  const result = adaptMarkdown(
    '[P](plan.md)\n\n![I](image.png)\n\n```mermaid\nA-->B\n```\n\n[H](#title)\n',
    'docs/README.md',
    new Map([['docs/plan.md', 'https://demo.feishu.cn/docx/plan']]),
  );
  assert.match(result.markdown, /https:\/\/demo.feishu.cn\/docx\/plan/);
  assert.match(result.markdown, /A-->B/);
  assert.equal(result.assets.size, 2);
  assert.equal(result.issues.length, 0);
  assert.equal(result.notes.length, 1);
  assert.doesNotMatch(result.markdown, /\]\(#title\)/);
});

test('nested link wrapping an image keeps one readable placeholder and rewrites both targets', () => {
  const result = adaptMarkdown(
    '[![preview](image.png)](plan.md)\n',
    'docs/README.md',
    new Map([['docs/plan.md', 'https://demo.feishu.cn/docx/plan']]),
  );
  const [marker] = [...result.assets.keys()];
  assert.equal(result.assets.size, 1);
  assert.equal(result.assets.get(marker).source, 'image.png');
  // 占位符必须是完整段落，外层链接不能按旧偏移把它截断。
  assert.ok(result.markdown.split('\n\n').includes(marker), result.markdown);
  assert.match(
    result.markdown,
    /\[preview\]\(https:\/\/demo\.feishu\.cn\/docx\/plan\)/,
  );
  assert.doesNotMatch(result.markdown, /image\.png/);
});

test('image wrapped in a web link keeps its placeholder and the original target', () => {
  const result = adaptMarkdown(
    '[![preview](image.png)](https://example.com/page)\n',
    'docs/README.md',
    new Map(),
  );
  const [marker] = [...result.assets.keys()];
  assert.ok(result.markdown.split('\n\n').includes(marker), result.markdown);
  assert.match(result.markdown, /\[preview\]\(https:\/\/example\.com\/page\)/);
});

test('image references with query strings and fragments publish the selected file', async (t) => {
  const f = await fixture(t);
  f.file(
    `${f.taskPath}/diagram.svg`,
    '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  );
  f.file(
    `${f.taskPath}/README.md`,
    '---\ntask_id: T-1\nstate: active\n---\n# Title\n\n![图片](image.png?v=1)\n\n![图](diagram.svg#view)\n',
  );
  const result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.equal(result.parts.body, 'success');
  // 查询串和片段不是文件名的一部分，已选入的图片必须能嵌入正文。
  assert.deepEqual(
    f.remote.calls
      .filter((call) => call.p === '/drive/v1/medias/upload_all')
      .map((call) => call.body.get('file_name'))
      .sort(),
    ['diagram.svg', 'image.png'],
  );
});

test('absolute in-project image paths resolve to the selected material', async (t) => {
  const f = await fixture(t);
  // 材料清单保存的是相对项目根目录的写法，绝对引用必须归一到同一目标才能命中。
  const absolute = encodeURI(
    `${f.root.replaceAll('\\', '/')}/${f.taskPath}/image.png`,
  );
  f.file(
    `${f.taskPath}/README.md`,
    `---\ntask_id: T-1\nstate: active\n---\n# Title\n\n![绝对路径](${absolute})\n`,
  );
  const result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.equal(result.parts.body, 'success');
  assert.deepEqual(
    f.remote.calls
      .filter((call) => call.p === '/drive/v1/medias/upload_all')
      .map((call) => call.body.get('file_name')),
    ['image.png'],
  );
});

test('dry-run preview resolves credentials from the global integration config', async (t) => {
  const f = await fixture(t);
  // 目的地不含旧 identity：App Secret 只落在全局配置页写入的本机凭据文件。
  withoutLegacyIdentity(f);
  withEnv(t, 'TASKBAR_FEISHU_APP_ID', undefined);
  withEnv(t, 'TASKBAR_FEISHU_APP_SECRET', undefined);
  saveIntegration(f.config, { appId: 'cli_global', appSecret: 'SECRET' });
  const preview = await new TaskApplication(f.config).preview({
    projectId: 'demo',
  });
  const message = preview.plans[0].destinations.feishu.message;
  assert.doesNotMatch(message, /缺少运行凭据/);
  assert.match(message, /将发布/);
});

test('dry-run preview resolves credentials from the default environment variables', async (t) => {
  const f = await fixture(t);
  withoutLegacyIdentity(f);
  withEnv(t, 'TASKBAR_FEISHU_APP_ID', 'cli_env');
  withEnv(t, 'TASKBAR_FEISHU_APP_SECRET', 'SECRET');
  const preview = await new TaskApplication(f.config).preview({
    projectId: 'demo',
  });
  const message = preview.plans[0].destinations.feishu.message;
  assert.doesNotMatch(message, /缺少运行凭据/);
  assert.match(message, /将发布/);
});

test('dry-run preview still reports missing credentials when nothing is configured', async (t) => {
  const f = await fixture(t);
  withoutLegacyIdentity(f);
  withEnv(t, 'TASKBAR_FEISHU_APP_ID', undefined);
  withEnv(t, 'TASKBAR_FEISHU_APP_SECRET', undefined);
  const preview = await new TaskApplication(f.config).preview({
    projectId: 'demo',
  });
  const message = preview.plans[0].destinations.feishu.message;
  assert.match(message, /缺少运行凭据/);
});

for (const failure of ['fileMetadataFail', 'fileTimeout']) {
  test(`attachment retry requires a confirmed token after ${failure}`, async (t) => {
    const f = await fixture(t);
    f.remote.controls[failure] = true;
    const first = await f.publish();
    assert.equal(first.parts.attachments, 'partial');
    const file = [...f.remote.files.values()].find(
      (item) => item.type === 'file',
    );
    const before = f.remote.calls.length;
    const retry = await f.publish();
    const uploads = f.remote.calls
      .slice(before)
      .filter(
        (call) =>
          call.p === '/drive/v1/files/upload_all' &&
          call.body.get('file_name') === file.name,
      );
    if (failure === 'fileMetadataFail') {
      assert.equal(retry.parts.attachments, 'success', retry.message);
      assert.deepEqual(
        uploads.map((call) => call.body.get('file_token')),
        [file.token],
      );
    } else {
      assert.equal(retry.parts.attachments, 'partial');
      assert.match(retry.message, /同名附件/);
      assert.equal(uploads.length, 0);
    }
  });
}

test('first upload refuses an unmapped same-name attachment across retries', async (t) => {
  const f = await fixture(t);
  rmSync(path.join(f.root, f.taskPath, '附件.bin'));
  assert.equal((await f.publish()).status, 'success');
  const folder = [...f.remote.files.values()].find(
    (file) => file.type === 'folder' && file.name === 'task',
  );
  const original = {
    token: 'manual',
    type: 'file',
    name: '附件.bin',
    parent_token: folder.token,
    bytes: new Uint8Array([9, 8]),
  };
  f.remote.files.set(original.token, original);
  f.file(`${f.taskPath}/附件.bin`, Buffer.from([1, 2]));
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await f.publish();
    assert.equal(f.remote.files.get('manual'), original);
    assert.equal(result.parts.attachments, 'partial');
    const attachment = result.files.find((file) =>
      file.path.endsWith('附件.bin'),
    );
    assert.equal(attachment.status, 'failed');
    assert.match(attachment.message, /同名附件/);
  }
  f.remote.files.delete('manual');
  assert.equal((await f.publish()).parts.attachments, 'success');
  const managed = [...f.remote.files.values()].find(
    (file) => file.name === '附件.bin',
  );
  f.file(`${f.taskPath}/附件.bin`, Buffer.from([3]));
  assert.equal((await f.publish()).parts.attachments, 'success');
  assert.deepEqual([...f.remote.files.get(managed.token).bytes], [3]);
});

test('missing SQLite mappings recover documents but never claim files by name', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish()).status, 'success');
  const count = f.remote.files.size;
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(f.state);
  db.exec('DELETE FROM feishu_tasks');
  db.close();
  const before = f.remote.calls.length;
  const result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.equal(result.parts.attachments, 'partial');
  assert.equal(
    f.remote.calls
      .slice(before)
      .some((call) => call.p === '/drive/v1/files/upload_all'),
    false,
  );
  assert.equal(f.remote.files.size, count);
  assert.equal(f.remote.records.length, 1);
});

test('links outside the publish set degrade to notes without failing the body', async (t) => {
  const f = await fixture(t);
  f.file(
    `${f.taskPath}/README.md`,
    '---\ntask_id: T-1\nstate: active\n---\n# Title\n\n[Plan](plan.md)\n[指南](../../reference/guide.md#part)\n[Thread](codex://threads/01a1)\n',
  );
  const result = await f.publish();
  assert.equal(result.status, 'success', result.message);
  assert.equal(result.parts.body, 'success');
  assert.match(result.message, /引用降级/);
});

test('first batch prepares both task objects before converting cross-task links', async (t) => {
  const f = await fixture(t);
  f.file(
    'docs/work/active/second/README.md',
    '---\ntask_id: T-2\nstate: active\n---\n# Second\n\n[First](../task/README.md)',
  );
  f.file(
    `${f.taskPath}/README.md`,
    '---\ntask_id: T-1\nstate: active\n---\n# First\n\n[Second](../second/README.md)',
  );
  const project = loadConfig(f.config).projects[0];
  const store = await Store.open(f.state, false);
  try {
    const tasks = discover(project, store).tasks;
    const publisher = new FeishuPublisher(
      new FeishuClient(settings(), f.remote.fetch, async () => {}),
      store,
    );
    await publisher.initialize();
    for (const task of tasks)
      await publisher.publish(project, task, collectMaterials(project, task), {
        prepareOnly: true,
      });
    assert.equal(
      f.remote.calls.filter((call) => call.p.endsWith('/convert')).length,
      0,
    );
    for (const task of tasks) {
      const result = await publisher.publish(
        project,
        task,
        collectMaterials(project, task),
      );
      assert.equal(result.status, 'success', result.message);
    }
    const conversions = f.remote.calls
      .filter((call) => call.p.endsWith('/convert'))
      .map((call) => call.body.content);
    assert.ok(
      conversions.some((content) =>
        /\[Second\]\(https:\/\/demo.feishu.cn\/docx\//.test(content),
      ),
    );
    assert.ok(
      conversions.some((content) =>
        /\[First\]\(https:\/\/demo.feishu.cn\/docx\//.test(content),
      ),
    );
  } finally {
    store.close();
  }
});

test('field type conflicts and file renames are reported without creating columns or silently matching files', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish()).status, 'success');
  renameSync(
    path.join(f.root, f.taskPath, 'plan.md'),
    path.join(f.root, f.taskPath, 'renamed.md'),
  );
  const result = await f.publish();
  assert.equal(result.status, 'partial');
  assert.match(result.message, /重命名/);
  assert.equal(f.remote.documents.size, 2);
  f.remote.fields.find((field) => field.field_id === 'fld_priority').type = 1;
  await assert.rejects(f.publish(), /类型不符/);
});

test('insert response loss retries the persisted native request; invalid Mermaid keeps the previous readable document', async (t) => {
  const f = await fixture(t);
  assert.equal((await f.publish()).status, 'success');
  const original = [
    ...f.remote.documents.values(),
  ][0].blocks[0].children.slice();
  f.remote.controls.mermaidFail = true;
  const broken = await f.publish();
  assert.equal(broken.status, 'partial');
  assert.equal(broken.parts.body, 'partial');
  for (const id of original)
    assert.ok(
      [...f.remote.documents.values()][0].blocks.some(
        (block) => block.block_id === id,
      ),
    );
  f.remote.controls.mermaidFail = false;
  f.remote.controls.insertTimeout = true;
  await f.publish();
  f.remote.controls.insertTimeout = false;
  const recovered = await f.publish();
  assert.equal(recovered.status, 'success', recovered.message);
  assert.equal(f.remote.documents.size, 2);
});

// 增量上传：批量同步按任务判断，已在飞书有正文的任务不再重复上传。
async function batch(t) {
  const f = await fixture(t);
  f.file(
    'docs/work/active/second/README.md',
    '---\ntask_id: T-2\nstate: active\n---\n# Second\n\n[First](../task/README.md)\n',
  );
  const run = () =>
    new SyncService(f.config, f.remote.fetch).start({
      projectId: 'demo',
    }).completion;
  const conversions = (from) =>
    f.remote.calls
      .slice(from)
      .filter((call) => call.p.endsWith('/convert'))
      .map((call) => call.body.content);
  const row = async (taskId) => {
    const store = await Store.open(f.state, false);
    try {
      return store
        .results('demo', taskId)
        .find((item) => item.destination === 'feishu');
    } finally {
      store.close();
    }
  };
  const save = async (taskId, patch) => {
    const store = await Store.open(f.state, false);
    try {
      store.saveResult({ ...(await row(taskId)), ...patch });
    } finally {
      store.close();
    }
  };
  const record = (taskId) =>
    f.remote.records.find((item) => item.fields['列_task_id'] === taskId);
  return { ...f, run, conversions, row, save, record };
}

test('batch sync creates missing tasks, re-publishes unfinished bodies and skips published ones', async (t) => {
  const f = await batch(t);
  assert.equal((await f.run()).ok, true);
  const before = await f.row('T-1');
  const recordId = f.record('T-1').record_id;
  const syncedAt = f.record('T-1').fields['列_last_sync_at'];
  const documents = f.remote.documents.size;
  const store = await Store.open(f.state, false);
  const readme = store.feishu('demo', 'T-1').materials['task/README.md'].url;
  store.close();
  await f.save('T-2', {
    status: 'partial',
    parts: { fields: 'success', body: 'partial', attachments: 'success' },
  });
  f.file(
    'docs/work/active/third/README.md',
    '---\ntask_id: T-3\nstate: active\n---\n# Third\n',
  );
  const mark = f.remote.calls.length;
  const second = await f.run();
  assert.equal(second.ok, true, JSON.stringify(second.errors));
  const feishu = new Map(
    second.results
      .filter((result) => result.destination === 'feishu')
      .map((result) => [result.taskId, result]),
  );
  // 已发布任务只留跳过说明，并沿用上次的分项结果与成功时间。
  assert.equal(feishu.get('T-1').skipped, true);
  assert.equal(feishu.get('T-1').status, 'success');
  assert.match(feishu.get('T-1').message, /已有记录，已跳过/);
  assert.deepEqual(feishu.get('T-1').parts, before.parts);
  assert.equal(feishu.get('T-1').lastSuccessAt, before.lastSuccessAt);
  assert.equal(feishu.get('T-2').skipped, undefined);
  assert.equal(feishu.get('T-3').skipped, undefined);
  // 缺失任务创建记录，已有记录保持原 ID；跳过的任务没有字段写入。
  assert.equal(f.remote.records.length, 3);
  assert.equal(f.record('T-1').record_id, recordId);
  assert.equal(f.record('T-1').fields['列_last_sync_at'], syncedAt);
  // 只有待补传和新任务的正文被转换，跳过的任务没有正文与素材请求。
  const contents = f.conversions(mark);
  assert.equal(contents.filter((item) => item.includes('# Title')).length, 0);
  assert.equal(contents.filter((item) => item.includes('# Second')).length, 1);
  assert.equal(contents.filter((item) => item.includes('# Third')).length, 1);
  // 补传的正文仍能解析到已跳过任务的远端正文，而不是降级为路径说明。
  assert.ok(
    contents.find((item) => item.includes('# Second')).includes(`(${readme})`),
  );
  assert.equal(f.remote.documents.size, documents + 1);
  const { run } = await syncProgress(f.config);
  assert.match(
    run.tasks.find((task) => task.taskId === 'T-1').message,
    /已有记录，已跳过/,
  );
  assert.deepEqual(
    run.tasks.find((task) => task.taskId === 'T-1').files,
    [],
  );
});

test('rerunning a settled batch writes no body and leftover running tasks are published again', async (t) => {
  const f = await batch(t);
  await f.run();
  const before = await f.row('T-1');
  const mark = f.remote.calls.length;
  const again = await f.run();
  assert.equal(f.conversions(mark).length, 0);
  assert.ok(
    again.results
      .filter((result) => result.destination === 'feishu')
      .every((result) => result.skipped),
  );
  const kept = await f.row('T-1');
  assert.deepEqual(kept.parts, before.parts);
  assert.equal(kept.lastSuccessAt, before.lastSuccessAt);
  // 进程中断留下的 running 与未完成正文视为上次未完成，可以补传。
  await f.save('T-2', {
    status: 'running',
    parts: { fields: 'success', body: 'pending', attachments: 'pending' },
  });
  const residueMark = f.remote.calls.length;
  const residue = await f.run();
  assert.equal(
    f.conversions(residueMark).filter((item) => item.includes('# Second'))
      .length,
    1,
  );
  assert.equal(
    residue.results.find(
      (result) =>
        result.taskId === 'T-2' && result.destination === 'feishu',
    ).status,
    'success',
  );
});

test('record lookup failures report the reason and never create records', async (t) => {
  const f = await batch(t);
  await f.run();
  const creates = () =>
    f.remote.calls.filter((call) => call.p.endsWith('/batch_create')).length;
  const created = creates();
  f.remote.controls.duplicate = true;
  const duplicate = await f.run();
  const duplicateRow = duplicate.results.find(
    (result) => result.destination === 'feishu',
  );
  assert.equal(duplicateRow.status, 'failed');
  assert.match(duplicateRow.message, /重复/);
  f.remote.controls.duplicate = false;
  f.remote.controls.searchFail = true;
  const broken = await f.run();
  const brokenRow = broken.results.find(
    (result) => result.destination === 'feishu',
  );
  assert.equal(brokenRow.status, 'failed');
  assert.match(brokenRow.message, /record search failed/);
  assert.equal(creates(), created);
  assert.equal(f.remote.records.length, 2);
});

test('explicit task sync republishes its body in the existing document', async (t) => {
  const f = await batch(t);
  await f.run();
  const recordId = f.record('T-1').record_id;
  const documents = [...f.remote.documents.keys()];
  f.file(
    `${f.taskPath}/README.md`,
    '---\ntask_id: T-1\nstate: active\n---\n# Updated\n\n[Plan](plan.md)\n',
  );
  const mark = f.remote.calls.length;
  const result = await new SyncService(f.config, f.remote.fetch).start({
    projectId: 'demo',
    taskId: 'T-1',
  }).completion;
  const row = result.results.find(
    (item) => item.destination === 'feishu' && item.taskId === 'T-1',
  );
  assert.equal(row.status, 'success', row.message);
  assert.equal(row.skipped, undefined);
  assert.ok(f.conversions(mark).some((item) => item.includes('# Updated')));
  assert.equal(f.record('T-1').record_id, recordId);
  assert.deepEqual([...f.remote.documents.keys()], documents);
});

test('transient record lookup failures keep stored results and stay retryable', async (t) => {
  const f = await batch(t);
  await f.run();
  const published = await f.row('T-1');
  await f.save('T-2', {
    status: 'partial',
    parts: { fields: 'success', body: 'partial', attachments: 'success' },
  });
  f.remote.controls.searchFail = true;
  const broken = await f.run();
  for (const taskId of ['T-1', 'T-2']) {
    const row = broken.results.find(
      (result) => result.destination === 'feishu' && result.taskId === taskId,
    );
    assert.equal(row.status, 'failed');
    assert.match(row.message, /record search failed/);
  }
  // 临时查找错误只报告本轮原因，不改写已保存的分项结果与成功时间。
  const kept = await f.row('T-1');
  assert.equal(kept.status, 'success');
  assert.deepEqual(kept.parts, published.parts);
  assert.equal(kept.lastSuccessAt, published.lastSuccessAt);
  assert.equal((await f.row('T-2')).parts.body, 'partial');
  f.remote.controls.searchFail = false;
  const mark = f.remote.calls.length;
  const retried = await f.run();
  // 查询恢复后，未完成的正文仍自动补传，已发布任务照旧跳过。
  assert.equal(
    f.conversions(mark).filter((item) => item.includes('# Second')).length,
    1,
  );
  assert.equal(
    retried.results.find(
      (result) => result.taskId === 'T-2' && result.destination === 'feishu',
    ).status,
    'success',
  );
  assert.equal(
    retried.results.find(
      (result) => result.taskId === 'T-1' && result.destination === 'feishu',
    ).skipped,
    true,
  );
});
