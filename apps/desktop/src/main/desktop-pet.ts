import { BrowserWindow, Menu, nativeImage, screen } from 'electron';
import {
  clampBoundsToWorkArea,
  computePopoverPosition,
  defaultPetPosition,
  isPointInBounds,
  PET_WINDOW_SIZE,
  POPOVER_WINDOW_SIZE,
  shouldSuppressBlurReopen,
  type Point,
  type Rect,
} from './desktop-pet-geometry.ts';

export interface DesktopPetState {
  readonly enabled: boolean;
  readonly popoverVisible: boolean;
  readonly pinned: boolean;
  readonly alwaysOnTop: boolean;
  readonly badge: string | number | null;
}

export interface MainAppNavigationTarget {
  readonly route?: string;
  readonly action?: unknown;
}

export interface DesktopPetControllerOptions {
  readonly preloadPath: string;
  readonly iconPath?: string;
  readonly loadView: (window: BrowserWindow, view: 'pet' | 'popover') => void;
  readonly getEnabled: () => Promise<boolean>;
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly getAlwaysOnTop?: () => Promise<boolean>;
  readonly setAlwaysOnTop?: (alwaysOnTop: boolean) => Promise<void>;
  readonly getSavedPosition: () => Promise<Point | undefined>;
  readonly savePosition: (position: Point) => Promise<void>;
  readonly onOpenMainApp: (target?: MainAppNavigationTarget) => Promise<void> | void;
  readonly onQuitApp: () => void;
  readonly onStateChange?: (state: DesktopPetState) => void;
}

function applyWindowAlwaysOnTop(window: BrowserWindow | null, alwaysOnTop: boolean): void {
  if (!window || window.isDestroyed()) return;
  if (alwaysOnTop) {
    window.setAlwaysOnTop(true, 'floating');
  } else {
    window.setAlwaysOnTop(false);
  }
}

interface DragSession {
  readonly originBounds: Rect;
  readonly originCursor: Point;
}

/**
 * 桌面浮标（桌宠）与弹出浮窗的主进程控制器：
 * - 采用独立双透明窗口（petWindow + popoverWindow），避免单大透明窗在 Windows 上的鼠标穿透与阴影裁切问题；
 * - 拖拽由主进程按 screen.getCursorScreenPoint 计算 DIP 增量，避免混合 DPI 抖动且不吞掉 click/dblclick；
 * - 弹出窗失焦自动收起，并支持「钉住（Pin）」模式及浮标点击收起的防复弹处理。
 */
export class DesktopPetController {
  readonly #options: DesktopPetControllerOptions;
  #petWindow: BrowserWindow | null = null;
  #popoverWindow: BrowserWindow | null = null;
  #enabled = true;
  #popoverVisible = false;
  #pinned = false;
  #alwaysOnTop = true;
  #badge: string | number | null = null;
  #dragSession: DragSession | null = null;
  #blurHideState = { hiddenAt: 0, causedByPetClick: false };
  #destroyed = false;
  #startPromise: Promise<void> | null = null;

  constructor(options: DesktopPetControllerOptions) {
    this.#options = options;
  }

  getState(): DesktopPetState {
    return {
      enabled: this.#enabled,
      popoverVisible: this.#popoverVisible,
      pinned: this.#pinned,
      alwaysOnTop: this.#alwaysOnTop,
      badge: this.#badge,
    };
  }

  start(): Promise<void> {
    if (this.#destroyed) return Promise.resolve();
    this.#startPromise ??= (async () => {
      try {
        this.#enabled = await this.#options.getEnabled();
      } catch {
        this.#enabled = true;
      }
      try {
        this.#alwaysOnTop = (await this.#options.getAlwaysOnTop?.()) ?? true;
      } catch {
        this.#alwaysOnTop = true;
      }
      if (this.#destroyed) return;
      if (this.#enabled) {
        await this.#ensureWindows();
        if (this.#petWindow && !this.#petWindow.isDestroyed() && !this.#petWindow.isVisible()) {
          this.#petWindow.showInactive();
        }
      }
      this.#emitState();
    })();
    return this.#startPromise;
  }

