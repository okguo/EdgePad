<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  ConflictError,
  InvalidPasswordError,
  PasswordRequiredError,
  adminApi,
  getAdminSecret,
  publicApi,
  type DocMeta,
  type ShareMode,
} from '../api';
import TiptapEditor from '../components/TiptapEditor.vue';
import ConflictDialog from '../components/ConflictDialog.vue';
import DocxPreview from '../components/DocxPreview.vue';
import PdfPreview from '../components/PdfPreview.vue';

const route = useRoute();
const router = useRouter();

const docId = route.params.id as string;
const token = (route.query.token as string) ?? '';

const doc = ref<DocMeta | null>(null);
const mode = ref<ShareMode>('view');
const loadError = ref('');
const needPassword = ref(false);
const password = ref(sessionStorage.getItem(`edgepad.pwd.${docId}`) ?? '');
const passwordInput = ref('');
const passwordError = ref('');
const version = ref(1);
const status = ref<'saved' | 'dirty' | 'saving' | 'error'>('saved');
const saveError = ref('');
const conflict = ref<{ content: string; version: number } | null>(null);
const exportMenuOpen = ref(false);

const txtContent = ref('');
const mdContent = ref('');
const editTitle = ref('');
const tiptapRef = ref<InstanceType<typeof TiptapEditor> | null>(null);

const isEditableDoc = computed(() => doc.value?.doc_type === 'md' || doc.value?.doc_type === 'txt');
const canEdit = computed(() => mode.value === 'edit' && isEditableDoc.value);

// 图片 URL 中的 token 跟随当前访问链接：入库前剥离，渲染前注入
const IMG_URL_RE = /(\/api\/public\/images\/[^\s?)"']+)(\?[^\s)"']*)?/g;
function stripImageTokens(markdown: string): string {
  return markdown.replace(IMG_URL_RE, '$1');
}
function injectImageTokens(markdown: string): string {
  const suffix = password.value ? `&password=${encodeURIComponent(password.value)}` : '';
  return markdown.replace(IMG_URL_RE, (_match, url: string) => `${url}?token=${token}${suffix}`);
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
    const res = await publicApi.fetchDoc(docId, token, password.value || undefined);
    mode.value = res.mode;
    doc.value = res.doc;
    version.value = res.doc.version;
    editTitle.value = res.doc.title;
    const content = injectImageTokens(res.doc.content ?? '');
    if (res.doc.doc_type === 'txt') txtContent.value = content;
    else mdContent.value = content;
    status.value = 'saved';
    needPassword.value = false;
    if (password.value) sessionStorage.setItem(`edgepad.pwd.${docId}`, password.value);
  } catch (e) {
    if (e instanceof PasswordRequiredError) {
      needPassword.value = true;
    } else if (e instanceof InvalidPasswordError) {
      needPassword.value = true;
      passwordError.value = '密码错误，请重试';
      password.value = '';
      sessionStorage.removeItem(`edgepad.pwd.${docId}`);
    } else {
      loadError.value = e instanceof Error ? e.message : '加载失败';
    }
  }
}

function submitPassword() {
  const pwd = passwordInput.value.trim();
  if (!pwd) return;
  password.value = pwd;
  passwordError.value = '';
  void load();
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
  // 标题与内容同权保存：非空且发生变化才随请求提交
  const newTitle = editTitle.value.trim();
  const titleToSend = newTitle && doc.value && newTitle !== doc.value.title ? newTitle : undefined;
  try {
    version.value = await publicApi.saveDoc(
      docId,
      token,
      content,
      version.value,
      password.value || undefined,
      titleToSend,
    );
    if (titleToSend && doc.value) doc.value.title = titleToSend;
    status.value = 'saved';
    conflict.value = null;
  } catch (e) {
    if (e instanceof ConflictError) {
      conflict.value = { content: e.content, version: e.version };
      status.value = 'saved';
    } else if (e instanceof PasswordRequiredError || e instanceof InvalidPasswordError) {
      needPassword.value = true;
    } else {
      status.value = 'error';
      saveError.value = e instanceof Error ? e.message : '保存失败';
    }
  }
}

