import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { BubbleMenu } from '@tiptap/react/menus';
import StarterKit from '@tiptap/starter-kit';
import { Markdown } from '@tiptap/markdown';
import { TableKit } from '@tiptap/extension-table';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Highlight from '@tiptap/extension-highlight';
import { BlockMath, InlineMath } from '@tiptap/extension-mathematics';
import { Placeholder } from '@tiptap/extensions';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { Button, Dialog, Field, Icon } from '@reisa/ui';
import { tabularTextToMarkdown } from '../domain/markdown.ts';

/**
 * Tiptap 所见即所得 Markdown 编辑器（原文摘录与笔记正文共用）：
 * - 底层仍以纯 Markdown 字符串与外部交互（`contentType: 'markdown'` + `getMarkdown()`）；
 * - 仅在用户实际编辑事务（`onUpdate`）中回吐 Markdown，打开旧笔记不误触发脏检查；
 * - 支持固定工具栏、选中文字浮动气泡菜单（BubbleMenu）、表格上下文操作条、
 *   行内/块级 KaTeX 公式点击原地编辑、斜杠命令（`/`）及 TSV 粘贴转表格。
 */

interface MathEditState {
  kind: 'inline' | 'block';
  pos: number;
  latex: string;
}

interface SlashMenuState {
  from: number;
  to: number;
  top: number;
  left: number;
  activeIndex: number;
}

interface SlashCommandItem {
  id: string;
  badge: string;
  title: string;
  desc: string;
  isMath?: boolean;
}

const SLASH_COMMANDS: readonly SlashCommandItem[] = [
  { id: 'h2', badge: 'H2', title: '二级标题', desc: '章节小标题' },
  { id: 'h3', badge: 'H3', title: '三级标题', desc: '子项小标题' },
  { id: 'ul', badge: '•', title: '无序列表', desc: '要点罗列' },
  { id: 'task', badge: '☑', title: '待办清单', desc: '可勾选任务项' },
  { id: 'blockquote', badge: '”', title: '引用块', desc: '摘录或强调' },
  { id: 'table', badge: '⊞', title: '表格', desc: '可视化增删行列' },
  { id: 'codeBlock', badge: '{}', title: '代码块', desc: '等宽语法区块' },
  { id: 'math', badge: '∑', title: '数学公式', desc: 'KaTeX 块级公式', isMath: true },
];

