import React from 'react';
import { Alert, Dimensions, Text } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import ReactTestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockThemeMode: 'dark' | 'light' = 'dark';

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
  },
}));

const mockClipboardSetString = jest.fn();
jest.mock('@react-native-clipboard/clipboard', () => ({
  __esModule: true,
  default: {
    setString: (val: string) => mockClipboardSetString(val),
  },
}));

jest.mock('../../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: mockThemeMode,
    colors:
      mockThemeMode === 'dark'
        ? {
            background: '#16171B',
            card: '#22242B',
            text: '#FFF',
            secondaryText: '#9A9CA5',
            border: '#2C2E36',
            primary: '#10A37F',
            error: '#FF453A',
            success: '#30D158',
          }
        : {
            background: '#F8F9FA',
            card: '#E9EBEF',
            text: '#111827',
            secondaryText: '#6B7280',
            border: '#E2E4E9',
            primary: '#10A37F',
            error: '#FF3B30',
            success: '#34C759',
          },
  }),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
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
  const { View } = require('react-native');
  class MockSvgElement extends mockReact.Component<Record<string, unknown>> {
    render() {
      return mockReact.createElement(View, this.props, this.props.children);
    }
  }
  return {
    __esModule: true,
    default: MockSvgElement,
    Svg: MockSvgElement,
    Path: MockSvgElement,
    Circle: MockSvgElement,
    Rect: MockSvgElement,
  };
});

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: {
      View,
    },
    Easing: {
      out: () => jest.fn(),
      cubic: jest.fn(),
      bezier: () => jest.fn(),
    },
    Extrapolation: {
      CLAMP: 'clamp',
    },
    cancelAnimation: jest.fn(),
    interpolate: (val: number, _input: number[], output: number[]) =>
      val <= 0 ? output[0] : output[1],
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withSpring: (val: number) => val,
  };
});

const mockGetModelsDirectory = jest.fn(async () => '/data/user/0/ai.aotg.mobile/files/models');
const mockGetCacheSizeBytes = jest.fn(async () => 536870912); // 512.0 MB
const mockClearAppCache = jest.fn(async () => 0);
const mockSetLifecycleConfig = jest.fn(async (_idle: number, _bg: boolean, _thermal: boolean) => true);
const mockGetThermalStatus = jest.fn(async () => ({
  status: 1,
  label: 'Warm',
  headroom: 0.85,
  isThrottling: false,
  isSevere: false,
}));
const mockUnloadModel = jest.fn(async () => true);
const mockResetConversation = jest.fn(async () => true);
jest.mock('../../../services/llmService', () => ({
  __esModule: true,
  default: {
    getModelsDirectory: () => mockGetModelsDirectory(),
    getCacheSizeBytes: () => mockGetCacheSizeBytes(),
    clearAppCache: () => mockClearAppCache(),
    setLifecycleConfig: (idleMinutes: number, unloadInBackground: boolean, thermalGuard: boolean) =>
      mockSetLifecycleConfig(idleMinutes, unloadInBackground, thermalGuard),
    getThermalStatus: () => mockGetThermalStatus(),
    onThermalStateChanged: jest.fn(() => () => {}),
    unloadModel: () => mockUnloadModel(),
    resetConversation: () => mockResetConversation(),
  },
}));

const mockLoadSessions = jest.fn(async () => [
  { id: 'sess_1', title: 'Chat 1', createdAt: 1, updatedAt: 1, messages: [] },
]);
const mockDeleteSession = jest.fn(async (_id: string) => {});
const mockClearAllSessions = jest.fn(async () => {});
jest.mock('../../../services/chatStorageService', () => ({
  loadSessions: () => mockLoadSessions(),
  loadSessionIndex: () => mockLoadSessions(),
  deleteSession: (id: string) => mockDeleteSession(id),
  clearAllSessions: () => mockClearAllSessions(),
  subscribeSessionChanges: jest.fn(() => () => {}),
}));

jest.mock('../../../agentCore/toolRuntime', () => ({
  areToolsAvailable: true,
  getToolsEnabled: jest.fn(async () => true),
  subscribeToolsEnabled: jest.fn(() => () => {}),
}));

