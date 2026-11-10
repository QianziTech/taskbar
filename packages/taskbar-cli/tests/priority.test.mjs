import assert from 'node:assert/strict';
import test from 'node:test';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { parseDocument } from 'yaml';
import { writePriorityMetadata } from '../dist/priority.js';
import { parseTaskMarkdown } from '../dist/markdown.js';
import { startWeb } from '../dist/server/http.js';

test('priority metadata preserves Markdown body, comments, BOM and CRLF, supports legacy and clear', () => {
  const body = '# Task\r\n> 优先级：P0\r\n\r\n## 下一步\r\n原正文  \r\n';
  const raw =
    '\uFEFF---\r\n# annotation\r\ntask_id: T-1 # id\r\nstate: active\r\ncustom: [one, two]\r\npriority: P2 # priority\r\n---\r\n' +
    body;
  const changed = writePriorityMetadata(raw, 'P1');
  assert.ok(changed.startsWith('\uFEFF---\r\n'));
  assert.ok(changed.endsWith(body));
  assert.match(changed, /# annotation\r\n/);
  assert.match(changed, /task_id: T-1 # id/);
  assert.match(changed, /priority: P1 # priority/);
  assert.doesNotMatch(changed, /(?<!\r)\n/);
  assert.equal(parseTaskMarkdown(changed).priority, 'P1');
  assert.equal(parseTaskMarkdown(changed).state, 'active');
  const cleared = writePriorityMetadata(changed, null);
  assert.equal(parseTaskMarkdown(cleared).priority, null);
  assert.deepEqual(parseTaskMarkdown(cleared).warnings, []);
  assert.ok(cleared.endsWith(body));
  const legacy = '# Legacy\n> 状态：进行中\n> 优先级：P0\n';
  assert.equal(
    parseTaskMarkdown(writePriorityMetadata(legacy, null)).priority,
    null,
  );
  assert.ok(writePriorityMetadata(legacy, 'P3').endsWith(legacy));
  assert.throws(
    () =>
      writePriorityMetadata(
        '---\npriority: P1\npriority: P2\n---\n# Bad',
        'P0',
      ),
    /frontmatter/,
  );
});

test('editing priority preserves trailing newlines in other YAML block values', () => {
  for (const newline of ['\n', '\r\n']) {
    const metadata = [
      'task_id: T-1',
      'state: active',
      'priority: P2',
      'custom: |+',
      '  keep trailing lines',
      '',
      '',
    ].join(newline);
    const body = '# Task' + newline + 'Body remains unchanged.  ' + newline;
    const raw = '---' + newline + metadata + '---' + newline + body;
    const changed = writePriorityMetadata(raw, 'P1');
    const originalValues = parseDocument(metadata).toJS();
    const changedMetadata = /^---\r?\n([\s\S]*?)\r?\n---/.exec(changed)[1];
    assert.equal(originalValues.custom, 'keep trailing lines\n\n');
    assert.deepEqual(parseDocument(changedMetadata + newline).toJS(), {
      ...originalValues,
      priority: 'P1',
    });
    assert.ok(changed.endsWith(body));
  }
});

async function fixture(t) {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-priority-'));
  const root = path.join(directory, 'project');
  const task = path.join(root, 'docs/work/active/task');
  mkdirSync(task, { recursive: true });
  const readme = path.join(task, 'README.md');
  writeFileSync(readme, '---\ntask_id: T-1\nstate: active\n---\n# Task\n');
  const config = path.join(directory, 'config.json');
  const state = path.join(directory, 'state.sqlite');
  writeFileSync(
    config,
    JSON.stringify({ statePath: state, projects: [{ id: 'demo', root }] }),
  );
  const db = new DatabaseSync(state);
  db.exec(
    'CREATE TABLE tasks (project_id TEXT NOT NULL, task_id TEXT NOT NULL, relative_directory TEXT NOT NULL, title TEXT NOT NULL, state TEXT, next_step TEXT NOT NULL, PRIMARY KEY (project_id,task_id))',
  );
  db.exec(
    "INSERT INTO tasks VALUES ('demo','T-1','docs/work/active/task','Task','active','')",
  );
  db.close();
  const web = await startWeb(config);
  const connections = [];
  const openDb = () => {
    const connection = new DatabaseSync(state);
    connections.push(connection);
    return connection;
  };
  t.after(async () => {
    await web.close();
    for (const connection of connections) connection.close();
    rmSync(directory, { recursive: true, force: true });
  });
  const post = (body, headers = {}) =>
    fetch(web.url + '/api/task/priority', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: web.url,
        ...headers,
      },
      body: JSON.stringify(body),
    });
  const query = () => fetch(web.url + '/api/tasks?projectId=demo');
  return { root, readme, state, config, web, post, query, openDb };
}

test('priority HTTP writes source and migrates old SQLite, clearing and later source edits refresh the index', async (t) => {
  const f = await fixture(t);
  const response = await f.post({
    projectId: 'demo',
    taskId: 'T-1',
    priority: 'P1',
  });
  assert.equal(response.status, 200);
  const updated = await response.json();
  assert.equal(updated.priority, 'P1');
  assert.equal(updated.state, 'active');
  assert.equal(updated.taskId, 'T-1');
  assert.match(readFileSync(f.readme, 'utf8'), /priority: P1/);
  const db = f.openDb();
  assert.deepEqual(
    { ...db.prepare('SELECT task_id,state,priority FROM tasks').get() },
    { task_id: 'T-1', state: 'active', priority: 'P1' },
  );
  assert.equal(
    (await f.post({ projectId: 'demo', taskId: 'T-1', priority: null })).status,
    200,
  );
  assert.equal(db.prepare('SELECT priority FROM tasks').get().priority, null);
  writeFileSync(
    f.readme,
    readFileSync(f.readme, 'utf8').replace('priority: null', 'priority: P3'),
  );
  const tasks = await (await f.query()).json();
  assert.equal(tasks.tasks[0].priority, 'P3');
  assert.equal(db.prepare('SELECT priority FROM tasks').get().priority, 'P3');
  const preview = await fetch(f.web.url + '/api/sync/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: f.web.url },
    body: JSON.stringify({ projectId: 'demo' }),
  });
  assert.equal((await preview.json()).plans[0].fields.priority, 'P3');
});

