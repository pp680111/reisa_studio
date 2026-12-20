import { useState } from 'react';
import { Button, Dialog, Icon, IconButton } from '@reisa/ui';
import type { SectionJson } from './client.ts';

/**
 * 笔记本内分类管理对话框：
 * 支持内联重命名（失焦或回车提交）、上下调整顺序、安全删除（下属笔记移至「未分类」）与快捷新建。
 */
export function SectionsManageDialog({
  open,
  sections,
  noteCounts,
  onClose,
  onCreateClick,
  onRename,
  onReorder,
  onDelete,
}: {
  open: boolean;
  sections: SectionJson[];
  noteCounts: Map<string, number>;
  onClose: () => void;
  onCreateClick: () => void;
  onRename: (section: SectionJson, newName: string) => Promise<void>;
  onReorder: (orderedIds: string[]) => Promise<void>;
  onDelete: (section: SectionJson, noteCount: number) => Promise<void>;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const handleMove = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= sections.length) return;
    const next = [...sections];
    const [moved] = next.splice(index, 1);
    if (moved === undefined) return;
    next.splice(target, 0, moved);
    setBusyId(moved.id);
    try {
      await onReorder(next.map((item) => item.id));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="管理分类">
      <div className="card-note-sections-manage">
        <p className="card-note-export-hint">
          调整当前笔记本内的分类名称或顺序。删除分类不会删除其下的笔记，笔记将安全移至「未分类」。
        </p>

        {sections.length === 0 ? (
          <div className="card-note-sections-empty">暂无自定义分类</div>
        ) : (
          <ul className="card-note-sections-manage-list">
            {sections.map((section, index) => {
              const count = noteCounts.get(section.id) ?? 0;
              return (
                <SectionManageRow
                  key={`${section.id}:${section.name}`}
                  section={section}
                  count={count}
                  isFirst={index === 0}
                  isLast={index === sections.length - 1}
                  disabled={busyId !== null}
                  onRename={async (name) => {
                    setBusyId(section.id);
                    try {
                      await onRename(section, name);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                  onMoveUp={() => void handleMove(index, -1)}
                  onMoveDown={() => void handleMove(index, 1)}
                  onDelete={async () => {
                    setBusyId(section.id);
                    try {
                      await onDelete(section, count);
                    } finally {
                      setBusyId(null);
                    }
                  }}
                />
              );
            })}
          </ul>
        )}

        <div className="card-note-sections-manage-footer">
          <Button onClick={onCreateClick}>
            <Icon name="plus" size={15} /> 新建分类
          </Button>
          <Button variant="primary" onClick={onClose}>
            完成
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function SectionManageRow({
  section,
  count,
  isFirst,
  isLast,
  disabled,
  onRename,
  onMoveUp,
  onMoveDown,
  onDelete,
}: {
  section: SectionJson;
  count: number;
  isFirst: boolean;
  isLast: boolean;
  disabled: boolean;
  onRename: (newName: string) => Promise<void>;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDelete: () => Promise<void>;
}) {
  const [name, setName] = useState(section.name);

  const commitRename = () => {
    const trimmed = name.trim();
    if (trimmed === '') {
      setName(section.name);
      return;
    }
    if (trimmed === section.name) return;
    void onRename(trimmed).catch(() => {
      setName(section.name);
    });
  };

  return (
    <li>
      <Icon name="folder" size={15} />
      <input
        className="card-note-section-rename-input"
        aria-label={`重命名分类「${section.name}」`}
        value={name}
        disabled={disabled}
        onChange={(event) => setName(event.target.value)}
        onBlur={commitRename}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.currentTarget.blur();
          } else if (event.key === 'Escape') {
            setName(section.name);
            event.currentTarget.blur();
          }
        }}
      />
      <span className="card-note-row-meta">{count} 条</span>
      <div className="card-note-row-actions always">
        <IconButton name="arrowUp" label="上移" disabled={disabled || isFirst} onClick={onMoveUp} />
        <IconButton
          name="arrowDown"
          label="下移"
          disabled={disabled || isLast}
          onClick={onMoveDown}
        />
        <IconButton
          name="trash"
          label={`删除分类「${section.name}」`}
          disabled={disabled}
          onClick={() => void onDelete()}
        />
      </div>
    </li>
  );
}
