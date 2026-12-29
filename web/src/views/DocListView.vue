<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRouter } from 'vue-router';
import { adminApi, getAdminSecret, setAdminSecret, type DocMeta, type ShareInfo, type Space } from '../api';
import SharePanel from '../components/SharePanel.vue';
import UsagePanel from '../components/UsagePanel.vue';

const router = useRouter();

const secretInput = ref(getAdminSecret());
const authed = ref(!!getAdminSecret());
const authError = ref('');

const docs = ref<DocMeta[]>([]);
const spaces = ref<Space[]>([]);
const loading = ref(false);
const listError = ref('');
const typeFilter = ref('');
const uploading = ref(false);

/** 'all' = 全部文档；'none' = 未分组；其余为 space id */
const selectedSpace = ref<'all' | 'none' | string>('all');
const drawerOpen = ref(false);
const addingSpace = ref(false);
const newSpaceName = ref('');
const moveMenuFor = ref<string | null>(null);
const shareDoc = ref<DocMeta | null>(null);

function onShareUpdated(share: ShareInfo) {
  const apply = (doc: DocMeta) => {
    doc.read_token = share.read_token;
    doc.edit_token = share.edit_token;
    doc.expires_at = share.expires_at;
    doc.revoked = share.revoked;
    doc.has_password = share.password_hash ? 1 : 0;
    doc.read_can_edit = share.read_can_edit;
    doc.edit_can_edit = share.edit_can_edit;
  };
  const doc = docs.value.find((d) => d.id === share.doc_id);
  if (doc) apply(doc);
  if (shareDoc.value && shareDoc.value.id === share.doc_id) apply(shareDoc.value);
}

const TYPE_LABEL: Record<DocMeta['doc_type'], string> = {
  md: 'Markdown',
  txt: 'TXT',
  docx: 'Word',
  pdf: 'PDF',
};

const selectedSpaceName = computed(() => {
  if (selectedSpace.value === 'all') return '全部文档';
  if (selectedSpace.value === 'none') return '未分组';
  return spaces.value.find((s) => s.id === selectedSpace.value)?.name ?? '';
});

/** 新建文档/上传归属：仅在选中具体库时带上 */
const currentSpaceId = computed(() =>
  selectedSpace.value !== 'all' && selectedSpace.value !== 'none' ? selectedSpace.value : null,
);

