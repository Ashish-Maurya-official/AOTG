import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Linking,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { notifyAlert } from '../../services/appNotificationService';
import { PRIVACY_URL, serviceConfigured } from '../../services/responseReports';
import { useAppActive } from '../../hooks/useAppActive';
import { useCopiedState } from '../../hooks/useCopiedState';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { pickJsonTextFile, shareTextPayload } from '../../utils/documentTransfer';
import { formatBytes } from '../../utils/formatters';

import { useDispatch, useSelector } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import Reanimated from 'react-native-reanimated';
import AnimatedAccordion, {
    type AccordionHeaderRenderState,
} from '../../components/common/AnimatedAccordion';
import LiquidGlassSlider from '../../components/common/LiquidGlassSlider';
import TopGlassSheen from '../../components/common/TopGlassSheen';
import {
    DEFAULT_GLASS_INTENSITY,
    DEFAULT_GLASS_TRANSPARENCY,
    DEFAULT_THEME_PRESET,
    MAX_GLASS_INTENSITY,
    MAX_GLASS_TRANSPARENCY,
    MIN_GLASS_INTENSITY,
    MIN_GLASS_TRANSPARENCY,
    THEME_PRESET_LIST,
    type ThemePresetId,
    clampGlassIntensity,
    clampGlassTransparency,
} from '../../theme/presets';
import { useAppTheme } from '../../theme/useAppTheme';
import { RootState } from '../../store/store';
import {
    BackendType,
    ContextCap,
    IdleUnloadMinutes,
    ResponseTone,
    hydrateInferencePrefs,
    hydratePreferredBackend,
    loadPersistedInferencePrefs,
    loadPersistedPreferredBackend,
    resetInferencePrefs,
    setContextCap,
    setDocumentChunkSize,
    setIdleUnloadMinutes,
    setPreferredBackend,
    setResponseTone,
    setTemperature,
    setThermalGuard,
    setThinkingEnabled,
    setTopK,
    setTopP,
    setUnloadOnBackground,
    unloadModel,
} from '../../store/slices/llmSlice';
import {
    hydratePersonalization,
    importPersonalizationBundle,
} from '../../store/slices/personalizationSlice';
import {
    DEFAULT_PERSONALIZATION_STATE,
    loadPersonalizationState,
    parsePersonalizationImport,
    serializePersonalizationExport,
    type UserPersonalizationState,
} from '../../services/personalizationService';
import { formatPersonalizationContext } from '../../prompts/contextBuilders';
import liveAudioService from '../../services/liveAudioService';
import {
    ThemeMode,
    setAppLocale,
    setGlassIntensity,
    setGlassTransparency,
    setTheme,
    setThemePreset,
} from '../../store/slices/themeSlice';
import LLMService, { ThermalStatusInfo } from '../../services/llmService';
import {
    clearAllSessions,
    deleteSession,
    exportAllSessionsArchiveJson,
    importSessionsArchiveJson,
    loadSessionIndex,
    loadSessions,
    subscribeSessionChanges,
} from '../../services/chatStorageService';
import { BackArrowIcon } from '../../components/SharedIcons';
import { ChevronIcon, GlobeIcon, UserProfileIcon } from '../../components/icons/AppIcons';
import AudioWaveformIcon from '../../static/images/SVG/AudioWaveformIcon';
import CpuIcon from '../../static/images/SVG/CpuIcon';
import GpuIcon from '../../static/images/SVG/GpuIcon';
import NpuIcon from '../../static/images/SVG/NpuIcon';
import AutoIcon from '../../static/images/SVG/AutoIcon';
import CopyIcon from '../../static/images/SVG/CopyIcon';
import ReloadIcon from '../../static/images/SVG/ReloadIcon';
import DeleteIcon from '../../static/images/SVG/DeleteIcon';
import AgentToolSettings from '../../components/AgentToolSettings';
import AssistantSettingsSection from '../../components/AssistantSettingsSection';
import PersonalizationSettingsSection from '../../components/PersonalizationSettingsSection';
import DiagnosticsBenchmarkModal from '../../components/DiagnosticsBenchmarkModal';
import AboutModal from '../../components/AboutModal';
import ApiServerModal from '../../components/ApiServerModal';
import { APP_LOCALES, type AppLocale, getResponseToneLabel, useAppTranslation } from '../../i18n';
import MonochromeSegmentedPills from '../../components/MonochromeSegmentedPills';
import { areToolsAvailable, getToolsEnabled, subscribeToolsEnabled } from '../../agentCore/toolRuntime';

export type SettingsCategoryId =
    | 'appearance'
    | 'personalization'
    | 'generation'
    | 'engine'
    | 'voice'
    | 'agent'
    | 'storage';

export interface SettingsPageProps {
    onBack: () => void;
    initialCategory?: SettingsCategoryId;
    onReplayOnboarding?: () => void;
}

type CategoryId = SettingsCategoryId;

interface BackendOption {
    key: BackendType;
    label: string;
    description: string;
    badge: string;
}

const BACKENDS: BackendOption[] = [
    { key: 'AUTO', label: 'AUTO', description: 'NPU → GPU → CPU Fallback', badge: 'OPTIMIZED' },
    { key: 'NPU', label: 'NPU', description: 'Neural Engine Hardware', badge: 'NEURAL' },
    { key: 'GPU', label: 'GPU', description: 'OpenCL / Vulkan Acceleration', badge: 'FP16' },
    { key: 'CPU', label: 'CPU', description: 'Arm Neon 8-Core Engine', badge: 'FALLBACK' },
];

const THEME_OPTIONS: { key: ThemeMode; label: string }[] = [
    { key: 'system', label: 'System' },
    { key: 'dark', label: 'Dark' },
    { key: 'light', label: 'Light' },
];

const LANGUAGE_OPTIONS: { key: AppLocale; label: string }[] = APP_LOCALES.map(item => ({
    key: item.code,
    label: item.nativeLabel,
}));

const CONTEXT_CAPS: { key: ContextCap; label: string }[] = [
    { key: 2048, label: '2048' },
    { key: 4096, label: '4096' },
    { key: 8192, label: '8192' },
];

const CHUNK_OPTIONS: { key: number; label: string }[] = [
    { key: 256, label: '256 Tokens' },
    { key: 512, label: '512 Tokens' },
    { key: 1024, label: '1024 Tokens' },
];

const TEMP_OPTIONS = [
    { value: 0.2, label: '0.2 Exact' },
    { value: 0.5, label: '0.5 Balanced' },
    { value: 0.7, label: '0.7 Standard' },
    { value: 0.9, label: '0.9 Creative' },
];

const TOP_K_OPTIONS: Array<{ key: string; val: number | null; label: string }> = [
    { key: 'auto', val: null, label: 'Auto' },
    { key: '20', val: 20, label: '20' },
    { key: '40', val: 40, label: '40' },
    { key: '64', val: 64, label: '64' },
    { key: '100', val: 100, label: '100' },
];

const TOP_P_OPTIONS: Array<{ key: string; val: number | null; label: string }> = [
    { key: 'auto', val: null, label: 'Auto' },
    { key: '0.8', val: 0.8, label: '0.80' },
    { key: '0.9', val: 0.9, label: '0.90' },
    { key: '0.95', val: 0.95, label: '0.95' },
    { key: '1', val: 1.0, label: '1.00' },
];

const IDLE_UNLOAD_OPTIONS: { key: IdleUnloadMinutes; label: string }[] = [
    { key: 1, label: '1 min' },
    { key: 2, label: '2 min' },
    { key: 5, label: '5 min' },
    { key: 0, label: 'Off' },
];

const BOOLEAN_TOGGLE_OPTIONS: { key: 'on' | 'off'; label: string }[] = [
    { key: 'on', label: 'On' },
    { key: 'off', label: 'Off' },
];

const THERMAL_GUARD_OPTIONS: { key: 'on' | 'off'; label: string }[] = [
    { key: 'on', label: 'Auto' },
    { key: 'off', label: 'Off' },
];

const AMBIENT_START = { x: 0.5, y: 0 };
const AMBIENT_END = { x: 0.5, y: 1 };

const CategoryIcon = memo(({ id, color }: { id: CategoryId; color: string }) => {
    switch (id) {
        case 'appearance':
            return (
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                    <Circle cx={12} cy={12} r={8} stroke={color} strokeWidth={1.9} />
                    <Path d="M12 4a8 8 0 0 1 0 16V4z" fill={color} />
                </Svg>
            );
        case 'personalization':
            return <UserProfileIcon color={color} size={16} strokeWidth={1.8} />;
        case 'generation':
            return (
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                    <Path
                        d="M4 6h16M4 12h16M4 18h16"
                        stroke={color}
                        strokeWidth={1.8}
                        strokeLinecap="round"
                    />
                    <Circle cx={9} cy={6} r={2} fill={color} />
                    <Circle cx={15} cy={12} r={2} fill={color} />
                    <Circle cx={10} cy={18} r={2} fill={color} />
                </Svg>
            );
        case 'engine':
            return <CpuIcon color={color} size={16} />;
        case 'voice':
            return <AudioWaveformIcon color={color} size={16} />;
        case 'agent':
            return <GlobeIcon color={color} size={16} strokeWidth={1.7} />;
        case 'storage':
            return (
                <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                    <Rect x={4} y={5} width={16} height={5} rx={2} stroke={color} strokeWidth={1.8} />
                    <Rect x={4} y={14} width={16} height={5} rx={2} stroke={color} strokeWidth={1.8} />
                </Svg>
            );
    }
});