  async setEnabled(enabled: boolean): Promise<DesktopPetState> {
    await this.start();
    if (this.#destroyed) return this.getState();
    this.#enabled = enabled;
    try {
      await this.#options.setEnabled(enabled);
    } catch {
      // 配置写入异常时保持本次运行期切换生效
    }
    if (enabled) {
      await this.#ensureWindows();
      if (this.#petWindow && !this.#petWindow.isDestroyed()) {
        this.#petWindow.showInactive();
      }
    } else {
      this.#popoverVisible = false;
      this.#dragSession = null;
      this.#destroyWindows();
    }
    this.#emitState();
    return this.getState();
  }

  async togglePopover(force?: boolean): Promise<DesktopPetState> {
    await this.start();
    if (this.#destroyed || !this.#enabled) return this.getState();
    await this.#ensureWindows();
    if (!this.#petWindow || this.#petWindow.isDestroyed()) return this.getState();
    if (!this.#popoverWindow || this.#popoverWindow.isDestroyed()) return this.getState();

    const targetVisible = force ?? !this.#popoverVisible;
    if (targetVisible) {
      if (force === undefined && shouldSuppressBlurReopen(this.#blurHideState, Date.now())) {
        this.#blurHideState = { hiddenAt: 0, causedByPetClick: false };
        return this.getState();
      }
      this.#blurHideState = { hiddenAt: 0, causedByPetClick: false };
      this.#repositionPopover();
      this.#popoverWindow.show();
      this.#popoverWindow.focus();
      this.#popoverVisible = true;
    } else {
      this.#blurHideState = { hiddenAt: 0, causedByPetClick: false };
      if (this.#popoverWindow.isVisible()) {
        this.#popoverWindow.hide();
      }
      this.#popoverVisible = false;
    }
    this.#emitState();
    return this.getState();
  }

  setPinned(pinned: boolean): DesktopPetState {
    this.#pinned = pinned;
    this.#emitState();
    return this.getState();
  }

  async setAlwaysOnTop(alwaysOnTop: boolean): Promise<DesktopPetState> {
    await this.start();
    if (this.#destroyed) return this.getState();
    this.#alwaysOnTop = alwaysOnTop;
    try {
      await this.#options.setAlwaysOnTop?.(alwaysOnTop);
    } catch {
      // 配置写入异常时保持本次运行期切换生效
    }
    applyWindowAlwaysOnTop(this.#petWindow, alwaysOnTop);
    applyWindowAlwaysOnTop(this.#popoverWindow, alwaysOnTop);
    this.#emitState();
    return this.getState();
  }

  setBadge(badge: string | number | null): DesktopPetState {
    this.#badge = badge;
    this.#emitState();
    return this.getState();
  }

  async openMainApp(target?: MainAppNavigationTarget): Promise<void> {
    if (!this.#pinned && this.#popoverVisible) {
      await this.togglePopover(false);
    }
    await this.#options.onOpenMainApp(target);
  }

  beginDrag(): void {
    if (!this.#petWindow || this.#petWindow.isDestroyed()) return;
    this.#dragSession = {
      originBounds: this.#petWindow.getBounds(),
      originCursor: screen.getCursorScreenPoint(),
    };
  }

  dragMove(): void {
    if (!this.#dragSession || !this.#petWindow || this.#petWindow.isDestroyed()) return;
    const cursor = screen.getCursorScreenPoint();
    const nextRaw: Rect = {
      x: this.#dragSession.originBounds.x + (cursor.x - this.#dragSession.originCursor.x),
      y: this.#dragSession.originBounds.y + (cursor.y - this.#dragSession.originCursor.y),
      width: this.#dragSession.originBounds.width,
      height: this.#dragSession.originBounds.height,
    };
    const display = screen.getDisplayNearestPoint({
      x: nextRaw.x + Math.round(nextRaw.width / 2),
      y: nextRaw.y + Math.round(nextRaw.height / 2),
    });
    const clamped = clampBoundsToWorkArea(nextRaw, display.workArea);
    this.#petWindow.setBounds({
      x: clamped.x,
      y: clamped.y,
      width: PET_WINDOW_SIZE.width,
      height: PET_WINDOW_SIZE.height,
    });
    if (this.#popoverVisible) {
      this.#repositionPopover();
    }
  }

  endDrag(): void {
    if (!this.#dragSession) return;
    this.#dragSession = null;
    if (!this.#petWindow || this.#petWindow.isDestroyed()) return;
    const bounds = this.#petWindow.getBounds();
    void this.#options.savePosition({ x: bounds.x, y: bounds.y }).catch(() => {});
  }

  showContextMenu(): void {
    if (!this.#petWindow || this.#petWindow.isDestroyed()) return;
    const menu = Menu.buildFromTemplate([
      {
        label: '置顶显示',
        type: 'checkbox',
        checked: this.#alwaysOnTop,
        click: (menuItem) => {
          void this.setAlwaysOnTop(menuItem.checked);
        },
      },
      { type: 'separator' },
      {
        label: '退出 Reisa Studio',
        click: () => {
          this.#options.onQuitApp();
        },
      },
    ]);
    menu.popup({ window: this.#petWindow });
  }

  destroy(): void {
    this.#destroyed = true;
    this.#popoverVisible = false;
    this.#dragSession = null;
    this.#destroyWindows();
  }

  async #ensureWindows(): Promise<void> {
    if (this.#destroyed) return;
    const icon = this.#options.iconPath
      ? nativeImage.createFromPath(this.#options.iconPath)
      : nativeImage.createEmpty();

    if (!this.#petWindow || this.#petWindow.isDestroyed()) {
      let initialPos: Point | undefined;
      try {
        initialPos = await this.#options.getSavedPosition();
      } catch {
        initialPos = undefined;
      }
      const primaryWorkArea = screen.getPrimaryDisplay().workArea;
      const targetDisplay = initialPos
        ? screen.getDisplayNearestPoint(initialPos)
        : screen.getPrimaryDisplay();
      const clampedPos = initialPos
        ? clampBoundsToWorkArea(
            {
              x: initialPos.x,
              y: initialPos.y,
              width: PET_WINDOW_SIZE.width,
              height: PET_WINDOW_SIZE.height,
            },
            targetDisplay.workArea,
          )
        : defaultPetPosition(primaryWorkArea, PET_WINDOW_SIZE);

      const pet = new BrowserWindow({
        x: clampedPos.x,
        y: clampedPos.y,
        width: PET_WINDOW_SIZE.width,
        height: PET_WINDOW_SIZE.height,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: this.#alwaysOnTop,
        show: false,
        title: 'Reisa 桌面浮标',
        ...(icon.isEmpty() ? {} : { icon }),
        webPreferences: {
          preload: this.#options.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      applyWindowAlwaysOnTop(pet, this.#alwaysOnTop);
      pet.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      pet.webContents.on('will-navigate', (event) => event.preventDefault());
      pet.on('closed', () => {
        if (this.#petWindow === pet) this.#petWindow = null;
      });
      this.#options.loadView(pet, 'pet');
      this.#petWindow = pet;
    }

    if (!this.#popoverWindow || this.#popoverWindow.isDestroyed()) {
      const popover = new BrowserWindow({
        width: POPOVER_WINDOW_SIZE.width,
        height: POPOVER_WINDOW_SIZE.height,
        frame: false,
        transparent: true,
        backgroundColor: '#00000000',
        hasShadow: false,
        resizable: false,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        skipTaskbar: true,
        alwaysOnTop: this.#alwaysOnTop,
        show: false,
        title: 'Reisa 桌面浮窗',
        ...(icon.isEmpty() ? {} : { icon }),
        webPreferences: {
          preload: this.#options.preloadPath,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      applyWindowAlwaysOnTop(popover, this.#alwaysOnTop);
      popover.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      popover.webContents.on('will-navigate', (event) => event.preventDefault());
      popover.on('blur', () => {
        if (this.#pinned || !this.#popoverVisible || popover.isDestroyed()) return;
        const petBounds =
          this.#petWindow && !this.#petWindow.isDestroyed()
            ? this.#petWindow.getBounds()
            : undefined;
        const causedByPetClick =
          petBounds !== undefined && isPointInBounds(screen.getCursorScreenPoint(), petBounds);
        this.#blurHideState = { hiddenAt: Date.now(), causedByPetClick };
        popover.hide();
        this.#popoverVisible = false;
        this.#emitState();
      });
      popover.on('closed', () => {
        if (this.#popoverWindow === popover) {
          this.#popoverWindow = null;
          this.#popoverVisible = false;
        }
      });
      this.#options.loadView(popover, 'popover');
      this.#popoverWindow = popover;
    }
  }

  #repositionPopover(): void {
    if (
      !this.#petWindow ||
      this.#petWindow.isDestroyed() ||
      !this.#popoverWindow ||
      this.#popoverWindow.isDestroyed()
    ) {
      return;
    }
    const petBounds = this.#petWindow.getBounds();
    const display = screen.getDisplayNearestPoint({
      x: petBounds.x + Math.round(petBounds.width / 2),
      y: petBounds.y + Math.round(petBounds.height / 2),
    });
    const pos = computePopoverPosition(petBounds, POPOVER_WINDOW_SIZE, display.workArea);
    this.#popoverWindow.setBounds({
      x: pos.x,
      y: pos.y,
      width: POPOVER_WINDOW_SIZE.width,
      height: POPOVER_WINDOW_SIZE.height,
    });
  }

  #destroyWindows(): void {
    if (this.#popoverWindow && !this.#popoverWindow.isDestroyed()) {
      this.#popoverWindow.destroy();
    }
    this.#popoverWindow = null;
    if (this.#petWindow && !this.#petWindow.isDestroyed()) {
      this.#petWindow.destroy();
    }
    this.#petWindow = null;
  }

  #emitState(): void {
    const state = this.getState();
    this.#options.onStateChange?.(state);
    for (const window of BrowserWindow.getAllWindows()) {
      if (!window.isDestroyed()) {
        window.webContents.send('reisa/pet/state', state);
      }
    }
  }
}