async function login() {
  setAdminSecret(secretInput.value.trim());
  authError.value = '';
  try {
    await Promise.all([loadDocs(), loadSpaces()]);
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
  spaces.value = [];
}

async function loadDocs() {
  loading.value = true;
  listError.value = '';
  try {
    const spaceParam =
      selectedSpace.value === 'all' ? undefined : selectedSpace.value === 'none' ? 'none' : selectedSpace.value;
    const res = await adminApi.listDocs(typeFilter.value || undefined, spaceParam);
    docs.value = res.docs;
  } catch (e) {
    listError.value = e instanceof Error ? e.message : '加载失败';
    if (listError.value === 'unauthorized') authed.value = false;
  } finally {
    loading.value = false;
  }
}

async function loadSpaces() {
  const res = await adminApi.listSpaces();
  spaces.value = res.spaces;
}

function selectSpace(id: 'all' | 'none' | string) {
  selectedSpace.value = id;
  drawerOpen.value = false;
  void loadDocs();
}

async function addSpace() {
  const name = newSpaceName.value.trim();
  if (!name) return;
  const { space } = await adminApi.createSpace(name);
  newSpaceName.value = '';
  addingSpace.value = false;
  await loadSpaces();
  selectSpace(space.id);
}

async function renameSpacePrompt(space: Space) {
  const name = window.prompt('重命名库', space.name);
  if (name === null || !name.trim() || name.trim() === space.name) return;
  await adminApi.renameSpace(space.id, name.trim());
  await loadSpaces();
}

async function removeSpace(space: Space) {
  if (!window.confirm(`删除库「${space.name}」？库内 ${space.doc_count} 篇文档将移入未分组（不会删除文档）。`)) return;
  await adminApi.deleteSpace(space.id);
  if (selectedSpace.value === space.id) selectedSpace.value = 'all';
  await Promise.all([loadDocs(), loadSpaces()]);
}

async function createDoc(docType: 'md' | 'txt') {
  const title = window.prompt(`输入${docType === 'md' ? 'Markdown' : 'TXT'}文档标题`, '未命名文档');
  if (title === null) return;
  const { doc } = await adminApi.createDoc(title.trim() || '未命名文档', docType, currentSpaceId.value);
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
    await adminApi.uploadFile(file, currentSpaceId.value);
    await Promise.all([loadDocs(), loadSpaces()]);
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

async function moveDocTo(doc: DocMeta, spaceId: string | null) {
  moveMenuFor.value = null;
  if ((doc.space_id ?? null) === spaceId) return;
  await adminApi.moveDoc(doc.id, spaceId);
  await Promise.all([loadDocs(), loadSpaces()]);
}

async function removeDoc(doc: DocMeta, hard: boolean) {
  const tip = hard
    ? `彻底删除「${doc.title}」？将同时删除云端文件且不可恢复。`
    : `删除「${doc.title}」？（软删除）`;
  if (!window.confirm(tip)) return;
  await adminApi.deleteDoc(doc.id, hard);
  await Promise.all([loadDocs(), loadSpaces()]);
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString('zh-CN', { hour12: false });
}

const sideItem =
  'flex w-full items-center gap-2 rounded-md px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800';
const sideActive = 'bg-sky-50 font-medium text-sky-700 dark:bg-sky-950 dark:text-sky-300';

onMounted(() => {
  if (authed.value) void Promise.all([loadDocs(), loadSpaces()]);
});
</script>

<template>
  <!-- 管理密钥门禁 -->
  <div v-if="!authed" class="mx-auto mt-16 max-w-sm rounded-lg border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-700 dark:bg-slate-900">
    <h1 class="mb-1 text-lg font-semibold">管理员登录</h1>
    <p class="mb-4 text-sm text-slate-500 dark:text-slate-400">输入 Admin Secret 管理文档（保存在本机浏览器）。</p>
    <input
      v-model="secretInput"
      type="password"
      placeholder="ADMIN_SECRET"
      class="mb-3 w-full rounded-md border border-slate-300 px-3 py-2 text-sm outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800"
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

  <div v-else class="flex items-start gap-6">
    <!-- 移动端抽屉遮罩 -->
    <div
      v-if="drawerOpen"
      class="fixed inset-0 z-30 bg-slate-900/40 md:hidden"
      @click="drawerOpen = false"
    ></div>

    <!-- 侧边栏：库导航（移动端抽屉） -->
    <aside
      class="w-56 shrink-0 rounded-lg border border-slate-200 bg-white p-3 transition-transform max-md:fixed max-md:inset-y-0 max-md:left-0 max-md:z-40 max-md:w-64 max-md:overflow-y-auto max-md:rounded-none dark:border-slate-700 dark:bg-slate-900"
      :class="drawerOpen ? 'max-md:translate-x-0' : 'max-md:-translate-x-full'"
    >
      <p class="mb-2 px-3 text-xs font-semibold tracking-wide text-slate-400">知识库</p>
      <nav class="space-y-0.5">
        <button :class="[sideItem, selectedSpace === 'all' && sideActive]" @click="selectSpace('all')">
          📚 全部文档
        </button>
        <button :class="[sideItem, selectedSpace === 'none' && sideActive]" @click="selectSpace('none')">
          📄 未分组
        </button>
        <div v-for="space in spaces" :key="space.id" class="group relative">
          <button
            :class="[sideItem, selectedSpace === space.id && sideActive]"
            @click="selectSpace(space.id)"
          >
            <span class="min-w-0 flex-1 truncate">🗂 {{ space.name }}</span>
            <span class="text-xs text-slate-400">{{ space.doc_count }}</span>
          </button>
          <span class="absolute top-1/2 right-8 hidden -translate-y-1/2 gap-1 group-hover:flex">
            <button
              class="rounded px-1 text-xs text-slate-400 hover:text-sky-600"
              title="重命名"
              @click.stop="renameSpacePrompt(space)"
            >✎</button>
            <button
              class="rounded px-1 text-xs text-slate-400 hover:text-red-600"
              title="删除库"
              @click.stop="removeSpace(space)"
            >✕</button>
          </span>
        </div>
      </nav>
      <div class="mt-2 border-t border-slate-100 pt-2 dark:border-slate-700">
        <div v-if="addingSpace" class="flex gap-1 px-1">
          <input
            v-model="newSpaceName"
            placeholder="库名称"
            class="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1.5 text-sm outline-none focus:border-sky-500 dark:border-slate-600 dark:bg-slate-800"
            @keyup.enter="addSpace"
            @keyup.esc="addingSpace = false"
          />
          <button class="rounded-md bg-sky-600 px-2 text-sm text-white" @click="addSpace">✓</button>
        </div>
        <button
          v-else
          class="w-full rounded-md px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          @click="addingSpace = true"
        >
          + 新建库
        </button>
      </div>

      <!-- 用量统计（官方 API，需配置 CF_API_TOKEN） -->
      <UsagePanel />
    </aside>

    <!-- 文档列表 -->
    <section class="min-w-0 flex-1">
      <div class="mb-4 flex flex-wrap items-center gap-2">
        <button
          class="rounded-md border border-slate-300 bg-white px-2 py-2 text-sm md:hidden dark:border-slate-600 dark:bg-slate-800"
          title="库导航"
          @click="drawerOpen = true"
        >☰</button>
        <h2 class="mr-auto text-base font-semibold">{{ selectedSpaceName }}</h2>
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
          class="cursor-pointer rounded-md border border-slate-300 bg-white px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:bg-slate-800 dark:hover:bg-slate-700"
          :class="{ 'opacity-50': uploading }"
        >
          {{ uploading ? '上传中…' : '上传 .docx / .pdf' }}
          <input type="file" accept=".docx,.pdf" class="hidden" :disabled="uploading" @change="pickUpload" />
        </label>
        <select
          v-model="typeFilter"
          class="rounded-md border border-slate-300 bg-white px-2 py-2 text-sm dark:border-slate-600 dark:bg-slate-800"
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
      <p v-else-if="docs.length === 0" class="py-12 text-center text-sm text-slate-400">
        这里还没有文档，点击上方按钮新建或上传。
      </p>

      <ul v-else class="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white dark:divide-slate-700 dark:border-slate-700 dark:bg-slate-900">
        <li v-for="doc in docs" :key="doc.id" class="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
          <button class="min-w-0 flex-1 text-left" @click="openDoc(doc)">
            <span class="block truncate font-medium hover:text-sky-700">{{ doc.title }}</span>
            <span class="text-xs text-slate-400">v{{ doc.version }} · 更新于 {{ fmtTime(doc.updated_at) }}</span>
          </button>
          <span class="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{{ TYPE_LABEL[doc.doc_type] }}</span>
          <span v-if="doc.revoked === 1" class="rounded bg-red-100 px-2 py-0.5 text-xs text-red-600">已吊销</span>
          <span v-if="doc.has_password === 1" class="text-xs" title="已设访问密码">🔒</span>
          <button
            class="rounded px-2 py-1 text-xs text-sky-600 hover:bg-sky-50"
            @click="shareDoc = doc"
          >
            分享
          </button>
          <span class="relative">
            <button
              class="rounded px-2 py-1 text-sm text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="操作"
              @click="moveMenuFor = moveMenuFor === doc.id ? null : doc.id"
            >
              ⋯
            </button>
            <span
              v-if="moveMenuFor === doc.id"
              class="absolute right-0 z-20 mt-1 w-44 rounded-md border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
            >
              <p class="px-3 pt-1 pb-0.5 text-xs text-slate-400">移动到</p>
              <button
                class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                :class="{ 'text-sky-600': !doc.space_id }"
                @click="moveDocTo(doc, null)"
              >未分组</button>
              <button
                v-for="space in spaces"
                :key="space.id"
                class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                :class="{ 'text-sky-600': doc.space_id === space.id }"
                @click="moveDocTo(doc, space.id)"
              >{{ space.name }}</button>
              <span class="my-1 block border-t border-slate-100 dark:border-slate-700"></span>
              <button
                class="block w-full px-3 py-1.5 text-left text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                @click="moveMenuFor = null; renameDoc(doc)"
              >重命名</button>
              <button
                class="block w-full px-3 py-1.5 text-left text-xs text-red-500 hover:bg-red-50 dark:hover:bg-red-950"
                @click="moveMenuFor = null; removeDoc(doc, false)"
              >删除</button>
              <button
                class="block w-full px-3 py-1.5 text-left text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950"
                @click="moveMenuFor = null; removeDoc(doc, true)"
              >彻底删除</button>
            </span>
          </span>
        </li>
      </ul>

      <!-- 点击其他区域收起操作菜单 -->
      <div v-if="moveMenuFor" class="fixed inset-0 z-10" @click="moveMenuFor = null"></div>
    </section>

    <SharePanel
      v-if="shareDoc"
      :doc="shareDoc"
      @close="shareDoc = null"
      @updated="onShareUpdated"
    />
  </div>
</template>
