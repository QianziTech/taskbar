import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { evaluatePluginCompatibility } from '@deepseek-ai/dsh-app-boot';
import { parseProfileYaml, rootContext } from '../dist/dsh-compat.js';

test('the panel and standalone hook admit the same targeted DSH releases', () => {
  const panel = new URL('../package.json', import.meta.url);
  const hook = new URL(
    '../../../plugins/taskbar/skills/documentation-governance/hooks/dsh/package.json',
    import.meta.url,
  );
  for (const file of [panel, hook]) {
    const manifest = JSON.parse(readFileSync(file, 'utf8'));
    for (const version of [
      '0.2.2-rc.5',
      '0.2.3-alpha.3',
      '0.3.0-rc.2',
      '0.3.0-rc.5',
      '0.3.1',
      '0.4.0-alpha.1',
      '0.4.0',
    ]) {
      assert.equal(
        evaluatePluginCompatibility(manifest, {}, version),
        undefined,
        manifest.name + ' on ' + version,
      );
    }
    assert.ok(evaluatePluginCompatibility(manifest, {}, '0.4.0-alpha.2'));
  }
});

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
