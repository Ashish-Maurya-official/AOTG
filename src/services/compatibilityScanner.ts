import { Platform } from 'react-native';
import type {
  CompatibilityVerdict,
  DeviceCapabilitiesResult,
  DiagnosticIssue,
  ModelCompatibilityReport,
} from '../native/turbo_modules/LLM/NativeLLM';
import LLMService from './llmService';
import type { BackendType, ModelInfo } from '../store/slices/llmSlice';
import {
  evaluateModelFitFromSnapshot,
  type DeviceMemorySnapshot,
} from './memory/memoryBudget';
import {
  inferQuantizationFromFilename,
  parseCompiledContextCapFromFilename,
} from '../utils/modelMatching';
import { parseModelSizeBytes } from '../utils/formatters';

export type { CompatibilityVerdict, DeviceCapabilitiesResult, DiagnosticIssue, ModelCompatibilityReport };

const DISK_PREFLIGHT_MULTIPLIER = 1.2;
const DEVICE_CACHE_TTL_MS = 60_000;
const REPORT_CACHE_MAX = 48;

let cachedDeviceCaps: { value: DeviceCapabilitiesResult; at: number } | null = null;
const reportCache = new Map<string, ModelCompatibilityReport>();

const IOS_UNSUPPORTED_DEVICE_CAPS: DeviceCapabilitiesResult = {
  platform: 'ios',
  runtimeVersion: 'none',
  sdkInt: 0,
  is64Bit: true,
  supportedAbis: ['arm64'],
  cpuCores: 0,
  cpuFeatures: [],
  isEmulator: false,
  socModel: '',
  hardware: '',
  board: '',
  socVendor: 'unknown',
  glEsVersion: '',
  vulkanSupported: false,
  vulkanHardwareVersion: 0,
  vulkanHardwareLevel: 0,
  openClAvailable: false,
  openClLibraries: [],
  hasAnyNpuRuntime: false,
  npuDispatchLibraries: [],
  npuRuntimeVendors: [],
  totalRamBytes: 0,
  availableRamBytes: 0,
  memoryClassMb: 0,
  largeMemoryClassMb: 0,
  isLowRamDevice: false,
  freeDiskBytes: 0,
  thermalStatus: 0,
  thermalLabel: 'Cool',
  thermalHeadroom: -1,
  thermalIsSevere: false,
};

function makeUnsupportedReport(
  code: string,
  message: string,
  remediation: string,
  format = 'unknown',
  fileSizeBytes = 0,
): ModelCompatibilityReport {
  return {
    verdict: 'UNSUPPORTED',
    format,
    isValidContainer: false,
    metadataAvailable: false,
    fileSizeBytes,
    modelType: 'LLM',
    compiledMaxContextTokens: 0,
    isDynamicContext: false,
    supportsVision: false,
    supportsAudio: false,
    supportsThinking: false,
    supportsFunctionCalling: false,
    hasSpeculativeDecoding: false,
    reportedTextBackends: [],
    reportedVisionBackends: [],
    reportedAudioBackends: [],
    effectiveTextBackends: [],
    effectiveVisionBackends: [],
    effectiveAudioBackends: [],
    recommendedBackend: 'CPU',
    recommendedContextCap: 2048,
    estimatedRequiredRamBytes: 0,
    availableRamBytes: 0,
    blockers: [{ code, message }],
    warnings: [],
    remediations: [remediation],
  };
}

export function resetCompatibilityScannerCachesForTests(): void {
  cachedDeviceCaps = null;
  reportCache.clear();
}

export async function getDeviceCapabilities(
  forceRefresh = false,
): Promise<DeviceCapabilitiesResult | null> {
  if (Platform.OS !== 'android') {
    return IOS_UNSUPPORTED_DEVICE_CAPS;
  }
  const now = Date.now();
  if (!forceRefresh && cachedDeviceCaps && now - cachedDeviceCaps.at < DEVICE_CACHE_TTL_MS) {
    return cachedDeviceCaps.value;
  }
  if (typeof LLMService?.scanDeviceCapabilities !== 'function') {
    return null;
  }
  try {
    const result = await LLMService.scanDeviceCapabilities(forceRefresh);
    if (result) {
      cachedDeviceCaps = { value: result, at: now };
      return result;
    }
    return null;
  } catch {
    return null;
  }
}

