import { create } from 'zustand';
import { createCanvasState } from '@shared/canvas';
import type { CanvasAction, CanvasState } from '@shared/canvas';
import type { Unsubscribe } from '@shared/types';

type CanvasStore = {
  /** Mirror of the main-process canvas source of truth. */
  canvas: CanvasState;
  /** True once the first snapshot has arrived from main. */
  ready: boolean;
};

export const useCanvasStore = create<CanvasStore>()(() => ({
  canvas: createCanvasState(),
  ready: false,
}));

/** Send an action to the main-process source of truth. */
export const dispatchCanvas = (action: CanvasAction): void => {
  window.mosaic.canvas.dispatch(action);
};

/**
 * Connect this renderer's store to main: fetch the current snapshot, then keep
 * it in sync with every push. Returns an unsubscribe for the push listener.
 */
export const connectCanvasStore = (): Unsubscribe => {
  void window.mosaic.canvas.getState().then((canvas) => {
    useCanvasStore.setState({ canvas, ready: true });
  });
  return window.mosaic.canvas.onState((canvas) => {
    useCanvasStore.setState({ canvas, ready: true });
  });
};
