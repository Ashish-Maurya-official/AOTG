import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Animated, Dimensions, FlatList, Text } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import ModelSelectorModal from '../ModelSelectorModal';
import HfHubBrowserModal from '../HfHubBrowserModal';
import llmReducer, { AVAILABLE_MODELS } from '../../store/slices/llmSlice';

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
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('react-native-linear-gradient', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return function MockLinearGradient(props: Record<string, unknown>) {
    return ReactLib.createElement(View, props);
  };
});

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  class MockSvgElement extends ReactLib.Component<Record<string, unknown>> {
    render() {
      return ReactLib.createElement('SvgMock', this.props, this.props.children);
    }
  }
  return {
    __esModule: true,
    default: MockSvgElement,
    Path: MockSvgElement,
    Circle: MockSvgElement,
    Rect: MockSvgElement,
    Line: MockSvgElement,
    Polyline: MockSvgElement,
    Polygon: MockSvgElement,
    G: MockSvgElement,
  };
});

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    Easing: {
      linear: jest.fn(),
      inOut: () => jest.fn(),
      ease: jest.fn(),
      out: () => jest.fn(),
      cubic: jest.fn(),
    },
    interpolate: (val: number, _input: number[], output: number[]) => (val <= 0 ? output[0] : output[1]),
    useSharedValue: (initial: number) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (val: number) => val,
    withSpring: (val: number) => val,
    withRepeat: (val: number) => val,
    cancelAnimation: jest.fn(),
  };
});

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

