<script setup lang="ts">
import { ref, watch } from 'vue';
import { EditorContent, useEditor } from '@tiptap/vue-3';
import StarterKit from '@tiptap/starter-kit';
import Image from '@tiptap/extension-image';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import { Markdown } from 'tiptap-markdown';
import { adminApi } from '../api';

interface MarkdownStorage {
  markdown: { getMarkdown: () => string };
}

const props = defineProps<{
  content: string;
  editable: boolean;
  docId: string;
  token: string;
}>();

const emit = defineEmits<{ update: [markdown: string] }>();

function readMarkdown(editor: { storage: Record<string, unknown> }): string {
  return (editor.storage as unknown as MarkdownStorage).markdown.getMarkdown();
}

const uploadingImage = ref(false);
const imageInput = ref<HTMLInputElement>();
// 移动端默认收起工具栏，桌面默认展开
const toolbarOpen = ref(window.innerWidth >= 768);

async function uploadAndInsert(file: File) {
  uploadingImage.value = true;
  try {
    const { url } = await adminApi.uploadImage(file, props.docId);
    // URL 携带当前 token，图片权限与正文一致（见 worker 公共图片路由）
    editor.value?.chain().focus().setImage({ src: `${url}?token=${props.token}` }).run();
  } catch (e) {
    window.alert(e instanceof Error ? e.message : '图片上传失败');
  } finally {
    uploadingImage.value = false;
  }
}

function pickImage() {
  imageInput.value?.click();
}

function onPickImage(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void uploadAndInsert(file);
}

const editor = useEditor({
  content: props.content,
  editable: props.editable,
  extensions: [
    StarterKit,
    Image,
    Placeholder.configure({ placeholder: '开始输入，支持 Markdown 快捷键（#、-、``` 等）…' }),
    Table.configure({ resizable: false }),
    TableRow,
    TableHeader,
    TableCell,
    Markdown,
  ],
  editorProps: {
    attributes: {
      class: 'prose prose-slate dark:prose-invert max-w-none px-4 py-3 focus:outline-none min-h-[50vh]',
    },
    handlePaste: (_view, event) => {
      const image = Array.from(event.clipboardData?.files ?? []).find((f) =>
        f.type.startsWith('image/'),
      );
      if (!image || !props.editable) return false;
      event.preventDefault();
      void uploadAndInsert(image);
      return true;
    },
  },
  onUpdate: ({ editor }) => {
    emit('update', readMarkdown(editor));
  },
});

watch(
  () => props.editable,
  (value) => editor.value?.setEditable(value),
);

function setContent(markdown: string) {
  editor.value?.commands.setContent(markdown);
}

function getHTML(): string {
  return editor.value?.getHTML() ?? '';
}

defineExpose({ setContent, getHTML });

const btn = 'rounded px-2 py-1 text-sm text-slate-600 hover:bg-slate-200 disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-700';
</script>

<template>
  <div class="print-area rounded-lg border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900">
    <!-- 工具栏：横向滚动 + 可折叠，兼容移动端与虚拟键盘 -->
    <div
      v-if="editable"
      class="no-print flex items-center border-b border-slate-200 px-2 py-1.5 dark:border-slate-700"
    >
      <button
        class="mr-1 shrink-0 rounded px-2 py-1 text-xs text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700"
        :title="toolbarOpen ? '收起工具栏' : '展开工具栏'"
        @click="toolbarOpen = !toolbarOpen"
      >
        {{ toolbarOpen ? '▲ 收起' : '▼ 工具' }}
      </button>
      <div v-show="toolbarOpen" class="flex items-center gap-0.5 overflow-x-auto whitespace-nowrap">
      <button :class="btn" title="加粗" @click="editor?.chain().focus().toggleBold().run()"><b>B</b></button>
      <button :class="btn" title="斜体" @click="editor?.chain().focus().toggleItalic().run()"><i>I</i></button>
      <button :class="btn" title="删除线" @click="editor?.chain().focus().toggleStrike().run()"><s>S</s></button>
      <button :class="btn" title="行内代码" @click="editor?.chain().focus().toggleCode().run()">&lt;/&gt;</button>
      <span class="mx-1 h-4 w-px bg-slate-200"></span>
      <button :class="btn" title="标题 1" @click="editor?.chain().focus().toggleHeading({ level: 1 }).run()">H1</button>
      <button :class="btn" title="标题 2" @click="editor?.chain().focus().toggleHeading({ level: 2 }).run()">H2</button>
      <button :class="btn" title="标题 3" @click="editor?.chain().focus().toggleHeading({ level: 3 }).run()">H3</button>
      <span class="mx-1 h-4 w-px bg-slate-200"></span>
      <button :class="btn" title="无序列表" @click="editor?.chain().focus().toggleBulletList().run()">• 列表</button>
      <button :class="btn" title="有序列表" @click="editor?.chain().focus().toggleOrderedList().run()">1. 列表</button>
      <button :class="btn" title="引用" @click="editor?.chain().focus().toggleBlockquote().run()">❝ 引用</button>
      <button :class="btn" title="代码块" @click="editor?.chain().focus().toggleCodeBlock().run()">{ } 代码块</button>
      <button :class="btn" title="插入表格" @click="editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()">▦ 表格</button>
      <button :class="btn" title="插入图片" :disabled="uploadingImage" @click="pickImage">
        {{ uploadingImage ? '上传中…' : '🖼 图片' }}
      </button>
      <span class="mx-1 h-4 w-px bg-slate-200"></span>
      <button :class="btn" title="撤销" @click="editor?.chain().focus().undo().run()">↩</button>
      <button :class="btn" title="重做" @click="editor?.chain().focus().redo().run()">↪</button>
      </div>
    </div>
    <EditorContent :editor="editor" />
    <input ref="imageInput" type="file" accept="image/*" class="hidden" @change="onPickImage" />
  </div>
</template>
