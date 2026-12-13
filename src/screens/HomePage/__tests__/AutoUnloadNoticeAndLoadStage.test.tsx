import React from 'react';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import { Animated, Text, TextInput } from 'react-native';
import TestRenderer, { act } from 'react-test-renderer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 20, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('react-native-linear-gradient', () => {
  const mockReact = require('react');
  const { View } = require('react-native');
  return function MockLinearGradient(props: Record<string, unknown>) {
    return mockReact.createElement(View, props);
  };
});

jest.mock('react-native-svg', () => {
  const mockReact = require('react');
  class MockSvgElement extends mockReact.Component<Record<string, unknown>> {
    render() {
      return mockReact.createElement('SvgMock', this.props, this.props.children);
    }
  }
  return {
    __esModule: true,
    default: MockSvgElement,
    Svg: MockSvgElement,
    Path: MockSvgElement,
    Circle: MockSvgElement,
    Rect: MockSvgElement,
    G: MockSvgElement,
  };
});

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  const enteringMock = { duration: () => enteringMock, delay: () => enteringMock };
  return {
    __esModule: true,
    default: { View },
    Easing: { bezier: () => jest.fn(), ease: jest.fn(), inOut: () => jest.fn() },
    FadeIn: enteringMock,
    FadeOut: enteringMock,
    ZoomIn: enteringMock,
    ZoomOut: enteringMock,
    interpolate: (_v: number, _i: number[], out: number[]) => out[0] ?? 0,
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withRepeat: (val: number) => val,
    withSequence: (...vals: number[]) => vals[vals.length - 1],
    cancelAnimation: jest.fn(),
  };
});

jest.mock('react-native-keyevent', () => ({
  __esModule: true,
  default: {
    onKeyDownListener: jest.fn(),
    onKeyUpListener: jest.fn(),
    removeKeyDownListener: jest.fn(),
    removeKeyUpListener: jest.fn(),
  },
}));

jest.mock('react-native-haptic-feedback', () => ({
  __esModule: true,
  default: { trigger: jest.fn() },
}));

jest.mock('react-native-zoom-reanimated', () => {
  const mockReact = require('react');
  const { View } = require('react-native');
  return function MockZoom(props: Record<string, unknown>) {
    return mockReact.createElement(View, props, props.children);
  };
});

jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: { setString: jest.fn() },
}));

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  types: { images: 'images', allFiles: 'allFiles' },
  isErrorWithCode: jest.fn(() => false),
  errorCodes: {},
  keepLocalCopy: jest.fn(),
}));

jest.mock('../../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: 'dark',
    colors: {
      background: '#090A0D',
      card: '#121318',
      text: '#FFFFFF',
      secondaryText: '#A1A1AA',
      border: '#262A38',
      primary: '#10A37F',
      error: '#FF453A',
      success: '#30D158',
    },
  }),
}));

jest.mock('../../../components/ModelSelectorModal', () => () => null);
jest.mock('../../../components/LiveTalkModal', () => () => null);
jest.mock('../../../components/CameraPickerModal', () => () => null);
jest.mock('../../../components/DrawerMenu', () => () => null);
jest.mock('../../../components/PermissionModal', () => () => null);
jest.mock('../../../components/FrostedNotificationHost', () => ({
  FrostedToastOverlay: () => null,
}));
jest.mock('../../../components/MessageBlocks/MessageRenderer', () => {
  const mockReact = require('react');
  const { Text: RNText } = require('react-native');
  return function MockMessageRenderer(props: { content?: string }) {
    return mockReact.createElement(RNText, null, props.content || '');
  };
});
jest.mock('../../../components/AgentToolActivity', () => {
  const mockReact = require('react');
  const { View, Text: RNText } = require('react-native');
  return function MockAgentToolActivity(props: { activityOverride?: { stage?: string; statusLabel?: string } }) {
    if (!props.activityOverride) return null;
    return mockReact.createElement(
      View,
      { testID: 'mock-chat-tool-activity' },
      mockReact.createElement(RNText, null, `${props.activityOverride.stage}:${props.activityOverride.statusLabel || ''}`),
    );
  };
});

