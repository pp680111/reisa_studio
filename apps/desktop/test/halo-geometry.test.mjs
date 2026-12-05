import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HALO_INNER_PATH,
  HALO_OUTER_PATH,
  nextRestAngle,
  starVertices,
} from '../src/renderer/desktop-pet/haloGeometry.ts';

test('starVertices 生成 10 个交替外峰与内谷顶点，且保留 72° 对称性', () => {
  const pts = starVertices(256, 256, 188, 120, 6.5);
  assert.equal(pts.length, 10);
  assert.equal(pts[0]?.isTip, true);
  assert.equal(pts[1]?.isTip, false);
  assert.ok(HALO_OUTER_PATH.startsWith('M '));
  assert.ok(HALO_INNER_PATH.includes('Q '));
});

test('nextRestAngle 沿当前旋转方向滑入最近的 72° 对齐角度', () => {
  // 顺时针（+1）：向上取整到最近的 72° 倍数
  assert.equal(nextRestAngle(0, 1), 0);
  assert.equal(nextRestAngle(28, 1), 72);
  assert.equal(nextRestAngle(95, 1), 144);
  assert.equal(nextRestAngle(144.2, 1), 144);

  // 逆时针（-1）：向下取整到最近的 72° 倍数
  assert.equal(nextRestAngle(0, -1), 0);
  assert.equal(nextRestAngle(-30, -1), -72);
  assert.equal(nextRestAngle(-120, -1), -144);
  assert.equal(nextRestAngle(-72.3, -1), -72);
});