export function MarkdownEditor({
  value,
  onChange,
  placeholder,
  ariaLabel,
  rows = 9,
  compact = false,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder: string;
  ariaLabel: string;
  rows?: number;
  /** 紧凑模式（用于可折叠的原文摘录区块，隐藏斜杠提示与字数栏）。 */
  compact?: boolean;
}) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const lastEmittedRef = useRef<string>(value);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const [mathEdit, setMathEdit] = useState<MathEditState | null>(null);
  const [slashMenu, setSlashMenu] = useState<SlashMenuState | null>(null);
  const [linkDialog, setLinkDialog] = useState<{ open: boolean; url: string }>({
    open: false,
    url: 'https://',
  });
  const [renderTick, setRenderTick] = useState(0);
  const slashMenuRef = useRef<SlashMenuState | null>(null);
  slashMenuRef.current = slashMenu;

  const openMathEditor = useCallback((kind: 'inline' | 'block', latex: string, pos: number) => {
    setMathEdit({ kind, pos, latex });
  }, []);

  const extensions = useMemo(
    () => [
      StarterKit.configure({
        heading: { levels: [1, 2, 3, 4] },
        link: {
          openOnClick: false,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer nofollow' },
        },
      }),
      Markdown,
      TableKit.configure({
        table: { resizable: false },
      }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Highlight,
      InlineMath.configure({
        katexOptions: { throwOnError: false, displayMode: false },
        onClick: (node, pos) => {
          openMathEditor('inline', String(node.attrs['latex'] ?? ''), pos);
        },
      }),
      BlockMath.configure({
        katexOptions: { throwOnError: false, displayMode: true },
        onClick: (node, pos) => {
          openMathEditor('block', String(node.attrs['latex'] ?? ''), pos);
        },
      }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    [openMathEditor, placeholder],
  );

  const runSlashCommand = useCallback(
    (editorInstance: NonNullable<ReturnType<typeof useEditor>>, commandId: string) => {
      const state = slashMenuRef.current;
      if (state === null) return;
      const chain = editorInstance.chain().focus().deleteRange({ from: state.from, to: state.to });
      switch (commandId) {
        case 'h2':
          chain.toggleHeading({ level: 2 }).run();
          break;
        case 'h3':
          chain.toggleHeading({ level: 3 }).run();
          break;
        case 'ul':
          chain.toggleBulletList().run();
          break;
        case 'task':
          chain.toggleTaskList().run();
          break;
        case 'blockquote':
          chain.toggleBlockquote().run();
          break;
        case 'table':
          chain.insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run();
          break;
        case 'codeBlock':
          chain.toggleCodeBlock().run();
          break;
        case 'math':
          chain.insertBlockMath({ latex: 'E = mc^2' }).run();
          break;
      }
      setSlashMenu(null);
    },
    [],
  );

  const editor = useEditor({
    extensions,
    content: value,
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: compact ? 'card-note-tiptap-surface compact' : 'card-note-tiptap-surface',
        'aria-label': ariaLabel,
        style: `min-height: ${Math.max(compact ? 96 : 240, rows * 26)}px`,
      },
      handlePaste: (view, event) => {
        const plain = event.clipboardData?.getData('text/plain') ?? '';
        if (plain === '') return false;
        const converted = tabularTextToMarkdown(plain);
        if (converted === null) return false;
        event.preventDefault();
        // 复用现有 TSV 转 Markdown 表格逻辑，交由 @tiptap/markdown 解析为可视化表格节点。
        if (editor !== null) {
          editor.commands.insertContent(converted, { contentType: 'markdown' });
          return true;
        }
        return false;
      },
      handleKeyDown: (_view, event) => {
        const current = slashMenuRef.current;
        if (current === null) return false;
        if (event.key === 'Escape') {
          event.preventDefault();
          setSlashMenu(null);
          return true;
        }
        if (event.key === 'ArrowDown') {
          event.preventDefault();
          setSlashMenu((prev) =>
            prev === null
              ? null
              : { ...prev, activeIndex: (prev.activeIndex + 1) % SLASH_COMMANDS.length },
          );
          return true;
        }
        if (event.key === 'ArrowUp') {
          event.preventDefault();
          setSlashMenu((prev) =>
            prev === null
              ? null
              : {
                  ...prev,
                  activeIndex:
                    (prev.activeIndex - 1 + SLASH_COMMANDS.length) % SLASH_COMMANDS.length,
                },
          );
          return true;
        }
        if (event.key === 'Enter' && !event.isComposing && editor !== null) {
          event.preventDefault();
          const chosen = SLASH_COMMANDS[current.activeIndex];
          if (chosen !== undefined) {
            runSlashCommand(editor, chosen.id);
          }
          return true;
        }
        return false;
      },
    },
    onUpdate: ({ editor: ed }) => {
      const nextMarkdown = ed.getMarkdown();
      lastEmittedRef.current = nextMarkdown;
      onChangeRef.current(nextMarkdown);
      setRenderTick((t) => t + 1);

      if (compact) return;
      const { $from, empty } = ed.state.selection;
      if (!empty || $from.parent.type.name !== 'paragraph' || $from.parent.textContent !== '/') {
        if (slashMenuRef.current !== null) setSlashMenu(null);
        return;
      }
      const wrapper = wrapperRef.current;
      if (wrapper === null) return;
      const coords = ed.view.coordsAtPos($from.pos);
      const rect = wrapper.getBoundingClientRect();
      setSlashMenu({
        from: $from.pos - 1,
        to: $from.pos,
        top: Math.max(40, coords.bottom - rect.top + 6),
        left: Math.max(8, Math.min(rect.width - 230, coords.left - rect.left)),
        activeIndex: 0,
      });
    },
    onSelectionUpdate: ({ editor: ed }) => {
      setRenderTick((t) => t + 1);
      const { $from, empty } = ed.state.selection;
      if (
        slashMenuRef.current !== null &&
        (!empty || $from.parent.textContent !== '/' || $from.parent.type.name !== 'paragraph')
      ) {
        setSlashMenu(null);
      }
    },
  });

  // 同步外部 value 变化（如切换/加载笔记）；忽略编辑器自身刚回吐的值以保住光标与 IME。
  useEffect(() => {
    if (editor === null) return;
    if (value === lastEmittedRef.current) return;
    lastEmittedRef.current = value;
    editor.commands.setContent(value, { contentType: 'markdown', emitUpdate: false });
    setRenderTick((t) => t + 1);
  }, [editor, value]);

  const handleOpenLinkDialog = () => {
    if (editor === null) return;
    const prevHref = String(editor.getAttributes('link')['href'] ?? 'https://');
    setLinkDialog({ open: true, url: prevHref === '' ? 'https://' : prevHref });
  };

  const handleApplyLink = () => {
    if (editor === null) return;
    const url = linkDialog.url.trim();
    if (url === '' || url === 'https://') {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange('link').setLink({ href: url }).run();
    }
    setLinkDialog({ open: false, url: 'https://' });
  };

  const handleApplyMath = () => {
    if (editor === null || mathEdit === null) return;
    const trimmed = mathEdit.latex.trim();
    if (trimmed === '') {
      if (mathEdit.kind === 'inline') {
        editor.chain().focus().deleteInlineMath({ pos: mathEdit.pos }).run();
      } else {
        editor.chain().focus().deleteBlockMath({ pos: mathEdit.pos }).run();
      }
    } else if (mathEdit.kind === 'inline') {
      editor.chain().focus().updateInlineMath({ pos: mathEdit.pos, latex: trimmed }).run();
    } else {
      editor.chain().focus().updateBlockMath({ pos: mathEdit.pos, latex: trimmed }).run();
    }
    setMathEdit(null);
  };

  const handleDeleteMath = () => {
    if (editor === null || mathEdit === null) return;
    if (mathEdit.kind === 'inline') {
      editor.chain().focus().deleteInlineMath({ pos: mathEdit.pos }).run();
    } else {
      editor.chain().focus().deleteBlockMath({ pos: mathEdit.pos }).run();
    }
    setMathEdit(null);
  };

  // 利用 renderTick 触发工具栏激活态更新。
  void renderTick;
  const inTable = editor?.isActive('table') ?? false;
  const charCount = useMemo(() => {
    if (editor === null) return value.replace(/\s+/g, '').length;
    return editor.getText().replace(/\s+/g, '').length;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor, value, renderTick]);

  const mathPreviewHtml = useMemo(() => {
    if (mathEdit === null) return '';
    try {
      return katex.renderToString(mathEdit.latex || '\\text{请输入公式}', {
        throwOnError: false,
        displayMode: mathEdit.kind === 'block',
      });
    } catch {
      return '';
    }
  }, [mathEdit]);

  return (
    <div className="card-note-md-editor">
      <div className="card-note-tiptap-shell" ref={wrapperRef}>
        <div className="card-note-tiptap-toolbar" role="toolbar" aria-label={`${ariaLabel}工具栏`}>
          <ToolbarBtn
            label="撤销"
            disabled={!editor?.can().undo()}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <Icon name="refresh" size={14} className="card-note-icon-flip" />
          </ToolbarBtn>
          <ToolbarBtn
            label="重做"
            disabled={!editor?.can().redo()}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <Icon name="refresh" size={14} />
          </ToolbarBtn>
          <span className="card-note-tiptap-divider" aria-hidden="true" />
          <ToolbarBtn
            label="二级标题"
            active={editor?.isActive('heading', { level: 2 })}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            <span className="card-note-tb-text">H2</span>
          </ToolbarBtn>
          <ToolbarBtn
            label="三级标题"
            active={editor?.isActive('heading', { level: 3 })}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            <span className="card-note-tb-text">H3</span>
          </ToolbarBtn>
          <span className="card-note-tiptap-divider" aria-hidden="true" />
          <ToolbarBtn
            label="粗体"
            active={editor?.isActive('bold')}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <Icon name="bold" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="斜体"
            active={editor?.isActive('italic')}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <Icon name="italic" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="删除线"
            active={editor?.isActive('strike')}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <span className="card-note-tb-text strike">S</span>
          </ToolbarBtn>
          <ToolbarBtn
            label="行内代码"
            active={editor?.isActive('code')}
            onClick={() => editor?.chain().focus().toggleCode().run()}
          >
            <Icon name="code" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="高亮"
            active={editor?.isActive('highlight')}
            onClick={() => editor?.chain().focus().toggleHighlight().run()}
          >
            <span className="card-note-tb-text mark">A</span>
          </ToolbarBtn>
          <span className="card-note-tiptap-divider" aria-hidden="true" />
          <ToolbarBtn
            label="引用"
            active={editor?.isActive('blockquote')}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            <Icon name="quote" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="无序列表"
            active={editor?.isActive('bulletList')}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <Icon name="list" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="有序列表"
            active={editor?.isActive('orderedList')}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <Icon name="orderedList" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="待办清单"
            active={editor?.isActive('taskList')}
            onClick={() => editor?.chain().focus().toggleTaskList().run()}
          >
            <Icon name="check" size={14} />
          </ToolbarBtn>
          <span className="card-note-tiptap-divider" aria-hidden="true" />
          <ToolbarBtn
            label="代码块"
            active={editor?.isActive('codeBlock')}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          >
            <span className="card-note-tb-text mono">{'{}'}</span>
          </ToolbarBtn>
          <ToolbarBtn
            label="插入表格"
            active={inTable}
            onClick={() =>
              editor?.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()
            }
          >
            <Icon name="table" size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            label="插入公式"
            onClick={() => editor?.chain().focus().insertBlockMath({ latex: 'E = mc^2' }).run()}
          >
            <span className="card-note-tb-text math">∑</span>
          </ToolbarBtn>
          <ToolbarBtn
            label="插入链接"
            active={editor?.isActive('link')}
            onClick={handleOpenLinkDialog}
          >
            <Icon name="link" size={14} />
          </ToolbarBtn>
        </div>

        {inTable && editor !== null && (
          <div className="card-note-table-context-bar" role="toolbar" aria-label="表格操作">
            <span>表格操作</span>
            <button type="button" onClick={() => editor.chain().focus().addRowAfter().run()}>
              + 下方加行
            </button>
            <button type="button" onClick={() => editor.chain().focus().addColumnAfter().run()}>
              + 右侧加列
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => editor.chain().focus().deleteRow().run()}
            >
              删除行
            </button>
            <button
              type="button"
              className="danger"
              onClick={() => editor.chain().focus().deleteColumn().run()}
            >
              删除列
            </button>
            <button
              type="button"
              className="danger push-right"
              onClick={() => editor.chain().focus().deleteTable().run()}
            >
              删除整表
            </button>
          </div>
        )}

        {editor !== null && (
          <BubbleMenu
            editor={editor}
            className="card-note-bubble-menu"
            shouldShow={({ editor: ed, state }) => {
              if (state.selection.empty) return false;
              if (ed.isActive('codeBlock')) return false;
              if (ed.isActive('inlineMath') || ed.isActive('blockMath')) return false;
              return true;
            }}
          >
            <ToolbarBtn
              label="粗体"
              active={editor.isActive('bold')}
              onClick={() => editor.chain().focus().toggleBold().run()}
            >
              <Icon name="bold" size={14} />
            </ToolbarBtn>
            <ToolbarBtn
              label="斜体"
              active={editor.isActive('italic')}
              onClick={() => editor.chain().focus().toggleItalic().run()}
            >
              <Icon name="italic" size={14} />
            </ToolbarBtn>
            <ToolbarBtn
              label="删除线"
              active={editor.isActive('strike')}
              onClick={() => editor.chain().focus().toggleStrike().run()}
            >
              <span className="card-note-tb-text strike">S</span>
            </ToolbarBtn>
            <ToolbarBtn
              label="行内代码"
              active={editor.isActive('code')}
              onClick={() => editor.chain().focus().toggleCode().run()}
            >
              <Icon name="code" size={14} />
            </ToolbarBtn>
            <ToolbarBtn
              label="高亮"
              active={editor.isActive('highlight')}
              onClick={() => editor.chain().focus().toggleHighlight().run()}
            >
              <span className="card-note-tb-text mark">A</span>
            </ToolbarBtn>
            <span className="card-note-tiptap-divider" aria-hidden="true" />
            <ToolbarBtn
              label="链接"
              active={editor.isActive('link')}
              onClick={handleOpenLinkDialog}
            >
              <Icon name="link" size={14} />
            </ToolbarBtn>
          </BubbleMenu>
        )}

        <EditorContent editor={editor} />

        {slashMenu !== null && editor !== null && (
          <div
            className="card-note-slash-menu"
            style={{ top: slashMenu.top, left: slashMenu.left }}
            role="menu"
            aria-label="插入内容"
          >
            <div className="card-note-slash-title">插入内容</div>
            {SLASH_COMMANDS.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="menuitem"
                className={
                  index === slashMenu.activeIndex
                    ? 'card-note-slash-item active'
                    : 'card-note-slash-item'
                }
                onMouseDown={(event) => {
                  event.preventDefault();
                  runSlashCommand(editor, item.id);
                }}
              >
                <span className={item.isMath ? 'card-note-slash-badge math' : 'card-note-slash-badge'}>
                  {item.badge}
                </span>
                <span className="card-note-slash-meta">
                  <strong>{item.title}</strong>
                  <span>{item.desc}</span>
                </span>
              </button>
            ))}
          </div>
        )}
      </div>

      {!compact && (
        <div className="card-note-tiptap-footer-hint">
          <span>约 {charCount} 字</span>
          <span>输入 / 插入块 · 选中文字弹出格式栏 · 点击公式或表格原地编辑</span>
        </div>
      )}

      <Dialog
        open={mathEdit !== null}
        onClose={() => setMathEdit(null)}
        title={mathEdit?.kind === 'inline' ? '编辑行内公式' : '编辑块级公式'}
      >
        <div className="card-note-prompt">
          <Field label="LaTeX 表达式">
            <input
              data-autofocus
              value={mathEdit?.latex ?? ''}
              placeholder="例如：T(n) = O(n \\log n)"
              onChange={(event) =>
                setMathEdit((prev) =>
                  prev === null ? null : { ...prev, latex: event.target.value },
                )
              }
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) handleApplyMath();
              }}
            />
          </Field>
          <div
            className="card-note-math-dialog-preview"
            dangerouslySetInnerHTML={{ __html: mathPreviewHtml }}
          />
          <div className="card-note-prompt-footer">
            <Button variant="ghost" onClick={handleDeleteMath}>
              删除公式
            </Button>
            <Button variant="ghost" onClick={() => setMathEdit(null)}>
              取消
            </Button>
            <Button variant="primary" onClick={handleApplyMath}>
              更新公式
            </Button>
          </div>
        </div>
      </Dialog>

      <Dialog
        open={linkDialog.open}
        onClose={() => setLinkDialog({ open: false, url: 'https://' })}
        title="插入或编辑链接"
      >
        <div className="card-note-prompt">
          <Field label="链接地址" hint="留空并确定可移除已有链接。">
            <input
              data-autofocus
              value={linkDialog.url}
              placeholder="https://example.com"
              onChange={(event) => setLinkDialog((prev) => ({ ...prev, url: event.target.value }))}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) handleApplyLink();
              }}
            />
          </Field>
          <div className="card-note-prompt-footer">
            <Button
              variant="ghost"
              onClick={() => setLinkDialog({ open: false, url: 'https://' })}
            >
              取消
            </Button>
            <Button variant="primary" onClick={handleApplyLink}>
              确定
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}

function ToolbarBtn({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className={active ? 'card-note-tb-btn active' : 'card-note-tb-btn'}
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => {
        event.preventDefault();
        if (!disabled) onClick();
      }}
    >
      {children}
    </button>
  );
}
