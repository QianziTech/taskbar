import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, readdir } from "node:fs/promises";

const [skill, workspace, python, task, taskId] = process.argv.slice(2);
const config = { python, script: path.join(skill, "scripts/hook_entry.py"), repo: workspace };
const readme = path.join(task, "README.md");
const before = await readFile(readme, "utf8");

// Public SDK callbacks + actual Python process; this is not client-loading evidence.
const { default: createCline } = await import(pathToFileURL(path.join(skill, "hooks/cline/extension.mjs")));
const cline = createCline(config);
let command;
let dispose;
cline.setup({ registerCommand: (value) => { command = value; } }, {
  cwd: workspace, session: { sessionId: "cline-fixture" }, onDispose: (fn) => { dispose = fn; },
});
assert.equal(command.name, "docgov-bind");
assert.match(await command.handler(taskId), /已绑定任务/);
assert.match((await cline.hooks.beforeRun()).appendContext, /documentation-governance/);
for (const status of ["failed", "aborted", "completed"]) {
  await cline.hooks.afterRun({ result: { status, outputText: "DOCGOV_COMPLETE", runId: "current" } });
}
assert.equal(await readFile(readme, "utf8"), before);
dispose();

const { default: setupOpenCode } = await import(pathToFileURL(path.join(skill, "hooks/opencode/extension.mjs")));
let prompt;
let stopped = false;
const contexts = new Map();
let directory = workspace;
let lookups = 0;
const stop = await setupOpenCode({ location: { directory: path.dirname(workspace) }, session: {
  get: async ({ sessionID }) => { assert.equal(sessionID, "opencode-fixture"); lookups++; return { location: { directory } }; },
  hook: async (name, handler) => {
    assert.equal(name, "prompt"); prompt = handler;
    return { dispose: async () => { stopped = true; } };
  },
  instructions: { entry: {
    put: async (entry) => { contexts.set(entry.sessionID, entry.value); },
    remove: async (entry) => { contexts.delete(entry.sessionID); },
  } },
} }, config);
const event = { sessionID: "opencode-fixture", prompt: { text: `执行任务 ${taskId}` } };
await prompt(event);
assert.equal(event.prompt.text, `执行任务 ${taskId}`);
assert.match(contexts.get(event.sessionID), /documentation-governance/);
directory = undefined;
await prompt(event);
assert.equal(contexts.size, 0);
directory = workspace;
await prompt(event);
assert.match(contexts.get(event.sessionID), /documentation-governance/);
assert.equal(lookups, 3);
await stop();
assert(stopped);
assert.equal(contexts.size, 0);
assert.equal(await readFile(readme, "utf8"), before);
const records = await Promise.all((await readdir(path.join(workspace, "docs/.governance/bindings")))
  .map(async (name) => JSON.parse(await readFile(path.join(workspace, "docs/.governance/bindings", name), "utf8"))));
assert.deepEqual(new Set(records.map((record) => record.harness)), new Set(["cline", "opencode"]));
assert.deepEqual(new Set(records.map((record) => record.task_path)),
  new Set([path.relative(path.join(workspace, "docs"), task).split(path.sep).join("/")]));
console.log("Cline/OpenCode callback and Python transport contracts passed; no client or model invoked");
