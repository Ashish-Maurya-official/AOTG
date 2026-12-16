import { NativeModules, Platform } from 'react-native';
import NativeMemory, {
  type DeviceDiagnosticsResult,
  type PurgeAllocatorResult,
} from '../../native/turbo_modules/Memory/NativeMemory';

function getAsyncStorage(): {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, val: string) => Promise<void>;
} | null {
  try {
    const mod = require('@react-native-async-storage/async-storage');
    return mod?.default ?? mod ?? null;
  } catch {
    return null;
  }
}

export type MemoryFitLevel = 'fits' | 'tight' | 'wont_fit' | 'unknown';

export interface MemoryFitAssessment {
  fit: MemoryFitLevel;
  estimatedRequiredBytes: number;
  effectiveCeilingBytes: number;
  availableBytes: number | null;
  totalBytes: number | null;
  isLowMemory: boolean;
  recommendedContextCap: number;
  reason?: string;
}

export interface VoiceMemoryFitAssessment {
  fit: MemoryFitLevel;
  estimatedExtraBytes: number;
  availableBytes: number | null;
  recommendedTtsEngine: 'keep' | 'android_tts';
  reason?: string;
}

export interface DeviceMemorySnapshot {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  nativeHeapBytes: number;
  isLowMemory: boolean;
}

const CALIBRATION_STORAGE_KEY = 'aotg_memory_calibration_v1';

interface CalibrationState {
  largestSuccessfulModelBytes: number;
  oomRiskBytes: number | null;
}

let inMemoryCalibration: CalibrationState | null = null;

