import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    FlatList,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { notifyAlert } from '../services/appNotificationService';
import { ensureNotificationPermissionOnce } from '../services/permissionService';
import { pick, types as DocumentPickerTypes, isErrorWithCode, errorCodes, saveDocuments } from '@react-native-documents/picker';
import { useSelector, useDispatch } from 'react-redux';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';
import { RootState } from '../store/store';
import DownloadIcon from '../static/images/SVG/DownloadIcon';
import DeleteIcon from '../static/images/SVG/DeleteIcon';
import PlayIcon from '../static/images/SVG/PlayIcon';
import ReloadIcon from '../static/images/SVG/ReloadIcon';
import LoaderIcon from '../static/images/SVG/LoaderIcon';
import ShareIcon from '../static/images/SVG/ShareIcon';
import { prepareModelTools } from '../agentCore/toolRuntime';
import { ImportIcon } from './icons/AppIcons';
import WaveProgressBar from './WaveProgressBar';
import { useAppActive } from '../hooks/useAppActive';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import MonochromeSegmentedPills, { PillOption } from './MonochromeSegmentedPills';
import OrbProgressBar from './OrbProgressBar';
import FrostedModalSheet from './common/FrostedModalSheet';
import SelectableChip from './common/SelectableChip';
import ModelCard, { type ModelCardTheme } from './ModelCard';
import ModelDetailsModal from './ModelDetailsModal';

import {
    AVAILABLE_MODELS,
    BackendType,
    ModelInfo,
    ModelState,
    setPreferredBackend,
    startDownload,
    setDownloaded,
    setDownloadError,
    setDownloadCancelled,
    startLoadingModel,
    setModelLoadFailed,
    setLoadedModel,
    deleteModel,
    unloadModel,
    setExternalPath,
    clearExternalPath,
    addCustomModel,
    updateCustomModel,
    removeCustomModel,
} from '../store/slices/llmSlice';
import CustomModelConfigModal from './CustomModelConfigModal';
import HfHubBrowserModal from './HfHubBrowserModal';
import DiagnosticsBenchmarkModal from './DiagnosticsBenchmarkModal';
import ApiServerModal from './ApiServerModal';
import { saveBenchmarkRun } from '../services/benchmarkHistoryService';
import LLMService, {
    DownloadErrorEvent,
    resolveBackendChain,
} from '../services/llmService';

function safeConfigureEmbeddingModel(modelPath: string): void {
    import('../native/turbo_modules/ChatMemoryStorage/NativeChatMemoryStorage')
        .then(mod => {
            const memStorage = mod?.default;
            if (typeof memStorage?.configureEmbeddingModel === 'function') {
                return memStorage.configureEmbeddingModel(modelPath);
            }
            return undefined;
        })
        .catch(() => {});
}
import {
    assessModelMemoryFit,
    evaluateModelFitFromSnapshot,
    readDeviceMemorySnapshot,
    recordModelLoadOom,
    recordModelLoadSuccess,
    type DeviceMemorySnapshot,
    type MemoryFitLevel,
} from '../services/memory/memoryBudget';
import type { BenchmarkResult } from '../native/turbo_modules/LLM/NativeLLM';
import type { HfModelFileEntry } from '../services/hfHubService';
import {
    saveExternalModelPath,
    removeExternalModelPath,
    saveCustomModel,
    removeCustomModelStorage,
} from '../services/modelStorageService';
import {
    reconcileNativeDownloadStates,
    reconcileOnDiskModels,
} from '../services/modelSyncService';
import {
    formatBytes,
    formatEtaSeconds,
    parseModelSizeBytes,
} from '../utils/formatters';
import {
    applyReportToModelInfo,
    classifyInitError,
    evaluateRemoteModelCompatibility,
    getDeviceCapabilities,
    scanExternalModelUri,
    scanLocalModelFile,
    type DeviceCapabilitiesResult,
} from '../services/compatibilityScanner';
import {
    findMatchingCatalogModel,
    inferModelCapabilities,
} from '../utils/modelMatching';

interface ModelSelectorModalProps {
    visible: boolean;
    onClose: () => void;
    selectedModelId: string;
    onSelectModel: (modelId: string) => void;
    initialHfRepoId?: string | null;
    onClearInitialHfRepo?: () => void;
}

type CategoryFilter = 'all' | 'ready' | 'vision' | 'coder' | 'reasoning' | 'audio';

const BACKEND_OPTIONS: PillOption<BackendType>[] = [
    { key: 'AUTO', label: 'AUTO' },
    { key: 'NPU', label: 'NPU' },
    { key: 'GPU', label: 'GPU' },
    { key: 'CPU', label: 'CPU' },
];

const BACKEND_DESC_MAP: Record<BackendType, string> = {
    AUTO: 'Automatic cascade across NPU → GPU → CPU',
    NPU: 'Neural Engine primary with GPU → CPU fallback',
    GPU: 'OpenCL / Vulkan acceleration with CPU fallback',
    CPU: 'Universal multi-core CPU inference',
};

const CATEGORY_OPTIONS: { key: CategoryFilter; label: string }[] = [
    { key: 'all', label: 'All' },
    { key: 'ready', label: 'Ready' },
    { key: 'vision', label: 'Vision' },
    { key: 'coder', label: 'Code' },
    { key: 'reasoning', label: 'Reasoning' },
    { key: 'audio', label: 'Audio' },
];

type MonochromeSheetTheme = ModelCardTheme;

interface ModelItemProps {
    model: ModelInfo;
    modelState: ModelState;
    activeBackend: string | null;
    onDownload: (model: ModelInfo) => void;
    onPauseDownload: (modelId: string) => void;
    onResumeDownload: (modelId: string) => void;
    onCancelDownload: (modelId: string) => void;
    onLoad: (model: ModelInfo) => void;
    onUnload: () => void;
    onDelete: (model: ModelInfo) => void;
    onExport: (model: ModelInfo) => void;
    onInfo: (model: ModelInfo) => void;
    onConfigure: (model: ModelInfo) => void;
    onBenchmark?: (model: ModelInfo) => void;
    benchmarkingModelId?: string | null;
    benchmarkResult?: { modelId: string; res: BenchmarkResult } | null;
    ramFitLevel?: MemoryFitLevel;
    compatBadge?: string | null;
    compatDetail?: string | null;
    preferredBackend: string;
    loadingBackend: BackendType | null;
    isUnloading: boolean;
    isCustomModel: boolean;
    exportProgress?: number | null;
    isOtherLoading?: boolean;
    isVisualActive?: boolean;
    isTablet: boolean;
    isDark: boolean;
    primaryInk: string;
    mutedInk: string;
    invertedInk: string;
    themeStyles: MonochromeSheetTheme;
}

