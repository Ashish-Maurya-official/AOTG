import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Animated, Dimensions, FlatList, Text } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import ModelSelectorModal from '../ModelSelectorModal';
import CustomModelConfigModal from '../CustomModelConfigModal';
import ColorOsWaveProgressBar from '../ColorOsWaveProgressBar';
import ModelFamilyIcon, { getModelFamily } from '../ModelFamilyIcon';
import llmReducer, {
    AVAILABLE_MODELS,
    setDownloaded,
    type ModelInfo,
} from '../../store/slices/llmSlice';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockThemeMode: 'dark' | 'light' = 'dark';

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
        mode: mockThemeMode,
        colors:
            mockThemeMode === 'dark'
                ? {
                      primary: '#10A37F',
                      background: '#16171B',
                      card: '#22242B',
                      text: '#FFFFFF',
                      secondaryText: '#9A9CA5',
                      border: '#2C2E36',
                      error: '#FF453A',
                      success: '#30D158',
                  }
                : {
                      primary: '#10A37F',
                      background: '#F8F9FA',
                      card: '#E9EBEF',
                      text: '#111827',
                      secondaryText: '#6B7280',
                      border: '#E2E4E9',
                      error: '#FF3B30',
                      success: '#34C759',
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

function collectAllText(node: TestRenderer.ReactTestInstance): string {
    return node
        .findAllByType(Text)
        .map((t) => {
            const children = t.props.children;
            if (Array.isArray(children)) return children.join('');
            return children != null ? String(children) : '';
        })
        .join('\n');
}

function findButtonByLabel(
    root: TestRenderer.ReactTestInstance,
    label: string,
): TestRenderer.ReactTestInstance {
    for (const textNode of root.findAllByType(Text)) {
        const content = Array.isArray(textNode.props.children)
            ? textNode.props.children.join('')
            : String(textNode.props.children ?? '');
        if (content.trim() !== label) continue;
        let cur: TestRenderer.ReactTestInstance | null = textNode.parent;
        while (cur && typeof cur.props?.onPress !== 'function') {
            cur = cur.parent;
        }
        if (cur) return cur;
    }
    throw new Error(`Could not find Pressable with text "${label}"`);
}

async function flushMicrotasks() {
    await act(async () => {
        for (let i = 0; i < 40; i++) {
            await Promise.resolve();
        }
    });
}

describe('Models Modal Redesign: Wave Progress, Icons, Filters & Tablet Layout', () => {
    let parallelSpy: jest.SpyInstance;
    const origGet = Dimensions.get;

    beforeEach(() => {
        jest.clearAllMocks();
        mockThemeMode = 'dark';
        parallelSpy = jest.spyOn(Animated, 'parallel').mockImplementation(
            () =>
                ({
                    start: (cb?: (result: { finished: boolean }) => void) =>
                        cb?.({ finished: true }),
                    stop: jest.fn(),
                    reset: jest.fn(),
                }) as unknown as Animated.CompositeAnimation,
        );
    });

    afterEach(() => {
        parallelSpy.mockRestore();
        Dimensions.get = origGet;
    });

    it('renders ColorOsWaveProgressBar in active and paused states with clamped accessibility bounds', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <ColorOsWaveProgressBar
                    progress={64}
                    active
                    paused={false}
                    isDark
                    testID="wave-bar"
                />,
            );
        });
        const activeBar = renderer.root.findByProps({
            accessibilityRole: 'progressbar',
        });
        expect(activeBar.props.accessibilityValue).toEqual({
            min: 0,
            max: 100,
            now: 64,
        });
        expect(activeBar.props.accessibilityState).toEqual({ busy: true });

        act(() => {
            renderer.update(
                <ColorOsWaveProgressBar
                    progress={140}
                    active
                    paused
                    isDark={false}
                    testID="wave-bar"
                />,
            );
        });
        const pausedBar = renderer.root.findByProps({
            accessibilityRole: 'progressbar',
        });
        expect(pausedBar.props.accessibilityValue.now).toBe(100);
        expect(pausedBar.props.accessibilityState).toEqual({ busy: false });

        act(() => {
            renderer.update(
                <ColorOsWaveProgressBar
                    progress={-12}
                    active={false}
                    isDark
                    testID="wave-bar"
                />,
            );
        });
        expect(
            renderer.root.findByProps({ accessibilityRole: 'progressbar' }).props
                .accessibilityValue.now,
        ).toBe(0);

        act(() => {
            renderer.unmount();
        });
    });

    it('resolves distinct monochrome ModelFamilyIcon emblems across catalog & custom models', () => {
        expect(
            getModelFamily({
                id: 'gemma-4-e2b-it-litert-lm',
                name: 'gemma-4-E2B-it',
                tag: 'litert-community',
                supportsVision: true,
                supportsAudio: true,
                supportsThinking: true,
                isEmbedding: false,
            }),
        ).toBe('gemma');
        expect(
            getModelFamily({
                id: 'qwen3-4b',
                name: 'Qwen3-4B',
                tag: 'litert-community',
                supportsVision: false,
                supportsAudio: false,
                supportsThinking: true,
                isEmbedding: false,
            }),
        ).toBe('qwen');
        expect(
            getModelFamily({
                id: 'deepseek-r1-distill-qwen-1.5b',
                name: 'DeepSeek-R1-Distill-Qwen-1.5B',
                tag: 'litert-community',
                supportsVision: false,
                supportsAudio: false,
                supportsThinking: true,
                isEmbedding: false,
            }),
        ).toBe('deepseek');
        expect(
            getModelFamily({
                id: 'fun-asr-nano-2512',
                name: 'Fun-ASR-Nano-2512',
                tag: 'litert-community',
                supportsVision: false,
                supportsAudio: true,
                supportsThinking: false,
                isEmbedding: false,
                isASR: true,
            }),
        ).toBe('asr');
        expect(
            getModelFamily({
                id: 'custom-local',
                name: 'Local Weights',
                tag: 'custom-import',
                supportsVision: false,
                supportsAudio: false,
                supportsThinking: false,
                isEmbedding: false,
            }),
        ).toBe('custom');

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <ModelFamilyIcon model={AVAILABLE_MODELS[0]} color="#FFFFFF" size={20} />,
            );
        });
        expect(renderer.toJSON()).not.toBeNull();
        act(() => {
            renderer.unmount();
        });
    });

    it('switches between 1-column phone layout and 2-column tablet layout cleanly', async () => {
        const store = configureStore({ reducer: { llm: llmReducer } });

        // Phone width (< 768)
        Dimensions.get = jest.fn(() => ({
            width: 390,
            height: 844,
            scale: 3,
            fontScale: 1,
        }));

        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <Provider store={store}>
                    <ModelSelectorModal
                        visible
                        onClose={jest.fn()}
                        selectedModelId={AVAILABLE_MODELS[0].id}
                        onSelectModel={jest.fn()}
                    />
                </Provider>,
            );
        });
        await flushMicrotasks();

        const phoneList = renderer.root.findByType(FlatList);
        expect(phoneList.props.numColumns).toBe(1);
        expect(phoneList.props.data.length).toBeGreaterThan(0);

        const sheetNode = renderer.root.findAllByProps({ testID: 'models-modal-sheet' })[0];
        const flattenedSheet = Object.assign({}, ...[sheetNode.props.style].flat(3).filter(Boolean));
        expect(typeof flattenedSheet.height).toBe('number');
        expect(flattenedSheet.height).toBeGreaterThan(400);

        await act(async () => {
            renderer.unmount();
        });

        // Tablet width (>= 768)
        Dimensions.get = jest.fn(() => ({
            width: 1024,
            height: 768,
            scale: 2,
            fontScale: 1,
        }));
        mockThemeMode = 'light';

        let tabletRenderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tabletRenderer = TestRenderer.create(
                <Provider store={store}>
                    <ModelSelectorModal
                        visible
                        onClose={jest.fn()}
                        selectedModelId={AVAILABLE_MODELS[0].id}
                        onSelectModel={jest.fn()}
                    />
                </Provider>,
            );
        });
        await flushMicrotasks();

        const tabletList = tabletRenderer.root.findByType(FlatList);
        expect(tabletList.props.numColumns).toBe(2);

        await act(async () => {
            tabletRenderer.unmount();
        });
    });

    it('filters catalog models by category pill and recovers cleanly from empty Ready filter', async () => {
        const store = configureStore({ reducer: { llm: llmReducer } });
        const readyModel = AVAILABLE_MODELS[0];

        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <Provider store={store}>
                    <ModelSelectorModal
                        visible
                        onClose={jest.fn()}
                        selectedModelId={readyModel.id}
                        onSelectModel={jest.fn()}
                    />
                </Provider>,
            );
        });
        await flushMicrotasks();

        // Filter to Ready with 0 downloaded models -> shows empty state + Show All Models button
        act(() => {
            findButtonByLabel(renderer.root, 'Ready').props.onPress();
        });
        expect(collectAllText(renderer.root)).toContain('No matching models');

        // Recover via Show All Models button
        act(() => {
            findButtonByLabel(renderer.root, 'Show All Models').props.onPress();
        });
        expect(renderer.root.findByType(FlatList).props.data.length).toBeGreaterThan(5);

        // Mark one model downloaded and filter Ready
        await act(async () => {
            store.dispatch(
                setDownloaded({
                    modelId: readyModel.id,
                    localPath: `/models/${readyModel.fileName}`,
                }),
            );
        });
        act(() => {
            findButtonByLabel(renderer.root, 'Ready').props.onPress();
        });
        const readyData = renderer.root.findByType(FlatList).props.data as ModelInfo[];
        expect(readyData.map((m) => m.id)).toEqual([readyModel.id]);

        // Filter Audio
        act(() => {
            findButtonByLabel(renderer.root, 'Audio').props.onPress();
        });
        const audioData = renderer.root.findByType(FlatList).props.data as ModelInfo[];
        expect(audioData.length).toBeGreaterThan(0);
        expect(audioData.every((m) => m.supportsAudio || m.isASR)).toBe(true);

        await act(async () => {
            renderer.unmount();
        });
    });

    it('updates CustomModelConfigModal capabilities, context window, and saves cleanly', () => {
        const customModel: ModelInfo = {
            id: 'custom-llama-8k',
            name: 'Custom Llama',
            tag: 'custom-import',
            size: '1.8 GB',
            description: 'Custom imported weights',
            url: '',
            fileName: 'llama-8k.litertlm',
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
        const onSave = jest.fn();
        const onClose = jest.fn();

        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <CustomModelConfigModal
                    visible
                    model={customModel}
                    onClose={onClose}
                    onSave={onSave}
                />,
            );
        });

        act(() => {
            findButtonByLabel(renderer.root, '128K').props.onPress();
        });
        act(() => {
            findButtonByLabel(renderer.root, 'Save Changes').props.onPress();
        });

        expect(onSave).toHaveBeenCalledTimes(1);
        expect(onSave.mock.calls[0][0].maxContextLength).toBe(128000);
        expect(onClose).toHaveBeenCalledTimes(1);

        act(() => {
            renderer.unmount();
        });
    });
});
