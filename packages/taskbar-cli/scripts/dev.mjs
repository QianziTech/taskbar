// Local development orchestrator for the CLI package.
//
// One command brings up the whole loopback Web console:
//   - an initial build so dist/cli.js exists
//   - `tsc --watch` to recompile backend sources into dist
//   - a managed API process that restarts when dist changes
//   - Vite dev server for the Vue frontend (HMR), proxying /api to the API
//
// The API runs with --no-static in this mode: it only answers the JSON API,
// while Vite owns the page. `npm run dev:api` keeps the built page so the
// packaged console can still be inspected.
//
// Design rules: no new runtime dependency (Node built-ins plus the already
// declared vite/typescript devDependencies), loopback only, single-level child
// processes, and full teardown when this orchestrator exits.
import { spawn } from 'node:child_process';
import { existsSync, watch } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.dirname(scriptsDir);
const distDir = path.join(packageRoot, 'dist');

const argv = process.argv.slice(2);
const apiOnly = argv.includes('--api');
const noOpen = argv.includes('--no-open');
const unknown = argv.filter((arg) => arg !== '--api' && arg !== '--no-open');
if (unknown.length) {
  console.error(`[dev] 未知参数：${unknown.join(' ')}`);
  console.error('用法：node scripts/dev.mjs [--api] [--no-open]');
  process.exit(2);
}

// 配置来源：显式 TASKBAR_CONFIG 优先，其次仓库根的 .taskbar/config.json
// （本机开发配置，未纳入版本库），最后才回退 examples/config.json。
// examples 下只有占位示例，不含任何真实租户或表格标识。
const workspaceConfig = path.join(
  packageRoot,
  '..',
  '..',
  '.taskbar',
  'config.json',
);
const config =
  process.env.TASKBAR_CONFIG ??
  (existsSync(workspaceConfig)
    ? workspaceConfig
    : path.join(packageRoot, 'examples', 'config.json'));
const apiPort = process.env.TASKBAR_DEV_API_PORT ?? '4317';
const webPort = process.env.TASKBAR_DEV_WEB_PORT ?? '5173';
if (!/^\d+$/.test(apiPort) || Number(apiPort) > 65535)
  throw new Error('TASKBAR_DEV_API_PORT 必须是 0..65535 的整数');
if (!/^\d+$/.test(webPort) || Number(webPort) > 65535)
  throw new Error('TASKBAR_DEV_WEB_PORT 必须是 0..65535 的整数');

const node = process.execPath;
const cliEntry = path.join(distDir, 'cli.js');

// Dependencies are installed once at the workspace root (npm workspaces
// hoist them). Resolve from there rather than relying on a shell PATH.
function tool(entry) {
  const rootBin = path.join(packageRoot, '..', '..', 'node_modules', entry);
  const localBin = path.join(packageRoot, 'node_modules', entry);
  const resolved = existsSync(localBin) ? localBin : rootBin;
  if (!existsSync(resolved))
    throw new Error(`找不到开发工具 ${entry}，请先运行 npm ci`);
  return resolved;
}

const tsc = tool(path.join('typescript', 'bin', 'tsc'));
const vite = tool(path.join('vite', 'bin', 'vite.js'));

let shuttingDown = false;
const managed = new Set();

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: packageRoot,
      stdio: 'inherit',
      ...options,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else
        reject(
          new Error(
            `${path.basename(command)} 退出：${signal ?? `code ${code}`}`,
          ),
        );
    });
  });
}

// Long-lived helper process (tsc / vite). An unexpected exit stops the dev
// session so the console never silently runs against stale state.
function start(label, command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: packageRoot,
    stdio: 'inherit',
    ...options,
  });
  managed.add(child);
  child.once('exit', (code, signal) => {
    managed.delete(child);
    if (shuttingDown) return;
    console.error(
      `\n[dev] ${label} 意外退出（${signal ?? `code ${code}`}），正在停止其他进程。`,
    );
    void shutdown(code && code !== 0 ? code : 1);
  });
  child.once('error', (error) => {
    managed.delete(child);
    if (shuttingDown) return;
    console.error(`\n[dev] ${label} 启动失败：${error.message}`);
    void shutdown(1);
  });
  return child;
}

