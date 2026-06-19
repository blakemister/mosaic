import { useEffect, useMemo, useRef } from 'react';
import type { PtyExit } from '@shared/types';

type PtyHandlers = {
  onData: (data: string) => void;
  onExit: (msg: PtyExit) => void;
};

export type PtyControls = {
  spawn: (cols: number, rows: number) => Promise<void>;
  input: (data: string) => void;
  resize: (cols: number, rows: number) => void;
  kill: () => void;
};

/**
 * Bridges a pane to its main-process PTY: subscribes to this id's data/exit
 * events for the component's lifetime and returns imperative controls. Handlers
 * are read through a ref so changing them never re-subscribes.
 */
export const usePty = (id: string, handlers: PtyHandlers): PtyControls => {
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  useEffect(() => {
    const offData = window.mosaic.pty.onData((msg) => {
      if (msg.id === id) handlersRef.current.onData(msg.data);
    });
    const offExit = window.mosaic.pty.onExit((msg) => {
      if (msg.id === id) handlersRef.current.onExit(msg);
    });
    return () => {
      offData();
      offExit();
    };
  }, [id]);

  return useMemo<PtyControls>(
    () => ({
      spawn: (cols, rows) => window.mosaic.pty.spawn({ id, cols, rows }),
      input: (data) => window.mosaic.pty.input({ id, data }),
      resize: (cols, rows) => window.mosaic.pty.resize({ id, cols, rows }),
      kill: () => window.mosaic.pty.kill({ id }),
    }),
    [id],
  );
};
