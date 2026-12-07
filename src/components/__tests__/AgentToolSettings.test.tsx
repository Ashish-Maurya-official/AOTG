import React from 'react';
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

const mockSaveSource = jest.fn(async (_url: string) => 'Saved 1 source');
const mockListSources = jest.fn(async () =>
  JSON.stringify([
    { url: 'https://example.org/news', title: 'Example News', fetchedAt: '2026-12-07T10:00:00Z' },
  ]),
);
const mockSourceStatus = jest.fn(async () => '1 saved');
const mockClearSources = jest.fn(async () => {});
const mockDeleteSource = jest.fn(async (_url: string) => {});

jest.mock('../../native/turbo_modules/AgentTools/NativeAgentTools', () => ({
  __esModule: true,
  default: {
    saveSource: (url: string) => mockSaveSource(url),
    listSources: () => mockListSources(),
    sourceStatus: () => mockSourceStatus(),
    clearSources: () => mockClearSources(),
    deleteSource: (url: string) => mockDeleteSource(url),
  },
}));

const mockSetToolsEnabled = jest.fn(async (_val: boolean) => {});
jest.mock('../../agentCore/toolRuntime', () => {
  const WebSettings = require('../../plugins/web/settings').default;
  return {
    areToolsAvailable: true,
    getToolsEnabled: jest.fn(async () => true),
    setToolsEnabled: (val: boolean) => mockSetToolsEnabled(val),
    initializeTools: jest.fn(async () => ({
      getPlugins: () => [{ id: 'web', Settings: WebSettings }],
    })),
  };
});

import AgentToolSettings from '../AgentToolSettings';
import llmReducer from '../../store/slices/llmSlice';

function collectText(root: ReactTestInstance): string {
  const out: string[] = [];
  const walk = (n: ReactTestInstance) => {
    for (const c of n.children) {
      if (typeof c === 'string' || typeof c === 'number') out.push(String(c));
      else walk(c);
    }
  };
  walk(root);
  return out.join(' ').replace(/\s+/g, ' ');
}

describe('AgentToolSettings & WebSettings Monochrome UI', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockThemeMode = 'dark';
  });

  it('renders embedded AgentToolSettings and WebSettings cleanly across Dark and Light modes', async () => {
    const store = configureStore({
      reducer: {
        llm: llmReducer,
      },
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <AgentToolSettings embedded={true} />
        </Provider>,
      );
      await Promise.resolve();
      await Promise.resolve();
    });

    const text = collectText(tree.root);
    expect(text).toContain('Online tools in chat and LiveTalk');
    expect(text).toContain('Save page in background');
    expect(text).toContain('Example News');
    expect(text).toContain('Refresh saved sources');
    expect(text).toContain('/32)');

    // Queue a saved URL
    const input = tree.root.findByProps({ accessibilityLabel: 'Website to save' });
    act(() => {
      input.props.onChangeText('https://example.org/guide');
    });
    const saveBtn = tree.root.findAll(
      n => typeof n.props?.onPress === 'function' && collectText(n).includes('Save page in background'),
    )[0];
    await act(async () => {
      await saveBtn.props.onPress();
    });
    expect(mockSaveSource).toHaveBeenCalledWith('https://example.org/guide');

    // Toggle online tools switch
    const sw = tree.root.findByType(require('react-native').Switch);
    await act(async () => {
      await sw.props.onValueChange(false);
    });
    expect(mockSetToolsEnabled).toHaveBeenCalledWith(false);

    mockThemeMode = 'light';
    act(() => {
      tree.update(
        <Provider store={store}>
          <AgentToolSettings embedded={false} />
        </Provider>,
      );
    });
    expect(collectText(tree.root)).toContain('Online tools in chat and LiveTalk');

    act(() => {
      tree.unmount();
    });
  });
});
