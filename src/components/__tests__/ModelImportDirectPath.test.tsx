import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { AppState, Modal, Platform, Text } from 'react-native';
import { pick, types as DocumentPickerTypes } from '@react-native-documents/picker';
import ModelSelectorModal from '../ModelSelectorModal';
import LLMService from '../../services/llmService';
import { notifyAlert } from '../../services/appNotificationService';
import {
  removeCustomModelStorage,
  removeExternalModelPath,
  saveExternalModelPath,
} from '../../services/modelStorageService';
import llmReducer, {
  AVAILABLE_MODELS,
  clearExternalPath,
  deleteModel,
  setDownloaded,
  setExternalPath,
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

jest.mock('react-native-haptic-feedback', () => ({
  __esModule: true,
  default: {
    trigger: jest.fn(),
  },
}));

const mockState = {
  llm: llmReducer(undefined, { type: '@@INIT' }),
};
const mockDispatch = jest.fn((action: any) => {
  mockState.llm = llmReducer(mockState.llm, action);
  return action;
});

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
      inOut: () => jest.fn(),
      ease: jest.fn(),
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
    withSequence: (...vals: number[]) => vals[vals.length - 1],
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

jest.mock('../../services/appNotificationService', () => ({
  ...jest.requireActual('../../services/appNotificationService'),
  notifyAlert: jest.fn(),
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
    hasStoragePermission: jest.fn(async () => true),
    requestStoragePermission: jest.fn(async () => false),
    checkModelStatus: jest.fn(async () => ({
      isDownloaded: false,
      localPath: '',
      fileSizeBytes: 0,
    })),
    checkFileExists: jest.fn(async () => true),
    isGenerating: jest.fn(async () => false),
    downloadModel: jest.fn(),
    cancelDownload: jest.fn(),
    deleteDownloadedModel: jest.fn(async () => true),
    importModelFile: jest.fn(),
    exportModelFile: jest.fn(),
    getDownloadStates: jest.fn(async () => []),
    initialize: jest.fn(async () => ({
      success: true,
      modelPath: '',
      requestedBackend: 'AUTO',
      actualBackend: 'GPU',
      wasFallback: false,
    })),
    stopGeneration: jest.fn(async () => true),
    unloadModel: jest.fn(async () => true),
  },
  resolveBackendChain: jest.fn(() => ['GPU', 'CPU']),
}));

const mockPick = jest.mocked(pick);
const mockLlmService = jest.mocked(LLMService);
const mockNotifyAlert = jest.mocked(notifyAlert);

const flushPromises = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const findPressableByLabel = (root: TestRenderer.ReactTestInstance, label: string) =>
  root.findAll(
    (node) =>
      typeof node.props?.onPress === 'function' &&
      node.props?.accessibilityLabel === label,
  )[0];

