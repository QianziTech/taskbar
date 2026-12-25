import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

function loadClient() {
  const require = createRequire(import.meta.url);
  let plugin;
  const loader = {
    load({ factory }) {
      plugin = factory((id) =>
        id === '@deepseek-ai/dsh-client-ui-primitives' ? {} : require(id),
      );
    },
  };
  runInNewContext(
    readFileSync(new URL('../dist/client.js', import.meta.url), 'utf8'),
    {
      window: { __ModuleLoader__: loader },
      document: { createElement: () => ({}) },
    },
  );
  return plugin;
}

test('the Hook opens the exact registered document once and refuses ambiguous projects', async () => {
  const projects = [{ id: 'a', root: 'D:/project' }];
  const task = {
    projectId: 'a',
    readme: 'docs/m/active/t/README.md',
    conflicts: [],
  };
  const panels = [];
  let reader, inject;
  loadClient().apply({
    provide(name, service) {
      if (name === 'taskbarReader') reader = service;
    },
    slots: {
      inject: (_, register) => register(),
      register(slot) {
        if (slot.name === 'main') inject = slot.inject;
      },
    },
    layout: { selectPanel: (id) => panels.push(id) },
    connection: {
      rpc: {
        async call(_, method) {
          return {
            ok: true,
            value:
              method === 'taskbar/projects' ? { projects } : { tasks: [task] },
          };
        },
      },
    },
  });
  const open = (path) =>
    reader.open('d:\\Project', path, 'plan.md', new AbortController().signal);
  await assert.rejects(
    open('D:/project/docs/m/active/other/README.md'),
    /未在 TaskBar 登记/,
  );
  const readme = 'D:/project/' + task.readme;
  await open(readme);
  assert.equal(inject().initial.file, 'docs/m/active/t/plan.md');
  inject().clearInitial();
  assert.equal(inject().initial, undefined);
  projects.push({ id: 'b', root: 'D:/project' });
  await assert.rejects(open(readme), /唯一匹配/);
  assert.deepEqual(panels, ['taskbar']);
});

test('the panel starts only the chosen workspace and rechecks its current directory', async () => {
  const plugin = loadClient();
  const items = [
    { workspaceId: 'a', path: 'D:/project' },
    { workspaceId: 'b', path: 'D:/project' },
  ];
  const started = [];
  let startTask;
  plugin.apply({
    provide() {},
    slots: {
      inject: (_, register) => register(),
      register(slot) {
        if (slot.name === 'main') startTask = slot.inject().startTask;
      },
    },
    workspaces: { list: { getSnapshot: () => ({ items }) } },
    uiWorkspace: {
      startSession: (id, options) =>
        started.push([id, options.whenDraftExists]),
    },
  });
  const task = { area: 'active', state: 'active', conflicts: [] };
  await startTask(task, 'd:\\Project\\', 'b');
  assert.deepEqual(started, [['b', 'append']]);
  items[1].path = 'D:/different';
  await assert.rejects(startTask(task, 'D:/project', 'b'));
  items.pop();
  await assert.rejects(startTask(task, 'D:/project', 'b'));
  assert.equal(started.length, 1);
});