jest.mock('../../../hooks/useLiveAudio', () => ({
  __esModule: true,
  default: () => ({
    liveTalk: {
      isVisible: false,
      isMuted: false,
      isStarting: false,
      sessionState: 'IDLE',
      assistantModeStatus: 'OFF',
    },
    availableRoutes: ['speaker'],
    micLevelSV: { value: 0 },
    speakerLevelSV: { value: 0 },
    micPermissionModal: { visible: false, isPermanentlyDenied: false, onGrant: jest.fn(), onCancel: jest.fn() },
    startLiveSession: jest.fn(),
    minimizeLiveSession: jest.fn(),
    restoreLiveSession: jest.fn(),
    stopLiveSession: jest.fn(),
    toggleMute: jest.fn(),
    commitTurnNow: jest.fn(),
    interruptResponse: jest.fn(),
    selectRoute: jest.fn(),
    retrySession: jest.fn(),
    downloadPhonon: jest.fn(),
    cancelPhononDownload: jest.fn(),
    deletePhonon: jest.fn(),
    downloadSpeechModel: jest.fn(),
    cancelSpeechModelDownload: jest.fn(),
    deleteSpeechModel: jest.fn(),
    selectTtsEngine: jest.fn(),
    selectVoice: jest.fn(),
    selectLanguage: jest.fn(),
  }),
}));

const mockLoadModel = jest.fn();
const mockGenerate = jest.fn();
jest.mock('../../../hooks/useLLM', () => ({
  __esModule: true,
  default: () => ({
    isGenerating: false,
    streamedText: '',
    resetStreamedText: jest.fn(),
    generate: (...args: unknown[]) => mockGenerate(...args),
    generateWithVision: jest.fn(),
    generateWithAudio: jest.fn(),
    stopGeneration: jest.fn(),
    loadModel: (...args: unknown[]) => mockLoadModel(...args),
  }),
}));

jest.mock('../../../services/appNotificationService', () => ({
  notifyAlert: jest.fn(),
  showAppToast: jest.fn(),
}));

let unloadListener: ((ev: { modelPath: string; reason: string }) => void) | null = null;
const mockSetLifecycleConfig = jest.fn(async (_idle: number, _bg: boolean, _thermal: boolean) => true);
jest.mock('../../../services/llmService', () => ({
  __esModule: true,
  default: {
    checkModelStatus: jest.fn(async (fileName: string) => ({
      isDownloaded: true,
      localPath: `/models/${fileName}`,
    })),
    checkFileExists: jest.fn(async () => true),
    getDownloadStates: jest.fn(async () => []),
    subscribeDownloadEvents: jest.fn(() => () => {}),
    onModelUnloaded: jest.fn((cb: (ev: { modelPath: string; reason: string }) => void) => {
      unloadListener = cb;
      return () => {
        unloadListener = null;
      };
    }),
    onThermalStateChanged: jest.fn(() => () => {}),
    getThermalStatus: jest.fn(async () => ({
      status: 0,
      label: 'Cool',
      headroom: -1,
      isThrottling: false,
      isSevere: false,
    })),
    setLifecycleConfig: (idleMinutes: number, unloadInBackground: boolean, thermalGuard: boolean) =>
      mockSetLifecycleConfig(idleMinutes, unloadInBackground, thermalGuard),
    isModelLoaded: jest.fn(async () => false),
    isGenerating: jest.fn(async () => false),
    rehydrateConversation: jest.fn(async () => true),
    configureConversation: jest.fn(async () => true),
    getContextUsage: jest.fn(async () => ({ isLoaded: true, tokenCount: 0, maxTokens: 4096 })),
    ensureContextBudget: jest.fn(async () => false),
    cleanupOrphanTempCache: jest.fn(),
  },
  estimateTokens: () => 4,
  resolveBackendChain: () => ['CPU'],
  RESPONSE_RESERVE_TOKENS: 256,
  uriToLocalFilePath: (u: string) => u,
}));

jest.mock('../../../services/liveAudioService', () => ({
  __esModule: true,
  default: {
    isSupported: jest.fn(() => false),
    getAssistantConfig: jest.fn(async () => null),
    setAssistantConfig: jest.fn(async () => undefined),
    buildSpokenInstructions: jest.fn(() => ''),
  },
}));

jest.mock('../../../services/chatStorageService', () => ({
  deriveSessionTitle: (t: string) => t,
  loadSessionById: jest.fn(async () => null),
  saveSession: jest.fn(async () => undefined),
  loadActiveSessionId: jest.fn(async () => null),
  saveActiveSessionId: jest.fn(async () => undefined),
  createSession: jest.fn(() => ({ id: 'sess_new', title: 'Hi', messages: [], createdAt: 1, updatedAt: 1 })),
  updateSessionSummary: jest.fn(async () => undefined),
}));

