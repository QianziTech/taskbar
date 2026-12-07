import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { fieldTypes, type FieldName } from './config.js';
import {
  FeishuClient,
  FeishuError,
  identifier,
  object,
  rows,
  type ObjectData,
  type Json,
} from './client.js';
import type { FeishuTaskState } from '../../sync-state.js';

function cell(value: Json | undefined): Json {
  if (Array.isArray(value))
    return value
      .map((item) =>
        typeof item === 'object' && item ? (object(item).text ?? '') : item,
      )
      .join('');
  return value ?? null;
}
export class Records {
  readonly base: string;
  private fields = new Map<FieldName, ObjectData>();
  /**
   * 允许写入新选项的列。飞书在写入未知单选值时会自动创建选项，看板状态
   * 随任务生命周期扩展（新增「已归档」等），因此这一列不做受控词表校验；
   * 发布状态、优先级仍是固定词表，写错直接报错。
   */
  private readonly openOptions = new Set<FieldName>(['display_state']);
  constructor(private client: FeishuClient) {
    const c = client.config;
    this.base = `/bitable/v1/apps/${c.appToken}/tables/${c.tableId}`;
  }
  async schema() {
    const all = await this.client.list(`${this.base}/fields?page_size=100`);
    for (const [key, id] of Object.entries(this.client.config.fieldIds)) {
      const name = key as FieldName;
      const field = all.find((item) => item.field_id === id);
      if (!field || field.type !== fieldTypes[name])
        throw new FeishuError(
          `字段 ${key} (${id}) 不存在或类型不符，需要类型 ${fieldTypes[name]}`,
        );
      identifier(field.field_name);
      this.fields.set(name, field);
    }
  }
  /**
   * 只读探测：读一条记录即可确认当前身份能否检索任务表。
   * 字段可读不等于记录可读——缺 base:record:retrieve 时只有走到这里才会暴露。
   */
  async probe() {
    await this.client.request('GET', `${this.base}/records?page_size=1`);
  }
  values(values: Partial<Record<FieldName, Json>>): ObjectData {
    const result: ObjectData = {};
    for (const [key, value] of Object.entries(values)) {
      const field = this.fields.get(key as FieldName);
      if (!field || value === undefined) continue;
      if (
        field.type === 3 &&
        value !== null &&
        !this.openOptions.has(key as FieldName) &&
        !rows(object(field.property ?? {}).options ?? []).some(
          (option) => option.name === value,
        )
      )
        throw new FeishuError(
          `字段 ${key} 缺少预先配置的单选值: ${String(value)}`,
        );
      result[identifier(field.field_name)] = value;
    }
    return result;
  }
  async find(
    projectId: string,
    taskId: string,
  ): Promise<ObjectData | undefined> {
    const filter = {
      conjunction: 'and',
      conditions: [
        ['project_id', projectId],
        ['task_id', taskId],
      ].map(([key, value]) => ({
        field_name: identifier(this.fields.get(key as FieldName)?.field_name),
        operator: 'is',
        value: [value!],
      })),
    };
    const records = await this.client.list(
      `${this.base}/records/search?page_size=500`,
      'items',
      { filter },
    );
    if (records.length > 1)
      throw new FeishuError(
        `存在重复任务记录: ${projectId}/${taskId}，请先处理重复行`,
      );
    const record = records[0];
    if (record)
      for (const [key, value] of [
        ['project_id', projectId],
        ['task_id', taskId],
      ])
        if (
          cell(
            object(record.fields)[
              identifier(this.fields.get(key as FieldName)?.field_name)
            ],
          ) !== value
        )
          throw new FeishuError('返回记录身份不符，停止发布');
    return record;
  }
  logical(record: ObjectData | undefined, key: FieldName): Json {
    if (!record) return null;
    const field = this.fields.get(key);
    return field
      ? (object(record.fields)[identifier(field.field_name)] ?? null)
      : null;
  }
  async ensure(
    projectId: string,
    taskId: string,
    values: Partial<Record<FieldName, Json>>,
    state: FeishuTaskState,
    save: () => void,
    known?: ObjectData,
  ) {
    let record = known ?? (await this.find(projectId, taskId));
    if (!record) {
      if (state.recordId) delete state.recordId;
      state.recordRequest ??= {
        token: randomUUID(),
        fields: this.values({
          project_id: projectId,
          task_id: taskId,
          ...values,
        }),
      };
      save();
      const data = await this.client.request(
        'POST',
        `${this.base}/records/batch_create?client_token=${state.recordRequest.token}`,
        { records: [{ fields: state.recordRequest.fields }] },
        true,
      );
      record = rows(data.records)[0];
      if (!record) throw new FeishuError('创建记录响应缺少记录，需重新查询');
    }
    state.recordId = identifier(record.record_id);
    delete state.recordRequest;
    save();
    return record;
  }
  async update(record: ObjectData, values: Partial<Record<FieldName, Json>>) {
    const current = object(record.fields);
    const changes = Object.fromEntries(
      Object.entries(this.values(values)).filter(
        ([key, value]) => !isDeepStrictEqual(cell(current[key]), value),
      ),
    );
    if (Object.keys(changes).length)
      await this.client.request(
        'POST',
        `${this.base}/records/batch_update`,
        {
          records: [
            { record_id: identifier(record.record_id), fields: changes },
          ],
        },
        true,
      );
  }
}