function formatBytesGB(bytes: number): string {
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatBytesMB(bytes: number): string {
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export async function readDeviceMemorySnapshot(): Promise<DeviceMemorySnapshot | null> {
  try {
    const raw =
      typeof NativeMemory?.getMemoryInfo === 'function'
        ? await NativeMemory.getMemoryInfo()
        : await NativeModules.DeviceMemory?.getMemoryInfo?.();
    if (!raw || typeof raw.totalBytes !== 'number' || raw.totalBytes <= 0) {
      return null;
    }
    return {
      totalBytes: raw.totalBytes,
      availableBytes: Math.max(0, Number(raw.availableBytes) || 0),
      usedBytes: Math.max(0, Number(raw.usedBytes) || 0),
      nativeHeapBytes: Math.max(0, Number(raw.nativeHeapBytes) || 0),
      isLowMemory: Boolean(raw.isLowMemory),
    };
  } catch {
    return null;
  }
}

export async function readFreeDiskBytes(path?: string): Promise<number | null> {
  try {
    const raw =
      typeof NativeMemory?.getFreeDiskBytes === 'function'
        ? await NativeMemory.getFreeDiskBytes(path)
        : await NativeModules.DeviceMemory?.getFreeDiskBytes?.(path);
    return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 ? raw : null;
  } catch {
    return null;
  }
}

export async function purgeNativeMemory(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  try {
    const res =
      typeof NativeMemory?.purgeNativeAllocator === 'function'
        ? await NativeMemory.purgeNativeAllocator()
        : await NativeModules.DeviceMemory?.purgeNativeAllocator?.();
    return Boolean(res?.purged);
  } catch {
    return false;
  }
}

async function loadCalibration(): Promise<CalibrationState> {
  if (inMemoryCalibration) return inMemoryCalibration;
  try {
    const storage = getAsyncStorage();
    const raw = storage ? await storage.getItem(CALIBRATION_STORAGE_KEY) : null;
    if (raw) {
      const parsed = JSON.parse(raw);
      inMemoryCalibration = {
        largestSuccessfulModelBytes: Number(parsed?.largestSuccessfulModelBytes) || 0,
        oomRiskBytes:
          typeof parsed?.oomRiskBytes === 'number' && parsed.oomRiskBytes > 0
            ? parsed.oomRiskBytes
            : null,
      };
      return inMemoryCalibration;
    }
  } catch {
    // Non-fatal calibration read error
  }
  inMemoryCalibration = { largestSuccessfulModelBytes: 0, oomRiskBytes: null };
  return inMemoryCalibration;
}

export async function recordModelLoadSuccess(modelSizeBytes: number): Promise<void> {
  if (!Number.isFinite(modelSizeBytes) || modelSizeBytes <= 0) return;
  const cal = await loadCalibration();
  const next: CalibrationState = {
    largestSuccessfulModelBytes: Math.max(cal.largestSuccessfulModelBytes, modelSizeBytes),
    oomRiskBytes:
      cal.oomRiskBytes && modelSizeBytes >= cal.oomRiskBytes ? null : cal.oomRiskBytes,
  };
  inMemoryCalibration = next;
  const storage = getAsyncStorage();
  if (storage) {
    await storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }
}

export async function recordModelLoadOom(modelSizeBytes: number): Promise<void> {
  if (!Number.isFinite(modelSizeBytes) || modelSizeBytes <= 0) return;
  const cal = await loadCalibration();
  const next: CalibrationState = {
    largestSuccessfulModelBytes: cal.largestSuccessfulModelBytes,
    oomRiskBytes:
      cal.oomRiskBytes != null
        ? Math.min(cal.oomRiskBytes, modelSizeBytes)
        : modelSizeBytes,
  };
  inMemoryCalibration = next;
  const storage = getAsyncStorage();
  if (storage) {
    await storage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(next)).catch(() => {});
  }
}

export function estimateModelRuntimeBytes(params: {
  fileSizeBytes: number;
  contextLength: number;
  isVision?: boolean;
  isAudio?: boolean;
}): number {
  const weightsBytes = Math.max(256 * 1024 * 1024, params.fileSizeBytes || 0);
  // KV cache + runtime scratch scales with context cap (~64 MB baseline + ~44 KB / token)
  const kvBytes = Math.max(96 * 1024 * 1024, Math.round(params.contextLength * 45 * 1024));
  const projectorBytes =
    (params.isVision ? 260 * 1024 * 1024 : 0) +
    (params.isAudio ? 180 * 1024 * 1024 : 0);
  // Overhead multiplier for allocator + delegate workspace
  return Math.round(weightsBytes * 1.15) + kvBytes + projectorBytes + 160 * 1024 * 1024;
}

export function computeEffectiveCeilingBytes(
  snapshot: DeviceMemorySnapshot,
  calibration?: CalibrationState,
): number {
  const systemCeiling = Math.max(
    snapshot.availableBytes * 0.88,
    snapshot.totalBytes * 0.56 - snapshot.usedBytes * 0.15,
  );
  let ceiling = Math.max(snapshot.availableBytes * 0.82, systemCeiling);
  if (calibration?.largestSuccessfulModelBytes) {
    ceiling = Math.max(ceiling, calibration.largestSuccessfulModelBytes * 1.15);
  }
  if (calibration?.oomRiskBytes) {
    ceiling = Math.min(ceiling, calibration.oomRiskBytes * 0.92);
  }
  return Math.max(0, ceiling);
}

export function evaluateModelFitFromSnapshot(
  snapshot: DeviceMemorySnapshot | null,
  params: {
    fileSizeBytes: number;
    contextLength: number;
    isVision?: boolean;
    isAudio?: boolean;
  },
  calibration?: CalibrationState,
): MemoryFitAssessment {
  const estimatedRequiredBytes = estimateModelRuntimeBytes(params);
  if (!snapshot) {
    return {
      fit: 'unknown',
      estimatedRequiredBytes,
      effectiveCeilingBytes: 0,
      availableBytes: null,
      totalBytes: null,
      isLowMemory: false,
      recommendedContextCap: params.contextLength,
    };
  }

  const effectiveCeilingBytes = computeEffectiveCeilingBytes(snapshot, calibration);
  const ratio = estimatedRequiredBytes / Math.max(1, effectiveCeilingBytes);
  const recommendedContextCap =
    ratio > 1.0
      ? 2048
      : ratio > 0.84
        ? Math.min(params.contextLength, 4096)
        : params.contextLength;

  if (snapshot.isLowMemory || ratio > 1.05) {
    return {
      fit: 'wont_fit',
      estimatedRequiredBytes,
      effectiveCeilingBytes,
      availableBytes: snapshot.availableBytes,
      totalBytes: snapshot.totalBytes,
      isLowMemory: snapshot.isLowMemory,
      recommendedContextCap,
      reason: `Estimated runtime footprint (${formatBytesGB(estimatedRequiredBytes)}) exceeds safe RAM headroom (${formatBytesGB(snapshot.availableBytes)} free).`,
    };
  }

  if (ratio > 0.82) {
    return {
      fit: 'tight',
      estimatedRequiredBytes,
      effectiveCeilingBytes,
      availableBytes: snapshot.availableBytes,
      totalBytes: snapshot.totalBytes,
      isLowMemory: snapshot.isLowMemory,
      recommendedContextCap,
      reason: `Memory is tight (${formatBytesGB(snapshot.availableBytes)} free for ~${formatBytesGB(estimatedRequiredBytes)} needed). Consider lowering context length or unloading background apps.`,
    };
  }

  return {
    fit: 'fits',
    estimatedRequiredBytes,
    effectiveCeilingBytes,
    availableBytes: snapshot.availableBytes,
    totalBytes: snapshot.totalBytes,
    isLowMemory: snapshot.isLowMemory,
    recommendedContextCap: params.contextLength,
  };
}

export async function assessModelMemoryFit(params: {
  fileSizeBytes: number;
  contextLength: number;
  isVision?: boolean;
  isAudio?: boolean;
}): Promise<MemoryFitAssessment> {
  const [snapshot, calibration] = await Promise.all([
    readDeviceMemorySnapshot(),
    loadCalibration(),
  ]);
  return evaluateModelFitFromSnapshot(snapshot, params, calibration);
}

export function evaluateVoiceFitFromSnapshot(
  snapshot: DeviceMemorySnapshot | null,
  params: {
    ttsEngine: string;
    hasOfflineSttModel?: boolean;
  },
): VoiceMemoryFitAssessment {
  const ttsBytes =
    params.ttsEngine === 'phonon'
      ? 360 * 1024 * 1024
      : params.ttsEngine === 'sherpa' ||
          params.ttsEngine === 'kokoro' ||
          params.ttsEngine === 'indic_tiny_hi' ||
          params.ttsEngine === 'mms_hi'
        ? 240 * 1024 * 1024
        : 45 * 1024 * 1024;
  const sttBytes = params.hasOfflineSttModel ? 280 * 1024 * 1024 : 40 * 1024 * 1024;
  const vadBytes = 40 * 1024 * 1024;
  const estimatedExtraBytes = ttsBytes + sttBytes + vadBytes;

  if (!snapshot) {
    return {
      fit: 'unknown',
      estimatedExtraBytes,
      availableBytes: null,
      recommendedTtsEngine: 'keep',
    };
  }

  if (snapshot.isLowMemory || snapshot.availableBytes < estimatedExtraBytes) {
    const canFitAndroidTts = snapshot.availableBytes >= 140 * 1024 * 1024;
    return {
      fit: 'wont_fit',
      estimatedExtraBytes,
      availableBytes: snapshot.availableBytes,
      recommendedTtsEngine: canFitAndroidTts ? 'android_tts' : 'android_tts',
      reason: `Live Voice needs ~${formatBytesMB(estimatedExtraBytes)} headroom, but only ${formatBytesMB(snapshot.availableBytes)} RAM is free.`,
    };
  }

  if (snapshot.availableBytes < estimatedExtraBytes * 1.35) {
    return {
      fit: 'tight',
      estimatedExtraBytes,
      availableBytes: snapshot.availableBytes,
      recommendedTtsEngine: ttsBytes > 100 * 1024 * 1024 ? 'android_tts' : 'keep',
      reason: `Voice headroom is tight (${formatBytesMB(snapshot.availableBytes)} free).`,
    };
  }

  return {
    fit: 'fits',
    estimatedExtraBytes,
    availableBytes: snapshot.availableBytes,
    recommendedTtsEngine: 'keep',
  };
}

export async function assessVoiceMemoryFit(params: {
  ttsEngine: string;
  hasOfflineSttModel?: boolean;
}): Promise<VoiceMemoryFitAssessment> {
  const snapshot = await readDeviceMemorySnapshot();
  return evaluateVoiceFitFromSnapshot(snapshot, params);
}

export function resetCalibrationCacheForTests(): void {
  inMemoryCalibration = null;
}

let activeKeepAwakeCount = 0;

export async function acquireScreenKeepAwake(): Promise<boolean> {
  activeKeepAwakeCount += 1;
  if (activeKeepAwakeCount === 1 && typeof NativeMemory?.setKeepScreenOn === 'function') {
    try {
      return await NativeMemory.setKeepScreenOn(true);
    } catch {
      return false;
    }
  }
  return activeKeepAwakeCount > 0;
}

export async function releaseScreenKeepAwake(): Promise<boolean> {
  if (activeKeepAwakeCount <= 0) {
    activeKeepAwakeCount = 0;
    return true;
  }
  activeKeepAwakeCount -= 1;
  if (activeKeepAwakeCount === 0 && typeof NativeMemory?.setKeepScreenOn === 'function') {
    try {
      return await NativeMemory.setKeepScreenOn(false);
    } catch {
      return false;
    }
  }
  return true;
}

export function getKeepAwakeCountForTesting(): number {
  return activeKeepAwakeCount;
}

export function resetKeepAwakeForTesting(): void {
  activeKeepAwakeCount = 0;
}

export async function purgeNativeAllocatorWithStats(): Promise<PurgeAllocatorResult | null> {
  try {
    if (typeof NativeMemory?.purgeNativeAllocator === 'function') {
      return await NativeMemory.purgeNativeAllocator();
    }
    return null;
  } catch {
    return null;
  }
}

export async function readDeviceDiagnostics(): Promise<DeviceDiagnosticsResult | null> {
  try {
    if (typeof NativeMemory?.getDeviceDiagnostics === 'function') {
      return await NativeMemory.getDeviceDiagnostics();
    }
    return null;
  } catch {
    return null;
  }
}