// The API is a single-level child we control directly, so a restart cannot
// leave a detached grandchild holding the port.
let apiChild;
let apiGeneration = 0;
function startApi() {
  const generation = ++apiGeneration;
  const child = spawn(
    node,
    [
      cliEntry,
      'web',
      '--config',
      config,
      '--port',
      apiPort,
      // `dev` keeps the page in Vite; `dev:api` still serves the built page so
      // the packaged console can be checked without a second server.
      ...(apiOnly ? [] : ['--no-static']),
    ],
    { cwd: packageRoot, stdio: 'inherit' },
  );
  apiChild = child;
  managed.add(child);
  child.once('exit', (code, signal) => {
    managed.delete(child);
    if (shuttingDown || generation !== apiGeneration) return;
    console.error(
      `\n[dev] API 意外退出（${signal ?? `code ${code}`}），正在停止其他进程。`,
    );
    void shutdown(code && code !== 0 ? code : 1);
  });
  child.once('error', (error) => {
    managed.delete(child);
    if (shuttingDown || generation !== apiGeneration) return;
    console.error(`\n[dev] API 启动失败：${error.message}`);
    void shutdown(1);
  });
  return child;
}

function stopApi() {
  apiGeneration += 1;
  const child = apiChild;
  apiChild = undefined;
  if (child && child.exitCode === null && !child.killed) {
    child.kill('SIGTERM');
    return new Promise((resolve) => child.once('exit', resolve));
  }
  return Promise.resolve();
}

// tsc --watch emits several files per change; debounce to one restart burst.
// Activation is deferred until tsc's first full compile finishes, otherwise
// its startup emit would trigger a pointless API restart right after launch.
let restartTimer;
let watcher;
let watching = false;
function watchDist() {
  watcher = watch(distDir, { recursive: true }, () => {
    if (!watching) return;
    clearTimeout(restartTimer);
    restartTimer = setTimeout(async () => {
      if (shuttingDown) return;
      console.log('[dev] 后端产物变化，重启 API…');
      await stopApi();
      if (!shuttingDown) startApi();
    }, 400);
  });
  watcher.on('error', (error) => {
    if (shuttingDown) return;
    console.error(`[dev] 监听 dist 失败：${error.message}`);
  });
}

function activateWatching() {
  watching = true;
}

// tsc prints "Found N errors. Watching for file changes." once its initial
// compile completes (both on 22.x and the required 24.x). Relay output live
// and activate restart-on-change only after that line, with a fallback timer
// in case the message shape ever changes.
function startTscWatch() {
  const child = spawn(node, [tsc, '--watch', '--preserveWatchOutput'], {
    cwd: packageRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  managed.add(child);
  let activated = false;
  const activate = () => {
    if (activated) return;
    activated = true;
    activateWatching();
  };
  const relay = (stream, output) => {
    stream.setEncoding('utf8');
    stream.on('data', (text) => {
      output.write(text);
      if (!activated && /Watching for file changes/.test(text)) activate();
    });
  };
  relay(child.stdout, process.stdout);
  relay(child.stderr, process.stderr);
  const fallback = setTimeout(activate, 10000);
  fallback.unref();
  child.once('exit', (code, signal) => {
    clearTimeout(fallback);
    managed.delete(child);
    if (shuttingDown) return;
    console.error(
      `\n[dev] tsc 意外退出（${signal ?? `code ${code}`}），正在停止其他进程。`,
    );
    void shutdown(code && code !== 0 ? code : 1);
  });
  child.once('error', (error) => {
    clearTimeout(fallback);
    managed.delete(child);
    if (shuttingDown) return;
    console.error(`\n[dev] tsc 启动失败：${error.message}`);
    void shutdown(1);
  });
  return child;
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  clearTimeout(restartTimer);
  watcher?.close();
  for (const child of managed) {
    if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
  }
  await new Promise((resolve) => setTimeout(resolve, 500));
  for (const child of managed) {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
  process.exit(code);
}

process.on('SIGINT', () => void shutdown(0));
process.on('SIGTERM', () => void shutdown(0));

async function waitFor(url, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // API not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`等待 ${url} 超时`);
}

async function openBrowser(url) {
  const command =
    process.platform === 'win32'
      ? 'powershell.exe'
      : process.platform === 'darwin'
        ? 'open'
        : 'xdg-open';
  const args =
    process.platform === 'win32'
      ? [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          'Start-Process -FilePath $env:TASKBAR_DEV_URL',
        ]
      : [url];
  await new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, TASKBAR_DEV_URL: url },
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`打开浏览器失败 (${code})`)),
    );
  });
}

