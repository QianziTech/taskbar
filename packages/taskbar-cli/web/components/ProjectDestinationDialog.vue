<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { api } from '../lib/client';
import type {
  FeishuDrive,
  FeishuInspection,
  FeishuSettings,
} from '../lib/types';

const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ close: []; saved: [] }>();

const settings = ref<FeishuSettings>();
const baseLink = ref('');
const folderLink = ref('');
const tableId = ref('');
const createMissing = ref(false);
const inspection = ref<FeishuInspection>();
const error = ref('');
const notice = ref('');
const busy = ref('');
const checked = ref<{ ok: boolean; message: string }>();
/** 已保存的目的地快照，用来判断表单是否还有未保存的改动。 */
const saved = ref({ base: '', folder: '', table: '' });

/**
 * 链接或裸 token 都归一成资源 ID："同一目的地换种写法"不算改动，
 * 真正换了表格时才让旧表 ID 失效。表 ID 不跨多维表格通用。
 */
function tokenOf(value: string, kind: 'base' | 'folder'): string {
  const text = value.trim();
  if (!text) return '';
  const pattern =
    kind === 'base' ? /\/(?:base|wiki)\/([\w-]+)/ : /\/folder\/([\w-]+)/;
  return text.match(pattern)?.[1] ?? text;
}

function sameBase(left: string, right: string): boolean {
  return tokenOf(left, 'base') === tokenOf(right, 'base');
}

/** 换多维表格时同步丢掉旧表 ID，避免带着旧 ID 读取或保存。 */
function useBase(link: string) {
  if (!sameBase(link, baseLink.value)) {
    tableId.value = '';
    inspection.value = undefined;
    createMissing.value = false;
    checked.value = undefined;
  }
  baseLink.value = link;
}

// 手输/粘贴链接时同样要让旧表 ID 失效，否则会报"该多维表格没有数据表 tbl..."。
watch(baseLink, (value) => {
  if (sameBase(value, saved.value.base)) return;
  tableId.value = '';
  inspection.value = undefined;
  createMissing.value = false;
  checked.value = undefined;
});

const dirty = computed(() => {
  const snapshot = saved.value;
  return (
    !sameBase(baseLink.value, snapshot.base) ||
    tokenOf(folderLink.value, 'folder') !==
      tokenOf(snapshot.folder, 'folder') ||
    tableId.value.trim() !== snapshot.table
  );
});

/** 飞书缺权限的报错里带申请链接，单独摘出来做成可点的入口。 */
const errorGrant = computed(() => grantOf(error.value));

/** 有权限缺口时只留"哪个接口、什么错误码"，重复的英文原文交给下面一行概括。 */
const errorSummary = computed(() => {
  if (!errorGrant.value) return error.value;
  return error.value.split(/Access denied\.|应用尚未开通/)[0]?.trim() ?? '';
});

// 直接选择：只读列目录，按文件夹逐层进入，选中表格或文件夹后回填到输入框。
const picker = ref<'' | 'base' | 'folder'>('');
const drive = ref<FeishuDrive>();
const trail = ref<{ token: string; name: string }[]>([]);
const picking = ref('');
const pickerError = ref('');
const createName = ref('');

const createLabel = computed(() => {
  if (picking.value === 'create') return '新建中…';
  return picker.value === 'base' ? '新建并写入字段' : '新建文件夹';
});

/** 飞书缺权限的报错里带申请链接，摘出来做成可点的入口（两处提示共用）。 */
function grantOf(text: string) {
  const url = text.match(/https:\/\/open\.feishu\.cn\/\S+?(?=\s|$)/)?.[0] ?? '';
  const scopes =
    text
      .match(/required: \[([^\]]+)\]/)?.[1]
      ?.split(',')
      .map((item) => item.trim())
      .filter(Boolean) ?? [];
  return url ? { url, scopes } : null;
}

const pickerGrant = computed(() => grantOf(pickerError.value));

