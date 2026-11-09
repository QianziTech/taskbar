import MarkdownIt from 'markdown-it';

export function materialUrl(
  projectId: string,
  taskId: string,
  path: string,
): string {
  return `/api/material?${new URLSearchParams({ projectId, taskId, path })}`;
}

export function renderMarkdown(
  source: string,
  currentPath: string,
  files: string[],
  projectId: string,
  taskId: string,
): string {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: false });
  function resolve(link: string): string | undefined {
    if (link.startsWith('#')) return link;
    if (/^https?:\/\//i.test(link)) return link;
    if (/^[a-z][a-z\d+.-]*:|^[/\\]/i.test(link)) return undefined;
    try {
      const local = new URL(
        link.replaceAll('\\', '/'),
        `https://taskbar.invalid/${currentPath.split('/').map(encodeURIComponent).join('/')}`,
      );
      const relative = decodeURIComponent(local.pathname.slice(1));
      return files.includes(relative)
        ? materialUrl(projectId, taskId, relative) + local.hash
        : undefined;
    } catch {
      return undefined;
    }
  }
  md.renderer.rules.link_open = (tokens, index, options, env, self) => {
    const token = tokens[index]!;
    const href = resolve(String(token.attrGet('href') ?? ''));
    if (href) {
      token.attrSet('href', href);
      if (/^https?:/.test(href)) {
        token.attrSet('target', '_blank');
        token.attrSet('rel', 'noopener noreferrer');
      }
    } else {
      token.attrs = [
        ['class', 'unavailable-link'],
        ['title', '此引用未选入材料范围或链接不受支持'],
      ];
    }
    return self.renderToken(tokens, index, options);
  };
  md.renderer.rules.image = (tokens, index, options, env, self) => {
    const token = tokens[index]!;
    const original = String(token.attrGet('src') ?? '');
    const src = resolve(original);
    // Only selected local raster images are previewed. External and executable formats remain links/text.
    if (
      !src?.startsWith('/api/material?') ||
      !/\.(png|jpe?g|gif|webp|avif)(?:[?#]|$)/i.test(original)
    )
      return `<span class="unavailable-link">[图片未预览：${md.utils.escapeHtml(original)}]</span>`;
    token.attrSet('src', src);
    token.attrSet('alt', token.content);
    token.attrSet('loading', 'lazy');
    return self.renderToken(tokens, index, options);
  };
  return md.render(
    source.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, ''),
  );
}
