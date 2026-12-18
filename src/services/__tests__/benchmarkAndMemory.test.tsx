const mockAsyncStore = new Map<string, string>();
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async (k: string) => mockAsyncStore.get(k) ?? null),
    setItem: jest.fn(async (k: string, v: string) => {
      mockAsyncStore.set(k, v);
    }),
    removeItem: jest.fn(async (k: string) => {
      mockAsyncStore.delete(k);
    }),
  },
}));

jest.mock('react-native-reanimated', () => {
  const { View } = require('react-native');
  return {
    __esModule: true,
    default: { View },
    useSharedValue: (v: number) => ({ value: v }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: (v: number) => v,
    withSpring: (v: number) => v,
    cancelAnimation: jest.fn(),
  };
});

jest.mock('react-native-svg', () => {
  const ReactLib = require('react');
  class MockSvg extends ReactLib.Component<Record<string, unknown>> {
    render() {
      return ReactLib.createElement('SvgMock', this.props, this.props.children);
    }
  }
  return { __esModule: true, default: MockSvg, Path: MockSvg };
});

const mockSetKeepScreenOn = jest.fn().mockResolvedValue(true);
const mockGetDeviceDiagnostics = jest.fn(async () => ({
  brand: 'OnePlus',
  manufacturer: 'OnePlus',
  model: 'CPH2585',
  device: 'aston',
  hardware: 'qcom',
  socModel: 'SM8550',
  board: 'kalama',
  abis: 'arm64-v8a',
  cpuCores: 8,
  androidVersion: '15',
  sdkInt: 35,
  totalRamBytes: 16 * 1024 * 1024 * 1024,
  availableRamBytes: 7 * 1024 * 1024 * 1024,
  nativeHeapAllocatedBytes: 180 * 1024 * 1024,
  nativeHeapSizeBytes: 256 * 1024 * 1024,
  freeDiskBytes: 42 * 1024 * 1024 * 1024,
}));
const mockPurgeNativeAllocator = jest.fn(async () => ({
  purged: true,
  nativeHeapBeforeBytes: 180 * 1024 * 1024,
  nativeHeapAfterBytes: 95 * 1024 * 1024,
}));

jest.mock('../../native/turbo_modules/Memory/NativeMemory', () => ({
  __esModule: true,
  default: {
    getMemoryInfo: jest.fn(async () => ({
      totalBytes: 16 * 1024 * 1024 * 1024,
      availableBytes: 7 * 1024 * 1024 * 1024,
      usedBytes: 9 * 1024 * 1024 * 1024,
      nativeHeapBytes: 180 * 1024 * 1024,
      isLowMemory: false,
    })),
    getFreeDiskBytes: jest.fn(async () => 42 * 1024 * 1024 * 1024),
    setKeepScreenOn: (...args: any[]) => mockSetKeepScreenOn(...args),
    getDeviceDiagnostics: () => mockGetDeviceDiagnostics(),
    purgeNativeAllocator: () => mockPurgeNativeAllocator(),
  },
}));

const mockRunBenchmark = jest.fn(async (_opts?: any) => ({
  prefillTokens: 256,
  decodeTokens: 128,
  timeToFirstTokenInSecond: 0.42,
  lastPrefillTokensPerSecond: 184.5,
  lastDecodeTokensPerSecond: 29.8,
  benchmarkDurationInSecond: 4.9,
}));

jest.mock('../llmService', () => ({
  __esModule: true,
  resolveBackendChain: (_p: string, pref: string, supported: string[]) =>
    pref && pref !== 'AUTO' ? [pref] : supported,
  default: {
    runBenchmark: (opts: any) => mockRunBenchmark(opts),
    unloadModel: jest.fn().mockResolvedValue(true),
    stopGeneration: jest.fn().mockResolvedValue(true),
    getThermalStatus: jest.fn(async () => ({
      status: 0,
      label: 'Cool',
      headroom: 1.0,
      isThrottling: false,
      isSevere: false,
    })),
  },
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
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

import React from 'react';
import { Text } from 'react-native';
import ReactTestRenderer, { act } from 'react-test-renderer';
import { Provider } from 'react-redux';
import { configureStore } from '@reduxjs/toolkit';
import llmReducer, { AVAILABLE_MODELS, setDownloaded } from '../../store/slices/llmSlice';
import {
  clearBenchmarkHistory,
  loadBenchmarkHistory,
  sanitizeBenchmarkTokenCount,
  saveBenchmarkRun,
} from '../benchmarkHistoryService';
import {
  acquireScreenKeepAwake,
  getKeepAwakeCountForTesting,
  purgeNativeAllocatorWithStats,
  readDeviceDiagnostics,
  releaseScreenKeepAwake,
  resetKeepAwakeForTesting,
} from '../memory/memoryBudget';
import DiagnosticsBenchmarkModal from '../../components/DiagnosticsBenchmarkModal';

function collectText(root: ReactTestRenderer.ReactTestInstance): string {
  return root
    .findAllByType(Text)
    .map((n) => (Array.isArray(n.props.children) ? n.props.children.join('') : String(n.props.children ?? '')))
    .join('\n');
}

describe('Keep-Awake, Device Diagnostics & Benchmark Suite', () => {
  beforeEach(() => {
    mockAsyncStore.clear();
    jest.clearAllMocks();
    resetKeepAwakeForTesting();
  });

  it('ref-counts keep-awake across overlapping generation and benchmark callers', async () => {
    await acquireScreenKeepAwake();
    expect(getKeepAwakeCountForTesting()).toBe(1);
    expect(mockSetKeepScreenOn).toHaveBeenCalledWith(true);

    await acquireScreenKeepAwake();
    expect(getKeepAwakeCountForTesting()).toBe(2);
    expect(mockSetKeepScreenOn).toHaveBeenCalledTimes(1);

    await releaseScreenKeepAwake();
    expect(getKeepAwakeCountForTesting()).toBe(1);
    expect(mockSetKeepScreenOn).toHaveBeenCalledTimes(1);

    await releaseScreenKeepAwake();
    expect(getKeepAwakeCountForTesting()).toBe(0);
    expect(mockSetKeepScreenOn).toHaveBeenLastCalledWith(false);
  });

  it('persists benchmark runs and sanitizes custom token counts', async () => {
    expect(sanitizeBenchmarkTokenCount('2', 64)).toBe(8);
    expect(sanitizeBenchmarkTokenCount('99999', 64)).toBe(2048);
    expect(sanitizeBenchmarkTokenCount('abc', 64)).toBe(64);

    await saveBenchmarkRun({
      modelId: 'gemma',
      modelName: 'Gemma 4',
      backend: 'GPU',
      presetId: 'fast',
      prefillTokens: 32,
      decodeTokens: 32,
      maxTokens: 4096,
      prefillTokPerSec: 120,
      decodeTokPerSec: 25,
      ttftMs: 250,
    });
    const list = await loadBenchmarkHistory();
    expect(list).toHaveLength(1);
    expect(list[0].decodeTokPerSec).toBe(25);

    await clearBenchmarkHistory();
    await expect(loadBenchmarkHistory()).resolves.toEqual([]);
  });

  it('reads native diagnostics and purges allocator with before/after stats', async () => {
    const diag = await readDeviceDiagnostics();
    expect(diag?.socModel).toBe('SM8550');
    const purge = await purgeNativeAllocatorWithStats();
    expect(purge?.purged).toBe(true);
    expect(purge?.nativeHeapBeforeBytes).toBeGreaterThan(purge!.nativeHeapAfterBytes);
  });

  it('renders benchmark suite presets, saves runs, and purges native RAM in diagnostics tab', async () => {
    const store = configureStore({ reducer: { llm: llmReducer } });
    const firstModel = AVAILABLE_MODELS[0];
    store.dispatch(setDownloaded({ modelId: firstModel.id, localPath: '/data/models/test.litertlm' }));

    let tree!: ReactTestRenderer.ReactTestRenderer;
    await act(async () => {
      tree = ReactTestRenderer.create(
        <Provider store={store}>
          <DiagnosticsBenchmarkModal visible onClose={jest.fn()} initialTab="benchmarks" />
        </Provider>,
      );
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

    await act(async () => {
      tree.root.findByProps({ testID: 'bench-preset-stress' }).props.onPress();
    });
    await act(async () => {
      await tree.root.findByProps({ testID: 'run-benchmark-suite-btn' }).props.onPress();
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

    expect(mockRunBenchmark).toHaveBeenCalledWith(
      expect.objectContaining({
        prefillTokens: 256,
        decodeTokens: 128,
      }),
    );
    expect(collectText(tree.root)).toContain('Comparison History (1)');
    expect(collectText(tree.root)).toContain('29.8 tok/s');

    // Switch to Device Diagnostics tab
    await act(async () => {
      tree.root.findByProps({ testID: 'diag-tab-diagnostics' }).props.onPress();
    });
    const diagText = collectText(tree.root);
    expect(diagText).toContain('SM8550');
    expect(diagText).toContain('arm64-v8a');

    await act(async () => {
      await tree.root.findByProps({ testID: 'diag-purge-ram-btn' }).props.onPress();
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(collectText(tree.root)).toContain('Native heap: 180.0 MB');

    await act(async () => {
      tree.unmount();
    });
  });
});
