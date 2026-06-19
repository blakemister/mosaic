import { create } from 'zustand';
import { createScene } from '@shared/canvas';
import type { CanvasAction, Scene } from '@shared/canvas';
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
