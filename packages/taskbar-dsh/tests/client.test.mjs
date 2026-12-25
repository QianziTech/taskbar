import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('the panel starts only the chosen workspace and rechecks its current directory', async () => {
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
  const items = [
    { workspaceId: 'a', path: 'D:/project' },
    { workspaceId: 'b', path: 'D:/project' },
  ];
  const started = [];
  let startTask;
  plugin.apply({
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
