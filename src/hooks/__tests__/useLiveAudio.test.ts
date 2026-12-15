import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import ReactTestRenderer, { act } from 'react-test-renderer';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
  },
}));

import liveTalkReducer from '../../store/slices/liveTalkSlice';
import { AVAILABLE_MODELS } from '../../store/slices/llmSlice';
import { useLiveAudio } from '../useLiveAudio';

const mockServiceListeners: Record<string, Array<(ev: any) => void>> = {};

function mockMakeSub(event: string) {
  return jest.fn((cb: (ev: any) => void) => {
    if (!mockServiceListeners[event]) {
      mockServiceListeners[event] = [];
    }
    mockServiceListeners[event].push(cb);
    return () => {
      mockServiceListeners[event] = (mockServiceListeners[event] || []).filter((fn) => fn !== cb);
    };
  });
}

const mockGetSessionSnapshot = jest.fn();
const mockSetUiModalVisible = jest.fn();
const mockLoadLanguagePreference = jest.fn(async () => 'auto' as const);
const mockLoadTtsPreferences = jest.fn(async () => ({ ttsEngine: 'auto' as const, voiceId: 'easton' }));
const mockPersistLiveTurnToStorage = jest.fn(async (_params: any) => ({
  sessionId: 'sess_1',
  addedMessages: [],
}));
const mockAckCommittedTurn = jest.fn(async (_turnId: string) => {});
const mockSetTtsConfig = jest.fn(async (_engine?: any, _voice?: any) => ({
  phononInstalled: true,
  phononDownloading: false,
  phononExpectedBytes: 68_565_296,
  phononDiskBytes: 68_565_296,
  phononVariant: 'q4',
  selectedTtsEngine: 'auto',
  selectedVoiceId: 'easton',
  ttsModels: [],
}));

jest.mock('../../services/liveAudioService', () => ({
  __esModule: true,
  default: {
    isSupported: () => true,
    getSessionSnapshot: () => mockGetSessionSnapshot(),
    setUiModalVisible: (v: boolean) => mockSetUiModalVisible(v),
    loadLanguagePreference: () => mockLoadLanguagePreference(),
    loadTtsPreferences: () => mockLoadTtsPreferences(),
    setTtsConfig: (engine?: any, voice?: any) => mockSetTtsConfig(engine, voice),
    persistLiveTurnToStorage: (params: any) => mockPersistLiveTurnToStorage(params),
    ackCommittedTurn: (turnId: string) => mockAckCommittedTurn(turnId),
    onAudioLevel: mockMakeSub('onAudioLevel'),
    onStateChange: mockMakeSub('onStateChange'),
    onTranscriptDelta: mockMakeSub('onTranscriptDelta'),
    onTurnCommitted: mockMakeSub('onTurnCommitted'),
    onRouteOrFocusChange: mockMakeSub('onRouteOrFocusChange'),
    onError: mockMakeSub('onError'),
    onAssistantStateChanged: mockMakeSub('onAssistantStateChanged'),
    onOpenLiveTalkRequested: mockMakeSub('onOpenLiveTalkRequested'),
  },
}));

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    isModelLoaded: jest.fn(async () => true),
  },
}));

jest.mock('react-native-reanimated', () => ({
  useSharedValue: (initial: number) => ({ value: initial }),
  withTiming: (val: number) => val,
}));

jest.mock('../../agentCore/toolRuntime', () => ({
  clearToolActivity: jest.fn(),
  getToolsEnabled: jest.fn(() => true),
  prepareModelTools: jest.fn(async () => {}),
}));

const mockUseDispatch = jest.fn();
const mockUseSelector = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockUseDispatch(),
  useSelector: (selector: any) => mockUseSelector(selector),
}));

function emit(event: string, payload: any) {
  (mockServiceListeners[event] || []).forEach((cb) => cb(payload));
}

