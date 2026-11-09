import { spawn } from 'node:child_process';

// Use argument arrays; source names never become executable shell expressions.
export async function openTarget(target: string): Promise<void> {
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
          'Start-Process -FilePath $env:TASKBAR_OPEN_TARGET',
        ]
      : [target];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      shell: false,
      windowsHide: true,
      stdio: 'ignore',
      env: { ...process.env, TASKBAR_OPEN_TARGET: target },
    });
    child.once('error', reject);
    child.once('exit', (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`打开失败 (${code}): ${target}`)),
    );
  });
}