/** 在当前浏览位置新建；建完直接回填链接，用户不必再回飞书找。 */
async function createHere() {
  const name = createName.value.trim();
  if (!name || !picker.value) return;
  picking.value = 'create';
  pickerError.value = '';
  const parent = trail.value.at(-1)?.token;
  try {
    if (picker.value === 'base') {
      const created = await api.createDriveBase({
        name,
        ...(parent === undefined ? {} : { folder: parent }),
      });
      useBase(created.url ?? created.appToken);
      createName.value = '';
      picker.value = '';
      notice.value =
        `已新建「${created.name}」，写入 ${created.created.length} 个受管字段` +
        (created.removed.length
          ? `，已移除飞书默认表 ${created.removed.join('、')}`
          : '') +
        (created.residue.length
          ? `；默认表 ${created.residue.join('、')} 未能删除，请手工清理`
          : '') +
        (created.missing.length
          ? `；仍缺 ${created.missing.length} 个：${created.missing.join('、')}`
          : '') +
        (folderLink.value.trim()
          ? ''
          : '。还差文档根文件夹，点「从账号选择文件夹」继续');
    } else {
      const created = await api.createDriveFolder({
        name,
        ...(parent === undefined ? {} : { parent }),
      });
      folderLink.value = created.url ?? created.token;
      createName.value = '';
      picker.value = '';
      notice.value = `已新建文件夹「${created.name}」并填入根目录链接`;
    }
    if (baseLink.value.trim() && folderLink.value.trim()) await runInspect();
  } catch (reason) {
    pickerError.value = reasonText(reason);
  } finally {
    picking.value = '';
  }
}

/** fetch 包装会把错误包成 Error，直接拼字符串会带出 "Error: " 前缀。 */
function reasonText(reason: unknown): string {
  const text = reason instanceof Error ? reason.message : String(reason);
  return text.replace(/^Error:\s*/, '');
}

async function openPicker(kind: 'base' | 'folder') {
  picker.value = kind;
  trail.value = [];
  pickerError.value = '';
  await loadDrive();
}

async function loadDrive(token?: string) {
  picking.value = 'load';
  pickerError.value = '';
  try {
    drive.value = await api.browseDrive(token);
  } catch (reason) {
    pickerError.value = reasonText(reason);
  } finally {
    picking.value = '';
  }
}

function enterFolder(token: string, name: string) {
  trail.value.push({ token, name });
  void loadDrive(token);
}

function goUp() {
  trail.value.pop();
  void loadDrive(trail.value.at(-1)?.token);
}

function pickFolder(entry: {
  token: string;
  name: string;
  url: string | null;
}) {
  folderLink.value = entry.url ?? entry.token;
  picker.value = '';
  pickerError.value = '';
}

function pickCurrentFolder() {
  if (drive.value?.folder) pickFolder(drive.value.folder);
}

async function pick(entry: {
  token: string;
  name: string;
  kind: 'folder' | 'base';
  url: string | null;
}) {
  if (entry.kind === 'folder') {
    if (picker.value === 'folder') pickFolder(entry);
    else enterFolder(entry.token, entry.name);
    return;
  }
  if (picker.value !== 'base') return;
  useBase(entry.url ?? entry.token);
  picker.value = '';
  // 两个链接都齐了才自动读取，否则先让用户补另一个。
  if (folderLink.value.trim()) await runInspect();
}

const destination = computed(() => settings.value?.destination);
const missing = computed(() => inspection.value?.mapping.missing ?? []);
const bound = computed(() => {
  const ids = inspection.value?.mapping.fieldIds ?? {};
  return Object.entries(ids)
    .map(([key, id]) => ({
      key,
      name: inspection.value?.fields.find((f) => f.id === id)?.name ?? id,
    }))
    .sort((a, b) => a.key.localeCompare(b.key));
});
const unbound = computed(
  () => inspection.value?.fields.filter((field) => !field.key) ?? [],
);

async function load() {
  busy.value = 'load';
  error.value = '';
  try {
    const value = await api.feishu(props.projectId);
    settings.value = value;
    // 先记快照再回填：回填会改动 baseLink，快照必须已经是新值，
    // 否则 watch 会把刚从配置里读出的 tableId 当成旧 ID 清掉。
    saved.value = {
      base: value.destination.baseUrl ?? '',
      folder: value.destination.folderUrl ?? '',
      table: value.destination.tableId ?? '',
    };
    // 已有目的地时回填链接，避免"修改"要重新找两个地址。
    if (value.destination.tableId) {
      if (!baseLink.value && value.destination.baseUrl)
        baseLink.value = value.destination.baseUrl;
      if (!folderLink.value && value.destination.folderUrl)
        folderLink.value = value.destination.folderUrl;
      if (!tableId.value) tableId.value = value.destination.tableId;
      notice.value = `当前目的地：${value.destination.appToken} / ${value.destination.tableId}`;
    }
  } catch (reason) {
    error.value = reasonText(reason);
  } finally {
    busy.value = '';
  }
}