describe('useLiveAudio real-time STT and session synchronization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockServiceListeners).forEach((k) => delete mockServiceListeners[k]);
  });

  it('wires native transcript deltas, audio levels, and committed turns into Redux', async () => {
    const testStore = configureStore({
      reducer: {
        liveTalk: liveTalkReducer,
        llm: () => ({
          selectedModelId: AVAILABLE_MODELS[0]?.id || 'qwen3_1_7b',
          customModels: [],
          modelStatuses: {},
          preferredBackend: 'GPU',
          activeBackend: 'GPU',
          isGenerating: false,
          inferencePrefs: {},
        }),
      },
    });

    mockUseDispatch.mockReturnValue(testStore.dispatch);
    mockUseSelector.mockImplementation((sel) => sel(testStore.getState()));

    mockGetSessionSnapshot.mockResolvedValue({
      assistantMode: 'ACTIVE_CONVERSATION',
      isActive: true,
      standbyPaused: false,
      launchTrigger: 'ui',
      state: 'LISTENING',
      vadBackend: 'silero_onnx',
      ttsBackend: 'phonon_31m',
      voiceId: 'easton',
      activeRoute: 'speaker',
      activeModelName: 'Qwen3-1.7B',
      activeBackend: 'GPU',
      aecEnabled: true,
      isMuted: false,
      vadSpeechActive: false,
      language: 'auto',
      activeTurnId: '',
      activeTurnUserText: '',
      activeTurnAssistantText: '',
      sessionTurns: [],
      pendingBackgroundTurns: [],
      openRequested: false,
    });

    let hookResult!: ReturnType<typeof useLiveAudio>;
    const Harness = () => {
      const activeSessionIdRef = React.useRef<string | null>('sess_1');
      const messagesRef = React.useRef([]);
      hookResult = useLiveAudio({
        activeSessionIdRef,
        messagesRef,
        onOpenModelSelector: jest.fn(),
        onSessionTurnsPersisted: jest.fn(),
      });
      return null;
    };

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(React.createElement(Harness));
      await Promise.resolve();
      await Promise.resolve();
    });

    // Listeners should be attached after active session snapshot rehydration
    expect((mockServiceListeners.onTranscriptDelta || []).length).toBe(1);
    expect((mockServiceListeners.onAudioLevel || []).length).toBe(1);

    // Emit partial user speech while speaking
    act(() => {
      emit('onAudioLevel', { micLevel: 0.72, speakerLevel: 0, speechActive: true });
      emit('onTranscriptDelta', {
        turnId: 'turn_99',
        role: 'user',
        delta: 'Hello ',
        fullText: 'Hello live',
        isFinal: false,
      });
    });

    expect(hookResult.micLevelSV.value).toBe(0.72);
    expect(testStore.getState().liveTalk.vadSpeechActive).toBe(true);
    expect(testStore.getState().liveTalk.userTranscript).toBe('Hello live');
    expect(testStore.getState().liveTalk.userTranscriptIsFinal).toBe(false);

    // Finalize user text + stream assistant text
    act(() => {
      emit('onTranscriptDelta', {
        turnId: 'turn_99',
        role: 'user',
        delta: '',
        fullText: 'Hello live caption',
        isFinal: true,
      });
      emit('onStateChange', { state: 'SPEAKING' });
      emit('onTranscriptDelta', {
        turnId: 'turn_99',
        role: 'assistant',
        delta: 'Hi there!',
        fullText: 'Hi there!',
        isFinal: false,
      });
    });

    expect(testStore.getState().liveTalk.userTranscriptIsFinal).toBe(true);
    expect(testStore.getState().liveTalk.assistantTranscript).toBe('Hi there!');
    expect(testStore.getState().liveTalk.sessionState).toBe('SPEAKING');

    // Commit completed turn and verify persistence queue
    await act(async () => {
      emit('onTurnCommitted', {
        turnId: 'turn_99',
        userText: 'Hello live caption',
        assistantText: 'Hi there!',
        wasInterrupted: false,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(testStore.getState().liveTalk.turns).toHaveLength(2);
    expect(testStore.getState().liveTalk.activeTurnId).toBeNull();
    expect(mockPersistLiveTurnToStorage).toHaveBeenCalledTimes(1);
    expect(mockAckCommittedTurn).toHaveBeenCalledWith('turn_99');

    act(() => {
      emit('onRouteOrFocusChange', { route: 'speaker', aecEnabled: true, focusState: 'focus_lost' });
    });
    expect(testStore.getState().liveTalk.error).toBe('Audio paused by another app.');

    act(() => {
      emit('onRouteOrFocusChange', { route: 'speaker', aecEnabled: true, focusState: 'focus_gained' });
    });
    expect(testStore.getState().liveTalk.error).toBeNull();

    act(() => {
      tree.unmount();
    });
    expect((mockServiceListeners.onTranscriptDelta || []).length).toBe(0);
  });

  it('propagates isIncognitoRef when persisting live voice turns in empty incognito chats', async () => {
    const testStore = configureStore({
      reducer: {
        liveTalk: liveTalkReducer,
        llm: () => ({
          selectedModelId: AVAILABLE_MODELS[0]?.id || 'qwen3_1_7b',
          customModels: [],
          modelStatuses: {},
          preferredBackend: 'GPU',
          activeBackend: 'GPU',
          isGenerating: false,
          inferencePrefs: {},
        }),
      },
    });
    mockUseDispatch.mockReturnValue(testStore.dispatch);
    mockUseSelector.mockImplementation((sel) => sel(testStore.getState()));
    mockGetSessionSnapshot.mockResolvedValue({
      assistantMode: 'ACTIVE_CONVERSATION',
      isActive: true,
      standbyPaused: false,
      launchTrigger: 'ui',
      state: 'LISTENING',
      vadBackend: 'silero_onnx',
      ttsBackend: 'android_tts',
      voiceId: 'easton',
      activeRoute: 'speaker',
      activeModelName: 'Qwen3-1.7B',
      activeBackend: 'GPU',
      aecEnabled: true,
      isMuted: false,
      vadSpeechActive: false,
      language: 'auto',
      activeTurnId: '',
      activeTurnUserText: '',
      activeTurnAssistantText: '',
      sessionTurns: [],
      pendingBackgroundTurns: [],
      openRequested: false,
    });

    const Harness = () => {
      const activeSessionIdRef = React.useRef<string | null>(null);
      const isIncognitoRef = React.useRef<boolean>(true);
      const messagesRef = React.useRef([]);
      useLiveAudio({
        activeSessionIdRef,
        isIncognitoRef,
        messagesRef,
        onOpenModelSelector: jest.fn(),
        onSessionTurnsPersisted: jest.fn(),
      });
      return null;
    };

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(React.createElement(Harness));
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      emit('onTurnCommitted', {
        turnId: 'turn_incog_1',
        userText: 'Secret question',
        assistantText: 'Secret answer',
        wasInterrupted: false,
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mockPersistLiveTurnToStorage).toHaveBeenCalledWith(
      expect.objectContaining({
        sessionId: null,
        isIncognito: true,
      }),
    );

    act(() => {
      tree.unmount();
    });
  });
});