jest.mock('../../../components/AgentToolSettings', () => {
  const mockReact = require('react');
  const { View, Text } = require('react-native');
  return function MockAgentToolSettings() {
    return mockReact.createElement(
      View,
      { testID: 'mock-agent-tool-settings' },
      mockReact.createElement(Text, null, 'Online tools in chat and LiveTalk'),
    );
  };
});

jest.mock('../../../components/AssistantSettingsSection', () => {
  const mockReact = require('react');
  const { View, Text } = require('react-native');
  return function MockAssistantSettingsSection() {
    return mockReact.createElement(
      View,
      { testID: 'mock-assistant-settings' },
      mockReact.createElement(Text, null, 'Hands-free mode'),
    );
  };
});

import SettingsPage from '../SettingsPage';
import AsyncStorage from '@react-native-async-storage/async-storage';
import llmReducer, {
  DEFAULT_INFERENCE_PREFS,
  loadPersistedInferencePrefs,
  setLoadedModel,
  syncModelStatus,
} from '../../../store/slices/llmSlice';
import themeReducer from '../../../store/slices/themeSlice';
import liveTalkReducer from '../../../store/slices/liveTalkSlice';
import personalizationReducer from '../../../store/slices/personalizationSlice';
import assistantProfilesReducer from '../../../store/slices/assistantProfilesSlice';

function createTestStore() {
  const store = configureStore({
    reducer: {
      llm: llmReducer,
      theme: themeReducer,
      liveTalk: liveTalkReducer,
      personalization: personalizationReducer,
      pal: assistantProfilesReducer,
    },
  });
  store.dispatch(
    syncModelStatus({
      modelId: 'gemma-4-e2b-it-litert-lm',
      isDownloaded: true,
      localPath: '/data/local/tmp/gemma.litertlm',
    }),
  );
  return store;
}

