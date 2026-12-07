import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Image, Linking, Text } from 'react-native';
import AgentToolActivity from '../AgentToolActivity';
import GroupedSourcesBar from '../GroupedSourcesBar';
import WebsiteFavicon from '../WebsiteFavicon';
import { InlineText } from '../MessageBlocks/InlineText';
import type { EvidenceSource, ToolActivity } from '../../agentCore/types';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('../../agentCore/toolRuntime', () => ({
  subscribeToolActivity: jest.fn(() => () => {}),
}));

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  const mockEl = (name: string) => (props: Record<string, unknown>) =>
    ReactLib.createElement(name, props, props.children);
  return {
    __esModule: true,
    default: mockEl('Svg'),
    Path: mockEl('Path'),
    Circle: mockEl('Circle'),
    Rect: mockEl('Rect'),
  };
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: 'dark',
    colors: {
      primary: '#10A37F',
      background: '#16171B',
      card: '#22242B',
      text: '#FFFFFF',
      secondaryText: '#9A9CA5',
      border: '#2C2E36',
      error: '#FF453A',
      success: '#30D158',
    },
  }),
}));

const SAMPLE_SOURCES: EvidenceSource[] = [
  {
    id: 's1',
    title: 'Global AI Benchmarks 2026',
    url: 'https://www.reuters.com/technology/ai-benchmarks-2026',
    fetchedAt: '2026-12-02T10:00:00Z',
    iconUrl: 'https://www.reuters.com/favicon.png',
  },
  {
    id: 's2',
    title: 'Reuters AI Coverage Index',
    url: 'https://reuters.com/technology/ai-index',
    fetchedAt: '2026-12-02T10:01:00Z',
  },
  {
    id: 's3',
    title: 'Transformer Benchmarks - Wikipedia',
    url: 'https://en.wikipedia.org/wiki/Transformer',
    fetchedAt: '2026-12-02T10:02:00Z',
    iconUrl: 'https://en.wikipedia.org/static/logo.svg',
  },
];

function collectText(node: TestRenderer.ReactTestRenderer): string {
  return node.root
    .findAllByType(Text)
    .map(t => {
      const ch = t.props.children;
      return Array.isArray(ch) ? ch.join('') : String(ch ?? '');
    })
    .join(' ');
}

describe('Perplexity-style Sources & Live Task UI', () => {
  it('renders WebsiteFavicon with monogram fallback and skips SVG iconUrl', () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <WebsiteFavicon
          url="https://en.wikipedia.org/wiki/Test"
          iconUrl="https://en.wikipedia.org/static/logo.svg"
        />
      );
    });
    expect(collectText(renderer)).toContain('E');
    const img = renderer.root.findByType(Image);
    expect(img.props.source).toEqual({ uri: 'https://en.wikipedia.org/favicon.ico' });

    act(() => {
      img.props.onError();
    });
    expect(renderer.root.findAllByType(Image)).toHaveLength(0);
    expect(collectText(renderer)).toContain('E');
  });

  it('renders post-response GroupedSourcesBar compactly and opens domain-grouped SourcesSheetModal', () => {
    const openSpy = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<GroupedSourcesBar sources={SAMPLE_SOURCES} />);
    });

    const barText = collectText(renderer);
    expect(barText).toContain('3 sources · 2 sites');
    expect(barText).toContain('reuters.com, en.wikipedia.org');

    const pill = renderer.root.find(
      n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function'
    );
    act(() => {
      pill.props.onPress();
    });

    const sheetText = collectText(renderer);
    expect(sheetText).toContain('3 sources across 2 websites');
    expect(sheetText).toContain('2 links');
    expect(sheetText).toContain('Global AI Benchmarks 2026');

    const links = renderer.root.findAll(
      n => n.props.accessibilityRole === 'link' && typeof n.props.onPress === 'function'
    );
    expect(links).toHaveLength(3);
    act(() => {
      links[0].props.onPress();
    });
    expect(openSpy).toHaveBeenCalledWith(SAMPLE_SOURCES[0].url);
    openSpy.mockRestore();
  });

  it('displays only the single active step at a time during web search and thinking', () => {
    const visitActivity: ToolActivity = {
      requestId: 'r1',
      generationId: 'g1',
      toolName: 'web_search',
      stage: 'visit_website',
      statusLabel: 'Visiting websites',
      detail: 'Reading 40 of 100 websites · 3 verified',
      progressRatio: 0.4,
      mode: 'chat',
      state: 'running',
      sources: SAMPLE_SOURCES,
    };

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(<AgentToolActivity mode="chat" activityOverride={visitActivity} />);
    });

    const visitText = collectText(renderer);
    expect(visitText).toContain('Searching en.wikipedia.org');
    expect(visitText).not.toContain('Summarize');
    expect(visitText).not.toContain('Answer');
    expect(visitText).not.toContain('3 verified sites');
    expect(visitText).not.toContain('Reading 40 of 100 websites');

    const initialSearchActivity: ToolActivity = {
      requestId: 'r2',
      generationId: 'g2',
      toolName: 'web_search',
      stage: 'web_search',
      statusLabel: 'Searching the web',
      mode: 'chat',
      state: 'running',
      sources: [],
    };
    act(() => {
      renderer.update(<AgentToolActivity mode="chat" activityOverride={initialSearchActivity} />);
    });
    expect(collectText(renderer)).toContain('Searching the web');

    const thinkingActivity: ToolActivity = {
      requestId: 'r3',
      generationId: 'g3',
      toolName: 'direct',
      stage: 'thinking',
      statusLabel: 'Thinking',
      mode: 'chat',
      state: 'running',
      sources: [],
    };
    act(() => {
      renderer.update(<AgentToolActivity mode="chat" activityOverride={thinkingActivity} />);
    });
    expect(collectText(renderer)).toContain('Thinking');
  });

  it('renders clickable citation pills only when grounded sources are supplied', () => {
    const onPressCitation = jest.fn();
    let groundedRenderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      groundedRenderer = TestRenderer.create(
        <InlineText
          text="Results improved in 2026 [1, 3] while out-of-range [99] stays plain."
          sources={SAMPLE_SOURCES}
          onPressCitation={onPressCitation}
        />
      );
    });

    const pressableBadges = groundedRenderer.root.findAll(
      n => n.type === Text && typeof n.props.onPress === 'function' && String(n.props.children).includes('1')
    );
    expect(pressableBadges).toHaveLength(1);
    act(() => {
      pressableBadges[0].props.onPress();
    });
    expect(onPressCitation).toHaveBeenCalledWith(1, SAMPLE_SOURCES[0]);

    let ungroundedRenderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      ungroundedRenderer = TestRenderer.create(
        <InlineText text="Array element arr[1] should not become a link." />
      );
    });
    const noBadgePressables = ungroundedRenderer.root.findAll(
      n => n.type === Text && typeof n.props.onPress === 'function'
    );
    expect(noBadgePressables).toHaveLength(0);
  });

  it('renders compact inline Sources variant cleanly for the message action bar', () => {
    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <GroupedSourcesBar sources={SAMPLE_SOURCES} variant="inline" />
      );
    });

    const inlineText = collectText(renderer);
    expect(inlineText).toContain('Sources');
    expect(inlineText).not.toContain('reuters.com, en.wikipedia.org');

    const pill = renderer.root.find(
      n => n.props.accessibilityRole === 'button' && typeof n.props.onPress === 'function'
    );
    act(() => {
      pill.props.onPress();
    });
    expect(collectText(renderer)).toContain('3 sources across 2 websites');
  });
});
