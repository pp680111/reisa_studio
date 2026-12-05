import type { ComponentType } from 'react';
import type { DesktopWidgetProps, ModuleContribution } from '@reisa/module-sdk';

export interface RegisteredDesktopWidget {
  readonly id: string;
  readonly moduleId: string;
  readonly moduleName: string;
  readonly title: string;
  readonly icon: string;
  readonly order: number;
  readonly component: ComponentType<DesktopWidgetProps>;
}

/**
 * 仅从公开贡献清单收集已启用模块的桌面微件：
 * 宿主不读取模块私有数据，停用模块或显式隐藏的微件自动从浮窗摘除。
 */
export function collectDesktopWidgets(
  modules: readonly ModuleContribution[],
  enabledModuleIds: readonly string[],
  hiddenWidgetIds: readonly string[] = [],
): RegisteredDesktopWidget[] {
  const enabledSet = new Set(enabledModuleIds);
  const hiddenSet = new Set(hiddenWidgetIds);
  const widgets: RegisteredDesktopWidget[] = [];

  for (const module of modules) {
    if (!enabledSet.has(module.id) || !module.desktopWidgets?.length) continue;
    for (const widget of module.desktopWidgets) {
      if (hiddenSet.has(widget.id)) continue;
      widgets.push({
        id: widget.id,
        moduleId: module.id,
        moduleName: module.name,
        title: widget.title,
        icon: widget.icon,
        order: widget.order ?? 100,
        component: widget.component,
      });
    }
  }

  return widgets.sort((a, b) => a.order - b.order);
}

export function resolveActiveWidgetId(
  widgets: readonly Pick<RegisteredDesktopWidget, 'id'>[],
  preferredId: string | null | undefined,
): string | null {
  if (widgets.length === 0) return null;
  if (preferredId && widgets.some((widget) => widget.id === preferredId)) {
    return preferredId;
  }
  return widgets[0]!.id;
}

/**
 * 汇总各已启用微件上报的角标：
 * - 单一微件（或仅一个微件有角标）直接原样显示；
 * - 多个微件同报纯数字时累加显示，携带 "+" 后缀时保留溢出提示。
 */
export function summarizeWidgetBadges(
  widgets: readonly Pick<RegisteredDesktopWidget, 'id'>[],
  badges: Readonly<Record<string, string | number | null | undefined>>,
): string | number | null {
  const activeValues = widgets
    .map((widget) => badges[widget.id])
    .filter(
      (value): value is string | number => value !== null && value !== undefined && value !== '',
    );

  if (activeValues.length === 0) return null;
  if (activeValues.length === 1) return activeValues[0]!;

  let sum = 0;
  let overflow = false;
  for (const value of activeValues) {
    if (typeof value === 'number' && Number.isFinite(value)) {
      sum += value;
      continue;
    }
    const text = String(value).trim();
    const match = /^(\d+)(\+?)$/.exec(text);
    if (!match) return activeValues[0]!;
    sum += Number(match[1]);
    if (match[2] === '+') overflow = true;
  }
  if (sum <= 0) return null;
  return overflow ? `${sum}+` : sum;
}
