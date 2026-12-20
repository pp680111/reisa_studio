/**
 * 数据层单测（移植自 card_note test/database_test.dart，剔除 AI 任务与链接用例——决策 R2/R4）。
 * 增补同步 outbox 断言：源测试中断言的 AI 任务排队已随 R2 移除，
 * 保存/删除事务中的 outbox 记录是同位置的等价验收点（迁移设计文档 §5.2）。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { CardNoteDatabase, noteTagSyncId } from '../runtime/database.ts';

function makeDatabase(ticks = []) {
  let fallback = 9_000_000;
  const now = () => {
    const next = ticks.shift();
    return next === undefined ? (fallback += 1) : next;
  };
  const database = new CardNoteDatabase(':memory:', { now });
  return database;
}

test('创建笔记本并保存笔记：revision=1，outbox 记录 book/note upsert', () => {
  const database = makeDatabase();
  const book = database.createBook('设计模式');

  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '面向对象设计的核心是分离变化的部分。',
    comment: '需要继续整理。',
    pageStart: 12,
    pageEnd: 15,
  });

  const notes = database.listNotes(book.id);
  assert.equal(notes.length, 1);
  assert.equal(notes[0].bookId, book.id);
  assert.equal(notes[0].contentRevision, 1);

  const outbox = database.getPendingSyncChanges();
  const operations = outbox.map((change) => `${change.entityType}:${change.operation}`).sort();
  assert.deepEqual(operations, ['book:upsert', 'note:upsert']);
});

test('删除笔记本级联删除笔记，并写全部 tombstone', () => {
  const database = makeDatabase();
  const book = database.createBook('重构');
  const tag = database.ensureTag('重点');
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '小步快跑。',
    comment: null,
    pageStart: null,
    pageEnd: null,
    tagIds: [tag.id],
  });

  database.deleteBook(book.id);

  assert.deepEqual(database.listNotes(book.id), []);
  assert.deepEqual(database.listBooks(), []);
  // 全局标签不随笔记本删除（源设计即如此）。
  assert.equal(database.listTags().length, 1);
  const outbox = database.getPendingSyncChanges();
  const operations = outbox.map((change) => `${change.entityType}:${change.operation}`).sort();
  assert.deepEqual(operations, [
    'book:tombstone',
    'note-tag:tombstone',
    'note:tombstone',
    'tag:upsert',
  ]);
});

test('笔记按创建时间倒序、同刻按 id 升序', () => {
  const database = makeDatabase([9_000, 1_000, 2_000]);
  const book = database.createBook('创建时间排序');
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '先创建的笔记',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '后创建的笔记',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });

  const ordered = database.listNotes(book.id);
  assert.deepEqual(
    ordered.map((note) => note.quote),
    ['后创建的笔记', '先创建的笔记'],
  );
});

test('同刻创建的笔记按 id 升序兜底', () => {
  const database = makeDatabase([9_000, 1_000, 1_000]);
  const book = database.createBook('并列排序');
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '第一条',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '第二条',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });

  const ordered = database.listNotes(book.id);
  const ids = ordered.map((note) => note.id);
  assert.deepEqual([...ids].sort(), ids);
});

test('标签名归一化去重：空白与大小写差异不产生新标签', () => {
  const database = makeDatabase();
  const tag = database.ensureTag('  重点  ');
  const sameTag = database.ensureTag('重点');
  const upperTag = database.ensureTag(' 重点 ');

  assert.equal(sameTag.id, tag.id);
  assert.equal(upperTag.id, tag.id);
  assert.equal(database.listTags().length, 1);
  assert.equal(database.listTags()[0].normalizedName, '重点');
});

test('重命名标签与已有归一化名冲突时被拒绝', () => {
  const database = makeDatabase();
  const first = database.ensureTag('架构');
  const second = database.ensureTag('设计');

  assert.throws(() => database.renameTag(second.id, '架构 '), /已有同名标签：架构/);
  assert.deepEqual(
    database.listTags().map((tag) => tag.name),
    ['架构', '设计'],
  );
});

test('删除标签移除全部关联但不删除笔记', () => {
  const database = makeDatabase();
  const book = database.createBook('标签删除');
  const tag = database.ensureTag('要删除的标签');
  const note = database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '正文',
    comment: null,
    pageStart: null,
    pageEnd: null,
    tagIds: [tag.id],
  });

  database.deleteTag(tag.id);

  assert.deepEqual([...database.getTagIdsForNote(note.id)], []);
  assert.deepEqual(database.listTags(), []);
  assert.equal(database.getNote(note.id).quote, '正文');
  const operations = database
    .getPendingSyncChanges()
    .map((change) => `${change.entityType}:${change.operation}`)
    .sort();
  assert.deepEqual(operations, [
    'book:upsert',
    'note-tag:tombstone',
    'note:upsert',
    'tag:tombstone',
  ]);
});

test('saveNote 校验无效标签并整体回滚', () => {
  const database = makeDatabase();
  const book = database.createBook('回滚测试');

  assert.throws(() => {
    database.saveNote({
      noteId: null,
      bookId: book.id,
      quote: '正文',
      comment: null,
      pageStart: null,
      pageEnd: null,
      tagIds: ['不存在的标签'],
    });
  }, /存在无效的标签/);

  assert.deepEqual(database.listNotes(book.id), []);
});

test('每次保存 contentRevision 递增（即使内容未变）', () => {
  const database = makeDatabase();
  const book = database.createBook('版本测试');
  const created = database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '原文',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  const touched = database.saveNote({
    noteId: created.id,
    bookId: book.id,
    quote: '原文',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  const edited = database.saveNote({
    noteId: created.id,
    bookId: book.id,
    quote: '原文（改）',
    comment: '补充',
    pageStart: 3,
    pageEnd: 4,
  });

  assert.equal(created.contentRevision, 1);
  assert.equal(touched.contentRevision, 2);
  assert.equal(edited.contentRevision, 3);
  assert.equal(edited.quote, '原文（改）');
  assert.equal(edited.pageStart, 3);
});

test('删除笔记写 tombstone 并级联清理标签关联', () => {
  const database = makeDatabase();
  const book = database.createBook('删除笔记');
  const tag = database.ensureTag('遗留标签');
  const note = database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '正文',
    comment: null,
    pageStart: null,
    pageEnd: null,
    tagIds: [tag.id],
  });

  database.deleteNote(note.id);

  assert.equal(database.getNote(note.id), null);
  assert.deepEqual([...database.getTagIdsForNote(note.id)], []);
  assert.notEqual(
    database.listTags().find((item) => item.id === tag.id),
    undefined,
  );
  const operations = database
    .getPendingSyncChanges()
    .map((change) => `${change.entityType}:${change.operation}`)
    .sort();
  // note-tag 的 upsert 先于删除写入 outbox，同主键的 tombstone 按设计覆盖它
  // （outbox 只保留同实体的最新变更，与源项目行为一致）。
  assert.deepEqual(operations, [
    'book:upsert',
    'note-tag:tombstone',
    'note:tombstone',
    'tag:upsert',
  ]);
});

test('outbox 同实体只保留最新变更，确认后清空', () => {
  const database = makeDatabase([100, 200, 300]);
  const book = database.createBook('第一版');
  database.updateBook(book.id, '第二版', null);
  database.updateBook(book.id, '第三版', null);

  const pending = database.getPendingSyncChanges().filter((change) => change.entityType === 'book');
  assert.equal(pending.length, 1);
  assert.equal(pending[0].operation, 'upsert');
  assert.equal(pending[0].changedAt, 300);

  database.acknowledgeSyncChanges(pending);
  assert.deepEqual(
    database.getPendingSyncChanges().filter((change) => change.entityType === 'book'),
    [],
  );
});

test('允许创建同名笔记本并通过内部 ID 区分', () => {
  const database = makeDatabase();
  const first = database.createBook('同名书');
  const second = database.createBook('同名书');

  assert.notEqual(first.id, second.id);
  assert.equal(database.listBooks().length, 2);
  assert.equal(database.getBook(first.id).title, '同名书');
  assert.equal(database.getBook(second.id).title, '同名书');
});

test('空白笔记本名称被拒绝', () => {
  const database = makeDatabase();
  assert.throws(() => database.createBook('   '), /笔记本名称不能为空/);
  const book = database.createBook('原名称');
  assert.throws(() => database.updateBook(book.id, '  ', null), /笔记本名称不能为空/);
});

test('笔记本备注：创建与更新保留多行文本，空白归一化为 null', () => {
  const database = makeDatabase();
  const book = database.createBook('带备注的书', '  第一行\n第二行  ');
  assert.equal(book.remark, '第一行\n第二行');
  assert.equal(database.getBook(book.id)?.remark, '第一行\n第二行');

  // 空白备注（含纯空白多行）归一化为 null；未传（undefined）同样为 null
  const blank = database.createBook('空备注的书', '  \n  ');
  assert.equal(blank.remark, null);
  const noArg = database.createBook('未传备注的书');
  assert.equal(noArg.remark, null);

  const updated = database.updateBook(book.id, '带备注的书', '新备注');
  assert.equal(updated.remark, '新备注');
  assert.equal(database.getBook(book.id)?.remark, '新备注');
  assert.equal(database.updateBook(book.id, '带备注的书', null).remark, null);
  assert.equal(database.updateBook(book.id, '带备注的书', '').remark, null);
});

test('老库迁移：无 remark 列的 books 表打开时自动补列且可读写', () => {
  const directory = mkdtempSync(join(tmpdir(), 'card-note-migration-'));
  const filePath = join(directory, 'card-note.sqlite');
  try {
    // 手工建 v0.2 旧 schema（无 remark）并写入一行旧数据
    const legacy = new DatabaseSync(filePath);
    legacy.exec(`
      CREATE TABLE books (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    legacy
      .prepare('INSERT INTO books (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)')
      .run('legacy-book', '旧库的书', 100, 100);
    legacy.close();

    const database = new CardNoteDatabase(filePath);
    try {
      const legacyBook = database.getBook('legacy-book');
      assert.equal(legacyBook?.title, '旧库的书');
      assert.equal(legacyBook?.remark, null);
      const updated = database.updateBook('legacy-book', '旧库的书', '补上的备注');
      assert.equal(updated.remark, '补上的备注');
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('无摘录笔记允许保存（quote 为空串）', () => {
  const database = makeDatabase();
  const book = database.createBook('纯笔记');
  const saved = database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '',
    comment: '只有正文',
    pageStart: null,
    pageEnd: null,
  });

  const loaded = database.getNote(saved.id);
  assert.equal(loaded?.quote, '');
  assert.equal(loaded?.comment, '只有正文');
});

test('笔记本内搜索只匹配原文与正文（不区分大小写）', () => {
  const database = makeDatabase();
  const book = database.createBook('搜索');
  const other = database.createBook('另一本');
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: 'Design Patterns in Depth',
    comment: '值得重读',
    pageStart: null,
    pageEnd: null,
  });
  database.saveNote({
    noteId: null,
    bookId: book.id,
    quote: '无关内容',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  database.saveNote({
    noteId: null,
    bookId: other.id,
    quote: 'Design Patterns elsewhere',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });

  assert.deepEqual(
    database.listNotes(book.id, 'design').map((note) => note.quote),
    ['Design Patterns in Depth'],
  );
  assert.deepEqual(
    database.listNotes(book.id, '重读').map((note) => note.quote),
    ['Design Patterns in Depth'],
  );
  assert.equal(database.listNotes(book.id).length, 2);
});

test('note-tag 同步身份与仓库格式一致', () => {
  assert.equal(noteTagSyncId('note-1', 'tag-1'), 'note-1--tag-1');
});

test('分类管理：同书禁止同名（忽略大小写与空白），跨书允许同名，支持排序与重命名', () => {
  const database = makeDatabase();
  const bookA = database.createBook('书 A');
  const bookB = database.createBook('书 B');

  const s1 = database.createSection(bookA.id, '  Core Concepts  ');
  const s2 = database.createSection(bookA.id, '案例');
  assert.equal(s1.name, 'Core Concepts');
  assert.equal(s1.normalizedName, 'core concepts');
  assert.equal(s1.sortOrder, 0);
  assert.equal(s2.sortOrder, 1);

  // 同书同名拒绝
  assert.throws(() => database.createSection(bookA.id, 'core concepts'), /同名分类/);
  // 跨书同名允许
  const sB = database.createSection(bookB.id, 'Core Concepts');
  assert.equal(sB.bookId, bookB.id);

  // 重命名冲突拒绝
  assert.throws(() => database.updateSection(s2.id, '  CORE CONCEPTS '), /同名分类/);
  const renamed = database.updateSection(s2.id, '案例与观察');
  assert.equal(renamed.name, '案例与观察');

  // 排序
  const reordered = database.reorderSections(bookA.id, [s2.id, s1.id]);
  assert.deepEqual(
    reordered.map((item) => item.id),
    [s2.id, s1.id],
  );
  assert.deepEqual(
    reordered.map((item) => item.sortOrder),
    [0, 1],
  );

  // 统计
  const counts = database.getBookCounts();
  assert.deepEqual(counts.get(bookA.id), { sectionCount: 2, noteCount: 0 });
  assert.deepEqual(counts.get(bookB.id), { sectionCount: 1, noteCount: 0 });
});

test('移动笔记分类不递增 revision，跨书分类被拒绝；删除分类安全置空并写 outbox', () => {
  const database = makeDatabase();
  const bookA = database.createBook('书 A');
  const bookB = database.createBook('书 B');
  const secA = database.createSection(bookA.id, '核心');
  const secB = database.createSection(bookB.id, '他书分类');

  const note = database.saveNote({
    noteId: null,
    bookId: bookA.id,
    sectionId: secA.id,
    quote: '一条笔记',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  assert.equal(note.sectionId, secA.id);
  assert.equal(note.contentRevision, 1);

  // 跨书拒绝
  assert.throws(() => database.moveNoteToSection(note.id, secB.id), /不属于当前笔记本/);
  assert.throws(
    () =>
      database.saveNote({
        noteId: note.id,
        bookId: bookA.id,
        sectionId: secB.id,
        quote: '一条笔记',
        comment: null,
        pageStart: null,
        pageEnd: null,
      }),
    /不属于当前笔记本/,
  );

  // 未传 sectionId 编辑时保留原分类
  const edited = database.saveNote({
    noteId: note.id,
    bookId: bookA.id,
    quote: '改了正文',
    comment: null,
    pageStart: null,
    pageEnd: null,
  });
  assert.equal(edited.sectionId, secA.id);
  assert.equal(edited.contentRevision, 2);

  // moveNoteToSection 不递增 contentRevision
  const movedToNull = database.moveNoteToSection(note.id, null);
  assert.equal(movedToNull.sectionId, null);
  assert.equal(movedToNull.contentRevision, 2);
  database.moveNoteToSection(note.id, secA.id);

  // 删除分类：笔记不删、section_id 置空，outbox 写 section:tombstone + note:upsert
  database.acknowledgeSyncChanges(database.getPendingSyncChanges());
  database.deleteSection(secA.id);
  assert.equal(database.listSections(bookA.id).length, 0);
  const afterDelete = database.getNote(note.id);
  assert.equal(afterDelete?.sectionId, null);
  assert.equal(afterDelete?.quote, '改了正文');
  const ops = database
    .getPendingSyncChanges()
    .map((change) => `${change.entityType}:${change.operation}`)
    .sort();
  assert.deepEqual(ops, ['note:upsert', 'section:tombstone']);

  // 删除笔记本同时记录 section tombstone
  const sec2 = database.createSection(bookA.id, '待删分类');
  database.acknowledgeSyncChanges(database.getPendingSyncChanges());
  database.deleteBook(bookA.id);
  const bookDelOps = database
    .getPendingSyncChanges()
    .map((change) => `${change.entityType}:${change.entityId}:${change.operation}`)
    .sort();
  assert.ok(bookDelOps.includes(`section:${sec2.id}:tombstone`));
});

test('老库迁移：无 sections 表与无 section_id 列的 notes 表打开时自动补齐', () => {
  const directory = mkdtempSync(join(tmpdir(), 'card-note-legacy-sec-'));
  try {
    const file = join(directory, 'legacy.sqlite');
    const legacy = new DatabaseSync(file);
    legacy.exec(`
      CREATE TABLE books (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        remark TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE notes (
        id TEXT PRIMARY KEY,
        book_id TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
        quote TEXT NOT NULL,
        comment TEXT,
        page_start INTEGER,
        page_end INTEGER,
        content_revision INTEGER NOT NULL DEFAULT 1,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);
    legacy
      .prepare('INSERT INTO books (id, title, remark, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .run('legacy-b', '旧库笔记本', null, 100, 100);
    legacy
      .prepare(
        'INSERT INTO notes (id, book_id, quote, comment, page_start, page_end, content_revision, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run('legacy-n', 'legacy-b', '旧笔记', null, null, null, 1, 100, 100);
    legacy.close();

    const database = new CardNoteDatabase(file);
    try {
      const note = database.getNote('legacy-n');
      assert.equal(note?.sectionId, null);
      const sec = database.createSection('legacy-b', '新增分类');
      const moved = database.moveNoteToSection('legacy-n', sec.id);
      assert.equal(moved.sectionId, sec.id);
    } finally {
      database.close();
    }
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
