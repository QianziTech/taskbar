import { execFile } from "node:child_process";

/** Invoke deterministic docgov with JSON stdin and the real session's cwd. */
export function invoke(config, harness, event, signal) {
  return new Promise((resolve, reject) => {
    const args = [config.script, "--harness", harness, "--scope", config.scope || "workspace"];
    if (config.repo) args.push("--repo", config.repo);
    if (config.docsRoot) args.push("--docs-root", config.docsRoot);
    const child = execFile(config.python, args,
      { encoding: "utf8", timeout: 120000, maxBuffer: 8 * 1024 * 1024, signal, windowsHide: true },
      (error, stdout, stderr) => {
        if (error) return reject(new Error(stderr || error.message));
        try { resolve(JSON.parse(stdout)); } catch (error) { reject(error); }
      });
    child.stdin.on("error", (error) => reject(error));
    child.stdin.end(JSON.stringify(event));
  });
}
