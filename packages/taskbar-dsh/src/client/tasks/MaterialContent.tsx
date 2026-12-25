import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import {
  CodeBlock,
  MarkdownText,
  MarkdownDelegateProvider,
} from '@deepseek-ai/dsh-client-ui-primitives';
import type { Call, Diagnostic } from '../../contracts.js';
import { useQuery } from '../shared/useQuery.js';
import { Issues, Notice } from '../shared/Feedback.js';
import { errorText } from '../shared/request.js';
import {
  isImage,
  isText,
  resolveMaterial,
  referencedImages,
  headingIndex,
  preserveFragments,
  type Reading,
} from './presentation.js';

const labels = {
  code: { copyLabel: '复制', copiedLabel: '已复制' },
  footnotes: '注释',
};
let diagramId = 0;

function fencedCode(code: string, language: string, meta = ''): string {
  const longest = Math.max(
    2,
    ...(code.match(/`+/g) ?? []).map((run) => run.length),
  );
  const fence = '`'.repeat(longest + 1);
  return `${fence}${language}${meta ? ` ${meta}` : ''}\n${code}\n${fence}`;
}

function Diagram({ code }: { code: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    const element = container.current!;
    const draw = async () => {
      try {
        const { default: mermaid } = await import('mermaid');
        if (!current) return;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          suppressErrorRendering: true,
        });
        const { svg } = await mermaid.render(
          `taskbar-dsh-diagram-${++diagramId}`,
          code,
        );
        if (current) {
          element.innerHTML = svg;
          setError('');
        }
      } catch (reason) {
        if (current) setError(errorText(reason));
      }
    };
    void draw();
    return () => {
      current = false;
      element.replaceChildren();
    };
  }, [code]);
  return (
    <div className="tb-diagram">
      <div ref={container} aria-label="Mermaid 图表" />
      {error && (
        <>
          <Notice error={`图表渲染失败：${error}`} />
          <CodeBlock code={code} lang="mermaid" {...labels.code} />
        </>
      )}
    </div>
  );
}

function Markdown({
  call,
  selection,
  text,
  files,
  onSelect,
}: {
  call: Call;
  selection: { project: string; task: string; path: string };
  text: string;
  files: string[];
  onSelect: (path: string) => void;
}) {
  const [images, setImages] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Diagnostic[]>([]);
  const markdown = useMemo(
    () =>
      preserveFragments(
        text.replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n/, ''),
      ),
    [text],
  );
  const requested = JSON.stringify(
    referencedImages(text, selection.path, files),
  );
  const pathImages = {
    resolve: (target: string) => {
      const path = resolveMaterial(selection.path, target);
      if (!path || !files.includes(path) || !isImage(path)) return undefined;
      return images[path];
    },
  };
  // Read only actual Markdown image destinations through the task material allowlist.
  useEffect(() => {
    const controller = new AbortController();
    for (const path of JSON.parse(requested) as string[]) {
      void call<{ dataUrl: string }>(
        'image',
        { ...selection, path },
        controller.signal,
      )
        .then(({ dataUrl }) => {
          if (!controller.signal.aborted)
            setImages((current) => ({ ...current, [path]: dataUrl }));
        })
        .catch((reason) => {
          if (!controller.signal.aborted)
            setErrors((current) => [
              ...current,
              { path, message: errorText(reason) },
            ]);
        });
    }
    return () => controller.abort();
    // This component is keyed by the material and remounts on a refresh.
  }, [call, requested, selection.project, selection.task, selection.path]);
  return (
    <>
      <Issues items={errors} label="图片读取失败" />
      <MarkdownDelegateProvider
        openFile={onSelect}
        renderCode={(fence) =>
          fence.lang === 'mermaid' ? (
            <Diagram code={fence.code} />
          ) : (
            <MarkdownDelegateProvider openFile={onSelect}>
              <MarkdownText
                text={fencedCode(fence.code, fence.lang, fence.meta)}
                labels={labels}
              />
            </MarkdownDelegateProvider>
          )
        }
      >
        <MarkdownText text={markdown} labels={labels} pathImages={pathImages} />
      </MarkdownDelegateProvider>
    </>
  );
}

export function MaterialContent({
  call,
  reading,
  reader,
  files,
  refresh,
  onSelect,
}: {
  call: Call;
  reading: Reading;
  reader: RefObject<HTMLDivElement | null>;
  files: string[];
  refresh: number;
  onSelect: (path: string) => void;
}) {
  const {
    file,
    task: { projectId: project, taskId: task },
  } = reading;
  const [anchorError, setAnchorError] = useState('');
  const image = isImage(file);
  const supported = image || isText(file);
  const selection = { project, task, path: file };
  const material = useQuery<{ text?: string; dataUrl?: string }>(
    call,
    image ? 'image' : 'read',
    selection,
    refresh,
    supported && files.includes(file),
  );
  useLayoutEffect(() => {
    const container = reader.current;
    if (!container || !material.data) return;
    setAnchorError('');
    container.scrollTop = reading.scrollTop ?? 0;
    if (!reading.anchor || reading.scrollTop !== undefined) return;
    const headings = Array.from(
      container.querySelectorAll('h1,h2,h3,h4,h5,h6'),
    );
    const index = headingIndex(
      headings.map((node) => node.textContent ?? ''),
      reading.anchor,
    );
    if (index < 0) setAnchorError(`未找到章节：${reading.anchor}`);
    else
      container.scrollTop =
        headings[index].getBoundingClientRect().top -
        container.getBoundingClientRect().top;
  }, [material.data, reading, reader]);
  return (
    <>
      <Notice error={material.error || anchorError} />
      {material.loading && <p role="status">正在读取材料…</p>}
      {!supported && <p className="tb-empty">此附件可使用“本机打开”阅读。</p>}
      {material.data?.dataUrl && (
        <img
          className="tb-image"
          src={material.data.dataUrl}
          alt={file.split('/').at(-1)}
        />
      )}
      {material.data?.text !== undefined &&
        (/\.(md|markdown)$/i.test(file) ? (
          <Markdown
            key={`${file}/${refresh}`}
            call={call}
            selection={selection}
            text={material.data.text}
            files={files}
            onSelect={onSelect}
          />
        ) : (
          <pre className="tb-source">{material.data.text}</pre>
        ))}
    </>
  );
}
