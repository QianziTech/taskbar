import { Context } from '@deepseek-ai/cordis';
import * as Include from '@deepseek-ai/cordis-plugin-include';
import yaml from 'js-yaml';

// DSH 0.2.3 exposes its YAML parser directly; 0.2.2 exposes the js-yaml schema.
const include: {
  parseEntryYaml?: (source: string) => unknown;
  entryListSchema?: yaml.Schema;
} = Include;

export function parseProfileYaml(source: string): unknown {
  if (include.parseEntryYaml) return include.parseEntryYaml(source);
  if (include.entryListSchema)
    return yaml.load(source, { schema: include.entryListSchema });
  throw new Error('当前 DSH 未提供受支持的 profile YAML 解析接口');
}

export function rootContext(ctx: Context): Context {
  const symbol: unknown = Reflect.get(Context, 'root');
  const root: unknown = Reflect.get(
    ctx,
    typeof symbol === 'symbol' ? symbol : 'root',
  );
  if (!(root instanceof Context)) throw new Error('无法取得 DSH 根 Context');
  return root;
}
