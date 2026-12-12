import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, Platform } from 'react-native';
import * as notifications from '../../services/appNotificationService';
import { saveDocuments, errorCodes } from '@react-native-documents/picker';
import ModelSelectorModal from '../ModelSelectorModal';
import ShareIcon from '../../static/images/SVG/ShareIcon';
import LLMService from '../../services/llmService';
import llmReducer, {
  AVAILABLE_MODELS,
  addCustomModel,
  removeCustomModel,
  setDownloaded,
  setExternalPath,
  setLoadedModel,
  type ModelInfo,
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

const mockState = {
  llm: llmReducer(undefined, { type: '@@INIT' }),
};
const mockDispatch = jest.fn();

jest.mock('react-redux', () => ({
  useDispatch: () => mockDispatch,
  useSelector: (selector: (state: typeof mockState) => unknown) => selector(mockState),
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
    checkModelStatus: jest.fn(async () => ({
      isDownloaded: false,
      localPath: '',
      fileSizeBytes: 0,
    })),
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

const mockSaveDocuments = jest.mocked(saveDocuments);
const mockLlmService = jest.mocked(LLMService);

function findExportButton(renderer: TestRenderer.ReactTestRenderer) {
  const shareIcons = renderer.root.findAllByType(ShareIcon);
  expect(shareIcons.length).toBeGreaterThan(0);
  let node: TestRenderer.ReactTestInstance | null = shareIcons[0].parent;
  while (node && typeof node.props.onPress !== 'function') {
    node = node.parent;
  }
  if (!node) throw new Error('Could not find Pressable wrapping ShareIcon');
  return node;
}

describe('ModelSelectorModal export flow & addCustomModel preservation', () => {
  const catalogModel = AVAILABLE_MODELS[0];
  let alertSpy: jest.SpyInstance;
  let errorLogSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    mockState.llm = llmReducer(undefined, { type: '@@INIT' });
    alertSpy = jest.spyOn(notifications, 'notifyAlert').mockImplementation(() => {});
    errorLogSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    alertSpy.mockRestore();
    errorLogSpy.mockRestore();
  });

  it('passes mimeType and percent-encoded file URI to saveDocuments when exporting a downloaded model', async () => {
    mockState.llm = llmReducer(
      mockState.llm,
      setDownloaded({
        modelId: catalogModel.id,
        localPath: `/data/user/0/app/files/models/My Model #1/${catalogModel.fileName}`,
      })
    );
    mockLlmService.checkFileExists.mockResolvedValueOnce(true);
    mockSaveDocuments.mockResolvedValueOnce([
      { uri: 'content://com.android.externalstorage/model.litertlm', name: catalogModel.fileName, error: null },
    ]);

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          onClose={jest.fn()}
          selectedModelId={catalogModel.id}
          onSelectModel={jest.fn()}
        />
      );
    });

    const exportBtn = findExportButton(renderer);
    await act(async () => {
      await exportBtn.props.onPress();
    });

    expect(mockSaveDocuments).toHaveBeenCalledTimes(1);
    expect(mockSaveDocuments).toHaveBeenCalledWith({
      sourceUris: [
        `file:///data/user/0/app/files/models/My%20Model%20%231/${catalogModel.fileName}`,
      ],
      fileName: catalogModel.fileName,
      mimeType: 'application/octet-stream',
    });
    expect(alertSpy).toHaveBeenCalledWith(
      'Model Exported',
      `${catalogModel.name} has been saved to your chosen location.`
    );

    act(() => {
      renderer.unmount();
    });
  });

  it('resolves localPath via checkModelStatus fallback and reports native write error cleanly', async () => {
    mockState.llm = llmReducer(
      mockState.llm,
      setDownloaded({
        modelId: catalogModel.id,
        localPath: '',
      })
    );
    mockLlmService.checkModelStatus.mockResolvedValueOnce({
      isDownloaded: true,
      localPath: `/data/user/0/app/files/models/${catalogModel.fileName}`,
      fileSizeBytes: 1024,
    });
    mockLlmService.checkFileExists.mockResolvedValueOnce(true);
    mockSaveDocuments.mockResolvedValueOnce([
      {
        uri: 'content://com.android.externalstorage/bad',
        name: catalogModel.fileName,
        error: 'No data was copied to the destination file',
      },
    ]);

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          onClose={jest.fn()}
          selectedModelId={catalogModel.id}
          onSelectModel={jest.fn()}
        />
      );
    });

    const exportBtn = findExportButton(renderer);
    await act(async () => {
      await exportBtn.props.onPress();
    });

    expect(mockLlmService.checkModelStatus).toHaveBeenCalledWith(catalogModel.fileName);
    expect(alertSpy).toHaveBeenCalledWith(
      'Export Failed',
      'No data was copied to the destination file'
    );

    act(() => {
      renderer.unmount();
    });
  });

  it('ignores user cancellation silently without showing an error alert', async () => {
    mockState.llm = llmReducer(
      mockState.llm,
      setDownloaded({
        modelId: catalogModel.id,
        localPath: `/data/user/0/app/files/models/${catalogModel.fileName}`,
      })
    );
    mockLlmService.checkFileExists.mockResolvedValueOnce(true);
    mockSaveDocuments.mockRejectedValueOnce({ code: errorCodes.OPERATION_CANCELED });

    let renderer!: TestRenderer.ReactTestRenderer;
    act(() => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          onClose={jest.fn()}
          selectedModelId={catalogModel.id}
          onSelectModel={jest.fn()}
        />
      );
    });

    const exportBtn = findExportButton(renderer);
    await act(async () => {
      await exportBtn.props.onPress();
    });

    expect(alertSpy).not.toHaveBeenCalled();

    act(() => {
      renderer.unmount();
    });
  });

  it('preserves existing modelStatuses metadata when addCustomModel is re-dispatched', () => {
    const customModel: ModelInfo = {
      id: 'custom-local-gemma',
      name: 'Local Gemma',
      tag: 'custom-import',
      size: '2.0 GB',
      description: 'Custom',
      url: '',
      fileName: 'local-gemma.litertlm',
      badge: 'Custom',
      supportsVision: false,
      supportsAudio: false,
      supportsThinking: false,
      supportedBackends: ['GPU', 'CPU'],
      maxContextLength: 4096,
      quantization: undefined,
      isEmbedding: false,
      isCoder: false,
      isInstruct: true,
      supportsFunctionCalling: false,
      isDraftModel: false,
    };

    let state = llmReducer(undefined, addCustomModel(customModel));
    state = llmReducer(state, setDownloaded({ modelId: customModel.id, localPath: '/data/custom.litertlm' }));
    state = llmReducer(state, setExternalPath({ modelId: customModel.id, externalPath: '/data/custom.litertlm' }));
    state = llmReducer(state, setLoadedModel({ modelId: customModel.id, backend: 'GPU' }));

    // Re-syncing custom model must not overwrite status, localPath, or externalPath
    state = llmReducer(state, addCustomModel(customModel));
    expect(state.modelStatuses[customModel.id]).toMatchObject({
      status: 'loaded',
      localPath: '/data/custom.litertlm',
      externalPath: '/data/custom.litertlm',
    });

    // Removing and re-adding cleanly initializes fresh status
    state = llmReducer(state, removeCustomModel(customModel.id));
    expect(state.modelStatuses[customModel.id]).toBeUndefined();
    state = llmReducer(state, addCustomModel(customModel));
    expect(state.modelStatuses[customModel.id]).toEqual({
      status: 'downloaded',
      progress: 100,
      error: null,
    });
  });

  it('exports via native LLMService.exportModelFile on Android with stale-path fallback and silent cancel', async () => {
    const originalOs = Platform.OS;
    Platform.OS = 'android';
    try {
      mockState.llm = llmReducer(
        mockState.llm,
        setDownloaded({
          modelId: catalogModel.id,
          localPath: '/storage/emulated/0/Download/revoked.litertlm',
        })
      );
      mockLlmService.checkFileExists
        .mockResolvedValueOnce(false) // stale external path fails readability
        .mockResolvedValueOnce(true); // internal checkModelStatus path is readable
      mockLlmService.checkModelStatus.mockResolvedValueOnce({
        isDownloaded: true,
        localPath: `/data/user/0/com.ashish.technologies.aotg/files/models/${catalogModel.fileName}`,
        fileSizeBytes: 2048,
      });
      mockLlmService.exportModelFile.mockResolvedValueOnce(
        'content://com.android.externalstorage.documents/document/exported.litertlm'
      );

      let renderer!: TestRenderer.ReactTestRenderer;
      act(() => {
        renderer = TestRenderer.create(
          <ModelSelectorModal
            visible={true}
            onClose={jest.fn()}
            selectedModelId={catalogModel.id}
            onSelectModel={jest.fn()}
          />
        );
      });

      const exportBtn = findExportButton(renderer);
      await act(async () => {
        await exportBtn.props.onPress();
      });

      expect(mockSaveDocuments).not.toHaveBeenCalled();
      expect(mockLlmService.exportModelFile).toHaveBeenCalledWith(
        `/data/user/0/com.ashish.technologies.aotg/files/models/${catalogModel.fileName}`,
        catalogModel.fileName,
        expect.any(Function)
      );
      expect(alertSpy).toHaveBeenCalledWith(
        'Model Exported',
        `${catalogModel.name} has been saved to your chosen location.`
      );

      alertSpy.mockClear();
      mockLlmService.checkFileExists.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
      mockLlmService.checkModelStatus.mockResolvedValueOnce({
        isDownloaded: true,
        localPath: `/data/user/0/com.ashish.technologies.aotg/files/models/${catalogModel.fileName}`,
        fileSizeBytes: 2048,
      });
      mockLlmService.exportModelFile.mockRejectedValueOnce({ code: 'ERR_CANCELLED', message: 'Export cancelled' });

      await act(async () => {
        await findExportButton(renderer).props.onPress();
      });
      expect(alertSpy).not.toHaveBeenCalled();

      act(() => {
        renderer.unmount();
      });
    } finally {
      Platform.OS = originalOs;
    }
  });
});
