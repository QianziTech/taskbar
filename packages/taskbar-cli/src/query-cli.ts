import { parseArgs } from 'node:util';
import path from 'node:path';
import { TaskApplication } from './application/tasks.js';
import { loadConfig } from './config.js';
import { openTarget } from './open.js';

/** Non-interactive readers share the same selection and material boundary as Web/TUI. */
export async function queryCommand(args: string[]): Promise<boolean> {
  if (!['projects', 'show', 'read'].includes(args[0] ?? '')) return false;
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      config: { type: 'string' },
      project: { type: 'string' },
      task: { type: 'string' },
      json: { type: 'boolean' },
      open: { type: 'boolean' },
      image: { type: 'boolean' },
    },
  });
  const [command, target] = positionals;
  const app = new TaskApplication(loadConfig(values.config).path);
  const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
  if (command === 'projects') {
    if (
      positionals.length !== 1 ||
      values.project ||
      values.task ||
      values.open ||
      values.image
    )
      throw new Error('用法：taskbar projects [--config <file>] [--json]');
    const projects = app.projects();
    if (values.json) print({ ok: true, mode: 'projects', projects });
    else
      for (const project of projects)
        console.log(`${project.id}\t${project.root}`);
    return true;
  }
  if (!values.project || !target || positionals.length !== 2)
    throw new Error('show/read 需要 --project、任务 ID 或材料相对路径');
  if (command === 'show') {
    if (values.task || values.open || values.image)
      throw new Error('show 不支持 --task、--open 或 --image');
    const detail = await app.detail(values.project, target);
    const ok = detail.errors.length === 0 && detail.materials.completeSelection;
    if (values.json) print({ ok, mode: 'show', ...detail });
    else {
      console.log(
        `${detail.task.title}\n${detail.task.projectId}/${detail.task.taskId}\n${detail.materials.files.join('\n')}`,
      );
      for (const error of detail.errors) console.error(error.message);
      for (const issue of detail.materials.unresolved)
        console.error(`${issue.path}: ${issue.reason}`);
    }
    process.exitCode = ok ? 0 : 1;
    return true;
  }
  if (!values.task) throw new Error('read 需要 --task 指定材料所属任务');
  if (values.image && (values.open || !values.json))
    throw new Error('--image 需要 --json，且不能与 --open 同用');
  if (values.open) {
    await openTarget(
      await app.materialPath(values.project, values.task, target),
    );
    if (values.json)
      print({
        ok: true,
        mode: 'open',
        projectId: values.project,
        taskId: values.task,
        path: target,
      });
    return true;
  }
  const bytes = await app.material(values.project, values.task, target);
  if (values.image) {
    const types: Record<string, string> = {
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.webp': 'image/webp',
      '.avif': 'image/avif',
      '.svg': 'image/svg+xml',
      '.bmp': 'image/bmp',
    };
    const mediaType = types[path.extname(target).toLowerCase()];
    if (!mediaType) throw new Error('此材料不是支持的图片类型');
    print({
      ok: true,
      mode: 'image',
      projectId: values.project,
      taskId: values.task,
      path: target,
      dataUrl: `data:${mediaType};base64,${bytes.toString('base64')}`,
    });
    return true;
  }
  if (
    !/\.(md|markdown|txt|json|ya?ml|csv|tsv|xml|html|css|[cm]?js|tsx?|py|ini|toml|sql|sh|ps1)$/i.test(
      path.extname(target),
    )
  )
    throw new Error('此材料不是支持的文本类型；请使用 --open 在本机打开');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes,
    );
  } catch {
    throw new Error('材料不是 UTF-8 文本；请使用 --open 在本机打开');
  }
  if (text.includes('\0'))
    throw new Error('二进制材料不能作为文本读取；请使用 --open 在本机打开');
  if (values.json)
    print({
      ok: true,
      mode: 'read',
      projectId: values.project,
      taskId: values.task,
      path: target,
      text,
    });
  else process.stdout.write(text);
  return true;
}
