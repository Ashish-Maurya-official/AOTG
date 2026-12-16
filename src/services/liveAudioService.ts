import AsyncStorage from '@react-native-async-storage/async-storage';
import { NativeEventEmitter, Platform } from 'react-native';
import NativeLiveAudio, {
  AssistantSystemStatus,
  LiveAssistantConfigPayload,
  LiveAudioSessionConfig,
  LiveAudioStartResult,
  LiveSessionSnapshot,
  LiveSpokenInstructions,
  NativeLiveAudioCapabilities,
} from '../native/turbo_modules/LiveAudio/NativeLiveAudio';
import { isValidTtsEnginePref } from '../utils/speechModels';
import { formatSourceFooter } from '../agentCore/sourceFooter';
import { formatCurrentTimestamp, type PromptPrefs } from '../prompts/contextBuilders';
import { buildSystemPrompt } from '../prompts/promptRegistry';
import { DEFAULT_PHONON_VOICES, DEFAULT_SPEECH_MODELS } from '../store/slices/liveTalkSlice';
import type {
  AssistantLaunchTrigger,
  AssistantModeStatus,
  LiveInputMode,
  LiveLanguage,
  LiveOutputRoute,
  LiveTalkState,
  LiveTtsEnginePref,
  PhononDownloadStatus,
} from '../store/slices/liveTalkSlice';
import {
  ChatMessage,
  createSession,
  isIncognitoSessionId,
  loadSessionById,
  saveActiveSessionId,
  saveSession,
} from './chatStorageService';

export interface AudioLevelEvent {
  micLevel: number;
  speakerLevel: number;
  vadProb: number;
  speechActive: boolean;
}

export interface TranscriptDeltaEvent {
  turnId: string;
  role: 'user' | 'assistant';
  textDelta: string;
  fullText: string;
  isFinal: boolean;
}

export interface StateChangeEvent {
  state: LiveTalkState;
  previousState: LiveTalkState;
}

export interface AssistantStateChangedEvent {
  assistantMode: AssistantModeStatus;
  standbyPaused: boolean;
  launchTrigger: AssistantLaunchTrigger;
}

export interface TurnCommittedEvent {
  turnId: string;
  userText: string;
  assistantText: string;
  sourcesJson?: string;
  wasInterrupted: boolean;
  inputMode: LiveInputMode;
}

export interface RouteOrFocusChangeEvent {
  route: LiveOutputRoute;
  focusState: string;
  aecEnabled: boolean;
}

export interface LiveErrorEvent {
  code: string;
  message: string;
  recoverable: boolean;
}

export interface TtsDownloadProgressEvent {
  modelId?: string;
  status: PhononDownloadStatus;
  percent: number;
  downloadedBytes: number;
  totalBytes: number;
  currentFile?: string;
  error?: string;
}

export type StandaloneSpeakState = 'preparing' | 'speaking' | 'stopped' | 'error';

export interface SpeakStateChangedEvent {
  messageId: string;
  state: StandaloneSpeakState;
  error?: string;
}

export interface DictationResultEvent {
  text: string;
  isFinal: boolean;
}

export type DictationState = 'listening' | 'processing' | 'idle' | 'error';

export interface DictationStateChangedEvent {
  state: DictationState;
  error?: string;
}

export interface LiveTtsPreferences {
  ttsEngine: LiveTtsEnginePref;
  voiceId: string;
}

function modelLabel(id: string): string {
  return DEFAULT_SPEECH_MODELS.find(model => model.id === id.trim().toLowerCase())?.label ?? id;
}

function withCatalog(caps: NativeLiveAudioCapabilities) {
  return {
    ...caps,
    availableVoices: DEFAULT_PHONON_VOICES.map(voice => ({
      ...voice, downloaded: caps.downloadedVoices.includes(voice.id),
    })),
    ttsModels: DEFAULT_SPEECH_MODELS.flatMap(model => {
      const status = caps.ttsModels.find(item => item.id === model.id);
      if (!status) return [];
      return [{
        ...model,
        installedBytes: status.installedBytes,
        installed: status.installed,
        downloading: status.downloading,
        percent: status.percent,
        installedVoices: status.installedVoices,
        voices: model.voices.map(voice => ({
          ...voice, downloaded: status.installedVoices.includes(voice.id),
        })),
      }];
    }),
  };
}

type LiveAudioCapabilities = ReturnType<typeof withCatalog>;
type SessionOptions = Omit<LiveAudioSessionConfig, 'spokenInstructions'> & {
  systemInstruction: string;
  toolsEnabled?: boolean;
  prefs?: PromptPrefs;
};

