import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  AppState,
  Linking,
  Modal,
  PermissionsAndroid,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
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

interface OptionChipProps<T extends string | number> {
  value: T;
  label: string;
  selected: boolean;
  onSelect: (value: T) => void;
  chipBaseStyle: object;
  chipSelectedStyle: object;
  textBaseStyle: object;
  textSelectedStyle: object;
}

function OptionChipInner<T extends string | number>({
  value,
  label,
  selected,
  onSelect,
  chipBaseStyle,
  chipSelectedStyle,
  textBaseStyle,
  textSelectedStyle,
}: OptionChipProps<T>) {
  const handlePress = useCallback(() => {
    onSelect(value);
  }, [onSelect, value]);

  return (
    <Pressable
      onPress={handlePress}
      style={[chipBaseStyle, selected ? chipSelectedStyle : undefined]}>
      <Text
        numberOfLines={1}
        style={[textBaseStyle, selected ? textSelectedStyle : undefined]}>
        {label}
      </Text>
    </Pressable>
  );
}

const OptionChip = memo(OptionChipInner) as typeof OptionChipInner;

interface ModelRowProps {
  entry: SelectableModelEntry;
  selected: boolean;
  onSelect: (entry: SelectableModelEntry) => void;
  rowStyle: object;
  selectedStyle: object;
  titleStyle: object;
  subtitleStyle: object;
  badgeTextStyle: object;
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
    badgeTextStyle,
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
        {selected ? <Text style={badgeTextStyle}>ACTIVE</Text> : null}
      </Pressable>
    );
  },
);

interface VoiceChoiceRowProps {
  engine: LiveTtsEnginePref;
  voiceId: string;
  label: string;
  subtitle: string;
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
  badgeTextStyle: object;
  downloadTextStyle: object;
  cancelTextStyle: object;
}

const AssistantVoiceRow = memo(
  ({
    engine,
    voiceId,
    label,
    subtitle,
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
    badgeTextStyle,
    downloadTextStyle,
    cancelTextStyle,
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
        style={[rowStyle, selected ? selectedStyle : undefined]}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={titleStyle}>
            {label}
          </Text>
          <Text numberOfLines={1} style={subtitleStyle}>
            {downloading ? `Downloading neural voice... ${percent}%` : subtitle}
          </Text>
        </View>
        {downloading ? (
          <Text style={cancelTextStyle}>Cancel</Text>
        ) : !downloaded ? (
          <Text style={downloadTextStyle}>Download</Text>
        ) : selected ? (
          <Text style={badgeTextStyle}>SELECTED</Text>
        ) : null}
      </Pressable>
    );
  },
);