async function main() {
  // `dev` only needs the compiled backend and the generated frontend types;
  // Vite serves the page itself. `dev:api` still needs the built page.
  const needsPage = apiOnly;
  const needsBuild =
    !existsSync(cliEntry) ||
    !existsSync(path.join(packageRoot, 'web', 'lib', 'schema.d.ts')) ||
    (needsPage && !existsSync(path.join(distDir, 'web', 'index.html')));
  if (needsBuild) {
    console.log(
      needsPage
        ? '[dev] 首次构建（tsc + openapi + web）…'
        : '[dev] 首次构建（tsc + openapi，页面由 Vite 提供）…',
    );
    await run(node, [tsc]);
    await run(node, [path.join(scriptsDir, 'openapi.mjs')]);
    if (needsPage)
      await run(node, [vite, 'build', '--config', 'web/vite.config.ts']);
  } else {
    console.log(
      '[dev] 已有构建产物，跳过首次构建（强制重建请先 npm run build）。',
    );
  }

  console.log('[dev] 启动后端增量编译（tsc --watch）…');
  startTscWatch();

  console.log(
    needsPage
      ? `[dev] 启动本地服务（127.0.0.1:${apiPort}，含构建页面）…`
      : `[dev] 启动本地 API（127.0.0.1:${apiPort}，仅 JSON 接口）…`,
  );
  startApi();
  watchDist();

  if (!apiOnly) {
    console.log(`[dev] 启动前端开发服务（127.0.0.1:${webPort}）…`);
    start(
      'web',
      node,
      [vite, '--config', 'web/vite.config.ts', '--port', webPort],
      {
        env: {
          ...process.env,
          TASKBAR_API_URL: `http://127.0.0.1:${apiPort}`,
        },
      },
    );
  }

  // The API answers JSON only unless `dev:api`, so probe an API route instead
  // of the page.
  await waitFor(`http://127.0.0.1:${apiPort}/api/openapi.json`);
  console.log('[dev] 后端 API 已就绪。');
  if (!apiOnly) {
    await waitFor(`http://127.0.0.1:${webPort}/`);
    console.log('[dev] 前端开发服务已就绪。');
  }

  const url = apiOnly
    ? `http://127.0.0.1:${apiPort}/`
    : `http://127.0.0.1:${webPort}/`;
  console.log(`[dev] 控制台地址：${url}`);
  if (!noOpen) {
    try {
      await openBrowser(url);
    } catch (error) {
      console.error(`[dev] 自动打开浏览器失败，请手动访问：${url}`);
      console.error(
        `[dev] 原因：${error instanceof Error ? error.message : error}`,
      );
    }
  }
  console.log(
    '[dev] 就绪。Ctrl+C 退出；改后端自动重启 API，改前端实时热更新。',
  );
}

try {
  await main();
} catch (error) {
  console.error(
    `[dev] 启动失败：${error instanceof Error ? error.message : error}`,
  );
  await shutdown(1);
}