test('priority endpoint rejects invalid input, foreign origin, unselected and duplicate identities without rewriting source', async (t) => {
  const f = await fixture(t);
  const before = readFileSync(f.readme);
  for (const body of [
    { projectId: 'demo', taskId: 'T-1', priority: 'P9' },
    { projectId: 'demo', taskId: 'T-1' },
    { projectId: 'demo', taskId: 'T-1', priority: 'P1', path: '../other' },
  ])
    assert.equal((await f.post(body)).status, 400);
  assert.equal(
    (
      await f.post(
        { projectId: 'demo', taskId: 'T-1', priority: 'P0' },
        { Origin: 'https://other.test' },
      )
    ).status,
    403,
  );
  assert.equal(
    (await f.post({ projectId: 'demo', taskId: 'missing', priority: 'P0' }))
      .status,
    404,
  );
  const duplicate = path.join(f.root, 'docs/work/archive/duplicate');
  mkdirSync(duplicate, { recursive: true });
  writeFileSync(path.join(duplicate, 'README.md'), before);
  assert.equal(
    (await f.post({ projectId: 'demo', taskId: 'T-1', priority: 'P0' })).status,
    409,
  );
  assert.deepEqual(readFileSync(f.readme), before);
  const config = JSON.parse(readFileSync(f.config, 'utf8'));
  config.projects[0].tasks = [];
  writeFileSync(f.config, JSON.stringify(config));
  assert.equal(
    (await f.post({ projectId: 'demo', taskId: 'T-1', priority: 'P0' })).status,
    404,
  );
  assert.deepEqual(readFileSync(f.readme), before);
});

test('index write failure discloses saved source and can be repaired by ordinary refresh', async (t) => {
  const f = await fixture(t);
  await f.query();
  const db = f.openDb();
  db.exec(
    "CREATE TRIGGER reject_priority BEFORE UPDATE ON tasks BEGIN SELECT RAISE(ABORT, 'test write failure'); END",
  );
  const response = await f.post({
    projectId: 'demo',
    taskId: 'T-1',
    priority: 'P0',
  });
  assert.equal(response.status, 500);
  assert.match(
    (await response.json()).error,
    /原任务优先级已保存.*本机索引更新失败/,
  );
  assert.match(readFileSync(f.readme, 'utf8'), /priority: P0/);
  assert.equal(db.prepare('SELECT priority FROM tasks').get().priority, null);
  db.exec('DROP TRIGGER reject_priority');
  assert.equal((await f.query()).status, 200);
  assert.equal(db.prepare('SELECT priority FROM tasks').get().priority, 'P0');
});
