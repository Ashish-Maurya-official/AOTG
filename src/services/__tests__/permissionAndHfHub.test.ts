const mockCheckPermissionAndroid = jest.fn();
const mockRequestPermissionAndroid = jest.fn();
const mockRequestMultipleAndroid = jest.fn();
const mockIosCameraCheck = jest.fn();
const mockIosCameraRequest = jest.fn();
const mockSaveSecureToken = jest.fn(async (..._args: unknown[]) => true);
const mockGetSecureToken = jest.fn(async (..._args: unknown[]) => 'hf_test_secret_token');
const mockHasSecureToken = jest.fn(async (..._args: unknown[]) => true);
const mockDeleteSecureToken = jest.fn(async (..._args: unknown[]) => true);

let mockPlatformOs: 'android' | 'ios' = 'android';
let mockPlatformVersion = 35;

jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOs;
    },
    get Version() {
      return mockPlatformVersion;
    },
    select: (obj: Record<string, unknown>) => obj[mockPlatformOs],
  },
  PermissionsAndroid: {
    PERMISSIONS: {
      RECORD_AUDIO: 'android.permission.RECORD_AUDIO',
      POST_NOTIFICATIONS: 'android.permission.POST_NOTIFICATIONS',
      BLUETOOTH_CONNECT: 'android.permission.BLUETOOTH_CONNECT',
      CAMERA: 'android.permission.CAMERA',
      READ_MEDIA_IMAGES: 'android.permission.READ_MEDIA_IMAGES',
      READ_EXTERNAL_STORAGE: 'android.permission.READ_EXTERNAL_STORAGE',
    },
    RESULTS: {
      GRANTED: 'granted',
      DENIED: 'denied',
      NEVER_ASK_AGAIN: 'never_ask_again',
    },
    check: (...args: unknown[]) => mockCheckPermissionAndroid(...args),
    request: (...args: unknown[]) => mockRequestPermissionAndroid(...args),
    requestMultiple: (...args: unknown[]) => mockRequestMultipleAndroid(...args),
  },
  AppState: {
    addEventListener: jest.fn(() => ({ remove: jest.fn() })),
  },
  Linking: {
    openSettings: jest.fn(async () => undefined),
  },
  NativeModules: {},
}));

jest.mock('../../native/turbo_modules/CameraPicker/NativeCameraPicker', () => ({
  __esModule: true,
  default: {
    checkPermissions: () => mockIosCameraCheck(),
    requestPermissions: () => mockIosCameraRequest(),
  },
}));

jest.mock('../../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => ({
  __esModule: true,
  default: {
    saveSecureToken: (k: string, v: string) => mockSaveSecureToken(k, v),
    getSecureToken: (k: string) => mockGetSecureToken(k),
    hasSecureToken: (k: string) => mockHasSecureToken(k),
    deleteSecureToken: (k: string) => mockDeleteSecureToken(k),
  },
}));

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map<string, string>();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (k: string) => store.get(k) ?? null),
      setItem: jest.fn(async (k: string, v: string) => {
        store.set(k, v);
      }),
      removeItem: jest.fn(async (k: string) => {
        store.delete(k);
      }),
    },
  };
});

import {
  checkPermission,
  ensureNotificationPermissionOnce,
  requestPermission,
  resetPermissionSessionFlagsForTests,
} from '../permissionService';
import {
  buildHfFileModelInfo,
  buildHfRepoModelInfo,
  buildHfResolveUrl,
  fetchHuggingFaceRepoFiles,
  HfHubError,
  isCompatibleLiteRtFilename,
  isDirectHfRepoId,
  isLegacyTaskFilename,
  saveHuggingFaceToken,
  searchHuggingFaceLiteRtModels,
} from '../hfHubService';