const GlassCategorySection = memo(
    ({
        id,
        title,
        summaryPill,
        defaultExpanded = false,
        cardStyle,
        cardExpandedStyle,
        iconBoxStyle,
        titleStyle,
        pillStyle,
        pillTextStyle,
        dividerColor,
        activeIconColor,
        mutedIconColor,
        children,
    }: {
        id: CategoryId;
        title: string;
        summaryPill: string;
        defaultExpanded?: boolean;
        cardStyle: object;
        cardExpandedStyle: object;
        iconBoxStyle: object;
        titleStyle: object;
        pillStyle: object;
        pillTextStyle: object;
        dividerColor: string;
        activeIconColor: string;
        mutedIconColor: string;
        children: React.ReactNode;
    }) => {
        const renderHeader = useCallback(
            ({ expanded, chevronAnimStyle, badgeFadeStyle }: AccordionHeaderRenderState) => {
                const iconColor = expanded ? activeIconColor : mutedIconColor;
                return (
                    <>
                        <View style={styles.accordionHeaderLeft}>
                            <View style={[styles.categoryIconBox, iconBoxStyle]}>
                                <CategoryIcon id={id} color={iconColor} />
                            </View>
                            <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={[styles.categoryTitle, titleStyle]}>
                                {title}
                            </Text>
                        </View>

                        <View style={styles.accordionHeaderRight}>
                            <Reanimated.View
                                pointerEvents="none"
                                style={[styles.summaryBadge, pillStyle, badgeFadeStyle]}>
                                <Text numberOfLines={1} style={[styles.summaryBadgeText, pillTextStyle]}>
                                    {summaryPill}
                                </Text>
                            </Reanimated.View>
                            <Reanimated.View style={chevronAnimStyle}>
                                <ChevronIcon color={iconColor} size={18} direction="down" />
                            </Reanimated.View>
                        </View>
                    </>
                );
            },
            [activeIconColor, iconBoxStyle, id, mutedIconColor, pillStyle, pillTextStyle, summaryPill, title, titleStyle],
        );

        return (
            <AnimatedAccordion
                testID={`settings-category-${id}`}
                bodyTestID={`settings-category-body-${id}`}
                defaultExpanded={defaultExpanded}
                accessibilityLabel={`${title}, ${summaryPill}`}
                containerStyle={[styles.glassCard, cardStyle]}
                expandedContainerStyle={cardExpandedStyle}
                triggerStyle={styles.accordionTrigger}
                triggerPressedStyle={styles.accordionTriggerPressed}
                dividerColor={dividerColor}
                dividerStyle={styles.accordionDivider}
                bodyStyle={styles.accordionBody}
                renderHeader={renderHeader}>
                {children}
            </AnimatedAccordion>
        );
    },
);

interface BackendTileCardProps {
    item: BackendOption;
    selected: boolean;
    isTablet: boolean;
    isDark: boolean;
    onSelect: (backend: BackendType) => void;
    tileBaseStyle: object;
    tileSelectedStyle: object;
    badgeBaseStyle: object;
    badgeSelectedStyle: object;
    titleStyle: object;
    selectedTitleStyle: object;
    descStyle: object;
    selectedDescStyle: object;
    badgeTextStyle: object;
    selectedBadgeTextStyle: object;
}