export async function scanLocalModelFile(
  pathOrUri: string,
  opts?: {
    fileName?: string;
    requestedBackend?: BackendType | string;
    requestedContextCap?: number;
    bypassCache?: boolean;
  },
): Promise<ModelCompatibilityReport | null> {
  if (!pathOrUri) return null;
  if (Platform.OS !== 'android') {
    return makeUnsupportedReport(
      'IOS_NO_LOCAL_RUNTIME',
      'On-device LiteRT-LM execution is currently available on Android only.',
      'Connect a remote OpenAI-compatible server on iOS or run local models on Android.',
      opts?.fileName?.toLowerCase().endsWith('.task') ? 'task' : 'litertlm',
    );
  }
  if (typeof LLMService?.scanModelFile !== 'function') {
    return null;
  }
  const fileName = opts?.fileName || '';
  const requestedBackend = opts?.requestedBackend || 'AUTO';
  const requestedContextCap = opts?.requestedContextCap || 4096;
  const cacheKey = `${pathOrUri}|${fileName}|${requestedBackend}|${requestedContextCap}`;
  if (!opts?.bypassCache && reportCache.has(cacheKey)) {
    return reportCache.get(cacheKey)!;
  }
  try {
    const report = await LLMService.scanModelFile(
      pathOrUri,
      fileName,
      requestedBackend,
      requestedContextCap,
    );
    if (report) {
      if (reportCache.size >= REPORT_CACHE_MAX) {
        const firstKey = reportCache.keys().next().value;
        if (firstKey !== undefined) reportCache.delete(firstKey);
      }
      reportCache.set(cacheKey, report);
    }
    return report ?? null;
  } catch {
    return null;
  }
}

export async function scanExternalModelUri(
  contentUri: string,
  fileName: string,
): Promise<ModelCompatibilityReport | null> {
  return scanLocalModelFile(contentUri, {
    fileName,
    bypassCache: true,
  });
}

function detectFilenameSocRequirement(fileName: string): { vendor: string; chipCode?: string } | null {
  const lower = fileName.toLowerCase();
  if (lower.includes('tensor_g') || lower.includes('tensor-g') || lower.includes('google_tensor')) {
    const gMatch = lower.match(/(?:tensor[_-]?g|_g)([2-6])\b/);
    return { vendor: 'google_tensor', chipCode: gMatch ? `g${gMatch[1]}` : undefined };
  }
  const qcomMatch = lower.match(/\b(sm\d{4})\b/);
  if (qcomMatch || lower.includes('qualcomm') || lower.includes('hexagon') || lower.includes('qnn')) {
    return { vendor: 'qualcomm', chipCode: qcomMatch?.[1] };
  }
  const mtkMatch = lower.match(/\b(mt\d{4})\b/);
  if (mtkMatch || lower.includes('mediatek') || lower.includes('neuropilot') || lower.includes('dimensity')) {
    return { vendor: 'mediatek', chipCode: mtkMatch?.[1] };
  }
  if (lower.includes('exynos')) {
    return { vendor: 'samsung' };
  }
  return null;
}

export interface RemoteCompatibilityInput {
  fileName: string;
  sizeBytes?: number;
  sizeLabel?: string;
  supportedBackends?: BackendType[];
  maxContextLength?: number;
  supportsVision?: boolean;
  supportsAudio?: boolean;
  isEmbedding?: boolean;
  isASR?: boolean;
  isOCR?: boolean;
  isDraftModel?: boolean;
  isExperimental?: boolean;
}