function collectText(root: ReactTestInstance): string {
  const parts: string[] = [];
  const walk = (node: ReactTestInstance) => {
    for (const child of node.children) {
      if (typeof child === 'string' || typeof child === 'number') {
        parts.push(String(child));
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return parts.join(' ').replace(/\s+/g, ' ');
}

describe('SettingsPage Monochrome Glass Redesign', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockThemeMode = 'dark';
    act(() => {
      Dimensions.set({
        window: { width: 390, height: 844, scale: 2, fontScale: 1 },
      });
    });
  });

  it('removes dead controls and groups settings into 5 collapsible categories', async () => {
    const store = createTestStore();
    const onBack = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={onBack} />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const initialText = collectText(tree.root);
    // All 7 category titles exist
    expect(initialText).toContain('Appearance');
    expect(initialText).toContain('Personalization and memory');
    expect(initialText).toContain('Reasoning and context');
    expect(initialText).toContain('Model settings');
    expect(initialText).toContain('Voice and hands-free controls');
    expect(initialText).toContain('Online tools');
    expect(initialText).toContain('Data and privacy');
    expect(initialText).not.toContain('Android Accessibility Service');

    // Every category heading uses consistent typography without auto-shrinking
    const headingTitles = tree.root
      .findAllByType(Text)
      .filter(
        node =>
          typeof node.props?.children === 'string' &&
          [
            'Appearance',
            'Personalization and memory',
            'Reasoning and context',
            'Model settings',
            'Voice and hands-free controls',
            'Online tools',
            'Data and privacy',
          ].includes(node.props.children),
      );
    expect(headingTitles.length).toBe(7);
    headingTitles.forEach(node => {
      expect(node.props.adjustsFontSizeToFit).toBeUndefined();
    });

    // Default expanded state shows AI Engine controls
    expect(tree.root.findByProps({ testID: 'settings-category-body-engine' }).props.accessibilityElementsHidden).toBe(false);
    expect(tree.root.findByProps({ testID: 'settings-category-body-appearance' }).props.accessibilityElementsHidden).toBe(true);

    // Dead / unusable settings must never appear
    expect(initialText).not.toContain('Token Generation Cadence');
    expect(initialText).not.toContain('Code Block Syntax Highlighting');
    expect(initialText).not.toContain('Action Execution Delay');
    expect(initialText).not.toContain('Clear RAG Cache');
    expect(initialText).not.toContain('45 TOPS');

    act(() => {
      tree.root.findByProps({ testID: 'settings-back-btn' }).props.onPress();
    });
    expect(onBack).toHaveBeenCalledTimes(1);

    act(() => {
      tree.unmount();
    });
  });

  it('expands accordions smoothly and updates Redux theme and inference prefs', async () => {
    const store = createTestStore();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} />
        </Provider>,
      );
      await Promise.resolve();
    });

    // Expand Appearance and select Dark pill
    const appearanceTrigger = tree.root
      .findByProps({ testID: 'settings-category-appearance' })
      .findByProps({ accessibilityRole: 'button' });
    act(() => {
      appearanceTrigger.props.onPress();
    });
    expect(tree.root.findByProps({ testID: 'settings-category-body-appearance' })).toBeDefined();

    const darkBtn = tree.root.findByProps({ accessibilityLabel: 'Dark' });
    act(() => {
      darkBtn.props.onPress();
    });
    expect(store.getState().theme.themeMode).toBe('dark');

    // Update AI Engine controls (NPU, 8192, 0.2 Exact, Detailed, 1024 Tokens)
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Backend NPU' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: '8192' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'Temperature 0.2 Exact' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: 'Detailed' }).props.onPress();
      tree.root.findByProps({ accessibilityLabel: '1024 Tokens' }).props.onPress();
    });

    expect(store.getState().llm.preferredBackend).toBe('NPU');
    expect(store.getState().llm.inferencePrefs.contextCap).toBe(8192);
    expect(store.getState().llm.inferencePrefs.temperature).toBe(0.2);
    expect(store.getState().llm.inferencePrefs.responseTone).toBe('detailed');
    expect(store.getState().llm.inferencePrefs.documentChunkSize).toBe(1024);

    // Trigger sliding pill layout measurement safely
    const chunkGroup = tree.root
      .findByProps({ accessibilityLabel: 'Document section size' })
      .find(n => typeof n.props?.onLayout === 'function');
    act(() => {
      chunkGroup.props.onLayout({ nativeEvent: { layout: { width: 320 } } });
    });

    act(() => {
      tree.unmount();
    });
  });

  it('handles Voice, Tools/Accessibility, Storage copy & purge, Reset, Light mode, and Tablet layout', async () => {
    mockThemeMode = 'light';
    act(() => {
      Dimensions.set({
        window: { width: 1024, height: 768, scale: 2, fontScale: 1 },
      });
    });

    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const store = createTestStore();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    // Open Voice, Agent, and Storage accordions
    act(() => {
      tree.root
        .findByProps({ testID: 'settings-category-voice' })
        .findAllByProps({ accessibilityRole: 'button' })[0]
        .props.onPress();
      tree.root
        .findByProps({ testID: 'settings-category-agent' })
        .findAllByProps({ accessibilityRole: 'button' })[0]
        .props.onPress();
      tree.root
        .findByProps({ testID: 'settings-category-storage' })
        .findAllByProps({ accessibilityRole: 'button' })[0]
        .props.onPress();
    });

    const text = collectText(tree.root);
    expect(text).toContain('Hands-free mode');
    expect(text).toContain('Online tools in chat and LiveTalk');
    expect(text).toContain('1 Model');
    expect(text).toContain('/data/user/0/ai.aotg.mobile/files/models');

    // Copy Model folder path
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Copy model folder path' }).props.onPress();
    });
    expect(mockClipboardSetString).toHaveBeenCalledWith('/data/user/0/ai.aotg.mobile/files/models');

    // Delete all chats confirmation executes atomic clearAllSessions
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Delete all chats' }).props.onPress();
    });
    expect(alertSpy).toHaveBeenCalled();
    const purgeArgs = alertSpy.mock.calls[0];
    const confirmPurgeBtn = purgeArgs[2]?.find((b) => b.text === 'Delete all chats');
    await act(async () => {
      await confirmPurgeBtn?.onPress?.();
    });
    expect(mockClearAllSessions).toHaveBeenCalledTimes(1);

    // Reset Defaults confirmation resets Redux state
    act(() => {
      tree.root.findByProps({ testID: 'settings-reset-btn' }).props.onPress();
    });
    const resetArgs = alertSpy.mock.calls[alertSpy.mock.calls.length - 1];
    const confirmResetBtn = resetArgs[2]?.find((b) => b.text === 'Reset Defaults');
    act(() => {
      confirmResetBtn?.onPress?.();
    });
    expect(store.getState().theme.themeMode).toBe('system');
    expect(store.getState().llm.preferredBackend).toBe('AUTO');
    expect(store.getState().llm.inferencePrefs).toEqual(DEFAULT_INFERENCE_PREFS);

    alertSpy.mockRestore();
    act(() => {
      tree.unmount();
    });
  });

  it('opens Personalization & Memory section directly and supports profile editing and memory CRUD', async () => {
    const store = createTestStore();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="personalization" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(tree.root.findByProps({ testID: 'settings-category-body-personalization' })).toBeDefined();

    // Verify Saved Memories header column constrains width alongside "+ Add" button (no horizontal text overflow)
    const addMemoryBtn = tree.root.findByProps({ testID: 'personalization-add-memory-btn' });
    const memoriesHeaderRow = addMemoryBtn.parent;
    const memoriesTitleCol = memoriesHeaderRow?.children[0] as ReactTestInstance | undefined;
    const colStyle = Object.assign({}, ...[memoriesTitleCol?.props?.style].flat(3).filter(Boolean));
    expect(colStyle.flex).toBe(1);
    expect(colStyle.minWidth).toBe(0);

    const persText = collectText(tree.root);
    expect(persText).toContain('Preferred name');
    expect(persText).toContain('Assistant profiles');
    expect(persText).toContain('General assistant');
    expect(persText).toContain('In use');

    // Update name, role, and custom instructions, then save
    act(() => {
      tree.root.findByProps({ testID: 'personalization-name-input' }).props.onChangeText('Ashish');
      tree.root.findByProps({ testID: 'personalization-role-input' }).props.onChangeText('Android & RN Engineer');
      tree.root.findByProps({ testID: 'personalization-instructions-input' }).props.onChangeText('Prefer TypeScript.');
    });
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Save Personalization Profile' }).props.onPress();
    });

    expect(store.getState().personalization.displayName).toBe('Ashish');
    expect(store.getState().personalization.roleOrContext).toBe('Android & RN Engineer');
    expect(store.getState().personalization.customInstructions).toBe('Prefer TypeScript.');

    // Add a manual memory via modal
    act(() => {
      tree.root.findByProps({ testID: 'personalization-add-memory-btn' }).props.onPress();
    });
    act(() => {
      tree.root.findByProps({ testID: 'memory-modal-text-input' }).props.onChangeText('Uses SQLite FTS4 for search');
    });
    act(() => {
      tree.root.findByProps({ testID: 'memory-modal-save-btn' }).props.onPress();
    });
    expect(store.getState().personalization.memories).toHaveLength(1);
    expect(collectText(tree.root)).toContain('Uses SQLite FTS4 for search');

    // Toggle pin & delete
    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Pin memory Uses SQLite FTS4 for search' }).props.onPress();
    });
    expect(store.getState().personalization.memories[0].pinned).toBe(true);

    // Clear all memories confirmation
    act(() => {
      tree.root.findByProps({ testID: 'personalization-clear-memories-btn' }).props.onPress();
    });
    const clearArgs = alertSpy.mock.calls[0];
    const confirmClearBtn = clearArgs[2]?.find((b) => b.text === 'Delete all');
    act(() => {
      confirmClearBtn?.onPress?.();
    });
    expect(store.getState().personalization.memories).toEqual([]);

    alertSpy.mockRestore();
    act(() => {
      tree.unmount();
    });
  });

  it('displays formatted App Cache footprint and clears ephemeral cache on confirmation', async () => {
    const store = createTestStore();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="storage" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(collectText(tree.root)).toContain('512.0 MB');
    expect(collectText(tree.root)).toContain('Share chat backup');
    expect(collectText(tree.root)).toContain('Share personalization backup');
    expect(collectText(tree.root)).not.toContain('No such repeat');

    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'Clear App Cache' }).props.onPress();
    });

    expect(alertSpy).toHaveBeenCalledWith(
      'Clear App Cache',
      expect.stringContaining('Downloaded models and saved chat attachments will not be removed'),
      expect.any(Array),
    );
    const confirmBtn = alertSpy.mock.calls[0]?.[2]?.find((b) => b.text === 'Clear Cache');
    await act(async () => {
      await confirmBtn?.onPress?.();
      await Promise.resolve();
    });

    expect(mockClearAppCache).toHaveBeenCalledTimes(1);
    expect(collectText(tree.root)).toContain('0.0 MB');

    alertSpy.mockRestore();
    act(() => {
      tree.unmount();
    });
  });

  it('migrates persisted inferencePrefs safely and updates idle/thermal engine controls', async () => {
    const mockedStorage = jest.mocked(AsyncStorage);
    mockedStorage.getItem.mockResolvedValueOnce(
      JSON.stringify({ contextCap: 2048, temperature: 0.5, responseTone: 'detailed' }),
    );
    const migrated = await loadPersistedInferencePrefs();
    expect(migrated).toEqual({
      ...DEFAULT_INFERENCE_PREFS,
      contextCap: 2048,
      temperature: 0.5,
      responseTone: 'detailed',
      idleUnloadMinutes: 2,
      unloadOnBackground: true,
      thermalGuard: true,
    });

    const store = createTestStore();
    store.dispatch(setLoadedModel({ modelId: 'gemma-4-e2b-it-litert-lm', backend: 'GPU' }));

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="engine" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(collectText(tree.root)).toContain('Unload idle models');
    expect(collectText(tree.root)).toContain('Heat protection');
    expect(collectText(tree.root)).toContain('Warm');

    act(() => {
      tree.root.findByProps({ accessibilityLabel: '1 min' }).props.onPress();
    });
    expect(store.getState().llm.inferencePrefs.idleUnloadMinutes).toBe(1);
    expect(mockSetLifecycleConfig).toHaveBeenCalledWith(1, true, true);

    act(() => {
      tree.root
        .findByProps({ testID: 'settings-category-body-engine' })
        .findAllByProps({ accessibilityLabel: 'Off' })[0]
        .props.onPress();
    });
    expect(store.getState().llm.inferencePrefs.idleUnloadMinutes).toBe(0);

    await act(async () => {
      await tree.root.findByProps({ testID: 'settings-unload-model-btn' }).props.onPress();
    });
    expect(mockUnloadModel).toHaveBeenCalledTimes(1);
    expect(store.getState().llm.loadedModelId).toBeNull();

    act(() => {
      tree.unmount();
    });
  });

  it('renders non-redundant Reasoning & Context section for thinking mode and live context reset', async () => {
    const store = createTestStore();
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="generation" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const generationBody = tree.root.findByProps({ testID: 'settings-category-body-generation' });
    expect(generationBody.props.accessibilityElementsHidden).toBe(false);
    expect(generationBody.findAllByProps({ accessibilityLabel: 'Quick Temperature 0.2' })).toHaveLength(0);
    expect(generationBody.findAllByProps({ accessibilityLabel: 'Quick Cap 4K' })).toHaveLength(0);
    expect(generationBody.findAllByProps({ accessibilityLabel: 'Quick Tone Concise' })).toHaveLength(0);

    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Quick Thinking On' }).props.onPress();
    });
    expect(store.getState().llm.inferencePrefs.thinkingEnabled).toBe(true);

    await act(async () => {
      await tree.root.findByProps({ accessibilityLabel: 'Reset model session' }).props.onPress();
    });
    expect(mockResetConversation).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith(
      'Model session reset',
      'Model session reset. Your messages are still here.',
    );

    mockResetConversation.mockResolvedValueOnce(false);
    await act(async () => {
      await tree.root.findByProps({ accessibilityLabel: 'Reset model session' }).props.onPress();
    });
    expect(alertSpy).toHaveBeenCalledWith(
      'Couldn’t reset the model session',
      'Check that a model is loaded and try again.',
    );

    alertSpy.mockRestore();
    act(() => {
      tree.unmount();
    });
  });

  it('shows Folder unavailable and disables copy when models directory lookup fails', async () => {
    mockGetModelsDirectory.mockResolvedValueOnce('');
    const store = createTestStore();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="storage" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = collectText(tree.root);
    expect(text).toContain('Folder unavailable');
    expect(text).not.toContain('/data/user/0/ai.aotg.mobile/files/models');
    const copyBtn = tree.root.findByProps({ accessibilityLabel: 'Copy model folder path' });
    expect(copyBtn.props.disabled).toBe(true);
    mockClipboardSetString.mockClear();
    copyBtn.props.onPress();
    expect(mockClipboardSetString).not.toHaveBeenCalled();

    act(() => {
      tree.unmount();
    });
  });

  it('supports Liquid Glass preset and Frosted + Transparency sliders in Appearance', async () => {
    const store = createTestStore();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <SettingsPage onBack={jest.fn()} initialCategory="appearance" />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const initialText = collectText(tree.root);
    expect(initialText).toContain('Theme style');
    expect(initialText).toContain('Liquid Glass');
    expect(initialText).toContain('Frosted effect');
    expect(initialText).toContain('Transparency');
    expect(tree.root.findByProps({ testID: 'settings-frosted-value' }).props.children).toBe('50%');
    expect(tree.root.findByProps({ testID: 'settings-transparency-value' }).props.children).toBe('50%');

    const frostedSlider = tree.root.findByProps({ testID: 'settings-slider-frosted' });
    const transparencySlider = tree.root.findByProps({ testID: 'settings-slider-transparency' });

    act(() => {
      frostedSlider.props.onLayout({ nativeEvent: { layout: { width: 222 } } });
      transparencySlider.props.onLayout({ nativeEvent: { layout: { width: 222 } } });
    });

    act(() => {
      frostedSlider.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
    });
    expect(store.getState().theme.glassIntensity).toBe(1.1);
    expect(tree.root.findByProps({ testID: 'settings-frosted-value' }).props.children).toBe('55%');

    const makeTouchEvent = (locationX: number, active: boolean) => ({
      nativeEvent: {
        locationX,
        locationY: 16,
        pageX: locationX,
        pageY: 16,
        touches: [],
        timestamp: active ? 10 : 20,
      },
      touchHistory: {
        touchBank: [
          {
            touchActive: active,
            startPageX: locationX,
            startPageY: 16,
            currentPageX: locationX,
            currentPageY: 16,
            startTimeStamp: 10,
            currentTimeStamp: active ? 10 : 20,
          },
        ],
        numberActiveTouches: active ? 1 : 0,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: active ? 10 : 20,
      },
    });

    act(() => {
      frostedSlider.props.onResponderGrant(makeTouchEvent(211, true));
      frostedSlider.props.onResponderRelease(makeTouchEvent(211, false));
    });
    expect(store.getState().theme.glassIntensity).toBe(2);
    expect(tree.root.findByProps({ testID: 'settings-frosted-value' }).props.children).toBe('100%');

    act(() => {
      transparencySlider.props.onAccessibilityAction({ nativeEvent: { actionName: 'decrement' } });
    });
    expect(store.getState().theme.glassTransparency).toBe(0.9);
    expect(tree.root.findByProps({ testID: 'settings-transparency-value' }).props.children).toBe('45%');

    act(() => {
      transparencySlider.props.onResponderGrant(makeTouchEvent(11, true));
      transparencySlider.props.onResponderRelease(makeTouchEvent(11, false));
    });
    expect(store.getState().theme.glassTransparency).toBe(0);
    expect(tree.root.findByProps({ testID: 'settings-transparency-value' }).props.children).toBe('0%');

    act(() => {
      tree.unmount();
    });
  });
});