const BackendTileCard = memo(
    ({
        item,
        selected,
        isTablet,
        isDark,
        onSelect,
        tileBaseStyle,
        tileSelectedStyle,
        badgeBaseStyle,
        badgeSelectedStyle,
        titleStyle,
        selectedTitleStyle,
        descStyle,
        selectedDescStyle,
        badgeTextStyle,
        selectedBadgeTextStyle,
    }: BackendTileCardProps) => {
        const handlePress = useCallback(() => {
            onSelect(item.key);
        }, [item.key, onSelect]);

        const getTileStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.backendTile,
                isTablet ? styles.backendTileTablet : null,
                tileBaseStyle,
                selected ? tileSelectedStyle : null,
                pressed ? styles.pressScale : null,
            ],
            [isTablet, selected, tileBaseStyle, tileSelectedStyle],
        );

        const iconColor = selected
            ? isDark
                ? '#090A0D'
                : '#FFFFFF'
            : isDark
            ? '#A1A1AA'
            : '#52525B';

        return (
            <Pressable
                onPress={handlePress}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Backend ${item.label}`}
                style={getTileStyle}>
                <View style={styles.backendTopRow}>
                    {item.key === 'AUTO' ? (
                        <AutoIcon color={iconColor} size={19} />
                    ) : item.key === 'NPU' ? (
                        <NpuIcon color={iconColor} size={19} />
                    ) : item.key === 'GPU' ? (
                        <GpuIcon color={iconColor} size={19} />
                    ) : (
                        <CpuIcon color={iconColor} size={19} />
                    )}
                    <View
                        style={[
                            styles.backendBadge,
                            selected ? badgeSelectedStyle : badgeBaseStyle,
                        ]}>
                        <Text
                            style={[
                                styles.backendBadgeText,
                                selected ? selectedBadgeTextStyle : badgeTextStyle,
                            ]}>
                            {item.badge}
                        </Text>
                    </View>
                </View>
                <Text style={[styles.backendName, selected ? selectedTitleStyle : titleStyle]}>
                    {item.label}
                </Text>
                <Text
                    numberOfLines={2}
                    style={[styles.backendDesc, selected ? selectedDescStyle : descStyle]}>
                    {item.description}
                </Text>
            </Pressable>
        );
    },
);

interface TemperatureChipProps {
    value: number;
    label: string;
    selected: boolean;
    onSelect: (val: number) => void;
    chipBaseStyle: object;
    chipSelectedStyle: object;
    textStyle: object;
    selectedTextStyle: object;
}

const TemperatureChip = memo(
    ({
        value,
        label,
        selected,
        onSelect,
        chipBaseStyle,
        chipSelectedStyle,
        textStyle,
        selectedTextStyle,
    }: TemperatureChipProps) => {
        const handlePress = useCallback(() => {
            onSelect(value);
        }, [onSelect, value]);

        const getStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.tempChip,
                chipBaseStyle,
                selected ? chipSelectedStyle : null,
                pressed ? styles.pressScale : null,
            ],
            [chipBaseStyle, chipSelectedStyle, selected],
        );

        return (
            <Pressable
                onPress={handlePress}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`Temperature ${label}`}
                style={getStyle}>
                <Text style={[styles.tempChipText, selected ? selectedTextStyle : textStyle]}>
                    {label}
                </Text>
            </Pressable>
        );
    },
);

const SettingsPage: React.FC<SettingsPageProps> = ({
    onBack,
    initialCategory,
    onReplayOnboarding,
}) => {
    const theme = useAppTheme();
    const isDark = theme.isDark;
    const insets = useSafeAreaInsets();
    const { isTablet } = useResponsiveLayout();
    const dispatch = useDispatch();

    const currentThemeMode = useSelector((state: RootState) => state.theme.themeMode);
    const currentThemePreset: ThemePresetId = useSelector(
        (state: RootState) => state.theme?.themePreset ?? DEFAULT_THEME_PRESET,
    );
    const currentGlassIntensity = useSelector(
        (state: RootState) => state.theme?.glassIntensity ?? DEFAULT_GLASS_INTENSITY,
    );
    const currentGlassTransparency = useSelector(
        (state: RootState) => state.theme?.glassTransparency ?? DEFAULT_GLASS_TRANSPARENCY,
    );
    const currentLocale: AppLocale = useSelector((state: RootState) => state.theme?.locale ?? 'en');
    const { t } = useAppTranslation();
    const toneOptions = useMemo<{ key: ResponseTone; label: string }[]>(
        () => [
            { key: 'concise', label: getResponseToneLabel('concise', currentLocale) },
            { key: 'balanced', label: getResponseToneLabel('balanced', currentLocale) },
            { key: 'detailed', label: getResponseToneLabel('detailed', currentLocale) },
        ],
        [currentLocale],
    );
    const preferredBackend = useSelector((state: RootState) => state.llm.preferredBackend);
    const loadedModelId = useSelector((state: RootState) => state.llm.loadedModelId);
    const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
    const inferencePrefs = useSelector((state: RootState) => state.llm.inferencePrefs);
    const liveTalk = useSelector((state: RootState) => state.liveTalk);
    const personalization =
        useSelector((state: RootState) => state.personalization) ?? DEFAULT_PERSONALIZATION_STATE;

    const selectedContextCap = inferencePrefs.contextCap;
    const temperature = inferencePrefs.temperature;
    const thinkingEnabled = Boolean(inferencePrefs.thinkingEnabled);
    const topK = inferencePrefs.topK ?? null;
    const topP = inferencePrefs.topP ?? null;
    const documentChunkSize = inferencePrefs.documentChunkSize;
    const responseTone = inferencePrefs.responseTone;
    const idleUnloadMinutes = inferencePrefs.idleUnloadMinutes ?? 2;
    const unloadOnBackground = inferencePrefs.unloadOnBackground ?? true;
    const thermalGuard = inferencePrefs.thermalGuard ?? true;

    const [toolsEnabledState, setToolsEnabledState] = useState(false);
    const [modelsDirectory, setModelsDirectory] = useState('');
    const [modelsDirState, setModelsDirState] = useState<'loading' | 'ready' | 'unavailable'>('loading');
    const { copied: copiedPath, copy: copyPathWithFeedback } = useCopiedState();
    const [savedChatCount, setSavedChatCount] = useState(0);
    const [cacheSizeBytes, setCacheSizeBytes] = useState(0);
    const [isClearingCache, setIsClearingCache] = useState(false);
    const [isUnloadingNow, setIsUnloadingNow] = useState(false);
    const [diagModalState, setDiagModalState] = useState<{
        visible: boolean;
        tab: 'benchmarks' | 'diagnostics';
    }>({ visible: false, tab: 'benchmarks' });
    const [aboutModalVisible, setAboutModalVisible] = useState(false);
    const [apiModalState, setApiModalState] = useState<{
        visible: boolean;
        tab: 'remote' | 'local';
    }>({ visible: false, tab: 'remote' });
    const [thermalStatus, setThermalStatus] = useState<ThermalStatusInfo>({
        status: 0,
        label: 'Cool',
        headroom: -1,
        isThrottling: false,
        isSevere: false,
    });
    const isMountedRef = useRef(true);

    const syncAssistantInstructions = useCallback(
        async (nextTone: ResponseTone, nextPersonalization: UserPersonalizationState) => {
            try {
                if (typeof liveAudioService?.isSupported !== 'function' || !liveAudioService.isSupported()) {
                    return;
                }
                const assistantConfig = await liveAudioService.getAssistantConfig();
                if (!assistantConfig) return;
                const toolsAllowed = Boolean(
                    assistantConfig.toolsEnabledInBackground && assistantConfig.defaultSupportsFunctionCalling,
                );
                const personalizationContext = formatPersonalizationContext(nextPersonalization, 280);
                await liveAudioService.setAssistantConfig({
                    ...assistantConfig,
                    spokenInstructions: liveAudioService.buildSpokenInstructions(toolsAllowed, '', {
                        responseTone: nextTone,
                        ...(personalizationContext ? { personalizationSummary: personalizationContext } : {}),
                    }),
                });
            } catch {
                // Non-fatal assistant config sync
            }
        },
        [],
    );

    useEffect(() => {
        let cancelled = false;

        loadPersistedInferencePrefs().then(prefs => {
            if (!cancelled) {
                dispatch(hydrateInferencePrefs(prefs));
            }
        });
        loadPersistedPreferredBackend().then(backend => {
            if (!cancelled) {
                dispatch(hydratePreferredBackend(backend));
            }
        });
        loadPersonalizationState().then(persState => {
            if (!cancelled) {
                dispatch(hydratePersonalization(persState));
            }
        });

        const refreshSessionCount = () => {
            const loader = typeof loadSessionIndex === 'function' ? loadSessionIndex : loadSessions;
            loader()
                .then(list => {
                    if (!cancelled) setSavedChatCount(list.length);
                })
                .catch(() => {});
        };
        refreshSessionCount();
        const unsubSessions =
            typeof subscribeSessionChanges === 'function'
                ? subscribeSessionChanges(refreshSessionCount)
                : () => {};

        LLMService.getModelsDirectory()
            .then(dir => {
                if (cancelled) return;
                const cleanDir = typeof dir === 'string' ? dir.trim() : '';
                if (cleanDir) {
                    setModelsDirectory(cleanDir);
                    setModelsDirState('ready');
                } else {
                    setModelsDirectory('');
                    setModelsDirState('unavailable');
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setModelsDirectory('');
                    setModelsDirState('unavailable');
                }
            });

        if (areToolsAvailable) {
            getToolsEnabled()
                .then(val => {
                    if (!cancelled) setToolsEnabledState(val);
                })
                .catch(() => {});
        }
        const unsubTools = areToolsAvailable
            ? subscribeToolsEnabled(setToolsEnabledState)
            : () => {};

        const refreshCacheSize = () => {
            if (typeof LLMService.getCacheSizeBytes !== 'function') return;
            LLMService.getCacheSizeBytes()
                .then(bytes => {
                    if (!cancelled && typeof bytes === 'number' && Number.isFinite(bytes)) {
                        setCacheSizeBytes(bytes);
                    }
                })
                .catch(() => {});
        };
        refreshCacheSize();

        const refreshThermal = () => {
            if (typeof LLMService.getThermalStatus !== 'function') return;
            LLMService.getThermalStatus()
                .then(info => {
                    if (!cancelled && info) setThermalStatus(info);
                })
                .catch(() => {});
        };
        refreshThermal();

        const unsubThermal =
            typeof LLMService.onThermalStateChanged === 'function'
                ? LLMService.onThermalStateChanged(ev => {
                      if (!cancelled) {
                          setThermalStatus({
                              status: ev.status,
                              label: ev.label,
                              headroom: ev.headroom,
                              isThrottling: ev.isThrottling,
                              isSevere: ev.isSevere,
                          });
                      }
                  })
                : () => {};

        isMountedRef.current = true;
        return () => {
            cancelled = true;
            isMountedRef.current = false;
            unsubTools();
            unsubSessions();
            unsubThermal();
        };
    }, [dispatch]);

    useAppActive((isActive) => {
        if (!isActive || !isMountedRef.current) return;
        if (typeof LLMService.getCacheSizeBytes === 'function') {
            LLMService.getCacheSizeBytes()
                .then(bytes => {
                    if (isMountedRef.current && typeof bytes === 'number' && Number.isFinite(bytes)) {
                        setCacheSizeBytes(bytes);
                    }
                })
                .catch(() => {});
        }
        if (typeof LLMService.getThermalStatus === 'function') {
            LLMService.getThermalStatus()
                .then(info => {
                    if (isMountedRef.current && info) setThermalStatus(info);
                })
                .catch(() => {});
        }
    });

    const formattedCacheSize = useMemo(
        () => formatBytes(cacheSizeBytes, { zeroLabel: '0.0 MB' }),
        [cacheSizeBytes],
    );
    const { totalDownloadedSizeGB, downloadedModelCount } = useMemo(() => {
        let totalBytes = 0;
        let count = 0;
        Object.values(modelStatuses).forEach(status => {
            if (status.status === 'downloaded' || status.status === 'loaded') {
                totalBytes += status.totalBytes || 0;
                count += 1;
            }
        });
        const gbLabel =
            totalBytes === 0 ? '0.00 GB' : `${(totalBytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
        return { totalDownloadedSizeGB: gbLabel, downloadedModelCount: count };
    }, [modelStatuses]);

    const handleClearCache = useCallback(() => {
        if (isClearingCache) return;
        notifyAlert(
            'Clear App Cache',
            'Clear temporary media drafts, inactive model weight caches, and scratch files? Downloaded models and saved chat attachments will not be removed.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Clear Cache',
                    style: 'destructive',
                    onPress: async () => {
                        setIsClearingCache(true);
                        try {
                            const remaining = await LLMService.clearAppCache();
                            if (typeof remaining === 'number' && Number.isFinite(remaining)) {
                                setCacheSizeBytes(remaining);
                            } else if (typeof LLMService.getCacheSizeBytes === 'function') {
                                setCacheSizeBytes(await LLMService.getCacheSizeBytes());
                            }
                            notifyAlert('Cache cleared', 'Temporary app cache cleared.');
                        } catch (err: any) {
                            notifyAlert('Couldn’t clear cache', err?.message || 'Try clearing cache again.');
                        } finally {
                            setIsClearingCache(false);
                        }
                    },
                },
            ],
        );
    }, [isClearingCache]);

    const handleSelectTheme = useCallback(
        (selectedTheme: ThemeMode) => {
            dispatch(setTheme(selectedTheme));
        },
        [dispatch],
    );

    const handleSelectThemePreset = useCallback(
        (presetId: ThemePresetId) => {
            dispatch(setThemePreset(presetId));
        },
        [dispatch],
    );

    const handleSelectGlassIntensity = useCallback(
        (intensity: number) => {
            dispatch(setGlassIntensity(clampGlassIntensity(intensity)));
        },
        [dispatch],
    );

    const handleSelectGlassTransparency = useCallback(
        (transparency: number) => {
            dispatch(setGlassTransparency(clampGlassTransparency(transparency)));
        },
        [dispatch],
    );

    const handleSelectLocale = useCallback(
        (selectedLocale: AppLocale) => {
            dispatch(setAppLocale(selectedLocale));
        },
        [dispatch],
    );

    const handleSelectBackend = useCallback(
        (backend: BackendType) => {
            dispatch(setPreferredBackend(backend));
        },
        [dispatch],
    );

    const handleSelectContextCap = useCallback(
        (cap: ContextCap) => {
            dispatch(setContextCap(cap));
        },
        [dispatch],
    );

    const handleSelectTemp = useCallback(
        (tempVal: number) => {
            dispatch(setTemperature(tempVal));
        },
        [dispatch],
    );

    const handleStepTemp = useCallback(
        (delta: number) => {
            dispatch(setTemperature(Math.round((temperature + delta) * 100) / 100));
        },
        [dispatch, temperature],
    );

    const handleSelectTopK = useCallback(
        (val: number | null) => {
            dispatch(setTopK(val));
        },
        [dispatch],
    );

    const handleSelectTopP = useCallback(
        (val: number | null) => {
            dispatch(setTopP(val));
        },
        [dispatch],
    );

    const handleSelectTone = useCallback(
        (tone: ResponseTone) => {
            dispatch(setResponseTone(tone));
            syncAssistantInstructions(tone, personalization);
        },
        [dispatch, personalization, syncAssistantInstructions],
    );

    const handleToggleThinking = useCallback(
        (nextEnabled: boolean) => {
            dispatch(setThinkingEnabled(nextEnabled));
        },
        [dispatch],
    );

    const handleResetLiveContext = useCallback(async () => {
        const ok =
            typeof LLMService.resetConversation === 'function'
                ? await LLMService.resetConversation().catch(() => false)
                : false;
        if (ok) {
            notifyAlert(
                'Model session reset',
                'Model session reset. Your messages are still here.',
                undefined,
                { tone: 'success', presentation: 'toast' },
            );
        } else {
            notifyAlert(
                'Couldn’t reset the model session',
                'Check that a model is loaded and try again.',
                undefined,
                { tone: 'error', presentation: 'toast' },
            );
        }
    }, []);

    const handleSelectChunkSize = useCallback(
        (chunkTokens: number) => {
            dispatch(setDocumentChunkSize(chunkTokens));
        },
        [dispatch],
    );

    const handleSelectIdleUnload = useCallback(
        (minutes: IdleUnloadMinutes) => {
            dispatch(setIdleUnloadMinutes(minutes));
            if (typeof LLMService.setLifecycleConfig === 'function') {
                LLMService.setLifecycleConfig(minutes, unloadOnBackground, thermalGuard).catch(() => {});
            }
        },
        [dispatch, thermalGuard, unloadOnBackground],
    );

    const handleSelectBackgroundUnload = useCallback(
        (choice: 'on' | 'off') => {
            const nextVal = choice === 'on';
            dispatch(setUnloadOnBackground(nextVal));
            if (typeof LLMService.setLifecycleConfig === 'function') {
                LLMService.setLifecycleConfig(idleUnloadMinutes, nextVal, thermalGuard).catch(() => {});
            }
        },
        [dispatch, idleUnloadMinutes, thermalGuard],
    );

    const handleSelectThermalGuard = useCallback(
        (choice: 'on' | 'off') => {
            const nextVal = choice === 'on';
            dispatch(setThermalGuard(nextVal));
            if (typeof LLMService.setLifecycleConfig === 'function') {
                LLMService.setLifecycleConfig(idleUnloadMinutes, unloadOnBackground, nextVal).catch(() => {});
            }
        },
        [dispatch, idleUnloadMinutes, unloadOnBackground],
    );

    const handleUnloadModelNow = useCallback(async () => {
        if (isUnloadingNow) return;
        setIsUnloadingNow(true);
        try {
            await LLMService.unloadModel();
            dispatch(unloadModel());
        } finally {
            setIsUnloadingNow(false);
        }
    }, [dispatch, isUnloadingNow]);

    const handleCopyPath = useCallback(() => {
        if (modelsDirState !== 'ready' || !modelsDirectory) return;
        copyPathWithFeedback(modelsDirectory);
    }, [copyPathWithFeedback, modelsDirState, modelsDirectory]);

    const handlePurgeChats = useCallback(() => {
        notifyAlert(
            'Delete all saved chats?',
            'This removes saved chats from this device. Your memories and custom instructions will stay.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete all chats',
                    style: 'destructive',
                    onPress: async () => {
                        if (typeof clearAllSessions === 'function') {
                            await clearAllSessions();
                        } else {
                            const sessions = await loadSessions();
                            for (const s of sessions) {
                                await deleteSession(s.id);
                            }
                        }
                        setSavedChatCount(0);
                        if (typeof LLMService.getCacheSizeBytes === 'function') {
                            LLMService.getCacheSizeBytes()
                                .then(bytes => {
                                    if (typeof bytes === 'number' && Number.isFinite(bytes)) {
                                        setCacheSizeBytes(bytes);
                                    }
                                })
                                .catch(() => {});
                        }
                        notifyAlert('Saved chats deleted', 'Saved chats have been removed from this device.');
                    },
                },
            ],
        );
    }, []);

    const handleResetDefaults = useCallback(() => {
        notifyAlert(
            'Reset Settings to Default',
            'Restore default hardware accelerator, theme mode, and inference settings?',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Reset Defaults',
                    style: 'destructive',
                    onPress: () => {
                        dispatch(setTheme('system'));
                        dispatch(setThemePreset(DEFAULT_THEME_PRESET));
                        dispatch(setGlassIntensity(DEFAULT_GLASS_INTENSITY));
                        dispatch(setGlassTransparency(DEFAULT_GLASS_TRANSPARENCY));
                        dispatch(setPreferredBackend('AUTO'));
                        dispatch(resetInferencePrefs());
                        if (typeof LLMService.setLifecycleConfig === 'function') {
                            LLMService.setLifecycleConfig(2, true, true).catch(() => {});
                        }
                        syncAssistantInstructions('concise', personalization);
                    },
                },
            ],
        );
    }, [dispatch, personalization, syncAssistantInstructions]);

    const handleExportBackupJson = useCallback(async () => {
        if (typeof exportAllSessionsArchiveJson !== 'function') {
            notifyAlert('Unavailable', 'Backup export is unavailable in this environment.');
            return;
        }
        try {
            const payload = await exportAllSessionsArchiveJson();
            await shareTextPayload('Chat backup (JSON)', payload);
        } catch (err: any) {
            notifyAlert('Backup Export Failed', err?.message || 'Could not export backup JSON.');
        }
    }, []);

    const handleImportBackupJson = useCallback(async () => {
        if (typeof importSessionsArchiveJson !== 'function') {
            notifyAlert('Unavailable', 'Backup import is unavailable in this environment.');
            return;
        }
        try {
            const picked = await pickJsonTextFile();
            if (picked.canceled) return;
            const chatImportResult = await importSessionsArchiveJson(picked.text);
            const updatedIndex = await loadSessionIndex();
            setSavedChatCount(updatedIndex.length);
            notifyAlert(
                'Backup Imported',
                `Restored ${chatImportResult.importedCount} conversation${chatImportResult.importedCount === 1 ? '' : 's'}${chatImportResult.skippedCount > 0 ? ` (${chatImportResult.skippedCount} skipped)` : ''}.`,
            );
        } catch (err: any) {
            notifyAlert(
                'Couldn’t import chats',
                err?.message || 'This file doesn’t contain a list of chats. Choose a chat backup and try again.',
            );
        }
    }, []);

    const handleExportPersonalizationJson = useCallback(async () => {
        try {
            const bundle = serializePersonalizationExport(personalization);
            await shareTextPayload('Personalization backup (JSON)', JSON.stringify(bundle, null, 2));
        } catch (err: any) {
            notifyAlert('Export Failed', err?.message || 'Could not export personalization backup.');
        }
    }, [personalization]);

    const handleImportPersonalizationJson = useCallback(async () => {
        try {
            const picked = await pickJsonTextFile();
            if (picked.canceled) return;
            const parsed = parsePersonalizationImport(picked.text);
            if (!parsed) {
                notifyAlert(
                    'Couldn’t import personalization data',
                    'Choose a personalization backup in JSON format.',
                );
                return;
            }
            dispatch(importPersonalizationBundle({ bundle: parsed, mode: 'merge' }));
            notifyAlert(
                'Personalization imported',
                `Imported ${parsed.memories.length} memor${parsed.memories.length === 1 ? 'y' : 'ies'}.`,
            );
        } catch {
            notifyAlert(
                'Couldn’t import personalization data',
                'Choose a personalization backup in JSON format.',
            );
        }
    }, [dispatch]);

    const ambientColors = useMemo(
        () => [...theme.colors.ambientTop],
        [theme.colors.ambientTop],
    );

    const monochromeTheme = useMemo(() => {
        const c = theme.colors;
        return {
            rootBg: {
                backgroundColor: c.canvas,
                paddingTop: Math.max(insets.top + 8, 16),
            },
            scrollContentPad: {
                paddingBottom: Math.max(insets.bottom + 36, 44),
            },
            contentWidthShell: {
                maxWidth: isTablet ? 720 : 540,
            },
            headerGlassBar: {
                backgroundColor: c.headerGlass,
                borderColor: c.borderStrong,
                elevation: theme.glassTransparency > 1.2 ? 0 : 4,
            },
            headerIconCircle: {
                backgroundColor: c.surfaceSubtle,
                borderColor: c.border,
            },
            cardBase: {
                backgroundColor: c.card,
                borderColor: c.border,
            },
            cardExpanded: {
                backgroundColor: c.surfaceActive,
                borderColor: c.borderStrong,
            },
            subSurfaceBox: {
                backgroundColor: c.surfaceSubtle,
                borderColor: c.border,
            },
            pillIdle: {
                backgroundColor: c.surfaceSubtle,
                borderColor: c.border,
            },
            pillInvertedBadge: {
                backgroundColor: c.solidBadgeBg,
                borderColor: c.solidBadgeBorder,
            },
            pillActive: {
                backgroundColor: c.solidBg,
                borderColor: c.solidBg,
            },
            dividerLine: {
                backgroundColor: c.divider,
            },
            primaryText: {
                color: c.text,
            },
            secondaryText: {
                color: c.secondaryText,
            },
            invertedPrimaryText: {
                color: c.solidInk,
            },
            invertedSecondaryText: {
                color: c.solidMutedInk,
            },
            destructiveOutlineBtn: {
                backgroundColor: c.surfaceSubtle,
                borderColor: c.destructiveBorder,
            },
            invertedDotBg: {
                backgroundColor: c.solidInk,
            },
            activeDotBg: {
                backgroundColor: c.text,
            },
            inactiveDotBg: {
                backgroundColor: c.secondaryText,
            },
        };
    }, [insets.bottom, insets.top, isTablet, theme.colors, theme.glassTransparency]);

    const voiceSummaryPill = useMemo(() => {
        switch (liveTalk.assistantModeStatus) {
            case 'ACTIVE_CONVERSATION':
                return 'ACTIVE';
            case 'LOADING_MODEL':
                return 'LOADING';
            case 'WAKE_LISTENING':
                return liveTalk.standbyPaused ? 'PAUSED' : 'STANDBY';
            default:
                return 'OFF';
        }
    }, [liveTalk.assistantModeStatus, liveTalk.standbyPaused]);

    const agentSummaryPill = areToolsAvailable && toolsEnabledState ? 'TOOLS ON' : 'LOCAL';

    const appearanceThemeLabel =
        currentThemeMode === 'dark'
            ? 'Dark'
            : currentThemeMode === 'light'
            ? 'Light'
            : 'System';
    const appearanceLocaleMeta = APP_LOCALES.find(item => item.code === currentLocale);
    const appearanceSummaryPill =
        currentLocale === 'en' || !appearanceLocaleMeta
            ? appearanceThemeLabel
            : `${appearanceThemeLabel} · ${appearanceLocaleMeta.nativeLabel}`;

    const engineSummaryPill = `${preferredBackend} · ${selectedContextCap}`;
    const personalizationSummaryPill = personalization.enabled
        ? `${personalization.memories.length} Saved`
        : 'Off';
    const generationSummaryPill = thinkingEnabled ? 'Think On' : 'Think Off';
    const vramLabel =
        selectedContextCap === 2048
            ? '~0.8 GB'
            : selectedContextCap === 4096
            ? '~1.6 GB'
            : '~3.2 GB';
    const tempTierLabel =
        temperature <= 0.3 ? 'Precise' : temperature <= 0.7 ? 'Balanced' : 'Creative';

    const iconInk = theme.colors.text;
    const mutedInk = theme.colors.secondaryText;
    const activeThemePresetMeta =
        THEME_PRESET_LIST.find(item => item.id === currentThemePreset) ?? THEME_PRESET_LIST[0];

    return (
        <View style={[styles.rootContainer, monochromeTheme.rootBg]}>
            <LinearGradient
                colors={ambientColors}
                start={AMBIENT_START}
                end={AMBIENT_END}
                pointerEvents="none"
                style={styles.ambientTopGlow}
            />

            <View style={[styles.shell, monochromeTheme.contentWidthShell]}>
                {/* Floating Frosted Glass Header */}
                <View style={[styles.headerGlassCard, monochromeTheme.headerGlassBar]}>
                    <TopGlassSheen />
                    <Pressable
                        testID="settings-back-btn"
                        onPress={onBack}
                        accessibilityRole="button"
                        accessibilityLabel="Back to Chat"
                        style={[styles.headerIconBtn, monochromeTheme.headerIconCircle]}
                        hitSlop={8}>
                        <BackArrowIcon color={iconInk} />
                    </Pressable>

                    <View style={styles.headerTitleCol}>
                        <Text style={[styles.headerTitle, monochromeTheme.primaryText]}>
                            {t('settingsTitle')}
                        </Text>
                        <Text style={[styles.headerSubtitle, monochromeTheme.secondaryText]}>
                            {t('settingsSubtitle')}
                        </Text>
                    </View>

                    <Pressable
                        testID="settings-reset-btn"
                        onPress={handleResetDefaults}
                        accessibilityRole="button"
                        accessibilityLabel="Reset settings to default"
                        style={[styles.headerIconCircleBtn, monochromeTheme.headerIconCircle]}
                        hitSlop={8}>
                        <ReloadIcon size={16} color={mutedInk} />
                    </Pressable>
                </View>

                <ScrollView
                    style={styles.scrollView}
                    contentContainerStyle={[styles.scrollContent, monochromeTheme.scrollContentPad]}
                    showsVerticalScrollIndicator={false}>
                    {/* 1. Appearance */}
                    <GlassCategorySection
                        id="appearance"
                        title={t('catAppearance')}
                        summaryPill={appearanceSummaryPill}
                        defaultExpanded={initialCategory === 'appearance'}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            {t('colorThemeTitle')}
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Use light mode, dark mode or your device settings.
                        </Text>
                        <MonochromeSegmentedPills
                            options={THEME_OPTIONS}
                            selectedKey={currentThemeMode}
                            onSelect={handleSelectTheme}
                            isDark={isDark}
                            accessibilityLabel="Color Theme"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                {t('themePresetTitle')}
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {activeThemePresetMeta.label}
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            {t('themePresetHint')}
                        </Text>
                        <View
                            style={styles.presetList}
                            accessibilityRole="radiogroup"
                            accessibilityLabel={t('themePresetTitle')}>
                            {THEME_PRESET_LIST.map(preset => {
                                const selected = preset.id === currentThemePreset;
                                return (
                                    <Pressable
                                        key={preset.id}
                                        testID={`settings-theme-preset-${preset.id}`}
                                        onPress={() => handleSelectThemePreset(preset.id)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        accessibilityLabel={`Theme preset ${preset.label}`}
                                        style={[
                                            styles.presetCard,
                                            selected ? monochromeTheme.cardExpanded : monochromeTheme.subSurfaceBox,
                                            selected ? { borderColor: theme.colors.borderActive } : null,
                                        ]}>
                                        <View style={styles.presetTopRow}>
                                            <View style={styles.presetTitleGroup}>
                                                <View style={styles.swatchGroup}>
                                                    {preset.previewSwatches.map((hex, idx) => (
                                                        <View
                                                            key={`${preset.id}-sw-${idx}`}
                                                            style={[
                                                                styles.swatchDot,
                                                                {
                                                                    backgroundColor: hex,
                                                                    borderColor: theme.colors.borderStrong,
                                                                },
                                                            ]}
                                                        />
                                                    ))}
                                                </View>
                                                <Text style={[styles.presetTitle, monochromeTheme.primaryText]}>
                                                    {preset.label}
                                                </Text>
                                            </View>
                                            {selected ? (
                                                <View style={[styles.presetActivePill, monochromeTheme.pillActive]}>
                                                    <Text style={[styles.presetActiveText, monochromeTheme.invertedPrimaryText]}>
                                                        Active
                                                    </Text>
                                                </View>
                                            ) : null}
                                        </View>
                                        <Text style={[styles.presetDesc, monochromeTheme.secondaryText]}>
                                            {preset.description}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <LiquidGlassSlider
                            label={t('glassEffectTitle')}
                            hint={t('glassEffectHint')}
                            value={currentGlassIntensity}
                            min={MIN_GLASS_INTENSITY}
                            max={MAX_GLASS_INTENSITY}
                            step={0.02}
                            defaultValue={DEFAULT_GLASS_INTENSITY}
                            sliderTestID="settings-slider-frosted"
                            valueTestID="settings-frosted-value"
                            leftCaption="Flat"
                            rightCaption="Ultra frost"
                            onValueChange={handleSelectGlassIntensity}
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <LiquidGlassSlider
                            label={t('glassTransparencyTitle')}
                            hint={t('glassTransparencyHint')}
                            value={currentGlassTransparency}
                            min={MIN_GLASS_TRANSPARENCY}
                            max={MAX_GLASS_TRANSPARENCY}
                            step={0.02}
                            defaultValue={DEFAULT_GLASS_TRANSPARENCY}
                            sliderTestID="settings-slider-transparency"
                            valueTestID="settings-transparency-value"
                            leftCaption="Solid"
                            rightCaption="Clear"
                            onValueChange={handleSelectGlassTransparency}
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            {t('appLanguageTitle')}
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            {t('appLanguageHint')}
                        </Text>
                        <View
                            style={styles.languageGrid}
                            accessibilityRole="radiogroup"
                            accessibilityLabel={t('appLanguageTitle')}>
                            {LANGUAGE_OPTIONS.map(opt => {
                                const selected = opt.key === currentLocale;
                                return (
                                    <Pressable
                                        key={opt.key}
                                        testID={`settings-locale-${opt.key}`}
                                        onPress={() => handleSelectLocale(opt.key)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        accessibilityLabel={opt.label}
                                        style={[
                                            styles.languageTile,
                                            selected ? monochromeTheme.pillActive : monochromeTheme.pillIdle,
                                        ]}>
                                        <Text
                                            numberOfLines={1}
                                            style={[
                                                styles.languageTileText,
                                                selected
                                                    ? monochromeTheme.invertedPrimaryText
                                                    : monochromeTheme.primaryText,
                                            ]}>
                                            {opt.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                    </GlassCategorySection>

                    {/* 2. Personalization & Cross-Session Memory */}
                    <GlassCategorySection
                        id="personalization"
                        title={t('catPersonalization')}
                        summaryPill={personalizationSummaryPill}
                        defaultExpanded={initialCategory === 'personalization'}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <PersonalizationSettingsSection isDark={isDark} isTablet={isTablet} />
                    </GlassCategorySection>

                    {/* 3. Reasoning & Context */}
                    <GlassCategorySection
                        id="generation"
                        title={t('catGeneration')}
                        summaryPill={generationSummaryPill}
                        defaultExpanded={initialCategory === 'generation'}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Thinking mode
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {thinkingEnabled ? 'On' : 'Off'}
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Show reasoning when the selected model provides it.
                        </Text>
                        <View style={styles.tempWrapRow}>
                            {BOOLEAN_TOGGLE_OPTIONS.map(opt => {
                                const selected = thinkingEnabled === (opt.key === 'on');
                                return (
                                    <Pressable
                                        key={`quick-think-${opt.key}`}
                                        onPress={() => handleToggleThinking(opt.key === 'on')}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        accessibilityLabel={`Quick Thinking ${opt.label}`}
                                        style={[
                                            styles.tempChip,
                                            selected ? monochromeTheme.pillActive : monochromeTheme.pillIdle,
                                        ]}>
                                        <Text
                                            style={[
                                                styles.tempChipText,
                                                selected
                                                    ? monochromeTheme.invertedPrimaryText
                                                    : monochromeTheme.secondaryText,
                                            ]}>
                                            {opt.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Restart the current model session without deleting messages.
                        </Text>
                        <Pressable
                            onPress={handleResetLiveContext}
                            accessibilityRole="button"
                            accessibilityLabel="Reset model session"
                            style={[styles.actionButton, monochromeTheme.pillIdle]}>
                            <ReloadIcon size={15} color={iconInk} />
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Reset model session
                            </Text>
                        </Pressable>
                    </GlassCategorySection>

                    {/* 4. Model settings */}
                    <GlassCategorySection
                        id="engine"
                        title={t('catEngine')}
                        summaryPill={engineSummaryPill}
                        defaultExpanded={!initialCategory || initialCategory === 'engine'}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Preferred processor
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Choose which processor to try first when running a model.
                        </Text>

                        <View style={styles.backendGrid}>
                            {BACKENDS.map(b => (
                                <BackendTileCard
                                    key={b.key}
                                    item={b}
                                    selected={preferredBackend === b.key}
                                    isTablet={isTablet}
                                    isDark={isDark}
                                    onSelect={handleSelectBackend}
                                    tileBaseStyle={monochromeTheme.subSurfaceBox}
                                    tileSelectedStyle={monochromeTheme.pillActive}
                                    badgeBaseStyle={monochromeTheme.pillIdle}
                                    badgeSelectedStyle={monochromeTheme.pillInvertedBadge}
                                    titleStyle={monochromeTheme.primaryText}
                                    selectedTitleStyle={monochromeTheme.invertedPrimaryText}
                                    descStyle={monochromeTheme.secondaryText}
                                    selectedDescStyle={monochromeTheme.invertedSecondaryText}
                                    badgeTextStyle={monochromeTheme.secondaryText}
                                    selectedBadgeTextStyle={monochromeTheme.invertedPrimaryText}
                                />
                            ))}
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Context limit
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {selectedContextCap} Tokens ({vramLabel})
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Set how many tokens the model can use at once. Higher limits use more memory.
                        </Text>
                        <MonochromeSegmentedPills
                            options={CONTEXT_CAPS}
                            selectedKey={selectedContextCap}
                            onSelect={handleSelectContextCap}
                            isDark={isDark}
                            accessibilityLabel="Context limit"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Temperature
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {temperature.toFixed(2)} ({tempTierLabel})
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Lower values make replies more predictable. Higher values add variety.
                        </Text>
                        <View style={styles.tempWrapRow}>
                            {TEMP_OPTIONS.map(opt => (
                                <TemperatureChip
                                    key={opt.value}
                                    value={opt.value}
                                    label={opt.label}
                                    selected={Math.abs(temperature - opt.value) < 0.05}
                                    onSelect={handleSelectTemp}
                                    chipBaseStyle={monochromeTheme.pillIdle}
                                    chipSelectedStyle={monochromeTheme.pillActive}
                                    textStyle={monochromeTheme.secondaryText}
                                    selectedTextStyle={monochromeTheme.invertedPrimaryText}
                                />
                            ))}
                            <Pressable
                                onPress={() => handleStepTemp(-0.05)}
                                accessibilityRole="button"
                                accessibilityLabel="Decrease temperature"
                                style={[styles.tempChip, monochromeTheme.pillIdle]}>
                                <Text style={[styles.tempChipText, monochromeTheme.primaryText]}>-0.05</Text>
                            </Pressable>
                            <Pressable
                                onPress={() => handleStepTemp(0.05)}
                                accessibilityRole="button"
                                accessibilityLabel="Increase temperature"
                                style={[styles.tempChip, monochromeTheme.pillIdle]}>
                                <Text style={[styles.tempChipText, monochromeTheme.primaryText]}>+0.05</Text>
                            </Pressable>
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Top-k
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {topK === null ? 'Model default' : topK}
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Limit the next choice to the most likely tokens.
                        </Text>
                        <View style={styles.tempWrapRow}>
                            {TOP_K_OPTIONS.map(opt => {
                                const selected = topK === opt.val;
                                return (
                                    <Pressable
                                        key={opt.key}
                                        onPress={() => handleSelectTopK(opt.val)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        style={[
                                            styles.tempChip,
                                            selected ? monochromeTheme.pillActive : monochromeTheme.pillIdle,
                                        ]}>
                                        <Text
                                            style={[
                                                styles.tempChipText,
                                                selected ? monochromeTheme.invertedPrimaryText : monochromeTheme.secondaryText,
                                            ]}>
                                            {opt.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Top-p
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {topP === null ? 'Model default' : topP.toFixed(2)}
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Consider the most likely tokens until their combined probability reaches this value.
                        </Text>
                        <View style={styles.tempWrapRow}>
                            {TOP_P_OPTIONS.map(opt => {
                                const selected =
                                    opt.val === null
                                        ? topP === null
                                        : topP !== null && Math.abs(topP - opt.val) < 0.01;
                                return (
                                    <Pressable
                                        key={opt.key}
                                        onPress={() => handleSelectTopP(opt.val)}
                                        accessibilityRole="radio"
                                        accessibilityState={{ selected }}
                                        style={[
                                            styles.tempChip,
                                            selected ? monochromeTheme.pillActive : monochromeTheme.pillIdle,
                                        ]}>
                                        <Text
                                            style={[
                                                styles.tempChipText,
                                                selected ? monochromeTheme.invertedPrimaryText : monochromeTheme.secondaryText,
                                            ]}>
                                            {opt.label}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Response length
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Choose concise, balanced or detailed replies.
                        </Text>
                        <MonochromeSegmentedPills
                            options={toneOptions}
                            selectedKey={responseTone}
                            onSelect={handleSelectTone}
                            isDark={isDark}
                            accessibilityLabel="Response length"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Document section size
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Set how much text the assistant reviews at a time.
                        </Text>
                        <MonochromeSegmentedPills
                            options={CHUNK_OPTIONS}
                            selectedKey={documentChunkSize}
                            onSelect={handleSelectChunkSize}
                            isDark={isDark}
                            accessibilityLabel="Document section size"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Unload idle models
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Choose how long to keep an unused model in memory.
                        </Text>
                        <MonochromeSegmentedPills
                            options={IDLE_UNLOAD_OPTIONS}
                            selectedKey={idleUnloadMinutes}
                            onSelect={handleSelectIdleUnload}
                            isDark={isDark}
                            accessibilityLabel="Unload idle models"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Unload in the background
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Release an idle model after 15s in the background or 10s with the screen locked.
                        </Text>
                        <MonochromeSegmentedPills
                            options={BOOLEAN_TOGGLE_OPTIONS}
                            selectedKey={unloadOnBackground ? 'on' : 'off'}
                            onSelect={handleSelectBackgroundUnload}
                            isDark={isDark}
                            accessibilityLabel="Unload in the background"
                        />

                        <View style={[styles.innerDivider, monochromeTheme.dividerLine]} />
                        <View style={styles.metricHeaderRow}>
                            <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                                Heat protection
                            </Text>
                            <Text style={[styles.metricValue, monochromeTheme.primaryText]}>
                                {thermalStatus.label}
                            </Text>
                        </View>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Let the app unload idle models when your device gets hot.
                        </Text>
                        <MonochromeSegmentedPills
                            options={THERMAL_GUARD_OPTIONS}
                            selectedKey={thermalGuard ? 'on' : 'off'}
                            onSelect={handleSelectThermalGuard}
                            isDark={isDark}
                            accessibilityLabel="Heat protection"
                        />

                        {loadedModelId ? (
                            <Pressable
                                testID="settings-unload-model-btn"
                                onPress={handleUnloadModelNow}
                                disabled={isUnloadingNow}
                                accessibilityRole="button"
                                accessibilityLabel="Unload model"
                                style={[
                                    styles.actionButton,
                                    styles.unloadModelButton,
                                    monochromeTheme.pillIdle,
                                ]}>
                                <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                    {isUnloadingNow ? 'Unloading model...' : 'Unload model'}
                                </Text>
                            </Pressable>
                        ) : null}

                        <Pressable
                            testID="settings-open-benchmarks-btn"
                            onPress={() => setDiagModalState({ visible: true, tab: 'benchmarks' })}
                            accessibilityRole="button"
                            accessibilityLabel="Open model benchmarks"
                            style={[
                                styles.actionButton,
                                styles.unloadModelButton,
                                monochromeTheme.pillIdle,
                            ]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                {t('benchmarkSuiteBtn')}
                            </Text>
                        </Pressable>

                        <Pressable
                            testID="settings-open-api-servers-btn"
                            onPress={() => setApiModalState({ visible: true, tab: 'remote' })}
                            accessibilityRole="button"
                            accessibilityLabel="Open model servers"
                            style={[
                                styles.actionButton,
                                styles.unloadModelButton,
                                monochromeTheme.pillIdle,
                            ]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                {t('apiServersBtn')}
                            </Text>
                        </Pressable>
                    </GlassCategorySection>

                    {/* 3. Voice & Hands-Free Assistant */}
                    <GlassCategorySection
                        id="voice"
                        title={t('catVoice')}
                        summaryPill={voiceSummaryPill}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <AssistantSettingsSection embedded={true} />
                    </GlassCategorySection>

                    {/* 4. Online Tools */}
                    {areToolsAvailable ? (
                        <GlassCategorySection
                            id="agent"
                            title={t('catOnlineTools')}
                            summaryPill={agentSummaryPill}
                            cardStyle={monochromeTheme.cardBase}
                            cardExpandedStyle={monochromeTheme.cardExpanded}
                            iconBoxStyle={monochromeTheme.subSurfaceBox}
                            titleStyle={monochromeTheme.primaryText}
                            pillStyle={monochromeTheme.pillIdle}
                            pillTextStyle={monochromeTheme.secondaryText}
                            dividerColor={theme.colors.divider}
                            activeIconColor={iconInk}
                            mutedIconColor={mutedInk}>
                            <AgentToolSettings embedded={true} />
                        </GlassCategorySection>
                    ) : null}

                    {/* 5. Storage, Data & Privacy */}
                    <GlassCategorySection
                        id="storage"
                        title={t('catStorage')}
                        summaryPill={totalDownloadedSizeGB}
                        cardStyle={monochromeTheme.cardBase}
                        cardExpandedStyle={monochromeTheme.cardExpanded}
                        iconBoxStyle={monochromeTheme.subSurfaceBox}
                        titleStyle={monochromeTheme.primaryText}
                        pillStyle={monochromeTheme.pillIdle}
                        pillTextStyle={monochromeTheme.secondaryText}
                        dividerColor={theme.colors.divider}
                        activeIconColor={iconInk}
                        mutedIconColor={mutedInk}>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Manage storage, back up chats and review your privacy settings.
                        </Text>

                        <View style={[styles.metricBoxRow, monochromeTheme.subSurfaceBox]}>
                            <Text style={[styles.metricBoxLabel, monochromeTheme.primaryText]}>
                                Saved chats and memories
                            </Text>
                            <Text style={[styles.metricBoxValue, monochromeTheme.primaryText]}>
                                {savedChatCount} {savedChatCount === 1 ? 'Chat' : 'Chats'} · {personalization.memories.length} {personalization.memories.length === 1 ? 'Memory' : 'Memories'}
                            </Text>
                        </View>

                        <View style={[styles.metricBoxRow, monochromeTheme.subSurfaceBox]}>
                            <Text style={[styles.metricBoxLabel, monochromeTheme.primaryText]}>
                                Model storage
                            </Text>
                            <Text style={[styles.metricBoxValue, monochromeTheme.primaryText]}>
                                {totalDownloadedSizeGB} ({downloadedModelCount}{' '}
                                {downloadedModelCount === 1 ? 'Model' : 'Models'})
                            </Text>
                        </View>

                        <View style={[styles.metricBoxRow, monochromeTheme.subSurfaceBox]}>
                            <Text style={[styles.metricBoxLabel, monochromeTheme.primaryText]}>
                                App cache
                            </Text>
                            <Text style={[styles.metricBoxValue, monochromeTheme.primaryText]}>
                                {formattedCacheSize}
                            </Text>
                        </View>

                        <Text style={[styles.directoryHeading, monochromeTheme.secondaryText]}>
                            Model folder
                        </Text>
                        <View style={[styles.pathContainer, monochromeTheme.subSurfaceBox]}>
                            <Text style={[styles.pathText, monochromeTheme.secondaryText]} numberOfLines={1}>
                                {modelsDirState === 'ready'
                                    ? modelsDirectory
                                    : modelsDirState === 'loading'
                                      ? 'Loading...'
                                      : 'Folder unavailable'}
                            </Text>
                            <Pressable
                                disabled={modelsDirState !== 'ready' || !modelsDirectory}
                                onPress={handleCopyPath}
                                accessibilityRole="button"
                                accessibilityLabel="Copy model folder path"
                                style={[
                                    styles.copyButton,
                                    modelsDirState !== 'ready' ? { opacity: 0.4 } : null,
                                ]}>
                                <CopyIcon color={copiedPath ? iconInk : mutedInk} />
                            </Pressable>
                        </View>

                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Chat backup
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Share a JSON copy of your saved chats. Temporary chats are excluded.
                        </Text>

                        <Pressable
                            onPress={handleExportBackupJson}
                            accessibilityRole="button"
                            accessibilityLabel="Share chat backup"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Share chat backup
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={handleImportBackupJson}
                            accessibilityRole="button"
                            accessibilityLabel="Import chats"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Import chats
                            </Text>
                        </Pressable>

                        <Text style={[styles.controlLabel, monochromeTheme.primaryText]}>
                            Personalization backup
                        </Text>
                        <Text style={[styles.controlHint, monochromeTheme.secondaryText]}>
                            Share your profile details, instructions and saved memories as JSON.
                        </Text>

                        <Pressable
                            onPress={handleExportPersonalizationJson}
                            accessibilityRole="button"
                            accessibilityLabel="Share personalization backup"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Share personalization backup
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={handleImportPersonalizationJson}
                            accessibilityRole="button"
                            accessibilityLabel="Import personalization backup"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Import personalization backup
                            </Text>
                        </Pressable>

                        <Pressable
                            testID="settings-open-diagnostics-btn"
                            onPress={() => setDiagModalState({ visible: true, tab: 'diagnostics' })}
                            accessibilityRole="button"
                            accessibilityLabel="Open device diagnostics"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                {t('diagnosticsBtn')}
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={handleClearCache}
                            disabled={isClearingCache}
                            accessibilityRole="button"
                            accessibilityLabel="Clear App Cache"
                            style={[styles.actionButton, styles.clearCacheButton, monochromeTheme.pillIdle]}>
                            <ReloadIcon color={iconInk} size={15} />
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                {isClearingCache ? 'Clearing cache...' : 'Clear cache'}
                            </Text>
                        </Pressable>

                        <Pressable
                            onPress={handlePurgeChats}
                            accessibilityRole="button"
                            accessibilityLabel="Delete all chats"
                            style={[styles.destructiveButton, monochromeTheme.destructiveOutlineBtn]}>
                            <DeleteIcon color={iconInk} size={16} />
                            <Text style={[styles.actionButtonText, monochromeTheme.primaryText]}>
                                Delete all chats
                            </Text>
                        </Pressable>
                    </GlassCategorySection>

                    <Pressable accessibilityRole="link" onPress={openPrivacyPolicy} style={styles.footerWrap}>
                        <Text style={monochromeTheme.primaryText}>{t('privacyPolicyLink')}</Text>
                    </Pressable>
                    <Pressable
                        testID="settings-open-about-btn"
                        accessibilityRole="button"
                        onPress={() => setAboutModalVisible(true)}
                        style={styles.footerWrap}>
                        <Text style={monochromeTheme.primaryText}>
                            {t('aboutAppBtn')}
                        </Text>
                    </Pressable>
                    <View style={styles.footerWrap}>
                        <Text style={[styles.footerText, monochromeTheme.secondaryText]}>
                            On-device models · Optional servers and online tools
                        </Text>
                    </View>
                </ScrollView>
            </View>

            <DiagnosticsBenchmarkModal
                visible={diagModalState.visible}
                initialTab={diagModalState.tab}
                onClose={() => setDiagModalState(prev => ({ ...prev, visible: false }))}
            />

            <AboutModal
                visible={aboutModalVisible}
                onClose={() => setAboutModalVisible(false)}
                onReplayOnboarding={() => onReplayOnboarding?.()}
            />

            <ApiServerModal
                visible={apiModalState.visible}
                initialTab={apiModalState.tab}
                onClose={() => setApiModalState(prev => ({ ...prev, visible: false }))}
            />
        </View>
    );
};

function openPrivacyPolicy() {
    const summary =
        'Chats, attachments, voice transcripts, saved pages and personalization stay on your device unless you choose a server or online tools. Temporary chats stay out of history, though attachments or online tools can still use cache or external services. Deleting all chats keeps your memories and custom instructions intact. If you activate a server, prompts and enabled context go to that host; hosting a model runs plain HTTP on loopback or local network with an access token. Online search uses DuckDuckGo, Bing, Brave, Mojeek, optional Tavily/Brave/Exa keys or Jina Reader, and websites or remote images receive your IP address. OCR runs locally and Google ML Kit collects SDK diagnostics. Server keys, Hugging Face tokens, local server tokens and web search API keys use Android Keystore storage.';
    if (!serviceConfigured) {
        notifyAlert('Privacy policy', summary + ' Full hosted policy link is not configured in this build.', [{ text: 'OK' }]);
        return;
    }
    Linking.openURL(PRIVACY_URL).catch(() => notifyAlert('Privacy policy', summary, [{ text: 'OK' }]));
}

export default memo(SettingsPage);

const styles = StyleSheet.create({
    rootContainer: {
        flex: 1,
        alignItems: 'center',
    },
    ambientTopGlow: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 220,
    },
    shell: {
        flex: 1,
        width: '100%',
    },
    headerGlassCard: {
        flexDirection: 'row',
        alignItems: 'center',
        marginHorizontal: 16,
        marginBottom: 8,
        paddingHorizontal: 14,
        paddingVertical: 11,
        borderRadius: 18,
        borderWidth: 1,
        overflow: 'hidden',
        gap: 12,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.14,
        shadowRadius: 14,
        elevation: 4,
    },
    headerIconBtn: {
        width: 38,
        height: 38,
        borderRadius: 12,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerIconCircleBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        borderWidth: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    headerTitleCol: {
        flex: 1,
    },
    headerTitle: {
        fontSize: 18,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    headerSubtitle: {
        fontSize: 11,
        fontWeight: '500',
        marginTop: 1,
    },
    scrollView: {
        flex: 1,
    },
    scrollContent: {
        paddingHorizontal: 16,
        paddingTop: 10,
        gap: 12,
    },
    glassCard: {
        borderRadius: 18,
        borderWidth: 1,
        overflow: 'hidden',
    },
    accordionTrigger: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingVertical: 15,
        gap: 10,
    },
    accordionTriggerPressed: {
        opacity: 0.85,
    },
    accordionHeaderLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        flex: 1,
        minWidth: 0,
        gap: 11,
    },
    categoryIconBox: {
        width: 32,
        height: 32,
        borderRadius: 10,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    categoryTitle: {
        fontSize: 15,
        fontWeight: '600',
        letterSpacing: -0.1,
        flex: 1,
        minWidth: 0,
    },
    accordionHeaderRight: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        gap: 8,
    },
    summaryBadge: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 4,
        maxWidth: 112,
    },
    summaryBadgeText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.4,
    },
    accordionBody: {
        paddingHorizontal: 16,
        paddingBottom: 16,
    },
    accordionDivider: {
        marginBottom: 14,
    },
    innerDivider: {
        height: StyleSheet.hairlineWidth,
        marginVertical: 16,
    },
    controlLabel: {
        fontSize: 14,
        fontWeight: '600',
        marginBottom: 3,
    },
    controlHint: {
        fontSize: 12,
        lineHeight: 17,
        marginBottom: 10,
    },
    backendGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: 10,
        marginTop: 2,
    },
    backendTile: {
        width: '48.2%',
        borderRadius: 14,
        borderWidth: 1,
        padding: 13,
    },
    backendTileTablet: {
        width: '23.4%',
    },
    backendTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 9,
    },
    backendBadge: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 7,
        paddingVertical: 2,
    },
    backendBadgeText: {
        fontSize: 9,
        fontWeight: '700',
        letterSpacing: 0.3,
    },
    backendName: {
        fontSize: 14,
        fontWeight: '700',
        letterSpacing: 0.2,
    },
    backendDesc: {
        fontSize: 11,
        lineHeight: 15,
        marginTop: 2,
    },
    metricHeaderRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 10,
    },
    metricValue: {
        fontSize: 12,
        fontWeight: '700',
    },
    tempWrapRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    tempChip: {
        paddingHorizontal: 13,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: 1,
    },
    tempChipText: {
        fontSize: 12,
        fontWeight: '600',
    },
    metricBoxRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 13,
        paddingVertical: 12,
        marginBottom: 14,
    },
    metricBoxLabel: {
        fontSize: 13,
        fontWeight: '500',
        flexShrink: 1,
    },
    metricBoxValue: {
        fontSize: 13,
        fontWeight: '700',
        flexShrink: 1,
    },
    directoryHeading: {
        fontSize: 11,
        fontWeight: '600',
        letterSpacing: 0.4,
        marginBottom: 6,
    },
    pathContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 12,
        borderWidth: 1,
        paddingLeft: 12,
        paddingRight: 6,
        paddingVertical: 8,
        marginBottom: 14,
    },
    pathText: {
        flex: 1,
        fontSize: 11,
        fontFamily: 'Courier',
        marginRight: 8,
    },
    copyButton: {
        padding: 6,
    },
    clearCacheButton: {
        marginBottom: 10,
    },
    unloadModelButton: {
        marginTop: 14,
    },
    actionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 999,
        borderWidth: 1,
        paddingVertical: 11,
        paddingHorizontal: 16,
        gap: 8,
    },
    destructiveButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 999,
        borderWidth: 1,
        paddingVertical: 11,
        paddingHorizontal: 16,
        gap: 8,
    },
    actionButtonText: {
        fontSize: 12,
        fontWeight: '700',
    },
    footerWrap: {
        paddingTop: 6,
        paddingBottom: 12,
        alignItems: 'center',
    },
    footerText: {
        fontSize: 11,
        fontWeight: '500',
        letterSpacing: 0.3,
        textAlign: 'center',
    },
    pressScale: {
        transform: [{ scale: 0.965 }],
    },
    languageGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        gap: 8,
    },
    languageTile: {
        width: '48.2%',
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 10,
        alignItems: 'center',
        justifyContent: 'center',
    },
    languageTileText: {
        fontSize: 13,
        fontWeight: '600',
    },
    presetList: {
        gap: 8,
    },
    presetCard: {
        borderRadius: 14,
        borderWidth: 1,
        paddingHorizontal: 13,
        paddingVertical: 11,
        gap: 5,
    },
    presetTopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    presetTitleGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    swatchGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    swatchDot: {
        width: 11,
        height: 11,
        borderRadius: 6,
        borderWidth: 1,
    },
    presetTitle: {
        fontSize: 14,
        fontWeight: '700',
        flexShrink: 1,
    },
    presetDesc: {
        fontSize: 12,
        lineHeight: 17,
    },
    presetActivePill: {
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 3,
    },
    presetActiveText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.3,
    },
});
