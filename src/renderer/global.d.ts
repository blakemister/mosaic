import type { MosaicApi } from '@shared/types';
import type { CanvasState } from '@shared/canvas';

declare global {
  interface Window {
    mosaic: MosaicApi;
    /** Read-only E2E seam: node id → serialized terminal buffer (see TerminalPane). */
    __terminals?: Record<string, () => string>;
    /** Read-only E2E seam: the mirrored canvas state (see store/main.tsx). */
    __canvasState?: () => CanvasState;
  }
}
