<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { api } from '../api/client';
import type { FeishuInspection, FeishuSettings } from '../api/types';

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
    error.value = String(reason);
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
    error.value = String(reason);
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
    notice.value = `已保存并启用${result.created.length ? `，新建字段 ${result.created.length} 个` : ''}`;
    emit('saved');
    await load();
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function check() {
  busy.value = 'check';
  error.value = '';
  try {
    const result = await api.checkFeishu(props.projectId);
    checked.value = {
      ok: result.diagnostic?.ok ?? false,
      message: result.diagnostic?.message ?? '未返回诊断',
    };
  } catch (reason) {
    checked.value = { ok: false, message: String(reason) };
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
      <p v-if="error" class="alert" role="alert">{{ error }}</p>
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
        <span v-if="destination?.tableId" class="muted small">
          当前 {{ destination.appToken }} / {{ destination.tableId }} · 已映射
          {{ destination.mappedFields }} 个字段 ·
          {{ destination.enabled ? '已启用' : '未启用' }}
        </span>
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
          <summary>{{ unbound.length }} 个未识别的远端字段</summary>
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
          :disabled="!destination?.tableId || busy === 'check'"
          @click="check"
        >
          {{ busy === 'check' ? '检查中…' : '检查连接' }}
        </button>
        <button @click="emit('close')">关闭</button>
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
