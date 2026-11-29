// Runs through the installed Pi loader and boundary dispatcher, with no model.
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";

const [packageRoot, workspace, extension, task, taskId] = process.argv.slice(2);
const fromHost = async (file) => import(pathToFileURL(path.join(packageRoot, "dist", file)).href);
const { loadExtensions } = await fromHost("core/extensions/loader.js");
const { ExtensionRunner } = await fromHost("core/extensions/runner.js");
const { SessionManager } = await fromHost("core/session-manager.js");
const loaded = await loadExtensions([extension], workspace);
assert.deepEqual(loaded.errors, []);
assert.equal(loaded.extensions.length, 1);
const session = SessionManager.inMemory(workspace);
const runner = new ExtensionRunner(loaded.extensions, loaded.runtime, workspace, session, {});
const errors = [];
runner.onError((error) => errors.push(error));
const notices = [];
runner.setUIContext({ ...runner.getUIContext(), notify: (message) => notices.push(message) });

await runner.emitInput(`执行任务 ${taskId}`, undefined, "interactive");
const bindings = path.join(workspace, "docs/.governance/bindings");
let files = await readdir(bindings);
assert.equal(files.length, 1);
const bound = JSON.parse(await readFile(path.join(bindings, files[0]), "utf8"));
assert.equal(bound.harness, "pi");
assert.equal(bound.session_id, session.getSessionId());
assert.equal(bound.task_path, path.relative(path.join(workspace, "docs"), task).split(path.sep).join("/"));
await runner.emitInput("docs/other/active/not-authorized", undefined, "extension");
assert.equal(JSON.parse(await readFile(path.join(bindings, files[0]), "utf8")).task_path, bound.task_path);

const message = (text, reason = "stop") => ({ role: "assistant", content: [{ type: "text", text }],
  stopReason: reason, api: "openai-completions", provider: "fixture", model: "fixture", timestamp: Date.now(),
  usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } } });
async function settle(text, outcome = "completed", pending = [], canContinue = true) {
  await runner.emit({ type: "agent_start" });
  const reply = message(text, outcome === "completed" ? "stop" : "aborted");
  await runner.emitMessageEnd({ type: "message_end", message: reply });
  return runner.emitBoundary({ type: "agent_before_settle", outcome }, () => ({
    contextEntries: [], contextMessages: [reply], llmMessages: [reply], pendingMessages: pending, canContinue,
  }));
}
const original = await readFile(path.join(task, "README.md"), "utf8");
for (const result of [await settle("ordinary response"), await settle("DOCGOV_COMPLETE", "aborted"),
  await settle("DOCGOV_COMPLETE", "completed", [{ role: "user", content: "queued" }]),
  await settle("DOCGOV_COMPLETE", "completed", [], false)]) {
  assert.equal(result.continue, false);
}
assert.equal(await readFile(path.join(task, "README.md"), "utf8"), original);
const completion = await settle("已完成\nDOCGOV_COMPLETE");
assert.equal(completion.continue, false);
assert.equal(completion.entries.length, 0);
assert(notices.some((text) => text.includes("后台工作状态")));
assert.equal(await readFile(path.join(task, "README.md"), "utf8"), original);
const noticesAfterMarker = notices.length;
assert.equal((await settle("later ordinary reply")).continue, false);
assert.equal(notices.length, noticesAfterMarker);
await runner.emit({ type: "agent_settled", aborted: false });
assert.deepEqual(errors, []);
console.log("Pi installed loader + boundary dispatch: bind, external input, ordinary stop, queued work, cancel, unknown background, stale marker passed; no model invoked");
