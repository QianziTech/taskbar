/**
 * 把用户能拿到的东西（浏览器地址栏链接、复制链接、裸 token）解析为可用资源标识，
 * 避免让用户手工区分 app_token / table_id / folder_token。
 */
export type FeishuResourceKind =
  | 'base'
  | 'folder'
  | 'docx'
  | 'wiki'
  | 'sheet'
  | 'file'
  | 'unknown';

export interface FeishuInput {
  kind: FeishuResourceKind;
  token: string;
  tableId?: string;
  /** 链接里的租户域名，用于推导正文地址前缀 */
  domain?: string;
}

const allowedHost = /^(?:[a-z0-9-]+\.)?(?:feishu\.cn|larksuite\.com)$/i;
const bareToken = /^[A-Za-z0-9_-]{6,}$/;
const tableId = /^tbl[A-Za-z0-9]+$/;

function host(hostname: string, raw: string): string {
  if (!allowedHost.test(hostname)) throw new Error(`不是飞书地址: ${raw}`);
  return hostname.toLowerCase();
}

/**
 * @param raw 链接或裸 token
 * @param expect 期望的资源类型；base 也接受 wiki 节点（解析后判断），folder 只接受文件夹
 */
export function parseFeishuInput(
  raw: string,
  expect: 'base' | 'folder' = 'base',
): FeishuInput {
  const value = raw
    .trim()
    .replace(/^[<"'\s]+|[>"'\s]+$/g, '')
    .trim();
  if (!value) throw new Error('请粘贴飞书链接或资源标识');
  if (/^https?:\/\//i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      throw new Error(`链接格式无效: ${value}`);
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:')
      throw new Error('只接受飞书 https 链接');
    const domain = host(url.hostname, value);
    const parts = url.pathname.split('/').filter(Boolean);
    const [head, second, third] = parts;
    const token = (index: number) => {
      const item = parts[index];
      if (!item) throw new Error(`链接缺少资源标识: ${value}`);
      return item;
    };
    if (head === 'base' || head === 'bitable') {
      const result: FeishuInput = {
        kind: 'base',
        token: token(1),
        domain,
      };
      const query = url.searchParams.get('table');
      if (query) result.tableId = query;
      return result;
    }
    if (head === 'wiki') return { kind: 'wiki', token: token(1), domain };
    if (head === 'drive' && second === 'folder')
      return { kind: 'folder', token: token(2), domain };
    if (head === 'docx' || head === 'docs')
      return { kind: 'docx', token: token(1), domain };
    if (head === 'sheets') return { kind: 'sheet', token: token(1), domain };
    if (head === 'file') return { kind: 'file', token: token(1), domain };
    throw new Error(
      `无法识别链接类型${third ? ` (${head}/${second}/${third})` : ` (${head})`}；请用多维表格或文件夹链接`,
    );
  }
  if (tableId.test(value)) {
    if (expect === 'folder') throw new Error('这是数据表 ID，不是文件夹链接');
    return { kind: 'base', token: value, tableId: value };
  }
  if (!bareToken.test(value))
    throw new Error(`不是有效的飞书链接或资源标识: ${value}`);
  if (expect === 'folder') return { kind: 'folder', token: value };
  return { kind: 'unknown', token: value };
}

/** 由链接域名或已保存的租户域名生成正文地址前缀 */
export function documentUrlBase(domain: string): string {
  const clean = host(domain, domain);
  return `https://${clean}/docx/`;
}
