/**
 * 桌面浮标（桌宠）与弹出浮窗的纯几何计算与防竞态辅助函数。
 * 保持零 Electron 运行时依赖，便于在 Node 单元测试中覆盖边界翻转、多屏夹紧与失焦竞态。
 */

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Point, Size {}

export const PET_WINDOW_SIZE: Size = { width: 116, height: 116 };
export const POPOVER_WINDOW_SIZE: Size = { width: 384, height: 484 };

export function clampBoundsToWorkArea(bounds: Rect, workArea: Rect): Point {
  const maxX = Math.max(workArea.x, workArea.x + workArea.width - bounds.width);
  const maxY = Math.max(workArea.y, workArea.y + workArea.height - bounds.height);
  return {
    x: Math.round(Math.min(Math.max(bounds.x, workArea.x), maxX)),
    y: Math.round(Math.min(Math.max(bounds.y, workArea.y), maxY)),
  };
}

export function defaultPetPosition(
  workArea: Rect,
  petSize: Size = PET_WINDOW_SIZE,
  margin = 28,
): Point {
  return clampBoundsToWorkArea(
    {
      x: workArea.x + workArea.width - petSize.width - margin,
      y: workArea.y + workArea.height - petSize.height - margin,
      width: petSize.width,
      height: petSize.height,
    },
    workArea,
  );
}

/**
 * 计算弹出浮窗锚定在桌面浮标旁的位置：
 * - 水平方向：浮标偏右半屏时右对齐，偏左半屏时左对齐，再夹紧到工作区；
 * - 垂直方向：优先向上展开（常见桌面右下角场景），上方空间不足时向下翻转，均不足时改为左右侧展开并夹紧。
 */
export function computePopoverPosition(
  petBounds: Rect,
  popoverSize: Size,
  workArea: Rect,
  gap = 8,
): Point {
  const petCenterX = petBounds.x + petBounds.width / 2;
  const workCenterX = workArea.x + workArea.width / 2;
  const preferRightAlign = petCenterX >= workCenterX;

  let x = preferRightAlign ? petBounds.x + petBounds.width - popoverSize.width : petBounds.x;
  let y: number;

  const aboveY = petBounds.y - popoverSize.height - gap;
  const belowY = petBounds.y + petBounds.height + gap;

  if (aboveY >= workArea.y) {
    y = aboveY;
  } else if (belowY + popoverSize.height <= workArea.y + workArea.height) {
    y = belowY;
  } else {
    // 垂直高度受限：尽量贴近浮标左右两侧展开
    const leftX = petBounds.x - popoverSize.width - gap;
    const rightX = petBounds.x + petBounds.width + gap;
    if (leftX >= workArea.x) {
      x = leftX;
    } else if (rightX + popoverSize.width <= workArea.x + workArea.width) {
      x = rightX;
    }
    y = petBounds.y + petBounds.height - popoverSize.height;
  }

  return clampBoundsToWorkArea(
    {
      x,
      y,
      width: popoverSize.width,
      height: popoverSize.height,
    },
    workArea,
  );
}

export function isPointInBounds(point: Point, bounds: Rect): boolean {
  return (
    point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
  );
}

/**
 * 防止「浮窗展开期间点击桌宠图标」引发的失焦竞态：
 * 图标被点击时 popover 会先于图标 click 触发 blur 并自动隐藏；
 * 若在极短时间窗口内收到来自点击图标的 toggle，应抑制再次弹起。
 */
export function shouldSuppressBlurReopen(
  state: { readonly hiddenAt: number; readonly causedByPetClick: boolean },
  now: number,
  windowMs = 350,
): boolean {
  return state.causedByPetClick && state.hiddenAt > 0 && now - state.hiddenAt <= windowMs;
}
