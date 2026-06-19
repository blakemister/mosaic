/**
 * The canvas domain — pure, Electron-free, the source-of-truth shape and its
 * reducer. The main process holds one {@link CanvasState} and applies
 * {@link CanvasAction}s; every renderer mirrors it over IPC. Kept dependency-free
 * (only geometry's {@link Camera}) so the reducer is exhaustively unit-tested.
 */
import type { Camera } from './geometry';

export type CanvasId = string;
export type NodeId = string;

/** A terminal node living at world coordinates on a canvas. */
export type CanvasNode = {
  id: NodeId;
  canvasId: CanvasId;
  /** World-space top-left. */
  x: number;
  y: number;
  /** World-space size. */
  width: number;
  height: number;
  /** The PTY backing this terminal (the pane's id). */
  ptyId: string;
  /** The display whose window spawns/owns this node's PTY (others mirror it). */
  ownerDisplayId: string;
};

/** The whole canvas world: monitor→canvas assignments, per-canvas cameras, nodes. */
export type CanvasState = {
  /** display id → canvas id. */
  assignments: Record<string, CanvasId>;
  /** canvas id → its shared pan/zoom camera. */
  cameras: Record<CanvasId, Camera>;
  /** node id → node. */
  nodes: Record<NodeId, CanvasNode>;
};

/** A fresh camera centred with no pan and unit zoom. */
export const DEFAULT_CAMERA: Camera = { panX: 0, panY: 0, zoom: 1 };

/** An empty canvas world. */
export const createCanvasState = (): CanvasState => ({
  assignments: {},
  cameras: {},
  nodes: {},
});

/** Actions the renderer dispatches to mutate the source-of-truth. */
export type CanvasAction =
  | { type: 'assignMonitor'; displayId: string; canvasId: CanvasId }
  | { type: 'setCamera'; canvasId: CanvasId; camera: Camera }
  | { type: 'addNode'; node: CanvasNode }
  | { type: 'moveNode'; id: NodeId; x: number; y: number }
  | { type: 'removeNode'; id: NodeId };

/**
 * Pure reducer: apply one action and return a NEW state, never mutating the
 * input. A no-op action (e.g. moving a node that's gone) returns the SAME
 * reference so callers can cheaply skip a broadcast.
 */
export const applyCanvasAction = (state: CanvasState, action: CanvasAction): CanvasState => {
  switch (action.type) {
    case 'assignMonitor': {
      const assignments = { ...state.assignments, [action.displayId]: action.canvasId };
      // A monitor's canvas always has a camera; create one on first assignment.
      const cameras = state.cameras[action.canvasId]
        ? state.cameras
        : { ...state.cameras, [action.canvasId]: DEFAULT_CAMERA };
      return { ...state, assignments, cameras };
    }
    case 'setCamera':
      return { ...state, cameras: { ...state.cameras, [action.canvasId]: action.camera } };
    case 'addNode':
      return { ...state, nodes: { ...state.nodes, [action.node.id]: action.node } };
    case 'moveNode': {
      const node = state.nodes[action.id];
      if (!node) return state;
      return { ...state, nodes: { ...state.nodes, [action.id]: { ...node, x: action.x, y: action.y } } };
    }
    case 'removeNode': {
      if (!state.nodes[action.id]) return state;
      const nodes = { ...state.nodes };
      delete nodes[action.id];
      return { ...state, nodes };
    }
  }
};
