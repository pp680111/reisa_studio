import test from 'node:test';
import assert from 'node:assert/strict';
import {
  collectDesktopWidgets,
  resolveActiveWidgetId,
  summarizeWidgetBadges,
} from '../src/renderer/desktop-pet/widgets.ts';

const Dummy = () => null;

const modules = [
  {
    id: 'todo',
    name: '待办事项',
    description: '',
    version: '0.1.0',
    protocolVersion: '1',
    source: 'builtin',
    capabilities: [],
    desktopWidgets: [{ id: 'todo.list', title: '待办', icon: 'list', order: 10, component: Dummy }],
  },
  {
    id: 'card-note',
    name: '卡片笔记',
    description: '',
    version: '0.1.0',
    protocolVersion: '1',
    source: 'builtin',
    capabilities: [],
    desktopWidgets: [
      { id: 'card-note.daily', title: '摘录', icon: 'book', order: 5, component: Dummy },
      { id: 'card-note.sync', title: '同步', icon: 'refresh', order: 30, component: Dummy },
    ],
  },
  {
    id: 'knowledge',
    name: '知识库',
    description: '',
    version: '0.1.0',
    protocolVersion: '1',
    source: 'builtin',
    capabilities: [],
  },
];

test('collectDesktopWidgets 按启用模块、隐藏清单过滤并按 order 排序', () => {
  const all = collectDesktopWidgets(modules, ['todo', 'card-note', 'knowledge']);
  assert.deepEqual(
    all.map((w) => w.id),
    ['card-note.daily', 'todo.list', 'card-note.sync'],
  );

  // 停用 card-note 后自动移除其全部微件
  const onlyTodo = collectDesktopWidgets(modules, ['todo', 'knowledge']);
  assert.deepEqual(
    onlyTodo.map((w) => w.id),
    ['todo.list'],
  );

  // 支持按微件 ID 单独隐藏
  const filtered = collectDesktopWidgets(modules, ['todo', 'card-note'], ['card-note.sync']);
  assert.deepEqual(
    filtered.map((w) => w.id),
    ['card-note.daily', 'todo.list'],
  );
});

test('resolveActiveWidgetId 保留有效偏好并在失效时回落首项', () => {
  const widgets = [{ id: 'a' }, { id: 'b' }];
  assert.equal(resolveActiveWidgetId(widgets, 'b'), 'b');
  assert.equal(resolveActiveWidgetId(widgets, 'missing'), 'a');
  assert.equal(resolveActiveWidgetId([], 'b'), null);
});

test('summarizeWidgetBadges 汇总多个微件的数字角标与溢出后缀', () => {
  const widgets = [{ id: 'todo.list' }, { id: 'card-note.sync' }];
  assert.equal(summarizeWidgetBadges(widgets, {}), null);
  assert.equal(summarizeWidgetBadges(widgets, { 'todo.list': 4 }), 4);
  assert.equal(summarizeWidgetBadges(widgets, { 'todo.list': 4, 'card-note.sync': 2 }), 6);
  assert.equal(summarizeWidgetBadges(widgets, { 'todo.list': '50+', 'card-note.sync': 3 }), '53+');
  assert.equal(summarizeWidgetBadges(widgets, { 'todo.list': 0, 'card-note.sync': null }), 0);
});