async function runInspect() {
  busy.value = 'inspect';
  error.value = '';
  try {
    inspection.value = await api.inspectDestination({
      base: baseLink.value,
      folder: folderLink.value,
      ...(tableId.value ? { tableId: tableId.value } : {}),
    });
    tableId.value = inspection.value.table?.id ?? '';
  } catch (reason) {
    error.value = reasonText(reason);
  } finally {
    busy.value = '';
  }
}

async function apply() {
  busy.value = 'apply';
  error.value = '';
  try {
    const result = await api.importDestination({
      projectId: props.projectId,
      base: baseLink.value,
      folder: folderLink.value,
      ...(tableId.value ? { tableId: tableId.value } : {}),
      enabled: true,
      createMissingFields: createMissing.value,
    });
    inspection.value = result.inspection;
    createMissing.value = false;
    checked.value = undefined;
    notice.value = `已保存并启用${result.created.length ? `，新建字段 ${result.created.length} 个` : ''}`;
    emit('saved');
    await load();
  } catch (reason) {
    error.value = reasonText(reason);
  } finally {
    busy.value = '';
  }
}

// 检查连接读的是已保存的配置，不看表单输入；有未保存改动时先拦住，
// 否则用户会以为"检查的是刚填的地址"。
async function check() {
  if (dirty.value) return;
  busy.value = 'check';
  error.value = '';
  try {
    const result = await api.checkFeishu(props.projectId);
    checked.value = {
      ok: result.diagnostic?.ok ?? false,
      message: result.diagnostic?.message ?? '未返回诊断',
    };
  } catch (reason) {
    checked.value = { ok: false, message: reasonText(reason) };
  } finally {
    busy.value = '';
  }
}

