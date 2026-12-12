import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, Animated, Text } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import ModelSelectorModal from '../ModelSelectorModal';
import LLMService from '../../services/llmService';
import llmReducer, {
  AVAILABLE_MODELS,
  deleteModel,
  setLoadedModel,
  setModelLoadFailed,
  startLoadingModel,
  syncModelStatus,
} from '../../store/slices/llmSlice';
import type { InitializeResult } from '../../native/turbo_modules/LLM/NativeLLM';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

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
      linear: jest.fn(),
      out: () => jest.fn(),
      cubic: jest.fn(),
    },
    interpolate: (val: number, _input: number[], output: number[]) =>
      val <= 0 ? output[0] : output[1],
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
  errorCodes: {
    OPERATION_CANCELED: 'OPERATION_CANCELED',
    IN_PROGRESS: 'ASYNC_OP_IN_PROGRESS',
  },
  isErrorWithCode: (err: unknown): err is { code: string } =>
    typeof err === 'object' && err !== null && 'code' in err,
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
  resolveBackendChain: jest.fn(() => ['GPU', 'CPU']),
  __esModule: true,
  default: {
    checkModelStatus: jest.fn(),
    checkFileExists: jest.fn(async () => true),
    isGenerating: jest.fn(async () => false),
    downloadModel: jest.fn(),
    cancelDownload: jest.fn(),
    deleteDownloadedModel: jest.fn(),
    importModelFile: jest.fn(),
    exportModelFile: jest.fn(),
    initialize: jest.fn(),
    stopGeneration: jest.fn(async () => true),
    unloadModel: jest.fn(async () => true),
  },
}));

const mockLlmService = jest.mocked(LLMService);

function collectAllText(node: TestRenderer.ReactTestInstance): string {
  return node.findAllByType(Text)
    .map(t => {
      const children = t.props.children;
      if (Array.isArray(children)) return children.join('');
      return children != null ? String(children) : '';
    })
    .join('\n');
}

function findButtonsByLabel(root: TestRenderer.ReactTestInstance, label: string): TestRenderer.ReactTestInstance[] {
  const seen = new Set<TestRenderer.ReactTestInstance>();
  for (const textNode of root.findAllByType(Text)) {
    const content = Array.isArray(textNode.props.children)
      ? textNode.props.children.join('')
      : String(textNode.props.children ?? '');
    if (!content.includes(label)) continue;
    let cur: TestRenderer.ReactTestInstance | null = textNode.parent;
    while (cur && typeof cur.props?.onPress !== 'function') {
      cur = cur.parent;
    }
    if (cur) seen.add(cur);
  }
  return Array.from(seen);
}

async function flushMicrotasks() {
  await act(async () => {
    for (let i = 0; i < 80; i++) {
      await Promise.resolve();
    }
  });
}

