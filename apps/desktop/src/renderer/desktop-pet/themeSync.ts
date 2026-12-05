import { useEffect } from 'react';
import { getBridge } from '../bridge';
import { isTheme, type Theme } from '../shell/preferences';

function readStoredTheme(): Theme {
  try {
    const raw = localStorage.getItem('reisa.ui.theme');
    if (raw === null) return 'system';
    const parsed: unknown = JSON.parse(raw);
    return isTheme(parsed) ? parsed : 'system';
  } catch {
    return 'system';
  }
}

/**
 * 多窗口主题同步：主窗口修改主题后经 IPC 与 localStorage storage 事件同步到桌宠与浮窗。
 * windowMode 标记用于确保仅桌宠与浮窗窗口采用透明画布背景。
 */
export function useSyncedTheme(windowMode: 'pet' | 'popover'): void {
  useEffect(() => {
    document.documentElement.dataset.windowMode = windowMode;
    const bridge = getBridge();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    let currentTheme = readStoredTheme();

    const apply = (nextTheme?: Theme) => {
      if (nextTheme !== undefined) currentTheme = nextTheme;
      document.documentElement.dataset.theme =
        currentTheme === 'system' ? (media.matches ? 'dark' : 'light') : currentTheme;
    };
    apply();

    const onMediaChange = () => apply();
    const onStorage = (event: StorageEvent) => {
      if (event.key === 'reisa.ui.theme') apply(readStoredTheme());
    };
    media.addEventListener('change', onMediaChange);
    window.addEventListener('storage', onStorage);

    const unsubscribeIpc = bridge?.app.onThemeChanged((theme) => {
      if (isTheme(theme)) apply(theme);
    });

    return () => {
      delete document.documentElement.dataset.windowMode;
      media.removeEventListener('change', onMediaChange);
      window.removeEventListener('storage', onStorage);
      unsubscribeIpc?.();
    };
  }, [windowMode]);
}
