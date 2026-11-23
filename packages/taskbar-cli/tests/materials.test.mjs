import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { collectMaterials } from '../dist/materials.js';

function fixture(t) {
  const root = mkdtempSync(path.join(tmpdir(), 'taskbar-materials-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = 'docs/work/active/task';
  const project = {
    id: 'demo',
    root,
    docsRoot: 'docs',
    materials: [],
    taskIdMappings: {},
  };
  function file(relative, content) {
    const target = path.join(root, relative);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return {
    file,
    directory,
    project,
    collect: () => collectMaterials(project, { relativeDirectory: directory }),
  };
}

test('ordinary references are informational and merge fragments and source locations by target', (t) => {
  const f = fixture(t);
  f.file(
    f.directory + '/README.md',
    '[guide](../../../reference/guide.md#one)\n[again](../../../reference/guide.md#two)\n[missing](../../../reference/missing.md)\n[source](../../../../src/index.ts)',
  );
  f.file(f.directory + '/plan.md', '[guide](../../../reference/guide.md)');
  f.file('docs/reference/guide.md', '# Guide');
  f.file('src/index.ts', 'export {}');
  const result = f.collect();
  assert.equal(result.completeSelection, true);
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.references.length, 3);
  assert.deepEqual(
    result.references.find((issue) => issue.path.endsWith('guide.md'))
      .referencedByAll,
    [f.directory + '/README.md', f.directory + '/plan.md'],
  );
  assert.equal(result.files.includes('docs/reference/guide.md'), false);
});

test('missing or unselected images and attachments remain required and are not auto-selected', (t) => {
  const f = fixture(t);
  f.file(
    f.directory + '/README.md',
    '![image](../../../reference/image.png)\n[attachment](../../../reference/spec.pdf)\n[missing](missing.zip)',
  );
  f.file('docs/reference/image.png', 'image');
  f.file('docs/reference/spec.pdf', 'pdf');
  let result = f.collect();
  assert.equal(result.completeSelection, false);
  assert.equal(result.unresolved.length, 3);
  assert.equal(result.files.length, 1);
  f.project.materials = ['docs/reference'];
  f.file(f.directory + '/missing.zip', 'zip');
  result = f.collect();
  assert.equal(result.completeSelection, true);
  assert.equal(result.files.length, 4);
});

test('explicit missing documents stay blocking while out-of-project references are notices', (t) => {
  const f = fixture(t);
  f.file(
    f.directory + '/README.md',
    '[missing](../../../reference/required.md)\n[outside](../../../../../outside.md)',
  );
  f.project.materials = ['docs/reference/required.md'];
  const result = f.collect();
  assert.equal(result.completeSelection, false);
  assert.equal(result.unresolved.length, 1);
  assert.equal(result.references.length, 1);
  assert.deepEqual(
    result.unresolved.find((issue) => issue.path.endsWith('required.md'))
      .referencedByAll,
    [f.directory + '/README.md'],
  );
  assert.ok(result.references[0].reason.includes('项目范围外'));
});

test('code, logs, config and custom-scheme links never block Feishu delivery', (t) => {
  const f = fixture(t);
  f.file(
    f.directory + '/README.md',
    [
      '[log](../../../../output/run.log)',
      '[config](../../../../config/app.json)',
      '[pipeline](../../../../deploys/ci.yaml)',
      '[sql](../../../../SQL/cleanup.sql)',
      '[thread](codex://threads/01a133ee)',
      '[abs](D:/demo/config/app.json)',
    ].join('\n'),
  );
  f.file('output/run.log', 'log');
  f.file('config/app.json', '{}');
  f.file('deploys/ci.yaml', 'kind: pipeline');
  f.file('SQL/cleanup.sql', 'select 1');
  const result = f.collect();
  assert.equal(result.completeSelection, true);
  assert.equal(result.unresolved.length, 0);
  assert.equal(result.references.length, 5);
  assert.equal(
    result.references.some((issue) => issue.path.includes('codex:')),
    false,
  );
});
