import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface ModelStatusResult {
  isDownloaded: boolean;
  localPath: string;
  fileSizeBytes: number;
}

export interface InitializeResult {
  success: boolean;
  modelPath: string;
  requestedBackend: string;
  actualBackend: string;
  wasFallback: boolean;
  actualMaxTokens?: number;
  actualIsVision?: boolean;
  actualIsAudio?: boolean;
  visionDowngraded?: boolean;
  audioDowngraded?: boolean;
  contextDowngraded?: boolean;
  fallbackReason?: string;
  attemptCount?: number;
}

export interface ContextUsage {
  /** Tokens currently held in the conversation KV cache (prompt + responses). */
  tokenCount: number;
  /** Hard cap configured on the engine. */
  maxTokens: number;
  isLoaded: boolean;
  /** Monotonic native KV epoch bumped whenever conversation is recreated/reset. */
  epoch?: number;
}

export interface ModelMetadataResult {
  modelType: string;
  maxContextTokens: number;
  isDynamicContext: boolean;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsThinking: boolean;
  supportsFunctionCalling: boolean;
  hasSpeculativeDecoding: boolean;
  defaultTemperature: number;
  defaultTopK: number;
  defaultTopP: number;
  supportedTextBackends: string[];
  supportedVisionBackends: string[];
  supportedAudioBackends?: string[];
  filenameContextCap?: number;
  quantizationHint?: string;
  npuBrand?: string;
  socName?: string;
}

export interface DiagnosticIssue {
  code: string;
  message: string;
}

export interface DeviceCapabilitiesResult {
  platform: string;
  runtimeVersion: string;
  sdkInt: number;
  is64Bit: boolean;
  supportedAbis: string[];
  cpuCores: number;
  cpuFeatures: string[];
  isEmulator: boolean;
  socModel: string;
  hardware: string;
  board: string;
  socVendor: string;
  glEsVersion: string;
  vulkanSupported: boolean;
  vulkanHardwareVersion: number;
  vulkanHardwareLevel: number;
  openClAvailable: boolean;
  openClLibraries: string[];
  hasAnyNpuRuntime: boolean;
  npuDispatchLibraries: string[];
  npuRuntimeVendors: string[];
  totalRamBytes: number;
  availableRamBytes: number;
  memoryClassMb: number;
  largeMemoryClassMb: number;
  isLowRamDevice: boolean;
  freeDiskBytes: number;
  thermalStatus: number;
  thermalLabel: string;
  thermalHeadroom: number;
  thermalIsSevere: boolean;
}

export type CompatibilityVerdict = 'SUPPORTED' | 'LIMITED' | 'UNSUPPORTED';

export interface ModelCompatibilityReport {
  verdict: CompatibilityVerdict;
  format: string;
  isValidContainer: boolean;
  metadataAvailable: boolean;
  fileSizeBytes: number;
  modelType: string;
  compiledMaxContextTokens: number;
  isDynamicContext: boolean;
  supportsVision: boolean;
  supportsAudio: boolean;
  supportsThinking: boolean;
  supportsFunctionCalling: boolean;
  hasSpeculativeDecoding: boolean;
  quantization?: string;
  npuBrand?: string;
  socName?: string;
  reportedTextBackends: string[];
  reportedVisionBackends: string[];
  reportedAudioBackends: string[];
  effectiveTextBackends: string[];
  effectiveVisionBackends: string[];
  effectiveAudioBackends: string[];
  recommendedBackend: string;
  recommendedContextCap: number;
  estimatedRequiredRamBytes: number;
  availableRamBytes: number;
  blockers: DiagnosticIssue[];
  warnings: DiagnosticIssue[];
  remediations: string[];
}

export interface BenchmarkResult {
  initTimeInSecond: number;
  timeToFirstTokenInSecond: number;
  lastPrefillTokenCount: number;
  lastDecodeTokenCount: number;
  lastPrefillTokensPerSecond: number;
  lastDecodeTokensPerSecond: number;
  maxNumTokens: number;
  backend: string;
}

export interface ThermalStatusInfo {
  status: number;
  label: string;
  headroom: number;
  isThrottling: boolean;
  isSevere: boolean;
}

export interface LocalServerStatusResult {
  running: boolean;
  url: string;
  port: number;
  allowLan: boolean;
  modelLoaded: boolean;
  modelName: string;
}

export interface Spec extends TurboModule {
  downloadModel(modelId: string, url: string, fileName: string): Promise<string>;
  pauseDownload(modelId: string): Promise<boolean>;
  resumeDownload(modelId: string): Promise<boolean>;
  cancelDownload(modelId: string): Promise<boolean>;
  getDownloadStates(): Promise<string>;
  checkModelStatus(fileName: string): Promise<ModelStatusResult>;
  checkFileExists(path: string): Promise<boolean>;
  deleteDownloadedModel(pathOrName: string): Promise<boolean>;
  resolveReadableUriPath(contentUri: string): Promise<string>;
  copyMediaToTempCache(contentUri: string, fileName: string): Promise<string>;
  promoteTempMediaToChat(uriOrPath: string): Promise<string>;
  deleteTempCacheFile(uriOrPath: string): Promise<boolean>;
  getCacheSizeBytes(): Promise<number>;
  clearAppCache(): Promise<number>;
  importModelFile(contentUri: string, fileName: string): Promise<string>;
  cancelModelImport(): Promise<boolean>;
  exportModelFile(sourcePath: string, fileName: string): Promise<string>;
  getModelsDirectory(): Promise<string>;

  initialize(modelPath: string, backend: string, isVision: boolean, isAudio: boolean, maxContextLength: number): Promise<InitializeResult>;
  /** Text-only generation */
  startGeneration(prompt: string, requestId: string): Promise<boolean>;
  /** Multimodal generation with optional image — imagePath is an absolute file path on device */
  startGenerationWithImage(prompt: string, imagePath: string, requestId: string): Promise<boolean>;
  /** Multimodal generation with audio — audioPath is an absolute file path on device */
  startGenerationWithAudio(prompt: string, audioPath: string, requestId: string): Promise<boolean>;
  stopGeneration(): Promise<boolean>;
  /** True while the model is actively decoding a response */
  isGenerating(): Promise<boolean>;
  isModelLoaded(): Promise<boolean>;
  /** KV-cache usage of the live conversation */
  getContextUsage(): Promise<ContextUsage>;
  /** Drop the conversation history / KV cache and start a fresh one on the same engine */
  resetConversation(): Promise<boolean>;
  configureConversation(configJson: string): Promise<boolean>;
  runStatelessTurn(prompt: string, configJson: string, requestId: string): Promise<string>;
  unloadModel(): Promise<boolean>;
  setLifecycleConfig(idleMinutes: number, unloadInBackground: boolean, thermalGuard: boolean): Promise<boolean>;
  getThermalStatus(): Promise<ThermalStatusInfo>;
  getModelMetadata?(modelPath: string): Promise<ModelMetadataResult | null>;
  scanDeviceCapabilities?(forceRefresh: boolean): Promise<DeviceCapabilitiesResult>;
  scanModelFile?(
    pathOrUri: string,
    fileName: string,
    requestedBackend: string,
    requestedContextCap: number,
  ): Promise<ModelCompatibilityReport>;
  runBenchmark?(configJson: string): Promise<BenchmarkResult>;
  startLocalServer?(
    port: number,
    allowLan: boolean,
    bearerToken: string,
  ): Promise<LocalServerStatusResult>;
  stopLocalServer?(): Promise<boolean>;
  getLocalServerStatus?(): Promise<LocalServerStatusResult>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('LLM');