describe('ModelSelectorModal direct file path import & existence guard', () => {
  const catalogModel = AVAILABLE_MODELS[0];
  let appStateListeners: Array<(state: string) => void> = [];
  let addEventListenerSpy: jest.SpyInstance;
  const originalOs = Platform.OS;
  const originalVersion = Platform.Version;

  beforeEach(() => {
    jest.clearAllMocks();
    mockState.llm = llmReducer(undefined, { type: '@@INIT' });
    appStateListeners = [];
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: 34 });
    addEventListenerSpy = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((_event, listener: any) => {
        appStateListeners.push(listener);
        return {
          remove: () => {
            appStateListeners = appStateListeners.filter((fn) => fn !== listener);
          },
        } as any;
      });
  });

  afterEach(() => {
    addEventListenerSpy.mockRestore();
    Object.defineProperty(Platform, 'OS', { configurable: true, value: originalOs });
    Object.defineProperty(Platform, 'Version', { configurable: true, value: originalVersion });
  });

  it('asks for storage permission, opens picker in open mode on grant, saves direct path to Redux, and loads from it', async () => {
    const externalPath = `/storage/emulated/0/Download/${catalogModel.fileName}`;
    mockLlmService.hasStoragePermission.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    mockPick.mockResolvedValueOnce([
      {
        uri: `content://com.android.externalstorage.documents/document/primary%3ADownload%2F${catalogModel.fileName}`,
        name: catalogModel.fileName,
        size: 123456789,
      } as any,
    ]);
    mockLlmService.importModelFile.mockResolvedValueOnce(externalPath);

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          selectedModelId={catalogModel.id}
          onClose={jest.fn()}
          onSelectModel={jest.fn()}
        />,
      );
      await flushPromises();
    });

    const importBtn = findPressableByLabel(renderer.root, 'Import Model');
    await act(async () => {
      importBtn.props.onPress();
      await flushPromises();
    });

    const modalsAfterImportPress = renderer.root.findAllByType(Modal);
    const permModalBeforeGrant = modalsAfterImportPress[modalsAfterImportPress.length - 1];
    expect(permModalBeforeGrant.props.visible).toBe(true);
    expect(mockPick).not.toHaveBeenCalled();

    const grantBtn = renderer.root.findByProps({ testID: 'permission-grant-btn' });
    await act(async () => {
      await grantBtn.props.onPress();
      await flushPromises();
    });
    expect(mockLlmService.requestStoragePermission).toHaveBeenCalledTimes(1);

    await act(async () => {
      appStateListeners.forEach((cb) => cb('active'));
      await flushPromises();
      await flushPromises();
    });

    const modalsAfterGrant = renderer.root.findAllByType(Modal);
    expect(modalsAfterGrant[modalsAfterGrant.length - 1].props.visible).toBe(false);
    expect(mockPick).toHaveBeenCalledWith({
      type: [DocumentPickerTypes.allFiles],
      mode: 'open',
    });
    expect(mockLlmService.importModelFile).toHaveBeenCalledWith(
      expect.stringContaining('content://'),
      catalogModel.fileName,
    );
    expect(saveExternalModelPath).toHaveBeenCalledWith(catalogModel.id, externalPath);
    expect(mockState.llm.modelStatuses[catalogModel.id]?.localPath).toBe(externalPath);
    expect(mockState.llm.modelStatuses[catalogModel.id]?.externalPath).toBe(externalPath);

    await act(async () => {
      renderer.update(
        <ModelSelectorModal
          visible={true}
          selectedModelId={catalogModel.id}
          onClose={jest.fn()}
          onSelectModel={jest.fn()}
        />,
      );
      await flushPromises();
    });

    const loadBtn = renderer.root.findAll(
      (node) =>
        typeof node.props?.onPress === 'function' &&
        node.findAllByType(Text).some((t) => t.props.children === 'Load Model'),
    )[0];
    expect(loadBtn).toBeDefined();

    await act(async () => {
      await loadBtn.props.onPress();
      await flushPromises();
    });

    expect(mockLlmService.checkFileExists).toHaveBeenCalledWith(externalPath);
    expect(mockLlmService.initialize).toHaveBeenCalledWith(
      externalPath,
      expect.any(String),
      catalogModel.supportedBackends,
      catalogModel.supportsVision,
      catalogModel.maxContextLength,
      catalogModel.supportsAudio,
      catalogModel.supportsFunctionCalling,
      expect.any(Number),
    );
    await act(async () => {
      renderer.unmount();
    });
  });

  it('cleans stale Redux state and aborts load when an external model file was deleted on disk', async () => {
    const missingPath = `/storage/emulated/0/Download/${catalogModel.fileName}`;
    mockState.llm = llmReducer(
      mockState.llm,
      setDownloaded({ modelId: catalogModel.id, localPath: missingPath }),
    );
    mockState.llm = llmReducer(
      mockState.llm,
      setExternalPath({ modelId: catalogModel.id, externalPath: missingPath }),
    );
    mockLlmService.checkFileExists.mockResolvedValueOnce(false);

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          selectedModelId={catalogModel.id}
          onClose={jest.fn()}
          onSelectModel={jest.fn()}
        />,
      );
      await flushPromises();
    });

    const loadBtn = renderer.root.findAll(
      (node) =>
        typeof node.props?.onPress === 'function' &&
        node.findAllByType(Text).some((t) => t.props.children === 'Load Model'),
    )[0];

    await act(async () => {
      await loadBtn.props.onPress();
      await flushPromises();
    });

    expect(mockLlmService.checkFileExists).toHaveBeenCalledWith(missingPath);
    expect(mockLlmService.initialize).not.toHaveBeenCalled();
    expect(removeExternalModelPath).toHaveBeenCalledWith(catalogModel.id);
    expect(mockDispatch).toHaveBeenCalledWith(clearExternalPath(catalogModel.id));
    expect(mockDispatch).toHaveBeenCalledWith(deleteModel(catalogModel.id));
    expect(mockNotifyAlert).toHaveBeenCalledWith(
      'Model File Not Found',
      expect.stringContaining(missingPath),
    );
    expect(mockState.llm.modelStatuses[catalogModel.id]?.status).toBe('not_downloaded');
    await act(async () => {
      renderer.unmount();
    });
  });

  it('uses Remove Model confirmation copy (never deleting external user files) on delete press', async () => {
    const externalPath = `/storage/emulated/0/Download/${catalogModel.fileName}`;
    mockState.llm = llmReducer(
      mockState.llm,
      setDownloaded({ modelId: catalogModel.id, localPath: externalPath }),
    );
    mockState.llm = llmReducer(
      mockState.llm,
      setExternalPath({ modelId: catalogModel.id, externalPath }),
    );

    let renderer!: TestRenderer.ReactTestRenderer;
    await act(async () => {
      renderer = TestRenderer.create(
        <ModelSelectorModal
          visible={true}
          selectedModelId={catalogModel.id}
          onClose={jest.fn()}
          onSelectModel={jest.fn()}
        />,
      );
      await flushPromises();
    });

    const deleteBtn = findPressableByLabel(renderer.root, `Delete ${catalogModel.name}`);
    await act(async () => {
      deleteBtn.props.onPress();
    });

    expect(mockNotifyAlert).toHaveBeenCalledWith(
      'Remove Model',
      expect.stringContaining('will not be deleted'),
      expect.any(Array),
    );
    expect(removeCustomModelStorage).not.toHaveBeenCalled();
    await act(async () => {
      renderer.unmount();
    });
  });
});
