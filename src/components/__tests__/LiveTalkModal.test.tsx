import React from 'react';
import { Dimensions } from 'react-native';
import ReactTestRenderer, { act, ReactTestInstance } from 'react-test-renderer';
import LiveTalkModal, { LiveTalkModalProps } from '../LiveTalkModal';
import {
  DEFAULT_PHONON_VOICES,
  DEFAULT_SPEECH_MODELS,
  LiveTalkSliceState,
} from '../../store/slices/liveTalkSlice';

let mockThemeMode: 'dark' | 'light' = 'dark';

jest.mock('react-native-haptic-feedback', () => ({
  __esModule: true,
  default: {
    trigger: jest.fn(),
  },
}));

jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: mockThemeMode,
    colors:
      mockThemeMode === 'dark'
        ? {
            background: '#16171B',
            card: '#22242B',
            text: '#FFFFFF',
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
  const mockSvg = (props: Record<string, unknown>) => mockReact.createElement(View, props);
  return {
    __esModule: true,
    default: mockSvg,
    Svg: mockSvg,
    Path: mockSvg,
    Rect: mockSvg,
    Circle: mockSvg,
  };
});

jest.mock('react-native-reanimated', () => {
  const { View: RNView } = require('react-native');
  const mockTransition = { duration: () => ({}) };
  return {
    __esModule: true,
    default: {
      View: RNView,
    },
    Easing: {
      linear: jest.fn(),
      inOut: () => jest.fn(),
      out: () => jest.fn(),
      cubic: jest.fn(),
      ease: jest.fn(),
    },
    FadeIn: mockTransition,
    FadeInDown: mockTransition,
    cancelAnimation: jest.fn(),
    interpolate: (_val: number, _input: number[], output: number[]) => output[0] ?? 0,
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withSpring: (val: number) => val,
    withRepeat: (val: number) => val,
    withSequence: (...vals: number[]) => vals[vals.length - 1],
  };
});

jest.mock('../AgentToolActivity', () => () => null);

jest.mock('../MessageBlocks/InlineText', () => {
  const mockReact = require('react');
  const { Text } = require('react-native');
  return {
    InlineText: ({ text }: { text: string }) => mockReact.createElement(Text, null, text),
  };
});

jest.mock('../../static/images/SVG/LiveIcon', () => {
  const mockReact = require('react');
  const { View } = require('react-native');
  return function MockLiveIcon(props: Record<string, unknown>) {
    return mockReact.createElement(View, props);
  };
});

function createBaseLiveTalk(overrides: Partial<LiveTalkSliceState> = {}): LiveTalkSliceState {
  return {
    isVisible: true,
    isMinimized: false,
    isStarting: false,
    assistantModeStatus: 'ACTIVE_CONVERSATION',
    standbyPaused: false,
    launchTrigger: 'ui',
    canStreamPipeStt: true,
    sessionState: 'LISTENING',
    activeModelName: 'Qwen3-1.7B',
    activeBackend: 'GPU',
    inputMode: 'device_stt',
    vadBackend: 'silero_onnx',
    ttsEnginePref: 'auto',
    ttsBackend: 'phonon_31m',
    selectedVoiceId: 'easton',
    language: 'auto',
    preferredRoute: 'auto',
    activeRoute: 'speaker',
    isMuted: false,
    aecEnabled: true,
    vadSpeechActive: false,
    activeTurnId: null,
    userTranscript: '',
    userTranscriptIsFinal: false,
    assistantTranscript: '',
    turns: [],
    error: null,
    phononInstalled: true,
    phononDownloading: false,
    phononExpectedBytes: 68_565_296,
    phononDiskBytes: 68_565_296,
    phononVariant: 'q4',
    availableVoices: DEFAULT_PHONON_VOICES.map((v) => ({ ...v })),
    phononDownload: {
      status: 'ready',
      percent: 100,
      downloadedBytes: 68_565_296,
      totalBytes: 68_565_296,
      currentFile: null,
      error: null,
    },
    ttsModels: DEFAULT_SPEECH_MODELS.map((m) => ({
      ...m,
      voices: m.voices.map((v) => ({ ...v })),
    })),
    speechDownloads: {},
    assistantConfig: {
      enabled: false,
      defaultModelId: '',
      defaultModelName: '',
      defaultModelPath: '',
      defaultBackend: 'GPU',
      defaultSupportedBackends: ['CPU', 'GPU'],
      defaultMaxContextLength: 4096,
      defaultContextCap: 2048,
      defaultSupportsFunctionCalling: true,
      ttsEngine: 'auto',
      voiceId: 'easton',
      language: 'auto',
      wakeHeyAssistant: true,
      wakeHelloAssistant: true,
      wakeChimeEnabled: true,
      keepModelWarm: false,
      standbyTimeoutSec: 300,
      speakerRoute: 'auto',
      toolsEnabledInBackground: true,
    },
    ...overrides,
  };
}