function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close');
}
onMounted(() => {
  void load();
  document.addEventListener('keydown', onKey);
});
onUnmounted(() => document.removeEventListener('keydown', onKey));
</script>
<template>
  <div class="backdrop" role="presentation" @click.self="emit('close')">
    <div
      class="dialog"
      role="dialog"
      aria-modal="true"
      aria-labelledby="destination-title"
    >
      <header>
        <div>
          <div class="eyebrow">项目设置 · {{ projectId }}</div>
          <h2 id="destination-title">飞书目的地</h2>
        </div>
        <button class="close" aria-label="关闭" @click="emit('close')">
          ✕
        </button>
      </header>

      <p class="muted small">
        粘贴多维表格和文件夹链接即可，向导会解析
        token、读取表与字段并自动映射，不需要手抄 Base token 或
        field_id。凭据在左侧「全局配置」里统一设置。
      </p>
      <p v-if="error" class="alert" role="alert">{{ errorSummary }}</p>
      <p v-if="errorGrant" class="muted small">
        缺少应用权限：{{ errorGrant.scopes.join('、') || '见上' }} ·
        <a :href="errorGrant.url" target="_blank" rel="noopener"
          >去开放平台开通 ↗</a
        >
        （开通后需重新发布版本；在此之前仍可先粘贴链接）
      </p>
      <p v-if="notice" class="notice" role="status">{{ notice }}</p>

      <div class="grid">
        <label
          >多维表格链接<input
            v-model="baseLink"
            placeholder="https://<租户>.feishu.cn/base/xxxx"
            spellcheck="false"
        /></label>
        <label
          >文档根文件夹链接<input
            v-model="folderLink"
            placeholder="https://<租户>.feishu.cn/drive/folder/xxxx"
            spellcheck="false"
        /></label>
      </div>
      <div class="row">
        <button :disabled="busy === 'inspect'" @click="runInspect">
          {{ busy === 'inspect' ? '读取中…' : '读取表与字段' }}
        </button>
        <button :disabled="picking === 'load'" @click="openPicker('base')">
          从账号选择表格
        </button>
        <button :disabled="picking === 'load'" @click="openPicker('folder')">
          从账号选择文件夹
        </button>
        <span v-if="destination?.tableId" class="muted small">
          当前 {{ destination.appToken }} / {{ destination.tableId }} · 已映射
          {{ destination.mappedFields }} 个字段 ·
          {{ destination.enabled ? '已启用' : '未启用' }}
        </span>
      </div>

      <div v-if="picker" class="picker">
        <header class="picker-head">
          <strong>{{
            picker === 'base' ? '选择多维表格' : '选择根文件夹'
          }}</strong>
          <span class="muted small">
            {{
              trail.length ? trail.map((i) => i.name).join(' / ') : '我的空间'
            }}
          </span>
          <button class="link" @click="picker = ''">收起</button>
        </header>
        <div class="create">
          <input
            v-model="createName"
            :placeholder="
              picker === 'base'
                ? '新建多维表格名称，如「TaskBar 任务看板」'
                : '新建文件夹名称，如「TaskBar 资料」'
            "
          />
          <button
            :disabled="!createName.trim() || picking === 'create'"
            @click="createHere"
          >
            {{ createLabel }}
          </button>
        </div>
        <p class="muted small">
          {{
            picker === 'base'
              ? '会新建多维表格并一次建好「任务」表与全部受管列（「任务标题」作为首列索引列，单选列带选项），同时清掉飞书自带的默认数据表；建完自动读取。'
              : '会在当前目录新建文件夹，并用它作为本项目的文档根目录。'
          }}
        </p>
        <p v-if="pickerError" class="issue" role="alert">{{ pickerError }}</p>
        <p v-if="pickerGrant" class="muted small">
          缺少应用权限：{{ pickerGrant.scopes.join('、') || '见上' }} ·
          <a :href="pickerGrant.url" target="_blank" rel="noopener"
            >去开放平台开通 ↗</a
          >
        </p>
        <div v-if="!pickerError && drive?.permission" class="permission">
          <p class="issue">{{ drive.message }}</p>
          <p class="muted small">
            需要的权限：{{ drive.permission.scopes.join('、') }}
          </p>
          <a
            v-if="drive.permission.grantUrl"
            :href="drive.permission.grantUrl"
            target="_blank"
            rel="noopener"
            >去开放平台开通 ↗</a
          >
          <p class="muted small">
            开通后需重新发布版本，再点下面的「重新读取」。也可以直接粘贴链接。
          </p>
          <button @click="loadDrive(trail.at(-1)?.token)">重新读取</button>
        </div>
        <template v-if="!pickerError && !drive?.permission">
          <ul class="entries">
            <li v-if="trail.length">
              <button class="entry up" @click="goUp">↑ 返回上一级</button>
            </li>
            <li
              v-for="entry in drive?.entries ?? []"
              :key="`${entry.kind}:${entry.token}`"
            >
              <button
                class="entry"
                :disabled="picker === 'folder' && entry.kind === 'base'"
                :title="
                  picker === 'folder' && entry.kind === 'base'
                    ? '这里只能选文件夹'
                    : entry.token
                "
                @click="pick(entry)"
              >
                <span class="kind">{{
                  entry.kind === 'folder' ? '文件夹' : '表格'
                }}</span>
                <span class="name">{{ entry.name }}</span>
              </button>
            </li>
          </ul>
          <p v-if="drive && !drive.entries.length" class="muted small">
            这个位置没有可选的{{
              picker === 'base' ? '多维表格' : '文件夹'
            }}；换个目录试试。
          </p>
          <p v-if="drive?.ignored" class="muted small">
            同目录另有
            {{ drive.ignored }} 个文档或文件，不能作为目的地，已略过。
          </p>
          <button
            v-if="picker === 'folder' && trail.length && drive?.folder"
            @click="pickCurrentFolder"
          >
            就用当前文件夹：{{ drive.folder.name }}
          </button>
        </template>
      </div>

      <div v-if="inspection" class="inspection">
        <p>
          <strong>{{ inspection.base.name }}</strong> · 文件夹
          {{ inspection.folder.name }} · 正文前缀
          <code>{{ inspection.documentUrlBase }}</code>
        </p>
        <p v-for="(issue, i) in inspection.issues" :key="i" class="issue">
          {{ issue }}
        </p>
        <label v-if="inspection.tables.length > 1" class="inline">
          任务表
          <select v-model="tableId" @change="runInspect">
            <option value="">请选择</option>
            <option v-for="t in inspection.tables" :key="t.id" :value="t.id">
              {{ t.name }}（{{ t.id }}）
            </option>
          </select>
        </label>
        <p v-if="inspection.table" class="muted small">
          已自动映射 {{ bound.length }} 个字段：
          <span v-for="item in bound" :key="item.key" class="chip"
            >{{ item.name }} → {{ item.key }}</span
          >
        </p>
        <p v-if="missing.length" class="issue">
          缺少受管字段：{{ missing.join('、') }}
        </p>
        <label v-if="missing.length" class="inline">
          <input
            v-model="createMissing"
            type="checkbox"
          />同意在飞书表中创建这些字段（会写远端结构）
        </label>
        <details v-if="unbound.length" class="fallback">
          <summary>
            {{ unbound.length }} 个未识别的远端字段（不会写入，可手工删除）
          </summary>
          <p class="muted small">
            {{ unbound.map((f) => `${f.name}(${f.id})`).join('、') }}
          </p>
        </details>
      </div>

      <footer>
        <button
          class="primary"
          :disabled="busy === 'apply' || !inspection?.table"
          @click="apply"
        >
          {{ busy === 'apply' ? '保存中…' : '保存并启用' }}
        </button>
        <button
          :disabled="!destination?.tableId || busy === 'check' || dirty"
          :title="
            dirty
              ? '表单还有未保存的改动，检查连接只读取已保存的目的地'
              : '只读取已保存目的地的字段与目录'
          "
          @click="check"
        >
          {{ busy === 'check' ? '检查中…' : '检查连接' }}
        </button>
        <button @click="emit('close')">关闭</button>
        <span v-if="dirty" class="muted small"
          >表单还有未保存的改动：先「保存并启用」，再检查连接</span
        >
        <span
          v-if="checked"
          :class="checked.ok ? 'ok' : 'issue'"
          class="check-result"
          >{{ checked.message }}</span
        >
      </footer>
    </div>
  </div>
