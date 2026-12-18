const mockAsyncStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockAsyncStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => {
      mockAsyncStore.set(k, v);
    }),
    removeItem: jest.fn(async (k: string) => {
      mockAsyncStore.delete(k);
    }),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    cancelAnimation: jest.fn(),
  };
});

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  class MockSvg extends ReactLib.Component<Record<string, unknown>> {
    render() {
      return ReactLib.createElement('SvgMock', this.props, this.props.children);
    }
  }
  return { __esModule: true, default: MockSvg, Path: MockSvg };
});

jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: 'dark',
    colors: {
      primary: '#10A37F',
      background: '#0F1117',
      card: '#1A1D27',
      text: '#FFFFFF',
      secondaryText: '#9E9EA8',
      border: '#2B2F3A',
    },
  }),
}));

import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { parseAotgDeepLink } from '../deepLinkService';
import WelcomeOnboardingModal, { loadOnboardingCompleted } from '../../components/WelcomeOnboardingModal';
import AboutModal from '../../components/AboutModal';

function collectText(root: ReactTestRenderer.ReactTestInstance): string {
  return root
    .findAllByType(Text)
    .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
    .join('\n');
}

describe('Deep Links, Welcome Onboarding & About Modal', () => {
  beforeEach(() => {
    mockAsyncStore.clear();
    jest.clearAllMocks();
  });

  it('parses valid aotg:// deep links safely and rejects malformed schemes', () => {
    expect(parseAotgDeepLink('aotg://chat?prompt=Explain+black+holes&pal=pal_coder')).toEqual({
      kind: 'chat',
      prompt: 'Explain black holes',
      palId: 'pal_coder',
    });

    expect(parseAotgDeepLink('aotg://hub/run?repo=litert-community/gemma-4-E2B&file=model.litertlm')).toEqual({
      kind: 'hub',
      repoId: 'litert-community/gemma-4-E2B',
      file: 'model.litertlm',
    });

    expect(parseAotgDeepLink('aotg://live')).toEqual({ kind: 'live_talk' });
    expect(parseAotgDeepLink('https://evil.example/chat')).toBeNull();
    expect(parseAotgDeepLink('aotg://chat?pal=bad/../../id&prompt=hi')).toEqual({
      kind: 'chat',
      prompt: 'hi',
    });
  });

  it('steps through WelcomeOnboardingModal and persists completion', async () => {
    const onClose = jest.fn();
    const onOpenModels = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <WelcomeOnboardingModal
          visible
          onClose={onClose}
          onOpenModels={onOpenModels}
          onOpenHfHub={jest.fn()}
          onOpenPals={jest.fn()}
        />,
      );
    });

    expect(collectText(tree.root)).toContain('Chat on your device');
    act(() => {
      tree.root.findByProps({ testID: 'onboarding-next-btn' }).props.onPress();
    });
    expect(collectText(tree.root)).toContain('Set up your assistant');

    await act(async () => {
      tree.root.findByProps({ testID: 'onboarding-open-models-btn' }).props.onPress();
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenModels).toHaveBeenCalledTimes(1);
    await expect(loadOnboardingCompleted()).resolves.toBe(true);

    await act(async () => {
      tree.unmount();
    });
  });

  it('renders AboutModal with stack attribution and replays onboarding', async () => {
    const onClose = jest.fn();
    const onReplay = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <AboutModal visible onClose={onClose} onReplayOnboarding={onReplay} />,
      );
    });

    const content = collectText(tree.root);
    expect(content).toContain('Google LiteRT-LM');
    expect(content).toContain('Sherpa-ONNX');

    act(() => {
      tree.root.findByProps({ testID: 'about-replay-onboarding-btn' }).props.onPress();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onReplay).toHaveBeenCalledTimes(1);

    await act(async () => {
      tree.unmount();
    });
  });
});
