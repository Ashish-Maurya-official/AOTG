import { NativeEventEmitter, Platform } from 'react-native';
import NativeLLM, {
  ModelStatusResult,
  InitializeResult,
  ContextUsage,
  ThermalStatusInfo,
  ModelMetadataResult,
  BenchmarkResult,
  DeviceCapabilitiesResult,
  ModelCompatibilityReport,
} from '../native/turbo_modules/LLM/NativeLLM';
import { formatSourceFooter } from '../agentCore/sourceFooter';
import {
  buildSessionSeedHistory,
  extractLastTwoChats,
  type SeedTurn,
} from '../prompts/contextBuilders';
import type { ChatMessage, MessageMetrics } from './chatStorageService';

export type {
  ContextUsage,
  ThermalStatusInfo,
  ModelMetadataResult,
  BenchmarkResult,
  DeviceCapabilitiesResult,
  ModelCompatibilityReport,
  MessageMetrics,
};

export interface ModelUnloadedEvent {
  modelPath: string;
  reason: 'idle' | 'background' | 'screen_off' | 'thermal' | 'memory' | 'manual';
}

export interface ThermalStateChangedEvent {
  status: number;
  label: string;
  headroom: number;
  isThrottling: boolean;
  isSevere: boolean;
}

export interface ConversationConfigOptions {
  systemInstruction?: string;
  seedHistory?: SeedTurn[];
  enableThinking?: boolean;
  temperature?: number;
  topK?: number | null;
  topP?: number | null;
  enableTools?: boolean;
}

const NATIVE_ERROR_MESSAGES: Record<string, string> = {
  ERR_LOW_CONTEXT_BUDGET: 'Not enough model context for sources. Start a new conversation.',
  ERR_TOOL_LIMIT_REACHED: 'Online tool limit reached. Please narrow the request.',
  ERR_TIMEOUT: 'Source retrieval timed out; current data is unverified.',
  ERR_CANCELLED: 'Request cancelled.',
  ERR_UNAVAILABLE: 'Capability unavailable.',
  ERR_MODEL_INCOMPATIBLE: 'This model is incompatible with your device or LiteRT-LM 0.20.0.',
  ERR_NPU_RUNTIME_MISSING: 'This model requires a vendor NPU runtime not bundled in this build.',
  ERR_SCHEMA_UNSUPPORTED: 'This model format/schema is not supported by LiteRT-LM 0.20.0.',
};

export function mapNativeErrorMessage(rawError?: string): string {
  const clean = (rawError || '').trim();
  if (!clean) return 'Unknown generation error';
  return NATIVE_ERROR_MESSAGES[clean] || clean;
}

/**
 * Converts a `file://` URI into a decoded local filesystem path while leaving
 * `content://` URIs and unencoded paths unchanged.
 */
