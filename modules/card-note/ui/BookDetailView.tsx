import { useCallback, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Dialog, EmptyState, Icon, IconButton, PageHeading, Tabs } from '@reisa/ui';
import {
  createSection,
  deleteSection,
  errorMessage,
  exportBookToFile,
  getBook,
  getNoteTags,
  listNotes,
  listSections,
  moveNoteToSection,
  pickSavePath,
  previewExport,
  reorderSections,
  updateBook,
  updateSection,
  type ExportFormatJson,
  type NoteJson,
  type SectionJson,
  type TagJson,
} from './client.ts';
import { formatTime, pageLabel } from './format.ts';
import { PromptDialog } from './PromptDialog.tsx';
import { SectionsManageDialog } from './SectionsManageDialog.tsx';

interface NoteRow {
  note: NoteJson;
  tags: TagJson[];
}

const VIEW_MODES = ['列表', '网格'] as const;
type SortOrder = 'desc' | 'asc';
type SectionFilter = 'all' | 'uncategorized' | string;

/** 创建时间排序选项（runtime 基准为 DESC, id ASC）：默认倒序，稳定排序保留 id ASC 同值次序。 */
const SORT_OPTIONS: ReadonlyArray<{ value: SortOrder; label: string }> = [
  { value: 'desc', label: '创建时间倒序' },
  { value: 'asc', label: '创建时间升序' },
];

/**
 * 笔记本详情（源 BookDetailPage，FR-08/FR-09/FR-11 + 笔记本内分类层）：
 * 方案 A 顶部分类栏（全部 / 各分类 / 未分类 / 新建 / 管理）+
 * 「全部」视图默认按分类折叠分组展示（可切换平铺）+
 * 列表/卡片网格双视图 + 卡片快捷移动分类 + 搜索 + 创建时间升/倒序。
 */
