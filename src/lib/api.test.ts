import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const apiMocks = vi.hoisted(() => ({
  isTauri: vi.fn(),
  getBridgeConfig: vi.fn(),
  getBridgeSecret: vi.fn(),
  getFirebaseIdToken: vi.fn(),
}));

vi.mock('./desktop', () => ({
  isTauri: apiMocks.isTauri,
  getBridgeConfig: apiMocks.getBridgeConfig,
  getBridgeSecret: apiMocks.getBridgeSecret,
}));

vi.mock('./firebaseAuth', () => ({
  getFirebaseIdToken: apiMocks.getFirebaseIdToken,
}));

import {
  api,
  ApiError,
  getActiveApiBase,
  resetBridgeSecretCache,
  setSessionToken,
  streamUrlFor,
  uploadAvatar,
  waitForBridge,
} from './api';

const store = new Map<string, string>();

beforeEach(() => {
  vi.clearAllMocks();
  resetBridgeSecretCache();
  store.clear();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.stubGlobal('window', {
    setTimeout: globalThis.setTimeout,
    clearTimeout: globalThis.clearTimeout,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('api bridge secret & avatar auth', () => {
  it('does not cache null after a transient Tauri IPC failure and uses owned baseUrl once resolved', async () => {
    apiMocks.isTauri.mockReturnValue(true);
    apiMocks.getBridgeConfig
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        baseUrl: 'http://127.0.0.1:54321',
        secret: 'owned-secret-abc',
        owned: true,
      });
    apiMocks.getBridgeSecret.mockResolvedValueOnce(null);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    });
    vi.stubGlobal('fetch', fetchMock);

    // First call experiences transient null from Tauri IPC -> fallback default base
    await api.health();
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:8797/api/health',
      expect.any(Object),
    );

    // Second call must retry getBridgeConfig and succeed with secret + owned port
    await api.health();
    expect(apiMocks.getBridgeConfig).toHaveBeenCalledTimes(2);
    expect(getActiveApiBase()).toBe('http://127.0.0.1:54321');
    expect(streamUrlFor('vid_1')).toBe('http://127.0.0.1:54321/api/stream/vid_1');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:54321/api/health',
      expect.objectContaining({
        headers: expect.objectContaining({
          'X-NyrPlay-Bridge-Secret': 'owned-secret-abc',
        }),
      }),
    );
  });

  it('requires a Firebase ID token for uploadAvatar and rejects legacy session tokens', async () => {
    vi.stubEnv('VITE_NYRPLAY_AI_WORKER_URL', '');
    apiMocks.isTauri.mockReturnValue(false);
    setSessionToken('legacy-local-token');
    apiMocks.getFirebaseIdToken.mockResolvedValue(null);

    const file = new File([new Uint8Array([1, 2, 3])], 'avatar.png', { type: 'image/png' });
    await expect(uploadAvatar(file)).rejects.toBeInstanceOf(ApiError);

    apiMocks.getFirebaseIdToken.mockResolvedValue('firebase-id-token-xyz');
    class MockFileReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/png;base64,AQID';
        this.onload?.();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ url: 'https://cdn.example.com/avatar.png', fileId: 'f1' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const uploaded = await uploadAvatar(file, 'old_file_123');
    expect(uploaded).toEqual({ url: 'https://cdn.example.com/avatar.png', fileId: 'f1' });
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:8797/api/profile/avatar',
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: 'Bearer firebase-id-token-xyz',
        }),
        body: expect.stringContaining('"oldFileId":"old_file_123"'),
      }),
    );

    vi.stubEnv('VITE_NYRPLAY_AI_WORKER_URL', 'https://nyrplay-ai.example.workers.dev');
    try {
      const workerFetchMock = vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          json: async () => ({
            url: 'https://ik.imagekit.io/nyrplay/avatar_uid.png?v=9',
            fileId: 'ik_worker_1',
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true }),
        });
      vi.stubGlobal('fetch', workerFetchMock);

      const workerUploaded = await uploadAvatar(file, 'ik_prev_0');
      expect(workerUploaded).toEqual({
        url: 'https://ik.imagekit.io/nyrplay/avatar_uid.png?v=9',
        fileId: 'ik_worker_1',
      });
      expect(workerFetchMock).toHaveBeenNthCalledWith(
        1,
        'https://nyrplay-ai.example.workers.dev/v1/profile/avatar',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer firebase-id-token-xyz',
          }),
          body: expect.stringContaining('"oldFileId":"ik_prev_0"'),
        }),
      );
      expect(workerFetchMock).toHaveBeenNthCalledWith(
        2,
        'http://127.0.0.1:8797/api/profile/update',
        expect.objectContaining({
          method: 'POST',
          headers: expect.objectContaining({
            Authorization: 'Bearer firebase-id-token-xyz',
          }),
        }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('fails immediately without polling when Tauri reports bridge startup error', async () => {
    apiMocks.isTauri.mockReturnValue(true);
    apiMocks.getBridgeConfig.mockResolvedValue({
      baseUrl: 'http://127.0.0.1:54322',
      secret: null,
      owned: false,
      verified: false,
      error: 'debug runtime error: project virtualenv Python is missing',
    });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(waitForBridge(5, 1)).rejects.toMatchObject({
      name: 'ApiError',
      code: 'bridge_startup_failed',
      message: 'debug runtime error: project virtualenv Python is missing',
    });
    expect(apiMocks.getBridgeConfig).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('waits until owned bridge becomes verified before returning health', async () => {
    apiMocks.isTauri.mockReturnValue(true);
    apiMocks.getBridgeConfig
      .mockResolvedValueOnce({
        baseUrl: 'http://127.0.0.1:54323',
        secret: 'sec-123',
        owned: true,
        verified: false,
        runtimeMode: 'development',
      })
      .mockResolvedValue({
        baseUrl: 'http://127.0.0.1:54323',
        secret: 'sec-123',
        owned: true,
        verified: true,
        runtimeMode: 'development',
        buildId: 'src-1234',
      });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true, pid: 100 }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const health = await waitForBridge(5, 1);
    expect(health.ok).toBe(true);
    expect(apiMocks.getBridgeConfig).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