function createProps(
  liveTalkOverrides: Partial<LiveTalkSliceState> = {},
  propOverrides: Partial<LiveTalkModalProps> = {},
): LiveTalkModalProps {
  return {
    liveTalk: createBaseLiveTalk(liveTalkOverrides),
    modelName: 'Qwen3-1.7B',
    micLevelSV: { value: 0.2 } as any,
    speakerLevelSV: { value: 0 } as any,
    availableRoutes: ['speaker', 'earpiece', 'bluetooth'],
    onClose: jest.fn(),
    onMinimize: jest.fn(),
    onToggleMute: jest.fn(),
    onInterrupt: jest.fn(),
    onCommitTurn: jest.fn(),
    onCycleRoute: jest.fn(),
    onSelectRoute: jest.fn(),
    onRetry: jest.fn(),
    onDownloadPhonon: jest.fn(),
    onCancelPhononDownload: jest.fn(),
    onDeletePhonon: jest.fn(),
    onDownloadSpeechModel: jest.fn(),
    onCancelSpeechModelDownload: jest.fn(),
    onDeleteSpeechModel: jest.fn(),
    onSelectTtsEngine: jest.fn(),
    onSelectVoice: jest.fn(),
    onSelectLanguage: jest.fn(),
    ...propOverrides,
  };
}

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
  return chunks.join(' ');
}

