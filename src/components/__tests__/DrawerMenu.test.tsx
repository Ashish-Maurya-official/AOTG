import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, BackHandler, Dimensions, FlatList, Text } from 'react-native';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import DrawerMenu from '../DrawerMenu';
import OneUiFluidProgressBar from '../OneUiFluidProgressBar';
import llmReducer, {
    AVAILABLE_MODELS,
    setLoadedModel,
} from '../../store/slices/llmSlice';
import themeReducer from '../../store/slices/themeSlice';
import { loadSessions, deleteSession, type ChatSession } from '../../services/chatStorageService';
import NativeMemory from '../../native/turbo_modules/Memory/NativeMemory';
import LLMService from '../../services/llmService';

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

jest.mock('react-native-haptic-feedback', () => ({
    __esModule: true,
    default: {
        trigger: jest.fn(),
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
            ease: jest.fn(),
            quad: jest.fn(),
            cubic: jest.fn(),
            out: () => jest.fn(),
            inOut: () => jest.fn(),
            bezier: () => jest.fn(),
        },
        interpolate: (val: number, _input: number[], output: number[]) =>
            val <= 0 ? output[0] : output[1],
        useSharedValue: (initial: number) => ({ value: initial }),
        useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
        withTiming: (val: number) => val,
        withSpring: (val: number) => val,
        withRepeat: (val: number) => val,
        withSequence: (val: number) => val,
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

jest.mock('../../services/chatStorageService', () => ({
    loadSessions: jest.fn(async () => []),
    deleteSession: jest.fn(async () => undefined),
}));

jest.mock('../../native/turbo_modules/Memory/NativeMemory', () => ({
    __esModule: true,
    default: {
        getMemoryInfo: jest.fn(async () => ({
            totalBytes: 8 * 1024 * 1024 * 1024,
            availableBytes: 3.6 * 1024 * 1024 * 1024,
            usedBytes: 4.4 * 1024 * 1024 * 1024,
            isLowMemory: false,
        })),
    },
}));

jest.mock('../../services/llmService', () => ({
    __esModule: true,
    default: {
        getContextUsage: jest.fn(async () => ({ tokenCount: 128, maxTokens: 4096 })),
    },
}));

const mockLoadSessions = jest.mocked(loadSessions);
const mockDeleteSession = jest.mocked(deleteSession);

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

function findButtonByText(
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
    throw new Error(`Could not find Pressable containing "${label}"`);
}

function createTestStore() {
    return configureStore({
        reducer: {
            llm: llmReducer,
            theme: themeReducer,
        },
    });
}

describe('DrawerMenu redesign & OneUiFluidProgressBar', () => {
    const origGet = Dimensions.get;

    beforeEach(() => {
        jest.clearAllMocks();
        jest.useFakeTimers();
        mockThemeMode = 'dark';
        mockLoadSessions.mockResolvedValue([]);
    });

    afterEach(() => {
        jest.useRealTimers();
        Dimensions.get = origGet;
    });

    it('renders OneUiFluidProgressBar in active and standby modes with clamped bounds', () => {
        let renderer!: TestRenderer.ReactTestRenderer;
        act(() => {
            renderer = TestRenderer.create(
                <OneUiFluidProgressBar progress={55} active isDark testID="ram-bar" />,
            );
        });

        const activeNode = renderer.root.findByProps({ accessibilityRole: 'progressbar' });
        expect(activeNode.props.accessibilityValue).toEqual({
            min: 0,
            max: 100,
            now: 55,
        });
        expect(activeNode.props.accessibilityState).toEqual({ busy: true });

        act(() => {
            renderer.update(
                <OneUiFluidProgressBar
                    progress={160}
                    active={false}
                    isDark={false}
                    testID="ram-bar"
                />,
            );
        });
        const standbyNode = renderer.root.findByProps({ accessibilityRole: 'progressbar' });
        expect(standbyNode.props.accessibilityValue.now).toBe(100);
        expect(standbyNode.props.accessibilityState).toEqual({ busy: false });

        act(() => {
            renderer.update(
                <OneUiFluidProgressBar progress={Number.NaN} active={false} isDark testID="ram-bar" />,
            );
        });
        expect(
            renderer.root.findByProps({ accessibilityRole: 'progressbar' }).props.accessibilityValue
                .now,
        ).toBe(0);

        act(() => {
            renderer.unmount();
        });
    });

    it('handles open/closed pointer states, hardware Back press, and navigation actions', async () => {
        const store = createTestStore();
        const onClose = jest.fn();
        const onNewChat = jest.fn();
        const onOpenAgent = jest.fn();
        const onOpenModelSelector = jest.fn();
        const onOpenSettings = jest.fn();
        const addBackSpy = jest.spyOn(BackHandler, 'addEventListener');

        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <Provider store={store}>
                    <DrawerMenu
                        isVisible={false}
                        onClose={onClose}
                        onNewChat={onNewChat}
                        onOpenAgent={onOpenAgent}
                        onOpenModelSelector={onOpenModelSelector}
                        onOpenSettings={onOpenSettings}
                    />
                </Provider>,
            );
        });

        const closedRoot = renderer.root.findByProps({ testID: 'drawer-menu-root' });
        expect(closedRoot.props.pointerEvents).toBe('none');
        expect(closedRoot.props.accessibilityElementsHidden).toBe(true);

        // Open drawer
        await act(async () => {
            renderer.update(
                <Provider store={store}>
                    <DrawerMenu
                        isVisible
                        onClose={onClose}
                        onNewChat={onNewChat}
                        onOpenAgent={onOpenAgent}
                        onOpenModelSelector={onOpenModelSelector}
                        onOpenSettings={onOpenSettings}
                    />
                </Provider>,
            );
        });
        const openRoot = renderer.root.findByProps({ testID: 'drawer-menu-root' });
        expect(openRoot.props.pointerEvents).toBe('auto');
        expect(openRoot.props.accessibilityElementsHidden).toBe(false);
        expect(addBackSpy).toHaveBeenCalledWith('hardwareBackPress', expect.any(Function));

        // Settle open timer and verify Agent Mode action triggers close + callback
        await act(async () => {
            jest.advanceTimersByTime(250);
            await Promise.resolve();
        });

        act(() => {
            findButtonByText(renderer.root, 'Agent Mode').props.onPress();
        });
        await act(async () => {
            jest.advanceTimersByTime(230);
        });
        expect(onClose).toHaveBeenCalled();
        expect(onOpenAgent).toHaveBeenCalledTimes(1);

        // Toggle theme & open Settings
        act(() => {
            renderer.root.findByProps({ accessibilityLabel: 'Toggle Theme' }).props.onPress();
        });
        expect(store.getState().theme.themeMode).toBe('light');

        act(() => {
            renderer.root.findByProps({ accessibilityLabel: 'Open Settings' }).props.onPress();
        });
        await act(async () => {
            jest.advanceTimersByTime(230);
        });
        expect(onOpenSettings).toHaveBeenCalledTimes(1);

        addBackSpy.mockRestore();
        await act(async () => {
            renderer.unmount();
        });
    });

    it('renders grouped virtualized chat sessions, telemetry state, and handles deletion', async () => {
        const now = Date.now();
        const mockSessions: ChatSession[] = [
            {
                id: 's-today',
                title: 'Offline Architecture',
                messages: [],
                createdAt: now - 120000,
                updatedAt: now - 120000,
                modelName: AVAILABLE_MODELS[0].name,
                backend: 'GPU',
            },
            {
                id: 's-old',
                title: 'Legacy Benchmark',
                messages: [],
                createdAt: now - 3 * 86400000,
                updatedAt: now - 3 * 86400000,
                modelName: AVAILABLE_MODELS[0].name,
                backend: 'GPU',
            },
        ];
        mockLoadSessions.mockResolvedValue(mockSessions);

        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation((_t, _m, buttons) => {
            const deleteBtn = buttons?.find((b) => b.style === 'destructive');
            deleteBtn?.onPress?.();
        });

        const store = createTestStore();
        store.dispatch(setLoadedModel({ modelId: AVAILABLE_MODELS[0].id, backend: 'GPU' }));
        const onSelectSession = jest.fn();
        const onDeleteSession = jest.fn();

        let renderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            renderer = TestRenderer.create(
                <Provider store={store}>
                    <DrawerMenu
                        isVisible
                        onClose={jest.fn()}
                        activeSessionId="s-today"
                        onSelectSession={onSelectSession}
                        onDeleteSession={onDeleteSession}
                    />
                </Provider>,
            );
            for (let i = 0; i < 20; i++) {
                await Promise.resolve();
            }
        });

        const historyList = renderer.root.findByType(FlatList);
        expect(historyList.props.data).toHaveLength(4); // 2 headers + 2 sessions

        const textDump = collectAllText(renderer.root);
        expect(textDump).toContain('TODAY');
        expect(textDump).toContain('PREVIOUS 7 DAYS');
        expect(textDump).toContain('Offline Architecture');
        expect(textDump).toContain('ACTIVE IN RAM');
        expect(textDump).toContain('RAM: 4.4 / 8.0 GB');
        expect(textDump).toContain('Free: 3.6 GB');
        expect(NativeMemory?.getMemoryInfo).toHaveBeenCalled();
        expect(LLMService.getContextUsage).toHaveBeenCalled();

        // Select session
        act(() => {
            findButtonByText(renderer.root, 'Offline Architecture').props.onPress();
        });
        await act(async () => {
            jest.advanceTimersByTime(230);
        });
        expect(onSelectSession).toHaveBeenCalledWith('s-today');

        // Delete session triggers confirmation & reloads list
        await act(async () => {
            renderer.root
                .findByProps({ accessibilityLabel: 'Delete chat Legacy Benchmark' })
                .props.onPress({ stopPropagation: jest.fn() });
            for (let i = 0; i < 15; i++) {
                await Promise.resolve();
            }
        });
        expect(mockDeleteSession).toHaveBeenCalledWith('s-old');
        expect(onDeleteSession).toHaveBeenCalledWith('s-old');

        alertSpy.mockRestore();
        await act(async () => {
            renderer.unmount();
        });
    });

    it('adapts drawer geometry for Tablet floating glass panel vs Phone docked sheet', async () => {
        const store = createTestStore();

        Dimensions.get = jest.fn(() => ({
            width: 390,
            height: 844,
            scale: 3,
            fontScale: 1,
        }));

        let phoneRenderer!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            phoneRenderer = TestRenderer.create(
                <Provider store={store}>
                    <DrawerMenu isVisible onClose={jest.fn()} />
                </Provider>,
            );
        });
        const phonePanel = phoneRenderer.root.findAllByProps({ testID: 'drawer-menu-panel' })[0];
        const phoneStyle = Object.assign({}, ...[phonePanel.props.style].flat(3).filter(Boolean));
        expect(phoneStyle.left).toBe(0);
        expect(phoneStyle.borderTopRightRadius).toBe(26);
        await act(async () => {
            phoneRenderer.unmount();
        });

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
                    <DrawerMenu isVisible onClose={jest.fn()} />
                </Provider>,
            );
        });
        const tabletPanel = tabletRenderer.root.findAllByProps({ testID: 'drawer-menu-panel' })[0];
        const tabletStyle = Object.assign({}, ...[tabletPanel.props.style].flat(3).filter(Boolean));
        expect(tabletStyle.left).toBeGreaterThanOrEqual(16);
        expect(tabletStyle.borderRadius).toBe(28);
        expect(tabletStyle.width).toBe(390);
        await act(async () => {
            tabletRenderer.unmount();
        });
    });
});
