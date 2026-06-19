import { describe, it, expect, vi } from 'vitest';
import { createMosaicApi } from '../../src/preload/api';
import { IpcChannel } from '../../src/shared/types';

describe('createMosaicApi', () => {
  it('routes ping() to the ping channel and returns the reply', async () => {
    const invoke = vi.fn().mockResolvedValue('pong');
    const api = createMosaicApi(invoke);

    const reply = await api.ping();

    expect(invoke).toHaveBeenCalledWith(IpcChannel.Ping);
    expect(reply).toBe('pong');
  });
});
