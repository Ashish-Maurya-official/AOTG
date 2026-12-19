let mockPlatformOs: 'android' | 'ios' = 'android';
const mockScanDevice = jest.fn();
const mockScanModel = jest.fn();

jest.mock('react-native', () => ({
  Platform: {
    get OS() {
      return mockPlatformOs;
    },
    select: (obj: Record<string, unknown>) => obj[mockPlatformOs],
  },
  NativeEventEmitter: jest.fn(() => ({
    addListener: jest.fn(() => ({ remove: jest.fn() })),
  })),
  NativeModules: {},
  TurboModuleRegistry: {
    get: jest.fn(() => null),
    getEnforcing: jest.fn(() => ({})),
  },
}));

jest.mock('../../native/turbo_modules/Memory/NativeMemory', () => ({
  __esModule: true,
  default: null,
}));

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => undefined),
    removeItem: jest.fn(async () => undefined),
  },
}));

jest.mock('../../native/turbo_modules/LLM/NativeLLM', () => ({
  __esModule: true,
  default: {
    scanDeviceCapabilities: (force: boolean) => mockScanDevice(force),
    scanModelFile: (p: string, f: string, b: string, c: number) => mockScanModel(p, f, b, c),
  },
}));

import {
  applyReportToModelInfo,
  classifyInitError,
  evaluateRemoteModelCompatibility,
  getDeviceCapabilities,
  resetCompatibilityScannerCachesForTests,
  scanLocalModelFile,
  type DeviceCapabilitiesResult,
  type ModelCompatibilityReport,
} from '../compatibilityScanner';
import { resolveBackendChain } from '../llmService';
import {
  inferModelCapabilities,
  inferQuantizationFromFilename,
  parseCompiledContextCapFromFilename,
} from '../../utils/modelMatching';
import type { ModelInfo } from '../../store/slices/llmSlice';

const ANDROID_CAPS: DeviceCapabilitiesResult = {
  platform: 'android',
  runtimeVersion: '0.20.0',
  sdkInt: 35,
  is64Bit: true,
  supportedAbis: ['arm64-v8a'],
  cpuCores: 8,
  cpuFeatures: ['asimd', 'fp16'],
  isEmulator: false,
  socModel: 'SM8650',
  hardware: 'qcom',
  board: 'pineapple',
  socVendor: 'qualcomm',
  glEsVersion: '3.2',
  vulkanSupported: true,
  vulkanHardwareVersion: 0x00403000,
  vulkanHardwareLevel: 1,
  openClAvailable: true,
  openClLibraries: ['libOpenCL.so'],
  hasAnyNpuRuntime: false,
  npuDispatchLibraries: [],
  npuRuntimeVendors: [],
  totalRamBytes: 8 * 1024 ** 3,
  availableRamBytes: 4 * 1024 ** 3,
  memoryClassMb: 256,
  largeMemoryClassMb: 512,
  isLowRamDevice: false,
  freeDiskBytes: 20 * 1024 ** 3,
  thermalStatus: 0,
  thermalLabel: 'Cool',
  thermalHeadroom: 0.5,
  thermalIsSevere: false,
};

