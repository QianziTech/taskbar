import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { TaskApplication, ApplicationError } from '../application/tasks.js';
import { message, sourcePath } from '../paths.js';
import { apiRoute } from './routes.js';
import { SyncBusyError } from '../application/sync-lock.js';

export function materialType(file: string): { type: string; inline: boolean } {
  const ext = path.extname(file).toLowerCase();
  const types: Record<string, string> = {
    '.md': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
  };
  return {
    type: types[ext] ?? 'application/octet-stream',
    inline: ext in types,
  };
}

function json(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(body));
}

async function body(request: IncomingMessage): Promise<unknown> {
  request.setEncoding('utf8');
  let text = '';
  for await (const chunk of request) {
    text += String(chunk);
    if (Buffer.byteLength(text) > 16384) throw new ApplicationError('请求过大');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ApplicationError('JSON 无效');
  }
}

export type WebServerOptions = {
  /**
   * Serve the built page from dist/web. Disabled when only the JSON API is
   * wanted (development, where Vite serves the page).
   */
  staticPages?: boolean;
};

export async function startWeb(
  configPath: string,
  port = 0,
  options: WebServerOptions = {},
) {
  if (!Number.isInteger(port) || port < 0 || port > 65535)
    throw new ApplicationError('端口必须为 0..65535 的整数');
  const app = new TaskApplication(configPath);
  app.projects(); // Fail before listening when the configuration is invalid.
  const servePages = options.staticPages ?? true;
  const webRoot = fileURLToPath(new URL('../web/', import.meta.url));
  const index = servePages
    ? readFileSync(path.join(webRoot, 'index.html'))
    : undefined;
  const pagesDisabled = '静态页面未启用：开发时请使用 Vite 开发服务器';
  let origin = '';
  const server = createServer((request, response) => {
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    void handle(request, response).catch((error: unknown) => {
      const status =
        error instanceof ApplicationError || error instanceof SyncBusyError
          ? error.status
          : (error as NodeJS.ErrnoException).code === 'ENOENT'
            ? 404
            : 500;
      json(response, status, { ok: false, error: message(error) });
    });
  });

  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.headers.host !== new URL(origin).host)
      throw new ApplicationError('Host 不匹配', 403);
    if (!request.url?.startsWith('/') || request.url.startsWith('//'))
      throw new ApplicationError('请求路径无效');
    const url = new URL(request.url, origin);
    const method = request.method ?? 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      if (request.headers.origin !== origin)
        throw new ApplicationError('写请求必须来自同源页面', 403);
      if (
        request.headers['content-type']?.split(';')[0]?.trim() !==
        'application/json'
      )
        throw new ApplicationError('写请求必须使用 application/json');
    }
    if (method === 'GET' && url.pathname === '/api/openapi.json') {
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
      });
      response.end(readFileSync(new URL('../openapi.json', import.meta.url)));
      return;
    }
    if (url.pathname.startsWith('/api/')) {
      const result = await apiRoute(app, method, url, () => body(request));
      if (
        'bytes' in result &&
        result.bytes !== undefined &&
        result.file !== undefined
      ) {
        const mime = materialType(result.file);
        response.setHeader(
          'Content-Security-Policy',
          "default-src 'none'; sandbox",
        );
        response.writeHead(200, {
          'Content-Type': mime.type,
          'Content-Disposition': `${mime.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(path.basename(result.file)).replaceAll("'", '%27')}`,
        });
        response.end(result.bytes);
      } else json(response, 'accepted' in result ? 202 : 200, result);
      return;
    }
    if (method !== 'GET' && method !== 'HEAD')
      throw new ApplicationError('请求方法不支持', 405);
    if (url.pathname === '/api-docs' || url.pathname.startsWith('/api-docs/')) {
      const file = url.pathname.replace(/^\/api-docs\/?/, '') || 'index.html';
      const types: Record<string, string> = {
        'index.html': 'text/html; charset=utf-8',
        'init.js': 'text/javascript; charset=utf-8',
        'swagger-ui-bundle.js': 'text/javascript; charset=utf-8',
        'swagger-ui.css': 'text/css; charset=utf-8',
      };
      if (!types[file]) throw new ApplicationError('资源不存在', 404);
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
      );
      response.writeHead(200, { 'Content-Type': types[file] });
      response.end(
        method === 'HEAD'
          ? undefined
          : readFileSync(new URL(`../api-docs/${file}`, import.meta.url)),
      );
      return;
    }
    if (url.pathname === '/favicon.ico') {
      response.writeHead(204);
      response.end();
      return;
    }
    if (index === undefined) throw new ApplicationError(pagesDisabled, 404);
    if (url.pathname === '/' || url.pathname === '/index.html') {
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      response.end(method === 'HEAD' ? undefined : index);
      return;
    }
    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname.slice(1));
    } catch {
      throw new ApplicationError('路径编码无效');
    }
    if (
      !relative.startsWith('assets/') ||
      relative.split(/[\\/]/).includes('..')
    )
      throw new ApplicationError('资源不存在', 404);
    const content = readFileSync(sourcePath(webRoot, relative));
    const types: Record<string, string> = {
      '.js': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
    };
    response.writeHead(200, {
      'Content-Type':
        types[path.extname(relative)] ?? materialType(relative).type,
    });
    response.end(method === 'HEAD' ? undefined : content);
  }

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('未取得本地服务地址');
  origin = `http://127.0.0.1:${address.port}`;
  return {
    server,
    url: origin,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
