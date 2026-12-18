import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  openAppPermissionSettings,
  requestPermission,
} from '../services/permissionService';
import Reanimated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Path } from 'react-native-svg';
import MonochromeSegmentedPills from './MonochromeSegmentedPills';
import WaveProgressBar from './WaveProgressBar';
import { isTabletWidth } from '../theme/breakpoints';
import { FrostedToastOverlay } from './FrostedNotificationHost';
import { notifyAlert } from '../services/appNotificationService';
import { brand } from '../branding/brandConfig';
import { onlineDisclosure } from '../services/onlineConsent';
import DownloadIcon from '../static/images/SVG/DownloadIcon';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from '../theme/ThemeProvider';
import { RootState } from '../store/store';
import { AVAILABLE_MODELS, BackendType, ModelInfo } from '../store/slices/llmSlice';
import {
  applyTtsCapabilities,
  AssistantConfigState,
  AssistantModeStatus,
  LiveLanguage,
  LiveOutputRoute,
  LiveTtsEnginePref,
  setAssistantConfigState,
  setAssistantModeStatus,
  setAutoSpeakChat,
  setLiveLanguage,
  setPhononDownloadProgress,
  setSpeechModelDownloadProgress,
  setTtsPreference,
} from '../store/slices/liveTalkSlice';
import liveAudioService from '../services/liveAudioService';
import type { AssistantSystemStatus } from '../native/turbo_modules/LiveAudio/NativeLiveAudio';
import {
  getToolsEnabled,
  setToolsEnabled,
  subscribeToolsEnabled,
  syncAssistantToolCatalog,
} from '../agentCore/toolRuntime';
import { CloseIcon } from './SharedIcons';

interface SelectableModelEntry {
  model: ModelInfo;
  localPath: string;
}

interface TimeoutOption {
  label: string;
  sec: number;
}

const TIMEOUT_OPTIONS: TimeoutOption[] = [
  { label: '15s', sec: 15 },
  { label: '30s', sec: 30 },
  { label: '60s', sec: 60 },
  { label: 'Manual', sec: 0 },
];

const ROUTE_OPTIONS: Array<{ key: LiveOutputRoute; label: string }> = [
  { key: 'auto', label: 'Auto' },
  { key: 'speaker', label: 'Speaker' },
  { key: 'earpiece', label: 'Earpiece' },
  { key: 'bluetooth', label: 'Bluetooth' },
];

const LANGUAGE_OPTIONS: Array<{ key: LiveLanguage; label: string }> = [
  { key: 'auto', label: 'Auto' },
  { key: 'en', label: 'English' },
  { key: 'hi', label: 'हिन्दी' },
];

const TIMEOUT_PILL_OPTIONS = TIMEOUT_OPTIONS.map(o => ({
  key: o.sec,
  label: o.label,
}));

const MODAL_SHEEN_START = { x: 0.5, y: 0 };
const MODAL_SHEEN_END = { x: 0.5, y: 1 };
const DARK_MODAL_SHEEN = ['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0)'];
const LIGHT_MODAL_SHEEN = ['rgba(255, 255, 255, 0.92)', 'rgba(255, 255, 255, 0)'];

