import assert from 'node:assert/strict';
import test from 'node:test';
import { apply } from '../hooks/dsh/reader.mjs';

test('DSH reader owns an exact route, uses the real session directory and disposes its observation', async () => {
  const routes = new Map();
  const releases = [];
  let disposed = 0;
  const ctx = {
    effect(fn) { const release = fn(); releases.push(release); return release; },
    loader: { entries: () => [] },
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => routes.delete(route.path); } } },
    sessionQuery: { async observeSession(id, { signal }) {
      assert.equal(id, 'real-session');
      signal.throwIfAborted();
      return { header: { cwd: '/real/workspace' }, [Symbol.dispose]() { disposed++; } };
    } },
  };
  apply(ctx);
  const route = routes.get('/api/docgov/context');
  const request = payload => new Request('http://localhost/api/docgov/context', { method:'POST', body:JSON.stringify({ type:'client-request', rpcId:'test', method:'docgov/context', payload }) });
  const result = await (await route.fetch(request({sessionId:'real-session',cwd:'/forged/workspace'}))).json();
  assert.equal(result.result.value.status,'unsupported');
  assert.equal(disposed,1);
  const invalid = await (await route.fetch(request({sessionId:12}))).json();
  assert.equal(invalid.result.ok,false);
  for (const release of releases) await release();
  assert.equal(routes.size,0);
  const canceled = await (await route.fetch(request({sessionId:'real-session'}))).json();
  assert.equal(canceled.result.ok,false);
  assert.equal(disposed,1);
});