describe('compatibilityScanner & modelMatching helpers', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockPlatformOs = 'android';
    resetCompatibilityScannerCachesForTests();
  });

  it('parses compiled context caps and quantization from filenames', () => {
    expect(parseCompiledContextCapFromFilename('qwen3_0.6b_nothink_q4_block32_ekv1280.litertlm')).toBe(1280);
    expect(parseCompiledContextCapFromFilename('LFM3-VL-2B_int4_ctx4096.litertlm')).toBe(4096);
    expect(parseCompiledContextCapFromFilename('lfm3-audio-2b_int4_b128_c2048_h30.litertlm')).toBe(2048);
    expect(parseCompiledContextCapFromFilename('EmbeddingGemma-300M_seq256_Google_Tensor_G4.litertlm')).toBe(256);
    expect(inferQuantizationFromFilename('Qwen3-1.7B_dynamic_wi4b32_afp32.litertlm')).toBe('int4');
    expect(inferQuantizationFromFilename('MiniCPM5-1B_dynamic_wi8_afp32.litertlm')).toBe('int8');
    expect(inferModelCapabilities('LFM3-VL-2B_int4_ctx4096.litertlm').quantization).toBe('int4');
  });

  it('hard-blocks .task, iOS local runtime, and NPU-only models when no runtime exists', async () => {
    const taskRes = evaluateRemoteModelCompatibility(
      { fileName: 'gemma-2b.task', sizeBytes: 1_000_000_000 },
      ANDROID_CAPS,
      null,
      10 * 1024 ** 3,
    );
    expect(taskRes.verdict).toBe('UNSUPPORTED');
    expect(taskRes.hardBlockDownload).toBe(true);
    expect(taskRes.badgeLabel).toBe('UNSUPPORTED .TASK');

    const npuRes = evaluateRemoteModelCompatibility(
      { fileName: 'Gemma3-1B-IT_G3.litertlm', supportedBackends: ['NPU'], sizeBytes: 800_000_000 },
      ANDROID_CAPS,
      null,
      10 * 1024 ** 3,
    );
    expect(npuRes.verdict).toBe('UNSUPPORTED');
    expect(npuRes.hardBlockDownload).toBe(true);
    expect(npuRes.badgeLabel).toBe('NPU REQ');

    mockPlatformOs = 'ios';
    const iosCaps = await getDeviceCapabilities();
    expect(iosCaps?.platform).toBe('ios');
    const iosReport = await scanLocalModelFile('/tmp/model.litertlm');
    expect(iosReport?.verdict).toBe('UNSUPPORTED');
    expect(iosReport?.blockers[0]?.code).toBe('IOS_NO_LOCAL_RUNTIME');
  });

  it('applies verified binary scan metadata over filename guesses and skips NPU when runtime absent', () => {
    const base: ModelInfo = {
      id: 'custom-test',
      name: 'Custom Test',
      tag: 'custom-import',
      size: '1.2 GB',
      description: '',
      url: '',
      fileName: 'custom-model.litertlm',
      badge: 'Custom',
      supportsVision: false,
      supportsAudio: false,
      supportsThinking: false,
      supportedBackends: ['NPU', 'GPU', 'CPU'],
      maxContextLength: 4096,
      quantization: undefined,
      isEmbedding: false,
      isCoder: false,
      isInstruct: true,
      supportsFunctionCalling: false,
      isDraftModel: false,
    };
    const report: ModelCompatibilityReport = {
      verdict: 'SUPPORTED',
      format: 'litertlm',
      isValidContainer: true,
      metadataAvailable: true,
      fileSizeBytes: 1_200_000_000,
      modelType: 'LLM',
      compiledMaxContextTokens: 2048,
      isDynamicContext: false,
      supportsVision: true,
      supportsAudio: true,
      supportsThinking: true,
      supportsFunctionCalling: true,
      hasSpeculativeDecoding: false,
      quantization: 'int4',
      reportedTextBackends: ['GPU', 'CPU'],
      reportedVisionBackends: ['GPU'],
      reportedAudioBackends: ['CPU'],
      effectiveTextBackends: ['GPU', 'CPU'],
      effectiveVisionBackends: ['GPU'],
      effectiveAudioBackends: ['CPU'],
      recommendedBackend: 'GPU',
      recommendedContextCap: 2048,
      estimatedRequiredRamBytes: 2_000_000_000,
      availableRamBytes: 4_000_000_000,
      blockers: [],
      warnings: [],
      remediations: [],
    };
    const merged = applyReportToModelInfo(base, report);
    expect(merged.supportsVision).toBe(true);
    expect(merged.supportsAudio).toBe(true);
    expect(merged.supportsThinking).toBe(true);
    expect(merged.supportsFunctionCalling).toBe(true);
    expect(merged.maxContextLength).toBe(2048);
    expect(merged.quantization).toBe('int4');
    expect(merged.supportedBackends).toEqual(['GPU', 'CPU']);

    expect(resolveBackendChain('model-npu.litertlm', 'AUTO', ['NPU', 'GPU', 'CPU'], false)).toEqual(['GPU', 'CPU']);
    expect(resolveBackendChain('model-npu.litertlm', 'NPU', ['NPU', 'GPU', 'CPU'], false)).toEqual(['GPU', 'CPU']);
    expect(classifyInitError('No usable Dispatch runtime found')).toContain('vendor NPU runtime');
    expect(classifyInitError('Unsupported or unknown file format')).toContain('0.20.0');
  });
});
