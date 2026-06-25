import { describe, it, expect, vi } from 'vitest';
import { createMosaicApi, type IpcTransport } from '../../src/preload/api';
import { BrowserChannel, CanvasChannel, FilesChannel, IpcChannel, PtyChannel } from '../../src/shared/types';

const mockTransport = () => {
  const listeners = new Map<string, (...args: unknown[]) => void>();
  const transport: IpcTransport = {
    invoke: vi.fn().mockResolvedValue('pong'),
    send: vi.fn(),
    on: vi.fn((channel, listener) => {
      listeners.set(channel, listener);
      return () => listeners.delete(channel);
    }),
  };
  return { transport, listeners };
};

describe('createMosaicApi', () => {
  it('routes ping() to the ping channel and returns the reply', async () => {
    const { transport } = mockTransport();
    const api = createMosaicApi(transport);

    const reply = await api.ping();

    expect(transport.invoke).toHaveBeenCalledWith(IpcChannel.Ping);
    expect(reply).toBe('pong');
  });

  it('maps each pty command to its channel', () => {
    const { transport } = mockTransport();
    const api = createMosaicApi(transport);

    void api.pty.spawn({ id: 'a', cols: 80, rows: 24 });
    api.pty.input({ id: 'a', data: 'ls\r' });
    api.pty.resize({ id: 'a', cols: 100, rows: 30 });

    expect(transport.invoke).toHaveBeenCalledWith(PtyChannel.Spawn, { id: 'a', cols: 80, rows: 24 });
    expect(transport.send).toHaveBeenCalledWith(PtyChannel.Input, { id: 'a', data: 'ls\r' });
    expect(transport.send).toHaveBeenCalledWith(PtyChannel.Resize, { id: 'a', cols: 100, rows: 30 });
  });

  it('delivers pty data/exit events to subscribers and unsubscribes', () => {
    const { transport, listeners } = mockTransport();
    const api = createMosaicApi(transport);

    const data = vi.fn();
    const unsub = api.pty.onData(data);
    listeners.get(PtyChannel.Data)?.({ id: 'a', data: 'hello' });
    expect(data).toHaveBeenCalledWith({ id: 'a', data: 'hello' });

    unsub();
    expect(listeners.has(PtyChannel.Data)).toBe(false);
  });

  it('maps canvas commands (dispatch / setEntered / setLocked / setDrag) to their channels', () => {
    const { transport } = mockTransport();
    const api = createMosaicApi(transport);

    api.canvas.dispatch({ type: 'moveNode', id: 'n', x: 1, y: 2 });
    api.canvas.setEntered(true);
    api.canvas.setLocked(true);
    api.canvas.setLocked(false);
    const drag = { nodeId: 'n', grabDX: 12, grabDY: 8 };
    api.canvas.setDrag(drag);
    api.canvas.setDrag(null);

    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.Action, { type: 'moveNode', id: 'n', x: 1, y: 2 });
    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.SetEntered, true);
    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.SetLocked, true); // AC4
    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.SetLocked, false);
    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.SetDrag, drag);
    expect(transport.send).toHaveBeenCalledWith(CanvasChannel.SetDrag, null);
  });

  it('routes files.readDir / readFile / write through INVOKE (request/response, not send)', () => {
    const { transport } = mockTransport();
    const api = createMosaicApi(transport);

    void api.files.readDir({ id: 'f1', path: '' });
    void api.files.readFile({ id: 'f1', path: '/home/me/notes.txt' });
    void api.files.write({ id: 'f1', path: '/home/me/notes.txt', content: 'saved' });

    expect(transport.invoke).toHaveBeenCalledWith(FilesChannel.ReadDir, { id: 'f1', path: '' });
    expect(transport.invoke).toHaveBeenCalledWith(FilesChannel.ReadFile, { id: 'f1', path: '/home/me/notes.txt' });
    expect(transport.invoke).toHaveBeenCalledWith(FilesChannel.WriteFile, {
      id: 'f1',
      path: '/home/me/notes.txt',
      content: 'saved',
    });
    // INVOKE, never send — a files read/write is a round-trip whose reject surfaces in the pane.
    expect(transport.send).not.toHaveBeenCalledWith(FilesChannel.ReadDir, expect.anything());
    expect(transport.send).not.toHaveBeenCalledWith(FilesChannel.WriteFile, expect.anything());
  });

  it('maps the browser nav verbs to their channels (back/forward/reload wrap the id; navigate passes the req)', () => {
    const { transport } = mockTransport();
    const api = createMosaicApi(transport);

    api.browser.goBack('b1');
    api.browser.goForward('b1');
    api.browser.reload('b1');
    api.browser.navigate({ id: 'b1', url: 'https://example.com/' });

    expect(transport.send).toHaveBeenCalledWith(BrowserChannel.GoBack, { id: 'b1' });
    expect(transport.send).toHaveBeenCalledWith(BrowserChannel.GoForward, { id: 'b1' });
    expect(transport.send).toHaveBeenCalledWith(BrowserChannel.Reload, { id: 'b1' });
    expect(transport.send).toHaveBeenCalledWith(BrowserChannel.Navigate, { id: 'b1', url: 'https://example.com/' });
  });
});
