import { contextBridge, ipcRenderer } from 'electron';

/**
 * 有类型的受限 IPC 桥接（架构设计 §11）：只暴露白名单业务通道；
 * 不暴露通用 IPC、文件系统、凭据或模块私有数据。
 */
const api = {
  platform: process.platform,
  conversation: {
    listConversations: (options?: { limit?: number; offset?: number }) =>
      ipcRenderer.invoke('reisa/conversations/list', options),
    createConversation: (title?: string, roleId?: string) =>
      ipcRenderer.invoke('reisa/conversations/create', title, roleId),
    renameConversation: (conversationId: string, title: string) =>
      ipcRenderer.invoke('reisa/conversations/rename', { conversationId, title }),
    deleteConversation: (conversationId: string) =>
      ipcRenderer.invoke('reisa/conversations/delete', conversationId),
    getMessages: (conversationId: string) =>
      ipcRenderer.invoke('reisa/conversations/messages', conversationId),
    getToolRecords: (conversationId: string) =>
      ipcRenderer.invoke('reisa/conversations/toolRecords', conversationId),
    send: (
      conversationId: string,
      text: string,
      attachments?: { name: string; mediaType?: string; dataBase64: string }[],
    ) => ipcRenderer.invoke('reisa/conversation/send', { conversationId, text, attachments }),
    cancel: (conversationId: string) =>
      ipcRenderer.invoke('reisa/conversation/cancel', conversationId),
    listCapabilities: () => ipcRenderer.invoke('reisa/capabilities/list'),
    listModules: () => ipcRenderer.invoke('reisa/modules/list'),
    setModuleEnabled: (id: string, enabled: boolean) =>
      ipcRenderer.invoke('reisa/modules/setEnabled', { id, enabled }),
    // 宿主模块生命周期状态事件（架构设计 §10）：id/version/state/error
    onModuleState: (
      listener: (status: { id: string; version: string; state: string; error?: string }) => void,
    ) => {
      const handler = (
        _event: unknown,
        status: { id: string; version: string; state: string; error?: string },
      ) => listener(status);
      ipcRenderer.on('reisa/module/state', handler as never);
      return () => ipcRenderer.removeListener('reisa/module/state', handler as never);
    },
    onEvent: (listener: (payload: { conversationId: string; event: unknown }) => void) => {
      const handler = (_event: unknown, payload: { conversationId: string; event: unknown }) =>
        listener(payload);
      ipcRenderer.on('reisa/conversation/event', handler as never);
      return () => ipcRenderer.removeListener('reisa/conversation/event', handler as never);
    },
  },
  settings: {
    getModelConnection: () => ipcRenderer.invoke('reisa/settings/getModelConnection'),
    setModelConnection: (payload: { baseURL: string; modelId: string; apiKey?: string }) =>
      ipcRenderer.invoke('reisa/settings/setModelConnection', payload),
    testConnection: () => ipcRenderer.invoke('reisa/settings/testConnection'),
    getPrompt: () => ipcRenderer.invoke('reisa/settings/getPrompt'),
    setPrompt: (prompt: string) => ipcRenderer.invoke('reisa/settings/setPrompt', prompt),
    getDataDirectory: () => ipcRenderer.invoke('reisa/settings/getDataDirectory'),
    pickDataDirectory: () => ipcRenderer.invoke('reisa/settings/pickDataDirectory'),
    migrateDataDirectory: (target: string) =>
      ipcRenderer.invoke('reisa/settings/migrateDataDirectory', target),
    getAutoLaunch: () => ipcRenderer.invoke('reisa/settings/getAutoLaunch'),
    setAutoLaunch: (enabled: boolean) =>
      ipcRenderer.invoke('reisa/settings/setAutoLaunch', enabled),
  },
  // 角色管理（会话级 prompt 方案）：新建会话时选定，创建后不可切换
  roles: {
    list: () => ipcRenderer.invoke('reisa/roles/list'),
    create: (input: {
      name: string;
      description?: string;
      prompt: string;
      includeBasePrompt?: boolean;
    }) => ipcRenderer.invoke('reisa/roles/create', input),
    update: (payload: {
      id: string;
      name?: string;
      description?: string;
      prompt?: string;
      includeBasePrompt?: boolean;
      disabled?: boolean;
    }) => ipcRenderer.invoke('reisa/roles/update', payload),
    remove: (roleId: string) => ipcRenderer.invoke('reisa/roles/delete', roleId),
  },
  // 模块页面服务（迁移设计文档 §8.1）：受限通道，action 白名单在主进程校验
  modulePage: {
    invoke: (moduleId: string, action: string, input?: unknown) =>
      ipcRenderer.invoke('reisa/module/page', { moduleId, action, input }),
    pickPath: (mode: 'directory' | 'file', extensions?: string[]) =>
      ipcRenderer.invoke('reisa/module/pickPath', { mode, extensions }),
    pickSavePath: (suggestedName?: string, extensions?: string[]) =>
      ipcRenderer.invoke('reisa/module/pickSavePath', { suggestedName, extensions }),
  },
  // 应用级操作（受限）：重启、外部深链导航与多窗口主题同步
  app: {
    restart: () => ipcRenderer.invoke('reisa/app/restart'),
    consumePendingNavigation: () => ipcRenderer.invoke('reisa/app/consumePendingNavigation'),
    onNavigate: (listener: (target: { route?: string; action?: unknown }) => void) => {
      const handler = (_event: unknown, target: { route?: string; action?: unknown }) =>
        listener(target);
      ipcRenderer.on('reisa/app/navigate', handler as never);
      return () => ipcRenderer.removeListener('reisa/app/navigate', handler as never);
    },
    notifyThemeChanged: (theme: string) =>
      ipcRenderer.invoke('reisa/app/notifyThemeChanged', theme),
    onThemeChanged: (listener: (theme: string) => void) => {
      const handler = (_event: unknown, theme: string) => listener(theme);
      ipcRenderer.on('reisa/app/themeChanged', handler as never);
      return () => ipcRenderer.removeListener('reisa/app/themeChanged', handler as never);
    },
  },
  // 桌面浮标（桌宠）与弹出浮窗受限通道
  desktopPet: {
    getState: () => ipcRenderer.invoke('reisa/pet/getState'),
    setEnabled: (enabled: boolean) => ipcRenderer.invoke('reisa/pet/setEnabled', enabled),
    togglePopover: (force?: boolean) => ipcRenderer.invoke('reisa/pet/togglePopover', force),
    setPinned: (pinned: boolean) => ipcRenderer.invoke('reisa/pet/setPinned', pinned),
    setAlwaysOnTop: (alwaysOnTop: boolean) =>
      ipcRenderer.invoke('reisa/pet/setAlwaysOnTop', alwaysOnTop),
    setBadge: (badge: string | number | null) => ipcRenderer.invoke('reisa/pet/setBadge', badge),
    openMainApp: (target?: { route?: string; action?: unknown }) =>
      ipcRenderer.invoke('reisa/pet/openMainApp', target),
    beginDrag: () => ipcRenderer.invoke('reisa/pet/beginDrag'),
    dragMove: () => ipcRenderer.invoke('reisa/pet/dragMove'),
    endDrag: () => ipcRenderer.invoke('reisa/pet/endDrag'),
    showContextMenu: () => ipcRenderer.invoke('reisa/pet/contextMenu'),
    onState: (
      listener: (state: {
        enabled: boolean;
        popoverVisible: boolean;
        pinned: boolean;
        alwaysOnTop: boolean;
        badge: string | number | null;
      }) => void,
    ) => {
      const handler = (
        _event: unknown,
        state: {
          enabled: boolean;
          popoverVisible: boolean;
          pinned: boolean;
          alwaysOnTop: boolean;
          badge: string | number | null;
        },
      ) => listener(state);
      ipcRenderer.on('reisa/pet/state', handler as never);
      return () => ipcRenderer.removeListener('reisa/pet/state', handler as never);
    },
  },
  // 模块数据变更事件（模块 runtime emit → 宿主推送，架构设计 §10）：
  // 页面据此即时刷新页面外变更（如卡片笔记同步完成）。
  moduleEvents: {
    subscribe: (
      listener: (event: { moduleId: string; type: string; payload?: unknown }) => void,
    ) => {
      const handler = (
        _event: unknown,
        payload: { moduleId: string; type: string; payload?: unknown },
      ) => listener(payload);
      ipcRenderer.on('reisa/module/event', handler as never);
      return () => ipcRenderer.removeListener('reisa/module/event', handler as never);
    },
  },
};

contextBridge.exposeInMainWorld('reisa', Object.freeze(api));
