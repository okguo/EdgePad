<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ConflictError,
  adminApi,
  getAdminSecret,
  publicApi,
  type DocMeta,
  type ShareMode,
} from '../api';
import TiptapEditor from '../components/TiptapEditor.vue';
import ConflictDialog from '../components/ConflictDialog.vue';

const route = useRoute();
const router = useRouter();

const docId = route.params.id as string;
const token = (route.query.token as string) ?? '';

const doc = ref<DocMeta | null>(null);
const mode = ref<ShareMode>('view');
const loadError = ref('');
const version = ref(1);
const status = ref<'saved' | 'dirty' | 'saving' | 'error'>('saved');
const saveError = ref('');
const conflict = ref<{ content: string; version: number } | null>(null);

const txtContent = ref('');
const mdContent = ref('');
const tiptapRef = ref<InstanceType<typeof TiptapEditor> | null>(null);

const isEditableDoc = computed(() => doc.value?.doc_type === 'md' || doc.value?.doc_type === 'txt');
const canEdit = computed(() => mode.value === 'edit' && isEditableDoc.value);

// 图片 URL 中的 token 跟随当前访问链接：入库前剥离，渲染前注入
const IMG_URL_RE = /(\/api\/public\/images\/[^\s?)"']+)(\?[^\s)"']*)?/g;
function stripImageTokens(markdown: string): string {
  return markdown.replace(IMG_URL_RE, '$1');
}
function injectImageTokens(markdown: string): string {
  return markdown.replace(IMG_URL_RE, `$1?token=${token}`);
}

const STATUS_TEXT = {
  saved: '已保存',
  dirty: '编辑中…',
  saving: '保存中…',
  error: '保存失败',
} as const;

async function load() {
  loadError.value = '';
  try {
    const res = await publicApi.fetchDoc(docId, token);
    mode.value = res.mode;
    doc.value = res.doc;
    version.value = res.doc.version;
    const content = injectImageTokens(res.doc.content ?? '');
    if (res.doc.doc_type === 'txt') txtContent.value = content;
    else mdContent.value = content;
    status.value = 'saved';
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : '加载失败';
  }
}

let debounceTimer: ReturnType<typeof setTimeout> | undefined;

function onEdit(markdown?: string) {
  if (markdown !== undefined) mdContent.value = markdown;
  if (!canEdit.value) return;
  status.value = 'dirty';
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => void save(), 2000); // PRD 护栏：防抖 ≥2s
}

async function save() {
  if (!canEdit.value || !doc.value) return;
  clearTimeout(debounceTimer);
  status.value = 'saving';
  saveError.value = '';
  const raw = doc.value.doc_type === 'txt' ? txtContent.value : mdContent.value;
  const content = stripImageTokens(raw);
  try {
    version.value = await publicApi.saveDoc(docId, token, content, version.value);
    status.value = 'saved';
    conflict.value = null;
  } catch (e) {
    if (e instanceof ConflictError) {
      conflict.value = { content: e.content, version: e.version };
      status.value = 'saved';
    } else {
      status.value = 'error';
      saveError.value = e instanceof Error ? e.message : '保存失败';
    }
  }
}

async function resolveByRefresh() {
  conflict.value = null;
  const res = await publicApi.fetchDoc(docId, token);
  version.value = res.doc.version;
  const content = injectImageTokens(res.doc.content ?? '');
  if (res.doc.doc_type === 'txt') {
    txtContent.value = content;
  } else {
    mdContent.value = content;
    tiptapRef.value?.setContent(content);
  }
  status.value = 'saved';
}

async function resolveByCopy() {
  if (!doc.value) return;
  if (!getAdminSecret()) {
    window.alert('另存为副本需要管理员密钥：请回到首页登录后再试。');
    return;
  }
  const raw = doc.value.doc_type === 'txt' ? txtContent.value : mdContent.value;
  const content = stripImageTokens(raw);
  const { doc: copy } = await adminApi.createDoc(
    `${doc.value.title}（副本）`,
    doc.value.doc_type as 'md' | 'txt',
  );
  await publicApi.saveDoc(copy.id, copy.edit_token!, content, copy.version);
  conflict.value = null;
  router.push(`/doc/${copy.id}?mode=edit&token=${copy.edit_token}`);
}

function onKeydown(e: KeyboardEvent) {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    void save();
  }
}

onMounted(() => {
  if (!token) {
    loadError.value = '链接缺少 token 参数';
    return;
  }
  void load();
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  clearTimeout(debounceTimer);
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <p v-if="loadError" class="mx-auto mt-16 max-w-sm rounded-md bg-red-50 px-4 py-3 text-center text-sm text-red-700">
    {{ loadError === 'forbidden' ? '链接无效或已过期' : loadError }}
  </p>

  <div v-else-if="doc">
    <div class="mb-3 flex flex-wrap items-center gap-2">
      <h1 class="min-w-0 flex-1 truncate text-lg font-semibold">{{ doc.title }}</h1>
      <span v-if="mode === 'view'" class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">只读模式</span>
      <template v-if="canEdit">
        <span class="text-xs" :class="status === 'error' ? 'text-red-600' : 'text-slate-400'">
          {{ status === 'error' ? saveError : STATUS_TEXT[status] }}
        </span>
        <button
          class="rounded-md bg-sky-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-40"
          :disabled="status === 'saving'"
          @click="save"
        >
          保存
        </button>
      </template>
    </div>

    <!-- Markdown：Tiptap 富文本编辑（存 Markdown 源码） -->
    <TiptapEditor
      v-if="doc.doc_type === 'md'"
      ref="tiptapRef"
      :content="mdContent"
      :editable="canEdit"
      :doc-id="docId"
      :token="token"
      @update="onEdit"
    />

    <!-- TXT：纯文本 -->
    <textarea
      v-else-if="doc.doc_type === 'txt'"
      v-model="txtContent"
      :readonly="!canEdit"
      class="min-h-[50vh] w-full rounded-lg border border-slate-200 bg-white px-4 py-3 font-mono text-sm outline-none focus:border-sky-500"
      placeholder="输入纯文本内容…"
      @input="onEdit()"
    ></textarea>

    <!-- docx/pdf：在线预览属 M2，M1 提供原文件查看与下载 -->
    <div v-else class="rounded-lg border border-slate-200 bg-white px-6 py-12 text-center">
      <p class="mb-4 text-sm text-slate-500">.{{ doc.doc_type }} 文件的在线预览将在下一里程碑提供。</p>
      <div class="flex justify-center gap-2">
        <a
          :href="`/api/public/files/${docId}?token=${token}`"
          target="_blank"
          class="rounded-md bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
        >
          查看原文件
        </a>
        <a
          :href="`/api/public/files/${docId}?token=${token}&download=1`"
          class="rounded-md border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100"
        >
          下载
        </a>
      </div>
    </div>

    <ConflictDialog
      :open="conflict !== null"
      @refresh="resolveByRefresh"
      @copy="resolveByCopy"
      @close="conflict = null"
    />
  </div>
</template>
