import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { DesktopWidgetProps } from '@reisa/module-sdk';
import { Button, EmptyState, Icon, IconButton } from '@reisa/ui';
import { MODULE_ID } from '../contracts.ts';
import {
  errorMessage,
  listCategories,
  listTodos,
  pageBridgeAvailable,
  saveTodo,
  updateTodoStatus,
  type CategoryJson,
  type TodoJson,
} from './client.ts';
import { formatDateTime } from './format.ts';
import './TodoWidget.css';

type WidgetFilterMode = 'pending' | 'executing' | 'all';

const WIDGET_PAGE_SIZE = 50;

/** 浮窗“待完成”排序：执行中(1) → 已超时(3) → 未开始(0)，同类保持创建时间倒序。 */
const PENDING_STATUS_RANK: Record<number, number> = {
  1: 0,
  3: 1,
  0: 2,
  2: 3,
};

function sortForWidget(items: readonly TodoJson[], mode: WidgetFilterMode): TodoJson[] {
  if (mode !== 'pending') return [...items];
  return [...items].sort((a, b) => {
    const rankDiff = (PENDING_STATUS_RANK[a.status] ?? 9) - (PENDING_STATUS_RANK[b.status] ?? 9);
    if (rankDiff !== 0) return rankDiff;
    return b.createTime - a.createTime || b.id - a.id;
  });
}

/**
 * 待办桌面浮窗微件：聚焦轻览未完成待办、一键状态流转与闪念速记；
 * 重型编辑/子进度/分类管理通过 openMainApp 接力到主窗口 TodoPage。
 */