export const AssistantSettingsSection: React.FC = memo(() => {
  const dispatch = useDispatch();
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const isTablet = width >= 768;

  const liveTalk = useSelector((state: RootState) => state.liveTalk);
  const customModels = useSelector((state: RootState) => state.llm.customModels);
  const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
  const selectedModelId = useSelector((state: RootState) => state.llm.selectedModelId);
  const inferencePrefs = useSelector((state: RootState) => state.llm.inferencePrefs);

  const cfg = liveTalk.assistantConfig;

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
        ...cfg,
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
    [cfg, dispatch, globalToolsEnabled, inferencePrefs.contextCap, inferencePrefs.responseTone],
  );

  const ensurePermissions = useCallback(async (): Promise<boolean> => {
    if (Platform.OS !== 'android') return true;
    const micGranted = await PermissionsAndroid.check(
      PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
    );
    if (!micGranted) {
      const micResult = await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.RECORD_AUDIO,
      );
      if (micResult !== PermissionsAndroid.RESULTS.GRANTED) {
        if (micResult === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
          Alert.alert(
            'Microphone Permission Required',
            'Allow Microphone permission in Android Settings to use hands-free Assistant Mode.',
            [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Open Settings', onPress: () => Linking.openSettings() },
            ],
          );
        }
        return false;
      }
    }

    if (Number(Platform.Version) >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS,
      ).catch(() => {});
    }
    if (Number(Platform.Version) >= 31 && PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT) {
      await PermissionsAndroid.request(
        PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
      ).catch(() => {});
    }
    return true;
  }, []);

  const handleToggleEnabled = useCallback(
    async (nextEnabled: boolean) => {
      if (isTogglingStandby) return;
      if (!liveAudioService.isSupported()) return;

      if (nextEnabled) {
        if (systemStatus && !systemStatus.canStreamPipeStt) {
          Alert.alert(
            'Android 13+ Required',
            'Hands-free Wake Word listening requires Android 13 or newer with on-device speech recognition.',
          );
          return;
        }

        let modelPatch: Partial<AssistantConfigState> = {};
        if (!cfg.defaultModelPath) {
          const fallbackEntry =
            downloadedModels.find(e => e.model.id === selectedModelId) ||
            downloadedModels[0];
          if (!fallbackEntry) {
            Alert.alert(
              'No Chat Model Downloaded',
              'Download a conversational model from Home -> Models before enabling Assistant Mode.',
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
          Alert.alert(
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
      cfg.defaultModelPath,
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
      if (!val && !cfg.wakeHelloAssistant) {
        Alert.alert(
          'Wake Phrase Required',
          'Keep at least one wake phrase ("Hey Assistant" or "Hello Assistant") enabled.',
        );
        return;
      }
      await persistAssistantConfig({ wakeHeyAssistant: val });
    },
    [cfg.wakeHelloAssistant, persistAssistantConfig],
  );

  const handleToggleWakeHello = useCallback(
    async (val: boolean) => {
      if (!val && !cfg.wakeHeyAssistant) {
        Alert.alert(
          'Wake Phrase Required',
          'Keep at least one wake phrase ("Hey Assistant" or "Hello Assistant") enabled.',
        );
        return;
      }
      await persistAssistantConfig({ wakeHelloAssistant: val });
    },
    [cfg.wakeHeyAssistant, persistAssistantConfig],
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
      if (val && !globalToolsEnabled) {
        Alert.alert(
          'Enable Online Tools?',
          'Background web search requires enabling Online Tools (search queries and requested pages leave your device). Enable both now?',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Enable',
              onPress: () => {
                setToolsEnabled(true)
                  .then(() => {
                    setGlobalToolsEnabled(true);
                    return liveAudioService.setAssistantConfig({
                      ...cfg,
                      toolsEnabledInBackground: true,
                      defaultContextCap: inferencePrefs.contextCap,
                      spokenInstructions: liveAudioService.buildSpokenInstructions(
                        cfg.defaultSupportsFunctionCalling,
                        '',
                        { responseTone: inferencePrefs.responseTone },
                      ),
                    });
                  })
                  .then(() => {
                    dispatch(setAssistantConfigState({ toolsEnabledInBackground: true }));
                    return syncAssistantToolCatalog(Boolean(cfg.defaultSupportsFunctionCalling));
                  })
                  .catch(() => {
                    Alert.alert('Could Not Enable', 'Please try again.');
                  });
              },
            },
          ],
        );
        return;
      }
      await persistAssistantConfig({ toolsEnabledInBackground: val }, val);
    },
    [cfg, dispatch, globalToolsEnabled, inferencePrefs.contextCap, inferencePrefs.responseTone, persistAssistantConfig],
  );

  const handleSelectModel = useCallback(
    async (entry: SelectableModelEntry) => {
      setIsModelPickerOpen(false);
      const supported = entry.model.supportedBackends;
      const nextBackend =
        cfg.defaultBackend === 'AUTO' ||
        supported.includes(cfg.defaultBackend as BackendType)
          ? cfg.defaultBackend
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
    [cfg.defaultBackend, persistAssistantConfig],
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
        Alert.alert('Download Failed', err?.message || 'Could not download neural voice model.');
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
      Alert.alert('Tile Added', 'The "AOTG Voice" tile was added to your Quick Settings panel.');
    } else if (res === 'already_added') {
      Alert.alert('Already Added', '"AOTG Voice" is already in your Quick Settings tiles.');
    } else if (res === 'unsupported') {
      Alert.alert(
        'Quick Settings Tile',
        'Swipe down twice from your notification shade and tap Edit to drag "AOTG Voice" into your tiles.',
      );
    } else {
      Alert.alert(
        'Quick Tile Not Added',
        'You can still add "AOTG Voice" manually by tapping Edit in Android Quick Settings.',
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
    () => [styles.card, { backgroundColor: colors.card, borderColor: colors.border }],
    [colors.border, colors.card],
  );
  const titleStyle = useMemo(() => [styles.cardTitle, { color: colors.text }], [colors.text]);
  const subtitleStyle = useMemo(
    () => [styles.cardDescription, { color: colors.secondaryText }],
    [colors.secondaryText],
  );
  const trackStyle = useMemo(
    () => [
      styles.segmentTrack,
      { backgroundColor: colors.background, borderColor: colors.border },
    ],
    [colors.background, colors.border],
  );
  const chipBaseStyle = useMemo(
    () => [styles.chipBtn, { backgroundColor: colors.background, borderColor: colors.border }],
    [colors.background, colors.border],
  );
  const chipSelectedStyle = useMemo(
    () => [styles.chipBtnSelected, { backgroundColor: colors.card }],
    [colors.card],
  );
  const chipTextStyle = useMemo(
    () => [styles.chipText, { color: colors.secondaryText }],
    [colors.secondaryText],
  );
  const chipTextSelectedStyle = useMemo(
    () => [styles.chipTextSelected, { color: '#10B981' }],
    [],
  );
  const pickerBtnStyle = useMemo(
    () => [
      styles.selectorBtn,
      { backgroundColor: colors.background, borderColor: colors.border },
    ],
    [colors.background, colors.border],
  );
  const pickerPanelStyle = useMemo(
    () => [
      styles.modalPanel,
      {
        backgroundColor: colors.card,
        borderColor: colors.border,
        maxWidth: isTablet ? 560 : 460,
      },
    ],
    [colors.border, colors.card, isTablet],
  );
  const pickerRowStyle = useMemo(
    () => [
      styles.pickerRow,
      { backgroundColor: colors.background, borderColor: colors.border },
    ],
    [colors.background, colors.border],
  );
  const shortcutBtnStyle = useMemo(
    () => [
      styles.shortcutBtn,
      { backgroundColor: colors.background, borderColor: colors.border },
    ],
    [colors.background, colors.border],
  );
  const warningBannerStyle = useMemo(
    () => [styles.warningBanner, { backgroundColor: '#F59E0B1A', borderColor: '#F59E0B66' }],
    [],
  );
  const dividerStyle = useMemo(
    () => [styles.divider, { backgroundColor: colors.border }],
    [colors.border],
  );
  const selectorTitleStyle = useMemo(
    () => [styles.selectorTitle, { color: colors.text }],
    [colors.text],
  );
  const selectorSubStyle = useMemo(
    () => [styles.selectorSub, { color: colors.secondaryText }],
    [colors.secondaryText],
  );
  const modalTitleStyle = useMemo(
    () => [styles.modalTitle, { color: colors.text }],
    [colors.text],
  );
  const emptyModalTextStyle = useMemo(
    () => [styles.emptyModalText, { color: colors.secondaryText }],
    [colors.secondaryText],
  );
  const miniLabelStyle = useMemo(
    () => [styles.miniLabel, { color: colors.secondaryText }],
    [colors.secondaryText],
  );
  const statusOffBadgeStyle = useMemo(
    () => [styles.statusBadgeOff, { borderColor: colors.border }],
    [colors.border],
  );
  const switchTrackColor = useMemo(
    () => ({ false: colors.background, true: '#10B98140' }),
    [colors.background],
  );

  const backendChoices = useMemo<string[]>(() => {
    const supported = cfg.defaultSupportedBackends.length
      ? cfg.defaultSupportedBackends
      : ['GPU', 'CPU'];
    return ['AUTO', ...supported];
  }, [cfg.defaultSupportedBackends]);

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
        voiceId: cfg.voiceId || 'easton',
        label: 'Auto Smart Bilingual',
        subtitle: 'Picks best installed neural English/Hindi voice automatically',
        downloaded: true,
        downloading: false,
        percent: 0,
      },
      {
        key: 'android_tts',
        engine: 'android_tts',
        voiceId: 'default',
        label: 'Android Device TTS',
        subtitle: 'Built-in offline system voice (zero extra RAM)',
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
      const dlState = liveTalk.speechDownloads[model.id];
      const isModelDownloading =
        model.downloading || dlState?.status === 'downloading' || dlState?.status === 'extracting';
      const pct = dlState?.percent ?? model.percent;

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
    cfg.voiceId,
    liveTalk.availableVoices,
    liveTalk.phononDownload.percent,
    liveTalk.phononDownloading,
    liveTalk.phononExpectedBytes,
    liveTalk.phononInstalled,
    liveTalk.speechDownloads,
    liveTalk.ttsModels,
  ]);

  const activeVoiceSummary = useMemo(() => {
    if (cfg.ttsEngine === 'auto') return 'Auto Smart Bilingual';
    if (cfg.ttsEngine === 'android_tts') return 'Android Device TTS';
    if (cfg.ttsEngine === 'phonon_31m') return `Phonon-31M · ${cfg.voiceId}`;
    const spec = liveTalk.ttsModels.find(m => m.id === cfg.ttsEngine);
    const v = spec?.voices.find(item => item.id === cfg.voiceId);
    return `${spec?.label.split(' ')[0] || cfg.ttsEngine} · ${v?.label || cfg.voiceId}`;
  }, [cfg.ttsEngine, cfg.voiceId, liveTalk.ttsModels]);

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
    () => [styles.statusBadge, statusPillOn ? styles.statusBadgeOn : statusOffBadgeStyle],
    [statusOffBadgeStyle, statusPillOn],
  );
  const statusBadgeLabelStyle = useMemo(
    () => [styles.statusBadgeText, { color: statusPillOn ? '#10B981' : colors.secondaryText }],
    [colors.secondaryText, statusPillOn],
  );

  return (
    <View style={dynamicCardStyle}>
      {/* Master Enable Switch */}
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <View style={styles.titleWithBadgeRow}>
            <Text style={titleStyle}>Hands-Free Assistant Mode</Text>
            <View style={statusBadgeContainerStyle}>
              <Text style={statusBadgeLabelStyle}>
                {statusPillLabel}
              </Text>
            </View>
          </View>
          <Text style={subtitleStyle}>
            Keep background wake-word listening active ("Hey Assistant" / "Hello Assistant") even when AOTG is closed
          </Text>
        </View>
        <Switch
          value={cfg.enabled}
          onValueChange={handleToggleEnabled}
          disabled={isTogglingStandby || (systemStatus != null && !systemStatus.canStreamPipeStt)}
          thumbColor={cfg.enabled ? '#10B981' : colors.secondaryText}
          trackColor={switchTrackColor}
        />
      </View>

      {systemStatus && !systemStatus.canStreamPipeStt ? (
        <View style={warningBannerStyle}>
          <Text style={styles.warningText}>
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
          value={cfg.wakeHeyAssistant}
          onValueChange={handleToggleWakeHey}
          thumbColor={cfg.wakeHeyAssistant ? '#10B981' : colors.secondaryText}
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
          value={cfg.wakeHelloAssistant}
          onValueChange={handleToggleWakeHello}
          thumbColor={cfg.wakeHelloAssistant ? '#10B981' : colors.secondaryText}
          trackColor={switchTrackColor}
        />
      </View>

      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Wake Chime &amp; Haptic</Text>
          <Text style={subtitleStyle}>
            Play a gentle confirmation beep and vibration when the assistant wakes
          </Text>
        </View>
        <Switch
          value={cfg.wakeChimeEnabled}
          onValueChange={handleToggleChime}
          thumbColor={cfg.wakeChimeEnabled ? '#10B981' : colors.secondaryText}
          trackColor={switchTrackColor}
        />
      </View>

      {/* Default Assistant Model Picker */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Default Assistant Model</Text>
      <Text style={subtitleStyle}>
        Model automatically loaded on background wake or Quick Tile trigger (Device STT primary)
      </Text>
      <Pressable onPress={handleOpenModelPicker} style={pickerBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={selectorTitleStyle}>
            {cfg.defaultModelName || 'Select a downloaded chat model'}
          </Text>
          <Text numberOfLines={1} style={selectorSubStyle}>
            {cfg.defaultModelPath
              ? `Backend: ${cfg.defaultBackend}${cfg.defaultSupportsFunctionCalling ? ' · Supports Online Tools' : ''}`
              : 'Tap to choose an offline LLM'}
          </Text>
        </View>
        <Text style={styles.selectorChangeText}>Change</Text>
      </Pressable>

      {/* Default Assistant Compute Backend */}
      <View style={styles.subTrackLabelRow}>
        <Text style={miniLabelStyle}>
          Assistant Compute Backend
        </Text>
      </View>
      <View style={trackStyle}>
        {backendChoices.map(backend => (
          <OptionChip
            key={backend}
            value={backend}
            label={backend}
            selected={cfg.defaultBackend === backend}
            onSelect={handleSelectBackend}
            chipBaseStyle={chipBaseStyle}
            chipSelectedStyle={chipSelectedStyle}
            textBaseStyle={chipTextStyle}
            textSelectedStyle={chipTextSelectedStyle}
          />
        ))}
      </View>

      {/* Default Voice Engine & Speaker */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Default Voice &amp; Neural TTS</Text>
      <Text style={subtitleStyle}>
        Voice engine and persona used when replying aloud in Assistant Mode
      </Text>
      <Pressable onPress={handleOpenVoicePicker} style={pickerBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text numberOfLines={1} style={selectorTitleStyle}>
            {activeVoiceSummary}
          </Text>
          <Text numberOfLines={1} style={selectorSubStyle}>
            Tap to pick neural TTS model or Device TTS
          </Text>
        </View>
        <Text style={styles.selectorChangeText}>Change</Text>
      </Pressable>

      {/* Language & Audio Route */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>Spoken Language</Text>
      <View style={trackStyle}>
        {LANGUAGE_OPTIONS.map(opt => (
          <OptionChip
            key={opt.key}
            value={opt.key}
            label={opt.label}
            selected={cfg.language === opt.key}
            onSelect={handleSelectLanguage}
            chipBaseStyle={chipBaseStyle}
            chipSelectedStyle={chipSelectedStyle}
            textBaseStyle={chipTextStyle}
            textSelectedStyle={chipTextSelectedStyle}
          />
        ))}
      </View>

      <View style={dividerStyle} />
      <Text style={titleStyle}>Preferred Output Route</Text>
      <View style={trackStyle}>
        {ROUTE_OPTIONS.map(opt => (
          <OptionChip
            key={opt.key}
            value={opt.key}
            label={opt.label}
            selected={cfg.speakerRoute === opt.key}
            onSelect={handleSelectRoute}
            chipBaseStyle={chipBaseStyle}
            chipSelectedStyle={chipSelectedStyle}
            textBaseStyle={chipTextStyle}
            textSelectedStyle={chipTextSelectedStyle}
          />
        ))}
      </View>

      {/* Keep Model Warm + Auto-Sleep */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Keep Model Warm in RAM</Text>
          <Text style={subtitleStyle}>
            When OFF (recommended), the LLM loads on wake and unloads after sleep timeout to save 2–4 GB RAM
          </Text>
        </View>
        <Switch
          value={cfg.keepModelWarm}
          onValueChange={handleToggleKeepWarm}
          thumbColor={cfg.keepModelWarm ? '#10B981' : colors.secondaryText}
          trackColor={switchTrackColor}
        />
      </View>

      <View style={styles.subTrackLabelRow}>
        <Text style={miniLabelStyle}>
          Standby Auto-Sleep Timeout
        </Text>
      </View>
      <View style={trackStyle}>
        {TIMEOUT_OPTIONS.map(opt => (
          <OptionChip
            key={opt.label}
            value={opt.sec}
            label={opt.label}
            selected={cfg.standbyTimeoutSec === opt.sec}
            onSelect={handleSelectTimeout}
            chipBaseStyle={chipBaseStyle}
            chipSelectedStyle={chipSelectedStyle}
            textBaseStyle={chipTextStyle}
            textSelectedStyle={chipTextSelectedStyle}
          />
        ))}
      </View>

      {/* Online Tools in Background */}
      <View style={dividerStyle} />
      <View style={styles.toggleRow}>
        <View style={styles.toggleTextCol}>
          <Text style={titleStyle}>Web Search &amp; Tools in Background</Text>
          <Text style={subtitleStyle}>
            {cfg.defaultSupportsFunctionCalling
              ? 'Execute online web search silently when AOTG UI is closed'
              : 'Select a tool-capable assistant model (e.g. Qwen3 or Gemma 4) to enable'}
          </Text>
        </View>
        <Switch
          value={cfg.toolsEnabledInBackground && globalToolsEnabled}
          onValueChange={handleToggleToolsBg}
          disabled={!cfg.defaultSupportsFunctionCalling}
          thumbColor={
            cfg.toolsEnabledInBackground && globalToolsEnabled ? '#10B981' : colors.secondaryText
          }
          trackColor={switchTrackColor}
        />
      </View>

      {/* OS Integration Shortcuts */}
      <View style={dividerStyle} />
      <Text style={titleStyle}>System Integration &amp; Reliability</Text>
      <Text style={subtitleStyle}>
        Bind AOTG to your power/home assistant gesture, Quick Settings shade, and background exemptions
      </Text>

      <Pressable onPress={handleOpenDefaultAssistant} style={shortcutBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text style={selectorTitleStyle}>
            Default Digital Assistant App
          </Text>
          <Text style={selectorSubStyle}>
            {systemStatus?.isDefaultAssistant
              ? 'Active — AOTG launches on long-press Power/Home'
              : 'Tap to set AOTG as Android default assistant'}
          </Text>
        </View>
        <Text style={styles.selectorChangeText}>
          {systemStatus?.isDefaultAssistant ? 'Active' : 'Configure'}
        </Text>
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
        <Text style={styles.selectorChangeText}>Add Tile</Text>
      </Pressable>

      <Pressable onPress={handleRequestBatteryOpt} style={shortcutBtnStyle}>
        <View style={styles.pickerRowMain}>
          <Text style={selectorTitleStyle}>
            Battery Optimization Exemption
          </Text>
          <Text style={selectorSubStyle}>
            {systemStatus?.isIgnoringBatteryOptimizations
              ? 'Unrestricted — Android will not throttle wake listening'
              : 'Recommended so Android does not kill background wake service'}
          </Text>
        </View>
        <Text style={styles.selectorChangeText}>
          {systemStatus?.isIgnoringBatteryOptimizations ? 'Done' : 'Allow'}
        </Text>
      </Pressable>

      {/* Model Picker Modal */}
      <Modal
        visible={isModelPickerOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={handleCloseModelPicker}>
        <View style={styles.modalBackdrop}>
          <View style={pickerPanelStyle}>
            <View style={styles.modalHeader}>
              <Text style={modalTitleStyle}>
                Default Assistant Model
              </Text>
              <Pressable onPress={handleCloseModelPicker} style={styles.modalCloseBtn}>
                <CloseIcon size={16} color={colors.secondaryText} />
              </Pressable>
            </View>
            <ScrollView style={styles.modalList}>
              {downloadedModels.length === 0 ? (
                <Text style={emptyModalTextStyle}>
                  No downloaded chat models found. Download a model from Home -&gt; Model Selector first.
                </Text>
              ) : (
                downloadedModels.map(entry => (
                  <AssistantModelRow
                    key={entry.model.id}
                    entry={entry}
                    selected={cfg.defaultModelId === entry.model.id}
                    onSelect={handleSelectModel}
                    rowStyle={pickerRowStyle}
                    selectedStyle={styles.pickerRowSelected}
                    titleStyle={selectorTitleStyle}
                    subtitleStyle={selectorSubStyle}
                    badgeTextStyle={styles.pickerActiveBadge}
                  />
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Voice Picker Modal */}
      <Modal
        visible={isVoicePickerOpen}
        animationType="fade"
        transparent={true}
        onRequestClose={handleCloseVoicePicker}>
        <View style={styles.modalBackdrop}>
          <View style={pickerPanelStyle}>
            <View style={styles.modalHeader}>
              <Text style={modalTitleStyle}>
                Assistant Voice &amp; Engine
              </Text>
              <Pressable onPress={handleCloseVoicePicker} style={styles.modalCloseBtn}>
                <CloseIcon size={16} color={colors.secondaryText} />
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
                  downloaded={choice.downloaded}
                  downloading={choice.downloading}
                  percent={choice.percent}
                  selected={
                    choice.downloaded &&
                    cfg.ttsEngine === choice.engine &&
                    (choice.engine === 'auto' ||
                      choice.engine === 'android_tts' ||
                      cfg.voiceId === choice.voiceId)
                  }
                  onSelect={handleSelectVoiceChoice}
                  onDownload={handleDownloadVoiceChoice}
                  onCancelDownload={handleCancelVoiceDownload}
                  rowStyle={pickerRowStyle}
                  selectedStyle={styles.pickerRowSelected}
                  titleStyle={selectorTitleStyle}
                  subtitleStyle={selectorSubStyle}
                  badgeTextStyle={styles.pickerActiveBadge}
                  downloadTextStyle={styles.pickerDownloadBadge}
                  cancelTextStyle={styles.pickerCancelBadge}
                />
              ))}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 16,
    marginBottom: 14,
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
  statusBadgeOn: {
    backgroundColor: '#10B98120',
    borderColor: '#10B981',
  },
  statusBadgeOff: {
    borderWidth: 1,
  },
  statusBadgeText: {
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.5,
  },
  warningBanner: {
    borderRadius: 8,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 9,
    marginTop: 10,
  },
  warningText: {
    color: '#F59E0B',
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '500',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginVertical: 12,
  },
  selectorBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  shortcutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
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
    color: '#10B981',
    fontSize: 12,
    fontWeight: '700',
  },
  subTrackLabelRow: {
    marginTop: 10,
    marginBottom: 6,
  },
  miniLabel: {
    fontSize: 12,
    fontWeight: '600',
  },
  segmentTrack: {
    flexDirection: 'row',
    borderRadius: 8,
    borderWidth: 1,
    padding: 3,
    gap: 4,
  },
  chipBtn: {
    flex: 1,
    borderRadius: 6,
    borderWidth: 1,
    paddingVertical: 7,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipBtnSelected: {
    borderColor: '#10B981',
  },
  chipText: {
    fontSize: 11,
    fontWeight: '600',
  },
  chipTextSelected: {
    fontWeight: '700',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalPanel: {
    width: '100%',
    maxHeight: '72%',
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  modalCloseBtn: {
    padding: 6,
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
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 8,
    gap: 10,
  },
  pickerRowSelected: {
    borderColor: '#10B981',
    borderWidth: 1.5,
  },
  pickerActiveBadge: {
    color: '#10B981',
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  pickerDownloadBadge: {
    color: '#3B82F6',
    fontSize: 11,
    fontWeight: '700',
  },
  pickerCancelBadge: {
    color: '#EF4444',
    fontSize: 11,
    fontWeight: '700',
  },
});

export default AssistantSettingsSection;
