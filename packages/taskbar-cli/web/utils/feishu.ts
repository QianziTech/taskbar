/** 飞书开放平台的权限申请页：带 App ID 时直接打开「权限管理」，缺失的项可以一次勾选。 */
export function feishuGrantUrl(appId: string, scopes: string[]): string {
  const id = appId.trim();
  if (!id || !scopes.length) return '';
  return `https://open.feishu.cn/app/${id}/auth?q=${scopes.join(',')}&op_from=openapi&token_type=user`;
}
