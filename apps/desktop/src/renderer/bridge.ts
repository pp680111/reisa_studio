/**
 * 主进程受限桥的 renderer 侧类型与访问器（架构设计 §11）。
 * 桥仅存在于 Electron 环境；浏览器预览（pnpm dev）下为 undefined，页面退回本地演示模式。
 */
import type { MainAppNavigationTarget, ModuleEventEnvelope } from '@reisa/module-sdk';

export interface ReisaConversationSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** 会话绑定角色；无角色 = 默认助手（使用全局默认提示词）。创建时固定，不可切换。 */
  roleId?: string;
}

/** 角色定义：一套可配置的会话 system prompt 方案（角色数据归主应用）。 */
export interface ReisaRole {
  id: string;
  name: string;
  description: string;
  prompt: string;
  includeBasePrompt: boolean;
  builtin: boolean;
  disabled: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface ReisaRoleInput {
  name: string;
  description?: string;
  prompt: string;
  includeBasePrompt?: boolean;
}

export interface ReisaRoleUpdate {
  id: string;
  name?: string;
  description?: string;
  prompt?: string;
  includeBasePrompt?: boolean;
  disabled?: boolean;
}

export interface ReisaMessagePart {
  type: string;
  text?: string;
  toolCallId?: string;
  toolName?: string;
  input?: unknown;
  output?: { type?: string; value?: unknown };
  [key: string]: unknown;
}

export interface ReisaMessage {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string | ReisaMessagePart[];
}

export type ReisaEvent =
  | { type: 'text-delta'; text: string }
  | { type: 'tool-call'; toolCallId: string; toolName: string; input: unknown }
  | { type: 'tool-result'; toolCallId: string; toolName: string; output: unknown }
  | {
      type: 'tool-error';
      toolCallId: string;
      toolName: string;
      error: { code: string; message: string };
    }
  | { type: 'error'; message: string }
  | { type: 'finish'; reason: 'stop' | 'abort' | 'error' };

export interface ReisaCapability {
  id: string;
  name: string;
  version: string;
  description: string;
}

export interface ReisaModelConnection {
  baseURL: string;
  modelId: string;
  hasApiKey: boolean;
}

export interface ReisaConnectionTest {
  ok: boolean;
  reply?: string;
  error?: string;
}

/** 数据目录状态：root 为当前生效的数据根；isCustom 表示是否已脱离默认位置。 */
export interface ReisaDataDirectory {
  root: string;
  defaultRoot: string;
  isCustom: boolean;
}

/** 数据迁移统计：复制的文件数与总字节数。 */
export interface ReisaMigrationStats {
  files: number;
  bytes: number;
}

/** 开机静默自启状态（以操作系统实际登录项为准；未打包态 supported 为 false）。 */
export interface ReisaAutoLaunchStatus {
  supported: boolean;
  enabled: boolean;
  reason?: string;
}

export interface ReisaAttachmentInput {
  name: string;
  mediaType?: string;
  dataBase64: string;
}

export interface ReisaUsage {
  inputTokens?: number;
  outputTokens?: number;
}

/** 宿主模块生命周期状态（ModuleHost ModuleStatus 的受限投影；failed 模块带失败原因）。 */
export interface ReisaModuleStatus {
  id: string;
  version: string;
  state: string;
  error?: string;
}

export interface ReisaModulePageResult<T> {
  ok: boolean;
  value?: T;
  error?: { code: string; message: string };
}

/**
 * 模块数据变更事件（模块 runtime emit → 宿主推送；如卡片笔记同步完成）。
 * 载荷类型与 SDK 信封同源（IPC 侧本就是 JSON 值）。
 */
export type ReisaModuleEvent = ModuleEventEnvelope;

export interface ReisaDesktopPetState {
  enabled: boolean;
  popoverVisible: boolean;
  pinned: boolean;
  alwaysOnTop: boolean;
  badge: string | number | null;
}

export interface ReisaBridge {
  platform: string;
  conversation: {
    listConversations(options?: {
      limit?: number;
      offset?: number;
    }): Promise<ReisaConversationSummary[]>;
    createConversation(title?: string, roleId?: string): Promise<ReisaConversationSummary>;
    renameConversation(conversationId: string, title: string): Promise<boolean>;
    deleteConversation(conversationId: string): Promise<boolean>;
    getMessages(conversationId: string): Promise<ReisaMessage[]>;
    getToolRecords(
      conversationId: string,
    ): Promise<{ invocationId: string; toolName: string; status: string; errorCode?: string }[]>;
    send(
      conversationId: string,
      text: string,
      attachments?: ReisaAttachmentInput[],
    ): Promise<{
      status: 'completed' | 'cancelled' | 'error';
      /** 失败原因（status='error' 时返回），供会话内持久提示。 */
      error?: string;
      usage?: ReisaUsage;
    }>;
    cancel(conversationId: string): Promise<boolean>;
    listCapabilities(): Promise<ReisaCapability[]>;
    listModules(): Promise<ReisaModuleStatus[]>;
    setModuleEnabled(
      id: string,
      enabled: boolean,
    ): Promise<{ state: string | undefined; error: string | undefined }>;
    /** 订阅模块生命周期状态变化（含过渡态与失败原因）；返回取消订阅函数。 */
    onModuleState(listener: (status: ReisaModuleStatus) => void): () => void;
    onEvent(listener: (payload: { conversationId: string; event: ReisaEvent }) => void): () => void;
  };
  settings: {
    getModelConnection(): Promise<ReisaModelConnection | null>;
    setModelConnection(payload: {
      baseURL: string;
      modelId: string;
      apiKey?: string;
    }): Promise<boolean>;
    testConnection(): Promise<ReisaConnectionTest>;
    getPrompt(): Promise<string>;
    setPrompt(prompt: string): Promise<boolean>;
    /** 当前数据目录状态（指针解析结果）。 */
    getDataDirectory(): Promise<ReisaDataDirectory>;
    /** 打开系统目录选择对话框；取消返回 null。 */
    pickDataDirectory(): Promise<string | null>;
    /** 迁移数据到目标目录（须为空目录）：停运运行层 → 复制校验 → 写指针；完成后需重启。 */
    migrateDataDirectory(target: string): Promise<ReisaMigrationStats>;
    /** 查询当前开机静默自启状态（以系统实际注册状态为准）。 */
    getAutoLaunch(): Promise<ReisaAutoLaunchStatus>;
    /** 开启或关闭开机静默自启；返回更新后的状态。 */
    setAutoLaunch(enabled: boolean): Promise<ReisaAutoLaunchStatus>;
  };
  roles: {
    list(): Promise<ReisaRole[]>;
    create(input: ReisaRoleInput): Promise<ReisaRole>;
    update(payload: ReisaRoleUpdate): Promise<ReisaRole>;
    remove(roleId: string): Promise<boolean>;
  };
  /** 模块页面服务：仅能调用已激活模块声明的页面操作（管理面，不进 Agent 能力）。 */
  modulePage: {
    invoke<T = unknown>(
      moduleId: string,
      action: string,
      input?: unknown,
    ): Promise<ReisaModulePageResult<T>>;
    pickPath(mode: 'directory' | 'file', extensions?: string[]): Promise<string | null>;
    pickSavePath(suggestedName?: string, extensions?: string[]): Promise<string | null>;
  };
  /** 应用级操作（受限）：重启、外部深链导航与多窗口主题同步。 */
  app: {
    restart(): Promise<void>;
    consumePendingNavigation(): Promise<MainAppNavigationTarget | null>;
    onNavigate(listener: (target: MainAppNavigationTarget) => void): () => void;
    notifyThemeChanged(theme: 'system' | 'light' | 'dark'): Promise<void>;
    onThemeChanged(listener: (theme: string) => void): () => void;
  };
  /** 桌面浮标（桌宠）与弹出浮窗控制通道。 */
  desktopPet: {
    getState(): Promise<ReisaDesktopPetState>;
    setEnabled(enabled: boolean): Promise<ReisaDesktopPetState>;
    togglePopover(force?: boolean): Promise<ReisaDesktopPetState>;
    setPinned(pinned: boolean): Promise<ReisaDesktopPetState>;
    setAlwaysOnTop(alwaysOnTop: boolean): Promise<ReisaDesktopPetState>;
    setBadge(badge: string | number | null): Promise<ReisaDesktopPetState>;
    openMainApp(target?: MainAppNavigationTarget): Promise<void>;
    beginDrag(): Promise<void>;
    dragMove(): Promise<void>;
    endDrag(): Promise<void>;
    showContextMenu(): Promise<void>;
    onState(listener: (state: ReisaDesktopPetState) => void): () => void;
  };
  /** 模块数据变更事件订阅；返回退订函数。 */
  moduleEvents: {
    subscribe(listener: (event: ReisaModuleEvent) => void): () => void;
  };
}

export function getBridge(): ReisaBridge | undefined {
  const bridge = (window as unknown as { reisa?: ReisaBridge }).reisa;
  return bridge && bridge.conversation ? bridge : undefined;
}
