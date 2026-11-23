<script setup lang="ts">
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue';
import { api } from '../lib/client';
import PermissionDialog from './PermissionDialog.vue';
import type { FeishuIntegration, FeishuLogin } from '../lib/types';

// 全局配置只放跨项目的东西：凭据、身份、权限清单。
// 以后接其他渠道时，在这里追加一个 section 即可，不需要再改侧栏入口。
const emit = defineEmits<{ configureProject: [projectId: string] }>();

const settings = ref<FeishuIntegration>();
const form = reactive({
  appId: '',
  identity: 'app' as 'app' | 'user',
  tenantDomain: '',
  appSecret: '',
});
const error = ref('');
const notice = ref('');
const busy = ref('');
const login = ref<FeishuLogin>();
const tokenInput = ref('');
const showTokenFallback = ref(false);
const identity = computed(() => settings.value?.credentials);
let active = true;

// 「查看所需权限」弹窗：清单来自后端 permissions.ts，申请链接在这里按当前
// App ID 拼，没填 App ID 时只展示清单。
const showPermissions = ref(false);
const permissions = computed(() => settings.value?.permissions ?? []);
const requiredScopes = computed(
  () =>
    permissions.value
      .flatMap((group) => group.items)
      .filter((item) => item.need === 'required').length,
);

function apply(value: FeishuIntegration) {
  settings.value = value;
  form.appId = value.appId;
  form.identity = value.identity;
  form.tenantDomain = value.tenantDomain;
  form.appSecret = '';
}

