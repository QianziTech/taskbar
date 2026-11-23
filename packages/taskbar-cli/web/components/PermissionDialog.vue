<script setup lang="ts">
import { computed, ref } from 'vue';
import BaseDialog from './BaseDialog.vue';
import type { PermissionGroup, PermissionItem } from '../lib/types';
import { feishuGrantUrl } from '../utils/feishu';

const props = defineProps<{ appId: string; groups: PermissionGroup[] }>();
const emit = defineEmits<{ close: [] }>();

const items = computed<PermissionItem[]>(() =>
  props.groups.flatMap((group) => group.items),
);
const scopes = computed(() => items.value.map((item) => item.scope));
const required = computed(
  () => items.value.filter((item) => item.need === 'required').length,
);
const appId = computed(() => props.appId.trim());
/** 没有 App ID 就拼不出申请链接，先让用户把上面的输入框填完。 */
const grantAll = computed(() => feishuGrantUrl(appId.value, scopes.value));
const grantRequired = computed(() =>
  feishuGrantUrl(
    appId.value,
    items.value.filter((item) => item.need === 'required').map((i) => i.scope),
  ),
);

const badges: Record<PermissionItem['need'], string> = {
  required: '必填',
  conditional: '按需',
  optional: '可选',
};

const copied = ref('');
async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    copied.value = what;
  } catch {
    copied.value = '复制失败，请手动选中下面的清单';
  }
  window.setTimeout(() => (copied.value = ''), 2500);
}
</script>
<template>
  <BaseDialog
    title="飞书所需权限"
    eyebrow="全局配置 · 飞书应用"
    width="820px"
    @close="emit('close')"
  >
    <p class="muted small intro">
      权限是按接口授予的，不随「多维表格」「云文档」整包下发——最容易漏的正是记录检索和
      Markdown 转原生块这两条。共 {{ scopes.length }} 项，其中必填
      {{ required }}
      项；标「按需」的只在对应动作里用到，标「可选」的缺了可以换别的做法。
    </p>

    <p v-if="!appId" class="issue" role="status">
      还没有 App ID：先在上面填好并保存，这里才能生成带 App ID
      的申请链接。权限清单可以先照着开。
    </p>
    <p v-else class="muted small">
      申请链接已带上 App ID <code>{{ appId }}</code
      >。飞书按「已发布版本」里的应用生效，链接里的 App ID 必须是同一个。
    </p>

    <section v-for="group in groups" :key="group.id" class="group">
      <header>
        <div>
          <h3>{{ group.title }}</h3>
          <p class="muted small">{{ group.detail }}</p>
        </div>
        <a
          v-if="appId"
          :href="
            feishuGrantUrl(
              appId,
              group.items.map((i) => i.scope),
            )
          "
          target="_blank"
          rel="noopener"
          >申请本组 ↗</a
        >
      </header>
      <ul class="items">
        <li v-for="item in group.items" :key="item.scope">
          <div class="line">
            <code class="scope">{{ item.scope }}</code>
            <span class="chip" :class="item.need">{{ badges[item.need] }}</span>
            <span class="purpose">{{ item.purpose }}</span>
          </div>
          <p class="muted small">
            <code>{{ item.call }}</code>
            <template v-if="item.hint"> · {{ item.hint }}</template>
          </p>
        </li>
      </ul>
    </section>

    <div class="note">
      <strong>开通之后还有三步</strong>
      <ol>
        <li>
          「版本管理与发布」创建版本并发布，未发布时报
          <code>app_unavailable</code>。
        </li>
        <li>
          回到这里重新授权一次用户身份——旧令牌的 scope 是授权那一刻的快照。
        </li>
        <li>
          用应用身份时，还要把应用加进 Base 与根文件夹的协作者（可编辑）。
        </li>
      </ol>
    </div>

    <template #footer>
      <button @click="copy(scopes.join(' '), '已复制全部 scope')">
        复制全部 scope
      </button>
      <a
        v-if="grantRequired"
        class="primary-link"
        :href="grantRequired"
        target="_blank"
        rel="noopener"
        >在飞书申请必填权限 ↗</a
      >
      <a v-if="grantAll" :href="grantAll" target="_blank" rel="noopener">
        含按需与可选（{{ scopes.length }} 项）↗
      </a>
      <button @click="emit('close')">关闭</button>
      <span v-if="copied" class="muted small" role="status">{{ copied }}</span>
    </template>
  </BaseDialog>
</template>
<style scoped>
.intro {
  margin-top: 12px;
}
.issue {
  color: var(--warning);
  font-size: 12px;
}
.group {
  border-top: 1px solid var(--line);
  padding-top: 12px;
  margin-top: 14px;
}
.group header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}
.group h3 {
  font-size: 13px;
  margin: 0;
}
.group header p {
  margin: 2px 0 0;
}
.group header a {
  flex: 0 0 auto;
  font-size: 12px;
}
.items {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: grid;
  gap: 7px;
}
.items li {
  background: #f7fafc;
  border-radius: 5px;
  padding: 7px 10px;
}
.line {
  display: flex;
  align-items: baseline;
  gap: 8px;
  flex-wrap: wrap;
}
.scope {
  font-size: 12px;
  color: #16232b;
}
.purpose {
  font-size: 12px;
}
.items p {
  margin: 3px 0 0;
}
.chip {
  font-size: 10px;
  border-radius: 9px;
  padding: 0 7px;
  border: 1px solid var(--line);
  color: var(--muted);
  white-space: nowrap;
}
.chip.required {
  border-color: #c9d8c9;
  background: #eef6f0;
  color: #2f6b46;
}
.chip.conditional {
  border-color: #e2d3c2;
  background: #fbf3e8;
  color: var(--warning);
}
.note {
  margin-top: 16px;
  border: 1px solid var(--line);
  border-radius: 6px;
  padding: 10px 13px;
  font-size: 12px;
}
.note ol {
  margin: 6px 0 0;
  padding-left: 18px;
}
.note li {
  margin: 3px 0;
}
code {
  font-family: Consolas, monospace;
  font-size: 11px;
}
</style>
