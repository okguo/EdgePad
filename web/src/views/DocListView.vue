<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { adminApi, getAdminSecret, setAdminSecret, type DocMeta } from '../api';

const router = useRouter();

const secretInput = ref(getAdminSecret());
const authed = ref(!!getAdminSecret());
const authError = ref('');

const docs = ref<DocMeta[]>([]);
const loading = ref(false);
const listError = ref('');
const typeFilter = ref('');
const uploading = ref(false);

const TYPE_LABEL: Record<DocMeta['doc_type'], string> = {
  md: 'Markdown',
  txt: 'TXT',
  docx: 'Word',
  pdf: 'PDF',
};

const filteredDocs = computed(() => docs.value);

async function login() {
  setAdminSecret(secretInput.value.trim());
  authError.value = '';
  try {
    await loadDocs();
    authed.value = true;
  } catch (e) {
    authError.value = e instanceof Error ? e.message : '鉴权失败';
    setAdminSecret('');
  }
}

function logout() {
  setAdminSecret('');
  authed.value = false;
  docs.value = [];
}

async function loadDocs() {
  loading.value = true;
  listError.value = '';
  try {
    const res = await adminApi.listDocs(typeFilter.value || undefined);
    docs.value = res.docs;
  } catch (e) {
    listError.value = e instanceof Error ? e.message : '加载失败';
    if (listError.value === 'unauthorized') authed.value = false;
  } finally {
    loading.value = false;
  }
}

async function createDoc(docType: 'md' | 'txt') {
  const title = window.prompt(`输入${docType === 'md' ? 'Markdown' : 'TXT'}文档标题`, '未命名文档');
  if (title === null) return;
  const { doc } = await adminApi.createDoc(title.trim() || '未命名文档', docType);
  openDoc(doc);
}

function openDoc(doc: DocMeta) {
  if (doc.doc_type === 'md' || doc.doc_type === 'txt') {
    router.push(`/doc/${doc.id}?mode=edit&token=${doc.edit_token}`);
  } else {
    // docx/pdf 在线预览属 M2；M1 先打开原文件流
    window.open(`/api/public/files/${doc.id}?token=${doc.read_token}`, '_blank');
  }
}

async function pickUpload(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  uploading.value = true;
  listError.value = '';
  try {
    await adminApi.uploadFile(file);
    await loadDocs();
  } catch (e) {
    listError.value = e instanceof Error ? e.message : '上传失败';
  } finally {
    uploading.value = false;
  }
}

async function renameDoc(doc: DocMeta) {
  const title = window.prompt('重命名文档', doc.title);
  if (title === null || !title.trim() || title.trim() === doc.title) return;
  await adminApi.renameDoc(doc.id, title.trim());
  await loadDocs();
}

async function removeDoc(doc: DocMeta, hard: boolean) {
  const tip = hard
    ? `彻底删除「${doc.title}」？将同时删除云端文件且不可恢复。`
    : `删除「${doc.title}」？（软删除）`;
  if (!window.confirm(tip)) return;
  await adminApi.deleteDoc(doc.id, hard);
  await loadDocs();
}

function shareUrl(doc: DocMeta, kind: 'read' | 'edit'): string {
  const token = kind === 'read' ? doc.read_token : doc.edit_token;
  const mode = kind === 'read' ? 'view' : 'edit';
  return `${location.origin}/doc/${doc.id}?mode=${mode}&token=${token}`;
}

async function copyShare(doc: DocMeta, kind: 'read' | 'edit') {
  await navigator.clipboard.writeText(shareUrl(doc, kind));
  copiedKey.value = `${doc.id}:${kind}`;
  setTimeout(() => (copiedKey.value = ''), 1500);
}

const copiedKey = ref('');

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

onMounted(() => {
  if (authed.value) loadDocs();
});
</script>

<template>
  <!-- 管理密钥门禁 -->
  <div v-if="!authed" class="mx-auto mt-16 max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
    <h1 class="mb-1 text-lg font-semibold">管理员登录</h1>
    <p class="mb-4 text-sm text-slate-500">输入 Admin Secret 管理文档（保存在本机浏览器）。</p>
    <input
      v-model="secretInput"
      type="password"
      placeholder="ADMIN_SECRET"
      class="mb-3 w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-500"
      @keyup.enter="login"
    />
    <p v-if="authError" class="mb-3 text-sm text-red-600">{{ authError }}</p>
    <button
      class="w-full rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
      @click="login"
    >
      进入
    </button>
  </div>

  <!-- 文档列表 -->
  <div v-else>
    <div class="mb-4 flex flex-wrap items-center gap-2">
      <button
        class="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
        @click="createDoc('md')"
      >
        + Markdown
      </button>
      <button
        class="rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
        @click="createDoc('txt')"
      >
        + TXT
      </button>
      <label
        class="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-100"
        :class="{ 'opacity-50': uploading }"
      >
        {{ uploading ? '上传中…' : '上传 .docx / .pdf' }}
        <input type="file" accept=".docx,.pdf" class="hidden" :disabled="uploading" @change="pickUpload" />
      </label>
      <select
        v-model="typeFilter"
        class="ml-auto rounded-md border border-slate-300 bg-white px-2 py-2 text-sm"
        @change="loadDocs"
      >
        <option value="">全部类型</option>
        <option value="md">Markdown</option>
        <option value="txt">TXT</option>
        <option value="docx">Word</option>
        <option value="pdf">PDF</option>
      </select>
      <button class="rounded-md px-3 py-2 text-sm text-slate-500 hover:bg-slate-100" @click="logout">
        退出
      </button>
    </div>

    <p v-if="listError" class="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{{ listError }}</p>
    <p v-if="loading" class="py-12 text-center text-sm text-slate-400">加载中…</p>
    <p v-else-if="filteredDocs.length === 0" class="py-12 text-center text-sm text-slate-400">
      还没有文档，点击上方按钮新建或上传。
    </p>

    <ul v-else class="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
      <li v-for="doc in filteredDocs" :key="doc.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
        <button class="min-w-0 flex-1 text-left" @click="openDoc(doc)">
          <span class="block truncate font-medium hover:text-sky-700">{{ doc.title }}</span>
          <span class="text-xs text-slate-400">v{{ doc.version }} · 更新于 {{ fmtTime(doc.updated_at) }}</span>
        </button>
        <span class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{{ TYPE_LABEL[doc.doc_type] }}</span>
        <button
          class="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
          @click="copyShare(doc, 'read')"
        >
          {{ copiedKey === `${doc.id}:read` ? '已复制' : '只读链接' }}
        </button>
        <button
          class="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100"
          @click="copyShare(doc, 'edit')"
        >
          {{ copiedKey === `${doc.id}:edit` ? '已复制' : '编辑链接' }}
        </button>
        <button class="rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-100" @click="renameDoc(doc)">
          重命名
        </button>
        <button class="rounded px-2 py-1 text-xs text-red-500 hover:bg-red-50" @click="removeDoc(doc, false)">
          删除
        </button>
        <button class="rounded px-2 py-1 text-xs text-red-600 hover:bg-red-50" @click="removeDoc(doc, true)">
          彻底删除
        </button>
      </li>
    </ul>
  </div>
</template>
