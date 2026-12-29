<script setup lang="ts">
import { computed, ref } from 'vue';
import { adminApi, type DocMeta, type ShareAction, type ShareInfo } from '../api';

const props = defineProps<{ doc: DocMeta }>();

const emit = defineEmits<{
  close: [];
  updated: [share: ShareInfo];
}>();

const busy = ref(false);
const error = ref('');
const copiedKey = ref('');
const expiresInput = ref('');
const passwordInput = ref('');

const readUrl = computed(() => `${location.origin}/doc/${props.doc.id}?mode=view&token=${props.doc.read_token}`);
const editUrl = computed(() => `${location.origin}/doc/${props.doc.id}?mode=edit&token=${props.doc.edit_token}`);

const isRevoked = computed(() => props.doc.revoked === 1);
const hasPassword = computed(() => props.doc.has_password === 1);
const readCanEdit = computed(() => props.doc.read_can_edit === 1);
const editCanEdit = computed(() => props.doc.edit_can_edit === 1);
const expiresText = computed(() => {
  if (!props.doc.expires_at) return '永久有效';
  const d = new Date(props.doc.expires_at);
  return props.doc.expires_at <= Date.now() ? '已过期' : `${d.toLocaleString('zh-CN', { hour12: false })} 过期`;
});

async function copy(text: string, key: string) {
  await navigator.clipboard.writeText(text);
  copiedKey.value = key;
  setTimeout(() => (copiedKey.value = ''), 1500);
}

async function run(
  action: ShareAction,
  opts: { expiresAt?: number | null; password?: string | null; link?: 'read' | 'edit'; mode?: 'view' | 'edit' } = {},
) {
  busy.value = true;
  error.value = '';
  try {
    const { share } = await adminApi.shareReset(props.doc.id, action, opts);
    passwordInput.value = '';
    emit('updated', share);
  } catch (e) {
    error.value = e instanceof Error ? e.message : '操作失败';
  } finally {
    busy.value = false;
  }
}

function resetTokens() {
  if (!window.confirm('重置后旧分享链接将立即失效，确定继续？')) return;
  void run('reset');
}

function setExpiry() {
  if (!expiresInput.value) {
    void run('expire', { expiresAt: null }); // 清空 = 永久
    return;
  }
  const ts = new Date(expiresInput.value).getTime();
  void run('expire', { expiresAt: ts });
}

function setPassword() {
  const pwd = passwordInput.value.trim();
  if (!/^\d{2,4}$/.test(pwd)) {
    error.value = '密码须为 2-4 位数字';
    return;
  }
  void run('password', { password: pwd });
}

function clearPassword() {
  if (!window.confirm('取消访问密码后，持有链接的任何人都能直接打开，确定继续？')) return;
  void run('password', { password: null });
}

function setLinkMode(link: 'read' | 'edit', event: Event) {
  const mode = (event.target as HTMLSelectElement).value as 'view' | 'edit';
  void run('mode', { link, mode });
}
</script>