describe('LiveTalkModal Gemini Live Redesign', () => {
  beforeEach(() => {
    mockThemeMode = 'dark';
    act(() => {
      Dimensions.set({
        window: { width: 390, height: 844, scale: 2, fontScale: 1 },
      });
    });
  });

  it('renders centered Hero Voice Orb when idle with no streaming captions yet', () => {
    const props = createProps();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    const heroStage = tree.root.findByProps({ testID: 'live-hero-stage' });
    expect(heroStage).toBeDefined();
    expect(() => tree.root.findByProps({ testID: 'live-transcript-stage' })).toThrow();

    const fullText = collectText(tree.root);
    expect(fullText).toContain('Live');
    expect(fullText).toContain('Qwen3-1.7B');
    expect(fullText).toContain('Listening');
    expect(fullText).toContain('Easton');
    expect(fullText).toContain('Finish Turn');
    expect(fullText).not.toContain('AEC ACTIVE');
    expect(fullText).not.toContain('SILERO VAD');
    expect(tree.root.findByProps({ testID: 'live-dock-capsule' })).toBeDefined();
    act(() => {
      tree.unmount();
    });
  });

  it('streams live partial user words, mini-wave, and thinking wave smoothly', () => {
    const props = createProps({
      sessionState: 'LISTENING',
      vadSpeechActive: true,
      activeTurnId: 't_1',
      userTranscript: 'Plan a weekend trip to',
      userTranscriptIsFinal: false,
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    const transcriptStage = tree.root.findByProps({ testID: 'live-transcript-stage' });
    expect(transcriptStage).toBeDefined();
    expect(tree.root.findByProps({ testID: 'live-mini-wave' })).toBeDefined();
    const userCard = tree.root.findByProps({ testID: 'live-user-streaming-card' });
    const cardText = collectText(userCard);
    expect(cardText).toContain('YOU · LIVE');
    expect(cardText).toContain('Plan a weekend trip to');

    // Now simulate finalization + assistant thinking
    const updatedProps = createProps({
      sessionState: 'THINKING',
      activeTurnId: 't_1',
      userTranscript: 'Plan a weekend trip to Lonavala.',
      userTranscriptIsFinal: true,
    });
    act(() => {
      tree.update(<LiveTalkModal {...updatedProps} />);
    });
    const finalizedCard = tree.root.findByProps({ testID: 'live-user-streaming-card' });
    const finalizedText = collectText(finalizedCard);
    expect(finalizedText).not.toContain('YOU · LIVE');
    expect(finalizedText).toContain('Plan a weekend trip to Lonavala.');

    const thinkingCard = tree.root.findByProps({ testID: 'live-assistant-thinking-card' });
    expect(tree.root.findByProps({ testID: 'live-thinking-wave' })).toBeDefined();
    expect(collectText(thinkingCard)).toContain('Assistant · Thinking');

    // Now simulate assistant speaking reply
    const speakingProps = createProps({
      sessionState: 'SPEAKING',
      activeTurnId: 't_1',
      userTranscript: 'Plan a weekend trip to Lonavala.',
      userTranscriptIsFinal: true,
      assistantTranscript: 'Start early Saturday toward Bhushi Dam.',
    });
    act(() => {
      tree.update(<LiveTalkModal {...speakingProps} />);
    });
    const assistantCard = tree.root.findByProps({ testID: 'live-assistant-streaming-card' });
    const assistantText = collectText(assistantCard);
    expect(assistantText).toContain('Assistant · Speaking');
    expect(assistantText).toContain('Start early Saturday toward Bhushi Dam.');
    act(() => {
      tree.unmount();
    });
  });

  it('toggles CC Captions cleanly between live transcript and hidden-caption Hero Orb', () => {
    const props = createProps({
      activeTurnId: 't_2',
      userTranscript: 'Hello AOTG',
      userTranscriptIsFinal: false,
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    expect(tree.root.findByProps({ testID: 'live-transcript-stage' })).toBeDefined();

    const ccBtn = tree.root.findByProps({ testID: 'live-captions-toggle' });
    act(() => {
      ccBtn.props.onPress();
    });

    const heroStage = tree.root.findByProps({ testID: 'live-hero-stage' });
    expect(collectText(heroStage)).toContain('Captions hidden');

    act(() => {
      ccBtn.props.onPress();
    });
    expect(tree.root.findByProps({ testID: 'live-transcript-stage' })).toBeDefined();
    act(() => {
      tree.unmount();
    });
  });

  it('invokes Mute, Finish Turn / Interrupt, End, and Minimize controls accurately', () => {
    const props = createProps({ sessionState: 'LISTENING', isMuted: false });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    act(() => {
      tree.root.findByProps({ testID: 'live-mute-btn' }).props.onPress();
      tree.root.findByProps({ testID: 'live-primary-action-btn' }).props.onPress();
      tree.root.findByProps({ testID: 'live-minimize-btn' }).props.onPress();
      tree.root.findByProps({ testID: 'live-end-btn' }).props.onPress();
    });

    expect(props.onToggleMute).toHaveBeenCalledTimes(1);
    expect(props.onCommitTurn).toHaveBeenCalledTimes(1);
    expect(props.onMinimize).toHaveBeenCalledTimes(1);
    expect(props.onClose).toHaveBeenCalledTimes(1);

    const speakingProps = createProps({ sessionState: 'SPEAKING' });
    act(() => {
      tree.update(<LiveTalkModal {...speakingProps} />);
    });
    const actionBtn = tree.root.findByProps({ testID: 'live-primary-action-btn' });
    expect(collectText(actionBtn)).toContain('Interrupt');
    act(() => {
      actionBtn.props.onPress();
    });
    expect(speakingProps.onInterrupt).toHaveBeenCalledTimes(1);
    act(() => {
      tree.unmount();
    });
  });

  it('opens frosted Voices and Audio Output sheets and preserves interactive selection', () => {
    const props = createProps();
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    act(() => {
      tree.root.findByProps({ testID: 'live-voice-studio-btn' }).props.onPress();
    });
    const voiceSheet = tree.root.findByProps({ testID: 'live-voice-sheet' });
    const voiceSheetText = collectText(voiceSheet);
    expect(voiceSheetText).toContain('Voices');
    expect(voiceSheetText).toContain('On-Device Speech');

    const langContainer = tree.root.findByProps({ testID: 'live-language-pills' });
    const hiLangBtn = langContainer.findByProps({ accessibilityLabel: 'हिन्दी' });
    act(() => {
      hiLangBtn.props.onPress();
    });
    expect(props.onSelectLanguage).toHaveBeenCalledWith('hi');

    const engineContainer = tree.root.findByProps({ testID: 'live-engine-pills' });
    const systemTtsBtn = engineContainer.findByProps({ accessibilityLabel: 'System' });
    act(() => {
      systemTtsBtn.props.onPress();
    });
    expect(props.onSelectTtsEngine).toHaveBeenCalledWith('android_tts');

    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Close Voice Studio' }).props.onPress();
      tree.root.findByProps({ testID: 'live-route-btn' }).props.onPress();
    });
    const routeSheet = tree.root.findByProps({ testID: 'live-route-sheet' });
    const routeText = collectText(routeSheet);
    expect(routeText).toContain('Audio Output');
    expect(routeText).not.toContain('LOW DRIFT');
    expect(routeText).not.toContain('Hardware AEC');

    const btRow = routeSheet.findByProps({
      accessibilityLabel: 'Bluetooth Audio, Wireless earbuds & headset',
    });
    act(() => {
      btRow.props.onPress();
    });
    expect(props.onSelectRoute).toHaveBeenCalledWith('bluetooth');
    act(() => {
      tree.unmount();
    });
  });

  it('shows download progress card when downloading and error banner with retry when IDLE', () => {
    const downloadingModels = DEFAULT_SPEECH_MODELS.map((m) =>
      m.id === 'piper_hi' ? { ...m, downloading: true, percent: 45 } : m,
    );
    const props = createProps({
      ttsModels: downloadingModels,
      sessionState: 'IDLE',
      error: 'Microphone initialization failed',
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    const txt = collectText(tree.root).replace(/\s+/g, ' ');
    expect(txt).toContain('Downloading Piper Hindi (VITS INT8)');
    expect(txt).toContain('45');
    expect(txt).toContain('Microphone initialization failed');
    expect(txt).toContain('Retry');

    act(() => {
      tree.root.findByProps({ accessibilityLabel: 'Retry voice session' }).props.onPress();
    });
    expect(props.onRetry).toHaveBeenCalledTimes(1);
    act(() => {
      tree.unmount();
    });
  });

  it('supports Light mode and Tablet layouts (>= 768px) cleanly', () => {
    mockThemeMode = 'light';
    act(() => {
      Dimensions.set({
        window: { width: 1024, height: 768, scale: 2, fontScale: 1 },
      });
    });

    const props = createProps({
      turns: [
        { id: 't0_u', role: 'user', text: 'Explain photosynthesis', isFinal: true },
        { id: 't0_a', role: 'assistant', text: 'Plants convert sunlight into chemical energy.', isFinal: true },
      ],
      activeTurnId: 't1',
      userTranscript: 'What about night',
      userTranscriptIsFinal: false,
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    const text = collectText(tree.root);
    expect(text).toContain('Explain photosynthesis');
    expect(text).toContain('Plants convert sunlight into chemical energy.');
    expect(text).toContain('YOU · LIVE');
    expect(text).toContain('What about night');
    act(() => {
      tree.unmount();
    });
  });

  it('strips raw source footer links from assistant captions and renders GroupedSourcesBar card', () => {
    const props = createProps({
      turns: [
        { id: 't0_u', role: 'user', text: 'Latest AI news?', isFinal: true },
        {
          id: 't0_a',
          role: 'assistant',
          text:
            'Here are the highlights [1][2].\n\nSources checked:\n' +
            '- [Reuters Report](https://www.reuters.com/tech/ai) — fetched Dec 11, 10:00\n' +
            '- [Wiki Entry](https://en.wikipedia.org/wiki/Artificial_intelligence)',
          isFinal: true,
        },
      ],
    });
    let tree!: ReactTestRenderer.ReactTestRenderer;
    act(() => {
      tree = ReactTestRenderer.create(<LiveTalkModal {...props} />);
    });

    const text = collectText(tree.root);
    expect(text).toContain('Here are the highlights [1][2].');
    expect(text).not.toContain('Sources checked:');
    expect(text).toContain('2 sources · 2 sites');
    expect(text).toContain('reuters.com, en.wikipedia.org');

    const sourcesBtn = tree.root.findByProps({
      accessibilityLabel: 'View 2 grouped website sources',
    });
    expect(sourcesBtn).toBeDefined();

    act(() => {
      tree.unmount();
    });
  });
});
jest.mock('../../agentCore/toolRuntime', () => ({ subscribeToolsEnabled: () => () => {} }));
