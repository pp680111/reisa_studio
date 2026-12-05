import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { MainAppNavigationTarget } from '@reisa/module-sdk';
import { Button, EmptyState, Icon, IconButton } from '@reisa/ui';
import { modules } from '../../composition/modules';
import { getBridge, type ReisaDesktopPetState, type ReisaModuleEvent } from '../bridge';
import {
  deriveEnabledModules,
  toRuntimeStates,
  toRuntimeStatus,
  type ModuleRuntimeStatus,
} from '../shell/moduleRuntime';
import { useSyncedTheme } from './themeSync';
import { collectDesktopWidgets, resolveActiveWidgetId } from './widgets';
import './desktop-pet.css';

const MODULE_IDS = modules.map((module) => module.id);

export function DesktopPopoverShell() {
  useSyncedTheme('popover');
  const bridge = useMemo(() => getBridge(), []);
  const [runtimeStates, setRuntimeStates] = useState<Record<string, ModuleRuntimeStatus>>({});
  const [moduleStatesLoaded, setModuleStatesLoaded] = useState(false);
  const [petState, setPetState] = useState<ReisaDesktopPetState>({
    enabled: true,
    popoverVisible: false,
    pinned: false,
    alwaysOnTop: true,
    badge: null,
  });
  const [preferredWidgetId, setPreferredWidgetId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('reisa.ui.petWidgetId');
    } catch {
      return null;
    }
  });
  const [badges, setBadges] = useState<Record<string, string | number | null>>({});
  const [notice, setNotice] = useState('');

  const enabled = useMemo(() => deriveEnabledModules(MODULE_IDS, runtimeStates), [runtimeStates]);
  const widgets = useMemo(() => collectDesktopWidgets(modules, enabled), [enabled]);
  const activeWidgetId = useMemo(
    () => resolveActiveWidgetId(widgets, preferredWidgetId),
    [preferredWidgetId, widgets],
  );
  const activeWidget = widgets.find((widget) => widget.id === activeWidgetId) ?? null;

  const moduleEventListenersRef = useRef(new Set<(event: ReisaModuleEvent) => void>());

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.conversation.listModules().then((list) => {
      if (!active) return;
      setRuntimeStates(toRuntimeStates(list));
      setModuleStatesLoaded(true);
    });
    void bridge.desktopPet.getState().then((state) => {
      if (active) setPetState(state);
    });
    const unsubModuleState = bridge.conversation.onModuleState((status) => {
      setRuntimeStates((previous) => ({
        ...previous,
        [status.id]: toRuntimeStatus(status),
      }));
    });
    const unsubPetState = bridge.desktopPet.onState((state) => {
      setPetState(state);
    });
    const unsubModuleEvents = bridge.moduleEvents.subscribe((event) => {
      for (const listener of moduleEventListenersRef.current) {
        try {
          listener(event);
        } catch {
          // 单个微件事件异常不影响其他微件
        }
      }
    });
    return () => {
      active = false;
      unsubModuleState();
      unsubPetState();
      unsubModuleEvents();
    };
  }, [bridge]);

  const subscribeModuleEvents = useCallback((listener: (event: ReisaModuleEvent) => void) => {
    moduleEventListenersRef.current.add(listener);
    return () => {
      moduleEventListenersRef.current.delete(listener);
    };
  }, []);

  const handleSelectWidget = (widgetId: string) => {
    setPreferredWidgetId(widgetId);
    try {
      localStorage.setItem('reisa.ui.petWidgetId', widgetId);
    } catch {
      /* optional preference */
    }
  };

  const makeSetBadge = useCallback(
    (widgetId: string) => (badge: string | number | null) => {
      setBadges((previous) => {
        if (previous[widgetId] === badge) return previous;
        return { ...previous, [widgetId]: badge };
      });
    },
    [],
  );

  const openMainApp = useCallback(
    (target?: MainAppNavigationTarget) => {
      if (!bridge) return;
      void bridge.desktopPet.openMainApp(target);
    },
    [bridge],
  );

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== 'Escape') return;
      void bridge?.desktopPet.togglePopover(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [bridge]);

  const mounted = !bridge || moduleStatesLoaded;
  const showSwitcher = widgets.length > 1;

  return (
    <div className="pet-popover-stage">
      <section className="pet-popover-card" aria-label="Reisa 桌面浮窗">
        <header className="pet-popover-header">
          {showSwitcher ? (
            <div className="pet-popover-tabs" role="tablist" aria-label="浮窗内容切换">
              {widgets.map((widget) => {
                const badge = badges[widget.id];
                const hasBadge = badge !== null && badge !== undefined && String(badge) !== '';
                return (
                  <button
                    key={widget.id}
                    type="button"
                    role="tab"
                    aria-selected={widget.id === activeWidgetId}
                    className={`pet-popover-tab${widget.id === activeWidgetId ? ' active' : ''}`}
                    onClick={() => handleSelectWidget(widget.id)}
                  >
                    <Icon name={widget.icon} size={14} />
                    <span>{widget.title}</span>
                    {hasBadge && <span className="pet-popover-tab-badge">{badge}</span>}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="pet-popover-title">
              <span className="pet-popover-title-icon">
                <Icon name={activeWidget?.icon ?? 'layers'} size={15} />
              </span>
              <strong>{activeWidget?.title ?? '桌面浮窗'}</strong>
              {activeWidget &&
                badges[activeWidget.id] !== null &&
                badges[activeWidget.id] !== undefined &&
                String(badges[activeWidget.id]) !== '' && (
                  <span className="pet-popover-tab-badge">{badges[activeWidget.id]}</span>
                )}
            </div>
          )}

          <div className="pet-popover-actions">
            <IconButton
              name="pin"
              label={petState.pinned ? '取消钉住（失焦自动收起）' : '钉住浮窗'}
              aria-pressed={petState.pinned}
              onClick={() => void bridge?.desktopPet.setPinned(!petState.pinned)}
            />
            <IconButton
              name="externalLink"
              label="打开主窗口"
              onClick={() =>
                openMainApp(activeWidget ? { route: activeWidget.moduleId } : undefined)
              }
            />
          </div>
        </header>

        <div className="pet-popover-content">
          {!mounted && (
            <p className="pet-popover-loading" role="status">
              正在准备浮窗…
            </p>
          )}
          {mounted && widgets.length === 0 && (
            <EmptyState
              icon="layers"
              title="没有可显示的浮窗内容"
              description="当前已启用的模块尚未提供浮窗微件，可在模块管理中启用待办事项等模块。"
            >
              <Button variant="secondary" onClick={() => openMainApp({ route: 'modules' })}>
                前往模块管理
              </Button>
            </EmptyState>
          )}
          {mounted &&
            widgets.map((widget) => {
              const WidgetComponent = widget.component;
              return (
                <div
                  key={widget.id}
                  className="pet-widget-slot"
                  hidden={widget.id !== activeWidgetId}
                >
                  <WidgetComponent
                    notify={setNotice}
                    availableModuleIds={enabled}
                    subscribeModuleEvents={subscribeModuleEvents}
                    openMainApp={openMainApp}
                    setBadge={makeSetBadge(widget.id)}
                  />
                </div>
              );
            })}
        </div>

        {notice && (
          <div className="pet-popover-notice" role="status" aria-live="polite">
            <span>{notice}</span>
            <IconButton name="close" label="关闭提示" onClick={() => setNotice('')} />
          </div>
        )}
      </section>
    </div>
  );
}
