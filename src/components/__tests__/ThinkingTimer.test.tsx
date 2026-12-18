import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Text } from 'react-native';
import AgentToolActivity, { formatThinkingDuration } from '../AgentToolActivity';
import ThinkBlock from '../MessageBlocks/ThinkBlock';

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
      bezier: () => jest.fn(),
      ease: jest.fn(),
      inOut: () => jest.fn(),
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

describe('Thinking for {time} timer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-08T10:00:00Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('formats durations into clean seconds, minutes, and hours', () => {
    expect(formatThinkingDuration(0)).toBe('0s');
    expect(formatThinkingDuration(9)).toBe('9s');
    expect(formatThinkingDuration(60)).toBe('1m 0s');
    expect(formatThinkingDuration(75)).toBe('1m 15s');
    expect(formatThinkingDuration(3665)).toBe('1h 1m');
  });

  it('displays and increments "Thinking for {time}" during thinking stage and preserves time across router -> direct', () => {
    const startMs = Date.now();
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_1',
            generationId: 'gen_1',
            toolName: 'router',
            stage: 'thinking',
            statusLabel: 'Thinking',
            startedAt: startMs,
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });

    expect(collectText(tree.root)).toContain('Thinking for 0s');

    act(() => {
      jest.advanceTimersByTime(3000);
    });
    expect(collectText(tree.root)).toContain('Thinking for 3s');

    // Transition from router -> direct keeps continuous elapsed time via shared startedAt
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_1',
            generationId: 'gen_1',
            toolName: 'direct',
            stage: 'thinking',
            statusLabel: 'Thinking deeply',
            startedAt: startMs,
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Thinking for 3s');

    // Localized thinking statusLabel still uses stage-driven elapsed timer instead of English comparison
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_1',
            generationId: 'gen_1',
            toolName: 'direct',
            stage: 'thinking',
            statusLabel: 'सोच रहा है',
            startedAt: startMs,
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Thinking for 3s');

    // Transitioning to web_search replaces the label cleanly
    act(() => {
      tree.update(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_1',
            generationId: 'gen_1',
            toolName: 'web_search',
            stage: 'web_search',
            statusLabel: 'Exploring the web',
            startedAt: startMs,
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Exploring the web');

    act(() => {
      tree.unmount();
    });
  });

  it('shows loading_model task stage cleanly before transitioning to thinking stage', () => {
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_load',
            generationId: 'gen_load',
            toolName: 'model_load',
            stage: 'loading_model',
            statusLabel: 'Loading gemma-4-E2B-it',
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Loading gemma-4-E2B-it');

    act(() => {
      tree.update(
        <AgentToolActivity
          mode="chat"
          activityOverride={{
            requestId: 'gen_load',
            generationId: 'gen_load',
            toolName: 'thinking',
            stage: 'thinking',
            statusLabel: 'Thinking',
            startedAt: Date.now(),
            mode: 'chat',
            state: 'running',
            sources: [],
          }}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Thinking for 0s');

    act(() => {
      tree.unmount();
    });
  });

  it('displays live Thinking for {time} in ThinkBlock while streaming and freezes elapsed duration when done', () => {
    const startMs = Date.now() - 2000;
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <ThinkBlock content="Analyzing tradeoffs between approaches" isStreaming startedAt={startMs} />
      );
    });

    expect(collectText(tree.root)).toContain('Thinking for 2s');

    act(() => {
      jest.advanceTimersByTime(4000);
    });
    expect(collectText(tree.root)).toContain('Thinking for 6s');

    // Streaming completes
    act(() => {
      tree.update(
        <ThinkBlock
          content="Analyzing tradeoffs between approaches thoroughly."
          isStreaming={false}
          startedAt={startMs}
        />
      );
    });
    expect(collectText(tree.root)).toContain('Thought for 6s · 5 words');

    // Historical non-streaming ThinkBlock without session start keeps "Thought process"
    let historical!: TestRenderer.ReactTestRenderer;
    act(() => {
      historical = TestRenderer.create(
        <ThinkBlock content="Saved past reasoning trace" isStreaming={false} />
      );
    });
    expect(collectText(historical.root)).toContain('Thought process · 4 words');

    act(() => {
      tree.unmount();
      historical.unmount();
    });
  });
});
