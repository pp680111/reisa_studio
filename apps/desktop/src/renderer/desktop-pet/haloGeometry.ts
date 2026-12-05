/**
 * 桌面浮标星环（宇沢玲纱光环）的纯矢量几何与 5 重对称归位计算。
 * 外星与内星各自具备 72° 旋转对称性，悬停离开时可顺势滑入最近的 72° 对齐角，避免突兀回弹。
 */

export interface HaloPoint {
  readonly x: number;
  readonly y: number;
  readonly isTip: boolean;
}

const SYMMETRY_STEP_DEG = 72;

export function starVertices(
  cx: number,
  cy: number,
  rOuter: number,
  rInner: number,
  offsetDeg: number,
): HaloPoint[] {
  const pts: HaloPoint[] = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const deg = offsetDeg + i * 36;
    const rad = (deg * Math.PI) / 180;
    pts.push({
      x: cx + Math.sin(rad) * r,
      y: cy - Math.cos(rad) * r,
      isTip: i % 2 === 0,
    });
  }
  return pts;
}

export function polygonPath(pts: readonly HaloPoint[]): string {
  return (
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ') + ' Z'
  );
}

export function roundedPolygonPath(
  pts: readonly HaloPoint[],
  tipRadius: number,
  valleyRadius: number,
): string {
  const n = pts.length;
  const segments: {
    ax: number;
    ay: number;
    cx: number;
    cy: number;
    bx: number;
    by: number;
  }[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n]!;
    const curr = pts[i]!;
    const next = pts[(i + 1) % n]!;
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const r = curr.isTip ? tipRadius : valleyRadius;
    const d1 = Math.min(r, len1 * 0.45);
    const d2 = Math.min(r, len2 * 0.45);
    segments.push({
      ax: curr.x + (v1x / len1) * d1,
      ay: curr.y + (v1y / len1) * d1,
      cx: curr.x,
      cy: curr.y,
      bx: curr.x + (v2x / len2) * d2,
      by: curr.y + (v2y / len2) * d2,
    });
  }
  let d = `M ${segments[0]!.ax.toFixed(2)},${segments[0]!.ay.toFixed(2)} `;
  for (let i = 0; i < n; i++) {
    const seg = segments[i]!;
    const next = segments[(i + 1) % n]!;
    d += `Q ${seg.cx.toFixed(2)},${seg.cy.toFixed(2)} ${seg.bx.toFixed(2)},${seg.by.toFixed(2)} `;
    d += `L ${next.ax.toFixed(2)},${next.ay.toFixed(2)} `;
  }
  return d + 'Z';
}

export const HALO_OUTER_PATH = polygonPath(starVertices(256, 256, 188, 120, 6.5));
export const HALO_INNER_PATH = roundedPolygonPath(starVertices(256, 256, 85, 53, 6.5 + 36), 8, 13);

/**
 * 计算悬停结束后顺当前旋转方向滑入的最近 72° 对齐角度，
 * 使五角星保持视觉零跳变停稳。
 */
export function nextRestAngle(currentDeg: number, direction: 1 | -1): number {
  const remainder = ((currentDeg % SYMMETRY_STEP_DEG) + SYMMETRY_STEP_DEG) % SYMMETRY_STEP_DEG;
  if (remainder < 0.5 || remainder > SYMMETRY_STEP_DEG - 0.5) {
    return Math.round(currentDeg / SYMMETRY_STEP_DEG) * SYMMETRY_STEP_DEG;
  }
  return direction === 1
    ? Math.ceil(currentDeg / SYMMETRY_STEP_DEG) * SYMMETRY_STEP_DEG
    : Math.floor(currentDeg / SYMMETRY_STEP_DEG) * SYMMETRY_STEP_DEG;
}