export function BookDetailView({
  bookId,
  notify,
  refreshToken,
  onBack,
  onOpenEditor,
}: {
  bookId: string;
  notify: (message: string) => void;
  refreshToken: number;
  onBack: () => void;
  onOpenEditor: (noteId: string | null, initialSectionId?: string | null) => void;
}) {
  const [title, setTitle] = useState<string | null>(null);
  const [remark, setRemark] = useState<string | null>(null);
  const [editingInfo, setEditingInfo] = useState(false);
  const [sections, setSections] = useState<SectionJson[]>([]);
  const [allRows, setAllRows] = useState<NoteRow[] | null>(null);
  const [activeSection, setActiveSection] = useState<SectionFilter>('all');
  const [groupInAll, setGroupInAll] = useState(true);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [creatingSection, setCreatingSection] = useState(false);
  const [managingSections, setManagingSections] = useState(false);
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [viewMode, setViewMode] = useState<'列表' | '网格'>('列表');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedQuery(query), 250);
    return () => window.clearTimeout(timer);
  }, [query]);

  const refresh = useCallback(
    async (options?: { silent?: boolean }) => {
      try {
        const book = await getBook(bookId);
        if (book === null) {
          notify('笔记本不存在或已被删除');
          onBack();
          return;
        }
        setTitle(book.title);
        setRemark(book.remark);
        const [bookSections, notes] = await Promise.all([
          listSections(bookId),
          listNotes(bookId, ''),
        ]);
        const tagsPerNote = await Promise.all(notes.map((note) => getNoteTags(note.id)));
        setSections(bookSections);
        setAllRows(notes.map((note, index) => ({ note, tags: tagsPerNote[index] ?? [] })));
        setActiveSection((current) => {
          if (current === 'all' || current === 'uncategorized') return current;
          return bookSections.some((section) => section.id === current) ? current : 'all';
        });
      } catch (error) {
        if (options?.silent !== true) notify(errorMessage(error));
      }
    },
    [bookId, notify, onBack],
  );

  // Q5 刷新策略：操作后主动刷新 + 5 秒轮询；轮询承接页面外变更（克隆/同步导入、
  // 后台自动同步），失败时静默保留当前数据，避免错误提示重复弹出。
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh({ silent: true }), 5000);
    return () => clearInterval(timer);
  }, [refresh, refreshToken]);

  const sectionById = useMemo(() => {
    return new Map(sections.map((section) => [section.id, section]));
  }, [sections]);

  const sectionNoteCounts = useMemo(() => {
    const counts = new Map<string, number>();
    if (allRows === null) return counts;
    for (const row of allRows) {
      if (row.note.sectionId === null) continue;
      counts.set(row.note.sectionId, (counts.get(row.note.sectionId) ?? 0) + 1);
    }
    return counts;
  }, [allRows]);

  const uncategorizedCount = useMemo(() => {
    if (allRows === null) return 0;
    return allRows.filter((row) => row.note.sectionId === null).length;
  }, [allRows]);

  const filteredSortedRows = useMemo(() => {
    if (allRows === null) return null;
    const normalizedQuery = debouncedQuery.trim().toLocaleLowerCase();
    const filtered = allRows.filter(({ note }) => {
      if (activeSection === 'uncategorized' && note.sectionId !== null) return false;
      if (
        activeSection !== 'all' &&
        activeSection !== 'uncategorized' &&
        note.sectionId !== activeSection
      ) {
        return false;
      }
      if (normalizedQuery !== '') {
        const hitQuote = note.quote.toLocaleLowerCase().includes(normalizedQuery);
        const hitComment = (note.comment ?? '').toLocaleLowerCase().includes(normalizedQuery);
        if (!hitQuote && !hitComment) return false;
      }
      return true;
    });
    if (sortOrder === 'asc') {
      return [...filtered].sort((left, right) => left.note.createdAt - right.note.createdAt);
    }
    return filtered;
  }, [allRows, activeSection, debouncedQuery, sortOrder]);

  const groupedSections = useMemo(() => {
    if (filteredSortedRows === null || activeSection !== 'all' || !groupInAll) return null;
    if (sections.length === 0) return null;
    const groups: Array<{
      key: string;
      name: string;
      isUncategorized: boolean;
      items: NoteRow[];
    }> = [];
    for (const section of sections) {
      const items = filteredSortedRows.filter((row) => row.note.sectionId === section.id);
      if (items.length > 0) {
        groups.push({ key: section.id, name: section.name, isUncategorized: false, items });
      }
    }
    const uncategorized = filteredSortedRows.filter((row) => row.note.sectionId === null);
    if (uncategorized.length > 0) {
      groups.push({
        key: 'uncategorized',
        name: '未分类',
        isUncategorized: true,
        items: uncategorized,
      });
    }
    return groups;
  }, [filteredSortedRows, activeSection, groupInAll, sections]);

  const handleExport = async (format: ExportFormatJson) => {
    setExportOpen(false);
    setExporting(true);
    try {
      const preview = await previewExport(bookId, format);
      const target = await pickSavePath(preview.suggestedFileName, [
        format === 'json' ? 'json' : 'md',
      ]);
      if (target === null) return;
      await exportBookToFile(bookId, format, target);
      notify(`已导出：${preview.suggestedFileName}`);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setExporting(false);
    }
  };

  const handleUpdateInfo = async (newTitle: string, newRemark: string) => {
    try {
      await updateBook(bookId, newTitle, newRemark === '' ? null : newRemark);
      await refresh();
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const handleCreateSection = async (name: string) => {
    try {
      const created = await createSection(bookId, name);
      await refresh();
      notify(`已创建分类「${created.name}」`);
    } catch (error) {
      notify(errorMessage(error));
      throw error;
    }
  };

  const handleRenameSection = async (section: SectionJson, newName: string) => {
    try {
      const updated = await updateSection(section.id, newName);
      await refresh();
      notify(`已重命名为「${updated.name}」`);
    } catch (error) {
      notify(errorMessage(error));
      throw error;
    }
  };

  const handleReorderSections = async (orderedIds: string[]) => {
    try {
      await reorderSections(bookId, orderedIds);
      await refresh();
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const handleDeleteSection = async (section: SectionJson, noteCount: number) => {
    const detail =
      noteCount > 0
        ? `其下 ${noteCount} 条笔记不会被删除，将自动移至「未分类」。`
        : '该分类下暂无笔记。';
    if (!window.confirm(`删除分类「${section.name}」？\n${detail}`)) {
      return;
    }
    try {
      await deleteSection(section.id);
      if (activeSection === section.id) {
        setActiveSection('all');
      }
      await refresh();
      notify(
        noteCount > 0
          ? `已删除分类「${section.name}」，${noteCount} 条笔记已移至「未分类」`
          : `已删除分类「${section.name}」`,
      );
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const handleQuickMove = async (noteId: string, nextSectionId: string | null) => {
    try {
      await moveNoteToSection(noteId, nextSectionId);
      await refresh();
      const targetName =
        nextSectionId === null ? null : (sectionById.get(nextSectionId)?.name ?? null);
      notify(targetName === null ? '已移至「未分类」' : `已移至「${targetName}」`);
    } catch (error) {
      notify(errorMessage(error));
    }
  };

  const presetSectionForNew =
    activeSection !== 'all' && activeSection !== 'uncategorized' ? activeSection : null;
  const activeSectionName =
    presetSectionForNew !== null ? (sectionById.get(presetSectionForNew)?.name ?? null) : null;
  const showFlatSectionBadge = activeSection === 'all' && !groupInAll && sections.length > 0;

  return (
    <div className="card-note-view">
      <div className="card-note-toolbar">
        <Button variant="ghost" onClick={onBack}>
          ← 返回笔记本
        </Button>
      </div>

      <PageHeading eyebrow="卡片笔记" title={title ?? '正在加载…'}>
        <IconButton
          name="edit"
          label="编辑笔记本信息"
          disabled={title === null}
          onClick={() => setEditingInfo(true)}
        />
        <Button disabled={exporting} onClick={() => setExportOpen(true)}>
          {exporting ? '导出中…' : '导出笔记本'}
        </Button>
        <Button variant="primary" onClick={() => onOpenEditor(null, presetSectionForNew)}>
          <Icon name="plus" size={16} /> 新建笔记
        </Button>
      </PageHeading>

      {remark !== null && <p className="card-note-book-remark">{remark}</p>}

      {/* 方案 A：顶部分类筛选栏（横向可滚动，保持主视图全宽） */}
      <div className="card-note-section-bar" role="tablist" aria-label="笔记本内分类">
        <button
          type="button"
          role="tab"
          aria-selected={activeSection === 'all'}
          className={
            activeSection === 'all' ? 'card-note-section-pill active' : 'card-note-section-pill'
          }
          onClick={() => setActiveSection('all')}
        >
          <span>全部</span>
          <span className="card-note-section-count">{allRows?.length ?? 0}</span>
        </button>

        {sections.map((section) => {
          const isActive = activeSection === section.id;
          return (
            <button
              key={section.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              className={isActive ? 'card-note-section-pill active' : 'card-note-section-pill'}
              onClick={() => setActiveSection(section.id)}
            >
              <Icon name="folder" size={13} />
              <span>{section.name}</span>
              <span className="card-note-section-count">
                {sectionNoteCounts.get(section.id) ?? 0}
              </span>
            </button>
          );
        })}

        {(sections.length > 0 || uncategorizedCount > 0) && (
          <button
            type="button"
            role="tab"
            aria-selected={activeSection === 'uncategorized'}
            className={
              activeSection === 'uncategorized'
                ? 'card-note-section-pill dashed active'
                : 'card-note-section-pill dashed'
            }
            onClick={() => setActiveSection('uncategorized')}
          >
            <span>未分类</span>
            <span className="card-note-section-count">{uncategorizedCount}</span>
          </button>
        )}

        <button
          type="button"
          className="card-note-section-action"
          onClick={() => setCreatingSection(true)}
        >
          <Icon name="plus" size={13} /> 新建分类
        </button>
        {sections.length > 0 && (
          <button
            type="button"
            className="card-note-section-action ghost"
            onClick={() => setManagingSections(true)}
          >
            <Icon name="sliders" size={13} /> 管理
          </button>
        )}
      </div>

      <div className="card-note-library-tools">
        <span className="card-note-result-count" role="status">
          {filteredSortedRows === null
            ? '正在加载…'
            : `${debouncedQuery.trim() === '' ? '共' : '找到'} ${filteredSortedRows.length} 条笔记`}
        </span>
        <div className="card-note-search" role="search">
          <Icon name="search" size={16} />
          <input
            aria-label="搜索本笔记本的笔记"
            value={query}
            placeholder="搜索本笔记本的原文与正文"
            onChange={(event) => setQuery(event.target.value)}
          />
          {query !== '' && (
            <IconButton name="close" label="清空搜索" onClick={() => setQuery('')} />
          )}
        </div>
        {activeSection === 'all' && sections.length > 0 && (
          <button
            type="button"
            className={groupInAll ? 'card-note-group-toggle active' : 'card-note-group-toggle'}
            aria-pressed={groupInAll}
            onClick={() => setGroupInAll((current) => !current)}
          >
            {groupInAll ? '分组展示' : '平铺展示'}
          </button>
        )}
        <select
          className="card-note-sort"
          aria-label="按创建时间排序"
          value={sortOrder}
          onChange={(event) => setSortOrder(event.target.value === 'asc' ? 'asc' : 'desc')}
        >
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <Tabs
          items={VIEW_MODES}
          value={viewMode}
          onChange={(value) => setViewMode(value === '网格' ? '网格' : '列表')}
        />
      </div>

      {filteredSortedRows !== null &&
        filteredSortedRows.length === 0 &&
        debouncedQuery.trim() !== '' && (
          <EmptyState
            icon="search"
            title="没有匹配的笔记"
            description={`当前筛选范围内没有原文或正文包含「${debouncedQuery.trim()}」。`}
          >
            <Button onClick={() => setQuery('')}>清空搜索</Button>
          </EmptyState>
        )}

      {filteredSortedRows !== null &&
        filteredSortedRows.length === 0 &&
        debouncedQuery.trim() === '' && (
          <EmptyState
            icon={activeSectionName !== null ? 'folder' : 'document'}
            title={
              activeSectionName !== null
                ? `「${activeSectionName}」还没有笔记`
                : activeSection === 'uncategorized'
                  ? '没有未分类的笔记'
                  : '还没有笔记'
            }
            description={
              activeSectionName !== null
                ? '可以直接在此分类下新建笔记，或从其他分类快速移动过来。'
                : '新建一张笔记卡片，记录书中的摘录与想法。'
            }
          >
            <Button variant="primary" onClick={() => onOpenEditor(null, presetSectionForNew)}>
              {activeSectionName !== null ? `在「${activeSectionName}」新建` : '新建笔记'}
            </Button>
          </EmptyState>
        )}

      {groupedSections !== null && groupedSections.length > 0 && (
        <div className="card-note-groups">
          {groupedSections.map((group) => {
            const collapsed = Boolean(collapsedGroups[group.key]);
            return (
              <section key={group.key} className="card-note-group-section">
                <div className="card-note-group-header">
                  <button
                    type="button"
                    className="card-note-group-heading"
                    aria-expanded={!collapsed}
                    onClick={() =>
                      setCollapsedGroups((current) => ({
                        ...current,
                        [group.key]: !current[group.key],
                      }))
                    }
                  >
                    <Icon name={collapsed ? 'chevronRight' : 'chevronDown'} size={16} />
                    {!group.isUncategorized && <Icon name="folder" size={15} />}
                    <strong>{group.name}</strong>
                    <span className="card-note-group-count">{group.items.length}</span>
                  </button>
                  {!group.isUncategorized && (
                    <button
                      type="button"
                      className="card-note-group-add"
                      onClick={() => onOpenEditor(null, group.key)}
                    >
                      <Icon name="plus" size={13} /> 在此新建
                    </button>
                  )}
                </div>
                {!collapsed &&
                  renderNotesCollection({
                    items: group.items,
                    viewMode,
                    sections,
                    sectionById,
                    showSectionBadge: false,
                    onOpenEditor,
                    onQuickMove: (noteId, nextId) => void handleQuickMove(noteId, nextId),
                  })}
              </section>
            );
          })}
        </div>
      )}

      {groupedSections === null &&
        filteredSortedRows !== null &&
        filteredSortedRows.length > 0 &&
        renderNotesCollection({
          items: filteredSortedRows,
          viewMode,
          sections,
          sectionById,
          showSectionBadge: showFlatSectionBadge,
          onOpenEditor,
          onQuickMove: (noteId, nextId) => void handleQuickMove(noteId, nextId),
        })}

      <Dialog open={exportOpen} onClose={() => setExportOpen(false)} title="导出笔记本">
        <div className="card-note-export">
          <p className="card-note-export-hint">
            导出内容仅包含当前笔记本的笔记（存在分类时按分类组织），不含附件。
          </p>
          <Button disabled={exporting} onClick={() => void handleExport('markdown')}>
            Markdown（.md）
          </Button>
          <Button disabled={exporting} onClick={() => void handleExport('json')}>
            JSON（.json，保留 ID、分类、页码、标签与内容版本）
          </Button>
        </div>
      </Dialog>

      <PromptDialog
        open={editingInfo}
        title="编辑笔记本"
        label="笔记本名称"
        initial={title ?? ''}
        secondary={{
          label: '备注（可选）',
          placeholder: '记录这本书的来源、阅读状态或任何说明…',
          initial: remark ?? '',
        }}
        confirmText="保存"
        onSubmit={handleUpdateInfo}
        onClose={() => setEditingInfo(false)}
      />

      <PromptDialog
        open={creatingSection}
        title="新建分类"
        label="分类名称"
        hint="分类仅在当前笔记本内可见，不允许同名。"
        placeholder="例如：核心概念、案例素材、待验证问题…"
        confirmText="创建"
        onSubmit={(name) => handleCreateSection(name)}
        onClose={() => setCreatingSection(false)}
      />

      <SectionsManageDialog
        open={managingSections}
        sections={sections}
        noteCounts={sectionNoteCounts}
        onClose={() => setManagingSections(false)}
        onCreateClick={() => setCreatingSection(true)}
        onRename={handleRenameSection}
        onReorder={handleReorderSections}
        onDelete={handleDeleteSection}
      />
    </div>
  );
}

function renderNotesCollection({
  items,
  viewMode,
  sections,
  sectionById,
  showSectionBadge,
  onOpenEditor,
  onQuickMove,
}: {
  items: NoteRow[];
  viewMode: '列表' | '网格';
  sections: SectionJson[];
  sectionById: Map<string, SectionJson>;
  showSectionBadge: boolean;
  onOpenEditor: (noteId: string | null) => void;
  onQuickMove: (noteId: string, sectionId: string | null) => void;
}) {
  if (viewMode === '网格') {
    return (
      <div className="card-note-grid">
        {items.map(({ note, tags }) => (
          <div
            key={note.id}
            className="card-note-grid-card card-note-interactive-card"
            role="button"
            tabIndex={0}
            onClick={() => onOpenEditor(note.id)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onOpenEditor(note.id);
              }
            }}
          >
            <NoteSummary
              note={note}
              tags={tags}
              sections={sections}
              sectionName={note.sectionId ? (sectionById.get(note.sectionId)?.name ?? null) : null}
              showSectionBadge={showSectionBadge}
              compact
              onQuickMove={(nextId) => onQuickMove(note.id, nextId)}
            />
          </div>
        ))}
      </div>
    );
  }

  return (
    <ul className="card-note-note-list">
      {items.map(({ note, tags }) => (
        <li key={note.id}>
          <div
            className="card-note-note-row card-note-interactive-card"
            role="button"
            tabIndex={0}
            onClick={() => onOpenEditor(note.id)}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) {
                event.preventDefault();
                onOpenEditor(note.id);
              }
            }}
          >
            <NoteSummary
              note={note}
              tags={tags}
              sections={sections}
              sectionName={note.sectionId ? (sectionById.get(note.sectionId)?.name ?? null) : null}
              showSectionBadge={showSectionBadge}
              onQuickMove={(nextId) => onQuickMove(note.id, nextId)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** 笔记摘要内容（列表行与网格卡片共用；FR-08/FR-09 要求的最小展示集 + 分类徽标与快捷移动）。 */
function NoteSummary({
  note,
  tags,
  sections,
  sectionName,
  showSectionBadge,
  compact = false,
  onQuickMove,
}: {
  note: NoteJson;
  tags: TagJson[];
  sections: SectionJson[];
  sectionName: string | null;
  showSectionBadge: boolean;
  compact?: boolean;
  onQuickMove: (sectionId: string | null) => void;
}) {
  // v0.2：无摘录的纯笔记以正文为主体展示；有摘录时正文仍作附注。
  const bodyText = note.quote.trim() !== '' ? note.quote : (note.comment ?? '').trim();

  return (
    <>
      <p className={compact ? 'card-note-quote compact' : 'card-note-quote'}>{bodyText}</p>
      {note.quote.trim() !== '' && note.comment !== null && note.comment.trim() !== '' && (
        <p className="card-note-comment">{note.comment}</p>
      )}
      <div className="card-note-note-meta">
        <Badge>{pageLabel(note.pageStart, note.pageEnd)}</Badge>
        {showSectionBadge && (
          <span
            className={
              sectionName !== null
                ? 'card-note-section-badge'
                : 'card-note-section-badge uncategorized'
            }
          >
            <Icon name="folder" size={12} />
            {sectionName ?? '未分类'}
          </span>
        )}
        {tags.map((tag) => (
          <span key={tag.id} className="card-note-tag">
            {tag.name}
          </span>
        ))}
        {sections.length > 0 && (
          <select
            className="card-note-quick-move"
            aria-label="移动笔记至分类"
            value={note.sectionId ?? ''}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => event.stopPropagation()}
            onChange={(event) => {
              event.stopPropagation();
              onQuickMove(event.target.value === '' ? null : event.target.value);
            }}
          >
            <option value="">移至：未分类</option>
            {sections.map((section) => (
              <option key={section.id} value={section.id}>
                移至：{section.name}
              </option>
            ))}
          </select>
        )}
        <span className="card-note-row-meta">保存于 {formatTime(note.updatedAt)}</span>
      </div>
    </>
  );
}
