jest.mock('../../native/turbo_modules/LLM/NativeLLM', () => ({
  __esModule: true,
  default: {
    downloadModel: jest.fn(),
    pauseDownload: jest.fn(),
    resumeDownload: jest.fn(),
    cancelDownload: jest.fn(),
    getDownloadStates: jest.fn(),
    checkModelStatus: jest.fn(),
    checkFileExists: jest.fn(),
    deleteDownloadedModel: jest.fn(),
    importModelFile: jest.fn(),
    exportModelFile: jest.fn(),
    getModelsDirectory: jest.fn(),
    initialize: jest.fn(),
    startGeneration: jest.fn(),
    startGenerationWithImage: jest.fn(),
    startGenerationWithAudio: jest.fn(),
    stopGeneration: jest.fn(),
    claimAgentSession: jest.fn(),
    releaseAgentSession: jest.fn(),
    isGenerating: jest.fn(),
    isModelLoaded: jest.fn(),
    getContextUsage: jest.fn(),
    resetConversation: jest.fn(),
    configureConversation: jest.fn(),
    runStatelessTurn: jest.fn(),
    unloadModel: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  },
}));

const listenersMap: Record<string, Array<(payload: unknown) => void>> = {};

jest.mock('react-native', () => {
  class MockNativeEventEmitter {
    addListener(eventName: string, handler: (payload: unknown) => void) {
      if (!listenersMap[eventName]) {
        listenersMap[eventName] = [];
      }
      listenersMap[eventName].push(handler);
      return {
        remove: () => {
          listenersMap[eventName] = (listenersMap[eventName] || []).filter(
            (cb) => cb !== handler
          );
        },
      };
    }
  }
  return {
    Platform: { OS: 'android', Version: 35 },
    NativeEventEmitter: MockNativeEventEmitter,
  };
});

import { NativeEventEmitter, Platform } from 'react-native';
import NativeLLM from '../../native/turbo_modules/LLM/NativeLLM';
import LLMService from '../llmService';

const mockNativeLLM = jest.mocked(NativeLLM);

describe('LLMService background downloader bridge', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(listenersMap).forEach((key) => {
      delete listenersMap[key];
    });
  });

  it('delegates pauseDownload, resumeDownload, and parses getDownloadStates JSON', async () => {
    mockNativeLLM.pauseDownload.mockResolvedValueOnce(true);
    mockNativeLLM.resumeDownload.mockResolvedValueOnce(true);
    mockNativeLLM.getDownloadStates.mockResolvedValueOnce(
      JSON.stringify([
        {
          modelId: 'gemma-4-e2b',
          modelName: 'Gemma-4 E2B-it',
          url: 'https://example.com/model.litertlm',
          fileName: 'gemma-4.litertlm',
          status: 'paused',
          bytesDownloaded: 1024,
          totalBytes: 2048,
          progress: 50,
          speedBytesPerSec: 0,
          etaSeconds: -1,
          errorMessage: null,
          updatedAtMs: 123456,
        },
      ])
    );

    expect(await LLMService.pauseDownload('gemma-4-e2b')).toBe(true);
    expect(mockNativeLLM.pauseDownload).toHaveBeenCalledWith('gemma-4-e2b');

    expect(await LLMService.resumeDownload('gemma-4-e2b')).toBe(true);
    expect(mockNativeLLM.resumeDownload).toHaveBeenCalledWith('gemma-4-e2b');

    const states = await LLMService.getDownloadStates();
    expect(states).toHaveLength(1);
    expect(states[0].status).toBe('paused');
    expect(states[0].bytesDownloaded).toBe(1024);
  });

  it('subscribes and cleans up global download lifecycle events', () => {
    expect(Platform.OS).toBe('android');
    expect(NativeEventEmitter).toBeDefined();

    const onProgress = jest.fn();
    const onPaused = jest.fn();
    const onComplete = jest.fn();
    const onError = jest.fn();
    const onCancelled = jest.fn();

    const unsubscribe = LLMService.subscribeDownloadEvents({
      onProgress,
      onPaused,
      onComplete,
      onError,
      onCancelled,
    });

    listenersMap.onDownloadProgress?.[0]({
      modelId: 'm1',
      progress: 42,
      bytesDownloaded: 420,
      totalBytes: 1000,
      speedMBs: 12.5,
      etaSeconds: 45,
    });
    listenersMap.onDownloadPaused?.[0]({
      modelId: 'm1',
      progress: 42,
      bytesDownloaded: 420,
      totalBytes: 1000,
    });
    listenersMap.onDownloadComplete?.[0]({
      modelId: 'm1',
      localPath: '/data/files/models/m1.litertlm',
      fileName: 'm1.litertlm',
      fileSizeBytes: 1000,
    });
    listenersMap.onDownloadError?.[0]({
      modelId: 'm1',
      error: 'Timeout',
    });
    listenersMap.onDownloadCancelled?.[0]({
      modelId: 'm1',
    });

    expect(onProgress).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'm1', progress: 42 }));
    expect(onPaused).toHaveBeenCalledWith(expect.objectContaining({ modelId: 'm1' }));
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ localPath: '/data/files/models/m1.litertlm' }));
    expect(onError).toHaveBeenCalledWith({ modelId: 'm1', error: 'Timeout' });
    expect(onCancelled).toHaveBeenCalledWith({ modelId: 'm1' });

    unsubscribe();
    expect(listenersMap.onDownloadProgress).toHaveLength(0);
    expect(listenersMap.onDownloadPaused).toHaveLength(0);
    expect(listenersMap.onDownloadComplete).toHaveLength(0);
  });

  it('returns safe empty array when getDownloadStates returns invalid JSON', async () => {
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    mockNativeLLM.getDownloadStates.mockResolvedValueOnce('{broken-json');
    expect(await LLMService.getDownloadStates()).toEqual([]);
    warnSpy.mockRestore();
  });
});