const ChevronRightGlyph = memo(({ color, size = 14 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="m9 6 6 6-6 6"
      stroke={color}
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

const CheckGlyph = memo(({ color, size = 14 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
    <Path
      d="m5 12.5 4.5 4.5 9.5-9.5"
      stroke={color}
      strokeWidth={2.3}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </Svg>
));

interface ModelRowProps {
  entry: SelectableModelEntry;
  selected: boolean;
  onSelect: (entry: SelectableModelEntry) => void;
  rowStyle: object;
  selectedStyle: object;
  titleStyle: object;
  subtitleStyle: object;
  badgeStyle: object;
  badgeTextStyle: object;
  strongInk: string;
}

const AssistantModelRow = memo(
  ({
    entry,
    selected,
    onSelect,
    rowStyle,
    selectedStyle,
    titleStyle,
    subtitleStyle,
    badgeStyle,
    badgeTextStyle,
    strongInk,
  }: ModelRowProps) => {
    const handlePress = useCallback(() => {
      onSelect(entry);
    }, [entry, onSelect]);

    return (
      <Pressable
        onPress={handlePress}
        style={[rowStyle, selected ? selectedStyle : undefined]}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={titleStyle}>
            {entry.model.name}
          </Text>
          <Text numberOfLines={1} style={subtitleStyle}>
            {entry.model.size} · {entry.model.supportedBackends.join(' / ')}
            {entry.model.supportsFunctionCalling ? ' · Online Tools' : ''}
          </Text>
        </View>
        {selected ? (
          <View style={badgeStyle}>
            <CheckGlyph color={strongInk} size={12} />
            <Text style={badgeTextStyle}>Active</Text>
          </View>
        ) : null}
      </Pressable>
    );
  },
);

interface VoiceChoiceRowProps {
  engine: LiveTtsEnginePref;
  voiceId: string;
  label: string;
  subtitle: string;
  isDark: boolean;
  selected: boolean;
  downloaded: boolean;
  downloading: boolean;
  percent: number;
  onSelect: (engine: LiveTtsEnginePref, voiceId: string) => void;
  onDownload: (engine: LiveTtsEnginePref, voiceId: string) => void;
  onCancelDownload: (engine: LiveTtsEnginePref) => void;
  rowStyle: object;
  selectedStyle: object;
  titleStyle: object;
  subtitleStyle: object;
  badgeStyle: object;
  downloadPillStyle: object;
  cancelPillStyle: object;
  cancelTextStyle: object;
  strongInk: string;
}

const AssistantVoiceRow = memo(
  ({
    engine,
    voiceId,
    label,
    subtitle,
    isDark,
    selected,
    downloaded,
    downloading,
    percent,
    onSelect,
    onDownload,
    onCancelDownload,
    rowStyle,
    selectedStyle,
    titleStyle,
    subtitleStyle,
    badgeStyle,
    downloadPillStyle,
    cancelPillStyle,
    cancelTextStyle,
    strongInk,
  }: VoiceChoiceRowProps) => {
    const handlePress = useCallback(() => {
      if (downloading) {
        onCancelDownload(engine);
      } else if (!downloaded) {
        onDownload(engine, voiceId);
      } else {
        onSelect(engine, voiceId);
      }
    }, [downloading, downloaded, engine, onCancelDownload, onDownload, onSelect, voiceId]);

    return (
      <Pressable
        onPress={handlePress}
        style={[
          rowStyle,
          styles.voicePickerCard,
          selected ? selectedStyle : undefined,
        ]}>
        <View style={styles.voicePickerTopRow}>
          <View style={styles.pickerRowMain}>
            <Text numberOfLines={1} style={titleStyle}>
              {label}
            </Text>
            <Text numberOfLines={1} style={subtitleStyle}>
              {downloading ? `Downloading · ${percent}%` : subtitle}
            </Text>
          </View>
          {downloading ? (
            <View style={cancelPillStyle}>
              <Text style={cancelTextStyle}>Cancel</Text>
            </View>
          ) : !downloaded ? (
            <View style={downloadPillStyle}>
              <DownloadIcon size={14} color={strongInk} />
            </View>
          ) : selected ? (
            <View style={badgeStyle}>
              <CheckGlyph color={strongInk} size={12} />
            </View>
          ) : null}
        </View>
        {downloading ? (
          <View style={styles.voiceWaveWrap}>
            <WaveProgressBar
              progress={percent}
              active
              isDark={isDark}
            />
          </View>
        ) : null}
      </Pressable>
    );
  },
);

export interface AssistantSettingsSectionProps {
  embedded?: boolean;
}

export const AssistantSettingsSection: React.FC<AssistantSettingsSectionProps> = memo(
  ({ embedded = false }) => {
    const dispatch = useDispatch();
    const { mode } = useTheme();
    const isDark = mode === 'dark';
    const { width } = useWindowDimensions();
    const isTablet = isTabletWidth(width);

  const liveTalk = useSelector((state: RootState) => state.liveTalk);
  const customModels = useSelector((state: RootState) => state.llm.customModels);
  const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
  const selectedModelId = useSelector((state: RootState) => state.llm.selectedModelId);
  const inferencePrefs = useSelector((state: RootState) => state.llm.inferencePrefs);

  const assistantConfig = liveTalk.assistantConfig;

  const [systemStatus, setSystemStatus] = useState<AssistantSystemStatus | null>(null);
  const [globalToolsEnabled, setGlobalToolsEnabled] = useState(false);
  const [isModelPickerOpen, setIsModelPickerOpen] = useState(false);
  const [isVoicePickerOpen, setIsVoicePickerOpen] = useState(false);
  const [isTogglingStandby, setIsTogglingStandby] = useState(false);

  const downloadedModels = useMemo<SelectableModelEntry[]>(() => {
    const all = [...AVAILABLE_MODELS, ...customModels];
    return all
      .filter(
        m =>
          !m.isEmbedding &&
          !m.isASR &&
          !m.isOCR &&
          !m.isDraftModel &&
          !m.isExperimental,
      )
      .flatMap(model => {
        const st = modelStatuses[model.id];
        if (!st || (st.status !== 'downloaded' && st.status !== 'loaded')) {
          return [];
        }
        return [{ model, localPath: st.localPath || model.fileName }];
      });
  }, [customModels, modelStatuses]);

  const refreshNativeStatus = useCallback(async () => {
    if (!liveAudioService.isSupported()) return;
    try {
      const [sys, nativeCfg, caps, toolsOn] = await Promise.all([
        liveAudioService.getAssistantSystemStatus(),
        liveAudioService.getAssistantConfig(),
        liveAudioService.getCapabilities(),
        getToolsEnabled().catch(() => false),
      ]);
      setGlobalToolsEnabled(toolsOn);
      if (sys) {
        setSystemStatus(sys);
        dispatch(
          setAssistantModeStatus({
            mode: (sys.assistantMode || 'STOPPED') as AssistantModeStatus,
            standbyPaused: sys.standbyPaused,
          }),
        );
      }
      if (caps) {
        dispatch(applyTtsCapabilities(caps));
      }
      if (nativeCfg) {
        dispatch(
          setAssistantConfigState({
            enabled: nativeCfg.enabled,
            defaultModelId: nativeCfg.defaultModelId,
            defaultModelName: nativeCfg.defaultModelName,
            defaultModelPath: nativeCfg.defaultModelPath,
            defaultBackend: nativeCfg.defaultBackend,
            defaultSupportedBackends: nativeCfg.defaultSupportedBackends,
            defaultMaxContextLength: nativeCfg.defaultMaxContextLength,
            defaultContextCap: nativeCfg.defaultContextCap,
            defaultSupportsFunctionCalling: nativeCfg.defaultSupportsFunctionCalling,
            ttsEngine: (nativeCfg.ttsEngine || 'auto') as LiveTtsEnginePref,
            voiceId: nativeCfg.voiceId || 'easton',
            language: (nativeCfg.language || 'auto') as LiveLanguage,
            wakeHeyAssistant: nativeCfg.wakeHeyAssistant,
            wakeHelloAssistant: nativeCfg.wakeHelloAssistant,
            wakeChimeEnabled: nativeCfg.wakeChimeEnabled,
            keepModelWarm: nativeCfg.keepModelWarm,
            standbyTimeoutSec: nativeCfg.standbyTimeoutSec,
            speakerRoute: (nativeCfg.speakerRoute || 'auto') as LiveOutputRoute,
            toolsEnabledInBackground: nativeCfg.toolsEnabledInBackground,
          }),
        );
      }
    } catch {
      // Non-fatal
    }
  }, [dispatch]);

  useEffect(() => {
    refreshNativeStatus();
    const unsubTools = subscribeToolsEnabled(value => {
      setGlobalToolsEnabled(value);
    });
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        refreshNativeStatus();
      }
    });
    return () => {
      unsubTools();
      sub.remove();
    };
  }, [refreshNativeStatus]);

  const hasActiveVoiceDownload =
    liveTalk.phononDownloading || liveTalk.ttsModels.some(m => m.downloading);

  useEffect(() => {
    if ((!isVoicePickerOpen && !hasActiveVoiceDownload) || !liveAudioService.isSupported()) {
      return;
    }
    const unsubProgress = liveAudioService.onTtsDownloadProgress(ev => {
      const normalizedStatus = ev.status === 'completed' ? 'ready' : ev.status;
      if (!ev.modelId || ev.modelId === 'phonon_31m') {
        dispatch(
          setPhononDownloadProgress({
            status: normalizedStatus,
            percent: ev.percent,
            downloadedBytes: ev.downloadedBytes,
            totalBytes: ev.totalBytes,
            currentFile: ev.currentFile,
            error: ev.error,
          }),
        );
      } else {
        dispatch(
          setSpeechModelDownloadProgress({
            modelId: ev.modelId,
            status: normalizedStatus,
            percent: ev.percent,
            downloadedBytes: ev.downloadedBytes,
            totalBytes: ev.totalBytes,
            error: ev.error,
          }),
        );
      }
    });
    const unsubConfig = liveAudioService.onTtsConfigChanged(caps => {
      dispatch(applyTtsCapabilities(caps));
    });
    return () => {
      unsubProgress();
      unsubConfig();
    };
  }, [dispatch, hasActiveVoiceDownload, isVoicePickerOpen]);

  const persistAssistantConfig = useCallback(
    async (patch: Partial<AssistantConfigState>, overrideTools?: boolean) => {
      const next: AssistantConfigState = {
        ...assistantConfig,
        ...patch,
        defaultContextCap: inferencePrefs.contextCap,
      };
      dispatch(setAssistantConfigState(next));
      const toolsAllowed =
        (overrideTools ?? next.toolsEnabledInBackground) &&
        globalToolsEnabled &&
        next.defaultSupportsFunctionCalling;
      await liveAudioService.setAssistantConfig({
        ...next,
        spokenInstructions: liveAudioService.buildSpokenInstructions(toolsAllowed, '', {
          responseTone: inferencePrefs.responseTone,
        }),
      });
      await syncAssistantToolCatalog(Boolean(toolsAllowed)).catch(() => {});
    },
    [assistantConfig, dispatch, globalToolsEnabled, inferencePrefs.contextCap, inferencePrefs.responseTone],
  );

  const ensurePermissions = useCallback(async (): Promise<boolean> => {
    const micState = await requestPermission('microphone');
    if (micState !== 'granted') {
      if (micState === 'blocked') {
        notifyAlert(
          'Microphone Permission Required',
          'Allow Microphone permission in System Settings to use hands-free Assistant Mode.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Open Settings', onPress: () => openAppPermissionSettings() },
          ],
        );
      }
      return false;
    }

    const notifState = await requestPermission('notifications');
    if (notifState !== 'granted') {
      notifyAlert(
        'Notifications required',
        `Enable notifications to see when ${brand.name} is listening and stop it at any time.`,
        notifState === 'blocked'
          ? [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: () => openAppPermissionSettings() },
            ]
          : undefined,
      );
      return false;
    }

    await requestPermission('bluetooth').catch(() => {});
    return true;
  }, []);

  const handleToggleEnabled = useCallback(
    async (nextEnabled: boolean) => {
      if (isTogglingStandby) return;
      if (!liveAudioService.isSupported()) return;

      if (nextEnabled) {
        if (systemStatus && !systemStatus.canStreamPipeStt) {
          notifyAlert(
            'Android 13+ Required',
            'Hands-free Wake Word listening requires Android 13 or newer with on-device speech recognition.',
          );
          return;
        }

        let modelPatch: Partial<AssistantConfigState> = {};
        if (!assistantConfig.defaultModelPath) {
          const fallbackEntry =
            downloadedModels.find(e => e.model.id === selectedModelId) ||
            downloadedModels[0];
          if (!fallbackEntry) {
            notifyAlert(
              'No Chat Model Downloaded',
              'Download a conversational model from Models before enabling Assistant Mode.',
            );
            return;
          }
          modelPatch = {
            defaultModelId: fallbackEntry.model.id,
            defaultModelName: fallbackEntry.model.name,
            defaultModelPath: fallbackEntry.localPath,
            defaultSupportedBackends: fallbackEntry.model.supportedBackends,
            defaultMaxContextLength: fallbackEntry.model.maxContextLength,
            defaultSupportsFunctionCalling: fallbackEntry.model.supportsFunctionCalling,
          };
        }

        const accepted = await new Promise<boolean>(resolve => {
          notifyAlert('Enable background microphone access?',
            `${brand.name} listens for wake phrases on this device even when minimized or the screen is locked. Unlock to start a conversation. After activation, transcripts are saved on the device. Use Stop in the notification to end all listening.`,
            [
              { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Enable', onPress: () => resolve(true) },
            ], { cancelable: false });
        });
        if (!accepted) return;
        const hasPerms = await ensurePermissions();
        if (!hasPerms) return;

        setIsTogglingStandby(true);
        try {
          await persistAssistantConfig({ ...modelPatch, enabled: true });
          const started = await liveAudioService.setAssistantStandbyEnabled(true);
          if (!started) {
            await persistAssistantConfig({ enabled: false });
          }
          await refreshNativeStatus();
        } catch (err: any) {
          await persistAssistantConfig({ enabled: false });
          notifyAlert(
            'Could Not Enable Assistant Mode',
            err?.message || 'Microphone or speech service is unavailable.',
          );
        } finally {
          setIsTogglingStandby(false);
        }
      } else {
        setIsTogglingStandby(true);
        try {
          await persistAssistantConfig({ enabled: false });
          await liveAudioService.setAssistantStandbyEnabled(false);
          await refreshNativeStatus();
        } finally {
          setIsTogglingStandby(false);
        }
      }
    },
    [
      assistantConfig.defaultModelPath,
      downloadedModels,
      ensurePermissions,
      isTogglingStandby,
      persistAssistantConfig,
      refreshNativeStatus,
      selectedModelId,
      systemStatus,
    ],
  );

  const handleToggleWakeHey = useCallback(
    async (val: boolean) => {
      if (!val && !assistantConfig.wakeHelloAssistant) {
        notifyAlert(
          'Wake Phrase Required',
          'Keep at least one wake phrase ("Hey Assistant" or "Hello Assistant") enabled.',
        );
        return;
      }
      await persistAssistantConfig({ wakeHeyAssistant: val });
    },
    [assistantConfig.wakeHelloAssistant, persistAssistantConfig],
  );

  const handleToggleWakeHello = useCallback(
    async (val: boolean) => {
      if (!val && !assistantConfig.wakeHeyAssistant) {
        notifyAlert(
          'Wake Phrase Required',
          'Keep at least one wake phrase ("Hey Assistant" or "Hello Assistant") enabled.',
        );
        return;
      }
      await persistAssistantConfig({ wakeHelloAssistant: val });
    },
    [assistantConfig.wakeHeyAssistant, persistAssistantConfig],
  );

  const handleToggleChime = useCallback(
    async (val: boolean) => {
      await persistAssistantConfig({ wakeChimeEnabled: val });
    },
    [persistAssistantConfig],
  );

  const handleToggleKeepWarm = useCallback(
    async (val: boolean) => {
      await persistAssistantConfig({ keepModelWarm: val });
    },
    [persistAssistantConfig],
  );

  const handleToggleToolsBg = useCallback(
    async (val: boolean) => {
      if (val) {
        notifyAlert(
          'Enable Online Tools?',
          `${onlineDisclosure}\n\nAllow searches during background voice conversations too?`,
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Enable',
              onPress: () => {
                setToolsEnabled(true)
                  .then(() => {
                    setGlobalToolsEnabled(true);
                    return liveAudioService.setAssistantConfig({
                      ...assistantConfig,
                      toolsEnabledInBackground: true,
                      defaultContextCap: inferencePrefs.contextCap,
                      spokenInstructions: liveAudioService.buildSpokenInstructions(
                        assistantConfig.defaultSupportsFunctionCalling,
                        '',
                        { responseTone: inferencePrefs.responseTone },
                      ),
                    });
                  })
                  .then(() => {
                    dispatch(setAssistantConfigState({ toolsEnabledInBackground: true }));
                    return syncAssistantToolCatalog(Boolean(assistantConfig.defaultSupportsFunctionCalling));
                  })
                  .catch(() => {
                    notifyAlert('Could Not Enable', 'Please try again.');
                  });
              },
            },
          ],
        );
        return;
      }
      await persistAssistantConfig({ toolsEnabledInBackground: val }, val);
    },
    [assistantConfig, dispatch, inferencePrefs.contextCap, inferencePrefs.responseTone, persistAssistantConfig],
  );

  const handleSelectModel = useCallback(
    async (entry: SelectableModelEntry) => {
      setIsModelPickerOpen(false);
      const supported = entry.model.supportedBackends;
      const nextBackend =
        assistantConfig.defaultBackend === 'AUTO' ||
        supported.includes(assistantConfig.defaultBackend as BackendType)
          ? assistantConfig.defaultBackend
          : supported[0] || 'CPU';
      await persistAssistantConfig({
        defaultModelId: entry.model.id,
        defaultModelName: entry.model.name,
        defaultModelPath: entry.localPath,
        defaultBackend: nextBackend,
        defaultSupportedBackends: supported,
        defaultMaxContextLength: entry.model.maxContextLength,
        defaultSupportsFunctionCalling: entry.model.supportsFunctionCalling,
      });
    },
    [assistantConfig.defaultBackend, persistAssistantConfig],
  );

  const handleSelectBackend = useCallback(
    async (backend: string) => {
      await persistAssistantConfig({ defaultBackend: backend });
    },
    [persistAssistantConfig],
  );

  const handleSelectLanguage = useCallback(
    async (lang: LiveLanguage) => {
      dispatch(setLiveLanguage(lang));
      await liveAudioService.saveLanguagePreference(lang);
      await liveAudioService.setLanguage(lang).catch(() => {});
      await persistAssistantConfig({ language: lang });
    },
    [dispatch, persistAssistantConfig],
  );

  const handleSelectTimeout = useCallback(
    async (sec: number) => {
      await persistAssistantConfig({ standbyTimeoutSec: sec });
    },
    [persistAssistantConfig],
  );

  const handleToggleAutoSpeakChat = useCallback(
    async (val: boolean) => {
      dispatch(setAutoSpeakChat(val));
      if (typeof liveAudioService.saveAutoSpeakPreference === 'function') {
        await liveAudioService.saveAutoSpeakPreference(val);
      }
    },
    [dispatch],
  );

  const handleSelectRoute = useCallback(
    async (route: LiveOutputRoute) => {
      await persistAssistantConfig({ speakerRoute: route });
    },
    [persistAssistantConfig],
  );

  const handleSelectVoiceChoice = useCallback(
    async (engine: LiveTtsEnginePref, voiceId: string) => {
      setIsVoicePickerOpen(false);
      dispatch(setTtsPreference({ ttsEnginePref: engine, selectedVoiceId: voiceId }));
      await liveAudioService.saveTtsPreferences({ ttsEngine: engine, voiceId });
      const caps = await liveAudioService.setTtsConfig(engine, voiceId).catch(() => null);
      if (caps) {
        dispatch(applyTtsCapabilities(caps));
      }
      await persistAssistantConfig({ ttsEngine: engine, voiceId });
    },
    [dispatch, persistAssistantConfig],
  );

  const handleDownloadVoiceChoice = useCallback(
    async (engine: LiveTtsEnginePref, voiceId: string) => {
      if (!liveAudioService.isSupported()) return;
      try {
        let ok = false;
        if (engine === 'phonon_31m') {
          dispatch(
            setPhononDownloadProgress({
              status: 'downloading',
              percent: 0,
              downloadedBytes: 0,
              totalBytes: liveTalk.phononExpectedBytes,
              currentFile: null,
              error: null,
            }),
          );
          ok = await liveAudioService.downloadPhononModel('q4', voiceId);
        } else if (engine !== 'auto' && engine !== 'android_tts') {
          const spec = liveTalk.ttsModels.find(m => m.id === engine);
          dispatch(
            setSpeechModelDownloadProgress({
              modelId: engine,
              status: 'downloading',
              percent: 0,
              downloadedBytes: 0,
              totalBytes: spec?.estimatedBytes || 0,
              error: null,
            }),
          );
          ok = await liveAudioService.downloadTtsModel(engine, voiceId);
        }
        const caps = await liveAudioService.getCapabilities().catch(() => null);
        if (caps) {
          dispatch(applyTtsCapabilities(caps));
        }
        if (ok) {
          await handleSelectVoiceChoice(engine, voiceId);
        }
      } catch (err: any) {
        notifyAlert('Download Failed', err?.message || 'Could not download neural voice model.');
      }
    },
    [dispatch, handleSelectVoiceChoice, liveTalk.phononExpectedBytes, liveTalk.ttsModels],
  );

  const handleCancelVoiceDownload = useCallback(
    async (engine: LiveTtsEnginePref) => {
      if (!liveAudioService.isSupported()) return;
      if (engine === 'phonon_31m') {
        await liveAudioService.cancelPhononDownload().catch(() => {});
      } else if (engine !== 'auto' && engine !== 'android_tts') {
        await liveAudioService.cancelTtsModelDownload(engine).catch(() => {});
      }
    },
    [],
  );

  const handleOpenDefaultAssistant = useCallback(async () => {
    await liveAudioService.openDefaultAssistantSettings().catch(() => {});
  }, []);

  const handleRequestQuickTile = useCallback(async () => {
    const res = await liveAudioService.requestAddQuickSettingsTile();
    if (res === 'added') {
      notifyAlert('Tile Added', `The "${brand.name} Voice" tile was added to your Quick Settings panel.`);
    } else if (res === 'already_added') {
      notifyAlert('Already Added', `"${brand.name} Voice" is already in your Quick Settings tiles.`);
    } else if (res === 'unsupported') {
      notifyAlert(
        'Quick Settings Tile',
        `Swipe down twice from your notification shade and tap Edit to drag "${brand.name} Voice" into your tiles.`,
      );
    } else {
      notifyAlert(
        'Quick Tile Not Added',
        `You can still add "${brand.name} Voice" manually by tapping Edit in Android Quick Settings.`,
      );
    }
  }, []);

  const handleRequestBatteryOpt = useCallback(async () => {
    await liveAudioService.requestIgnoreBatteryOptimizations().catch(() => {});
  }, []);

  const handleOpenModelPicker = useCallback(() => setIsModelPickerOpen(true), []);
  const handleCloseModelPicker = useCallback(() => setIsModelPickerOpen(false), []);
  const handleOpenVoicePicker = useCallback(() => setIsVoicePickerOpen(true), []);
  const handleCloseVoicePicker = useCallback(() => setIsVoicePickerOpen(false), []);

  const dynamicCardStyle = useMemo(
    () =>
      embedded
        ? styles.embeddedContainer
        : [
            styles.card,
            {
              backgroundColor: isDark
                ? 'rgba(255, 255, 255, 0.045)'
                : 'rgba(255, 255, 255, 0.85)',
              borderColor: isDark
                ? 'rgba(255, 255, 255, 0.12)'
                : 'rgba(0, 0, 0, 0.09)',
            },
          ],
    [embedded, isDark],
  );
  const monochromeSubSurface = isDark
    ? 'rgba(255, 255, 255, 0.04)'
    : 'rgba(0, 0, 0, 0.035)';
  const monochromeBorder = isDark
    ? 'rgba(255, 255, 255, 0.11)'
    : 'rgba(0, 0, 0, 0.09)';
  const monochromePrimaryText = isDark ? '#FFFFFF' : '#09090B';
  const monochromeMutedText = isDark ? '#A1A1AA' : '#52525B';
  const monochromeStrongInk = isDark ? '#FFFFFF' : '#111111';
  const monochromeInverseInk = isDark ? '#090A0D' : '#FFFFFF';
  const switchThumbOff = isDark ? '#71717A' : '#9CA3AF';

  const titleStyle = useMemo(
    () => [styles.cardTitle, { color: monochromePrimaryText }],
    [monochromePrimaryText],
  );
  const subtitleStyle = useMemo(
    () => [styles.cardDescription, { color: monochromeMutedText }],
    [monochromeMutedText],
  );
  const pickerBtnStyle = useMemo(
    () => [
      styles.selectorBtn,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const modalSheenColors = isDark ? DARK_MODAL_SHEEN : LIGHT_MODAL_SHEEN;

  const pickerPanelStyle = useMemo(
    () => [
      styles.modalPanel,
      {
        backgroundColor: isDark
          ? 'rgba(18, 19, 23, 0.96)'
          : 'rgba(246, 246, 248, 0.97)',
        borderColor: isDark
          ? 'rgba(255, 255, 255, 0.16)'
          : 'rgba(9, 10, 13, 0.12)',
        maxWidth: isTablet ? 560 : 460,
      },
    ],
    [isDark, isTablet],
  );
  const modalCloseBtnStyle = useMemo(
    () => [
      styles.modalCloseBtn,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const pickerRowStyle = useMemo(
    () => [
      styles.pickerRow,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const pickerRowSelectedStyle = useMemo(
    () => [
      styles.pickerRowSelected,
      {
        backgroundColor: isDark
          ? 'rgba(255, 255, 255, 0.085)'
          : 'rgba(255, 255, 255, 0.96)',
        borderColor: monochromeStrongInk,
      },
    ],
    [isDark, monochromeStrongInk],
  );
  const pickerActiveBadgeStyle = useMemo(
    () => [styles.pickerActiveBadge, { color: monochromeStrongInk }],
    [monochromeStrongInk],
  );
  const pickerBadgePillStyle = useMemo(
    () => [
      styles.pickerActionPill,
      {
        backgroundColor: isDark
          ? 'rgba(255, 255, 255, 0.08)'
          : 'rgba(0, 0, 0, 0.06)',
        borderColor: monochromeBorder,
      },
    ],
    [isDark, monochromeBorder],
  );
  const pickerDownloadPillStyle = useMemo(
    () => [
      styles.pickerActionIconCircle,
      {
        backgroundColor: monochromeSubSurface,
        borderColor: monochromeBorder,
      },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const pickerCancelPillStyle = useMemo(
    () => [
      styles.pickerActionPill,
      {
        backgroundColor: monochromeSubSurface,
        borderColor: monochromeBorder,
      },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const pickerCancelBadgeStyle = useMemo(
    () => [styles.pickerCancelBadge, { color: monochromeMutedText }],
    [monochromeMutedText],
  );
  const actionPillStyle = useMemo(
    () => [
      styles.actionPill,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const shortcutBtnStyle = useMemo(
    () => [
      styles.shortcutBtn,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const warningBannerStyle = useMemo(
    () => [
      styles.warningBanner,
      { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeSubSurface],
  );
  const warningTextStyle = useMemo(
    () => [styles.warningText, { color: monochromePrimaryText }],
    [monochromePrimaryText],
  );
  const dividerStyle = useMemo(
    () => [styles.divider, { backgroundColor: monochromeBorder }],
    [monochromeBorder],
  );
  const selectorTitleStyle = useMemo(
    () => [styles.selectorTitle, { color: monochromePrimaryText }],
    [monochromePrimaryText],
  );
  const selectorSubStyle = useMemo(
    () => [styles.selectorSub, { color: monochromeMutedText }],
    [monochromeMutedText],
  );
  const selectorChangeStyle = useMemo(
    () => [styles.selectorChangeText, { color: monochromeStrongInk }],
    [monochromeStrongInk],
  );
  const modalTitleStyle = useMemo(
    () => [styles.modalTitle, { color: monochromePrimaryText }],
    [monochromePrimaryText],
  );
  const emptyModalTextStyle = useMemo(
    () => [styles.emptyModalText, { color: monochromeMutedText }],
    [monochromeMutedText],
  );
  const miniLabelStyle = useMemo(
    () => [styles.miniLabel, { color: monochromeMutedText }],
    [monochromeMutedText],
  );
  const switchTrackColor = useMemo(
    () => ({
      false: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.09)',
      true: isDark ? 'rgba(255, 255, 255, 0.30)' : 'rgba(0, 0, 0, 0.24)',
    }),
    [isDark],
  );

  const modalDropSV = useSharedValue(0);
  useEffect(() => {
    if (isModelPickerOpen || isVoicePickerOpen) {
      modalDropSV.value = 0;
      modalDropSV.value = withSpring(1, { damping: 22, stiffness: 250, mass: 0.85 });
    } else {
      modalDropSV.value = 0;
    }
  }, [isModelPickerOpen, isVoicePickerOpen, modalDropSV]);

  const modalDropAnimStyle = useAnimatedStyle(
    () => ({
      opacity: interpolate(modalDropSV.value, [0, 1], [0.2, 1]),
      transform: [
        { translateY: interpolate(modalDropSV.value, [0, 1], [-14, 0]) },
        { scale: interpolate(modalDropSV.value, [0, 1], [0.97, 1]) },
      ],
    }),
    [],
  );

  const backendChoices = useMemo(() => {
    const supported = assistantConfig.defaultSupportedBackends.length
      ? assistantConfig.defaultSupportedBackends
      : ['GPU', 'CPU'];
    return ['AUTO', ...supported].map(b => ({ key: b, label: b }));
  }, [assistantConfig.defaultSupportedBackends]);

  const voiceChoices = useMemo(() => {
    const choices: Array<{
      key: string;
      engine: LiveTtsEnginePref;
      voiceId: string;
      label: string;
      subtitle: string;
      downloaded: boolean;
      downloading: boolean;
      percent: number;
    }> = [
      {
        key: 'auto',
        engine: 'auto',
        voiceId: assistantConfig.voiceId || 'easton',
        label: 'Auto',
        subtitle: 'Chooses the best installed voice automatically',
        downloaded: true,
        downloading: false,
        percent: 0,
      },
      {
        key: 'android_tts',
        engine: 'android_tts',
        voiceId: 'default',
        label: 'System Voice',
        subtitle: 'Built-in offline device voice',
        downloaded: true,
        downloading: false,
        percent: 0,
      },
    ];

    if (liveTalk.phononInstalled) {
      for (const v of liveTalk.availableVoices) {
        if (v.downloaded || v.id === 'easton') {
          choices.push({
            key: `phonon_31m_${v.id}`,
            engine: 'phonon_31m',
            voiceId: v.id,
            label: `Phonon-31M · ${v.label}`,
            subtitle: v.description,
            downloaded: true,
            downloading: false,
            percent: 0,
          });
        }
      }
    } else {
      choices.push({
        key: 'phonon_31m_easton',
        engine: 'phonon_31m',
        voiceId: 'easton',
        label: 'Phonon-31M Neural (English)',
        subtitle: `Q4 neural studio voices · ~${Math.round(liveTalk.phononExpectedBytes / 1048576)} MB`,
        downloaded: false,
        downloading: liveTalk.phononDownloading,
        percent: liveTalk.phononDownload.percent,
      });
    }

    for (const model of liveTalk.ttsModels) {
      const voiceDownloadState = liveTalk.speechDownloads[model.id];
      const isModelDownloading =
        model.downloading || voiceDownloadState?.status === 'downloading' || voiceDownloadState?.status === 'extracting';
      const pct = voiceDownloadState?.percent ?? model.percent;

      if (!model.installed) {
        choices.push({
          key: `${model.id}_${model.defaultVoiceId}`,
          engine: model.id,
          voiceId: model.defaultVoiceId,
          label: model.label,
          subtitle: `${model.subtitle} · ~${Math.max(1, Math.round(model.estimatedBytes / 1048576))} MB`,
          downloaded: false,
          downloading: isModelDownloading,
          percent: pct,
        });
        continue;
      }

      for (const v of model.voices) {
        const isVoiceInstalled =
          model.installedVoices.length === 0 || v.downloaded || v.id === model.defaultVoiceId;
        choices.push({
          key: `${model.id}_${v.id}`,
          engine: model.id,
          voiceId: v.id,
          label: `${model.label.split(' ')[0]} · ${v.label}`,
          subtitle: isVoiceInstalled
            ? `${model.engineFamily.toUpperCase()} (${v.language.toUpperCase()})`
            : `${v.description} · Tap to download voice`,
          downloaded: isVoiceInstalled,
          downloading: isModelDownloading,
          percent: pct,
        });
      }
    }

    return choices;
  }, [
    assistantConfig.voiceId,
    liveTalk.availableVoices,
    liveTalk.phononDownload.percent,
    liveTalk.phononDownloading,
    liveTalk.phononExpectedBytes,
    liveTalk.phononInstalled,
    liveTalk.speechDownloads,
    liveTalk.ttsModels,
  ]);

  const activeVoiceSummary = useMemo(() => {
    if (assistantConfig.ttsEngine === 'auto') return 'Auto';
    if (assistantConfig.ttsEngine === 'android_tts') return 'System Voice';
    if (assistantConfig.ttsEngine === 'phonon_31m') return `Phonon-31M · ${assistantConfig.voiceId}`;
    const spec = liveTalk.ttsModels.find(m => m.id === assistantConfig.ttsEngine);
    const v = spec?.voices.find(item => item.id === assistantConfig.voiceId);
    return `${spec?.label.split(' ')[0] || assistantConfig.ttsEngine} · ${v?.label || assistantConfig.voiceId}`;
  }, [assistantConfig.ttsEngine, assistantConfig.voiceId, liveTalk.ttsModels]);

  const statusPillLabel =
    liveTalk.assistantModeStatus === 'ACTIVE_CONVERSATION'
      ? 'ACTIVE'
      : liveTalk.assistantModeStatus === 'LOADING_MODEL'
        ? 'LOADING'
        : liveTalk.assistantModeStatus === 'WAKE_LISTENING'
          ? liveTalk.standbyPaused
            ? 'PAUSED'
            : 'STANDBY'
          : 'OFF';

  const statusPillOn = liveTalk.assistantModeStatus !== 'STOPPED';
  const statusBadgeContainerStyle = useMemo(
    () => [
      styles.statusBadge,
      statusPillOn
        ? { backgroundColor: monochromeStrongInk, borderColor: monochromeStrongInk }
        : { backgroundColor: monochromeSubSurface, borderColor: monochromeBorder },
    ],
    [monochromeBorder, monochromeStrongInk, monochromeSubSurface, statusPillOn],
  );
  const statusBadgeLabelStyle = useMemo(
    () => [
      styles.statusBadgeText,
      { color: statusPillOn ? monochromeInverseInk : monochromeMutedText },
    ],
    [monochromeInverseInk, monochromeMutedText, statusPillOn],
  );

  return (
    <View style={dynamicCardStyle}>
      {/* Master Enable Switch */}
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <View style={styles.titleWithBadgeRow}>
            <Text style={titleStyle}>Hands-free mode</Text>
            <View style={statusBadgeContainerStyle}>
              <Text style={statusBadgeLabelStyle}>
                {statusPillLabel}
              </Text>
            </View>
          </View>
          <Text style={subtitleStyle}>
            Listen for a wake phrase even when the app is in the background.
          </Text>
        </View>
        <Switch
          value={assistantConfig.enabled}
          onValueChange={handleToggleEnabled}
          disabled={isTogglingStandby || (!assistantConfig.enabled && systemStatus != null && !systemStatus.canStreamPipeStt)}
          thumbColor={assistantConfig.enabled ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      {systemStatus && !systemStatus.canStreamPipeStt ? (
        <View style={warningBannerStyle}>
          <Text style={warningTextStyle}>
            Requires Android 13 or newer with on-device speech recognition enabled in Android System Settings.
          </Text>
        </View>
      ) : null}

      {/* Wake Phrases & Sound Feedback */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Wake on "Hey Assistant"</Text>
          <Text style={subtitleStyle}>
            Responds immediately including trailing questions in the same breath
          </Text>
        </View>
        <Switch
          value={assistantConfig.wakeHeyAssistant}
          onValueChange={handleToggleWakeHey}
          thumbColor={assistantConfig.wakeHeyAssistant ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Wake on "Hello Assistant"</Text>
          <Text style={subtitleStyle}>
            Alternate natural greeting phrase (English &amp; Devanagari)
          </Text>
        </View>
        <Switch
          value={assistantConfig.wakeHelloAssistant}
          onValueChange={handleToggleWakeHello}
          thumbColor={assistantConfig.wakeHelloAssistant ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Wake sound and vibration</Text>
          <Text style={subtitleStyle}>
            Play a sound and vibrate when the assistant wakes up.
          </Text>
        </View>
        <Switch
          value={assistantConfig.wakeChimeEnabled}
          onValueChange={handleToggleChime}
          thumbColor={assistantConfig.wakeChimeEnabled ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      {/* Default Assistant Model Picker */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Hands-free chat model</Text>
      <Text style={subtitleStyle}>
        Choose the model that answers hands-free requests.
      </Text>
      <Pressable onPress={handleOpenModelPicker} style={pickerBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={selectorTitleStyle}>
            {assistantConfig.defaultModelName || 'Select a downloaded chat model'}
          </Text>
          <Text numberOfLines={1} style={selectorSubStyle}>
            {assistantConfig.defaultModelPath
              ? `${assistantConfig.defaultBackend}${assistantConfig.defaultSupportsFunctionCalling ? ' · Online Tools' : ''}`
              : 'Tap to choose an offline model'}
          </Text>
        </View>
        <View style={actionPillStyle}>
          <ChevronRightGlyph color={monochromeStrongInk} size={14} />
        </View>
      </Pressable>

      {/* Default Assistant Compute Backend */}
      <View style={styles.subTrackLabelRow}>
        <Text style={miniLabelStyle}>
          Assistant Compute Backend
        </Text>
      </View>
      <MonochromeSegmentedPills
        options={backendChoices}
        selectedKey={assistantConfig.defaultBackend}
        onSelect={handleSelectBackend}
        isDark={isDark}
        accessibilityLabel="Assistant Compute Backend"
      />

      {/* Default Voice Engine & Speaker */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Speaking voice</Text>
      <Text style={subtitleStyle}>
        Choose the voice you hear when the assistant reads a reply.
      </Text>
      <Pressable onPress={handleOpenVoicePicker} style={pickerBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={selectorTitleStyle}>
            {activeVoiceSummary}
          </Text>
          <Text numberOfLines={1} style={selectorSubStyle}>
            Choose an on-device neural voice or system voice
          </Text>
        </View>
        <View style={actionPillStyle}>
          <ChevronRightGlyph color={monochromeStrongInk} size={14} />
        </View>
      </Pressable>

      {/* Language & Audio Route */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Spoken Language</Text>
      <MonochromeSegmentedPills
        options={LANGUAGE_OPTIONS}
        selectedKey={assistantConfig.language}
        onSelect={handleSelectLanguage}
        isDark={isDark}
        accessibilityLabel="Spoken Language"
      />

      <View style={dividerStyle} />
      <Text style={titleStyle}>Audio output</Text>
      <MonochromeSegmentedPills
        options={ROUTE_OPTIONS}
        selectedKey={assistantConfig.speakerRoute}
        onSelect={handleSelectRoute}
        isDark={isDark}
        accessibilityLabel="Audio output"
      />

      {/* Keep Model Warm + Auto-Sleep */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Keep model loaded</Text>
          <Text style={subtitleStyle}>
            Start voice conversations faster by keeping the model in memory.
          </Text>
        </View>
        <Switch
          value={assistantConfig.keepModelWarm}
          onValueChange={handleToggleKeepWarm}
          thumbColor={assistantConfig.keepModelWarm ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      <View style={styles.subTrackLabelRow}>
        <Text style={miniLabelStyle}>
          Standby Auto-Sleep Timeout
        </Text>
      </View>
      <MonochromeSegmentedPills
        options={TIMEOUT_PILL_OPTIONS}
        selectedKey={assistantConfig.standbyTimeoutSec}
        onSelect={handleSelectTimeout}
        isDark={isDark}
        accessibilityLabel="Standby Auto-Sleep Timeout"
      />

      {/* Auto-Speak Replies in Standard Chat */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Read replies aloud</Text>
          <Text style={subtitleStyle}>
            Automatically read completed chat replies.
          </Text>
        </View>
        <Switch
          testID="assistant-auto-speak-switch"
          value={Boolean(liveTalk.autoSpeakChat)}
          onValueChange={handleToggleAutoSpeakChat}
          thumbColor={liveTalk.autoSpeakChat ? monochromeStrongInk : switchThumbOff}
          trackColor={switchTrackColor}
        />
      </View>

      {/* Online Tools in Background */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Background web search</Text>
          <Text style={subtitleStyle}>
            {assistantConfig.defaultSupportsFunctionCalling
              ? 'Allow web searches during hands-free conversations.'
              : 'Choose a tool-capable model above to use web search hands-free'}
          </Text>
        </View>
        <Switch
          value={assistantConfig.toolsEnabledInBackground && globalToolsEnabled}
          onValueChange={handleToggleToolsBg}
          disabled={!assistantConfig.defaultSupportsFunctionCalling}
          thumbColor={
            assistantConfig.toolsEnabledInBackground && globalToolsEnabled
              ? monochromeStrongInk
              : switchThumbOff
          }
          trackColor={switchTrackColor}
        />
      </View>

      {/* OS Integration Shortcuts */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Android shortcuts and settings</Text>
      <Text style={subtitleStyle}>
        Configure your default assistant shortcut, Quick Settings tile and battery settings.
      </Text>

      <Pressable onPress={handleOpenDefaultAssistant} style={shortcutBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text style={selectorTitleStyle}>
            Default digital assistant app
          </Text>
          <Text style={selectorSubStyle}>
            {systemStatus?.isDefaultAssistant
              ? `Active — opens when you long-press Power or Home`
              : `Set ${brand.name} as your default assistant`}
          </Text>
        </View>
        <View style={actionPillStyle}>
          <Text style={selectorChangeStyle}>
            {systemStatus?.isDefaultAssistant ? 'Active' : 'Configure'}
          </Text>
        </View>
      </Pressable>

      <Pressable onPress={handleRequestQuickTile} style={shortcutBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text style={selectorTitleStyle}>
            Quick Settings Tile
          </Text>
          <Text style={selectorSubStyle}>
            One-tap toggle from the Android notification shade
          </Text>
        </View>
        <View style={actionPillStyle}>
          <Text style={selectorChangeStyle}>Add Tile</Text>
        </View>
      </Pressable>

      <Pressable onPress={handleRequestBatteryOpt} style={shortcutBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text style={selectorTitleStyle}>
            Android battery settings
          </Text>
          <Text style={selectorSubStyle}>
            {systemStatus?.isIgnoringBatteryOptimizations
              ? 'Unrestricted — hands-free wake stays active reliably'
              : 'Review how Android manages background battery use'}
          </Text>
        </View>
        <View style={actionPillStyle}>
          <Text style={selectorChangeStyle}>
            {systemStatus?.isIgnoringBatteryOptimizations ? 'Done' : 'Open'}
          </Text>
        </View>
      </Pressable>

      {/* Model Picker Modal */}
      <Modal
        visible={isModelPickerOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={handleCloseModelPicker}>
        <View style={styles.modalBackdrop}>
          <Reanimated.View style={[pickerPanelStyle, modalDropAnimStyle]}>
            <LinearGradient
              colors={modalSheenColors}
              start={MODAL_SHEEN_START}
              end={MODAL_SHEEN_END}
              pointerEvents="none"
              style={styles.modalGlassSheen}
            />
            <View style={styles.modalHeader}>
              <Text style={modalTitleStyle}>
                Hands-free chat model
              </Text>
              <Pressable onPress={handleCloseModelPicker} style={modalCloseBtnStyle}>
                <CloseIcon size={14} color={monochromePrimaryText} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {downloadedModels.length === 0 ? (
                <Text style={emptyModalTextStyle}>
                  No downloaded chat models found. Download a model from Models first.
                </Text>
              ) : (
                downloadedModels.map(entry => (
                  <AssistantModelRow
                    key={entry.model.id}
                    entry={entry}
                    selected={assistantConfig.defaultModelId === entry.model.id}
                    onSelect={handleSelectModel}
                    rowStyle={pickerRowStyle}
                    selectedStyle={pickerRowSelectedStyle}
                    titleStyle={selectorTitleStyle}
                    subtitleStyle={selectorSubStyle}
                    badgeStyle={pickerBadgePillStyle}
                    badgeTextStyle={pickerActiveBadgeStyle}
                    strongInk={monochromeStrongInk}
                  />
                ))
              )}
            </ScrollView>
          </Reanimated.View>
        </View>
        <FrostedToastOverlay active={isModelPickerOpen} />
      </Modal>

      {/* Voice Picker Modal */}
      <Modal
        visible={isVoicePickerOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={handleCloseVoicePicker}>
        <View style={styles.modalBackdrop}>
          <Reanimated.View style={[pickerPanelStyle, modalDropAnimStyle]}>
            <LinearGradient
              colors={modalSheenColors}
              start={MODAL_SHEEN_START}
              end={MODAL_SHEEN_END}
              pointerEvents="none"
              style={styles.modalGlassSheen}
            />
            <View style={styles.modalHeader}>
              <Text style={modalTitleStyle}>
                Voices
              </Text>
              <Pressable onPress={handleCloseVoicePicker} style={modalCloseBtnStyle}>
                <CloseIcon size={14} color={monochromePrimaryText} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {voiceChoices.map(choice => (
                <AssistantVoiceRow
                  key={choice.key}
                  engine={choice.engine}
                  voiceId={choice.voiceId}
                  label={choice.label}
                  subtitle={choice.subtitle}
                  isDark={isDark}
                  downloaded={choice.downloaded}
                  downloading={choice.downloading}
                  percent={choice.percent}
                  selected={
                    choice.downloaded &&
                    assistantConfig.ttsEngine === choice.engine &&
                    (choice.engine === 'auto' ||
                      choice.engine === 'android_tts' ||
                      assistantConfig.voiceId === choice.voiceId)
                  }
                  onSelect={handleSelectVoiceChoice}
                  onDownload={handleDownloadVoiceChoice}
                  onCancelDownload={handleCancelVoiceDownload}
                  rowStyle={pickerRowStyle}
                  selectedStyle={pickerRowSelectedStyle}
                  titleStyle={selectorTitleStyle}
                  subtitleStyle={selectorSubStyle}
                  badgeStyle={pickerBadgePillStyle}
                  downloadPillStyle={pickerDownloadPillStyle}
                  cancelPillStyle={pickerCancelPillStyle}
                  cancelTextStyle={pickerCancelBadgeStyle}
                  strongInk={monochromeStrongInk}
                />
              ))}
            </ScrollView>
          </Reanimated.View>
        </View>
        <FrostedToastOverlay active={isVoicePickerOpen} />
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
  },
  embeddedContainer: {
    paddingTop: 2,
  },
  cardTitle: {
    fontSize: 15,
    fontWeight: '600',
    marginBottom: 3,
  },
  cardDescription: {
    fontSize: 12,
    lineHeight: 17,
    marginBottom: 8,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  toggleTextCol: {
    flex: 1,
  },
  titleWithBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 3,
  },
  statusBadge: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  warningBanner: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 10,
  },
  warningText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 14,
  },
  selectorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 10,
  },
  shortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    marginTop: 8,
    gap: 10,
  },
  pickerRowMain: {
    flex: 1,
    minWidth: 0,
  },
  selectorTitle: {
    fontSize: 13,
    fontWeight: '600',
  },
  selectorSub: {
    fontSize: 11,
    marginTop: 2,
  },
  selectorChangeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  actionPill: {
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 11,
    paddingVertical: 6,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  subTrackLabelRow: {
    marginTop: 12,
    marginBottom: 6,
  },
  miniLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalPanel: {
    width: '100%',
    maxHeight: '76%',
    borderRadius: 24,
    borderWidth: 1,
    padding: 16,
    overflow: 'hidden',
  },
  modalGlassSheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 110,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalCloseBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalList: {
    flexGrow: 0,
  },
  emptyModalText: {
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    paddingVertical: 24,
  },
  pickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    marginBottom: 8,
    gap: 10,
  },
  voicePickerCard: {
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 8,
  },
  voicePickerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  voiceWaveWrap: {
    width: '100%',
    paddingTop: 2,
  },
  pickerRowSelected: {
    borderWidth: 1.5,
  },
  pickerActionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 0,
  },
  pickerActionIconCircle: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  pickerActiveBadge: {
    fontSize: 11,
    fontWeight: '700',
  },
  pickerCancelBadge: {
    fontSize: 11.5,
    fontWeight: '600',
  },
});

export default AssistantSettingsSection;
