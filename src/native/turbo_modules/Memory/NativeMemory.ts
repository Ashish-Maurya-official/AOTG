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

export interface Spec extends TurboModule {
  getMemoryInfo(): Promise<MemoryInfoResult>;
  purgeNativeAllocator?(): Promise<PurgeAllocatorResult>;
  getFreeDiskBytes?(path?: string): Promise<number>;
}

export default TurboModuleRegistry.get<Spec>('DeviceMemory');