async function load() {
  busy.value = 'load';
  error.value = '';
  try {
    apply(await api.settingsFeishu());
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function save() {
  busy.value = 'save';
  error.value = '';
  notice.value = '';
  try {
    apply(
      await api.saveSettingsFeishu({
        appId: form.appId,
        identity: form.identity,
        tenantDomain: form.tenantDomain,
        ...(form.appSecret.trim() ? { appSecret: form.appSecret } : {}),
      }),
    );
    notice.value = '已保存。App Secret 只写入本机凭据文件，不进入项目配置。';
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function clearSecret() {
  busy.value = 'secret';
  error.value = '';
  try {
    apply(await api.clearSecret());
    notice.value = '已删除本机保存的 App Secret。';
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function startAuth() {
  busy.value = 'login';
  error.value = '';
  notice.value = '';
  login.value = undefined;
  try {
    login.value = await api.feishuLogin();
    await finishAuth();
  } catch (reason) {
    error.value = String(reason);
  } finally {
    if (active) busy.value = '';
  }
}

async function finishAuth() {
  if (!login.value) return;
  busy.value = 'login-wait';
  error.value = '';
  try {
    const result = await api.feishuLoginComplete(login.value.deviceCode);
    if (!active) return;
    apply(result);
    login.value = undefined;
    notice.value = '用户授权完成，已保存用户令牌。';
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function submitToken() {
  busy.value = 'token';
  error.value = '';
  try {
    apply(await api.feishuToken(tokenInput.value));
    tokenInput.value = '';
    notice.value = '已保存用户令牌。';
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

async function signOut() {
  busy.value = 'logout';
  error.value = '';
  try {
    apply(await api.feishuLogout());
    notice.value = '已清除本机用户令牌；远端授权未被撤销。';
  } catch (reason) {
    error.value = String(reason);
  } finally {
    busy.value = '';
  }
}

onMounted(load);
onUnmounted(() => {
  active = false;
});
</script>
<template>
  <div class="settings">
    <header class="head">
      <div>
        <div class="eyebrow">全局配置</div>
        <h1>接入与凭据</h1>
        <p class="muted small">
          跨项目共用：应用凭据、运行身份与权限清单。单个项目的多维表格和文档位置在项目弹窗里配置。
        </p>
      </div>
      <button :disabled="busy === 'load'" @click="load">
        {{ busy === 'load' ? '读取中…' : '↻ 重新读取' }}
      </button>
    </header>
    <p v-if="error" class="alert" role="alert">{{ error }}</p>
    <p v-if="notice" class="notice" role="status">{{ notice }}</p>

    <section class="card">
      <h2>飞书应用</h2>
      <div class="grid">
        <label
          >App ID<input
            v-model="form.appId"
            placeholder="cli_xxxxxxxxxxxx"
            spellcheck="false"
        /></label>
        <label
          >App Secret<input
            v-model="form.appSecret"
            type="password"
            :placeholder="
              identity?.appSecretPresent
                ? '已保存，留空表示不修改'
                : '粘贴 App Secret'
            "
            spellcheck="false"
        /></label>
        <label
          >租户域名<input
            v-model="form.tenantDomain"
            placeholder="your-tenant.feishu.cn"
            spellcheck="false"
        /></label>
        <label
          >运行身份<select v-model="form.identity">
            <option value="app">应用身份（需把应用加为协作者）</option>
            <option value="user">用户身份（以你的名义写入）</option>
          </select></label
        >
      </div>
      <p class="muted small">
        凭据文件：<code>{{ settings?.credentialsPath }}</code> · Secret 来源：{{
          identity?.secretSource === 'env'
            ? '环境变量（优先）'
            : identity?.secretSource === 'file'
              ? '本机凭据文件'
              : '缺失'
        }}
      </p>
      <div class="row">
        <button class="primary" :disabled="busy === 'save'" @click="save">
          {{ busy === 'save' ? '保存中…' : '保存' }}
        </button>
        <button
          :disabled="busy === 'secret' || !identity?.appSecretPresent"
          @click="clearSecret"
        >
          删除本机 Secret
        </button>
        <button :disabled="!permissions.length" @click="showPermissions = true">
          查看所需权限
        </button>
        <span class="muted small">
          共 {{ requiredScopes }} 项必填；点开可跳到飞书按 App ID 申请
        </span>
      </div>
    </section>

    <section v-if="form.identity === 'user'" class="card">
      <h2>用户授权</h2>
      <p v-if="identity?.user" class="ok">
        已授权：{{ identity.user.name ?? identity.user.openId }} · 令牌到期
        {{ new Date(identity.user.expiresAt).toLocaleString() }}
      </p>
      <p v-else class="muted small">
        尚未授权。用户身份需要先完成一次设备码授权。
      </p>
      <p v-if="identity?.user?.refreshExpiresAt === 0" class="muted small">
        当前令牌无法自动续期，到期后需要重新授权。如需续期，请在飞书开放平台开通
        offline_access，在安全设置启用「刷新
        user_access_token」，发布应用版本后重新授权。
      </p>
      <div class="row">
        <button
          :disabled="busy === 'login' || busy === 'login-wait'"
          @click="startAuth"
        >
          {{
            busy === 'login'
              ? '请求中…'
              : busy === 'login-wait'
                ? '正在等待授权…'
                : '授权登录'
          }}
        </button>
        <button
          v-if="identity?.user"
          :disabled="busy === 'logout'"
          @click="signOut"
        >
          退出授权
        </button>
      </div>
      <div v-if="login" class="login-box">
        <p>
          打开
          <a :href="login.verificationUrl" target="_blank" rel="noopener">{{
            login.verificationUrl
          }}</a>
        </p>
        <p>
          用户码 <strong>{{ login.userCode }}</strong> · 有效期至
          {{ new Date(login.expiresAt).toLocaleTimeString() }}
        </p>
        <p class="muted small">
          在飞书里确认授权后，这里会自动更新登录结果，无需再次点击确认。令牌不会显示在页面上。
        </p>
      </div>
      <details class="fallback" @toggle="showTokenFallback = true">
        <summary>设备码不可用？改用粘贴用户令牌</summary>
        <label
          >用户访问令牌<textarea
            v-model="tokenInput"
            rows="3"
            spellcheck="false"
          ></textarea>
        </label>
        <button
          v-if="showTokenFallback"
          :disabled="busy === 'token'"
          @click="submitToken"
        >
          保存令牌
        </button>
      </details>
    </section>

    <section class="card">
      <h2>项目目的地</h2>
      <p class="muted small">
        凭据是全局的；每个项目单独选择多维表格与文档文件夹。点"配置"打开该项目的目的地弹窗。
      </p>
      <table class="destinations">
        <thead>
          <tr>
            <th>项目</th>
            <th>目的地</th>
            <th>状态</th>
            <th></th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="item in settings?.projects" :key="item.id">
            <td>{{ item.id }}</td>
            <td>
              <span v-if="item.tableId">
                {{ item.appToken }} / {{ item.tableId }}<br />
                <span class="muted small">字段 {{ item.mappedFields }} 个</span>
              </span>
              <span v-else class="muted">未配置</span>
            </td>
            <td>
              {{ item.enabled ? '已启用' : item.tableId ? '未启用' : '—' }}
            </td>
            <td>
              <button @click="emit('configureProject', item.id)">
                {{ item.tableId ? '修改' : '配置' }}
              </button>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="card">
      <h2>权限与接入清单</h2>
      <ol class="guide">
        <li v-for="step in settings?.guide" :key="step.id" :class="step.status">
          <strong>{{ step.title }}</strong>
          <span class="badge">{{
            step.status === 'done'
              ? '已完成'
              : step.status === 'todo'
                ? '待处理'
                : '需核对'
          }}</span>
          <p class="muted small">{{ step.detail }}</p>
        </li>
      </ol>
      <p class="muted small">
        配置文件 <code>{{ settings?.configPath }}</code> 只保存 App ID
        与项目目的地；App Secret
        与用户令牌保存在本机凭据文件，不进入资料备份。逐接口的完整清单与申请链接见上方「查看所需权限」，操作步骤见《飞书接入配置指南》。
      </p>
    </section>

    <PermissionDialog
      v-if="showPermissions"
      :app-id="form.appId"
      :groups="permissions"
      @close="showPermissions = false"
    />
  </div>
</template>
<style scoped>
.settings {
  padding: 25px 32px 60px;
  max-width: 980px;
}
.head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 20px;
  margin-bottom: 18px;
}
.eyebrow {
  font-size: 11px;
  letter-spacing: 0.12em;
  text-transform: uppercase;
  color: var(--muted);
}
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 20px 22px;
  margin: 18px 0;
}
.card h2 {
  font-size: 15px;
  margin-bottom: 12px;
}
.grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 12px 18px;
}
label {
  display: flex;
  flex-direction: column;
  gap: 5px;
  font-size: 12px;
  color: var(--muted);
}
input,
select,
textarea {
  padding: 7px 9px;
  border: 1px solid var(--line);
  border-radius: 4px;
  font-size: 13px;
  color: #16232b;
  background: white;
  width: 100%;
}
textarea {
  font-family: Consolas, monospace;
}
.row {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 14px;
  flex-wrap: wrap;
}
.notice {
  background: #eef6f0;
  border: 1px solid #bcd9c5;
  padding: 9px 12px;
  border-radius: 4px;
  font-size: 12px;
}
.ok {
  color: #2f6b46;
  font-size: 12px;
}
.login-box {
  margin-top: 12px;
  padding: 12px 14px;
  background: #f5f8fa;
  border-radius: 6px;
  font-size: 13px;
}
.fallback {
  margin-top: 12px;
  font-size: 12px;
}
.fallback summary {
  cursor: pointer;
  color: var(--muted);
}
.destinations {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
}
.destinations th,
.destinations td {
  text-align: left;
  padding: 8px 10px;
  border-bottom: 1px solid var(--line);
  vertical-align: top;
}
.guide {
  list-style: none;
  padding: 0;
  margin: 0;
  display: grid;
  gap: 10px;
}
.guide li {
  border-left: 3px solid var(--line);
  padding: 2px 0 2px 12px;
}
.guide li.done {
  border-left-color: #4d8f68;
}
.guide li.todo {
  border-left-color: var(--warning);
}
.guide li.unknown {
  border-left-color: #c9a227;
}
.guide strong {
  font-size: 13px;
}
.badge {
  margin-left: 8px;
  font-size: 11px;
  color: var(--muted);
  border: 1px solid var(--line);
  border-radius: 9px;
  padding: 0 7px;
}
code {
  font-family: Consolas, monospace;
  font-size: 11px;
}
@media (max-width: 900px) {
  .settings {
    padding: 18px 20px 50px;
  }
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