describe('Redux model loading state & ModelSelectorModal close/reopen lifecycle', () => {
  const modelA = AVAILABLE_MODELS[0];
  const modelB = AVAILABLE_MODELS[1];
  let parallelSpy: jest.SpyInstance;
  let alertSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    parallelSpy = jest.spyOn(Animated, 'parallel').mockImplementation(
      () =>
        ({
          start: (cb?: (result: { finished: boolean }) => void) => cb?.({ finished: true }),
          stop: jest.fn(),
          reset: jest.fn(),
        }) as unknown as Animated.CompositeAnimation
    );

    mockLlmService.checkModelStatus.mockImplementation(async (fileName: string) => {
      if (fileName === modelA.fileName || fileName === modelB.fileName) {
        return {
          isDownloaded: true,
          localPath: `/data/user/0/app/files/models/${fileName}`,
          fileSizeBytes: 1024,
        };
      }
      return { isDownloaded: false, localPath: '', fileSizeBytes: 0 };
    });
  });

  afterEach(() => {
    parallelSpy.mockRestore();
    alertSpy.mockRestore();
  });

  it('preserves loading status and loadingModelId across syncModelStatus until load resolves, fails, or is deleted', () => {
    let state = llmReducer(
      undefined,
      syncModelStatus({ modelId: modelA.id, isDownloaded: true, localPath: '/models/a.litertlm' })
    );

    state = llmReducer(state, startLoadingModel(modelA.id));
    expect(state.loadingModelId).toBe(modelA.id);
    expect(state.modelStatuses[modelA.id].status).toBe('loading');

    // Disk sync while loading (both true and transient false) must never clear loading state
    state = llmReducer(
      state,
      syncModelStatus({ modelId: modelA.id, isDownloaded: true, localPath: '/models/a.litertlm' })
    );
    expect(state.loadingModelId).toBe(modelA.id);
    expect(state.modelStatuses[modelA.id].status).toBe('loading');

    state = llmReducer(state, syncModelStatus({ modelId: modelA.id, isDownloaded: false, localPath: '' }));
    expect(state.loadingModelId).toBe(modelA.id);
    expect(state.modelStatuses[modelA.id].status).toBe('loading');

    // Failure reverts status to downloaded and clears loadingModelId
    state = llmReducer(state, setModelLoadFailed({ modelId: modelA.id, error: 'Backend failed' }));
    expect(state.loadingModelId).toBeNull();
    expect(state.modelStatuses[modelA.id].status).toBe('downloaded');
    expect(state.modelStatuses[modelA.id].error).toBe('Backend failed');

    // Deletion clears loadingModelId if it matched
    state = llmReducer(state, startLoadingModel(modelA.id));
    expect(state.loadingModelId).toBe(modelA.id);
    state = llmReducer(state, deleteModel(modelA.id));
    expect(state.loadingModelId).toBeNull();

    // Completion transitions to loaded and clears loadingModelId
    state = llmReducer(
      state,
      syncModelStatus({ modelId: modelA.id, isDownloaded: true, localPath: '/models/a.litertlm' })
    );
    state = llmReducer(state, startLoadingModel(modelA.id));
    state = llmReducer(state, setLoadedModel({ modelId: modelA.id, backend: 'GPU' }));
    expect(state.loadingModelId).toBeNull();
    expect(state.loadedModelId).toBe(modelA.id);
    expect(state.modelStatuses[modelA.id].status).toBe('loaded');
  });

  it('keeps loader visible after pressing Load Model and across modal close/reopen while background load runs', async () => {
    let resolveInit!: (res: InitializeResult) => void;
    mockLlmService.initialize.mockImplementationOnce(
      () =>
        new Promise<InitializeResult>(resolve => {
          resolveInit = resolve;
        })
    );

    const store = configureStore({ reducer: { llm: llmReducer } });
    const renderModal = (visible: boolean) => (
      <Provider store={store}>
        <ModelSelectorModal
          visible={visible}
          onClose={jest.fn()}
          selectedModelId={modelA.id}
          onSelectModel={jest.fn()}
        />
      </Provider>
    );

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(renderModal(true));
    });
    // Drain async disk-sync effect after initial open
    await flushMicrotasks();

    const initialLoadButtons = findButtonsByLabel(renderer.root, 'Load Model');
    expect(initialLoadButtons.length).toBe(2);

    // Tap "Load Model" on modelA; don't await background initialize completion yet
    await act(async () => {
      initialLoadButtons[0].props.onPress();
    });
    await flushMicrotasks();

    expect(store.getState().llm.loadingModelId).toBe(modelA.id);
    expect(store.getState().llm.modelStatuses[modelA.id].status).toBe('loading');
    expect(collectAllText(renderer.root)).toContain('Loading\nGPU');
    // Only modelB still renders "Load Model", and it is disabled while modelA loads
    const remainingLoadButtons = findButtonsByLabel(renderer.root, 'Load Model');
    expect(remainingLoadButtons).toHaveLength(1);
    expect(remainingLoadButtons[0].props.disabled).toBe(true);

    // Close modal while initialize() is still running in background
    await act(async () => {
      renderer.update(renderModal(false));
    });
    expect(store.getState().llm.loadingModelId).toBe(modelA.id);

    // Reopen modal while initialize() is still running (triggers disk-sync useEffect again)
    await act(async () => {
      renderer.update(renderModal(true));
    });
    await flushMicrotasks();

    expect(store.getState().llm.loadingModelId).toBe(modelA.id);
    expect(store.getState().llm.modelStatuses[modelA.id].status).toBe('loading');
    expect(collectAllText(renderer.root)).toContain('Loading\nGPU');

    // Simulate closing again before background load finishes, then finishing in background
    await act(async () => {
      renderer.update(renderModal(false));
    });
    await act(async () => {
      resolveInit({
        success: true,
        modelPath: `/data/user/0/app/files/models/${modelA.fileName}`,
        requestedBackend: 'AUTO',
        actualBackend: 'GPU',
        wasFallback: false,
      });
    });
    await flushMicrotasks();

    expect(store.getState().llm.loadingModelId).toBeNull();
    expect(store.getState().llm.loadedModelId).toBe(modelA.id);
    expect(store.getState().llm.modelStatuses[modelA.id].status).toBe('loaded');

    // Reopening now displays the active Unload state cleanly
    await act(async () => {
      renderer.update(renderModal(true));
    });
    await flushMicrotasks();
    expect(collectAllText(renderer.root)).toContain('Unload');
    expect(collectAllText(renderer.root)).not.toContain('Loading\nGPU');

    act(() => {
      renderer.unmount();
    });
  });
});
