import {
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  useMemo,
  useRef,
} from 'react';
import { DEFAULT_CAMERA, viewForDisplay, type CanvasNode } from '@shared/canvas';
import { screenToWorldPoint, worldContainerTransform } from '@shared/geometry';
import { dispatchCanvas, useCanvasStore } from '../store';
import { useCamera } from './useCamera';
import { TerminalPane } from '../terminal/TerminalPane';

const NODE_W = 800;
const NODE_H = 480;
const HEADER_H = 26;

/**
 * The infinite-canvas view for one window. Renders the world container at the
 * shared camera plus this monitor's physical offset, so monitors on one canvas
 * show contiguous regions across the bezel (T3.5 spanning). Every node of the
 * canvas is rendered in every window; the owner window runs the live PTY, the
 * rest mirror its output. Drag a node's header to move it (across the seam);
 * double-click empty canvas to spawn a terminal.
 */
export const CanvasView = ({ displayId }: { displayId: string }) => {
  const scene = useCanvasStore((s) => s.scene);
  const containerRef = useRef<HTMLDivElement>(null);

  const view = useMemo(() => viewForDisplay(scene, displayId), [scene, displayId]);
  const canvasId = view?.canvasId;
  const camera = view?.camera ?? DEFAULT_CAMERA;
  const physicalOffset = view?.physicalOffset ?? { x: 0, y: 0 };
  const nodes = view?.nodes ?? [];

  useCamera(containerRef, canvasId, camera);

  const onDoubleClick = (e: ReactMouseEvent): void => {
    if (e.target !== e.currentTarget || !canvasId || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const world = screenToWorldPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, camera, physicalOffset);
    const id = crypto.randomUUID();
    dispatchCanvas({
      type: 'addNode',
      node: { id, canvasId, ownerDisplayId: displayId, x: world.x, y: world.y, width: NODE_W, height: NODE_H, ptyId: id },
    });
  };

  const startDrag = (e: ReactPointerEvent, node: CanvasNode): void => {
    e.stopPropagation();
    const startPointer = { x: e.clientX, y: e.clientY };
    const startPos = { x: node.x, y: node.y };
    const { zoom } = camera;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);

    const move = (ev: PointerEvent): void => {
      dispatchCanvas({
        type: 'moveNode',
        id: node.id,
        x: startPos.x + (ev.clientX - startPointer.x) / zoom,
        y: startPos.y + (ev.clientY - startPointer.y) / zoom,
      });
    };
    const up = (ev: PointerEvent): void => {
      el.releasePointerCapture(ev.pointerId);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const t = worldContainerTransform(camera, physicalOffset);
  const viewport: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    background: '#0b0d12',
    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
    backgroundSize: `${24 * camera.zoom}px ${24 * camera.zoom}px`,
    backgroundPosition: `${-(camera.panX + physicalOffset.x) * camera.zoom}px ${-(camera.panY + physicalOffset.y) * camera.zoom}px`,
    cursor: 'grab',
  };

  return (
    <div ref={containerRef} style={viewport} onDoubleClick={onDoubleClick}>
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          transformOrigin: '0 0',
          transform: `translate(${t.translateX}px, ${t.translateY}px) scale(${t.scale})`,
        }}
      >
        {nodes.map((n) => {
          const owned = n.ownerDisplayId === displayId;
          return (
            <div key={n.id} data-node-id={n.id} style={{ ...nodeStyle, left: n.x, top: n.y, width: n.width, height: n.height }}>
              <div style={headerStyle} onPointerDown={(e) => startDrag(e, n)}>
                <span style={headerLabel}>
                  {owned ? '●' : '○'} {n.id.slice(0, 8)}
                </span>
              </div>
              <div style={{ position: 'absolute', top: HEADER_H, left: 0, right: 0, bottom: 0 }}>
                <TerminalPane id={n.id} owned={owned} />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const nodeStyle: CSSProperties = {
  position: 'absolute',
  borderRadius: 8,
  overflow: 'hidden',
  background: '#0b0d12',
  boxShadow: '0 8px 30px rgba(0, 0, 0, 0.5)',
  border: '1px solid rgba(255, 255, 255, 0.08)',
};

const headerStyle: CSSProperties = {
  position: 'absolute',
  top: 0,
  left: 0,
  right: 0,
  height: HEADER_H,
  display: 'flex',
  alignItems: 'center',
  padding: '0 10px',
  background: '#11141c',
  cursor: 'grab',
  userSelect: 'none',
};

const headerLabel: CSSProperties = {
  fontSize: 11,
  fontFamily: 'system-ui, -apple-system, "Segoe UI", sans-serif',
  color: '#e6e9ef',
  opacity: 0.65,
};
