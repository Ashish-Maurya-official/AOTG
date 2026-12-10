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
}

export interface ContextUsage {
  /** Tokens currently held in the conversation KV cache (prompt + responses). */
  tokenCount: number;
  /** Hard cap configured on the engine. */
  maxTokens: number;
  isLoaded: boolean;
}

export interface ThermalStatusInfo {
  status: number;
  label: string;
  headroom: number;
  isThrottling: boolean;
  isSevere: boolean;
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
  hasStoragePermission(): Promise<boolean>;
  requestStoragePermission(): Promise<boolean>;
  resolveReadableUriPath(contentUri: string): Promise<string>;
  copyMediaToTempCache(contentUri: string, fileName: string): Promise<string>;
  promoteTempMediaToChat(uriOrPath: string): Promise<string>;
  deleteTempCacheFile(uriOrPath: string): Promise<boolean>;
  getCacheSizeBytes(): Promise<number>;
  clearAppCache(): Promise<number>;
  importModelFile(contentUri: string, fileName: string): Promise<string>;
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
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.getEnforcing<Spec>('LLM');
