import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { apply } from '../dist/host.js';

test('Host owns exact routes, serializes CLI index reads and cancels queries on disposal', async (t) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'taskbar-host-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const log = path.join(directory, 'calls.txt');
  const entry = path.join(directory, 'cli.mjs');
  writeFileSync(
    entry,
    `import {appendFileSync} from 'node:fs';
const log=${JSON.stringify(log)};
appendFileSync(log,'start\\n');
setTimeout(()=>{appendFileSync(log,'end\\n');console.log(JSON.stringify({ok:true}));},120);`,
  );
  const routes = new Map();
  const releases = [];
  const ctx = {
    effect(effect) {
      const release = effect();
      releases.push(release);
      return release;
    },
    connection: {
      fetch: {
        register(route) {
          routes.set(route.path, route);
          return async () => routes.delete(route.path);
        },
      },
    },
  };
  apply(ctx, { cliEntry: entry });
  function request(operation, raw) {
    return new Request(`http://localhost/api/taskbar/${operation}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body:
        raw ??
        JSON.stringify({
          type: 'client-request',
          rpcId: 'query',
          method: `taskbar/${operation}`,
          payload: {},
        }),
    });
  }
  const projects = routes.get('/api/taskbar/projects');
  assert.equal((await projects.fetch(request('projects', '{'))).status, 400);
  assert.equal((await projects.fetch(request('tasks'))).status, 400);
  const values = await Promise.all([
    projects.fetch(request('projects')),
    projects.fetch(request('projects')),
  ]);
  for (const response of values)
    assert.equal((await response.json()).result.ok, true);
  assert.equal(readFileSync(log, 'utf8'), 'start\nend\nstart\nend\n');
  const inFlight = projects.fetch(request('projects'));
  for (const release of releases) await release();
  assert.equal((await (await inFlight).json()).result.ok, false);
  assert.equal(routes.size, 0);
});