const ModelItem = memo(
    ({
        model,
        modelState,
        activeBackend,
        onDownload,
        onPauseDownload,
        onResumeDownload,
        onCancelDownload,
        onLoad,
        onUnload,
        onDelete,
        onExport,
        onInfo,
        onConfigure,
        onBenchmark,
        benchmarkingModelId = null,
        benchmarkResult = null,
        ramFitLevel = 'unknown',
        compatBadge = null,
        compatDetail = null,
        preferredBackend,
        loadingBackend,
        isUnloading,
        isCustomModel,
        exportProgress = null,
        isOtherLoading = false,
        isVisualActive = true,
        isTablet,
        isDark,
        primaryInk,
        mutedInk,
        invertedInk,
        themeStyles,
    }: ModelItemProps) => {
        const { status, progress, speedMBs, etaSeconds, bytesDownloaded, totalBytes, error } =
            modelState;

        const isLoaded = status === 'loaded';
        const isDownloaded = status === 'downloaded';
        const isDownloading = status === 'downloading';
        const isPaused = status === 'paused';
        const isTransferActive = isDownloading || isPaused;
        const isLoading = status === 'loading';
        const isExporting = typeof exportProgress === 'number';
        const clampedProgress = Math.min(Math.max(progress || 0, 0), 100);

        const [showError, setShowError] = useState(false);
        const errorOpacitySV = useSharedValue(0);
        const errorFadeStyle = useAnimatedStyle(() => ({ opacity: errorOpacitySV.value }), []);

        useEffect(() => {
            if (error) {
                setShowError(true);
                errorOpacitySV.value = withTiming(1, { duration: 300 });

                const timer = setTimeout(() => {
                    errorOpacitySV.value = withTiming(0, { duration: 300 });
                }, 3000);
                const hideTimer = setTimeout(() => {
                    setShowError(false);
                }, 3300);

                return () => {
                    clearTimeout(timer);
                    clearTimeout(hideTimer);
                };
            }
            setShowError(false);
            errorOpacitySV.value = 0;
            return undefined;
        }, [error, errorOpacitySV, status]);

        const handleDownloadPress = useCallback(() => {
            onDownload(model);
        }, [model, onDownload]);

        const handlePausePress = useCallback(() => {
            onPauseDownload(model.id);
        }, [model.id, onPauseDownload]);

        const handleResumePress = useCallback(() => {
            onResumeDownload(model.id);
        }, [model.id, onResumeDownload]);

        const handleCancelPress = useCallback(() => {
            onCancelDownload(model.id);
        }, [model.id, onCancelDownload]);

        const handleLoadPress = useCallback(() => {
            onLoad(model);
        }, [model, onLoad]);

        const handleDeletePress = useCallback(() => {
            onDelete(model);
        }, [model, onDelete]);

        const handleExportPress = useCallback(() => {
            onExport(model);
        }, [model, onExport]);

        const handleCompatBadgePress = useCallback(() => {
            if (!compatDetail) return;
            notifyAlert(`${model.name} · Compatibility`, compatDetail);
        }, [compatDetail, model.name]);

        const needsReload = Boolean(
            isLoaded &&
            activeBackend &&
            preferredBackend !== 'AUTO' &&
            activeBackend.toUpperCase() !== preferredBackend.toUpperCase(),
        );

        const getOutlineBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.outlineActionBtn,
                themeStyles.outlineButton,
                pressed ? styles.pressableDimmed : null,
            ],
            [themeStyles.outlineButton],
        );

        const getPrimaryBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.primaryActionBtn,
                themeStyles.pillSolid,
                isOtherLoading ? styles.disabledButton : null,
                pressed ? styles.pressableDimmed : null,
            ],
            [isOtherLoading, themeStyles.pillSolid],
        );

        const getLoadedPrimaryBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.primaryActionBtn,
                themeStyles.pillSolid,
                isUnloading || isOtherLoading ? styles.disabledButton : null,
                pressed ? styles.pressableDimmed : null,
            ],
            [isOtherLoading, isUnloading, themeStyles.pillSolid],
        );

        const getCircleActionStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.circleActionBtn,
                themeStyles.pillSubtle,
                isOtherLoading || isUnloading ? styles.disabledButton : null,
                pressed ? styles.pressableDimmed : null,
            ],
            [isOtherLoading, isUnloading, themeStyles.pillSubtle],
        );

        const getExportActionStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.circleActionBtn,
                themeStyles.pillSubtle,
                isUnloading || isExporting ? styles.disabledButton : null,
                pressed ? styles.pressableDimmed : null,
            ],
            [isExporting, isUnloading, themeStyles.pillSubtle],
        );

        const getHalfPillStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.transferHalfBtn,
                themeStyles.outlineButton,
                pressed ? styles.pressableDimmed : null,
            ],
            [themeStyles.outlineButton],
        );

        const getResumePillStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.transferHalfBtn,
                themeStyles.pillSolid,
                pressed ? styles.pressableDimmed : null,
            ],
            [themeStyles.pillSolid],
        );

        const statusBadgeLabel = isLoaded
            ? activeBackend
                ? `LOADED · ${activeBackend}`
                : 'LOADED'
            : isDownloaded
              ? 'READY'
              : null;

        const errorNode =
            showError && error ? (
                <Reanimated.View
                    style={[
                        styles.errorBanner,
                        themeStyles.errorBanner,
                        errorFadeStyle,
                    ]}>
                    <Text style={[styles.errorText, themeStyles.primaryText]}>
                        {error.toLowerCase().includes('cancelled')
                            ? 'Download cancelled.'
                            : error.replace(/^Error:\s*/i, '')}
                    </Text>
                </Reanimated.View>
            ) : null;

        return (
            <ModelCard
                model={model}
                isLoaded={isLoaded}
                isTablet={isTablet}
                isDark={isDark}
                primaryInk={primaryInk}
                mutedInk={mutedInk}
                themeStyles={themeStyles}
                statusBadgeLabel={statusBadgeLabel}
                showStatusDot={isLoaded}
                isCustomModel={isCustomModel}
                ramFitLevel={ramFitLevel}
                compatBadge={compatBadge}
                compatDetail={compatDetail}
                onCompatBadgePress={handleCompatBadgePress}
                onInfo={onInfo}
                onConfigure={onConfigure}
                configureDisabled={isUnloading || isOtherLoading}
                errorNode={errorNode}>
                    {/* Status 1: Not Downloaded */}
                    {status === 'not_downloaded' && !isCustomModel ? (
                        <Pressable
                            onPress={handleDownloadPress}
                            accessibilityRole="button"
                            accessibilityLabel={`Download ${model.name}`}
                            style={getOutlineBtnStyle}>
                            <DownloadIcon color={primaryInk} size={17} />
                            <Text numberOfLines={1} style={[styles.outlineActionText, themeStyles.primaryText]}>
                                Download · {model.size}
                            </Text>
                        </Pressable>
                    ) : null}

                    {/* Status 2: Downloading or Paused with ColorOS 17 Wave Progress Bar */}
                    {isTransferActive ? (
                        <View style={styles.progressSection}>
                            <View style={styles.progressHeader}>
                                {isPaused ? (
                                    <View style={[styles.transferBadge, themeStyles.pillSubtle]}>
                                        <View style={[styles.transferDotMuted, themeStyles.dotMuted]} />
                                        <Text style={[styles.transferBadgeText, themeStyles.primaryText]}>
                                            Paused • Tap Resume
                                        </Text>
                                    </View>
                                ) : (
                                    <Text style={[styles.progressTitle, themeStyles.primaryText]}>
                                        Downloading...
                                    </Text>
                                )}
                                <Text style={[styles.progressPercentText, themeStyles.primaryText]}>
                                    {totalBytes && totalBytes > 0
                                        ? `${Math.round(clampedProgress)}%`
                                        : isPaused
                                          ? 'Paused'
                                          : '...'}
                                </Text>
                            </View>

                            <WaveProgressBar
                                progress={clampedProgress}
                                active={isDownloading && isVisualActive}
                                paused={isPaused}
                                isDark={isDark}
                                testID={`model-wave-progress-${model.id}`}
                            />

                            {/* Non-truncating wrapping telemetry row */}
                            <View style={styles.telemetryRow}>
                                <Text style={[styles.subProgressText, themeStyles.secondaryText]}>
                                    {totalBytes && totalBytes > 0
                                        ? `${formatBytes(bytesDownloaded ?? 0)} / ${formatBytes(totalBytes)}`
                                        : `${formatBytes(bytesDownloaded ?? 0)} downloaded`}
                                </Text>
                                <Text style={[styles.subProgressText, themeStyles.secondaryText]}>
                                    {isPaused
                                        ? 'Saved on device'
                                        : `${
                                              speedMBs && speedMBs > 0
                                                  ? `${speedMBs.toFixed(1)} MB/s`
                                                  : 'Connecting...'
                                          }${
                                              formatEtaSeconds(etaSeconds)
                                                  ? ` • ${formatEtaSeconds(etaSeconds)}`
                                                  : ''
                                          }`}
                                </Text>
                            </View>

                            <View style={styles.transferActionsRow}>
                                {isPaused ? (
                                    <Pressable
                                        onPress={handleResumePress}
                                        accessibilityRole="button"
                                        style={getResumePillStyle}>
                                        <Text style={[styles.primaryActionText, themeStyles.pillSolidText]}>
                                            Resume
                                        </Text>
                                    </Pressable>
                                ) : (
                                    <Pressable
                                        onPress={handlePausePress}
                                        accessibilityRole="button"
                                        style={getHalfPillStyle}>
                                        <Text style={[styles.outlineActionText, themeStyles.primaryText]}>
                                            Pause
                                        </Text>
                                    </Pressable>
                                )}
                                <Pressable
                                    onPress={handleCancelPress}
                                    accessibilityRole="button"
                                    style={getHalfPillStyle}>
                                    <Text style={[styles.outlineActionText, themeStyles.secondaryText]}>
                                        Cancel
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    ) : null}

                    {/* Status 3: Downloaded (Ready to Load, Export or Delete) */}
                    {isDownloaded ? (
                        <View style={styles.footerActionRow}>
                            <Pressable
                                onPress={handleLoadPress}
                                disabled={isOtherLoading}
                                accessibilityRole="button"
                                style={getPrimaryBtnStyle}>
                                <PlayIcon color={invertedInk} size={16} />
                                <Text numberOfLines={1} style={[styles.primaryActionText, themeStyles.pillSolidText]}>
                                    Load Model
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={handleExportPress}
                                disabled={isExporting}
                                hitSlop={8}
                                accessibilityRole="button"
                                accessibilityLabel={`Export ${model.name}`}
                                style={getExportActionStyle}>
                                {isExporting ? (
                                    <LoaderIcon color={primaryInk} size={17} />
                                ) : (
                                    <ShareIcon color={primaryInk} size={17} />
                                )}
                            </Pressable>
                            <Pressable
                                onPress={handleDeletePress}
                                disabled={isOtherLoading}
                                hitSlop={8}
                                accessibilityRole="button"
                                accessibilityLabel={`Delete ${model.name}`}
                                style={getCircleActionStyle}>
                                <DeleteIcon color={mutedInk} size={17} />
                            </Pressable>
                        </View>
                    ) : null}

                    {/* Status 4: Loading */}
                    {isLoading ? (
                        <View style={[styles.lifecycleProgressBox, themeStyles.pillSubtle]}>
                            <View style={styles.lifecycleHeaderRow}>
                                <Text
                                    numberOfLines={1}
                                    style={[styles.lifecycleTitleText, themeStyles.primaryText]}>
                                    Loading
                                </Text>
                                <Text
                                    numberOfLines={1}
                                    style={[styles.lifecycleMetaText, themeStyles.secondaryText]}>
                                    {loadingBackend ||
                                        resolveBackendChain(
                                            modelState.localPath || model.fileName,
                                            preferredBackend as BackendType,
                                            model.supportedBackends,
                                        )[0] ||
                                        'CPU'}
                                </Text>
                            </View>
                            <OrbProgressBar
                                active={isVisualActive}
                                mode="loading"
                                isDark={isDark}
                                cardVariant="idle"
                                accessibilityLabel={`Loading ${model.name}`}
                                testID={`model-orb-loading-${model.id}`}
                            />
                        </View>
                    ) : null}

                    {/* Status 5: Loaded (Active) */}
                    {isLoaded ? (
                        <View style={styles.loadedActionGroup}>
                            {isUnloading ? (
                                <View
                                    style={[
                                        styles.lifecycleProgressBox,
                                        themeStyles.lifecycleBoxLoaded,
                                    ]}>
                                    <View style={styles.lifecycleHeaderRow}>
                                        <Text
                                            numberOfLines={1}
                                            style={[styles.lifecycleTitleText, themeStyles.primaryText]}>
                                            Unloading
                                        </Text>
                                        {activeBackend ? (
                                            <Text
                                                numberOfLines={1}
                                                style={[
                                                    styles.lifecycleMetaText,
                                                    themeStyles.secondaryText,
                                                ]}>
                                                {activeBackend}
                                            </Text>
                                        ) : null}
                                    </View>
                                    <OrbProgressBar
                                        active={isVisualActive}
                                        mode="unloading"
                                        isDark={isDark}
                                        cardVariant="loaded"
                                        accessibilityLabel={`Unloading ${model.name}`}
                                        testID={`model-orb-unloading-${model.id}`}
                                    />
                                </View>
                            ) : (
                                <View style={styles.footerActionRow}>
                                    <Pressable
                                        onPress={onUnload}
                                        disabled={isOtherLoading}
                                        accessibilityRole="button"
                                        style={getLoadedPrimaryBtnStyle}>
                                        <Text numberOfLines={1} style={[styles.primaryActionText, themeStyles.pillSolidText]}>
                                            Unload
                                        </Text>
                                    </Pressable>
                                    <Pressable
                                        onPress={handleExportPress}
                                        disabled={isExporting}
                                        hitSlop={8}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Export ${model.name}`}
                                        style={getExportActionStyle}>
                                        {isExporting ? (
                                            <LoaderIcon color={primaryInk} size={17} />
                                        ) : (
                                            <ShareIcon color={primaryInk} size={17} />
                                        )}
                                    </Pressable>
                                    <Pressable
                                        onPress={handleDeletePress}
                                        disabled={isOtherLoading}
                                        hitSlop={8}
                                        accessibilityRole="button"
                                        accessibilityLabel={`Delete ${model.name}`}
                                        style={getCircleActionStyle}>
                                        <DeleteIcon color={mutedInk} size={17} />
                                    </Pressable>
                                </View>
                            )}

                            {needsReload && !isUnloading ? (
                                <Pressable
                                    onPress={handleLoadPress}
                                    disabled={isOtherLoading}
                                    style={getOutlineBtnStyle}>
                                    <ReloadIcon color={primaryInk} size={16} />
                                    <Text numberOfLines={1} style={[styles.outlineActionText, themeStyles.primaryText]}>
                                        Reload on {preferredBackend}
                                    </Text>
                                </Pressable>
                            ) : null}

                            {!isUnloading && onBenchmark ? (
                                <Pressable
                                    onPress={() => onBenchmark(model)}
                                    disabled={benchmarkingModelId === model.id || isOtherLoading}
                                    style={getOutlineBtnStyle}>
                                    <Text numberOfLines={1} style={[styles.outlineActionText, themeStyles.primaryText]}>
                                        {benchmarkingModelId === model.id ? 'Benchmarking...' : 'Run Native Benchmark'}
                                    </Text>
                                </Pressable>
                            ) : null}

                            {benchmarkResult && benchmarkResult.modelId === model.id ? (
                                <View style={[styles.lifecycleProgressBox, themeStyles.pillSubtle]}>
                                    <Text style={[styles.lifecycleMetaText, themeStyles.primaryText]}>
                                        Prefill: {benchmarkResult.res.lastPrefillTokensPerSecond.toFixed(1)} tok/s · Decode: {benchmarkResult.res.lastDecodeTokensPerSecond.toFixed(1)} tok/s · TTFT: {Math.round(benchmarkResult.res.timeToFirstTokenInSecond * 1000)}ms
                                    </Text>
                                </View>
                            ) : null}
                        </View>
                    ) : null}

                    {/* Export Progress Overlay (Animated Wave) */}
                    {isExporting ? (
                        <View style={styles.exportProgressWrap}>
                            {(exportProgress ?? 0) > 0 ? (
                                <WaveProgressBar
                                    progress={exportProgress ?? 0}
                                    active
                                    isDark={isDark}
                                    testID={`model-export-wave-${model.id}`}
                                />
                            ) : null}
                            <Text style={[styles.subProgressText, themeStyles.secondaryText]}>
                                {(exportProgress ?? 0) > 0
                                    ? `Exporting model to Files... ${Math.round(exportProgress ?? 0)}%`
                                    : 'Choosing destination in Files...'}
                            </Text>
                        </View>
                    ) : null}
            </ModelCard>
        );
    },
);

const ModelSelectorModal: React.FC<ModelSelectorModalProps> = ({
    visible,
    onClose,
    selectedModelId: _selectedModelId,
    onSelectModel,
    initialHfRepoId = null,
    onClearInitialHfRepo,
}) => {
    const theme = useAppTheme();
    const isDark = theme.mode === 'dark';
    const dispatch = useDispatch();
    const insets = useSafeAreaInsets();
    const { isTablet } = useResponsiveLayout();

    const [activeCategory, setActiveCategory] = useState<CategoryFilter>('all');
    const isAppActive = useAppActive();

    const listDropSV = useSharedValue(1);
    const listDropAnimStyle = useAnimatedStyle(
        () => ({
            opacity: 0.72 + listDropSV.value * 0.28,
            transform: [{ translateY: (1 - listDropSV.value) * -6 }],
        }),
        [],
    );

    const handleSelectCategory = useCallback(
        (category: CategoryFilter) => {
            setActiveCategory(category);
            listDropSV.value = 0;
            listDropSV.value = withSpring(1, {
                damping: 20,
                stiffness: 260,
                mass: 0.8,
            });
        },
        [listDropSV],
    );

    const handleShowAllModels = useCallback(() => {
        handleSelectCategory('all');
    }, [handleSelectCategory]);

    const closeModal = onClose;

    const modelStatuses = useSelector((state: RootState) => state.llm.modelStatuses);
    const preferredBackend = useSelector((state: RootState) => state.llm.preferredBackend);
    const activeBackend = useSelector((state: RootState) => state.llm.activeBackend);
    const loadedModelId = useSelector((state: RootState) => state.llm.loadedModelId);
    const loadingModelId = useSelector((state: RootState) => state.llm.loadingModelId);
    const loadingBackend = useSelector((state: RootState) => state.llm.loadingBackend);
    const customModels = useSelector((state: RootState) => state.llm.customModels);
    const contextCap = useSelector((state: RootState) => state.llm.inferencePrefs.contextCap);

    const importInProgress = useRef(false);
    const [copyingModel, setCopyingModel] = useState(false);

    const modelStatusesRef = useRef(modelStatuses);
    modelStatusesRef.current = modelStatuses;

    // Sync disk state for all models when modal opens (yields 1 microtask so sheet mounts cleanly)
    useEffect(() => {
        if (!visible) return;

        let isCancelled = false;

        (async () => {
            await Promise.resolve();
            if (isCancelled) return;

            await reconcileNativeDownloadStates({
                dispatch,
                isCancelled: () => isCancelled,
                onCompletedDownloaded: (modelId, localPath) => {
                    const cur = modelStatusesRef.current[modelId];
                    if (
                        !cur ||
                        (cur.status !== 'downloaded' && cur.status !== 'loaded') ||
                        cur.localPath !== localPath
                    ) {
                        dispatch(setDownloaded({ modelId, localPath }));
                    }
                },
            });
            if (isCancelled) return;

            await reconcileOnDiskModels({
                dispatch,
                isCancelled: () => isCancelled,
                modelStatusesRef,
                preserveActiveStates: true,
                checkConcurrentExternalPath: true,
            });
        })();

        return () => {
            isCancelled = true;
        };
    }, [visible, dispatch]);

    const lifecycleBusyRef = useRef(false);
    const isExportingRef = useRef(false);
    const [exportState, setExportState] = useState<{ modelId: string; progress: number } | null>(null);
    const [unloadingModelId, setUnloadingModelId] = useState<string | null>(null);
    const [configuringModel, setConfiguringModel] = useState<ModelInfo | null>(null);
    const [detailsModel, setDetailsModel] = useState<ModelInfo | null>(null);
    const [hfModalVisible, setHfModalVisible] = useState(false);

    useEffect(() => {
        if (visible && initialHfRepoId) {
            setHfModalVisible(true);
        }
    }, [initialHfRepoId, visible]);
    const [ramSnapshot, setRamSnapshot] = useState<DeviceMemorySnapshot | null>(null);
    const [deviceCaps, setDeviceCaps] = useState<DeviceCapabilitiesResult | null>(null);
    const [benchmarkingModelId, setBenchmarkingModelId] = useState<string | null>(null);
    const [benchmarkResult, setBenchmarkResult] = useState<{ modelId: string; res: BenchmarkResult } | null>(null);
    const [benchSuiteVisible, setBenchSuiteVisible] = useState(false);
    const [apiServerVisible, setApiServerVisible] = useState(false);

    useEffect(() => {
        if (!visible) return;
        readDeviceMemorySnapshot()
            .then(setRamSnapshot)
            .catch(() => {});
        getDeviceCapabilities()
            .then(setDeviceCaps)
            .catch(() => {});
    }, [visible]);

    const allModels = useMemo(() => [...AVAILABLE_MODELS, ...customModels], [customModels]);

    const customModelIds = useMemo(
        () => new Set(customModels.map((m) => m.id)),
        [customModels],
    );

    const loadedModel = useMemo(
        () => allModels.find((m) => m.id === loadedModelId) || null,
        [loadedModelId, allModels],
    );

    const downloadedCount = useMemo(
        () =>
            allModels.filter((m) => {
                const s = modelStatuses[m.id]?.status;
                return s === 'downloaded' || s === 'loaded' || s === 'loading';
            }).length,
        [allModels, modelStatuses],
    );

    const confirmInterruptGeneration = useCallback(
        async (actionLabel: string): Promise<boolean> => {
            const generating = await LLMService.isGenerating();
            if (!generating) return true;
            return new Promise<boolean>((resolve) => {
                notifyAlert(
                    'Model is generating',
                    `${loadedModel?.name || 'The model'} is still generating a response. ${actionLabel} will cancel the current generation. Are you sure?`,
                    [
                        { text: 'Keep generating', style: 'cancel', onPress: () => resolve(false) },
                        {
                            text: `Yes, ${actionLabel.toLowerCase()}`,
                            style: 'destructive',
                            onPress: () => resolve(true),
                        },
                    ],
                    { cancelable: true, onDismiss: () => resolve(false) },
                );
            });
        },
        [loadedModel],
    );

    const stopAndUnload = useCallback(async (): Promise<boolean> => {
        await LLMService.stopGeneration().catch(() => {});
        const ok = await LLMService.unloadModel();
        if (ok) {
            dispatch(unloadModel());
        }
        return ok;
    }, [dispatch]);

    const ensureNotificationPermission = useCallback(async () => {
        try {
            await ensureNotificationPermissionOnce();
        } catch (err) {
            console.warn('[ModelSelector] Notification permission request skipped:', err);
        }
    }, []);

    const handleDownload = useCallback(
        async (model: ModelInfo) => {
            const compat = evaluateRemoteModelCompatibility(
                {
                    fileName: model.fileName,
                    sizeLabel: model.size,
                    supportedBackends: model.supportedBackends,
                    maxContextLength: model.maxContextLength,
                    supportsVision: model.supportsVision,
                    supportsAudio: model.supportsAudio,
                    isEmbedding: model.isEmbedding,
                    isASR: model.isASR,
                    isOCR: model.isOCR,
                    isDraftModel: model.isDraftModel,
                    isExperimental: model.isExperimental,
                },
                deviceCaps,
                ramSnapshot,
                deviceCaps?.freeDiskBytes ?? null,
                { contextCap },
            );
            if (compat.hardBlockDownload) {
                notifyAlert(
                    'Model Not Compatible',
                    compat.blockers.map((b) => b.message).join('\n') ||
                        `"${model.name}" cannot run on this device.`,
                );
                return;
            }
            await ensureNotificationPermission();
            dispatch(startDownload(model.id));

            try {
                await LLMService.downloadModel(
                    model.id,
                    model.url,
                    model.fileName,
                    undefined,
                    undefined,
                    (errorEvent: DownloadErrorEvent) => {
                        dispatch(
                            setDownloadError({
                                modelId: model.id,
                                error: errorEvent.error,
                            }),
                        );
                    },
                );
            } catch (err: any) {
                console.error('[ModelSelector] Download launch error:', err);
                dispatch(
                    setDownloadError({
                        modelId: model.id,
                        error: err?.message || 'Download failed',
                    }),
                );
            }
        },
        [contextCap, deviceCaps, dispatch, ensureNotificationPermission, ramSnapshot],
    );

    const handleGlobalImport = useCallback(async () => {
        if (importInProgress.current) return;
        importInProgress.current = true;
        try {
            const result = await pick({
                type: [DocumentPickerTypes.allFiles],
                mode: 'open',
            });
            if (!result || result.length === 0) return;
            const pickedFile = result[0];
            const rawFileName = pickedFile.name || 'imported_model.litertlm';
            const fileName = rawFileName.trim();

            if (fileName.toLowerCase().endsWith('.task')) {
                notifyAlert(
                    'Unsupported .task Format',
                    'MediaPipe .task bundles are not compatible with LiteRT-LM 0.20.0. Please select a .litertlm model file instead.',
                );
                return;
            }

            if (!fileName.toLowerCase().endsWith('.litertlm')) {
                notifyAlert('Invalid File', 'Please select a valid .litertlm model file.');
                return;
            }

            if (Platform.OS === 'android') {
                const preScan = await scanExternalModelUri(pickedFile.uri, fileName);
                if (preScan && !preScan.isValidContainer) {
                    const detail = [
                        ...preScan.blockers.map((b) => b.message),
                        ...preScan.remediations,
                    ]
                        .filter(Boolean)
                        .join('\n\n');
                    notifyAlert(
                        'Incompatible Model File',
                        detail || 'The selected file is not a valid LiteRT-LM container.',
                    );
                    return;
                }
            }

            const matchedModel = findMatchingCatalogModel(fileName, AVAILABLE_MODELS);
            setCopyingModel(Platform.OS === 'android');

            if (matchedModel) {
                const status = modelStatuses[matchedModel.id]?.status;
                if (['downloaded', 'loaded', 'loading', 'downloading', 'paused'].includes(status)) {
                    notifyAlert(
                        'Already Available',
                        `"${matchedModel.name}" is already available on your device.`,
                    );
                    return;
                }

                const localPath = await LLMService.importModelFile(pickedFile.uri, fileName);

                dispatch(setDownloaded({ modelId: matchedModel.id, localPath }));
                dispatch(setExternalPath({ modelId: matchedModel.id, externalPath: localPath }));
                await saveExternalModelPath(matchedModel.id, localPath);
                if (matchedModel.isEmbedding) {
                    safeConfigureEmbeddingModel(localPath);
                }

                const staleCustom = customModels.find(
                    (cm) =>
                        cm.fileName.toLowerCase() === fileName.toLowerCase() ||
                        findMatchingCatalogModel(cm.fileName)?.id === matchedModel.id,
                );
                if (staleCustom) {
                    dispatch(removeCustomModel(staleCustom.id));
                    await removeCustomModelStorage(staleCustom.id);
                    await removeExternalModelPath(staleCustom.id);
                }

                notifyAlert(
                    'Catalog Model Recognized',
                    `"${matchedModel.name}" was recognized and linked to the catalog successfully!\n\nAll features (multimodal input, acceleration backends, and context settings) are active and ready to load.`,
                );
            } else {
                const customId = `custom-${fileName
                    .replace(/\.litertlm$/i, '')
                    .replace(/[^a-zA-Z0-9._-]/g, '-')
                    .toLowerCase()}`;
                if (customModels.some((m) => m.id === customId)) {
                    notifyAlert(
                        'Already Imported',
                        'This model is already in your imported models list.',
                    );
                    return;
                }

                const localPath = await LLMService.importModelFile(pickedFile.uri, fileName);
                const displayName = fileName.replace(/\.litertlm$/i, '').replace(/[_-]/g, ' ');
                const inferred = inferModelCapabilities(fileName, pickedFile.size ?? undefined);

                const baseCustomModel: ModelInfo = {
                    id: customId,
                    name: displayName,
                    tag: 'custom-import',
                    size: pickedFile.size
                        ? `${(pickedFile.size / (1024 * 1024)).toFixed(1)} MB`
                        : 'Unknown',
                    description: `Custom imported model from ${fileName}. Tap the edit icon to configure its capabilities and backends.`,
                    url: '',
                    fileName: fileName,
                    badge: inferred.badge || 'Custom',
                    supportsVision: inferred.supportsVision ?? false,
                    supportsAudio: inferred.supportsAudio ?? false,
                    supportsThinking: inferred.supportsThinking ?? false,
                    supportedBackends: inferred.supportedBackends || ['GPU', 'CPU'],
                    maxContextLength: inferred.maxContextLength || 4096,
                    quantization: inferred.quantization,
                    isEmbedding: inferred.isEmbedding ?? false,
                    isCoder: inferred.isCoder ?? false,
                    isInstruct: inferred.isInstruct ?? true,
                    supportsFunctionCalling: inferred.supportsFunctionCalling ?? false,
                    isDraftModel: false,
                    isASR: inferred.isASR ?? false,
                };
                const postScan = await scanLocalModelFile(localPath, { fileName, bypassCache: true });
                const customModel = postScan ? applyReportToModelInfo(baseCustomModel, postScan) : baseCustomModel;

                dispatch(addCustomModel(customModel));
                dispatch(setDownloaded({ modelId: customId, localPath }));
                dispatch(setExternalPath({ modelId: customId, externalPath: localPath }));
                await saveExternalModelPath(customId, localPath);
                await saveCustomModel(customModel);
                if (customModel.isEmbedding) {
                    safeConfigureEmbeddingModel(localPath);
                }

                setConfiguringModel(customModel);
            }
        } catch (err: any) {
            if (
                isErrorWithCode(err) &&
                (err.code === errorCodes.IN_PROGRESS ||
                    err.code === errorCodes.OPERATION_CANCELED)
            ) {
                return;
            }
            if (err?.code === 'ERR_IMPORT_CANCELLED') return;
            const message = err?.message || 'Could not import the model file.';
            notifyAlert('Import Failed', message);
        } finally {
            importInProgress.current = false;
            setCopyingModel(false);
        }
    }, [dispatch, customModels, modelStatuses]);

    const handleImportButtonPress = useCallback(() => {
        if (copyingModel) {
            LLMService.cancelModelImport().catch(() => notifyAlert('Unable to cancel import'));
            return;
        }
        if (Platform.OS !== 'android') {
            handleGlobalImport().catch(() => {});
            return;
        }
        notifyAlert('Import model?', 'The app will save a copy on this device. Make sure you have enough space. The original file will stay where it is.', [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Choose file', onPress: handleGlobalImport },
        ]);
    }, [copyingModel, handleGlobalImport]);

    const handleExportModel = useCallback(
        async (model: ModelInfo) => {
            if (isExportingRef.current) return;
            isExportingRef.current = true;
            setExportState({ modelId: model.id, progress: 0 });
            try {
                const isCandidateReadable = async (
                    candidate?: string | null,
                ): Promise<string | null> => {
                    if (!candidate) return null;
                    return (await LLMService.checkFileExists(candidate)) ? candidate : null;
                };

                const modelState = modelStatuses[model.id];
                let sourcePath =
                    (await isCandidateReadable(modelState?.localPath)) ||
                    (await isCandidateReadable(modelState?.externalPath));

                if (!sourcePath) {
                    const check = await LLMService.checkModelStatus(model.fileName);
                    if (check.isDownloaded && check.localPath) {
                        sourcePath = await isCandidateReadable(check.localPath);
                    }
                }
                if (!sourcePath && model.url) {
                    const urlBasename = model.url.split('/').pop()?.split('?')[0];
                    if (urlBasename && urlBasename !== model.fileName) {
                        const urlCheck = await LLMService.checkModelStatus(urlBasename);
                        if (urlCheck.isDownloaded && urlCheck.localPath) {
                            sourcePath = await isCandidateReadable(urlCheck.localPath);
                        }
                    }
                }

                if (!sourcePath) {
                    notifyAlert(
                        'Export Failed',
                        'No readable local model file found to export.',
                    );
                    return;
                }

                if (Platform.OS === 'android') {
                    await LLMService.exportModelFile(sourcePath, model.fileName, (ev) => {
                        setExportState({ modelId: model.id, progress: ev.progress });
                    });
                } else {
                    const sourceUri =
                        sourcePath.startsWith('file://') || sourcePath.startsWith('content://')
                            ? sourcePath
                            : `file://${sourcePath.split('/').map(encodeURIComponent).join('/')}`;

                    const [saved] = await saveDocuments({
                        sourceUris: [sourceUri],
                        fileName: model.fileName,
                        mimeType: 'application/octet-stream',
                    });

                    if (saved?.error) {
                        throw new Error(saved.error);
                    }
                }

                notifyAlert(
                    'Model Exported',
                    `${model.name} has been saved to your chosen location.`,
                );
            } catch (err: any) {
                if (
                    err?.code === 'ERR_CANCELLED' ||
                    (isErrorWithCode(err) && err.code === errorCodes.OPERATION_CANCELED)
                ) {
                    return;
                }
                console.error('[ModelSelector] Export error:', err);
                notifyAlert(
                    'Export Failed',
                    err?.message || 'Could not export the model file.',
                );
            } finally {
                isExportingRef.current = false;
                setExportState(null);
            }
        },
        [modelStatuses],
    );

    const handlePauseDownload = useCallback(async (modelId: string) => {
        await LLMService.pauseDownload(modelId);
    }, []);

    const handleResumeDownload = useCallback(
        async (modelId: string) => {
            await ensureNotificationPermission();
            const resumed = await LLMService.resumeDownload(modelId);
            if (!resumed) {
                dispatch(
                    setDownloadError({
                        modelId,
                        error: 'Unable to resume background download. Please restart it.',
                    }),
                );
            }
        },
        [dispatch, ensureNotificationPermission],
    );

    const handleCancelDownload = useCallback(
        async (modelId: string) => {
            await LLMService.cancelDownload(modelId);
            dispatch(setDownloadCancelled(modelId));
        },
        [dispatch],
    );

    const handleDelete = useCallback(
        (model: ModelInfo) => {
            if (lifecycleBusyRef.current || loadingModelId) return;
            const isLoadedModel = loadedModelId === model.id;
            const isCustom = customModelIds.has(model.id);
            const isExternalModel = Boolean(modelStatuses[model.id]?.externalPath);
            notifyAlert(
                isExternalModel ? 'Remove Model' : 'Delete Model File',
                isExternalModel
                    ? `Remove ${model.name} (${model.size}) from the app? The original file on your device storage will not be deleted.${
                          isLoadedModel ? ' It is currently loaded and will be unloaded first.' : ''
                      }`
                    : `Are you sure you want to delete ${model.name} (${model.size}) from device storage?${
                          isLoadedModel ? ' It is currently loaded and will be unloaded first.' : ''
                      }`,
                [
                    { text: 'Cancel', style: 'cancel' },
                    {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: async () => {
                            if (lifecycleBusyRef.current || loadingModelId) return;
                            lifecycleBusyRef.current = true;
                            try {
                                if (isLoadedModel) {
                                    const proceed = await confirmInterruptGeneration('Deleting');
                                    if (!proceed) return;
                                    const unloaded = await stopAndUnload();
                                    if (!unloaded) {
                                        notifyAlert(
                                            'Delete Failed',
                                            'Could not unload the model before deleting. Please try again.',
                                        );
                                        return;
                                    }
                                }
                                const localPath = modelStatuses[model.id]?.localPath;
                                const pathToDelete =
                                    localPath &&
                                    (localPath.startsWith('/') || localPath.startsWith('file://'))
                                        ? localPath
                                        : model.fileName;
                                await LLMService.deleteDownloadedModel(pathToDelete);

                                await removeExternalModelPath(model.id);
                                dispatch(clearExternalPath(model.id));

                                if (isCustom) {
                                    await removeCustomModelStorage(model.id);
                                    dispatch(removeCustomModel(model.id));
                                } else {
                                    dispatch(deleteModel(model.id));
                                }
                                if (model.isEmbedding) {
                                    safeConfigureEmbeddingModel('');
                                }
                            } catch (err) {
                                console.error('Failed to delete model:', err);
                            } finally {
                                lifecycleBusyRef.current = false;
                            }
                        },
                    },
                ],
            );
        },
        [
            dispatch,
            loadedModelId,
            loadingModelId,
            customModelIds,
            confirmInterruptGeneration,
            stopAndUnload,
            modelStatuses,
        ],
    );

    const handleLoad = useCallback(
        async (model: ModelInfo) => {
            if (lifecycleBusyRef.current || loadingModelId) return;
            const currentStatus = modelStatuses[model.id]?.status;
            if (currentStatus === 'loading') return;

            lifecycleBusyRef.current = true;
            try {
                if (loadedModelId) {
                    const proceed = await confirmInterruptGeneration('Loading');
                    if (!proceed) return;
                    const unloaded = await stopAndUnload();
                    if (!unloaded) {
                        notifyAlert(
                            'Load Failed',
                            'Could not unload the current model. Please try again.',
                        );
                        return;
                    }
                }

                const modelPath = modelStatuses[model.id]?.localPath || model.fileName;
                const fileExists = await LLMService.checkFileExists(modelPath);
                if (!fileExists) {
                    await removeExternalModelPath(model.id).catch(() => {});
                    dispatch(clearExternalPath(model.id));
                    if (customModelIds.has(model.id)) {
                        await removeCustomModelStorage(model.id).catch(() => {});
                        dispatch(removeCustomModel(model.id));
                    } else {
                        dispatch(deleteModel(model.id));
                    }
                    notifyAlert(
                        'Model File Not Found',
                        `"${model.name}" could not be found at ${modelPath}. It may have been moved or deleted from your device storage. Please import or download it again.`,
                    );
                    return;
                }

                const targetBackend =
                    resolveBackendChain(
                        modelPath,
                        preferredBackend,
                        model.supportedBackends,
                        deviceCaps?.hasAnyNpuRuntime,
                    )[0] || 'CPU';
                const estFileBytes =
                    modelStatuses[model.id]?.totalBytes ||
                    parseModelSizeBytes(model.size);
                const fitCheck = await assessModelMemoryFit({
                    fileSizeBytes: estFileBytes,
                    contextLength: contextCap,
                    isVision: model.supportsVision,
                    isAudio: model.supportsAudio,
                }).catch(() => null);
                if (fitCheck?.fit === 'wont_fit') {
                    const proceedLowRam = await new Promise<boolean>((resolve) => {
                        notifyAlert(
                            'Low RAM Warning',
                            `${fitCheck.reason || 'This model may exceed available RAM.'} Load anyway?`,
                            [
                                { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
                                { text: 'Load Anyway', style: 'destructive', onPress: () => resolve(true) },
                            ],
                        );
                    });
                    if (!proceedLowRam) return;
                }
                dispatch(startLoadingModel({ modelId: model.id, backend: targetBackend }));
                try {
                    const result = await LLMService.initialize(
                        modelPath,
                        preferredBackend,
                        model.supportedBackends,
                        model.supportsVision,
                        model.maxContextLength,
                        model.supportsAudio,
                        model.supportsFunctionCalling,
                        contextCap,
                    );
                    await recordModelLoadSuccess(estFileBytes).catch(() => {});
                    dispatch(
                        setLoadedModel({
                            modelId: model.id,
                            backend: result.actualBackend,
                        }),
                    );
                    onSelectModel(model.id);

                    if (result.wasFallback) {
                        const fallbackDetails = result.fallbackReason
                            ? `\n\nReason: ${result.fallbackReason}`
                            : '';
                        notifyAlert(
                            'Backend / Capability Fallback',
                            `Requested (${result.requestedBackend}) adjusted to run safely on ${result.actualBackend}${result.actualMaxTokens ? ` (${result.actualMaxTokens} ctx)` : ''}.${fallbackDetails}`,
                        );
                    }
                } catch (err: any) {
                    console.error('[ModelSelector] Native initialization error:', err);
                    const message = classifyInitError(
                        err?.message ||
                            'Could not initialize LiteRT-LM model. Please ensure the model file is completely downloaded.',
                    );
                    if (/oom|out of memory|alloc|memory/i.test(message)) {
                        await recordModelLoadOom(estFileBytes).catch(() => {});
                    }
                    notifyAlert('Load Failed', message);
                    dispatch(setModelLoadFailed({ modelId: model.id, error: message }));
                }
            } finally {
                lifecycleBusyRef.current = false;
            }
        },
        [
            dispatch,
            onSelectModel,
            preferredBackend,
            loadedModelId,
            loadingModelId,
            modelStatuses,
            customModelIds,
            confirmInterruptGeneration,
            stopAndUnload,
            contextCap,
            deviceCaps,
        ],
    );

    const handleUnload = useCallback(async () => {
        if (lifecycleBusyRef.current || loadingModelId || !loadedModelId) return;
        const modelName = loadedModel?.name || 'Model';
        const backend = activeBackend || 'unknown backend';

        lifecycleBusyRef.current = true;
        try {
            const proceed = await confirmInterruptGeneration('Unloading');
            if (!proceed) return;

            setUnloadingModelId(loadedModelId);
            const ok = await stopAndUnload();
            if (ok) {
                notifyAlert(
                    'Model Unloaded',
                    `${modelName} was unloaded from ${backend} and its memory has been freed.`,
                );
            } else {
                notifyAlert('Unload Failed', 'Could not unload the model from memory.');
            }
        } catch (err) {
            console.error('[ModelSelector] Unload error:', err);
            notifyAlert('Unload Failed', 'Could not unload the model from memory.');
        } finally {
            setUnloadingModelId(null);
            lifecycleBusyRef.current = false;
        }
    }, [
        loadedModelId,
        loadingModelId,
        loadedModel,
        activeBackend,
        confirmInterruptGeneration,
        stopAndUnload,
    ]);

    const handleSaveModelConfig = useCallback(
        async (updated: ModelInfo) => {
            dispatch(updateCustomModel(updated));
            await saveCustomModel(updated);
            if (updated.id === loadedModelId) {
                await prepareModelTools(updated.supportsFunctionCalling);
            }
            notifyAlert('Settings Saved', `Capabilities for "${updated.name}" have been updated.`);
        },
        [dispatch, loadedModelId],
    );

    const handleCloseConfigModal = useCallback(() => {
        setConfiguringModel(null);
    }, []);

    const handleRunBenchmark = useCallback(
        async (model: ModelInfo) => {
            if (benchmarkingModelId || lifecycleBusyRef.current) return;
            const modelPath = modelStatuses[model.id]?.localPath || model.fileName;
            const concreteBackend =
                resolveBackendChain(
                    modelPath,
                    ((loadedModelId === model.id ? activeBackend : null) || preferredBackend) as BackendType,
                    model.supportedBackends,
                )[0] || 'CPU';
            setBenchmarkingModelId(model.id);
            try {
                if (loadedModelId) {
                    const proceed = await confirmInterruptGeneration('Benchmarking');
                    if (!proceed) return;
                    await stopAndUnload();
                }
                const res = await LLMService.runBenchmark({
                    modelPath,
                    backend: concreteBackend,
                    prefillTokens: 64,
                    decodeTokens: 64,
                    maxTokens: Math.min(contextCap, model.maxContextLength || contextCap),
                });
                setBenchmarkResult({ modelId: model.id, res });
                saveBenchmarkRun({
                    modelId: model.id,
                    modelName: model.name,
                    backend: concreteBackend,
                    presetId: 'balanced',
                    prefillTokens: 64,
                    decodeTokens: 64,
                    maxTokens: Math.min(contextCap, model.maxContextLength || contextCap),
                    prefillTokPerSec: res.lastPrefillTokensPerSecond || 0,
                    decodeTokPerSec: res.lastDecodeTokensPerSecond || 0,
                    ttftMs: Math.round((res.timeToFirstTokenInSecond || 0) * 1000),
                }).catch(() => {});
            } catch (err: any) {
                notifyAlert('Benchmark Failed', err?.message || 'Native benchmark unavailable on this model.');
            } finally {
                setBenchmarkingModelId(null);
            }
        },
        [
            activeBackend,
            benchmarkingModelId,
            confirmInterruptGeneration,
            contextCap,
            loadedModelId,
            modelStatuses,
            preferredBackend,
            stopAndUnload,
        ],
    );

    const handleDownloadHfFile = useCallback(
        async ({ repoId, file }: { repoId: string; file: HfModelFileEntry }) => {
            if (file.isRunnableOnLiteRtLm === false || file.filename.toLowerCase().endsWith('.task')) {
                notifyAlert(
                    'Unsupported .task Format',
                    'MediaPipe .task bundles are not compatible with LiteRT-LM 0.20.0. Choose a .litertlm file instead.',
                );
                return;
            }
            const baseFile = file.filename.split('/').pop() || file.filename;
            const existing = allModels.find(
                (m) => m.fileName.toLowerCase() === baseFile.toLowerCase() || m.url === file.downloadUrl,
            );
            if (existing) {
                await handleDownload(existing);
                return;
            }
            const inferred = inferModelCapabilities(baseFile);
            const sizeMb = Math.max(1, Math.round(file.sizeBytes / (1024 * 1024)));
            const sizeLabel = sizeMb >= 1024 ? `${(sizeMb / 1024).toFixed(2)} GB` : `${sizeMb} MB`;
            const customModel: ModelInfo = {
                id: `hf-${repoId.replace(/[^a-zA-Z0-9]/g, '-')}-${Date.now()}`,
                name: baseFile.replace(/\.(litertlm|task)$/i, ''),
                size: sizeLabel,
                description: `Downloaded from Hugging Face (${repoId}).`,
                url: file.downloadUrl,
                fileName: baseFile,
                badge: 'HF Hub',
                tag: 'hf-hub',
                supportsVision: inferred.supportsVision ?? false,
                supportsAudio: inferred.supportsAudio ?? false,
                supportsThinking: inferred.supportsThinking ?? false,
                supportedBackends: inferred.supportedBackends || ['GPU', 'CPU'],
                maxContextLength: inferred.maxContextLength || 4096,
                quantization: inferred.quantization,
                isEmbedding: inferred.isEmbedding ?? false,
                isCoder: inferred.isCoder ?? false,
                isInstruct: inferred.isInstruct ?? true,
                supportsFunctionCalling: inferred.supportsFunctionCalling ?? false,
                isDraftModel: false,
                isASR: inferred.isASR ?? false,
            };
            dispatch(addCustomModel(customModel));
            await saveCustomModel(customModel);
            await handleDownload(customModel);
        },
        [allModels, dispatch, handleDownload],
    );

    const handleSelectBackend = useCallback(
        (backend: BackendType) => {
            dispatch(setPreferredBackend(backend));
        },
        [dispatch],
    );

    const displayedModels = useMemo(() => {
        return allModels
            .filter((m) => {
                const matchesBackend =
                    preferredBackend === 'AUTO' ||
                    m.supportedBackends.includes(preferredBackend as BackendType);
                if (!matchesBackend) return false;

                switch (activeCategory) {
                    case 'ready': {
                        const s = modelStatuses[m.id]?.status;
                        return (
                            s === 'downloaded' ||
                            s === 'loaded' ||
                            s === 'loading' ||
                            s === 'downloading' ||
                            s === 'paused'
                        );
                    }
                    case 'vision':
                        return m.supportsVision || Boolean(m.isOCR);
                    case 'coder':
                        return m.isCoder;
                    case 'reasoning':
                        return m.supportsThinking;
                    case 'audio':
                        return m.supportsAudio || Boolean(m.isASR);
                    case 'all':
                    default:
                        return true;
                }
            })
            .sort((a, b) => {
                const statusA = modelStatuses[a.id]?.status || 'not_downloaded';
                const statusB = modelStatuses[b.id]?.status || 'not_downloaded';

                const isDownloadedA =
                    statusA === 'downloaded' ||
                    statusA === 'loading' ||
                    statusA === 'loaded';
                const isDownloadedB =
                    statusB === 'downloaded' ||
                    statusB === 'loading' ||
                    statusB === 'loaded';

                if (isDownloadedA && !isDownloadedB) return -1;
                if (!isDownloadedA && isDownloadedB) return 1;
                return 0;
            });
    }, [allModels, preferredBackend, activeCategory, modelStatuses]);

    const primaryInk = theme.colors.text;
    const mutedInk = theme.colors.secondaryText;
    const invertedInk = theme.colors.solidInk;

    const themeStyles = useMemo<MonochromeSheetTheme>(() => ({
        iconWell: {
            backgroundColor: theme.colors.surfacePill,
            borderColor: theme.colors.border,
        },
        cardIdle: {
            backgroundColor: theme.colors.card,
            borderColor: theme.colors.border,
        },
        cardLoaded: {
            backgroundColor: theme.colors.surfaceActive,
            borderColor: theme.colors.borderActive,
        },
        pillSubtle: {
            backgroundColor: theme.colors.surfacePill,
            borderColor: theme.colors.border,
        },
        lifecycleBoxLoaded: {
            backgroundColor: isDark
                ? 'rgba(255, 255, 255, 0.08)'
                : 'rgba(9, 10, 13, 0.055)',
            borderColor: isDark
                ? 'rgba(255, 255, 255, 0.24)'
                : 'rgba(9, 10, 13, 0.18)',
        },
        pillSolid: {
            backgroundColor: theme.colors.solidBg,
            borderColor: theme.colors.solidBg,
        },
        pillSolidText: {
            color: invertedInk,
        },
        primaryText: {
            color: primaryInk,
        },
        secondaryText: {
            color: mutedInk,
        },
        outlineButton: {
            backgroundColor: theme.colors.surfaceSubtle,
            borderColor: theme.colors.borderStrong,
        },
        divider: {
            borderTopColor: theme.colors.divider,
        },
        dotActive: {
            backgroundColor: invertedInk,
        },
        dotMuted: {
            backgroundColor: primaryInk,
        },
        errorBanner: {
            backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(9, 10, 13, 0.06)',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(9, 10, 13, 0.3)',
        },
    }), [invertedInk, isDark, mutedInk, primaryInk, theme.colors]);

    const listPadStyle = useMemo(
        () => ({ paddingBottom: Math.max(insets.bottom + 12, 20) }),
        [insets.bottom],
    );

    const getImportBtnStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.importPillBtn,
            themeStyles.pillSubtle,
            pressed ? styles.pressableDimmed : null,
        ],
        [themeStyles.pillSubtle],
    );

    const keyExtractor = useCallback((item: ModelInfo) => item.id, []);

    const renderModelItem = useCallback(
        ({ item }: { item: ModelInfo }) => {
            const modelState: ModelState = modelStatuses[item.id] || {
                status: 'not_downloaded',
                progress: 0,
            };
            const estBytes =
                modelState.totalBytes ||
                parseModelSizeBytes(item.size);
            const ramFitLevel: MemoryFitLevel = ramSnapshot
                ? evaluateModelFitFromSnapshot(ramSnapshot, {
                    fileSizeBytes: estBytes,
                    contextLength: contextCap,
                    isVision: item.supportsVision,
                    isAudio: item.supportsAudio,
                }).fit
                : 'unknown';
            const compat = deviceCaps
                ? evaluateRemoteModelCompatibility(
                    {
                        fileName: item.fileName,
                        sizeBytes: estBytes,
                        supportedBackends: item.supportedBackends,
                        maxContextLength: item.maxContextLength,
                        supportsVision: item.supportsVision,
                        supportsAudio: item.supportsAudio,
                        isEmbedding: item.isEmbedding,
                        isASR: item.isASR,
                        isOCR: item.isOCR,
                        isDraftModel: item.isDraftModel,
                        isExperimental: item.isExperimental,
                    },
                    deviceCaps,
                    ramSnapshot,
                    deviceCaps.freeDiskBytes,
                    { contextCap },
                )
                : null;
            const compatDetail = compat
                ? [...compat.blockers, ...compat.warnings].map((i) => i.message).join('\n') || null
                : null;

            return (
                <ModelItem
                    model={item}
                    modelState={modelState}
                    activeBackend={item.id === loadedModelId ? activeBackend : null}
                    onDownload={handleDownload}
                    onPauseDownload={handlePauseDownload}
                    onResumeDownload={handleResumeDownload}
                    onCancelDownload={handleCancelDownload}
                    onLoad={handleLoad}
                    onUnload={handleUnload}
                    onDelete={handleDelete}
                    onExport={handleExportModel}
                    onInfo={setDetailsModel}
                    onConfigure={setConfiguringModel}
                    onBenchmark={handleRunBenchmark}
                    benchmarkingModelId={benchmarkingModelId}
                    benchmarkResult={benchmarkResult}
                    ramFitLevel={ramFitLevel}
                    compatBadge={compat?.badgeLabel ?? null}
                    compatDetail={compatDetail}
                    preferredBackend={preferredBackend}
                    loadingBackend={item.id === loadingModelId ? loadingBackend : null}
                    isUnloading={unloadingModelId === item.id}
                    isCustomModel={customModelIds.has(item.id)}
                    exportProgress={exportState?.modelId === item.id ? exportState.progress : null}
                    isOtherLoading={!!loadingModelId && loadingModelId !== item.id}
                    isVisualActive={visible && isAppActive}
                    isTablet={isTablet}
                    isDark={isDark}
                    primaryInk={primaryInk}
                    mutedInk={mutedInk}
                    invertedInk={invertedInk}
                    themeStyles={themeStyles}
                />
            );
        },
        [
            modelStatuses,
            loadedModelId,
            activeBackend,
            handleDownload,
            handlePauseDownload,
            handleResumeDownload,
            handleCancelDownload,
            handleLoad,
            handleUnload,
            handleDelete,
            handleExportModel,
            preferredBackend,
            loadingBackend,
            unloadingModelId,
            customModelIds,
            exportState,
            loadingModelId,
            visible,
            isAppActive,
            isTablet,
            isDark,
            primaryInk,
            mutedInk,
            invertedInk,
            themeStyles,
            ramSnapshot,
            deviceCaps,
            contextCap,
            handleRunBenchmark,
            benchmarkingModelId,
            benchmarkResult,
        ],
    );

    const renderEmptyState = useMemo(
        () => (
            <View style={[styles.emptyCard, themeStyles.cardIdle]}>
                <Text style={[styles.emptyTitle, themeStyles.primaryText]}>
                    No models found
                </Text>
                <Text style={[styles.emptySubtitle, themeStyles.secondaryText]}>
                    {activeCategory === 'ready'
                        ? 'Try another search, show all models, or import a .litertlm file.'
                        : 'Try another search or show all models.'}
                </Text>
                <View style={styles.emptyActionRow}>
                    {activeCategory !== 'all' ? (
                        <Pressable
                            onPress={handleShowAllModels}
                            style={[styles.emptyBtn, themeStyles.pillSolid]}>
                            <Text style={[styles.primaryActionText, themeStyles.pillSolidText]}>
                                Show all models
                            </Text>
                        </Pressable>
                    ) : null}
                    <Pressable
                        onPress={handleImportButtonPress}
                        style={[styles.emptyBtn, themeStyles.outlineButton]}>
                        <Text style={[styles.outlineActionText, themeStyles.primaryText]}>
                            {copyingModel ? 'Cancel import' : 'Import .litertlm'}
                        </Text>
                    </Pressable>
                </View>
            </View>
        ),
        [
            activeCategory,
            copyingModel,
            handleImportButtonPress,
            handleShowAllModels,
            themeStyles.cardIdle,
            themeStyles.outlineButton,
            themeStyles.pillSolid,
            themeStyles.pillSolidText,
            themeStyles.primaryText,
            themeStyles.secondaryText,
        ],
    );

    const handleCloseDetailsModal = useCallback(() => {
        setDetailsModel(null);
    }, []);

    const detailsContext = useMemo(() => {
        if (!detailsModel) return null;
        const st = modelStatuses[detailsModel.id];
        const estBytes = st?.totalBytes || parseModelSizeBytes(detailsModel.size);
        const ramFit = ramSnapshot
            ? evaluateModelFitFromSnapshot(ramSnapshot, {
                  fileSizeBytes: estBytes,
                  contextLength: contextCap,
                  isVision: detailsModel.supportsVision,
                  isAudio: detailsModel.supportsAudio,
              })
            : null;
        const compat = deviceCaps
            ? evaluateRemoteModelCompatibility(
                  {
                      fileName: detailsModel.fileName,
                      sizeBytes: estBytes,
                      supportedBackends: detailsModel.supportedBackends,
                      maxContextLength: detailsModel.maxContextLength,
                      supportsVision: detailsModel.supportsVision,
                      supportsAudio: detailsModel.supportsAudio,
                      isEmbedding: detailsModel.isEmbedding,
                      isASR: detailsModel.isASR,
                      isOCR: detailsModel.isOCR,
                      isDraftModel: detailsModel.isDraftModel,
                      isExperimental: detailsModel.isExperimental,
                  },
                  deviceCaps,
                  ramSnapshot,
                  deviceCaps.freeDiskBytes,
                  { contextCap },
              )
            : null;
        return { st, ramFit, compat };
    }, [contextCap, detailsModel, deviceCaps, modelStatuses, ramSnapshot]);

    const numColumns = isTablet ? 2 : 1;

    return (
        <>
            <FrostedModalSheet
                visible={visible}
                onDismiss={closeModal}
                title="Models"
                subtitle={`${allModels.length} Available · ${downloadedCount} Downloaded`}
                sheetTestID="models-modal-sheet"
                dismissLabel="Dismiss Models Modal"
                closeAccessibilityLabel="Close Models Modal"
                tabletMaxWidth={880}
                maxHeightRatio={isTablet ? 0.86 : 0.88}
                fillHeight
                contentStyle={styles.sheetBodyContent}
                headerRightSlot={
                    <Pressable
                        hitSlop={8}
                        onPress={handleImportButtonPress}
                        accessibilityRole="button"
                        accessibilityLabel={copyingModel ? 'Cancel import' : 'Import Model'}
                        style={getImportBtnStyle}>
                        <ImportIcon color={primaryInk} size={14} />
                        <Text style={[styles.importPillText, themeStyles.primaryText]}>
                            {copyingModel ? 'Cancel import' : '+ Import'}
                        </Text>
                    </Pressable>
                }
                subHeaderSlot={
                    <>
                        <View style={styles.quickActionsRow}>
                            <Pressable
                                hitSlop={6}
                                testID="models-api-server-btn"
                                onPress={() => setApiServerVisible(true)}
                                accessibilityRole="button"
                                accessibilityLabel="Open API Server Controls"
                                style={[styles.quickActionPill, themeStyles.pillSubtle]}>
                                <Text numberOfLines={1} style={[styles.quickActionText, themeStyles.primaryText]}>
                                    API Servers
                                </Text>
                            </Pressable>

                            <Pressable
                                hitSlop={6}
                                testID="models-benchmark-suite-btn"
                                onPress={() => setBenchSuiteVisible(true)}
                                accessibilityRole="button"
                                accessibilityLabel="Open Benchmark Suite"
                                style={[styles.quickActionPill, themeStyles.pillSubtle]}>
                                <Text numberOfLines={1} style={[styles.quickActionText, themeStyles.primaryText]}>
                                    Benchmarks
                                </Text>
                            </Pressable>

                            <Pressable
                                hitSlop={6}
                                onPress={() => setHfModalVisible(true)}
                                accessibilityRole="button"
                                accessibilityLabel="Browse Hugging Face Hub"
                                style={[styles.quickActionPill, themeStyles.pillSubtle]}>
                                <Text numberOfLines={1} style={[styles.quickActionText, themeStyles.primaryText]}>
                                    HF Hub
                                </Text>
                            </Pressable>
                        </View>

                        {/* Sliding Monochrome Backend Selector */}
                        <View style={styles.controlsSection}>
                            <MonochromeSegmentedPills
                                options={BACKEND_OPTIONS}
                                selectedKey={preferredBackend}
                                onSelect={handleSelectBackend}
                                isDark={isDark}
                                accessibilityLabel="Hardware Acceleration Backend"
                            />
                            <Text
                                numberOfLines={1}
                                style={[styles.backendHintText, themeStyles.secondaryText]}>
                                {BACKEND_DESC_MAP[preferredBackend] || BACKEND_DESC_MAP.AUTO}
                            </Text>

                            {/* Scrollable Category Filter Pills */}
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                style={styles.filterStripScroll}
                                contentContainerStyle={styles.filterStripContent}>
                                {CATEGORY_OPTIONS.map((option) => (
                                    <SelectableChip
                                        key={option.key}
                                        label={option.label}
                                        selected={activeCategory === option.key}
                                        compact
                                        accessibilityRole="tab"
                                        accessibilityLabel={`${option.label} models filter`}
                                        onPress={() => handleSelectCategory(option.key)}
                                    />
                                ))}
                            </ScrollView>
                        </View>
                    </>
                }>
                {/* Virtualized Model Cards List / Tablet Grid */}
                <Reanimated.View style={[styles.listWrapper, listDropAnimStyle]}>
                    <FlatList
                        key={isTablet ? 'models-tablet-grid' : 'models-phone-list'}
                        testID="models-flat-list"
                        style={styles.flatListRoot}
                        data={displayedModels}
                        keyExtractor={keyExtractor}
                        renderItem={renderModelItem}
                        numColumns={numColumns}
                        columnWrapperStyle={isTablet ? styles.tabletColumnRow : undefined}
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={[
                            styles.listContent,
                            listPadStyle,
                        ]}
                        ListEmptyComponent={renderEmptyState}
                        initialNumToRender={8}
                        maxToRenderPerBatch={8}
                        windowSize={5}
                    />
                </Reanimated.View>
            </FrostedModalSheet>

            <CustomModelConfigModal
                visible={!!configuringModel}
                model={configuringModel}
                modelPath={
                    configuringModel
                        ? modelStatuses[configuringModel.id]?.localPath || configuringModel.fileName
                        : undefined
                }
                onClose={handleCloseConfigModal}
                onSave={handleSaveModelConfig}
            />

            <ModelDetailsModal
                visible={!!detailsModel}
                model={detailsModel}
                modelPath={
                    detailsModel
                        ? detailsContext?.st?.localPath || detailsModel.fileName
                        : undefined
                }
                modelState={detailsContext?.st}
                activeBackend={
                    detailsModel && detailsModel.id === loadedModelId ? activeBackend : null
                }
                ramFit={detailsContext?.ramFit ?? null}
                compatBadge={detailsContext?.compat?.badgeLabel ?? null}
                compatBlockers={detailsContext?.compat?.blockers}
                compatWarnings={detailsContext?.compat?.warnings}
                compatRemediations={
                    detailsContext?.compat?.blockers.length
                        ? ['Pick a compatible .litertlm variant matching your device hardware.']
                        : undefined
                }
                deviceCaps={deviceCaps}
                isCustomModel={detailsModel ? customModelIds.has(detailsModel.id) : false}
                onClose={handleCloseDetailsModal}
                onConfigure={setConfiguringModel}
            />

            <HfHubBrowserModal
                visible={hfModalVisible}
                initialRepoId={initialHfRepoId}
                onClose={() => {
                    setHfModalVisible(false);
                    onClearInitialHfRepo?.();
                }}
                onDownloadHfFile={handleDownloadHfFile}
            />

            <DiagnosticsBenchmarkModal
                visible={benchSuiteVisible}
                onClose={() => setBenchSuiteVisible(false)}
                initialTab="benchmarks"
            />

            <ApiServerModal
                visible={apiServerVisible}
                onClose={() => setApiServerVisible(false)}
                initialTab="remote"
            />
        </>
    );
};

