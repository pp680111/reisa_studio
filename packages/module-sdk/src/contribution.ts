import type { ComponentType } from 'react';
import type { CapabilityDefinition } from './capability.ts';
import type { JsonValue } from './json.ts';
import type { ModuleEventEnvelope } from './module.ts';

/** 外部入口（如桌面浮窗微件）发起的跨窗口导航意图。 */
export interface MainAppNavigationTarget {
  readonly route?: string;
  readonly action?: JsonValue;
}

/** Renderer-safe declarations only. Runtime handlers and private state never cross this contract. */
export interface ModulePageProps {
  openSettings: () => void;
  notify: (message: string) => void;
  availableModuleIds: readonly string[];
  /**
   * 订阅模块数据变更事件（runtime emit → 宿主推送，架构设计 §10）；
   * 浏览器预览等无桥环境不提供。返回退订函数。
   */
  subscribeModuleEvents?: (listener: (event: ModuleEventEnvelope) => void) => () => void;
  /** 由宿主转交的一次性外部导航动作（如从浮窗定位到某条待办）；消费后调用 clearPendingAction。 */
  pendingAction?: JsonValue;
  clearPendingAction?: () => void;
}

export interface DesktopWidgetProps {
  notify: (message: string) => void;
  availableModuleIds: readonly string[];
  subscribeModuleEvents?: (listener: (event: ModuleEventEnvelope) => void) => () => void;
  openMainApp: (target?: MainAppNavigationTarget) => void;
  /** 微件向浮窗顶栏上报轻量角标（如未完成数）；传 null 清除。 */
  setBadge?: (badge: string | number | null) => void;
}

/** 模块向桌面浮窗（桌宠弹出小框）声明的微件贡献。 */
export interface DesktopWidgetContribution {
  readonly id: string;
  readonly title: string;
  readonly icon: string;
  readonly order?: number;
  readonly component: ComponentType<DesktopWidgetProps>;
}

export interface ModuleSettingsProps {
  notify: (message: string) => void;
  /** 请求宿主关闭设置界面。宿主以弹窗展示时会响应；内嵌展示时可能不提供。 */
  close?: () => void;
}

/** Only data explicitly returned by a capability; an ID does not grant access to private files. */
export interface PublicResult {
  id: string;
  ownerModuleId: string;
  type: string;
  title: string;
  summary: string;
  data?: JsonValue;
  resourceId?: string;
  sample?: boolean;
}

export interface ResultRendererProps {
  result: PublicResult;
}

/** 模块向宿主声明的 UI 贡献（架构设计 §9）。 */
export interface ModuleContribution {
  id: string;
  name: string;
  description: string;
  version: string;
  protocolVersion: '1';
  source: 'builtin' | 'external';
  capabilities: readonly CapabilityDefinition[];
  navigation?: {
    icon: string;
    aliases: readonly string[];
    keywords: readonly string[];
    page: ComponentType<ModulePageProps>;
  };
  settings?: ComponentType<ModuleSettingsProps>;
  resultRenderers?: readonly {
    id: string;
    type: string;
    component: ComponentType<ResultRendererProps>;
  }[];
  desktopWidgets?: readonly DesktopWidgetContribution[];
}
