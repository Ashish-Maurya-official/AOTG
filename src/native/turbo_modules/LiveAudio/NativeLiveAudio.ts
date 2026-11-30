import type { TurboModule } from 'react-native';
import { TurboModuleRegistry } from 'react-native';

export interface LiveSeedMessage {
  role: string;
  text: string;
}

export interface LiveAudioSessionConfig {
  modelPath: string;
  backend: string;
  supportsAudio: boolean;
  maxContextLength: number;
  spokenInstructions: Readonly<{ auto: string; en: string; hi: string }>;
  seedHistory: Array<LiveSeedMessage>;
  useDeviceAsrFallback: boolean;
  vadSensitivity: number;
  speakerRoute: string;
  disableVision: boolean;
  ttsEngine?: string;
  voiceId?: string;
  language?: string;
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
  hasSileroModel: boolean;
  hasDeviceAsr: boolean;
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
  addListener(eventName: string): void;
  removeListeners(count: number): void;
}

export default TurboModuleRegistry.get<Spec>('LiveAudio');