<template>
  <div
    class="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 px-4"
    @click.self="emit('close')"
  >
    <div class="w-full max-w-md rounded-lg bg-white p-5 shadow-xl dark:bg-slate-900">
      <div class="mb-3 flex items-center gap-2">
        <h2 class="min-w-0 flex-1 truncate text-base font-semibold">分享「{{ doc.title }}」</h2>
        <span v-if="isRevoked" class="rounded bg-red-100 px-2 py-0.5 text-xs text-red-700">已吊销</span>
        <span class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{{ expiresText }}</span>
        <span class="rounded bg-slate-100 px-2 py-0.5 text-xs" :class="hasPassword ? 'text-sky-700' : 'text-slate-500'">
          {{ hasPassword ? '🔒 已设密码' : '完全开放' }}
        </span>
        <button class="rounded px-2 py-1 text-slate-400 hover:bg-slate-100" @click="emit('close')">✕</button>
      </div>

      <div class="space-y-3">
        <div>
          <div class="mb-1 flex items-center gap-2">
            <p class="text-xs font-medium text-slate-500">链接 A</p>
            <select
              :value="readCanEdit ? 'edit' : 'view'"
              :disabled="busy"
              class="rounded border border-slate-300 px-1.5 py-0.5 text-xs dark:border-slate-600 dark:bg-slate-800"
              @change="setLinkMode('read', $event)"
            >
              <option value="view">只读</option>
              <option value="edit">读写</option>
            </select>
          </div>
          <div class="flex gap-1">
            <input readonly :value="readUrl" class="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800" />
            <button class="rounded-md border border-slate-300 px-2 text-xs hover:bg-slate-100" @click="copy(readUrl, 'read')">
              {{ copiedKey === 'read' ? '已复制' : '复制' }}
            </button>
          </div>
        </div>
        <div>
          <div class="mb-1 flex items-center gap-2">
            <p class="text-xs font-medium text-slate-500">链接 B</p>
            <select
              :value="editCanEdit ? 'edit' : 'view'"
              :disabled="busy"
              class="rounded border border-slate-300 px-1.5 py-0.5 text-xs dark:border-slate-600 dark:bg-slate-800"
              @change="setLinkMode('edit', $event)"
            >
              <option value="view">只读</option>
              <option value="edit">读写</option>
            </select>
          </div>
          <div class="flex gap-1">
            <input readonly :value="editUrl" class="min-w-0 flex-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5 font-mono text-xs dark:border-slate-700 dark:bg-slate-800" />
            <button class="rounded-md border border-slate-300 px-2 text-xs hover:bg-slate-100" @click="copy(editUrl, 'edit')">
              {{ copiedKey === 'edit' ? '已复制' : '复制' }}
            </button>
          </div>
        </div>

        <div class="border-t border-slate-100 pt-3">
          <p class="mb-1 text-xs font-medium text-slate-500">过期时间</p>
          <div class="flex gap-1">
            <input
              v-model="expiresInput"
              type="datetime-local"
              class="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-800"
            />
            <button class="rounded-md border border-slate-300 px-2 text-xs hover:bg-slate-100" :disabled="busy" @click="setExpiry">
              {{ expiresInput ? '设置' : '永久' }}
            </button>
          </div>
        </div>

        <div class="border-t border-slate-100 pt-3">
          <p class="mb-1 text-xs font-medium text-slate-500">访问密码（同时保护只读与编辑链接）</p>
          <div class="flex gap-1">
            <input
              v-model="passwordInput"
              type="text"
              inputmode="numeric"
              maxlength="4"
              placeholder="2-4 位数字，留空即完全开放"
              class="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-xs dark:border-slate-600 dark:bg-slate-800"
              @keyup.enter="setPassword"
            />
            <button class="rounded-md border border-slate-300 px-2 text-xs hover:bg-slate-100" :disabled="busy" @click="setPassword">
              设置
            </button>
            <button
              v-if="hasPassword"
              class="rounded-md border border-red-300 px-2 text-xs text-red-600 hover:bg-red-50"
              :disabled="busy"
              @click="clearPassword"
            >
              取消密码
            </button>
          </div>
        </div>

        <p v-if="error" class="rounded-md bg-red-50 px-3 py-2 text-xs text-red-700">{{ error }}</p>

        <div class="flex gap-2 border-t border-slate-100 pt-3">
          <button
            class="flex-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-700 hover:bg-amber-100 disabled:opacity-40"
            :disabled="busy"
            @click="resetTokens"
          >
            重置链接
          </button>
          <button
            v-if="!isRevoked"
            class="flex-1 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 hover:bg-red-100 disabled:opacity-40"
            :disabled="busy"
            @click="run('revoke')"
          >
            吊销链接
          </button>
          <button
            v-else
            class="flex-1 rounded-md border border-emerald-300 bg-emerald-50 px-3 py-2 text-sm text-emerald-700 hover:bg-emerald-100 disabled:opacity-40"
            :disabled="busy"
            @click="run('unrevoke')"
          >
            恢复链接
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
