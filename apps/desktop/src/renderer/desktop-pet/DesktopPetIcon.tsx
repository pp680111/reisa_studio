import { useEffect, useMemo, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { getBridge, type ReisaDesktopPetState } from '../bridge';
import { HALO_INNER_PATH, HALO_OUTER_PATH, nextRestAngle } from './haloGeometry';
import { useSyncedTheme } from './themeSync';
import './desktop-pet.css';

const DRAG_THRESHOLD_PX = 4;
const CLICK_DELAY_MS = 210;
const OUTER_SPEED_DEG_PER_SEC = 54;
const INNER_SPEED_DEG_PER_SEC = -78;

function HaloStarLayer({
  svgRef,
  className,
  gradSuffix,
  path,
  rimWidth,
  fillWidth,
  lineJoin,
  hitFill = false,
}: {
  svgRef: RefObject<SVGSVGElement | null>;
  className: string;
  gradSuffix: string;
  path: string;
  rimWidth: number;
  fillWidth: number;
  lineJoin: 'miter' | 'round';
  hitFill?: boolean;
}) {
  const gradId = `haloGrad-${gradSuffix}`;
  const rimId = `rimGrad-${gradSuffix}`;
  return (
    <svg ref={svgRef} className={`pet-halo-layer ${className}`} viewBox="0 0 512 512">
      <defs>
        <linearGradient id={gradId} x1="18%" y1="8%" x2="82%" y2="92%">
          <stop offset="0%" stopColor="#FCEEFD" />
          <stop offset="55%" stopColor="#F7DDF7" />
          <stop offset="100%" stopColor="#EFC9F3" />
        </linearGradient>
        <linearGradient id={rimId} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#9A78C4" stopOpacity="0.62" />
          <stop offset="100%" stopColor="#6F519F" stopOpacity="0.72" />
        </linearGradient>
      </defs>
      {/* 极微透明命中底衬，保证星环中空区域也可稳定悬停/点击，避免透明像素穿透 */}
      <path
        d={path}
        fill={hitFill ? '#FFFFFF' : 'none'}
        fillOpacity={hitFill ? 0.005 : undefined}
        stroke={`url(#${rimId})`}
        strokeWidth={rimWidth}
        strokeLinejoin={lineJoin}
        strokeMiterlimit={lineJoin === 'miter' ? 10 : undefined}
      />
      <path
        d={path}
        fill="none"
        stroke={`url(#${gradId})`}
        strokeWidth={fillWidth}
        strokeLinejoin={lineJoin}
        strokeMiterlimit={lineJoin === 'miter' ? 10 : undefined}
      />
    </svg>
  );
}

export function DesktopPetIcon() {
  useSyncedTheme('pet');
  const bridge = useMemo(() => getBridge(), []);
  const [petState, setPetState] = useState<ReisaDesktopPetState>({
    enabled: true,
    popoverVisible: false,
    pinned: false,
    alwaysOnTop: true,
    badge: null,
  });

  const outerLayerRef = useRef<SVGSVGElement | null>(null);
  const innerLayerRef = useRef<SVGSVGElement | null>(null);
  const hoveredRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const angleRef = useRef({ outer: 0, inner: 0 });
  const settleRef = useRef<{
    startTime: number;
    outerFrom: number;
    outerTo: number;
    outerDuration: number;
    innerFrom: number;
    innerTo: number;
    innerDuration: number;
  } | null>(null);

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    dragging: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const clickTimerRef = useRef<number | null>(null);

  const applyAngles = (outerDeg: number, innerDeg: number) => {
    if (outerLayerRef.current) {
      outerLayerRef.current.style.transform = `rotate(${outerDeg.toFixed(2)}deg)`;
    }
    if (innerLayerRef.current) {
      innerLayerRef.current.style.transform = `rotate(${innerDeg.toFixed(2)}deg)`;
    }
  };

  const stopAnimation = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const startSpinLoop = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    stopAnimation();
    settleRef.current = null;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dtSec = Math.min((now - lastTime) / 1000, 0.05);
      lastTime = now;

      if (hoveredRef.current) {
        angleRef.current.outer = (angleRef.current.outer + OUTER_SPEED_DEG_PER_SEC * dtSec) % 720;
        angleRef.current.inner = (angleRef.current.inner + INNER_SPEED_DEG_PER_SEC * dtSec) % 720;
        applyAngles(angleRef.current.outer, angleRef.current.inner);
        rafRef.current = window.requestAnimationFrame(tick);
        return;
      }

      const settle = settleRef.current;
      if (!settle) {
        rafRef.current = null;
        return;
      }

      const elapsed = now - settle.startTime;
      const tOuter = Math.min(1, elapsed / settle.outerDuration);
      const tInner = Math.min(1, elapsed / settle.innerDuration);
      const easeOuter = 1 - (1 - tOuter) ** 3;
      const easeInner = 1 - (1 - tInner) ** 3;

      angleRef.current.outer = settle.outerFrom + (settle.outerTo - settle.outerFrom) * easeOuter;
      angleRef.current.inner = settle.innerFrom + (settle.innerTo - settle.innerFrom) * easeInner;
      applyAngles(angleRef.current.outer, angleRef.current.inner);

      if (tOuter >= 1 && tInner >= 1) {
        angleRef.current = { outer: 0, inner: 0 };
        settleRef.current = null;
        applyAngles(0, 0);
        rafRef.current = null;
        return;
      }

      rafRef.current = window.requestAnimationFrame(tick);
    };

    rafRef.current = window.requestAnimationFrame(tick);
  };

  const handleHoverEnter = () => {
    if (hoveredRef.current) return;
    hoveredRef.current = true;
    startSpinLoop();
  };

  const handleHoverLeave = () => {
    if (!hoveredRef.current) return;
    hoveredRef.current = false;
    const outerFrom = angleRef.current.outer;
    const innerFrom = angleRef.current.inner;
    const outerTo = nextRestAngle(outerFrom, 1);
    const innerTo = nextRestAngle(innerFrom, -1);
    settleRef.current = {
      startTime: performance.now(),
      outerFrom,
      outerTo,
      outerDuration: Math.max(160, Math.min(460, Math.abs(outerTo - outerFrom) * 7)),
      innerFrom,
      innerTo,
      innerDuration: Math.max(160, Math.min(460, Math.abs(innerTo - innerFrom) * 5.5)),
    };
    if (rafRef.current === null) {
      startSpinLoop();
    }
  };

  useEffect(() => {
    if (!bridge) return;
    let active = true;
    void bridge.desktopPet.getState().then((state) => {
      if (active) setPetState(state);
    });
    const unsubscribe = bridge.desktopPet.onState((state) => {
      setPetState(state);
    });
    return () => {
      active = false;
      unsubscribe();
      stopAnimation();
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
      }
    };
  }, [bridge]);

  const handlePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    if (!session.dragging) {
      const distance = Math.hypot(event.clientX - session.startX, event.clientY - session.startY);
      if (distance <= DRAG_THRESHOLD_PX) return;
      session.dragging = true;
      suppressClickRef.current = true;
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      void bridge?.desktopPet.beginDrag();
    }
    void bridge?.desktopPet.dragMove();
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>) => {
    const session = dragRef.current;
    if (!session || session.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (session.dragging) {
      void bridge?.desktopPet.endDrag();
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  const handleClick = () => {
    if (suppressClickRef.current) return;
    if (petState.popoverVisible) {
      if (clickTimerRef.current !== null) {
        window.clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
      void bridge?.desktopPet.togglePopover(false);
      return;
    }
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = window.setTimeout(() => {
      clickTimerRef.current = null;
      void bridge?.desktopPet.togglePopover(true);
    }, CLICK_DELAY_MS);
  };

  const handleDoubleClick = () => {
    if (suppressClickRef.current) return;
    if (clickTimerRef.current !== null) {
      window.clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    void bridge?.desktopPet.openMainApp();
  };

  return (
    <div className="pet-stage">
      <button
        type="button"
        className={`pet-avatar${petState.popoverVisible ? ' open' : ''}`}
        aria-label="Reisa 桌面浮标（单击展开浮窗，双击打开主窗口）"
        title="单击展开浮窗 · 双击打开主窗口 · 拖动移动 · 右键菜单"
        onPointerEnter={handleHoverEnter}
        onPointerLeave={() => {
          if (!dragRef.current?.dragging) handleHoverLeave();
        }}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={handleClick}
        onDoubleClick={handleDoubleClick}
        onContextMenu={(event) => {
          event.preventDefault();
          void bridge?.desktopPet.showContextMenu();
        }}
      >
        <span className="pet-halo-wrap" aria-hidden="true">
          <HaloStarLayer
            svgRef={outerLayerRef}
            className="pet-halo-outer"
            gradSuffix="outer"
            path={HALO_OUTER_PATH}
            rimWidth={34}
            fillWidth={26.5}
            lineJoin="miter"
            hitFill
          />
          <HaloStarLayer
            svgRef={innerLayerRef}
            className="pet-halo-inner"
            gradSuffix="inner"
            path={HALO_INNER_PATH}
            rimWidth={27}
            fillWidth={20}
            lineJoin="round"
          />
        </span>
      </button>
    </div>
  );
}