async function resolveByRefresh() {
  conflict.value = null;
  const res = await publicApi.fetchDoc(docId, token, password.value || undefined);
  version.value = res.doc.version;
  editTitle.value = res.doc.title;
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

function exportPdf() {
  exportMenuOpen.value = false;
  window.print();
}

function downloadFile(name: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Word 导出：HTML 兼容 .doc（Word/WPS 可直接打开），UTF-8 BOM 保证中文正常 */
function exportWord() {
  exportMenuOpen.value = false;
  if (!doc.value) return;
  const bodyHtml =
    doc.value.doc_type === 'md'
      ? (tiptapRef.value?.getHTML() ?? '')
      : `<pre style="font-family:Consolas,monospace;white-space:pre-wrap">${escapeHtml(txtContent.value)}</pre>`;
  const html = [
    '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">',
    `<head><meta charset="utf-8"><title>${escapeHtml(doc.value.title)}</title>`,
    '<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View></w:WordDocument></xml><![endif]-->',
    '<style>body{font-family:"Microsoft YaHei",sans-serif;font-size:11pt;line-height:1.6}pre,code{font-family:Consolas,monospace;background:#f1f5f9}pre{padding:8px}table{border-collapse:collapse}td,th{border:1px solid #94a3b8;padding:4px 8px}img{max-width:100%}</style>',
    `</head><body>${bodyHtml}</body></html>`,
  ].join('');
  downloadFile(`${doc.value.title}.doc`, '\ufeff' + html, 'application/msword');
}

/** TXT 导出：md 为 Markdown 源码（含 UTF-8 BOM） */
function exportTxt() {
  exportMenuOpen.value = false;
  if (!doc.value) return;
  const content =
    doc.value.doc_type === 'md' ? stripImageTokens(mdContent.value) : txtContent.value;
  downloadFile(`${doc.value.title}.txt`, '\ufeff' + content, 'text/plain;charset=utf-8');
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

  <!-- 访问密码门禁 -->
  <div v-else-if="needPassword" class="mx-auto mt-16 max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900">
    <h2 class="mb-1 text-lg font-semibold">需要访问密码</h2>
    <p class="mb-4 text-sm text-slate-500 dark:text-slate-400">这篇文档设有访问密码，请输入后继续。</p>
    <input
      v-model="passwordInput"
      type="password"
      inputmode="numeric"
      maxlength="4"
      placeholder="2-4 位数字密码"
      class="mb-3 w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800"
      @keyup.enter="submitPassword"
    />
    <p v-if="passwordError" class="mb-3 text-sm text-red-600">{{ passwordError }}</p>
    <button
      class="w-full rounded-md bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
      @click="submitPassword"
    >
      解锁
    </button>
  </div>

  <div v-else-if="doc">
    <div class="no-print mb-3 flex flex-wrap items-center gap-2">
      <input
        v-if="canEdit"
        v-model="editTitle"
        class="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-2 py-1 text-lg font-semibold outline-none hover:border-slate-300 focus:border-sky-500 dark:hover:border-slate-600"
        placeholder="文档标题"
        @input="onEdit()"
      />
      <h1 v-else class="min-w-0 flex-1 truncate px-2 py-1 text-lg font-semibold">{{ doc.title }}</h1>
      <span v-if="mode === 'view'" class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-700">只读模式</span>
      <span v-if="isEditableDoc" class="relative">
        <button
          class="rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
          @click="exportMenuOpen = !exportMenuOpen"
        >
          导出 ▾
        </button>
        <span
          v-if="exportMenuOpen"
          class="absolute right-0 z-20 mt-1 w-32 rounded-md border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
        >
          <button class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800" @click="exportPdf">PDF（打印）</button>
          <button class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800" @click="exportWord">Word（.doc）</button>
          <button class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800" @click="exportTxt">TXT（.txt）</button>
        </span>
      </span>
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

    <!-- TXT：纯文本（textarea 与打印专用 pre 必须在同一分支，避免打断 v-else-if 链） -->
    <template v-else-if="doc.doc_type === 'txt'">
      <textarea
        v-model="txtContent"
        :readonly="!canEdit"
        class="screen-only min-h-[50vh] w-full rounded-lg border border-slate-200 bg-white px-4 py-3 font-mono text-sm outline-none focus:border-sky-500 dark:border-slate-700 dark:bg-slate-900"
        placeholder="输入纯文本内容…"
        @input="onEdit()"
      ></textarea>
      <!-- textarea 打印只显示可视区域，打印时切换为完整 pre -->
      <pre class="print-area print-only rounded-lg bg-white px-4 py-3 font-mono text-sm whitespace-pre-wrap">{{ txtContent }}</pre>
    </template>

    <!-- docx/pdf：只读预览 + 原文件下载 -->
    <DocxPreview v-else-if="doc.doc_type === 'docx'" :doc-id="docId" :token="token" :password="password || undefined" />
    <PdfPreview v-else :doc-id="docId" :token="token" :password="password || undefined" />

    <ConflictDialog
      :open="conflict !== null"
      @refresh="resolveByRefresh"
      @copy="resolveByCopy"
      @close="conflict = null"
    />

    <!-- 点击其他区域收起导出菜单 -->
    <div v-if="exportMenuOpen" class="fixed inset-0 z-10" @click="exportMenuOpen = false"></div>
  </div>
</template>
