import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampBoundsToWorkArea,
  computePopoverPosition,
  defaultPetPosition,
  isPointInBounds,
  PET_WINDOW_SIZE,
  POPOVER_WINDOW_SIZE,
  shouldSuppressBlurReopen,
} from '../src/main/desktop-pet-geometry.ts';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };

test('defaultPetPosition 默认落在工作区右下角并留出边距', () => {
  const pos = defaultPetPosition(WORK_AREA, PET_WINDOW_SIZE, 28);
  assert.deepEqual(pos, {
    x: 1920 - PET_WINDOW_SIZE.width - 28,
    y: 1040 - PET_WINDOW_SIZE.height - 28,
  });
});

test('clampBoundsToWorkArea 将越界窗口夹紧到当前显示器工作区', () => {
  assert.deepEqual(clampBoundsToWorkArea({ x: -50, y: 1200, width: 76, height: 76 }, WORK_AREA), {
    x: 0,
    y: 1040 - 76,
  });
  assert.deepEqual(
    clampBoundsToWorkArea(
      { x: 2000, y: -10, width: 76, height: 76 },
      { x: 100, y: 40, width: 800, height: 600 },
    ),
    { x: 100 + 800 - 76, y: 40 },
  );
});

test('computePopoverPosition：右下角浮标优先向上且右对齐展开', () => {
  const petBounds = { x: 1816, y: 936, width: 76, height: 76 };
  const pos = computePopoverPosition(petBounds, POPOVER_WINDOW_SIZE, WORK_AREA, 8);
  assert.deepEqual(pos, {
    x: 1816 + 76 - 384,
    y: 936 - 484 - 8,
  });
});

test('computePopoverPosition：靠顶部时自动向下翻转，靠左半屏时左对齐', () => {
  const petBounds = { x: 30, y: 20, width: 76, height: 76 };
  const pos = computePopoverPosition(petBounds, POPOVER_WINDOW_SIZE, WORK_AREA, 8);
  assert.deepEqual(pos, {
    x: 30,
    y: 20 + 76 + 8,
  });
});

test('computePopoverPosition：矮屏上下均不足时贴靠侧边并夹紧工作区', () => {
  const shortWorkArea = { x: 0, y: 0, width: 1280, height: 500 };
  const petBounds = { x: 1180, y: 200, width: 76, height: 76 };
  const pos = computePopoverPosition(petBounds, POPOVER_WINDOW_SIZE, shortWorkArea, 8);
  assert.equal(pos.x, 1180 - 384 - 8);
  assert.ok(pos.y >= 0 && pos.y + POPOVER_WINDOW_SIZE.height <= 500);
});

test('isPointInBounds 与 shouldSuppressBlurReopen 正确判断点击浮标引起的失焦', () => {
  const petBounds = { x: 1800, y: 900, width: 76, height: 76 };
  assert.equal(isPointInBounds({ x: 1820, y: 920 }, petBounds), true);
  assert.equal(isPointInBounds({ x: 1700, y: 920 }, petBounds), false);

  assert.equal(
    shouldSuppressBlurReopen({ hiddenAt: 1000, causedByPetClick: true }, 1180, 350),
    true,
  );
  assert.equal(
    shouldSuppressBlurReopen({ hiddenAt: 1000, causedByPetClick: true }, 1500, 350),
    false,
  );
  assert.equal(
    shouldSuppressBlurReopen({ hiddenAt: 1000, causedByPetClick: false }, 1100, 350),
    false,
  );
});