const LIVE_TTS_PREFS_STORAGE_KEY = '@aotg/live_tts_prefs';
const CHAT_AUTO_SPEAK_STORAGE_KEY = '@aotg/chat_auto_speak';
const DEFAULT_TTS_PREFERENCES: LiveTtsPreferences = {
  ttsEngine: 'auto',
  voiceId: 'easton',
};

export interface PersistLiveTurnParams {
  sessionId: string | null;
  currentMessages: ChatMessage[];
  userText: string;
  assistantText: string;
  modelName: string;
  backend: string;
  isIncognito?: boolean;
}

export interface PersistLiveTurnResult {
  sessionId: string;
  addedMessages: ChatMessage[];
}

class LiveAudioServiceImpl {
  private eventEmitter: NativeEventEmitter | null = null;
  private persistQueue: Promise<unknown> = Promise.resolve();

  constructor() {
    if (Platform.OS === 'android' && NativeLiveAudio) {
      try {
        this.eventEmitter = new NativeEventEmitter(NativeLiveAudio as any);
      } catch (err) {
        console.warn('[LiveAudioService] Could not initialize NativeEventEmitter:', err);
      }
    }
  }

  public isSupported(): boolean {
    return Platform.OS === 'android' && NativeLiveAudio != null;
  }

  public async getCapabilities(): Promise<LiveAudioCapabilities> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return {
        hasSileroModel: false,
        hasDeviceAsr: false,
        canStreamPipeStt: false,
        hasTtsEngine: false,
        hasAcousticEchoCanceler: false,
        hasNoiseSuppressor: false,
        isModelLoaded: false,
        modelSupportsAudio: false,
        availableRoutes: ['speaker'],
        phononInstalled: false,
        phononDownloading: false,
        phononExpectedBytes: 68_565_296,
        phononDiskBytes: 0,
        phononVariant: '',
        selectedTtsEngine: 'auto',
        selectedVoiceId: 'easton',
        downloadedVoices: [],
        availableVoices: [],
        ttsModels: [],
      };
    }
    return withCatalog(await NativeLiveAudio.getCapabilities());
  }

  public async downloadTtsModel(modelId: string, voiceId: string = ''): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.downloadTtsModel(modelId, voiceId, modelLabel(modelId));
  }

  public async cancelTtsModelDownload(modelId: string): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.cancelTtsModelDownload(modelId);
  }

  public async deleteTtsModel(modelId: string): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.deleteTtsModel(modelId, modelLabel(modelId));
  }

  public async downloadPhononModel(
    variant: 'q4' | 'fp32' = 'q4',
    voiceId: string = 'easton'
  ): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.downloadPhononModel(variant, voiceId);
  }

  public async cancelPhononDownload(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.cancelPhononDownload();
  }

  public async deletePhononModel(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return false;
    }
    return NativeLiveAudio.deletePhononModel();
  }

  public async setTtsConfig(
    ttsEngine: LiveTtsEnginePref,
    voiceId: string
  ): Promise<LiveAudioCapabilities> {
    if (!this.isSupported() || !NativeLiveAudio) {
      return this.getCapabilities();
    }
    return withCatalog(await NativeLiveAudio.setTtsConfig(ttsEngine, voiceId, modelLabel(ttsEngine)));
  }

  public async loadTtsPreferences(): Promise<LiveTtsPreferences> {
    try {
      const raw = await AsyncStorage.getItem(LIVE_TTS_PREFS_STORAGE_KEY);
      if (!raw) return DEFAULT_TTS_PREFERENCES;
      const parsed = JSON.parse(raw);
      const engine: LiveTtsEnginePref = isValidTtsEnginePref(parsed?.ttsEngine)
        ? parsed.ttsEngine
        : 'auto';
      const voiceId =
        typeof parsed?.voiceId === 'string' && parsed.voiceId.trim().length > 0
          ? parsed.voiceId.trim().toLowerCase()
          : 'easton';
      return { ttsEngine: engine, voiceId };
    } catch {
      return DEFAULT_TTS_PREFERENCES;
    }
  }

  public async saveTtsPreferences(prefs: LiveTtsPreferences): Promise<void> {
    try {
      await AsyncStorage.setItem(LIVE_TTS_PREFS_STORAGE_KEY, JSON.stringify(prefs));
    } catch (err) {
      console.warn('[LiveAudioService] Failed to save TTS preferences:', err);
    }
  }

  public async loadLanguagePreference(): Promise<LiveLanguage> {
    try {
      const raw = await AsyncStorage.getItem('@aotg/live_language');
      return raw === 'en' || raw === 'hi' ? raw : 'auto';
    } catch {
      return 'auto';
    }
  }

  public async saveLanguagePreference(language: LiveLanguage): Promise<void> {
    try {
      await AsyncStorage.setItem('@aotg/live_language', language);
    } catch (err) {
      console.warn('[LiveAudioService] Failed to save language preference:', err);
    }
  }

  public async setLanguage(language: LiveLanguage): Promise<LiveLanguage> {
    if (!this.isSupported() || !NativeLiveAudio) return language;
    const applied = await NativeLiveAudio.setLanguage(language);
    return applied === 'en' || applied === 'hi' ? applied : 'auto';
  }

  public async loadAutoSpeakPreference(): Promise<boolean> {
    try {
      const raw = await AsyncStorage.getItem(CHAT_AUTO_SPEAK_STORAGE_KEY);
      return raw === 'true';
    } catch {
      return false;
    }
  }

  public async saveAutoSpeakPreference(enabled: boolean): Promise<void> {
    try {
      await AsyncStorage.setItem(CHAT_AUTO_SPEAK_STORAGE_KEY, enabled ? 'true' : 'false');
    } catch {
      // Non-fatal
    }
  }

  public async speakMessageText(messageId: string, text: string): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.speakMessageText(messageId, text);
  }

  public async stopSpeakingMessage(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.stopSpeakingMessage();
  }

  public async startDictation(
    language: LiveLanguage = 'auto',
    allowExternal: boolean = true,
  ): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.startDictation(language, allowExternal);
  }

  public async stopDictation(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.stopDictation();
  }

  public buildSpokenInstructions(
    toolsEnabled: boolean,
    systemInstruction: string = '',
    prefs?: PromptPrefs,
  ): LiveSpokenInstructions {
    const suffix = systemInstruction.trim() ? '\n\n' + systemInstruction.trim() : '';
    const promptCtx = {
      timestamp: formatCurrentTimestamp(),
      toolsEnabled,
      prefs: prefs ?? { responseTone: 'concise' as const },
    };
    return {
      auto: buildSystemPrompt('live_auto', promptCtx) + suffix,
      en: buildSystemPrompt('live_en', promptCtx) + suffix,
      hi: buildSystemPrompt('live_hi', promptCtx) + suffix,
    };
  }

  public async startSession(config: SessionOptions): Promise<LiveAudioStartResult> {
    if (!this.isSupported() || !NativeLiveAudio) {
      throw new Error('Live Voice Talk is currently supported on Android only.');
    }
    const { systemInstruction, toolsEnabled = false, prefs, ...options } = config;
    return NativeLiveAudio.startSession({
      ...options,
      toolsEnabled,
      spokenInstructions: this.buildSpokenInstructions(toolsEnabled, systemInstruction, prefs),
    } as LiveAudioSessionConfig & { toolsEnabled: boolean });
  }

  public async getSessionSnapshot(): Promise<LiveSessionSnapshot | null> {
    if (!this.isSupported() || !NativeLiveAudio) return null;
    return NativeLiveAudio.getSessionSnapshot();
  }

  public async ackCommittedTurn(turnId: string): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio || !turnId) return false;
    return NativeLiveAudio.ackCommittedTurn(turnId);
  }

  public setUiModalVisible(visible: boolean): void {
    if (!this.isSupported() || !NativeLiveAudio) return;
    NativeLiveAudio.setUiModalVisible(visible);
  }

  public async getAssistantConfig(): Promise<LiveAssistantConfigPayload | null> {
    if (!this.isSupported() || !NativeLiveAudio) return null;
    return NativeLiveAudio.getAssistantConfig();
  }

  public async setAssistantConfig(config: LiveAssistantConfigPayload): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.setAssistantConfig(config);
  }

  public async setAssistantStandbyEnabled(enabled: boolean): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.setAssistantStandbyEnabled(enabled);
  }

  public async getAssistantSystemStatus(): Promise<AssistantSystemStatus | null> {
    if (!this.isSupported() || !NativeLiveAudio) return null;
    return NativeLiveAudio.getAssistantSystemStatus();
  }

  public async openDefaultAssistantSettings(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.openDefaultAssistantSettings();
  }

  public async requestAddQuickSettingsTile(): Promise<string> {
    if (!this.isSupported() || !NativeLiveAudio) return 'unsupported';
    return NativeLiveAudio.requestAddQuickSettingsTile();
  }

  public async requestIgnoreBatteryOptimizations(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.requestIgnoreBatteryOptimizations();
  }

  public onAssistantStateChanged(
    callback: (event: AssistantStateChangedEvent) => void,
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onAssistantStateChanged', (data: any) => {
      callback(data as AssistantStateChangedEvent);
    });
    return () => sub.remove();
  }

  public onOpenLiveTalkRequested(callback: () => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onOpenLiveTalkRequested', () => {
      callback();
    });
    return () => sub.remove();
  }

  public async stopSession(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.stopSession();
  }

  public async interrupt(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.interrupt();
  }

  public async muteMic(muted: boolean): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.muteMic(muted);
  }

  public async commitTurn(): Promise<boolean> {
    if (!this.isSupported() || !NativeLiveAudio) return false;
    return NativeLiveAudio.commitTurn();
  }

  public async setOutputRoute(route: LiveOutputRoute): Promise<string> {
    if (!this.isSupported() || !NativeLiveAudio) return 'speaker';
    return NativeLiveAudio.setOutputRoute(route);
  }

  public onAudioLevel(callback: (event: AudioLevelEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onAudioLevel', (data: any) => {
      callback(data as AudioLevelEvent);
    });
    return () => sub.remove();
  }

  public onTranscriptDelta(callback: (event: TranscriptDeltaEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onTranscriptDelta', (data: any) => {
      callback(data as TranscriptDeltaEvent);
    });
    return () => sub.remove();
  }

  public onStateChange(callback: (event: StateChangeEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onStateChange', (data: any) => {
      callback(data as StateChangeEvent);
    });
    return () => sub.remove();
  }

  public onTurnCommitted(callback: (event: TurnCommittedEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onTurnCommitted', (data: any) => {
      callback({ ...data, assistantText: data.assistantText + formatSourceFooter(data.sourcesJson) });
    });
    return () => sub.remove();
  }

  public onRouteOrFocusChange(
    callback: (event: RouteOrFocusChangeEvent) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onRouteOrFocusChange', (data: any) => {
      callback(data as RouteOrFocusChangeEvent);
    });
    return () => sub.remove();
  }

  public onError(callback: (event: LiveErrorEvent) => void): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onError', (data: any) => {
      callback(data as LiveErrorEvent);
    });
    return () => sub.remove();
  }

  public onTtsDownloadProgress(
    callback: (event: TtsDownloadProgressEvent) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onTtsDownloadProgress', (data: any) => {
      callback(data as TtsDownloadProgressEvent);
    });
    return () => sub.remove();
  }

  public onTtsConfigChanged(
    callback: (event: LiveAudioCapabilities) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onTtsConfigChanged', (data: any) => {
      callback(withCatalog(data));
    });
    return () => sub.remove();
  }

  public onSpeakStateChanged(
    callback: (event: SpeakStateChangedEvent) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onSpeakStateChanged', (data: any) => {
      callback(data as SpeakStateChangedEvent);
    });
    return () => sub.remove();
  }

  public onDictationResult(
    callback: (event: DictationResultEvent) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onDictationResult', (data: any) => {
      callback(data as DictationResultEvent);
    });
    return () => sub.remove();
  }

  public onDictationStateChanged(
    callback: (event: DictationStateChangedEvent) => void
  ): () => void {
    if (!this.eventEmitter) return () => {};
    const sub = this.eventEmitter.addListener('onDictationStateChanged', (data: any) => {
      callback(data as DictationStateChangedEvent);
    });
    return () => sub.remove();
  }

  public persistLiveTurnToStorage(
    params: PersistLiveTurnParams
  ): Promise<PersistLiveTurnResult> {
    const task = this.persistQueue.then(async (): Promise<PersistLiveTurnResult> => {
      const {
        sessionId,
        currentMessages,
        userText,
        assistantText,
        modelName,
        backend,
      } = params;

      const now = Date.now();
      const addedMessages: ChatMessage[] = [];
      if (userText.trim()) {
        addedMessages.push({
          id: `${now}_live_u`,
          role: 'user',
          text: userText.trim(),
        });
      }
      if (assistantText.trim()) {
        addedMessages.push({
          id: `${now + 1}_live_a`,
          role: 'assistant',
          text: assistantText.trim(),
          modelName,
          backend,
        });
      }

      if (addedMessages.length === 0) {
        return { sessionId: sessionId || '', addedMessages };
      }

      const existing = sessionId ? await loadSessionById(sessionId) : undefined;

      if (existing) {
        existing.messages = [...existing.messages, ...addedMessages];
        existing.updatedAt = Date.now();
        existing.modelName = modelName;
        existing.backend = backend;
        await saveSession(existing);
        return { sessionId: existing.id, addedMessages };
      }

      const combinedMessages = [...currentMessages, ...addedMessages];
      const firstMsg = combinedMessages[0];
      const created = createSession(firstMsg, modelName, backend, {
        incognito: params.isIncognito ?? isIncognitoSessionId(sessionId),
      });
      created.messages = combinedMessages;
      await saveSession(created);
      if (!created.incognito) {
        await saveActiveSessionId(created.id);
      }
      return { sessionId: created.id, addedMessages };
    });

    this.persistQueue = task.catch(() => {});
    return task;
  }
}

export const liveAudioService = new LiveAudioServiceImpl();
export default liveAudioService;
