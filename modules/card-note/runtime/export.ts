import { writeFileSync, readFileSync } from 'node:fs';
import type { CardNoteDatabase, Note, Section } from './database.ts';

/**
 * 单个笔记本导出/导入（迁移自 card_note `lib/features/export/data/book_export_service.dart`）。
 * 导出格式与 card_note v1.0 逐字段一致（可作旧版导出文件的回归基准）：
 * Markdown 按 createdAt 升序逐条输出区块；JSON 为 formatVersion 1 的结构化数据。
 * 导入始终作为新笔记本副本（笔记生成新 UUID，标签按归一化名复用）；导出不包含链接与附件（源即如此）。
 * v0.2 偏差：摘录允许为空（无摘录的纯笔记），Markdown 导出跳过空原文段。
 * v0.3 偏差：笔记本备注 remark 进入 JSON 导出与 Markdown 头部；导入兼容无 remark 的旧文件。
 */

export type ExportFormat = 'markdown' | 'json';

export interface ExportPreview {
  readonly content: string;
  readonly suggestedFileName: string;
}

export interface ExportWritten {
  readonly written: true;
  readonly byteSize: number;
}

export interface ImportResult {
  readonly bookId: string;
  readonly title: string;
  readonly noteCount: number;
}

export function suggestedFileName(
  book: { id: string; title: string },
  format: ExportFormat,
): string {
  const safeTitle = book.title.replaceAll(/[\\/:*?"<>|]/g, '_').trim();
  const title = safeTitle === '' ? `book-${book.id}` : safeTitle;
  return `${title}.${format === 'markdown' ? 'md' : 'json'}`;
}

function pageLabel(pageStart: number | null, pageEnd: number | null): string {
  if (pageStart === null) return '未填写';
  if (pageStart === pageEnd) return `第 ${pageStart} 页`;
  return `第 ${pageStart}-${pageEnd} 页`;
}

function formatTimestamp(milliseconds: number): string {
  return new Date(milliseconds).toISOString();
}

/** 构建导出内容（不含落盘）；nowIso 供测试注入确定性的导出时间。 */
export function buildExport(
  database: CardNoteDatabase,
  bookId: string,
  format: ExportFormat,
  options: { nowIso?: string } = {},
): ExportPreview {
  const book = database.getBook(bookId);
  if (book === null) {
    throw new Error('笔记本不存在或已被删除');
  }
  const sections = database.listSections(bookId);
  const notes = [...database.listNotes(bookId)]
    .sort((left, right) => {
      const byCreatedAt = left.createdAt - right.createdAt;
      return byCreatedAt !== 0 ? byCreatedAt : left.id.localeCompare(right.id);
    })
    .map((note) => ({ note, tags: database.getTagsForNote(note.id).map((tag) => tag.name) }));
  const content =
    format === 'markdown'
      ? toMarkdown(
          book.title,
          book.remark,
          sections,
          notes,
          options.nowIso ?? new Date().toISOString(),
        )
      : toJson(book, sections, notes, options.nowIso ?? new Date().toISOString());
  return { content, suggestedFileName: suggestedFileName(book, format) };
}

/** 构建并写入用户经保存对话框确认的目标路径。 */
export function writeExport(
  database: CardNoteDatabase,
  bookId: string,
  format: ExportFormat,
  targetPath: string,
  options: { nowIso?: string } = {},
): ExportWritten {
  const preview = buildExport(database, bookId, format, options);
  writeFileSync(targetPath, preview.content, 'utf-8');
  return { written: true, byteSize: Buffer.byteLength(preview.content, 'utf-8') };
}

function appendMarkdownNote(
  buffer: string[],
  headingPrefix: string,
  index: number,
  note: Note,
  tags: string[],
): void {
  buffer.push(
    '---',
    '',
    `${headingPrefix} 笔记 ${index + 1}`,
    '',
    `**创建时间：** ${formatTimestamp(note.createdAt)}`,
    `**页码：** ${pageLabel(note.pageStart, note.pageEnd)}`,
    `**标签：** ${tags.length === 0 ? '无' : tags.join('、')}`,
    '',
  );
  if (note.quote.trim() !== '') {
    buffer.push(`${headingPrefix}# 原文`, note.quote, '');
  }
  buffer.push(
    `${headingPrefix}# 正文`,
    note.comment !== null && note.comment.trim() !== '' ? note.comment : '（无）',
    '',
  );
}

function toMarkdown(
  title: string,
  remark: string | null,
  sections: Section[],
  entries: Array<{ note: Note; tags: string[] }>,
  nowIso: string,
): string {
  const buffer = [`# ${title}`, '', `> 导出时间：${nowIso}`, `> 笔记数量：${entries.length}`];
  if (sections.length > 0) {
    buffer.push(`> 分类数量：${sections.length}`);
  }
  if (remark !== null) {
    // 多行备注逐行接在引用区；仅首行带「备注：」前缀。
    const [first, ...rest] = remark.split('\n');
    buffer.push(`> 备注：${first ?? ''}`, ...rest.map((line) => `> ${line}`));
  }
  buffer.push('');
  if (sections.length === 0) {
    for (let index = 0; index < entries.length; index++) {
      const entry = entries[index];
      if (entry === undefined) continue;
      appendMarkdownNote(buffer, '##', index, entry.note, entry.tags);
    }
    return buffer.join('\n');
  }

  for (const section of sections) {
    const group = entries.filter((entry) => entry.note.sectionId === section.id);
    if (group.length === 0) continue;
    buffer.push(`## ${section.name}`, '');
    for (let index = 0; index < group.length; index++) {
      const entry = group[index];
      if (entry === undefined) continue;
      appendMarkdownNote(buffer, '###', index, entry.note, entry.tags);
    }
  }
  const uncategorized = entries.filter((entry) => entry.note.sectionId === null);
  if (uncategorized.length > 0) {
    buffer.push('## 未分类', '');
    for (let index = 0; index < uncategorized.length; index++) {
      const entry = uncategorized[index];
      if (entry === undefined) continue;
      appendMarkdownNote(buffer, '###', index, entry.note, entry.tags);
    }
  }
  return buffer.join('\n');
}

function toJson(
  book: { id: string; title: string; remark: string | null; createdAt: number; updatedAt: number },
  sections: Section[],
  entries: Array<{
    note: {
      id: string;
      sectionId: string | null;
      quote: string;
      comment: string | null;
      pageStart: number | null;
      pageEnd: number | null;
      contentRevision: number;
      createdAt: number;
      updatedAt: number;
    };
    tags: string[];
  }>,
  nowIso: string,
): string {
  const value = {
    formatVersion: 1,
    exportedAt: nowIso,
    book: {
      id: book.id,
      title: book.title,
      remark: book.remark,
      createdAt: book.createdAt,
      updatedAt: book.updatedAt,
    },
    ...(sections.length > 0
      ? {
          sections: sections.map((section) => ({
            id: section.id,
            name: section.name,
            sortOrder: section.sortOrder,
          })),
        }
      : {}),
    notes: entries.map(({ note, tags }) => ({
      id: note.id,
      ...(sections.length > 0 || note.sectionId !== null ? { sectionId: note.sectionId } : {}),
      quote: note.quote,
      comment: note.comment,
      pageStart: note.pageStart,
      pageEnd: note.pageEnd,
      tags,
      contentRevision: note.contentRevision,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    })),
  };
  return JSON.stringify(value, null, 2);
}

/** 读取并导入 JSON 导出文件（源 importJson：新书副本 + 逐条校验）。 */
export function importFromPath(database: CardNoteDatabase, sourcePath: string): ImportResult {
  let source: string;
  try {
    source = readFileSync(sourcePath, 'utf-8');
  } catch {
    throw new Error('无法读取导入文件');
  }
  return importFromJsonString(database, source);
}

export function importFromJsonString(database: CardNoteDatabase, source: string): ImportResult {
  const parsed = parseJsonImport(source);
  let importedBookId = '';
  database.transaction(() => {
    const book = database.createBook(parsed.title, parsed.remark);
    importedBookId = book.id;
    const sectionIdMap = new Map<string, string>();
    const orderedSections = [...parsed.sections].sort((a, b) => a.sortOrder - b.sortOrder);
    for (const section of orderedSections) {
      const created = database.createSection(book.id, section.name);
      sectionIdMap.set(section.id, created.id);
    }
    for (const entry of parsed.notes) {
      const tagIds = new Set<string>();
      for (const tagName of entry.tags) {
        tagIds.add(database.ensureTag(tagName).id);
      }
      const mappedSectionId =
        entry.sectionId === null ? null : (sectionIdMap.get(entry.sectionId) ?? null);
      database.saveNote({
        noteId: null,
        bookId: book.id,
        sectionId: mappedSectionId,
        quote: entry.quote,
        comment: entry.comment,
        pageStart: entry.pageStart,
        pageEnd: entry.pageEnd,
        tagIds: [...tagIds],
      });
    }
  });
  const importedBook = database.getBook(importedBookId);
  if (importedBook === null) {
    throw new Error('导入失败：笔记本写入未生效');
  }
  return { bookId: importedBook.id, title: importedBook.title, noteCount: parsed.notes.length };
}

interface ParsedImportSection {
  readonly id: string;
  readonly name: string;
  readonly sortOrder: number;
}

interface ParsedImportNote {
  readonly sectionId: string | null;
  readonly quote: string;
  readonly comment: string | null;
  readonly pageStart: number | null;
  readonly pageEnd: number | null;
  readonly tags: string[];
}

function parseJsonImport(source: string): {
  title: string;
  remark: string | null;
  sections: ParsedImportSection[];
  notes: ParsedImportNote[];
} {
  let decoded: unknown;
  try {
    decoded = JSON.parse(source);
  } catch {
    throw new Error('无法解析 JSON 文件');
  }
  if (
    typeof decoded !== 'object' ||
    decoded === null ||
    (decoded as { formatVersion?: unknown }).formatVersion !== 1
  ) {
    throw new Error('这不是 Card Note 的 JSON 导出文件');
  }
  const record = decoded as Record<string, unknown>;
  const book = record['book'];
  const notes = record['notes'];
  if (typeof book !== 'object' || book === null || !Array.isArray(notes)) {
    throw new Error('导出文件缺少笔记本或笔记数据');
  }
  const title = (book as Record<string, unknown>)['title'];
  if (typeof title !== 'string' || title.trim() === '') {
    throw new Error('导出文件中的笔记本名称无效');
  }
  // remark 自 v0.3 导出；旧文件缺键与显式 null 均视为无备注。
  const remark = (book as Record<string, unknown>)['remark'];
  if (remark !== null && remark !== undefined && typeof remark !== 'string') {
    throw new Error('导出文件中的笔记本备注无效');
  }
  const rawSections = record['sections'];
  const importedSections: ParsedImportSection[] = [];
  if (rawSections !== undefined) {
    if (!Array.isArray(rawSections)) {
      throw new Error('导出文件中的分类数据无效');
    }
    for (let index = 0; index < rawSections.length; index++) {
      const item = rawSections[index];
      if (typeof item !== 'object' || item === null) {
        throw new Error(`第 ${index + 1} 个分类格式无效`);
      }
      const entry = item as Record<string, unknown>;
      const id = entry['id'];
      const name = entry['name'];
      const sortOrder = entry['sortOrder'];
      if (typeof id !== 'string' || id.trim() === '') {
        throw new Error(`第 ${index + 1} 个分类 ID 无效`);
      }
      if (typeof name !== 'string' || name.trim() === '') {
        throw new Error(`第 ${index + 1} 个分类名称无效`);
      }
      importedSections.push({
        id: id.trim(),
        name: name.trim(),
        sortOrder:
          typeof sortOrder === 'number' && Number.isInteger(sortOrder) && sortOrder >= 0
            ? sortOrder
            : index,
      });
    }
  }
  const importedNotes: ParsedImportNote[] = [];
  for (let index = 0; index < notes.length; index++) {
    const label = `第 ${index + 1} 条笔记`;
    const value = notes[index];
    if (typeof value !== 'object' || value === null) {
      throw new Error(`${label}格式无效`);
    }
    const entry = value as Record<string, unknown>;
    const sectionId = entry['sectionId'];
    if (sectionId !== null && sectionId !== undefined && typeof sectionId !== 'string') {
      throw new Error(`${label}的分类 ID 无效`);
    }
    const quote = entry['quote'];
    const comment = entry['comment'];
    const pageStart = entry['pageStart'];
    const pageEnd = entry['pageEnd'];
    const tags = entry['tags'];
    // 摘录改为可选（v0.2）：允许空字符串（无摘录的纯笔记），类型仍必须是 string。
    if (typeof quote !== 'string') {
      throw new Error(`${label}的原文无效`);
    }
    // 缺键与显式 null 均视为无正文（Dart 版缺键即 null）。
    if (comment !== null && comment !== undefined && typeof comment !== 'string') {
      throw new Error(`${label}的正文无效`);
    }
    const pagesValid =
      (pageStart === null && pageEnd === null) ||
      (typeof pageStart === 'number' &&
        Number.isInteger(pageStart) &&
        typeof pageEnd === 'number' &&
        Number.isInteger(pageEnd) &&
        pageStart >= 1 &&
        pageEnd >= pageStart);
    if (!pagesValid) {
      throw new Error(`${label}的页码无效`);
    }
    if (!Array.isArray(tags) || tags.some((tag) => typeof tag !== 'string' || tag.trim() === '')) {
      throw new Error(`${label}的标签无效`);
    }
    importedNotes.push({
      sectionId: typeof sectionId === 'string' && sectionId.trim() !== '' ? sectionId.trim() : null,
      quote,
      comment: typeof comment === 'string' ? comment : null,
      pageStart: typeof pageStart === 'number' ? pageStart : null,
      pageEnd: typeof pageEnd === 'number' ? pageEnd : null,
      tags: tags as string[],
    });
  }
  return {
    title: title.trim(),
    remark: typeof remark === 'string' && remark.trim() !== '' ? remark.trim() : null,
    sections: importedSections,
    notes: importedNotes,
  };
}
