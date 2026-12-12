jest.mock('../src/native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage', () => null);
jest.mock('react-native', () => ({
  Platform: { OS: 'android', Version: 34 },
  NativeEventEmitter: jest.fn().mockImplementation(() => ({
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  })),
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn().mockResolvedValue(null),
  setItem: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../src/native/turbo_modules/LiveAudio/NativeLiveAudio', () => ({
  __esModule: true,
  default: {
    startSession: jest.fn().mockResolvedValue({
      success: true,
      inputMode: 'device_stt',
      vadBackend: 'silero_onnx',
      ttsBackend: 'android_tts',
      voiceId: 'easton',
      activeRoute: 'speaker',
      aecEnabled: true,
      hwSampleRate: 48000,
    }),
    stopSession: jest.fn().mockResolvedValue(true),
    interrupt: jest.fn().mockResolvedValue(true),
    muteMic: jest.fn().mockResolvedValue(true),
    commitTurn: jest.fn().mockResolvedValue(true),
    setOutputRoute: jest.fn().mockResolvedValue('speaker'),
    getCapabilities: jest.fn().mockResolvedValue({
      hasSileroModel: true,
      hasDeviceAsr: true,
      canStreamPipeStt: true,
      hasTtsEngine: true,
      hasAcousticEchoCanceler: true,
      hasNoiseSuppressor: true,
      isModelLoaded: true,
      modelSupportsAudio: false,
      availableRoutes: ['speaker'],
      phononInstalled: false,
      phononDownloading: false,
      phononExpectedBytes: 68_565_296,
      phononDiskBytes: 0,
      phononVariant: '',
      selectedTtsEngine: 'auto',
      selectedVoiceId: 'easton',
      downloadedVoices: [],
      ttsModels: [],
    }),
    downloadPhononModel: jest.fn().mockResolvedValue(true),
    cancelPhononDownload: jest.fn().mockResolvedValue(true),
    deletePhononModel: jest.fn().mockResolvedValue(true),
    downloadTtsModel: jest.fn().mockResolvedValue(true),
    cancelTtsModelDownload: jest.fn().mockResolvedValue(true),
    deleteTtsModel: jest.fn().mockResolvedValue(true),
    setTtsConfig: jest.fn(),
    setLanguage: jest.fn().mockResolvedValue('auto'),
    getSessionSnapshot: jest
      .fn()
      .mockResolvedValue({ assistantMode: 'WAKE_LISTENING', isActive: false }),
    ackCommittedTurn: jest.fn().mockResolvedValue(true),
    setUiModalVisible: jest.fn(),
    getAssistantConfig: jest
      .fn()
      .mockResolvedValue({ enabled: true, keepModelWarm: false }),
    setAssistantConfig: jest.fn().mockResolvedValue(true),
    setAssistantStandbyEnabled: jest.fn().mockResolvedValue(true),
    getAssistantSystemStatus: jest
      .fn()
      .mockResolvedValue({ isDefaultAssistant: false }),
    openDefaultAssistantSettings: jest.fn().mockResolvedValue(true),
    requestAddQuickSettingsTile: jest.fn().mockResolvedValue('added'),
    requestIgnoreBatteryOptimizations: jest.fn().mockResolvedValue(true),
    syncAssistantToolCatalog: jest.fn().mockResolvedValue(true),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  },
}));

import { Platform } from 'react-native';
import NativeLiveAudio from '../src/native/turbo_modules/LiveAudio/NativeLiveAudio';
import liveAudioService from '../src/services/liveAudioService';

describe('liveAudioService', () => {
  const originalPlatform = Platform.OS;

  beforeEach(() => {
    (Platform as any).OS = 'android';
    jest.clearAllMocks();
  });

  afterAll(() => {
    (Platform as any).OS = originalPlatform;
  });

  test('starts session without legacy direct audio flags and builds localized spoken instructions', async () => {
    const res = await liveAudioService.startSession({
      modelPath: '/data/local/qwen.litertlm',
      modelName: 'Qwen3 1.7B',
      backend: 'AUTO',
      maxContextLength: 4096,
      systemInstruction: 'Be friendly.',
      toolsEnabled: false,
      seedHistory: [],
      vadSensitivity: 0.5,
      speakerRoute: 'auto',
      disableVision: true,
    });

    expect(res.inputMode).toBe('device_stt');
    expect(NativeLiveAudio?.startSession).toHaveBeenCalledTimes(1);
    const startMock = NativeLiveAudio?.startSession as jest.Mock;
    const payload = startMock.mock.calls[0][0] as Record<string, any>;
    expect(payload.modelName).toBe('Qwen3 1.7B');
    expect(payload.supportsAudio).toBeUndefined();
    expect(payload.useDeviceAsrFallback).toBeUndefined();
    expect(payload.spokenInstructions.auto).toContain('Be friendly.');
    expect(payload.spokenInstructions.en).toBeTruthy();
    expect(payload.spokenInstructions.hi).toBeTruthy();
  });

  test('forwards assistant snapshot, ACK, UI visibility, standby, and quick tile methods', async () => {
    const snapshot = await liveAudioService.getSessionSnapshot();
    expect(snapshot?.assistantMode).toBe('WAKE_LISTENING');

    await liveAudioService.ackCommittedTurn('turn_42');
    expect(NativeLiveAudio?.ackCommittedTurn).toHaveBeenCalledWith('turn_42');

    liveAudioService.setUiModalVisible(true);
    expect(NativeLiveAudio?.setUiModalVisible).toHaveBeenCalledWith(true);

    await liveAudioService.setAssistantStandbyEnabled(true);
    expect(NativeLiveAudio?.setAssistantStandbyEnabled).toHaveBeenCalledWith(true);

    const tileRes = await liveAudioService.requestAddQuickSettingsTile();
    expect(tileRes).toBe('added');
  });
});