jest.mock('../../../services/modelStorageService', () => ({
  loadExternalModelPaths: jest.fn(async () => ({})),
  saveExternalModelPath: jest.fn(async () => undefined),
  removeExternalModelPath: jest.fn(async () => undefined),
  loadCustomModels: jest.fn(async () => []),
  removeCustomModelStorage: jest.fn(async () => undefined),
}));

jest.mock('../../../agentCore/toolRuntime', () => ({
  areToolsAvailable: true,
  clearToolActivity: jest.fn(),
  getToolsEnabled: jest.fn(async () => true),
  initializeTools: jest.fn(),
  setToolsEnabled: jest.fn(),
  subscribeToolActivity: jest.fn(() => () => {}),
  subscribeToolsEnabled: jest.fn(() => () => {}),
}));

jest.mock('../../../services/documentService', () => ({
  __esModule: true,
  default: {
    processDocument: jest.fn(),
    onProgress: jest.fn(() => () => {}),
  },
}));

jest.mock('../../../routing/queryRouter', () => ({
  needsOnlineAccess: jest.fn((query: string) => query.includes('weather')),
  executeWebSearchWithRetries: jest.fn(),
  needsLiveWebSearch: jest.fn(() => false),
  routeUserTurn: jest.fn(async () => ({ route: 'direct', stage: 'stage0' })),
}));

jest.mock('../../../services/onlineConsent', () => ({ confirmOnlineTools: jest.fn() }));
import { confirmOnlineTools } from '../../../services/onlineConsent';
import { initializeTools, setToolsEnabled } from '../../../agentCore/toolRuntime';
import { routeUserTurn, executeWebSearchWithRetries } from '../../../routing/queryRouter';
import HomePage from '../HomePage';
import { createSession, saveSession } from '../../../services/chatStorageService';
import LLMService from '../../../services/llmService';
import llmReducer, { AVAILABLE_MODELS, setLoadedModel, syncModelStatus } from '../../../store/slices/llmSlice';
import personalizationReducer from '../../../store/slices/personalizationSlice';
import themeReducer from '../../../store/slices/themeSlice';
import liveTalkReducer from '../../../store/slices/liveTalkSlice';

function collectText(root: TestRenderer.ReactTestInstance): string {
  return root
    .findAllByType(Text)
    .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
    .join('\n');
}

