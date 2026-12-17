import React from 'react';
import { Platform } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';

const mockRequestPermissions = jest.fn();
const mockCaptureSnapshotFrame = jest.fn();
const mockFlipPreviewCamera = jest.fn().mockResolvedValue(true);
const mockCleanupTempMedia = jest.fn().mockResolvedValue(true);
const mockConfigureConversation = jest.fn().mockResolvedValue(true);
const mockGenerateWithVision = jest.fn();
const mockStopGeneration = jest.fn().mockResolvedValue(true);
const mockResetConversation = jest.fn().mockResolvedValue(true);
const mockConsumeMetrics = jest.fn(() => ({ decodeTokPerSec: 28.4 }));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('../../native/turbo_modules/CameraPicker/CameraPickerViewNativeComponent', () => {
  const ReactLib = require('react');
  return {
    __esModule: true,
    default: (props: Record<string, unknown>) => ReactLib.createElement('CameraPickerView', props),
  };
});

jest.mock('../../services/cameraPickerService', () => ({
  __esModule: true,
  default: {
    requestPermissions: (...args: any[]) => mockRequestPermissions(...args),
    openAppSettings: jest.fn().mockResolvedValue(true),
    cleanupTempMedia: () => mockCleanupTempMedia(),
    captureSnapshotFrame: (...args: any[]) => mockCaptureSnapshotFrame(...args),
    flipPreviewCamera: () => mockFlipPreviewCamera(),
  },
}));

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    configureConversation: (...args: any[]) => mockConfigureConversation(...args),
    generateWithVision: (...args: any[]) => mockGenerateWithVision(...args),
    stopGeneration: () => mockStopGeneration(),
    resetConversation: () => mockResetConversation(),
    consumeLastGenerationMetrics: () => mockConsumeMetrics(),
  },
}));

jest.mock('../../services/liveAudioService', () => ({
  __esModule: true,
  default: {
    isSupported: () => false,
    stopSpeakingMessage: jest.fn().mockResolvedValue(true),
    speakMessageText: jest.fn().mockResolvedValue(true),
  },
}));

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
  };
});

jest.mock('../../static/images/SVG/CameraIcon', () => 'CameraIcon');

import LiveVisionModal from '../LiveVisionModal';

async function flushMicrotasks(ticks = 8) {
  for (let i = 0; i < ticks; i += 1) {
    await Promise.resolve();
  }
}

describe('LiveVisionModal', () => {
  const originalPlatformOs = Platform.OS;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    (Platform as any).OS = 'android';
    mockRequestPermissions.mockResolvedValue({
      camera: true,
      microphone: false,
      photoLibrary: 'denied',
    });
    mockCaptureSnapshotFrame.mockResolvedValue({
      path: '/data/cache/lvframe_1.jpg',
      width: 640,
      height: 360,
    });
    mockGenerateWithVision.mockImplementation(async (_prompt: string, _path: string, onToken: (t: string) => void) => {
      onToken('<think>check</think>A ceramic coffee mug rests on a wooden desk.');
      return '<think>check</think>A ceramic coffee mug rests on a wooden desk.';
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    (Platform as any).OS = originalPlatformOs;
  });

  it('shows vision-model required banner when active model is text-only', async () => {
    const onOpenModelSelector = jest.fn();
    const onClose = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <LiveVisionModal
          visible
          onClose={onClose}
          modelName="Qwen2.5-3B"
          supportsVision={false}
          isModelLoaded
          onEnsureModelLoaded={jest.fn(async () => true)}
          onOpenModelSelector={onOpenModelSelector}
        />,
      );
      await flushMicrotasks();
    });

    expect(tree.root.findByProps({ testID: 'live-vision-unsupported-banner' })).toBeTruthy();
    await act(async () => {
      tree.root.findByProps({ testID: 'live-vision-switch-model-btn' }).props.onPress();
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenModelSelector).toHaveBeenCalledTimes(1);

    await act(async () => {
      tree.unmount();
    });
  });

  it('runs sequential camera frame capture -> vision analysis loop and strips thinking tags', async () => {
    const onClose = jest.fn();
    const onSaveObservation = jest.fn();
    let tree!: ReactTestRenderer.ReactTestRenderer;

    await act(async () => {
      tree = ReactTestRenderer.create(
        <LiveVisionModal
          visible
          onClose={onClose}
          modelName="Gemma 4 E2B"
          supportsVision
          isModelLoaded
          onEnsureModelLoaded={jest.fn(async () => true)}
          onOpenModelSelector={jest.fn()}
          onSaveObservation={onSaveObservation}
        />,
      );
      await flushMicrotasks();
    });

    const nativeCam = tree.root.findByType('CameraPickerView' as any);
    expect(nativeCam.props.previewOnly).toBe(true);

    await act(async () => {
      tree.root.findByProps({ testID: 'live-vision-toggle-btn' }).props.onPress();
      await flushMicrotasks(12);
    });

    expect(mockCaptureSnapshotFrame).toHaveBeenCalledWith(640);
    expect(mockConfigureConversation).toHaveBeenCalled();
    expect(mockGenerateWithVision).toHaveBeenCalledWith(
      expect.any(String),
      '/data/cache/lvframe_1.jpg',
      expect.any(Function),
    );
    const captionNode = tree.root.findByProps({ testID: 'live-vision-caption' });
    expect(captionNode.props.children).toBe('A ceramic coffee mug rests on a wooden desk.');

    // Closing stops loop, resets conversation & cleans temp frames
    await act(async () => {
      tree.root.findByProps({ testID: 'live-vision-close-btn' }).props.onPress();
      await flushMicrotasks();
    });
    expect(mockStopGeneration).toHaveBeenCalled();
    expect(mockCleanupTempMedia).toHaveBeenCalled();
    expect(mockResetConversation).toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();

    await act(async () => {
      tree.unmount();
    });
  });
});