const styles = StyleSheet.create({
    sheetBodyContent: {
        paddingHorizontal: 18,
    },
    quickActionsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: 8,
        paddingHorizontal: 18,
        paddingBottom: 10,
    },
    quickActionPill: {
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderRadius: 16,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    quickActionText: {
        fontSize: 12,
        fontWeight: '600',
    },
    importPillBtn: {
        paddingVertical: 8,
        paddingHorizontal: 13,
        borderRadius: 18,
        borderWidth: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
    },
    importPillText: {
        fontSize: 13,
        fontWeight: '600',
    },
    controlsSection: {
        gap: 8,
        paddingHorizontal: 18,
        marginBottom: 10,
    },
    backendHintText: {
        fontSize: 11,
        fontWeight: '500',
        paddingHorizontal: 2,
    },
    filterStripScroll: {
        flexGrow: 0,
        flexShrink: 0,
    },
    filterStripContent: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingVertical: 2,
        paddingRight: 16,
    },
    listWrapper: {
        flex: 1,
    },
    flatListRoot: {
        flex: 1,
    },
    listContent: {
        gap: 12,
        paddingTop: 4,
    },
    tabletColumnRow: {
        justifyContent: 'space-between',
        gap: 14,
    },
    modelCard: {
        borderRadius: 20,
        borderWidth: 1,
        padding: 15,
    },
    modelCardTabletSlot: {
        flex: 1,
        maxWidth: '48.8%',
    },
    cardHeaderRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 11,
    },
    iconWell: {
        width: 40,
        height: 40,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    cardTitleCol: {
        flex: 1,
        minWidth: 0,
        gap: 5,
    },
    modelName: {
        fontSize: 16,
        fontWeight: '700',
        lineHeight: 20,
        letterSpacing: -0.2,
    },
    statusTagRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 5,
    },
    statusBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
    },
    statusBadgeDot: {
        width: 5,
        height: 5,
        borderRadius: 2.5,
    },
    statusBadgeText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.3,
    },
    rightMetaCol: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flexShrink: 0,
    },
    sizePill: {
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
    },
    sizePillText: {
        fontSize: 11,
        fontWeight: '600',
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    modelDescription: {
        fontSize: 13,
        lineHeight: 18,
        marginTop: 10,
    },
    capabilitiesWrap: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 5,
        marginTop: 9,
    },
    capabilityChip: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 7,
        borderWidth: 1,
    },
    capabilityChipText: {
        fontSize: 11,
        fontWeight: '600',
    },
    fileMetaRow: {
        marginTop: 10,
        paddingTop: 8,
        borderTopWidth: StyleSheet.hairlineWidth,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    fileNameText: {
        flex: 1,
        minWidth: 0,
        fontSize: 11,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    errorBanner: {
        marginTop: 8,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 10,
        borderWidth: 1,
    },
    errorText: {
        fontSize: 12,
        fontWeight: '600',
    },
    actionContainer: {
        marginTop: 12,
    },
    outlineActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        minHeight: 40,
        paddingHorizontal: 14,
        borderRadius: 999,
        borderWidth: 1,
    },
    outlineActionText: {
        fontSize: 13,
        fontWeight: '600',
    },
    primaryActionBtn: {
        flex: 1,
        minWidth: 0,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 7,
        minHeight: 40,
        paddingHorizontal: 14,
        borderRadius: 999,
        borderWidth: 1,
    },
    primaryActionText: {
        fontSize: 13,
        fontWeight: '700',
    },
    footerActionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    loadedActionGroup: {
        gap: 8,
    },
    circleActionBtn: {
        width: 38,
        height: 38,
        borderRadius: 19,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    progressSection: {
        gap: 7,
    },
    progressHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
    },
    progressTitle: {
        fontSize: 13,
        fontWeight: '600',
    },
    transferBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 1,
    },
    transferDotMuted: {
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    transferBadgeText: {
        fontSize: 11,
        fontWeight: '600',
    },
    progressPercentText: {
        fontSize: 13,
        fontWeight: '700',
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    telemetryRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 6,
    },
    subProgressText: {
        fontSize: 11,
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
    },
    transferActionsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginTop: 2,
    },
    transferHalfBtn: {
        flex: 1,
        minHeight: 38,
        borderRadius: 999,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 12,
    },
    lifecycleProgressBox: {
        borderRadius: 14,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingTop: 9,
        paddingBottom: 7,
        gap: 4,
    },
    lifecycleHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    lifecycleTitleText: {
        fontSize: 13,
        fontWeight: '600',
        flexShrink: 0,
    },
    lifecycleMetaText: {
        fontSize: 11,
        fontWeight: '500',
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        flexShrink: 1,
        textAlign: 'right',
    },
    exportProgressWrap: {
        marginTop: 8,
        gap: 4,
    },
    disabledButton: {
        opacity: 0.42,
    },
    pressableDimmed: {
        opacity: 0.72,
    },
    emptyCard: {
        borderRadius: 20,
        borderWidth: 1,
        padding: 22,
        alignItems: 'center',
        gap: 8,
        marginTop: 8,
    },
    emptyTitle: {
        fontSize: 16,
        fontWeight: '700',
    },
    emptySubtitle: {
        fontSize: 13,
        lineHeight: 19,
        textAlign: 'center',
    },
    emptyActionRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'center',
        gap: 10,
        marginTop: 6,
    },
    emptyBtn: {
        minHeight: 38,
        paddingHorizontal: 16,
        borderRadius: 999,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
});

export default memo(ModelSelectorModal);
