import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface MemoryInfoResult {
  totalBytes: number;
  availableBytes: number;
  usedBytes: number;
  nativeHeapBytes: number;
  isLowMemory: boolean;
}

export interface PurgeAllocatorResult {
  purged: boolean;
  nativeHeapBeforeBytes: number;
  nativeHeapAfterBytes: number;
}

export interface DeviceDiagnosticsResult {
  brand: string;
  manufacturer: string;
  model: string;
  device: string;
  hardware: string;
  socModel: string;
  board: string;
  abis: string;
  cpuCores: number;
  androidVersion: string;
  sdkInt: number;
  totalRamBytes: number;
  availableRamBytes: number;
  nativeHeapAllocatedBytes: number;
  nativeHeapSizeBytes: number;
  freeDiskBytes: number;
}

export interface Spec extends TurboModule {
  getMemoryInfo(): Promise<MemoryInfoResult>;
  purgeNativeAllocator?(): Promise<PurgeAllocatorResult>;
  getFreeDiskBytes?(path?: string): Promise<number>;
  setKeepScreenOn?(enabled: boolean): Promise<boolean>;
  getDeviceDiagnostics?(): Promise<DeviceDiagnosticsResult>;
}

export default TurboModuleRegistry.get<Spec>('DeviceMemory');
