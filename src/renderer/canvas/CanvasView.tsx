import { type CSSProperties, type MouseEvent, useMemo, useRef } from 'react';
import { DEFAULT_CAMERA } from '@shared/canvas';
import { screenToWorldPoint, worldContainerTransform } from '@shared/geometry';
import { dispatchCanvas, useCanvasStore } from '../store';
import { useCamera } from './useCamera';
import { TerminalPane } from '../terminal/TerminalPane';

const NODE_W = 800;
const NODE_H = 480;

/**
 * The infinite-canvas view for one window. Renders the world container at the
 * shared camera (pan/zoom), with terminal nodes positioned at world coordinates.
 *
 * T3.3 renders only this window's OWN nodes (one terminal per window); rendering
 * every node of a canvas across all its windows — contiguous across the bezel —
 * is T3.5. Double-click empty canvas spawns a terminal at that world point.
 */
export const CanvasView = ({ displayId }: { displayId: string }) => {
  const canvas = useCanvasStore((s) => s.canvas);
  const containerRef = useRef<HTMLDivElement>(null);

  const canvasId = canvas.assignments[displayId];
  const camera = (canvasId ? canvas.cameras[canvasId] : undefined) ?? DEFAULT_CAMERA;

  const nodes = useMemo(
    () =>
      Object.values(canvas.nodes).filter(
        (n) => n.canvasId === canvasId && n.ownerDisplayId === displayId,
      ),
    [canvas.nodes, canvasId, displayId],
  );

  useCamera(containerRef, canvasId, camera);

  const onDoubleClick = (e: MouseEvent): void => {
    if (e.target !== e.currentTarget || !canvasId || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const world = screenToWorldPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top }, camera);
    const id = crypto.randomUUID();
    dispatchCanvas({
      type: 'addNode',
      node: {
        id,
        canvasId,
        ownerDisplayId: displayId,
        x: world.x,
        y: world.y,
        width: NODE_W,
        height: NODE_H,
        ptyId: id,
      },
    });
  };

  const t = worldContainerTransform(camera);
  const viewport: CSSProperties = {
    position: 'relative',
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    background: '#0b0d12',
    backgroundImage: 'radial-gradient(rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
    backgroundSize: `${24 * camera.zoom}px ${24 * camera.zoom}px`,
    backgroundPosition: `${-camera.panX * camera.zoom}px ${-camera.panY * camera.zoom}px`,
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
        {nodes.map((n) => (
          <div key={n.id} style={{ ...nodeStyle, left: n.x, top: n.y, width: n.width, height: n.height }}>
            <TerminalPane id={n.id} />
          </div>
        ))}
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