export function uriToLocalFilePath(uriOrPath: string): string {
  if (!uriOrPath) return '';
  if (!/^file:\/\//i.test(uriOrPath)) return uriOrPath;
  const stripped = uriOrPath.replace(/^file:\/\//i, '');
  try {
    return decodeURIComponent(stripped);
  } catch {
    return stripped;
  }
}

/**
 * Conservative chars→tokens estimate for on-device tokenizers. JSON-heavy
 * prompts (accessibility trees) tokenize densely, so ~3.2 chars/token.
 */
export const estimateTokens = (text: string): number => Math.ceil(text.length / 3.2);

/** Tokens kept free for the model's own answer on every turn. */
export const RESPONSE_RESERVE_TOKENS = 512;

export interface TokenEvent {
  token: string;
  text: string;
  isFinished: boolean;
}

export interface GenerationCompleteEvent {
  fullText: string;
  isFinished: boolean;
  metrics?: MessageMetrics;
}

export interface GenerationErrorEvent {
  error: string;
}

export interface DownloadProgressEvent {
  modelId: string;
  modelName?: string;
  fileName?: string;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  speedMBs: number;
  etaSeconds?: number;
}

export interface DownloadPausedEvent {
  modelId: string;
  modelName?: string;
  fileName?: string;
  progress: number;
  bytesDownloaded: number;
  totalBytes: number;
  errorMessage?: string | null;
}

export interface DownloadCompleteEvent {
  modelId: string;
  localPath: string;
  fileName: string;
  fileSizeBytes: number;
}

export interface DownloadErrorEvent {
  modelId: string;
  error: string;
}

export interface DownloadCancelledEvent {
  modelId: string;
}

export interface DownloadStateRecord {
  modelId: string;
  modelName: string;
  url: string;
  fileName: string;
  status: 'queued' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled';
  bytesDownloaded: number;
  totalBytes: number;
  progress: number;
  speedBytesPerSec: number;
  etaSeconds: number;
  errorMessage?: string | null;
  updatedAtMs: number;
}

export interface DownloadEventHandlers {
  onProgress?: (event: DownloadProgressEvent) => void;
  onPaused?: (event: DownloadPausedEvent) => void;
  onComplete?: (event: DownloadCompleteEvent) => void;
  onError?: (event: DownloadErrorEvent) => void;
  onCancelled?: (event: DownloadCancelledEvent) => void;
}

export interface ExportProgressEvent {
  fileName: string;
  progress: number;
  bytesExported: number;
  totalBytes: number;
}

export type BackendType = 'AUTO' | 'NPU' | 'GPU' | 'CPU';

/**
 * Resolves the ordered hardware backend attempt chain for a model path,
 * preserving fallback priority based on model packaging and supported backends.
 */
export function resolveBackendChain(
  modelPath: string,
  backend: BackendType = 'AUTO',
  supportedBackends: BackendType[] = ['CPU', 'GPU'],
  hasNpuRuntime?: boolean,
): BackendType[] {
  const chainSet = new Set<BackendType>();
  const lowerPath = modelPath.toLowerCase();
  const isGpuPackaged =
    lowerPath.includes('-gpu.') || lowerPath.includes('_gpu.') || lowerPath.endsWith('gpu.litertlm');
  const isNpuPackaged =
    !isGpuPackaged && (lowerPath.includes('-npu.') || lowerPath.includes('_npu.'));
  const npuAllowed = hasNpuRuntime !== false;

  if (backend === 'AUTO') {
    // GPU-packaged .litertlm bundles stall/fail during NPU delegate probing;
    // prefer NPU on AUTO only when runtime is present and model is NPU-packaged/only.
    if (npuAllowed && (isNpuPackaged || (supportedBackends.length === 1 && supportedBackends.includes('NPU')))) {
      if (supportedBackends.includes('NPU')) chainSet.add('NPU');
    }
    if (supportedBackends.includes('GPU')) chainSet.add('GPU');
    if (supportedBackends.includes('CPU')) chainSet.add('CPU');
  } else {
    // User requested a specific backend. If supported (and runtime available for NPU), try it first.
    if (supportedBackends.includes(backend) && (backend !== 'NPU' || npuAllowed)) {
      chainSet.add(backend);
    }

    // Then fallback to other supported hardware
    if (backend === 'NPU') {
      if (supportedBackends.includes('GPU')) chainSet.add('GPU');
      if (supportedBackends.includes('CPU')) chainSet.add('CPU');
    } else if (backend === 'GPU') {
      if (supportedBackends.includes('CPU')) chainSet.add('CPU');
    }
  }

  // If somehow the chain is empty, default to whatever it supports, or CPU.
  if (chainSet.size === 0) {
    if (supportedBackends.length > 0) {
      supportedBackends.forEach((b) => {
        if (b !== 'NPU' || npuAllowed) chainSet.add(b);
      });
    }
    if (chainSet.size === 0) {
      chainSet.add('CPU');
    }
  }

  return Array.from(chainSet);
}

class LLMServiceImpl {
  private eventEmitter: NativeEventEmitter | null = null;
  private requestSequence = 0;
  private lastGenerationMetrics: MessageMetrics | null = null;

  public consumeLastGenerationMetrics(): MessageMetrics | null {
    const val = this.lastGenerationMetrics;
    this.lastGenerationMetrics = null;
    return val;
  }

  private normalizeMetricsPayload(
    raw: any,
    startedAtMs: number,
    firstTokenAtMs: number,
    fullText: string,
  ): MessageMetrics | undefined {
    const m = raw?.metrics;
    const approxTokens = fullText.trim() ? Math.max(1, Math.round(fullText.length / 3.6)) : 0;
    const ttftMs =
      m && typeof m.ttftMs === 'number' && Number.isFinite(m.ttftMs) && m.ttftMs > 0
        ? Math.round(m.ttftMs)
        : firstTokenAtMs > startedAtMs
          ? Math.round(firstTokenAtMs - startedAtMs)
          : undefined;
    const elapsedSec =
      firstTokenAtMs > 0
        ? Math.max(0.05, (Date.now() - firstTokenAtMs) / 1000)
        : Math.max(0.05, (Date.now() - startedAtMs) / 1000);
    const decodeTokPerSec =
      m && typeof m.decodeTokPerSec === 'number' && Number.isFinite(m.decodeTokPerSec) && m.decodeTokPerSec > 0
        ? Math.round(m.decodeTokPerSec * 10) / 10
        : approxTokens > 0
          ? Math.round((approxTokens / elapsedSec) * 10) / 10
          : undefined;
    const decodeTokens =
      m && typeof m.decodeTokens === 'number' && m.decodeTokens > 0
        ? Math.round(m.decodeTokens)
        : approxTokens || undefined;
    const prefillTokPerSec =
      m && typeof m.prefillTokPerSec === 'number' && Number.isFinite(m.prefillTokPerSec) && m.prefillTokPerSec > 0
        ? Math.round(m.prefillTokPerSec * 10) / 10
        : undefined;
    const prefillTokens =
      m && typeof m.prefillTokens === 'number' && m.prefillTokens > 0
        ? Math.round(m.prefillTokens)
        : undefined;
    const wasInterrupted = Boolean(m?.wasInterrupted);
    if (!ttftMs && !decodeTokPerSec && !decodeTokens && !wasInterrupted) {
      return undefined;
    }
    return {
      ...(ttftMs !== undefined ? { ttftMs } : {}),
      ...(decodeTokPerSec !== undefined ? { decodeTokPerSec } : {}),
      ...(prefillTokPerSec !== undefined ? { prefillTokPerSec } : {}),
      ...(prefillTokens !== undefined ? { prefillTokens } : {}),
      ...(decodeTokens !== undefined ? { decodeTokens } : {}),
      ...(wasInterrupted ? { wasInterrupted: true } : {}),
    };
  }

  constructor() {
    if (Platform.OS === 'android') {
      try {
        this.eventEmitter = new NativeEventEmitter(NativeLLM);
      } catch (err) {
        console.warn('[LLMService] Could not initialize NativeEventEmitter:', err);
      }
    }
  }

  /**
   * Subscribes globally to native background download lifecycle events.
   */
  public subscribeDownloadEvents(
    handlers: DownloadEventHandlers,
    filterModelId?: string
  ): () => void {
    const subscriptions: { remove: () => void }[] = [];
    if (!this.eventEmitter) {
      return () => {};
    }

    const matches = (data: any) => !filterModelId || data?.modelId === filterModelId;

    if (handlers.onProgress) {
      const cb = handlers.onProgress;
      subscriptions.push(
        this.eventEmitter.addListener('onDownloadProgress', (data: any) => {
          if (matches(data)) cb(data as DownloadProgressEvent);
        })
      );
    }

    if (handlers.onPaused) {
      const cb = handlers.onPaused;
      subscriptions.push(
        this.eventEmitter.addListener('onDownloadPaused', (data: any) => {
          if (matches(data)) cb(data as DownloadPausedEvent);
        })
      );
    }

    if (handlers.onComplete) {
      const cb = handlers.onComplete;
      subscriptions.push(
        this.eventEmitter.addListener('onDownloadComplete', (data: any) => {
          if (matches(data)) cb(data as DownloadCompleteEvent);
        })
      );
    }

    if (handlers.onError) {
      const cb = handlers.onError;
      subscriptions.push(
        this.eventEmitter.addListener('onDownloadError', (data: any) => {
          if (matches(data)) cb(data as DownloadErrorEvent);
        })
      );
    }

    if (handlers.onCancelled) {
      const cb = handlers.onCancelled;
      subscriptions.push(
        this.eventEmitter.addListener('onDownloadCancelled', (data: any) => {
          if (matches(data)) cb(data as DownloadCancelledEvent);
        })
      );
    }

    return () => {
      subscriptions.forEach((sub) => sub.remove());
    };
  }

  /**
   * Downloads a model file via ModelDownloadService so it continues cleanly in background
   */
  public async downloadModel(
    modelId: string,
    url: string,
    fileName: string,
    onProgress?: (event: DownloadProgressEvent) => void,
    onComplete?: (event: DownloadCompleteEvent) => void,
    onError?: (event: DownloadErrorEvent) => void,
    onPaused?: (event: DownloadPausedEvent) => void,
    onCancelled?: (event: DownloadCancelledEvent) => void
  ): Promise<() => void> {
    const unsubscribe = this.subscribeDownloadEvents(
      { onProgress, onComplete, onError, onPaused, onCancelled },
      modelId
    );

    try {
      NativeLLM.downloadModel(modelId, url, fileName).catch((err) => {
        if (onError) {
          onError({ modelId, error: err?.message || 'Download failed' });
        }
      });
    } catch (err) {
      unsubscribe();
      throw err;
    }

    return unsubscribe;
  }

  /**
   * Pause an ongoing download while keeping partial bytes on disk
   */
  public async pauseDownload(modelId: string): Promise<boolean> {
    if (typeof NativeLLM?.pauseDownload !== 'function') {
      return false;
    }
    try {
      return await NativeLLM.pauseDownload(modelId);
    } catch (err) {
      console.error('[LLMService] pauseDownload error:', err);
      return false;
    }
  }

  /**
   * Resume a paused or interrupted download via HTTP Range
   */
  public async resumeDownload(modelId: string): Promise<boolean> {
    if (typeof NativeLLM?.resumeDownload !== 'function') {
      return false;
    }
    try {
      return await NativeLLM.resumeDownload(modelId);
    } catch (err) {
      console.error('[LLMService] resumeDownload error:', err);
      return false;
    }
  }

  /**
   * Cancel an ongoing or paused download
   */
  public async cancelDownload(modelId: string): Promise<boolean> {
    if (typeof NativeLLM?.cancelDownload !== 'function') {
      return false;
    }
    try {
      return await NativeLLM.cancelDownload(modelId);
    } catch (err) {
      console.error('[LLMService] cancelDownload error:', err);
      return false;
    }
  }

  /**
   * Fetch persisted/live download states from ModelDownloadService
   */
  public async getDownloadStates(): Promise<DownloadStateRecord[]> {
    if (typeof NativeLLM?.getDownloadStates !== 'function') {
      return [];
    }
    try {
      const raw = await NativeLLM.getDownloadStates();
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as DownloadStateRecord[]) : [];
    } catch (err) {
      console.warn('[LLMService] getDownloadStates parse failed:', err);
      return [];
    }
  }

  /**
   * Check if a model file is downloaded on disk
   */
  public async checkModelStatus(fileName: string): Promise<ModelStatusResult> {
    try {
      return await NativeLLM.checkModelStatus(fileName);
    } catch {
      return { isDownloaded: false, localPath: '', fileSizeBytes: 0 };
    }
  }

  /**
   * Delete a downloaded model file
   */
  public async deleteDownloadedModel(pathOrName: string): Promise<boolean> {
    try {
      return await NativeLLM.deleteDownloadedModel(pathOrName);
    } catch {
      return false;
    }
  }

  /**
   * Check if an arbitrary file exists on disk (for validating external model paths).
   */
  public async checkFileExists(path: string): Promise<boolean> {
    try {
      return await NativeLLM.checkFileExists(path);
    } catch {
      return false;
    }
  }

  /**
   * Resolve a picked media/document content:// URI to a directly readable local file:// path without copying.
   */
  public async resolveReadableUriPath(contentUri: string): Promise<string> {
    if (Platform.OS !== 'android') return '';
    try {
      return await NativeLLM.resolveReadableUriPath(contentUri);
    } catch {
      return '';
    }
  }

  /**
   * Copy an unreadable picked media/document stream into the managed media_tmp/ cache folder.
   */
  public async copyMediaToTempCache(contentUri: string, fileName: string): Promise<string> {
    return await NativeLLM.copyMediaToTempCache(contentUri, fileName);
  }

  /**
   * Move a sent media draft out of media_tmp/ into persistent chat_media/ storage.
   */
  public async promoteTempMediaToChat(uriOrPath: string): Promise<string> {
    if (Platform.OS !== 'android' || !uriOrPath) return uriOrPath;
    try {
      return await NativeLLM.promoteTempMediaToChat(uriOrPath);
    } catch {
      return uriOrPath;
    }
  }

  /**
   * Delete a temporary cache file only if it belongs to managed temp media/document storage.
   */
  public async deleteTempCacheFile(uriOrPath: string): Promise<boolean> {
    if (Platform.OS !== 'android' || !uriOrPath) return false;
    try {
      return await NativeLLM.deleteTempCacheFile(uriOrPath);
    } catch {
      return false;
    }
  }

  /**
   * Measure total size of ephemeral app caches in bytes.
   */
  public async getCacheSizeBytes(): Promise<number> {
    if (Platform.OS !== 'android') return 0;
    try {
      return await NativeLLM.getCacheSizeBytes();
    } catch {
      return 0;
    }
  }

  /**
   * Clear ephemeral caches while sparing active/protected model caches and saved chat media.
   */
  public async clearAppCache(): Promise<number> {
    if (Platform.OS !== 'android') return 0;
    return await NativeLLM.clearAppCache();
  }

  public cancelModelImport(): Promise<boolean> {
    return NativeLLM.cancelModelImport();
  }

  public async importModelFile(contentUri: string, fileName: string): Promise<string> {
    return await NativeLLM.importModelFile(contentUri, fileName);
  }

  /**
   * Export a local model file via the system Save As picker, streaming directly
   * in native code with progress updates.
   */
  public async exportModelFile(
    sourcePath: string,
    fileName: string,
    onProgress?: (event: ExportProgressEvent) => void,
  ): Promise<string> {
    if (typeof NativeLLM.exportModelFile !== 'function') {
      throw new Error('Native model export is unavailable');
    }
    const sub =
      this.eventEmitter && onProgress
        ? this.eventEmitter.addListener('onExportProgress', (data: any) => {
            if (data?.fileName === fileName) {
              onProgress(data as ExportProgressEvent);
            }
          })
        : null;
    try {
      return await NativeLLM.exportModelFile(sourcePath, fileName);
    } finally {
      sub?.remove();
    }
  }

  /**
   * Return the absolute path of the local models directory on device.
   */
  public async getModelsDirectory(): Promise<string> {
    try {
      return await NativeLLM.getModelsDirectory();
    } catch {
      return '';
    }
  }

  /**
   * Load and initialize on-device LLM model weights with dynamic backend fallback
   */
  public async initialize(
    modelPath: string,
    backend: BackendType = 'AUTO',
    supportedBackends: BackendType[] = ['CPU', 'GPU'],
    isVision: boolean = false,
    maxContextLength: number = 4096,
    isAudio: boolean = false,
    supportsFunctionCalling: boolean = false,
    contextCap?: number,
  ): Promise<InitializeResult> {
    const { prepareModelTools, getModelSupportsTools } = require('../agentCore/toolRuntime') as typeof import('../agentCore/toolRuntime');
    const previousToolsSupport = typeof getModelSupportsTools === 'function' ? getModelSupportsTools() : undefined;
    try {
      // Determine the fallback chain based on user preference and model capabilities.
      await prepareModelTools(supportsFunctionCalling);
      let effectiveBackend = backend;
      let effectiveContextCap = contextCap;
      if (typeof NativeLLM?.getThermalStatus === 'function') {
        const thermal = await Promise.resolve(NativeLLM.getThermalStatus()).catch(() => null);
        if (thermal?.isSevere && effectiveBackend === 'AUTO' && supportedBackends.includes('CPU')) {
          effectiveBackend = 'CPU';
          effectiveContextCap = effectiveContextCap ? Math.min(effectiveContextCap, 2048) : 2048;
        }
      }
      const backendStr = resolveBackendChain(modelPath, effectiveBackend, supportedBackends).join(',');
      
      // Enforce mobile KV-cache ceiling (16K max, respecting compiled filename caps and user cap)
      const capMatch =
        modelPath.match(/ekv(\d+)/i) ||
        modelPath.match(/(?:^|[^a-z0-9])ctx[_-]?(\d+)(?:$|[^a-z0-9])/i) ||
        modelPath.match(/[_-]c(\d{3,6})(?:[_.-]|$)/i) ||
        modelPath.match(/(?:^|[^a-z0-9])seq(\d+)(?:$|[^a-z0-9])/i);
      const modelCap = capMatch ? Math.max(512, parseInt(capMatch[1], 10)) : 16384;
      const requestedLength = effectiveContextCap ? Math.min(maxContextLength || 4096, effectiveContextCap) : (maxContextLength || 4096);
      const safeContextLength = Math.min(Math.max(requestedLength, 512), modelCap);
      const result = await NativeLLM.initialize(modelPath, backendStr, isVision, isAudio, safeContextLength);
      
      return {
        ...result,
        requestedBackend: backend,
        wasFallback:
          (result.actualBackend !== backend && backend !== 'AUTO') ||
          Boolean(result.visionDowngraded) ||
          Boolean(result.audioDowngraded) ||
          Boolean(result.contextDowngraded),
      };
    } catch (error) {
      if (typeof previousToolsSupport === 'boolean') {
        await prepareModelTools(previousToolsSupport).catch(() => {});
      }
      console.error('[LLMService] initialize error:', error);
      throw error;
    }
  }

  /**
   * Start generating tokens for the given prompt with live token streaming
   */
  public async startGeneration(
    prompt: string,
    onToken?: (event: TokenEvent) => void,
    onComplete?: (event: GenerationCompleteEvent) => void,
    onError?: (event: GenerationErrorEvent) => void,
  ): Promise<() => void> {
    if (!this.eventEmitter) throw new Error('Local inference is unavailable');
    const requestId = `${Date.now()}-${++this.requestSequence}`;
    const subscriptions: { remove: () => void }[] = [];
    // Guard against double-firing if an event arrives twice in edge cases.
    let settled = false;
    const startedAtMs = Date.now();
    let firstTokenAtMs = 0;
    this.lastGenerationMetrics = null;

    if (this.eventEmitter) {
      if (onToken) {
        subscriptions.push(
          this.eventEmitter.addListener('onToken', (data: any) => {
            if (data.requestId !== requestId || settled) return;
            if (!firstTokenAtMs) firstTokenAtMs = Date.now();
            onToken(data as TokenEvent);
          })
        );
      }

      if (onComplete || onToken) {
        subscriptions.push(
          this.eventEmitter.addListener(
            'onGenerationComplete',
            (data: any) => {
              if (data.requestId !== requestId || settled) return;
              settled = true;
              subscriptions.forEach(sub => sub.remove());
              const footer = formatSourceFooter(data.sourcesJson, data.fullText);
              const fullText = data.fullText + footer;
              const metrics = this.normalizeMetricsPayload(data, startedAtMs, firstTokenAtMs, data.fullText || '');
              this.lastGenerationMetrics = metrics ?? null;
              try {
                if (footer) onToken?.({ token: footer, text: fullText, isFinished: false });
              } finally {
                onComplete?.({ ...data, fullText, ...(metrics ? { metrics } : {}) });
              }
            }
          )
        );
      }

      if (onError) {
        subscriptions.push(
          this.eventEmitter.addListener(
            'onGenerationError',
            (data: any) => {
              if (data.requestId !== requestId || settled) return;
              settled = true;
              subscriptions.forEach(sub => sub.remove());
              onError({ error: mapNativeErrorMessage(data?.error) });
            }
          )
        );
      }
    }

    try {
      await NativeLLM.startGeneration(prompt, requestId);
    } catch (err) {
      subscriptions.forEach((sub) => sub.remove());
      throw err;
    }

    return () => {
      subscriptions.forEach((sub) => sub.remove());
    };
  }

  /**
   * Promise-based one-shot generation helper
   */
  public generate(
    prompt: string,
    onStream?: (chunk: string) => void,
  ): Promise<string> {
    return new Promise(async (resolve, reject) => {
      let unsubscribe: (() => void) | null = null;
      let settled = false;

      const cleanup = () => {
        if (unsubscribe) {
          unsubscribe();
          unsubscribe = null;
        }
      };

      try {
        unsubscribe = await this.startGeneration(
          prompt,
          (event) => {
            if (settled) return;
            if (onStream) {
              onStream(event.token);
            }
          },
          (event) => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(event.fullText);
          },
          (errorEvent) => {
            if (settled) return;
            settled = true;
            cleanup();
            reject(new Error(errorEvent.error));
          },
        );
        if (settled) cleanup();
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      }
    });
  }

  /**
   * Shared streaming lifecycle wrapper for image/audio multimodal requests.
   */
  private runMultimodalGeneration(
    prompt: string,
    mediaPath: string,
    invokeNative: (prompt: string, localPath: string, requestId: string) => Promise<unknown>,
    onStream?: (chunk: string) => void,
  ): Promise<string> {
    if (!this.eventEmitter) return Promise.reject(new Error('Local inference is unavailable'));
    const requestId = `${Date.now()}-${++this.requestSequence}`;
    const startedAtMs = Date.now();
    let firstTokenAtMs = 0;
    this.lastGenerationMetrics = null;
    return new Promise(async (resolve, reject) => {
      const subscriptions: {remove: () => void}[] = [];
      let settled = false;

      const cleanup = () => {
        subscriptions.forEach(s => s.remove());
        subscriptions.length = 0;
      };

      if (this.eventEmitter) {
        subscriptions.push(
          this.eventEmitter.addListener('onToken', (data: any) => {
            if (data.requestId !== requestId || settled) return;
            if (!firstTokenAtMs) firstTokenAtMs = Date.now();
            if (onStream) onStream(data.token);
          })
        );
        subscriptions.push(
          this.eventEmitter.addListener('onGenerationComplete', (data: any) => {
            if (data.requestId !== requestId || settled) return;
            settled = true;
            cleanup();
            const footer = formatSourceFooter(data.sourcesJson, data.fullText);
            const metrics = this.normalizeMetricsPayload(data, startedAtMs, firstTokenAtMs, data.fullText || '');
            this.lastGenerationMetrics = metrics ?? null;
            try {
              if (footer) onStream?.(footer);
            } finally {
              resolve(data.fullText + footer);
            }
          })
        );
        subscriptions.push(
          this.eventEmitter.addListener('onGenerationError', (data: any) => {
            if (data.requestId !== requestId || settled) return;
            settled = true;
            cleanup();
            reject(new Error(mapNativeErrorMessage(data?.error)));
          })
        );
      }

      try {
        await invokeNative(prompt, uriToLocalFilePath(mediaPath), requestId);
      } catch (err) {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      }
    });
  }

  /**
   * Multimodal generation — passes a screenshot image + text prompt to a
   * vision-capable LiteRT-LM model (e.g. PaliGemma, Gemma 3n, InternVL3).
   *
   * @param prompt     The text prompt describing what to decide/reason about
   * @param imagePath  Absolute path to a JPEG/PNG screenshot on the device
   * @param onStream   Optional callback for streaming tokens as they arrive
   */
  public generateWithVision(
    prompt: string,
    imagePath: string,
    onStream?: (chunk: string) => void,
  ): Promise<string> {
    return this.runMultimodalGeneration(
      prompt,
      imagePath,
      (p, localPath, reqId) => NativeLLM.startGenerationWithImage(p, localPath, reqId),
      onStream,
    );
  }

  /**
   * Multimodal generation — passes an audio file + text prompt to an
   * audio-capable LiteRT-LM model (e.g. Gemma 4).
   *
   * @param prompt     The text prompt describing what to decide/reason about
   * @param audioPath  Absolute path to an audio file (WAV, MP3, etc.) on the device
   * @param onStream   Optional callback for streaming tokens as they arrive
   */
  public generateWithAudio(
    prompt: string,
    audioPath: string,
    onStream?: (chunk: string) => void,
  ): Promise<string> {
    return this.runMultimodalGeneration(
      prompt,
      audioPath,
      (p, localPath, reqId) => NativeLLM.startGenerationWithAudio(p, localPath, reqId),
      onStream,
    );
  }

  /**
   * Immediately stops active token generation
   */
  public async stopGeneration(): Promise<boolean> {
    try {
      return await NativeLLM.stopGeneration();
    } catch (err) {
      console.error('[LLMService] stopGeneration error:', err);
      return false;
    }
  }

  /**
   * Checks if an LLM model is currently loaded in memory
   */
  public async isModelLoaded(): Promise<boolean> {
    try {
      return await NativeLLM.isModelLoaded();
    } catch {
      return false;
    }
  }

  /**
   * True while the model is actively decoding a response
   */
  public async isGenerating(): Promise<boolean> {
    try {
      return await NativeLLM.isGenerating();
    } catch {
      return false;
    }
  }

  /**
   * KV-cache usage of the live conversation
   */
  public async getContextUsage(): Promise<ContextUsage> {
    try {
      return await NativeLLM.getContextUsage();
    } catch {
      return { tokenCount: 0, maxTokens: 0, isLoaded: false };
    }
  }

  /**
   * Tokens still available for the NEXT prompt, after keeping room for the answer.
   * Returns Infinity when no model is loaded (nothing to budget against).
   */
  public async getRemainingContextTokens(): Promise<number> {
    const usage = await this.getContextUsage();
    if (!usage.isLoaded || usage.maxTokens <= 0) return Number.POSITIVE_INFINITY;
    return Math.max(0, usage.maxTokens - usage.tokenCount - RESPONSE_RESERVE_TOKENS);
  }

  /**
   * Drops the conversation history / KV cache and starts a fresh one on the same engine
   */
  public async resetConversation(): Promise<boolean> {
    try {
      return await NativeLLM.resetConversation();
    } catch (err) {
      console.error('[LLMService] resetConversation error:', err);
      return false;
    }
  }

  /**
   * Configures a fresh conversation with RN-defined system prompt, seed history,
   * thinking toggle, temperature, and tool flag.
   */
  public async configureConversation(
    opts: ConversationConfigOptions,
  ): Promise<boolean> {
    if (typeof NativeLLM.configureConversation !== 'function') {
      return this.resetConversation();
    }
    try {
      const payload: Record<string, unknown> = {
        ...(opts.systemInstruction !== undefined ? { systemInstruction: opts.systemInstruction } : {}),
        ...(opts.seedHistory !== undefined ? { seedHistory: opts.seedHistory } : {}),
        ...(opts.enableThinking !== undefined ? { enableThinking: opts.enableThinking } : {}),
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        ...(typeof opts.topK === 'number' ? { topK: opts.topK } : {}),
        ...(typeof opts.topP === 'number' ? { topP: opts.topP } : {}),
        ...(opts.enableTools !== undefined ? { enableTools: opts.enableTools } : {}),
      };
      return await NativeLLM.configureConversation(JSON.stringify(payload));
    } catch (err) {
      console.error('[LLMService] configureConversation error:', err);
      return false;
    }
  }

  /**
   * Runs a stateless single-turn classification/routing call on the loaded model
   * using ThinkingConfig(false, 0) and temperature=0.0.
   */
  public async routeTurn(
    prompt: string,
    systemInstruction: string,
  ): Promise<string> {
    if (typeof NativeLLM.runStatelessTurn !== 'function') {
      throw new Error('Stateless routing is unavailable');
    }
    const requestId = `route-${Date.now()}-${++this.requestSequence}`;
    return NativeLLM.runStatelessTurn(
      prompt,
      JSON.stringify({
        systemInstruction,
        enableThinking: false,
        temperature: 0.0,
        enableTools: false,
      }),
      requestId,
    );
  }

  /**
   * Rehydrates the active conversation with sanitized last-2-chats history
   * and an RN-defined system instruction.
   */
  public async rehydrateConversation(
    messages: ChatMessage[],
    systemInstruction: string,
    opts?: {
      enableThinking?: boolean;
      temperature?: number;
      topK?: number | null;
      topP?: number | null;
      enableTools?: boolean;
      excludeMessageId?: string;
      maxHistoryTokens?: number;
      maxPairs?: number;
    },
  ): Promise<boolean> {
    const seedHistory =
      opts?.maxHistoryTokens !== undefined || opts?.maxPairs !== undefined
        ? buildSessionSeedHistory(messages, {
            excludeMessageId: opts?.excludeMessageId,
            maxHistoryTokens: opts?.maxHistoryTokens,
            maxPairs: opts?.maxPairs,
          }).turns
        : extractLastTwoChats(messages, opts?.excludeMessageId).toSeedMessages();
    return this.configureConversation(
      {
        systemInstruction,
        seedHistory,
        enableThinking: opts?.enableThinking ?? false,
        temperature: opts?.temperature ?? 0.7,
        ...(typeof opts?.topK === 'number' ? { topK: opts.topK } : {}),
        ...(typeof opts?.topP === 'number' ? { topP: opts.topP } : {}),
        enableTools: opts?.enableTools ?? false,
      },
    );
  }

  /**
   * Guarantees a prompt of `promptTokens` fits in the live conversation. When the
   * accumulated KV cache leaves too little room, the conversation is reset (this is
   * the only way to free KV memory). Returns true when a reset happened so callers
   * can inform the user.
   */
  public async ensureContextBudget(promptTokens: number): Promise<boolean> {
    const remaining = await this.getRemainingContextTokens();
    if (promptTokens <= remaining) return false;
    console.warn(
      `[LLMService] Context nearly full (need ${promptTokens}, have ${remaining}) — resetting conversation`
    );
    return this.resetConversation();
  }

  /**
   * Unloads the model to free device RAM
   */
  public async unloadModel(): Promise<boolean> {
    try {
      return await NativeLLM.unloadModel();
    } catch (err) {
      console.error('[LLMService] unloadModel error:', err);
      return false;
    }
  }

  public async setLifecycleConfig(
    idleMinutes: number,
    unloadInBackground: boolean,
    thermalGuard: boolean,
  ): Promise<boolean> {
    if (typeof NativeLLM?.setLifecycleConfig !== 'function') return false;
    try {
      return await Promise.resolve(
        NativeLLM.setLifecycleConfig(idleMinutes, unloadInBackground, thermalGuard),
      );
    } catch {
      return false;
    }
  }

  public async getThermalStatus(): Promise<ThermalStatusInfo> {
    if (typeof NativeLLM?.getThermalStatus !== 'function') {
      return { status: 0, label: 'Cool', headroom: -1, isThrottling: false, isSevere: false };
    }
    try {
      return await NativeLLM.getThermalStatus();
    } catch {
      return { status: 0, label: 'Cool', headroom: -1, isThrottling: false, isSevere: false };
    }
  }

  public async getModelMetadata(modelPath: string): Promise<ModelMetadataResult | null> {
    if (typeof NativeLLM?.getModelMetadata !== 'function') return null;
    try {
      return await NativeLLM.getModelMetadata(uriToLocalFilePath(modelPath));
    } catch {
      return null;
    }
  }

  public async scanDeviceCapabilities(
    forceRefresh: boolean = false,
  ): Promise<DeviceCapabilitiesResult | null> {
    if (typeof NativeLLM?.scanDeviceCapabilities !== 'function') return null;
    try {
      return await NativeLLM.scanDeviceCapabilities(forceRefresh);
    } catch {
      return null;
    }
  }

  public async scanModelFile(
    pathOrUri: string,
    fileName: string = '',
    requestedBackend: string = 'AUTO',
    requestedContextCap: number = 4096,
  ): Promise<ModelCompatibilityReport | null> {
    if (typeof NativeLLM?.scanModelFile !== 'function') return null;
    try {
      return await NativeLLM.scanModelFile(
        uriToLocalFilePath(pathOrUri),
        fileName,
        requestedBackend,
        requestedContextCap,
      );
    } catch {
      return null;
    }
  }

  public async runBenchmark(opts: {
    modelPath: string;
    backend?: string;
    prefillTokens?: number;
    decodeTokens?: number;
    maxTokens?: number;
  }): Promise<BenchmarkResult> {
    if (typeof NativeLLM?.runBenchmark !== 'function') {
      throw new Error('Native LiteRT-LM benchmark is unavailable on this build.');
    }
    return NativeLLM.runBenchmark(
      JSON.stringify({
        ...opts,
        modelPath: uriToLocalFilePath(opts.modelPath),
      }),
    );
  }

  public onModelUnloaded(cb: (event: ModelUnloadedEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onModelUnloaded', (data: any) => {
      if (data && typeof data.reason === 'string') {
        cb(data as ModelUnloadedEvent);
      }
    });
    return () => sub.remove();
  }

  public onThermalStateChanged(cb: (event: ThermalStateChangedEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onThermalStateChanged', (data: any) => {
      if (data && typeof data.status === 'number') {
        cb(data as ThermalStateChangedEvent);
      }
    });
    return () => sub.remove();
  }
}

export const LLMService = new LLMServiceImpl();
export default LLMService;
