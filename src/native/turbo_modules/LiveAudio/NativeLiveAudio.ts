import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface LiveSeedMessage {
  role: string;
  text: string;
}

export interface LiveSpokenInstructions {
  auto: string;
  en: string;
  hi: string;
}

export interface LiveAudioSessionConfig {
  allowExternalSpeech?: boolean;
  modelPath: string;
  modelName?: string;
  backend: string;
  maxContextLength: number;
  spokenInstructions: Readonly<LiveSpokenInstructions>;
  seedHistory: Array<LiveSeedMessage>;
  vadSensitivity: number;
  speakerRoute: string;
  disableVision: boolean;
  ttsEngine?: string;
  voiceId?: string;
  language?: string;
  sessionId?: string;
  isIncognito?: boolean;
  holdFirstChunkMs?: number;
}

export interface LiveAudioStartResult {
  success: boolean;
  inputMode: string;
  vadBackend: string;
  ttsBackend: string;
  voiceId: string;
  activeRoute: string;
  aecEnabled: boolean;
  hwSampleRate: number;
}

export interface SpeechModelStatus {
  id: string;
  installedBytes: number;
  installed: boolean;
  downloading: boolean;
  percent: number;
  installedVoices: Array<string>;
}

export interface NativeLiveAudioCapabilities {
  localSpeechAvailable?: boolean;
  hasSileroModel: boolean;
  hasDeviceAsr: boolean;
  canStreamPipeStt: boolean;
  hasTtsEngine: boolean;
  hasAcousticEchoCanceler: boolean;
  hasNoiseSuppressor: boolean;
  isModelLoaded: boolean;
  modelSupportsAudio: boolean;
  availableRoutes: Array<string>;
  phononInstalled: boolean;
  phononDownloading: boolean;
  phononExpectedBytes: number;
  phononDiskBytes: number;
  phononVariant: string;
  selectedTtsEngine: string;
  selectedVoiceId: string;
  downloadedVoices: Array<string>;
  ttsModels: Array<SpeechModelStatus>;
}

export interface LiveAssistantConfigPayload {
  enabled: boolean;
  defaultModelId: string;
  defaultModelName: string;
  defaultModelPath: string;
  defaultBackend: string;
  defaultSupportedBackends: Array<string>;
  defaultMaxContextLength: number;
  defaultContextCap: number;
  defaultSupportsFunctionCalling: boolean;
  ttsEngine: string;
  voiceId: string;
  language: string;
  wakeHeyAssistant: boolean;
  wakeHelloAssistant: boolean;
  wakeChimeEnabled: boolean;
  keepModelWarm: boolean;
  standbyTimeoutSec: number;
  speakerRoute: string;
  toolsEnabledInBackground: boolean;
  spokenInstructions: Readonly<LiveSpokenInstructions>;
}

export interface PendingBackgroundTurnPayload {
  turnId: string;
  userText: string;
  assistantText: string;
  sourcesJson: string;
  wasInterrupted: boolean;
  modelName: string;
  backend: string;
  timestampMs: number;
}

export interface LiveSessionTranscriptTurn {
  turnId: string;
  userText: string;
  assistantText: string;
  sourcesJson: string;
  wasInterrupted: boolean;
  timestampMs: number;
}

export interface LiveSessionSnapshot {
  assistantMode: string;
  isActive: boolean;
  standbyPaused: boolean;
  launchTrigger: string;
  state: string;
  inputMode: string;
  vadBackend: string;
  ttsBackend: string;
  voiceId: string;
  activeRoute: string;
  activeModelName?: string;
  activeBackend?: string;
  aecEnabled: boolean;
  isMuted: boolean;
  vadSpeechActive: boolean;
  language: string;
  activeTurnId: string;
  activeTurnUserText: string;
  activeTurnAssistantText: string;
  sessionTurns: Array<LiveSessionTranscriptTurn>;
  pendingBackgroundTurns: Array<PendingBackgroundTurnPayload>;
  openRequested: boolean;
}

export interface AssistantSystemStatus {
  isDefaultAssistant: boolean;
  hasRecordAudio: boolean;
  hasPostNotifications: boolean;
  isIgnoringBatteryOptimizations: boolean;
  canRequestAddTile: boolean;
  canStreamPipeStt: boolean;
  assistantMode: string;
  standbyPaused: boolean;
}

export interface Spec extends TurboModule {
  startSession(config: LiveAudioSessionConfig): Promise<LiveAudioStartResult>;
  stopSession(): Promise<boolean>;
  interrupt(): Promise<boolean>;
  muteMic(muted: boolean): Promise<boolean>;
  commitTurn(): Promise<boolean>;
  setOutputRoute(route: string): Promise<string>;
  getCapabilities(): Promise<NativeLiveAudioCapabilities>;
  downloadPhononModel(variant: string, voiceId: string): Promise<boolean>;
  cancelPhononDownload(): Promise<boolean>;
  deletePhononModel(): Promise<boolean>;
  downloadTtsModel(modelId: string, voiceId: string, label: string): Promise<boolean>;
  cancelTtsModelDownload(modelId: string): Promise<boolean>;
  deleteTtsModel(modelId: string, label: string): Promise<boolean>;
  setTtsConfig(ttsEngine: string, voiceId: string, label: string): Promise<NativeLiveAudioCapabilities>;
  setLanguage(language: string): Promise<string>;
  getSessionSnapshot(): Promise<LiveSessionSnapshot>;
  ackCommittedTurn(turnId: string): Promise<boolean>;
  setUiModalVisible(visible: boolean): void;
  getAssistantConfig(): Promise<LiveAssistantConfigPayload>;
  setAssistantConfig(config: LiveAssistantConfigPayload): Promise<boolean>;
  setAssistantStandbyEnabled(enabled: boolean): Promise<boolean>;
  getAssistantSystemStatus(): Promise<AssistantSystemStatus>;
  openDefaultAssistantSettings(): Promise<boolean>;
  requestAddQuickSettingsTile(): Promise<string>;
  requestIgnoreBatteryOptimizations(): Promise<boolean>;
  syncAssistantToolCatalog(definitionsJson: string, instructions: string): Promise<boolean>;
  speakMessageText(messageId: string, text: string): Promise<boolean>;
  stopSpeakingMessage(): Promise<boolean>;
  startDictation(language: string, allowExternal: boolean): Promise<boolean>;
  stopDictation(): Promise<boolean>;
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('LiveAudio');