export function evaluateRemoteModelCompatibility(
  input: RemoteCompatibilityInput,
  deviceCaps: DeviceCapabilitiesResult | null,
  ramSnapshot: DeviceMemorySnapshot | null,
  freeDiskBytes: number | null,
  opts?: { contextCap?: number },
): {
  verdict: CompatibilityVerdict;
  blockers: DiagnosticIssue[];
  warnings: DiagnosticIssue[];
  badgeLabel: string | null;
  effectiveBackends: BackendType[];
  compiledContextCap: number | null;
  hardBlockDownload: boolean;
} {
  const blockers: DiagnosticIssue[] = [];
  const warnings: DiagnosticIssue[] = [];
  const lower = (input.fileName || '').toLowerCase();
  const fileSizeBytes =
    typeof input.sizeBytes === 'number' && input.sizeBytes > 0
      ? input.sizeBytes
      : input.sizeLabel
        ? parseModelSizeBytes(input.sizeLabel)
        : 0;

  if (Platform.OS === 'ios' || deviceCaps?.platform === 'ios') {
    blockers.push({
      code: 'IOS_NO_LOCAL_RUNTIME',
      message: 'On-device LiteRT-LM runtime is available on Android only.',
    });
  }

  if (lower.endsWith('.task')) {
    blockers.push({
      code: 'FORMAT_TASK_UNSUPPORTED',
      message: 'MediaPipe .task files are not supported by LiteRT-LM Engine 0.20.0. Look for a .litertlm file instead.',
    });
  } else if (lower.endsWith('.gguf') || lower.endsWith('.onnx') || lower.endsWith('.tflite')) {
    blockers.push({
      code: 'FORMAT_INVALID_HEADER',
      message: 'Only .litertlm bundles are supported by this engine.',
    });
  }

  if (deviceCaps && deviceCaps.platform === 'android' && !deviceCaps.is64Bit) {
    blockers.push({
      code: 'ABI_32BIT_UNSUPPORTED',
      message: 'LiteRT-LM requires a 64-bit (arm64-v8a) device.',
    });
  }

  const rawBackends: BackendType[] = input.supportedBackends?.length
    ? [...input.supportedBackends]
    : lower.includes('npu') && !lower.includes('gpu') && !lower.includes('cpu')
      ? ['NPU']
      : ['GPU', 'CPU'];

  const socReq = detectFilenameSocRequirement(lower);
  const isNpuOnly =
    (rawBackends.length === 1 && rawBackends[0] === 'NPU') ||
    (lower.includes('tensor-npu') && !rawBackends.includes('GPU') && !rawBackends.includes('CPU'));
  const hasNpuRuntime = Boolean(deviceCaps?.hasAnyNpuRuntime);

  if (isNpuOnly && (!deviceCaps || !hasNpuRuntime)) {
    blockers.push({
      code: 'NPU_RUNTIME_MISSING',
      message: 'This model requires an NPU backend, and this app build does not bundle vendor NPU dispatch runtimes.',
    });
  } else if (isNpuOnly && socReq && deviceCaps && deviceCaps.socVendor !== socReq.vendor) {
    blockers.push({
      code: 'NPU_SOC_MISMATCH',
      message: `Built for ${socReq.vendor}${socReq.chipCode ? ` (${socReq.chipCode.toUpperCase()})` : ''}, incompatible with ${deviceCaps.socVendor}.`,
    });
  } else if (socReq && rawBackends.includes('NPU') && deviceCaps && !hasNpuRuntime && rawBackends.length > 1) {
    warnings.push({
      code: 'NPU_RUNTIME_MISSING',
      message: 'NPU runtime is not bundled; model will run on GPU/CPU instead.',
    });
  }

  const effectiveBackends = rawBackends.filter((b) => {
    if (b === 'NPU') return hasNpuRuntime && (!socReq || deviceCaps?.socVendor === socReq.vendor);
    return true;
  }) as BackendType[];

  if (effectiveBackends.length === 0 && blockers.every((b) => b.code !== 'NPU_RUNTIME_MISSING' && b.code !== 'NPU_SOC_MISMATCH')) {
    blockers.push({
      code: 'NO_COMPATIBLE_BACKEND',
      message: 'No runnable backend is available for this model on this device.',
    });
  } else if (effectiveBackends.length === 1 && effectiveBackends[0] === 'CPU') {
    warnings.push({
      code: 'CPU_ONLY_FALLBACK',
      message: 'Runs on CPU only (slower generation).',
    });
  } else if (deviceCaps && deviceCaps.platform === 'android' && effectiveBackends.includes('GPU')) {
    if (deviceCaps.isEmulator) {
      warnings.push({
        code: 'GPU_EMULATOR',
        message: 'Emulator detected; GPU may fall back to CPU.',
      });
    } else if (!deviceCaps.openClAvailable) {
      warnings.push({
        code: 'GPU_OPENCL_MISSING',
        message: 'OpenCL driver not detected; may fall back to CPU.',
      });
    }
  }

  if (input.isExperimental) {
    blockers.push({
      code: 'MODEL_EXPERIMENTAL_UNSUPPORTED',
      message: 'Experimental architecture is not supported by the stable engine.',
    });
  }

  if (input.isEmbedding || input.isASR || input.isOCR || input.isDraftModel) {
    warnings.push({
      code: 'MODEL_TYPE_NON_CHAT',
      message: 'Specialized non-chat model (not for general conversation).',
    });
  }

  const compiledContextCap = parseCompiledContextCapFromFilename(input.fileName);
  const requestedCtx = opts?.contextCap || 4096;
  if (compiledContextCap && compiledContextCap < requestedCtx) {
    warnings.push({
      code: 'CONTEXT_CAPPED',
      message: `Compiled context limit is ~${compiledContextCap} tokens.`,
    });
  }

  if (fileSizeBytes > 0 && freeDiskBytes !== null && freeDiskBytes >= 0) {
    const neededBytes = Math.ceil(fileSizeBytes * DISK_PREFLIGHT_MULTIPLIER);
    if (neededBytes > freeDiskBytes) {
      warnings.push({
        code: 'DISK_LOW',
        message: 'Not enough free storage (needs ~20% extra headroom).',
      });
    }
  }

  if (fileSizeBytes > 0 && ramSnapshot) {
    const fit = evaluateModelFitFromSnapshot(ramSnapshot, {
      fileSizeBytes,
      contextLength: compiledContextCap ? Math.min(requestedCtx, compiledContextCap) : requestedCtx,
      isVision: input.supportsVision ?? /vision|vl|gemma-?4|gemma-?3n/i.test(input.fileName),
      isAudio: input.supportsAudio ?? /audio|speech|gemma-?4/i.test(input.fileName),
    });
    if (fit.fit === 'wont_fit') {
      warnings.push({
        code: 'RAM_INSUFFICIENT',
        message: fit.reason || 'Likely exceeds safe free RAM on this device.',
      });
    } else if (fit.fit === 'tight') {
      warnings.push({
        code: 'RAM_TIGHT',
        message: fit.reason || 'Memory headroom is tight for this model.',
      });
    }
  }

  const hardBlockDownload = blockers.some(
    (b) =>
      b.code === 'IOS_NO_LOCAL_RUNTIME' ||
      b.code === 'FORMAT_TASK_UNSUPPORTED' ||
      b.code === 'FORMAT_INVALID_HEADER' ||
      b.code === 'ABI_32BIT_UNSUPPORTED' ||
      b.code === 'NPU_RUNTIME_MISSING' ||
      b.code === 'NPU_SOC_MISMATCH',
  );

  const verdict: CompatibilityVerdict =
    blockers.length > 0 ? 'UNSUPPORTED' : warnings.length > 0 ? 'LIMITED' : 'SUPPORTED';

  const badgeLabel = (() => {
    if (blockers.some((b) => b.code === 'FORMAT_TASK_UNSUPPORTED')) return 'UNSUPPORTED .TASK';
    if (blockers.some((b) => b.code === 'NPU_RUNTIME_MISSING' || b.code === 'NPU_SOC_MISMATCH')) return 'NPU REQ';
    if (blockers.some((b) => b.code === 'IOS_NO_LOCAL_RUNTIME')) return 'ANDROID ONLY';
    if (blockers.length > 0) return 'UNSUPPORTED';
    if (warnings.some((w) => w.code === 'CPU_ONLY_FALLBACK')) return 'CPU ONLY';
    if (warnings.some((w) => w.code === 'CONTEXT_CAPPED' || w.code === 'GPU_OPENCL_MISSING' || w.code === 'GPU_EMULATOR')) {
      return 'LIMITED';
    }
    return null;
  })();

  return {
    verdict,
    blockers,
    warnings,
    badgeLabel,
    effectiveBackends,
    compiledContextCap,
    hardBlockDownload,
  };
}

