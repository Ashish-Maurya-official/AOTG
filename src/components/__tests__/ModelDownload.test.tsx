import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, Animated, PermissionsAndroid, Platform, Text } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import ModelSelectorModal from '../ModelSelectorModal';
import LLMService from '../../services/llmService';
import llmReducer, {
  AVAILABLE_MODELS,
  hydrateDownloadState,
  setDownloadCancelled,
  setDownloadPaused,
  setDownloadProgress,
  startDownload,
  startLoadingModel,
  syncModelStatus,
} from '../../store/slices/llmSlice';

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
  __esModule: true,
  default: {
    checkModelStatus: jest.fn(),
    checkFileExists: jest.fn(async () => false),
    isGenerating: jest.fn(async () => false),
    downloadModel: jest.fn(async () => () => {}),
    pauseDownload: jest.fn(async () => true),
    resumeDownload: jest.fn(async () => true),
    cancelDownload: jest.fn(async () => true),
    getDownloadStates: jest.fn(async () => []),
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
    for (let i = 0; i < 60; i++) {
      await Promise.resolve();
    }
  });
}

describe('Background download Redux state, permissions & ModelSelectorModal UI', () => {
  const modelA = AVAILABLE_MODELS[0];
  let parallelSpy: jest.SpyInstance;
  let alertSpy: jest.SpyInstance;
  let checkPermSpy: jest.SpyInstance | undefined;
  let requestPermSpy: jest.SpyInstance | undefined;
  const origOsDescriptor = Object.getOwnPropertyDescriptor(Platform, 'OS');
  const origVersionDescriptor = Object.getOwnPropertyDescriptor(Platform, 'Version');

  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(Platform, 'OS', {
      configurable: true,
      get: () => 'android',
    });
    Object.defineProperty(Platform, 'Version', {
      configurable: true,
      get: () => 34,
    });

    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    parallelSpy = jest.spyOn(Animated, 'parallel').mockImplementation(
      () =>
        ({
          start: (cb?: (result: { finished: boolean }) => void) => cb?.({ finished: true }),
          stop: jest.fn(),
          reset: jest.fn(),
        }) as unknown as Animated.CompositeAnimation
    );

    if (typeof PermissionsAndroid.check === 'function') {
      checkPermSpy = jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
    } else {
      (PermissionsAndroid as unknown as Record<string, unknown>).check = jest.fn(async () => false);
    }
    if (typeof PermissionsAndroid.request === 'function') {
      requestPermSpy = jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue('granted');
    } else {
      (PermissionsAndroid as unknown as Record<string, unknown>).request = jest.fn(async () => 'granted');
    }

    mockLlmService.checkModelStatus.mockResolvedValue({
      isDownloaded: false,
      localPath: '',
      fileSizeBytes: 0,
    });
    mockLlmService.getDownloadStates.mockResolvedValue([]);
  });

  afterEach(() => {
    if (origOsDescriptor) {
      Object.defineProperty(Platform, 'OS', origOsDescriptor);
    }
    if (origVersionDescriptor) {
      Object.defineProperty(Platform, 'Version', origVersionDescriptor);
    }
    checkPermSpy?.mockRestore();
    requestPermSpy?.mockRestore();
    parallelSpy.mockRestore();
    alertSpy.mockRestore();
  });

  it('tracks downloading, paused, etaSeconds, hydration, and preserves paused state across syncModelStatus', () => {
    let state = llmReducer(undefined, startDownload(modelA.id));
    expect(state.modelStatuses[modelA.id].status).toBe('downloading');

    state = llmReducer(
      state,
      setDownloadProgress({
        modelId: modelA.id,
        progress: 64,
        bytesDownloaded: 1500,
        totalBytes: 2400,
        speedMBs: 18.4,
        etaSeconds: 48,
      })
    );
    expect(state.modelStatuses[modelA.id].etaSeconds).toBe(48);

    state = llmReducer(
      state,
      setDownloadPaused({
        modelId: modelA.id,
        progress: 64,
        bytesDownloaded: 1500,
        totalBytes: 2400,
      })
    );
    expect(state.modelStatuses[modelA.id].status).toBe('paused');

    // Disk check reports false because partial file is .tmp; paused state must remain intact
    state = llmReducer(
      state,
      syncModelStatus({ modelId: modelA.id, isDownloaded: false, localPath: '' })
    );
    expect(state.modelStatuses[modelA.id].status).toBe('paused');

    // Disk check reports true if transfer completed while closed
    state = llmReducer(
      state,
      syncModelStatus({ modelId: modelA.id, isDownloaded: true, localPath: '/models/a.litertlm' })
    );
    expect(state.modelStatuses[modelA.id].status).toBe('downloaded');

    // Hydrating error with partial bytes keeps paused status for resume
    state = llmReducer(
      undefined,
      hydrateDownloadState({
        modelId: modelA.id,
        status: 'error',
        progress: 35,
        bytesDownloaded: 350,
        totalBytes: 1000,
        errorMessage: 'Network lost',
      })
    );
    expect(state.modelStatuses[modelA.id].status).toBe('paused');
    expect(state.modelStatuses[modelA.id].error).toBe('Network lost');

    // Hydrate must never overwrite actively loading model
    state = llmReducer(
      llmReducer(
        undefined,
        syncModelStatus({ modelId: modelA.id, isDownloaded: true, localPath: '/models/a.litertlm' })
      ),
      startLoadingModel(modelA.id)
    );
    state = llmReducer(
      state,
      hydrateDownloadState({
        modelId: modelA.id,
        status: 'paused',
        progress: 50,
        bytesDownloaded: 500,
        totalBytes: 1000,
      })
    );
    expect(state.modelStatuses[modelA.id].status).toBe('loading');

    state = llmReducer(
      llmReducer(undefined, setDownloadPaused({ modelId: modelA.id, progress: 20, bytesDownloaded: 200, totalBytes: 1000 })),
      setDownloadCancelled(modelA.id)
    );
    expect(state.modelStatuses[modelA.id].status).toBe('not_downloaded');
  });

  it('requests POST_NOTIFICATIONS before download (non-blocking) and supports Pause, Resume, Cancel & reopen recovery', async () => {
    const store = configureStore({ reducer: { llm: llmReducer } });
    mockLlmService.getDownloadStates.mockResolvedValueOnce([
      {
        modelId: modelA.id,
        modelName: modelA.name,
        url: modelA.url,
        fileName: modelA.fileName,
        status: 'paused',
        bytesDownloaded: 1024 * 1024 * 500,
        totalBytes: 1024 * 1024 * 1000,
        progress: 50,
        speedBytesPerSec: 0,
        etaSeconds: -1,
        errorMessage: null,
        updatedAtMs: 100,
      },
    ]);

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <Provider store={store}>
          <ModelSelectorModal
            visible={true}
            onClose={jest.fn()}
            selectedModelId={modelA.id}
            onSelectModel={jest.fn()}
          />
        </Provider>
      );
    });
    await flushMicrotasks();

    // Hydrated paused state from ModelDownloadService survives disk-sync
    expect(store.getState().llm.modelStatuses[modelA.id].status).toBe('paused');
    const pausedText = collectAllText(renderer.root);
    expect(pausedText).toContain('Paused • Tap Resume');
    expect(pausedText).toContain('50%');

    // Tapping Resume requests notification permission and resumes natively even if permission denied
    (PermissionsAndroid.request as jest.Mock).mockResolvedValueOnce('denied');
    const resumeButtons = findButtonsByLabel(renderer.root, 'Resume');
    expect(resumeButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      resumeButtons[0].props.onPress();
    });
    await flushMicrotasks();

    expect(PermissionsAndroid.check).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    expect(PermissionsAndroid.request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    expect(mockLlmService.resumeDownload).toHaveBeenCalledWith(modelA.id);

    // Transition to downloading state displays active Stitch UI + Pause + Cancel
    await act(async () => {
      store.dispatch(
        setDownloadProgress({
          modelId: modelA.id,
          progress: 64,
          bytesDownloaded: 1024 * 1024 * 640,
          totalBytes: 1024 * 1024 * 1000,
          speedMBs: 18.4,
          etaSeconds: 48,
        })
      );
    });
    const activeText = collectAllText(renderer.root);
    expect(activeText).not.toContain('Runs even when app is closed');
    expect(activeText).toContain('Downloading...');
    expect(activeText).toContain('18.4 MB/s');
    expect(activeText).toContain('~48s left');

    const pauseButtons = findButtonsByLabel(renderer.root, 'Pause');
    expect(pauseButtons).toHaveLength(1);
    await act(async () => {
      pauseButtons[0].props.onPress();
    });
    expect(mockLlmService.pauseDownload).toHaveBeenCalledWith(modelA.id);

    const cancelButtons = findButtonsByLabel(renderer.root, 'Cancel');
    expect(cancelButtons.length).toBeGreaterThanOrEqual(1);
    await act(async () => {
      cancelButtons[0].props.onPress();
    });
    expect(mockLlmService.cancelDownload).toHaveBeenCalledWith(modelA.id);
    expect(store.getState().llm.modelStatuses[modelA.id].status).toBe('not_downloaded');

    // Clean unmount avoids dangling VirtualizedList timers after test finishes
    await act(async () => {
      renderer.unmount();
    });
  });
});
