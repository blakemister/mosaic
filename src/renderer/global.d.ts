import type { MosaicApi } from '@shared/types';

declare global {
  interface Window {
    mosaic: MosaicApi;
    /** Read-only E2E seam: serialized terminal buffer (see TerminalPane). */
    __readTerminal?: () => string;
  }
}