export function applyReportToModelInfo(
  base: ModelInfo,
  report: ModelCompatibilityReport,
): ModelInfo {
  const backendList = report.effectiveTextBackends.length > 0
    ? report.effectiveTextBackends
    : report.reportedTextBackends.length > 0
      ? report.reportedTextBackends
      : base.supportedBackends;
  const typedBackends = backendList.filter(
    (b): b is BackendType => b === 'NPU' || b === 'GPU' || b === 'CPU',
  );
  const supportsVision = report.metadataAvailable ? report.supportsVision : base.supportsVision;
  const supportsAudio = report.metadataAvailable ? report.supportsAudio : base.supportsAudio;
  const supportsThinking = report.metadataAvailable ? report.supportsThinking : base.supportsThinking;
  const supportsFunctionCalling = report.metadataAvailable
    ? report.supportsFunctionCalling
    : base.supportsFunctionCalling;
  const maxContextLength =
    report.compiledMaxContextTokens > 0 ? report.compiledMaxContextTokens : base.maxContextLength;
  const quantization = report.quantization || inferQuantizationFromFilename(base.fileName) || base.quantization;
  const isEmbedding = report.metadataAvailable && report.modelType.toUpperCase() === 'EMBEDDING'
    ? true
    : base.isEmbedding;

  return {
    ...base,
    supportsVision,
    supportsAudio,
    supportsThinking,
    supportsFunctionCalling,
    supportedBackends: typedBackends.length > 0 ? typedBackends : base.supportedBackends,
    maxContextLength,
    quantization,
    isEmbedding,
  };
}