describe('HomePage auto-unload notice and auto-load stage indicator', () => {
  let timingSpy: jest.SpyInstance;
  let springSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    unloadListener = null;
    timingSpy = jest.spyOn(Animated, 'timing').mockImplementation(
      () =>
        ({
          start: (cb?: (result: { finished: boolean }) => void) => cb?.({ finished: true }),
          stop: jest.fn(),
          reset: jest.fn(),
        }) as any,
    );
    springSpy = jest.spyOn(Animated, 'spring').mockImplementation(
      () =>
        ({
          start: (cb?: (result: { finished: boolean }) => void) => cb?.({ finished: true }),
          stop: jest.fn(),
          reset: jest.fn(),
        }) as any,
    );
  });

  afterEach(() => {
    timingSpy.mockRestore();
    springSpy.mockRestore();
  });

  it('displays reason-specific auto-unload notice in chat with disable actions for auto-unload and thermal guard', async () => {
    const store = configureStore({
      reducer: {
        llm: llmReducer,
        personalization: personalizationReducer,
        theme: themeReducer,
        liveTalk: liveTalkReducer,
      },
    });
    const selectedId = store.getState().llm.selectedModelId;
    const model = AVAILABLE_MODELS.find((m) => m.id === selectedId) || AVAILABLE_MODELS[0];
    store.dispatch(
      syncModelStatus({ modelId: model.id, isDownloaded: true, localPath: `/models/${model.fileName}` }),
    );
    store.dispatch(setLoadedModel({ modelId: model.id, backend: 'CPU' }));

    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <Provider store={store}>
          <HomePage />
        </Provider>,
      );
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    });

    expect(unloadListener).not.toBeNull();

    // Trigger thermal auto-unload from native listener
    act(() => {
      unloadListener?.({ modelPath: `/models/${model.fileName}`, reason: 'thermal' });
    });

    expect(store.getState().llm.loadedModelId).toBeNull();
    const noticeText = collectText(tree.root);
    expect(noticeText).toContain('Model unloaded · Thermal protection');
    expect(noticeText).toContain('temperature rose');

    // Disable auto-unload right from chat card
    await act(async () => {
      tree.root.findByProps({ testID: 'chat-disable-auto-unload' }).props.onPress();
      await Promise.resolve();
    });
    expect(store.getState().llm.inferencePrefs.idleUnloadMinutes).toBe(0);
    expect(store.getState().llm.inferencePrefs.unloadOnBackground).toBe(false);
    expect(mockSetLifecycleConfig).toHaveBeenLastCalledWith(0, false, true);

    // Thermal button remains until thermal management is disabled
    await act(async () => {
      tree.root.findByProps({ testID: 'chat-disable-thermal-guard' }).props.onPress();
      await Promise.resolve();
    });
    expect(store.getState().llm.inferencePrefs.thermalGuard).toBe(false);
    expect(mockSetLifecycleConfig).toHaveBeenLastCalledWith(0, false, false);
    expect(tree.root.findAllByProps({ testID: 'chat-auto-unload-notice' })).toHaveLength(0);

    await act(async () => {
      tree.unmount();
    });
  });

  it.each(['approve', 'decline', 'cancel disclosure'])('handles chat search consent once: %s', async choice => {
    const store = configureStore({
      reducer: { llm: llmReducer, personalization: personalizationReducer, theme: themeReducer, liveTalk: liveTalkReducer },
    });
    store.dispatch(setLoadedModel({ modelId: store.getState().llm.selectedModelId, backend: 'CPU' }));
    jest.mocked(createSession).mockImplementationOnce(message => ({
      id: 'weather', title: 'Weather', createdAt: 1, updatedAt: 1, messages: message ? [message] : [],
    }));
    jest.mocked(confirmOnlineTools).mockResolvedValue(choice === 'approve');
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => { tree = TestRenderer.create(<Provider store={store}><HomePage /></Provider>); });
    act(() => tree.root.findByType(TextInput).props.onChangeText('Delhi weather today'));
    await act(async () => {
      tree.root.findByType(TextInput).props.onKeyPress({ nativeEvent: { key: 'Enter' } });
    });
    expect(collectText(tree.root)).toContain('Enable online tools');
    expect(routeUserTurn).not.toHaveBeenCalled();
    expect(confirmOnlineTools).not.toHaveBeenCalled();
    if (choice === 'approve') {
      jest.mocked(routeUserTurn).mockResolvedValueOnce({
        route: 'search', query: 'Delhi weather', subject: 'Delhi', url: '', stage: 'stage1_llm',
      });
      const source = { id: '1', title: 'Delhi', url: 'https://weather.example.org/delhi', fetchedAt: '' };
      jest.mocked(executeWebSearchWithRetries).mockResolvedValueOnce({
        attemptsUsed: 1, sources: [source], toolResult: {
          status: 'ok', sources: [source], content: JSON.stringify({ pages: [{ ...source, text: 'Delhi is sunny, 25°C.' }] }),
        },
      });
      mockGenerate.mockResolvedValueOnce('Sunny, 25°C [1].');
    }
    const { onPress } = tree.root.findByProps({ testID: choice === 'decline' ? 'chat-continue-offline' : 'chat-enable-search' }).props;
    await act(async () => { onPress(); onPress(); });
    expect(confirmOnlineTools).toHaveBeenCalledTimes(choice === 'decline' ? 0 : 1);
    expect(setToolsEnabled).toHaveBeenCalledTimes(choice === 'approve' ? 1 : 0);
    expect(executeWebSearchWithRetries).toHaveBeenCalledTimes(choice === 'approve' ? 1 : 0);
    if (choice === 'approve') {
      expect(mockGenerate.mock.calls[0][0]).toContain('Delhi is sunny');
      expect(mockGenerate.mock.calls[0][0]).not.toContain('https://');
    } else {
      expect(initializeTools).not.toHaveBeenCalled();
      expect(mockGenerate).not.toHaveBeenCalled();
    }
    const calls = jest.mocked(saveSession).mock.calls;
    expect(calls[calls.length - 1][0].messages.map(m => m.role)).toEqual(['user', 'assistant']);
    await act(async () => tree.unmount());
  });

  it('retries overflow with recent context and saves the follow-up once without modifying the question', async () => {
    const store = configureStore({
      reducer: { llm: llmReducer, personalization: personalizationReducer, theme: themeReducer, liveTalk: liveTalkReducer },
    });
    store.dispatch(setLoadedModel({ modelId: store.getState().llm.selectedModelId, backend: 'CPU' }));
    const overflow = 'Status Code: 3. Message: Input token ids are too long. Exceeding the maximum number of tokens allowed: 1043 >= 1024';
    jest.mocked(createSession).mockImplementationOnce(message => ({
      id: 'unanswered', title: 'Cities', createdAt: 1, updatedAt: 1,
      messages: [
        { id: '1', role: 'user', text: 'Name two cities' },
        { id: '2', role: 'assistant', text: 'Delhi and Pune' },
        { id: '3', role: 'user', text: 'Compare them' },
        { id: '4', role: 'assistant', text: overflow },
        ...(message ? [message] : []),
      ],
    }));
    mockGenerate.mockRejectedValueOnce(new Error(overflow)).mockResolvedValueOnce('Comparison');
    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => { tree = TestRenderer.create(<Provider store={store}><HomePage /></Provider>); });
    act(() => tree.root.findByType(TextInput).props.onChangeText('In Hindi'));
    await act(async () => {
      tree.root.findByType(TextInput).props.onKeyPress({ nativeEvent: { key: 'Enter' } });
      await new Promise<void>(resolve => setTimeout(resolve, 20));
    });
    expect(mockGenerate).toHaveBeenCalledTimes(2);
    const retried = mockGenerate.mock.calls[1][0];
    expect(retried).toContain('Compare them');
    expect(retried).toContain('In Hindi');
    expect(retried).not.toContain('Status Code');
    expect(LLMService.configureConversation).toHaveBeenLastCalledWith(expect.objectContaining({
      seedHistory: [{ role: 'user', text: 'Name two cities' }, { role: 'assistant', text: 'Delhi and Pune' }],
    }));
    const writes = jest.mocked(saveSession).mock.calls;
    const saved = writes[writes.length - 1][0].messages;
    expect(saved.map(m => m.text)).toEqual(['Name two cities', 'Delhi and Pune', 'Compare them', overflow, 'In Hindi', 'Comparison']);
    await act(async () => tree.unmount());
  });

  it('shows loading_model task stage in chat while auto-loading an unloaded model before thinking', async () => {
    const store = configureStore({
      reducer: {
        llm: llmReducer,
        personalization: personalizationReducer,
        theme: themeReducer,
        liveTalk: liveTalkReducer,
      },
    });
    const selectedId = store.getState().llm.selectedModelId;
    const model = AVAILABLE_MODELS.find((m) => m.id === selectedId) || AVAILABLE_MODELS[0];
    store.dispatch(
      syncModelStatus({ modelId: model.id, isDownloaded: true, localPath: `/models/${model.fileName}` }),
    );

    let resolveLoad!: (res: { actualBackend: string }) => void;
    mockLoadModel.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    );
    mockGenerate.mockResolvedValueOnce('Hello back');

    let tree!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = TestRenderer.create(
        <Provider store={store}>
          <HomePage />
        </Provider>,
      );
      for (let i = 0; i < 6; i += 1) {
        await Promise.resolve();
      }
    });

    act(() => {
      tree.root.findByType(TextInput).props.onChangeText('Hello');
    });

    await act(async () => {
      tree.root.findByType(TextInput).props.onKeyPress({ nativeEvent: { key: 'Enter' } });
      for (let i = 0; i < 15; i += 1) {
        await Promise.resolve();
      }
    });

    // While loadModel promise is pending, loading_model stage is rendered in chat
    expect(mockLoadModel).toHaveBeenCalledTimes(1);
    const loadingStageText = collectText(tree.root.findByProps({ testID: 'mock-chat-tool-activity' }));
    expect(loadingStageText).toContain(`loading_model:Loading ${model.name}`);

    await act(async () => {
      resolveLoad({ actualBackend: 'CPU' });
      for (let i = 0; i < 20; i += 1) {
        await Promise.resolve();
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    });

    expect(mockGenerate).toHaveBeenCalledTimes(1);
    expect(collectText(tree.root)).toContain('Hello back');

    await act(async () => {
      tree.unmount();
    });
  });
});
