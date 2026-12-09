import React from 'react';
import { Alert } from 'react-native';
import { configureStore } from '@reduxjs/toolkit';
import { Provider } from 'react-redux';
import ReactTestRenderer, { act, ReactTestInstance } from 'react-test-renderer';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
  },
}));

jest.mock('react-native-haptic-feedback', () => ({
  __esModule: true,
  default: {
    trigger: jest.fn(),
  },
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

let mockThemeMode: 'dark' | 'light' = 'dark';
jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: mockThemeMode,
    colors: {
      background: '#16171B',
      card: '#22242B',
      text: '#FFF',
      secondaryText: '#9A9CA5',
      border: '#2C2E36',
      primary: '#10A37F',
      error: '#FF453A',
      success: '#30D158',
    },
  }),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: {
      View,
    },
    Easing: {
      linear: jest.fn(),
      inOut: () => jest.fn(),
      out: () => jest.fn(),
      cubic: jest.fn(),
      ease: jest.fn(),
    },
    cancelAnimation: jest.fn(),
    interpolate: (val: number, _input: number[], output: number[]) =>
      val <= 0 ? output[0] : output[1],
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withRepeat: (val: number) => val,
    withSpring: (val: number) => val,
  };
});

jest.mock('react-native-svg', () => {
  const mockReact = require('react');
  const { View } = require('react-native');
  const mockSvg = (props: Record<string, unknown>) => mockReact.createElement(View, props);
  return {
    __esModule: true,
    default: mockSvg,
    Svg: mockSvg,
    Path: mockSvg,
    Circle: mockSvg,
    Rect: mockSvg,
  };
});

const mockSetAssistantConfig = jest.fn(async (_cfg: any) => {});
const mockSaveLanguagePreference = jest.fn(async (_lang: string) => {});
const mockSetLanguage = jest.fn(async (_lang: string) => {});

jest.mock('../../services/liveAudioService', () => ({
  __esModule: true,
  default: {
    isSupported: () => true,
    getAssistantSystemStatus: jest.fn(async () => ({
      assistantMode: 'STOPPED',
      standbyPaused: false,
      canStreamPipeStt: true,
      isDefaultAssistant: false,
      isIgnoringBatteryOptimizations: true,
    })),
    getAssistantConfig: jest.fn(async () => null),
    getCapabilities: jest.fn(async () => null),
    setAssistantConfig: (cfg: any) => mockSetAssistantConfig(cfg),
    buildSpokenInstructions: jest.fn(() => 'Spoken instructions'),
    saveLanguagePreference: (lang: string) => mockSaveLanguagePreference(lang),
    setLanguage: (lang: string) => mockSetLanguage(lang),
    onTtsDownloadProgress: jest.fn(() => () => {}),
    onTtsConfigChanged: jest.fn(() => () => {}),
    openDefaultAssistantSettings: jest.fn(async () => {}),
    requestAddQuickSettingsTile: jest.fn(async () => 'added'),
    requestIgnoreBatteryOptimizations: jest.fn(async () => {}),
  },
}));

jest.mock('../../agentCore/toolRuntime', () => ({
  getToolsEnabled: jest.fn(async () => false),
  setToolsEnabled: jest.fn(async () => {}),
  subscribeToolsEnabled: jest.fn(() => () => {}),
  syncAssistantToolCatalog: jest.fn(async () => {}),
}));

import AssistantSettingsSection from '../AssistantSettingsSection';
import llmReducer from '../../store/slices/llmSlice';
import liveTalkReducer from '../../store/slices/liveTalkSlice';

function collectText(root: ReactTestInstance): string {
  const chunks: string[] = [];
  const walk = (node: ReactTestInstance) => {
    for (const child of node.children) {
      if (typeof child === 'string' || typeof child === 'number') {
        chunks.push(String(child));
      } else {
        walk(child);
      }
    }
  };
  walk(root);
  return chunks.join(' ').replace(/\s+/g, ' ');
}

describe('AssistantSettingsSection Monochrome Controls', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockThemeMode = 'dark';
  });

  it('renders embedded monochrome controls, segmented pills, and picker modals cleanly', async () => {
    const store = configureStore({
      reducer: {
        llm: llmReducer,
        liveTalk: liveTalkReducer,
      },
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <AssistantSettingsSection embedded={true} />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = collectText(tree.root);
    expect(text).toContain('Hands-Free Assistant Mode');
    expect(text).toContain('Wake on "Hey Assistant"');
    expect(text).toContain('Spoken Language');
    expect(text).toContain('Standby Auto-Sleep Timeout');

    // Change Spoken Language & Standby Timeout via MonochromeSegmentedPills
    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: 'हिन्दी' }).props.onPress();
      await Promise.resolve();
    });
    expect(mockSaveLanguagePreference).toHaveBeenCalledWith('hi');
    expect(mockSetLanguage).toHaveBeenCalledWith('hi');
    expect(store.getState().liveTalk.language).toBe('hi');

    await act(async () => {
      tree.root.findByProps({ accessibilityLabel: '60s' }).props.onPress();
      await Promise.resolve();
    });
    expect(store.getState().liveTalk.assistantConfig.standbyTimeoutSec).toBe(60);
    expect(mockSetAssistantConfig).toHaveBeenCalled();

    // Open and close Default Assistant Model modal dropdown
    act(() => {
      const selectModelRow = tree.root
        .findAll(n => typeof n.props?.onPress === 'function' && collectText(n).includes('Tap to choose an offline model'))[0];
      selectModelRow.props.onPress();
    });
    expect(collectText(tree.root)).toContain('No downloaded chat models found');

    const modelModal = tree.root.findAllByType(require('react-native').Modal)[0];
    act(() => {
      modelModal.props.onRequestClose();
    });

    // Light mode renders cleanly too
    mockThemeMode = 'light';
    act(() => {
      tree.update(
        <Provider store={store}>
          <AssistantSettingsSection embedded={false} />
        </Provider>,
      );
    });
    expect(collectText(tree.root)).toContain('Hands-Free Assistant Mode');

    // Guard against disabling both wake phrases simultaneously
    const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    const switches = tree.root.findAllByType(require('react-native').Switch);
    // Switches order: Master Enable (0), Wake Hey (1), Wake Hello (2)
    await act(async () => {
      await switches[1].props.onValueChange(false);
    });
    expect(store.getState().liveTalk.assistantConfig.wakeHeyAssistant).toBe(false);
    await act(async () => {
      await switches[2].props.onValueChange(false);
    });
    expect(alertSpy).toHaveBeenCalledWith(
      'Wake Phrase Required',
      expect.any(String),
    );
    alertSpy.mockRestore();

    act(() => {
      tree.unmount();
    });
  });
});