describe('permissionService', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetPermissionSessionFlagsForTests();
    mockPlatformOs = 'android';
    mockPlatformVersion = 35;
  });

  it('handles Android granted, denied, blocked, and Android 12 bluetooth auto-grant', async () => {
    mockCheckPermissionAndroid.mockResolvedValueOnce(true);
    await expect(checkPermission('microphone')).resolves.toBe('granted');

    mockCheckPermissionAndroid.mockResolvedValueOnce(false);
    mockRequestPermissionAndroid.mockResolvedValueOnce('never_ask_again');
    await expect(requestPermission('microphone')).resolves.toBe('blocked');

    mockPlatformVersion = 30;
    await expect(checkPermission('bluetooth')).resolves.toBe('granted');
  });

  it('distinguishes genuine OS dialog denial (>250ms) from Android 16 fast no-dialog suppression (<250ms)', async () => {
    const nowSpy = jest.spyOn(Date, 'now');
    try {
      // User sees OS dialog and taps "Don't allow" after 600ms -> 'denied' (can prompt once more)
      nowSpy.mockReturnValueOnce(1000).mockReturnValueOnce(1600);
      mockCheckPermissionAndroid.mockResolvedValueOnce(false);
      mockRequestPermissionAndroid.mockResolvedValueOnce('denied');
      await expect(requestPermission('microphone')).resolves.toBe('denied');

      // OS suppresses dialog immediately in 30ms -> 'blocked'
      nowSpy.mockReturnValueOnce(2000).mockReturnValueOnce(2030);
      mockCheckPermissionAndroid.mockResolvedValueOnce(false);
      mockRequestPermissionAndroid.mockResolvedValueOnce('denied');
      await expect(requestPermission('microphone')).resolves.toBe('blocked');
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('uses NativeCameraPicker on iOS rather than hardcoded granted stubs', async () => {
    mockPlatformOs = 'ios';
    mockIosCameraCheck.mockResolvedValueOnce({ microphone: false, camera: true, photoLibrary: 'denied' });
    await expect(checkPermission('microphone')).resolves.toBe('denied');

    mockIosCameraRequest.mockResolvedValueOnce({ microphone: true, camera: true, photoLibrary: 'granted' });
    await expect(requestPermission('microphone')).resolves.toBe('granted');
  });

  it('prompts notification permission once per auto-check while still permitting explicit user retries', async () => {
    mockCheckPermissionAndroid.mockResolvedValue(false);
    mockRequestPermissionAndroid.mockResolvedValueOnce('denied');
    await ensureNotificationPermissionOnce();
    await ensureNotificationPermissionOnce();
    expect(mockRequestPermissionAndroid).toHaveBeenCalledTimes(1);

    mockRequestPermissionAndroid.mockResolvedValueOnce('granted');
    await expect(requestPermission('notifications')).resolves.toBe('granted');
    expect(mockRequestPermissionAndroid).toHaveBeenCalledTimes(2);
  });
});

describe('hfHubService & Keystore token storage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('recognizes compatible LiteRT-LM extensions, rejects legacy .task, and builds valid resolve URLs', () => {
    expect(isCompatibleLiteRtFilename('gemma-4-E2B-it.litertlm')).toBe(true);
    expect(isCompatibleLiteRtFilename('model.TASK')).toBe(false);
    expect(isLegacyTaskFilename('model.TASK')).toBe(true);
    expect(isCompatibleLiteRtFilename('README.md')).toBe(false);
    expect(buildHfResolveUrl('litert-community/Qwen2.5-1.5B', 'weights/model.litertlm')).toBe(
      'https://huggingface.co/litert-community/Qwen2.5-1.5B/resolve/main/weights/model.litertlm',
    );
  });

  it('merges multi-query LiteRT-LM search results, excludes .task-only repos, and surfaces HF_AUTH_REQUIRED on 401/403', async () => {
    await saveHuggingFaceToken('hf_abc123');
    expect(mockSaveSecureToken).toHaveBeenCalledWith('hf_pat', 'hf_abc123');

    const mockFetch = jest.fn(async (url: string) => {
      if (url.includes('/api/models/litert-community/Gemma3-1B')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            gated: 'auto',
            downloads: 42000,
            likes: 310,
            lastModified: '2026-05-01T10:00:00Z',
            library_name: 'litert-lm',
            pipeline_tag: 'text-generation',
            tags: ['litert-lm', 'license:gemma'],
            cardData: { license: 'gemma', base_model: 'google/gemma-3-1b-it' },
            siblings: [
              { rfilename: 'README.md', size: 1200 },
              { rfilename: 'gemma3-1b-int4.litertlm', lfs: { size: 750_000_000 } },
            ],
          }),
        };
      }
      if (url.includes('/api/models/google/gated-repo')) {
        return { ok: false, status: 403, json: async () => ({}) };
      }
      if (url.includes('filter=litert-lm')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'litert-community/Gemma3-1B',
              downloads: 50000,
              likes: 120,
              tags: ['litert-lm'],
              library_name: 'litert-lm',
              siblings: [{ rfilename: 'gemma3-1b.litertlm' }],
            },
            {
              id: 'legacy-user/OldTaskOnly',
              downloads: 80000,
              likes: 90,
              tags: ['litert'],
              siblings: [{ rfilename: 'old.task' }],
            },
            {
              id: 'someone/unrelated-onnx',
              downloads: 90000,
              likes: 10,
              tags: ['onnx'],
              siblings: [{ rfilename: 'model.onnx' }],
            },
          ],
        };
      }
      if (url.includes('author=litert-community')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'litert-community/Gemma3-1B',
              downloads: 50000,
              likes: 120,
              tags: ['litert-lm'],
              siblings: [{ rfilename: 'gemma3-1b.litertlm' }],
            },
            {
              id: 'litert-community/Gemma4-E2B-it',
              downloads: 95000,
              likes: 500,
              tags: ['litert-lm', 'vision'],
              siblings: [{ rfilename: 'gemma4-e2b_int4_ekv4096.litertlm' }],
            },
          ],
        };
      }
      return { ok: true, status: 200, json: async () => [] };
    });
    (globalThis as unknown as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch;

    const repos = await searchHuggingFaceLiteRtModels('gemma');
    expect(repos.map((r) => r.repoId)).toEqual([
      'litert-community/Gemma4-E2B-it',
      'litert-community/Gemma3-1B',
    ]);
    expect(isDirectHfRepoId('litert-community/Gemma3-1B')).toBe('litert-community/Gemma3-1B');
    expect(isDirectHfRepoId('https://huggingface.co/litert-community/Gemma3-1B/')).toBe('litert-community/Gemma3-1B');
    expect(isDirectHfRepoId('gemma')).toBeNull();

    const inspected = await fetchHuggingFaceRepoFiles('litert-community/Gemma3-1B');
    expect(inspected.files).toHaveLength(1);
    expect(inspected.files[0].sizeBytes).toBe(750_000_000);
    expect(inspected.license).toBe('gemma');
    expect(inspected.baseModel).toBe('google/gemma-3-1b-it');
    expect(inspected.libraryName).toBe('litert-lm');

    const repoCardModel = buildHfRepoModelInfo(repos[0]);
    expect(repoCardModel.quantization).toBe('int4');
    expect(repoCardModel.maxContextLength).toBe(4096);
    const fileCardModel = buildHfFileModelInfo(inspected.repoId, inspected.files[0], inspected);
    expect(fileCardModel.quantization).toBe('int4');
    expect(fileCardModel.badge).toBe('HF Hub');

    await expect(fetchHuggingFaceRepoFiles('google/gated-repo')).rejects.toMatchObject({
      code: 'HF_AUTH_REQUIRED',
    } as Partial<HfHubError>);
  });

  it('supports HF sort modes and Vision filtering without hardcoding gemma', async () => {
    const mockFetch = jest.fn(async (url: string) => {
      if (url.includes('filter=litert-lm')) {
        return {
          ok: true,
          status: 200,
          json: async () => [
            {
              id: 'litert-community/Qwen2.5-Coder-3B',
              downloads: 1000,
              likes: 45,
              tags: ['litert-lm', 'coder'],
              lastModified: '2026-01-02T00:00:00Z',
              siblings: [{ rfilename: 'qwen.litertlm' }],
            },
            {
              id: 'litert-community/InternVL3-2B',
              downloads: 800,
              likes: 190,
              tags: ['litert-lm', 'image-text-to-text'],
              pipeline_tag: 'image-text-to-text',
              lastModified: '2026-04-01T00:00:00Z',
              siblings: [{ rfilename: 'InternVL3-2B.litertlm' }],
            },
          ],
        };
      }
      return { ok: true, status: 200, json: async () => [] };
    });
    (globalThis as unknown as { fetch: typeof fetch }).fetch = mockFetch as unknown as typeof fetch;

    const visionByLikes = await searchHuggingFaceLiteRtModels('', {
      sort: 'likes',
      family: 'vision',
    });
    expect(visionByLikes).toHaveLength(1);
    expect(visionByLikes[0].repoId).toBe('litert-community/InternVL3-2B');
    expect(mockFetch.mock.calls.every(([calledUrl]) => !String(calledUrl).includes('gemma'))).toBe(true);
    expect(mockFetch.mock.calls[0][0]).toContain('sort=likes');
  });
});
