import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Menu, nativeImage, Tray } from 'electron';

export interface AppTrayHandle {
  destroy(): void;
}

export function resolveTrayIconPath(baseDir: string, platform: NodeJS.Platform): string {
  if (platform === 'win32') {
    const icoPath = join(baseDir, 'icon.ico');
    if (existsSync(icoPath)) return icoPath;
  }
  return join(baseDir, 'icon.png');
}

/**
 * 创建系统托盘：常驻后台，支持点击唤起主窗口与显式退出应用。
 * 图标不可用时返回 null，由调用方决定跳过最小化隐藏（避免窗口失踪）。
 */
export function createAppTray(options: {
  readonly baseDir: string;
  readonly platform: NodeJS.Platform;
  readonly onShowWindow: () => void;
  readonly onQuit: () => void;
}): AppTrayHandle | null {
  const iconPath = resolveTrayIconPath(options.baseDir, options.platform);
  const image = nativeImage.createFromPath(iconPath);
  if (image.isEmpty()) {
    console.warn(`[tray] 托盘图标不可用，跳过托盘创建：${iconPath}`);
    return null;
  }
  const tray = new Tray(image);
  tray.setToolTip('Reisa Studio');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '显示 Reisa Studio', click: () => options.onShowWindow() },
      { type: 'separator' },
      { label: '退出', click: () => options.onQuit() },
    ]),
  );
  if (options.platform !== 'darwin') {
    tray.on('click', () => options.onShowWindow());
  }
  return {
    destroy: () => {
      if (!tray.isDestroyed()) tray.destroy();
    },
  };
}
