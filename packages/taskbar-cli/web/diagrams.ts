import type { Mermaid } from 'mermaid';

let renderer: Promise<Mermaid> | undefined;
let nextDiagramId = 0;

function loadMermaid(): Promise<Mermaid> {
  return (renderer ??= import('mermaid').then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
    });
    return mermaid;
  }));
}

export async function renderDiagrams(
  container: HTMLElement,
  isCurrent: () => boolean,
): Promise<void> {
  const blocks = container.querySelectorAll<HTMLElement>(
    'pre > code.language-mermaid',
  );
  for (const code of blocks) {
    if (!isCurrent()) return;
    const pre = code.parentElement!;
    try {
      const mermaid = await loadMermaid();
      if (!isCurrent()) return;
      const { svg } = await mermaid.render(
        `taskbar-diagram-${++nextDiagramId}`,
        code.textContent ?? '',
      );
      if (!isCurrent() || !container.contains(code)) return;
      const diagram = document.createElement('div');
      diagram.className = 'mermaid-diagram';
      diagram.innerHTML = svg;
      pre.replaceWith(diagram);
    } catch (error) {
      if (!isCurrent() || !container.contains(code)) return;
      const message = document.createElement('p');
      message.className = 'diagram-error';
      message.setAttribute('role', 'status');
      message.textContent = `图表渲染失败：${error instanceof Error ? error.message : String(error)}`;
      pre.after(message);
    }
  }
}
