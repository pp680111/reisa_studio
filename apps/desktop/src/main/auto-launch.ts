import { accessSync, constants } from 'node:fs';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

/** 开机静默启动标志：桌面端在开机自动拉起时携带，主进程据此隐藏首屏窗口到系统托盘。 */
export const AUTOSTART_HIDDEN_ARG = '--autostart-hidden';

const LINUX_DESKTOP_FILENAME = 'studio.reisa.app.desktop';

export interface LoginItemSnapshot {
  readonly openAtLogin: boolean;
  readonly openAsHidden?: boolean;
  readonly wasOpenedAtLogin?: boolean;
  readonly wasOpenedAsHidden?: boolean;
}

export interface AutoLaunchHost {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly env: NodeJS.ProcessEnv;
  readonly argv: readonly string[];
  readonly homeDir: string;
  getLoginItemSettings(options?: { path?: string; args?: string[] }): LoginItemSnapshot;
  setLoginItemSettings(settings: {
    openAtLogin: boolean;
    openAsHidden?: boolean;
    path?: string;
    args?: string[];
  }): void;
}

export interface AutoLaunchStatus {
  readonly supported: boolean;
  readonly enabled: boolean;
  readonly reason?: string;
}

function getLinuxDesktopFilePath(host: Pick<AutoLaunchHost, 'env' | 'homeDir'>): string {
  const xdgConfigHome = host.env.XDG_CONFIG_HOME?.trim();
  const baseDir =
    xdgConfigHome !== undefined && xdgConfigHome !== ''
      ? xdgConfigHome
      : join(host.homeDir, '.config');
  return join(resolve(baseDir), 'autostart', LINUX_DESKTOP_FILENAME);
}

/**
 * Desktop Entry Exec 字段转义：仅对需要双引号包裹的路径转义反斜杠、双引号、$ 与反引号。
 */
function formatDesktopExecPath(executablePath: string): string {
  const escaped = executablePath.replace(/([\\"$`])/g, '\\$1');
  return `"${escaped}" ${AUTOSTART_HIDDEN_ARG}`;
}

export function buildLinuxAutostartDesktopEntry(executablePath: string): string {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    'Name=Reisa Studio',
    'Comment=Reisa Studio AI Workspace',
    `Exec=${formatDesktopExecPath(executablePath)}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

function resolveLinuxExecutable(host: Pick<AutoLaunchHost, 'env' | 'execPath'>): string {
  const appImage = host.env.APPIMAGE?.trim();
  return appImage !== undefined && appImage !== '' ? appImage : host.execPath;
}

function isLinuxAutostartEnabled(content: string): boolean {
  if (/^\s*Hidden\s*=\s*true\s*$/im.test(content)) return false;
  if (/^\s*X-GNOME-Autostart-enabled\s*=\s*false\s*$/im.test(content)) return false;
  return /^\s*Exec\s*=/im.test(content);
}

/**
 * 判断本次启动是否由开机自启静默拉起。
 * Windows/Linux 通过启动参数判定；macOS 兼容旧版 wasOpenedAsHidden 标志。
 */
export function isStartedHidden(
  host: Pick<AutoLaunchHost, 'platform' | 'argv' | 'getLoginItemSettings'>,
): boolean {
  if (host.argv.includes(AUTOSTART_HIDDEN_ARG)) return true;
  if (host.platform === 'darwin') {
    try {
      return host.getLoginItemSettings().wasOpenedAsHidden === true;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * 读取系统当前实际的开机自启状态（以操作系统为准，避免与系统设置/任务管理器漂移）。
 * 非打包态（如 pnpm dev:desktop）禁止写入开发路径，返回 supported=false。
 */
export async function getAutoLaunchStatus(host: AutoLaunchHost): Promise<AutoLaunchStatus> {
  if (!host.isPackaged) {
    return {
      supported: false,
      enabled: false,
      reason: '仅打包安装后的桌面应用支持开机自启',
    };
  }
  if (host.platform === 'win32') {
    const withHiddenArg = host.getLoginItemSettings({
      path: host.execPath,
      args: [AUTOSTART_HIDDEN_ARG],
    });
    if (withHiddenArg.openAtLogin) {
      return { supported: true, enabled: true };
    }
    const fallback = host.getLoginItemSettings();
    return { supported: true, enabled: fallback.openAtLogin };
  }
  if (host.platform === 'darwin') {
    const snapshot = host.getLoginItemSettings();
    return { supported: true, enabled: snapshot.openAtLogin };
  }
  if (host.platform === 'linux') {
    const desktopPath = getLinuxDesktopFilePath(host);
    try {
      accessSync(desktopPath, constants.F_OK);
      const raw = await readFile(desktopPath, 'utf8');
      return { supported: true, enabled: isLinuxAutostartEnabled(raw) };
    } catch {
      return { supported: true, enabled: false };
    }
  }
  return {
    supported: false,
    enabled: false,
    reason: '当前操作系统暂不支持开机自启',
  };
}

/**
 * 写入或取消系统开机自启项（自启时固定携带静默参数以隐藏到系统托盘）。
 */
export async function setAutoLaunch(
  host: AutoLaunchHost,
  enabled: boolean,
): Promise<AutoLaunchStatus> {
  if (!host.isPackaged) {
    throw new Error('仅打包安装后的桌面应用支持设置开机自启');
  }
  if (host.platform === 'win32') {
    if (enabled) {
      host.setLoginItemSettings({
        openAtLogin: true,
        path: host.execPath,
        args: [AUTOSTART_HIDDEN_ARG],
      });
    } else {
      // 无论此前是否带参数注册，统一清除当前可执行文件关联的启动项
      host.setLoginItemSettings({
        openAtLogin: false,
        path: host.execPath,
        args: [AUTOSTART_HIDDEN_ARG],
      });
      host.setLoginItemSettings({
        openAtLogin: false,
        path: host.execPath,
        args: [],
      });
    }
    return getAutoLaunchStatus(host);
  }
  if (host.platform === 'darwin') {
    host.setLoginItemSettings({
      openAtLogin: enabled,
      openAsHidden: enabled,
    });
    return getAutoLaunchStatus(host);
  }
  if (host.platform === 'linux') {
    const desktopPath = getLinuxDesktopFilePath(host);
    if (enabled) {
      await mkdir(dirname(desktopPath), { recursive: true });
      await writeFile(
        desktopPath,
        buildLinuxAutostartDesktopEntry(resolveLinuxExecutable(host)),
        'utf8',
      );
    } else {
      await rm(desktopPath, { force: true });
    }
    return getAutoLaunchStatus(host);
  }
  throw new Error('当前操作系统暂不支持开机自启');
}
