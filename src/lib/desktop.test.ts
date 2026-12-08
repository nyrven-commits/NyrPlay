import { afterEach, describe, expect, it, vi } from 'vitest';
import { getBridgeConfig } from './desktop';

describe('desktop getBridgeConfig', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('preserves verification status, runtimeMode, buildId, and startup errors from Tauri', async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        baseUrl: 'http://127.0.0.1:8797/',
        secret: '  secret-123  ',
        owned: true,
        verified: true,
        runtimeMode: 'development',
        buildId: 'src-abcdef0123456789',
        error: null,
      })
      .mockResolvedValueOnce({
        baseUrl: 'http://127.0.0.1:8797',
        secret: null,
        owned: false,
        verified: false,
        runtimeMode: 'packaged',
        buildId: null,
        error: 'debug runtime error: missing python',
      });

    vi.stubGlobal('window', {
      __TAURI_INTERNALS__: { invoke },
    });

    const ok = await getBridgeConfig();
    expect(ok).toEqual({
      baseUrl: 'http://127.0.0.1:8797',
      secret: 'secret-123',
      owned: true,
      verified: true,
      runtimeMode: 'development',
      buildId: 'src-abcdef0123456789',
      error: null,
    });

    const failed = await getBridgeConfig();
    expect(failed).toEqual({
      baseUrl: 'http://127.0.0.1:8797',
      secret: null,
      owned: false,
      verified: false,
      runtimeMode: 'packaged',
      buildId: null,
      error: 'debug runtime error: missing python',
    });
  });
});
