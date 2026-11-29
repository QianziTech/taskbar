import assert from 'node:assert/strict';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { parseProfileYaml, rootContext } from '../dist/dsh-compat.js';

test('profile parsing retains expressions, paths, disabled flags and unrelated rows', () => {
  const rows = parseProfileYaml(`
- id: taskbar-workspace
  disabled: false
  config:
    workspaceRoot: 'D:/中文 workspace'
    docsRoot: 'docs'
- id: unrelated
  config:
    port: !!js ctx.webStartup.port ?? 3080
`);
  assert.equal(rows[0].disabled, false);
  assert.equal(rows[0].config.workspaceRoot, 'D:/中文 workspace');
  assert.deepEqual(rows[1].config.port, {
    __jsExpr: 'ctx.webStartup.port ?? 3080',
  });
  assert.throws(() => parseProfileYaml('- config: [invalid'));
});

test('profile reload resolves the actual root from an injected child context', async () => {
  const ctx = new Context();
  try {
    const child = ctx.extend();
    assert.equal(rootContext(child), ctx);
    assert.equal(rootContext(ctx), ctx);
  } finally {
    await ctx.fiber.dispose();
  }
});