export function classifyInitError(rawError?: string): string {
  const msg = (rawError || '').trim();
  const lower = msg.toLowerCase();
  if (!msg) return 'Unknown LiteRT-LM initialization error.';
  if (lower.includes('npu_runtime_missing') || lower.includes('no usable dispatch runtime')) {
    return 'This model needs a vendor NPU runtime that is not bundled in this build. Pick a GPU/CPU model variant.';
  }
  if (lower.includes('format_task_unsupported') || lower.includes('.task')) {
    return 'MediaPipe .task bundles are not compatible with LiteRT-LM 0.20.0. Use a .litertlm model instead.';
  }
  if (lower.includes('schema_unsupported') || lower.includes('unsupported or unknown file format')) {
    return 'This model uses a newer or incompatible LiteRT-LM format not supported by engine 0.20.0.';
  }
  if (lower.includes('gpu_driver_unavailable') || lower.includes('opencl')) {
    return 'GPU acceleration driver failed on this device. Switch Preferred Backend to CPU and retry.';
  }
  if (lower.includes('ram_insufficient') || lower.includes('out of memory') || lower.includes('resource_exhausted')) {
    return 'Not enough free RAM / GPU buffer memory. Lower Context Cap to 2048 or choose a smaller quantized model.';
  }
  if (lower.includes('context_exceeded') || lower.includes('exceeding the maximum number of tokens')) {
    return 'Selected context window exceeds what this model supports. Lower Context Cap and reload.';
  }
  return msg;
}
