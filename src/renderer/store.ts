import { create } from 'zustand';
import { createScene } from '@shared/canvas';
import type { CanvasAction, CanvasNode, NodeId, NodeKind, Scene } from '@shared/canvas';
import type { Unsubscribe } from '@shared/types';

type CanvasStore = {
  /** Mirror of the main-process scene (canvas + displays + bezel). */
  scene: Scene;
  /** True once the first snapshot has arrived from main. */
  ready: boolean;
};

export const useCanvasStore = create<CanvasStore>()(() => ({
  scene: createScene(),
  ready: false,
}));

/** Send an action to the main-process source of truth. */
export const dispatchCanvas = (action: CanvasAction): void => {
  window.mosaic.canvas.dispatch(action);
};

/**
 * Select THIS node from the mirrored scene, narrowed to its `kind` variant (or
 * `undefined` if it's absent or a different kind). A narrow selector, so a pane
 * re-renders only when ITS node changes — not on every camera frame — and the
 * caller gets the variant type with no `as`-cast. Replaces the duplicated
 * `useCanvasStore((s) => …) as CanvasNode` lookup in FilesPane/EditorPane.
 */
export const useNodeOfKind = <K extends NodeKind>(
  id: NodeId,
  kind: K,
): Extract<CanvasNode, { kind: K }> | undefined =>
  useCanvasStore((s) => {
    const node = s.scene.canvas.nodes[id];
    return node?.kind === kind ? (node as Extract<CanvasNode, { kind: K }>) : undefined;
  });

/**
 * Connect this renderer's store to main: fetch the current scene, then keep it
 * in sync with every push. Returns an unsubscribe for the push listener.
 */
export const connectCanvasStore = (): Unsubscribe => {
  // The initial fetch must lose to any push that already arrived: getState is an
  // async round-trip and could resolve after a newer broadcast, clobbering it.
  let pushed = false;
  void window.mosaic.canvas.getState().then((scene) => {
    if (!pushed) useCanvasStore.setState({ scene, ready: true });
  });
  return window.mosaic.canvas.onState((scene) => {
    pushed = true;
    useCanvasStore.setState({ scene, ready: true });
  });
};
