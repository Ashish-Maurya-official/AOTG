import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Image, Text } from 'react-native';
import AgentToolActivity from '../AgentToolActivity';
jest.mock('../../agentCore/toolRuntime', () => ({
  subscribeToolsEnabled: (listener: (value: boolean) => void) => { listener(true); return () => {}; },
}));

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock('../../theme/ThemeProvider', () => ({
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
      inOut: () => jest.fn(),
      ease: jest.fn(),
    },
    interpolate: (_v: number, _i: number[], out: number[]) => out[0] ?? 0,
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withRepeat: (val: number) => val,
    withSequence: (...vals: number[]) => vals[vals.length - 1],
    cancelAnimation: jest.fn(),
  };
});

function collectText(root: TestRenderer.ReactTestInstance): string {
  return root
    .findAllByType(Text)
    .map((node) => {
      const ch = node.props.children;
      if (Array.isArray(ch)) return ch.join('');
      return ch != null ? String(ch) : '';
    })
    .join(' ');
}

describe('Visiting {website icon} {url} realtime indicator', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T10:30:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('renders "Visiting {website icon} {url}" in chat and live modes and steps through every queued URL without skipping bursts', () => {
    const sites = [
      { url: 'https://reactnative.dev/docs/getting-started', iconUrl: 'https://reactnative.dev/img/favicon.ico' },
      { url: 'https://kotlinlang.org/docs/coroutines-overview.html' },
      { url: 'https://sqlite.org/fts3.html', iconUrl: 'https://sqlite.org/favicon.ico' },
    ];

    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'req_visit_1',
            generationId: 'turn_visit_1',
            toolName: 'web_search',
            stage: 'visit_website',
            statusLabel: 'Exploring multiple sources',
            activeUrl: sites[2].url,
            activeIconUrl: sites[2].iconUrl,
            visitingSites: sites,
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });

    // First queued site displays immediately with Reading from + WebsiteFavicon + URL
    const visitingRow = tree.root.findByProps({ testID: 'visiting-website-row' });
    expect(visitingRow).toBeDefined();
    expect(collectText(tree.root)).toContain('Reading from');
    expect(collectText(tree.root)).toContain(sites[0].url);
    expect(tree.root.findByType(Image).props.source).toEqual({ uri: sites[0].iconUrl });

    // Pacing steps smoothly to second site without dropping it (falls back to host /favicon.ico when iconUrl omitted)
    act(() => {
      jest.advanceTimersByTime(115);
    });
    expect(collectText(tree.root)).toContain(sites[1].url);
    expect(tree.root.findByType(Image).props.source).toEqual({
      uri: 'https://kotlinlang.org/favicon.ico',
    });

    // Next step advances to third site
    act(() => {
      jest.advanceTimersByTime(115);
    });
    expect(collectText(tree.root)).toContain(sites[2].url);
    expect(tree.root.findByType(Image).props.source).toEqual({ uri: sites[2].iconUrl });

    // Host-only fallback shows Searching on {host}
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'req_host_only',
            generationId: 'turn_host_only',
            toolName: 'web_read',
            stage: 'visit_website',
            statusLabel: 'Searching on',
            detail: 'developer.android.com',
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Searching on developer.android.com');

    // Also verifies mode="live" card renders the same Reading from row cleanly
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="live"
          activityOverride={{
            requestId: 'req_visit_live',
            generationId: 'turn_visit_live',
            toolName: 'web_read',
            stage: 'visit_website',
            statusLabel: 'Reading from',
            activeUrl: 'https://developer.android.com/guide',
            activeIconUrl: 'https://developer.android.com/favicon.ico',
            visitingSites: [
              {
                url: 'https://developer.android.com/guide',
                iconUrl: 'https://developer.android.com/favicon.ico',
              },
            ],
            mode: 'live',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Reading from');
    expect(collectText(tree.root)).toContain('https://developer.android.com/guide');
    expect(tree.root.findByType(Image).props.source).toEqual({
      uri: 'https://developer.android.com/favicon.ico',
    });

    // Stage transition to summarizing clears visiting queue immediately
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="live"
          activityOverride={{
            requestId: 'req_visit_live',
            generationId: 'turn_visit_live',
            toolName: 'web_read',
            stage: 'summarizing',
            statusLabel: 'Cross-checking findings',
            mode: 'live',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Cross-checking findings');
    expect(tree.root.findAllByProps({ testID: 'visiting-website-row' })).toHaveLength(0);

    act(() => {
      tree.unmount();
    });
  });
});