export function TodoWidget({
  notify,
  subscribeModuleEvents,
  openMainApp,
  setBadge,
}: DesktopWidgetProps) {
  const bridgeReady = pageBridgeAvailable();
  const [mode, setMode] = useState<WidgetFilterMode>('pending');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [todos, setTodos] = useState<TodoJson[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [categories, setCategories] = useState<CategoryJson[]>([]);
  const [pendingIds, setPendingIds] = useState<Set<number>>(new Set());
  const [draftTitle, setDraftTitle] = useState('');
  const [creating, setCreating] = useState(false);
  const [refreshToken, setRefreshToken] = useState(0);

  const pageRef = useRef(1);
  const loadingRef = useRef(false);
  const requestRef = useRef(0);
  const prevFilterKeyRef = useRef(`${mode}|${categoryId ?? ''}`);

  const bumpRefresh = useCallback(() => setRefreshToken((token) => token + 1), []);

  useEffect(() => {
    if (!subscribeModuleEvents) return;
    return subscribeModuleEvents((event) => {
      if (event.moduleId === MODULE_ID) bumpRefresh();
    });
  }, [bumpRefresh, subscribeModuleEvents]);

  const updatePendingBadge = useCallback(
    (items: readonly TodoJson[], more: boolean) => {
      if (!setBadge) return;
      if (items.length === 0) setBadge(null);
      else setBadge(more ? `${items.length}+` : items.length);
    },
    [setBadge],
  );

  const loadPage = useCallback(
    async (page: number) => {
      if (!bridgeReady) return;
      if (page > 1 && loadingRef.current) return;
      const request = ++requestRef.current;
      loadingRef.current = true;
      setLoadingMore(page > 1);
      setLoadError(null);
      try {
        const result = await listTodos({
          page,
          pageSize: WIDGET_PAGE_SIZE,
          status: mode === 'executing' ? 1 : null,
          excludeStatus: mode === 'pending' ? 2 : null,
          categoryId,
        });
        if (request !== requestRef.current) return;
        pageRef.current = page;
        setHasMore(result.hasMore);
        setTodos((previous) => {
          const next =
            page === 1 || previous === null
              ? [...result.items]
              : dedupeAppend(previous, result.items);
          if (mode === 'pending' && categoryId === null) {
            updatePendingBadge(next, result.hasMore);
          }
          return next;
        });
        if ((mode !== 'pending' || categoryId !== null) && page === 1 && setBadge) {
          void listTodos({ page: 1, pageSize: WIDGET_PAGE_SIZE, excludeStatus: 2 })
            .then((pendingResult) => {
              if (request === requestRef.current) {
                updatePendingBadge(pendingResult.items, pendingResult.hasMore);
              }
            })
            .catch(() => {});
        }
      } catch (error) {
        if (request === requestRef.current) setLoadError(errorMessage(error));
      } finally {
        if (request === requestRef.current) {
          loadingRef.current = false;
          setLoadingMore(false);
        }
      }
    },
    [bridgeReady, categoryId, mode, setBadge, updatePendingBadge],
  );

  useEffect(() => {
    if (!bridgeReady) return;
    const filterKey = `${mode}|${categoryId ?? ''}`;
    if (prevFilterKeyRef.current !== filterKey) {
      prevFilterKeyRef.current = filterKey;
      setTodos(null);
    }
    pageRef.current = 1;
    setHasMore(false);
    void loadPage(1);
    return () => {
      requestRef.current += 1;
      loadingRef.current = false;
    };
  }, [bridgeReady, categoryId, loadPage, mode, refreshToken]);

  useEffect(() => {
    if (!bridgeReady) return;
    let cancelled = false;
    listCategories({ page: 1, pageSize: 50 })
      .then((result) => {
        if (!cancelled) setCategories(result.items);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bridgeReady, refreshToken]);

  const orderedTodos = useMemo(
    () => (todos === null ? null : sortForWidget(todos, mode)),
    [mode, todos],
  );

  const clearPending = (id: number) =>
    setPendingIds((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });

  const handleSetStatus = async (todo: TodoJson, nextStatus: 0 | 1 | 2) => {
    setPendingIds((previous) => new Set(previous).add(todo.id));
    try {
      await updateTodoStatus(todo.id, nextStatus);
      await loadPage(1);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      clearPending(todo.id);
    }
  };

  const handleQuickAdd = async (event: FormEvent) => {
    event.preventDefault();
    const title = draftTitle.trim();
    if (!title || creating || !bridgeReady) return;
    setCreating(true);
    try {
      await saveTodo({
        todoId: null,
        title,
        detail: null,
        categoryId,
        deadlineTime: null,
      });
      setDraftTitle('');
      await loadPage(1);
    } catch (error) {
      notify(errorMessage(error));
    } finally {
      setCreating(false);
    }
  };

  if (!bridgeReady) {
    return (
      <div className="todo-widget">
        <div className="todo-widget-body">
          <EmptyState
            icon="list"
            title="待办清单"
            description="桌面运行时未连接，请在 Reisa Studio 桌面端查看本地待办。"
          >
            <Button variant="secondary" onClick={() => openMainApp({ route: MODULE_ID })}>
              打开待办页
            </Button>
          </EmptyState>
        </div>
      </div>
    );
  }

  const now = Date.now();

  return (
    <div className="todo-widget">
      <div className="todo-widget-toolbar">
        <div className="todo-widget-filters" role="group" aria-label="筛选待办">
          {(
            [
              { key: 'pending', label: '待完成' },
              { key: 'executing', label: '执行中' },
              { key: 'all', label: '全部' },
            ] as const
          ).map((item) => (
            <button
              key={item.key}
              type="button"
              aria-pressed={mode === item.key}
              onClick={() => setMode(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {categories.length > 0 && (
          <select
            className="todo-widget-category"
            aria-label="按分类筛选"
            value={categoryId ?? ''}
            onChange={(event) =>
              setCategoryId(event.target.value === '' ? null : Number(event.target.value))
            }
          >
            <option value="">全部分类</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="todo-widget-body" aria-busy={orderedTodos === null && loadError === null}>
        {loadError !== null && (
          <div className="todo-widget-error" role="alert">
            <span>{loadError}</span>
            <Button variant="secondary" onClick={() => void loadPage(1)}>
              重试
            </Button>
          </div>
        )}

        {loadError === null && orderedTodos === null && (
          <p className="todo-widget-loading" role="status">
            正在加载待办…
          </p>
        )}

        {loadError === null && orderedTodos !== null && orderedTodos.length === 0 && (
          <div className="todo-widget-empty">
            <EmptyState
              icon={mode === 'pending' ? 'check' : 'list'}
              title={
                mode === 'pending'
                  ? '暂无待办事项'
                  : mode === 'executing'
                    ? '没有执行中的任务'
                    : '还没有待办'
              }
              description={
                mode === 'pending'
                  ? '可以在下方直接快速记一条，或查看全部历史待办。'
                  : '切换筛选或新建一项待办开始记录。'
              }
            >
              {mode !== 'all' ? (
                <Button variant="ghost" onClick={() => setMode('all')}>
                  查看全部
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => openMainApp({ route: MODULE_ID })}>
                  前往待办工作区
                </Button>
              )}
            </EmptyState>
          </div>
        )}

        {loadError === null && orderedTodos !== null && orderedTodos.length > 0 && (
          <ul className="todo-widget-list" aria-label="待办事项列表">
            {orderedTodos.map((todo) => {
              const isCompleted = todo.status === 2;
              const isOverdue =
                todo.deadlineTime !== null && todo.deadlineTime < now && !isCompleted;
              const busy = pendingIds.has(todo.id);
              return (
                <li key={todo.id} className={`todo-widget-row${isCompleted ? ' completed' : ''}`}>
                  <button
                    type="button"
                    className={`todo-widget-check todo-status-${todo.status}`}
                    aria-label={`${isCompleted ? '标记未完成' : '标记完成'}「${todo.title}」`}
                    aria-pressed={isCompleted}
                    title={isCompleted ? '恢复为未开始' : '标记已完成'}
                    disabled={busy}
                    onClick={() => void handleSetStatus(todo, isCompleted ? 0 : 2)}
                  >
                    {todo.status === 2 && <Icon name="check" size={13} />}
                    {todo.status === 1 && <span className="todo-widget-dot" />}
                    {todo.status === 3 && <span aria-hidden="true">!</span>}
                  </button>

                  <button
                    type="button"
                    className="todo-widget-main"
                    title="点击在主窗口打开详情"
                    onClick={() => openMainApp({ route: MODULE_ID, action: { todoId: todo.id } })}
                  >
                    <span className="todo-widget-title">{todo.title}</span>
                    {(todo.status === 1 ||
                      todo.status === 3 ||
                      todo.categoryName !== null ||
                      todo.deadlineTime !== null) && (
                      <span className="todo-widget-meta">
                        {(todo.status === 1 || todo.status === 3) && (
                          <span className={`todo-widget-state todo-state-${todo.status}`}>
                            {todo.statusText}
                          </span>
                        )}
                        {todo.categoryName !== null && (
                          <span className="todo-widget-tag">
                            <Icon name="folder" size={11} />
                            {todo.categoryName}
                          </span>
                        )}
                        {todo.deadlineTime !== null && (
                          <span className={`todo-widget-deadline${isOverdue ? ' overdue' : ''}`}>
                            <Icon name="clock" size={11} />
                            {formatDateTime(todo.deadlineTime)}
                          </span>
                        )}
                      </span>
                    )}
                  </button>

                  <div className="todo-widget-actions">
                    {!isCompleted && (
                      <IconButton
                        name={todo.status === 1 ? 'stop' : 'play'}
                        label={todo.status === 1 ? '暂停执行' : '设为执行中'}
                        aria-pressed={todo.status === 1}
                        disabled={busy}
                        onClick={() => void handleSetStatus(todo, todo.status === 1 ? 0 : 1)}
                      />
                    )}
                    <IconButton
                      name="externalLink"
                      label="在主窗口查看详情"
                      onClick={() => openMainApp({ route: MODULE_ID, action: { todoId: todo.id } })}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {hasMore && loadError === null && (
          <div className="todo-widget-more">
            <Button
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void loadPage(pageRef.current + 1)}
            >
              {loadingMore ? '正在加载…' : '加载更多'}
            </Button>
          </div>
        )}
      </div>

      <form className="todo-widget-composer" onSubmit={(event) => void handleQuickAdd(event)}>
        <input
          type="text"
          aria-label="快速添加待办"
          placeholder="快速记一条待办，回车保存…"
          value={draftTitle}
          disabled={creating}
          onChange={(event) => setDraftTitle(event.target.value)}
        />
        <IconButton
          type="submit"
          name="plus"
          label="添加待办"
          disabled={creating || draftTitle.trim() === ''}
        />
      </form>
    </div>
  );
}

function dedupeAppend(previous: TodoJson[], incoming: readonly TodoJson[]): TodoJson[] {
  const seen = new Set(previous.map((item) => item.id));
  return [...previous, ...incoming.filter((item) => !seen.has(item.id))];
}