</template>
<style scoped>
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 30;
  background: rgb(32 55 68 / 42%);
  display: grid;
  place-items: center;
  padding: 24px;
}
.dialog {
  background: white;
  border-radius: 10px;
  width: min(760px, 100%);
  max-height: calc(100vh - 48px);
  overflow: auto;
  padding: 22px 24px 18px;
  box-shadow: 0 18px 60px #16232b40;
}
header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
}
header h2 {
  font-size: 18px;
  margin-top: 4px;
}
.close {
  border: 0;
  background: none;
  font-size: 16px;
  cursor: pointer;
  color: var(--muted);
}
.eyebrow {
  font-size: 11px;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--muted);
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 16px;
  margin-top: 12px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
}
label.inline {
  flex-direction: row;
  align-items: center;
  gap: 8px;
  color: inherit;
  margin: 8px 0;
}
label.inline input[type='checkbox'] {
  width: auto;
}
input,
select {
  padding: 7px 9px;
  border: 1px solid var(--line);
  border-radius: 4px;
  font-size: 13px;
  color: #16232b;
  background: white;
  width: 100%;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  flex-wrap: wrap;
}
.inspection {
  border-top: 1px solid var(--line);
  margin-top: 16px;
  padding-top: 14px;
}
.chip {
  display: inline-block;
  background: #f2f5f7;
  border-radius: 10px;
  padding: 1px 8px;
  margin: 2px 4px 2px 0;
  font-size: 11px;
}
.issue {
  color: var(--warning);
  font-size: 12px;
}
.ok {
  color: #2f6b46;
  font-size: 12px;
}
.notice {
  background: #eef6f0;
  border: 1px solid #bcd9c5;
  padding: 8px 11px;
  border-radius: 4px;
  font-size: 12px;
  margin: 10px 0;
}
.fallback {
  margin-top: 10px;
  font-size: 12px;
}
.picker {
  margin-top: 14px;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 12px 14px;
  background: #fbfdfe;
}
.picker-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 8px;
}
.picker-head .link {
  margin-left: auto;
  background: none;
  border: 0;
  color: var(--accent);
  cursor: pointer;
  font-size: 12px;
}
.create {
  display: flex;
  gap: 8px;
  margin-bottom: 6px;
}
.create input {
  flex: 1 1 auto;
  min-width: 0;
}
.create button {
  flex: 0 0 auto;
  white-space: nowrap;
}
.entries {
  list-style: none;
  margin: 0;
  padding: 0;
  max-height: 240px;
  overflow: auto;
}
.entry {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: 4px;
  padding: 7px 8px;
  font-size: 13px;
  cursor: pointer;
}
.entry:hover:not(:disabled) {
  background: #eef4f8;
}
.entry:disabled {
  cursor: default;
  color: var(--muted);
}
.entry .kind {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 0 7px;
}
.entry .name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.permission {
  display: grid;
  gap: 6px;
  justify-items: start;
  font-size: 12px;
}
.permission a {
  color: var(--accent);
}
.fallback summary {
  cursor: pointer;
  color: var(--muted);
}
footer {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  margin-top: 18px;
  padding-top: 14px;
  border-top: 1px solid var(--line);
}
.check-result {
  flex-basis: 100%;
}
code {
  font-family: Consolas, monospace;
  font-size: 11px;
}
@media (max-width: 760px) {
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