jest.mock('@react-native-documents/picker', () => ({
  pick: jest.fn(),
  saveDocuments: jest.fn(),
  types: { allFiles: '*/*' },
  errorCodes: { OPERATION_CANCELED: 'OPERATION_CANCELED', IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS' },
  isErrorWithCode: () => false,
}));

jest.mock('../../agentCore/toolRuntime', () => ({
  prepareModelTools: jest.fn(async () => undefined),
}));

jest.mock('../../services/modelStorageService', () => ({
  loadExternalModelPaths: jest.fn(async () => ({})),
  saveExternalModelPath: jest.fn(async () => undefined),
  removeExternalModelPath: jest.fn(async () => undefined),
  loadCustomModels: jest.fn(async () => []),
  saveCustomModel: jest.fn(async () => undefined),
  removeCustomModelStorage: jest.fn(async () => undefined),
}));

jest.mock('../../services/llmService', () => ({
  __esModule: true,
  default: {
    checkModelStatus: jest.fn(async () => ({ isDownloaded: false, localPath: '', fileSizeBytes: 0 })),
    checkFileExists: jest.fn(async () => false),
    isGenerating: jest.fn(async () => false),
    getDownloadStates: jest.fn(async () => []),
    scanDeviceCapabilities: jest.fn(async () => null),
    scanModelFile: jest.fn(async () => null),
    downloadModel: jest.fn(async () => () => {}),
    pauseDownload: jest.fn(async () => true),
    resumeDownload: jest.fn(async () => true),
    cancelDownload: jest.fn(async () => true),
    deleteDownloadedModel: jest.fn(),
    importModelFile: jest.fn(),
    exportModelFile: jest.fn(),
    initialize: jest.fn(),
    stopGeneration: jest.fn(async () => true),
    unloadModel: jest.fn(async () => true),
  },
  resolveBackendChain: jest.fn(() => ['GPU', 'CPU']),
}));

jest.mock('../../services/hfHubService', () => ({
  ...jest.requireActual('../../services/hfHubService'),
  hasHuggingFaceToken: jest.fn(async () => false),
  searchHuggingFaceLiteRtModels: jest.fn(async () => [
    {
      repoId: 'litert-community/InternVL3-2B',
      author: 'litert-community',
      name: 'InternVL3-2B',
      downloads: 12345,
      likes: 88,
      gated: false,
      tags: ['litert-lm', 'vision'],
      lastModified: '2026-04-12T00:00:00Z',
      compatibleFilesCount: 2,
      libraryName: 'litert-lm',
      pipelineTag: 'image-text-to-text',
      license: 'apache-2.0',
      description: 'image text to text · 2 .litertlm files · apache-2.0',
      runnableFileNames: ['InternVL3-2B_int4_ekv4096.litertlm'],
    },
  ]),
  fetchHuggingFaceRepoFiles: jest.fn(async () => ({
    repoId: 'litert-community/InternVL3-2B',
    gated: false,
    license: 'apache-2.0',
    downloads: 12345,
    likes: 88,
    tags: ['litert-lm', 'vision'],
    files: [
      {
        filename: 'InternVL3-2B_int4_ekv4096.litertlm',
        sizeBytes: 900_000_000,
        downloadUrl: 'https://huggingface.co/litert-community/InternVL3-2B/resolve/main/InternVL3-2B_int4_ekv4096.litertlm',
        extension: '.litertlm',
        isRunnableOnLiteRtLm: true,
      },
      {
        filename: 'legacy.task',
        sizeBytes: 500_000_000,
        downloadUrl: 'https://huggingface.co/litert-community/InternVL3-2B/resolve/main/legacy.task',
        extension: '.task',
        isRunnableOnLiteRtLm: false,
      },
    ],
  })),
}));

function collectAllText(node: TestRenderer.ReactTestInstance): string {
  return node
    .findAllByType(Text)
    .map((t) => (Array.isArray(t.props.children) ? t.props.children.join('') : String(t.props.children ?? '')))
    .join('\n');
}

async function flushMicrotasks() {
  await act(async () => {
    for (let i = 0; i < 40; i++) {
      await Promise.resolve();
    }
  });
}

describe('ModelCard (i) details dialog & unified HF Hub cards', () => {
  let parallelSpy: jest.SpyInstance;
  const origGet = Dimensions.get;

  beforeEach(() => {
    jest.clearAllMocks();
    parallelSpy = jest.spyOn(Animated, 'parallel').mockImplementation(
      () =>
        ({
          start: (cb?: (result: { finished: boolean }) => void) => cb?.({ finished: true }),
          stop: jest.fn(),
          reset: jest.fn(),
        }) as unknown as Animated.CompositeAnimation,
    );
  });

  afterEach(() => {
    parallelSpy.mockRestore();
    Dimensions.get = origGet;
  });

  it('opens ModelDetailsModal when tapping (i) on a ModelSelectorModal card', async () => {
    const store = configureStore({ reducer: { llm: llmReducer } });
    const target = AVAILABLE_MODELS[0];

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <Provider store={store}>
          <ModelSelectorModal
            visible
            onClose={jest.fn()}
            selectedModelId={target.id}
            onSelectModel={jest.fn()}
          />
        </Provider>,
      );
    });
    await flushMicrotasks();

    const infoBtn = renderer.root.findByProps({ testID: `model-info-btn-${target.id}` });
    await act(async () => {
      infoBtn.props.onPress();
    });

    const dialog = renderer.root.findByProps({ testID: 'model-details-dialog' });
    const dialogText = collectAllText(dialog);
    expect(dialogText).toContain(target.name);
    expect(dialogText).toContain('Specifications');
    expect(dialogText).toContain('Hardware & Compatibility');
    expect(dialogText).toContain(target.fileName);

    await act(async () => {
      renderer.unmount();
    });
  });

  it('renders unified ModelCard + (i) dialog on HfHubBrowserModal repo/file views and uses 2 columns on tablet', async () => {
    Dimensions.get = jest.fn(() => ({ width: 1024, height: 768, scale: 2, fontScale: 1 })) as typeof Dimensions.get;

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <HfHubBrowserModal
          visible
          onClose={jest.fn()}
          onDownloadHfFile={jest.fn()}
        />,
      );
    });
    await flushMicrotasks();

    const repoList = renderer.root.findByType(FlatList);
    expect(repoList.props.numColumns).toBe(2);

    const repoInfoBtn = renderer.root.findByProps({
      testID: 'model-info-btn-hf-repo-litert-community-InternVL3-2B',
    });
    await act(async () => {
      repoInfoBtn.props.onPress();
    });
    expect(collectAllText(renderer.root.findByProps({ testID: 'model-details-dialog' }))).toContain('Hugging Face Hub');

    const closeBtn = renderer.root.findAll(
      (n) => typeof n.props?.onPress === 'function' && collectAllText(n).trim() === 'Close',
    )[0];
    await act(async () => {
      closeBtn.props.onPress();
    });

    const viewFilesBtn = renderer.root.findByProps({
      accessibilityLabel: 'View files in litert-community/InternVL3-2B',
    });
    await act(async () => {
      viewFilesBtn.props.onPress();
    });
    await flushMicrotasks();

    const fileList = renderer.root.findByType(FlatList);
    expect(fileList.props.numColumns).toBe(2);
    const allText = collectAllText(renderer.root);
    expect(allText).toContain('InternVL3-2B_int4_ekv4096');
    expect(allText).toContain('Unsupported');
    expect(allText).toContain('UNSUPPORTED .TASK');

    await act(async () => {
      renderer.unmount();
    });
  });
});
