import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {
    AppState,
    BackHandler,
    FlatList,
    Modal,
    NativeModules,
    PanResponder,
    Platform,
    Pressable,
    Share,
    StyleSheet,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';
import { notifyAlert, showAppToast } from '../services/appNotificationService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDispatch, useSelector } from 'react-redux';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { useTheme } from '../theme/ThemeProvider';
import { brand } from '../branding/brandConfig';
import { useAppTranslation } from '../i18n';
import BrandLogo from './BrandLogo';
import { toggleTheme } from '../store/slices/themeSlice';
import { RootState } from '../store/store';
import { AVAILABLE_MODELS } from '../store/slices/llmSlice';
import LLMService from '../services/llmService';
import { CloseIcon, PlusIcon } from './SharedIcons';
import {
    ChatSession,
    ChatSessionSummary,
    deleteSession,
    duplicateSession,
    exportSelectedSessionsArchiveJson,
    formatSessionAsMarkdown,
    isUntitledSession,
    loadSessionById,
    loadSessionIndex,
    loadSessions,
    renameSession,
    searchSessions,
    subscribeSessionChanges,
    toggleArchiveSession,
    togglePinSession,
} from '../services/chatStorageService';
import {
    DEFAULT_REMOTE_SERVERS_STATE,
    loadRemoteServersState,
    subscribeRemoteServersChanged,
    type RemoteServerConfigState,
} from '../services/remoteServerService';
import { getToolsEnabled, subscribeToolsEnabled } from '../agentCore/toolRuntime';
import { DEFAULT_PERSONALIZATION_STATE } from '../services/personalizationService';
import NativeMemory from '../native/turbo_modules/Memory/NativeMemory';
import FluidProgressBar from './FluidProgressBar';
import { isTabletWidth } from '../theme/breakpoints';

// ── Static Device Information ───────────────────────────────────────
const getDeviceName = (): string => {
    const deviceManufacturer = (Platform.constants as any)?.Brand || (Platform.OS === 'ios' ? 'Apple' : '');
    const model =
        (Platform.constants as any)?.Model ||
        (Platform.OS === 'ios' ? 'iPhone' : 'Android Device');
    const formattedBrand = deviceManufacturer
        ? `${deviceManufacturer.charAt(0).toUpperCase()}${deviceManufacturer.slice(1).toLowerCase()} `
        : '';
    return `${formattedBrand}${model}`;
};

const getDeviceSubtitle = (): string => {
    if (Platform.OS === 'android') {
        const release = (Platform.constants as any)?.Release || Platform.Version;
        return `Android ${release}`;
    }
    return `iOS ${Platform.Version}`;
};

const REAL_DEVICE_NAME = getDeviceName();
const REAL_DEVICE_SUBTITLE = getDeviceSubtitle();
const GLASS_SHEEN_START = { x: 0.5, y: 0 };
const GLASS_SHEEN_END = { x: 0.5, y: 1 };

// ── Monochrome Vector Icons (Memoized) ──────────────────────────────

const MemoryChipIcon = memo(({ color, size = 18 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect x={4} y={4} width={16} height={16} rx={2} stroke={color} strokeWidth={2} />
        <Rect x={8} y={8} width={8} height={8} rx={1} stroke={color} strokeWidth={1.5} />
        <Path
            d="M1 9h3M1 15h3M20 9h3M20 15h3M9 1v3M15 1v3M9 20v3M15 20v3"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
        />
    </Svg>
));

const AnalyticsIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
            d="M18 20V10M12 20V4M6 20v-6"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
        />
    </Svg>
));

const DevicePhoneIcon = memo(({ color, size = 15 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Rect x={5} y={2} width={14} height={20} rx={2} stroke={color} strokeWidth={2} />
        <Path d="M12 18h.01" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
));

const ThemeSunMoonIcon = memo(
    ({ color, isDark, size = 18 }: { color: string; isDark: boolean; size?: number }) => (
        <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
            {isDark ? (
                <Path
                    d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"
                    stroke={color}
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            ) : (
                <G stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                    <Circle cx={12} cy={12} r={5} />
                    <Path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42" />
                </G>
            )}
        </Svg>
    ),
);

const ChatBubbleIcon = memo(({ color, size = 16 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
            d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
        />
    </Svg>
));

const SettingsGearIcon = memo(({ color, size = 18 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx={12} cy={12} r={3} stroke={color} strokeWidth={2} />
        <Path
            d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
        />
    </Svg>
));

const SearchLensIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx={11} cy={11} r={7} stroke={color} strokeWidth={2} />
        <Path d="M20 20l-3.5-3.5" stroke={color} strokeWidth={2} strokeLinecap="round" />
    </Svg>
));

const PinGlyphIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Path
            d="M15 4l5 5-3.5 3.5L17 17l-4.5-4.5L7 18l-1-1 5.5-5.5L7 7l4.5.5L15 4z"
            stroke={color}
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
        />
    </Svg>
));

const MoreHorizontalIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx={6} cy={12} r={1.6} fill={color} />
        <Circle cx={12} cy={12} r={1.6} fill={color} />
        <Circle cx={18} cy={12} r={1.6} fill={color} />
    </Svg>
));

const PersonalizeUserIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none">
        <Circle cx={12} cy={8} r={4} stroke={color} strokeWidth={1.8} />
        <Path d="M5 20a7 7 0 0 1 14 0" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
));

// ── Types ───────────────────────────────────────────────────────────

type HistoryFilter = 'all' | 'pinned' | 'archived';

interface ChatItemData {
    id: string;
    title: string;
    time: string;
    pinned?: boolean;
    archived?: boolean;
    isActive?: boolean;
}

type DrawerHistoryEntry =
    | { kind: 'header'; id: string; title: string; badge: string }
    | { kind: 'chat'; id: string; chat: ChatItemData };

export interface DrawerMenuProps {
    isVisible: boolean;
    onClose: () => void;
    onOpenSettings?: () => void;
    onOpenPersonalization?: () => void;
    onNewChat?: () => void;
    onNewIncognitoChat?: () => void;
    onOpenModelSelector?: () => void;
    activeSessionId?: string | null;
    onSelectSession?: (sessionId: string) => void;
    onDeleteSession?: (sessionId: string) => void;
}

interface RealMemoryTelemetry {
    totalGB: number;
    usedGB: number;
    availGB: number;
    usedPercentage: number;
    isLowMemory: boolean;
    isFromNative: boolean;
    freeDiskGB: number | null;
    tokenCount: number;
    maxTokens: number;
}

interface DrawerThemeStyles {
    backdropBg: object;
    drawerSurface: object;
    subSurface: object;
    pillSubtle: object;
    pillSolid: object;
    pillSolidText: object;
    primaryText: object;
    secondaryText: object;
    chatActiveRow: object;
    accentBar: object;
    dotActive: object;
    dotStandby: object;
    footerDivider: object;
}

// ── Isolated UI-Thread Breathing Pulse Indicator ────────────────────

const NeuralPulseDot = memo(
    ({ active, dotStyle }: { active: boolean; dotStyle: object }) => {
        const pulseSV = useSharedValue(0.45);

        useEffect(() => {
            if (!active) {
                cancelAnimation(pulseSV);
                pulseSV.value = 0.45;
                return;
            }
            pulseSV.value = withRepeat(
                withSequence(
                    withTiming(1, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
                    withTiming(0.35, { duration: 1000, easing: Easing.inOut(Easing.ease) }),
                ),
                -1,
                false,
            );
            return () => {
                cancelAnimation(pulseSV);
            };
        }, [active, pulseSV]);

        const pulseAnimStyle = useAnimatedStyle(
            () => ({ opacity: pulseSV.value }),
            [],
        );

        return <Reanimated.View style={[styles.neuralPulseDot, dotStyle, pulseAnimStyle]} />;
    },
);

// ── Isolated Telemetry & Device Footer (Prevents 2s Parent Re-Renders) ───

interface DrawerTelemetryFooterProps {
    isPollActive: boolean;
    isDark: boolean;
    primaryInk: string;
    mutedInk: string;
    activeDisplayModelName: string;
    activeDisplayModelSize?: string;
    isModelActiveInMemory: boolean;
    realHardwareLabel: string;
    webToolsEnabled: boolean;
    personalizationLabel: string;
    personalizationBadge: string;
    themeStyles: DrawerThemeStyles;
    onToggleTheme: () => void;
    onOpenSettings: () => void;
    onOpenPersonalization?: () => void;
}

const DrawerTelemetryFooter = memo(
    ({
        isPollActive,
        isDark,
        primaryInk,
        mutedInk,
        activeDisplayModelName,
        activeDisplayModelSize,
        isModelActiveInMemory,
        realHardwareLabel,
        webToolsEnabled,
        personalizationLabel,
        personalizationBadge,
        themeStyles,
        onToggleTheme,
        onOpenSettings,
        onOpenPersonalization,
    }: DrawerTelemetryFooterProps) => {
        const [telemetry, setTelemetry] = useState<RealMemoryTelemetry>({
            totalGB: 0,
            usedGB: 0,
            availGB: 0,
            usedPercentage: 0,
            isLowMemory: false,
            isFromNative: false,
            freeDiskGB: null,
            tokenCount: 0,
            maxTokens: 4096,
        });

        useEffect(() => {
            if (!isPollActive) return;

            let isCancelled = false;
            let intervalId: ReturnType<typeof setInterval> | null = null;

            const fetchRealTelemetry = async () => {
                let totalMemBytes = 0;
                let availMemBytes = 0;
                let usedMemBytes = 0;
                let isLowMem = false;
                let fromNative = false;

                try {
                    const memInfo = NativeMemory?.getMemoryInfo
                        ? await NativeMemory.getMemoryInfo()
                        : await NativeModules.DeviceMemory?.getMemoryInfo?.();
                    if (memInfo && memInfo.totalBytes > 0) {
                        totalMemBytes = memInfo.totalBytes;
                        availMemBytes = memInfo.availableBytes;
                        usedMemBytes = memInfo.usedBytes;
                        isLowMem = !!memInfo.isLowMemory;
                        fromNative = true;
                    }
                } catch {
                    // DeviceMemory not available
                }

                let tokenCount = 0;
                let maxTokens = 4096;
                try {
                    const contextUsage = await LLMService.getContextUsage();
                    if (contextUsage) {
                        tokenCount = contextUsage.tokenCount || 0;
                        maxTokens = contextUsage.maxTokens || 4096;
                    }
                } catch {
                    // Engine not loaded
                }

                let freeDiskBytes: number | null = null;
                try {
                    const rawDisk = NativeMemory?.getFreeDiskBytes
                        ? await NativeMemory.getFreeDiskBytes()
                        : await NativeModules.DeviceMemory?.getFreeDiskBytes?.();
                    if (typeof rawDisk === 'number' && Number.isFinite(rawDisk) && rawDisk >= 0) {
                        freeDiskBytes = rawDisk;
                    }
                } catch {
                    // Disk space metric optional
                }
                const freeDiskGB =
                    freeDiskBytes != null
                        ? Math.round((freeDiskBytes / (1024 * 1024 * 1024)) * 10) / 10
                        : null;

                if (isCancelled) return;

                if (fromNative && totalMemBytes > 0) {
                    const totalGB = totalMemBytes / (1024 * 1024 * 1024);
                    const availGB = availMemBytes / (1024 * 1024 * 1024);
                    const usedGB = usedMemBytes / (1024 * 1024 * 1024);
                    const usedPct = Math.min(100, Math.max(0, (usedMemBytes / totalMemBytes) * 100));

                    setTelemetry({
                        totalGB: Math.round(totalGB * 10) / 10,
                        usedGB: Math.round(usedGB * 10) / 10,
                        availGB: Math.round(availGB * 10) / 10,
                        usedPercentage: Math.round(usedPct),
                        isLowMemory: isLowMem,
                        isFromNative: true,
                        freeDiskGB,
                        tokenCount,
                        maxTokens,
                    });
                } else {
                    setTelemetry({
                        totalGB: 0,
                        usedGB: 0,
                        availGB: 0,
                        usedPercentage: 0,
                        isLowMemory: false,
                        isFromNative: false,
                        freeDiskGB,
                        tokenCount,
                        maxTokens,
                    });
                }
            };

            fetchRealTelemetry();
            intervalId = setInterval(fetchRealTelemetry, 2000);

            return () => {
                isCancelled = true;
                if (intervalId) {
                    clearInterval(intervalId);
                }
            };
        }, [activeDisplayModelSize, isModelActiveInMemory, isPollActive]);

        const getCircleBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.footerIconButton,
                themeStyles.subSurface,
                pressed ? styles.iconButtonPressed : null,
            ],
            [themeStyles.subSurface],
        );

        return (
            <View style={[styles.footerContainer, themeStyles.footerDivider]}>
                {/* Hardware Telemetry Glass Module */}
                <View style={[styles.telemetryCard, themeStyles.subSurface]}>
                    <View style={styles.telemetryHeaderRow}>
                        <View style={styles.telemetryRamGroup}>
                            <AnalyticsIcon color={primaryInk} size={14} />
                            <Text numberOfLines={1} style={[styles.telemetryRamText, themeStyles.primaryText]}>
                                {telemetry.isFromNative
                                    ? `RAM: ${telemetry.usedGB.toFixed(1)} / ${telemetry.totalGB.toFixed(1)} GB`
                                    : 'RAM: Unavailable'}
                            </Text>
                        </View>
                        <View style={[styles.availBadgePill, themeStyles.pillSubtle]}>
                            <Text numberOfLines={1} style={[styles.telemetryAvailText, themeStyles.primaryText]}>
                                {telemetry.isFromNative
                                    ? (telemetry.freeDiskGB != null
                                        ? `Free: ${telemetry.availGB.toFixed(1)}G · Disk ${telemetry.freeDiskGB.toFixed(1)}G`
                                        : `Free: ${telemetry.availGB.toFixed(1)} GB`)
                                    : (telemetry.freeDiskGB != null
                                        ? `Disk: ${telemetry.freeDiskGB.toFixed(1)} GB`
                                        : 'RAM: --')}
                            </Text>
                        </View>
                    </View>

                    {/* Fluid Monochrome Progress Bar */}
                    <FluidProgressBar
                        progress={telemetry.usedPercentage}
                        active={isModelActiveInMemory && isPollActive}
                        isDark={isDark}
                        testID="drawer-ram-progress"
                    />

                    {/* Active Model Name & RAM State Badge */}
                    <View style={styles.modelDetailRow}>
                        <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[styles.activeModelTitleText, themeStyles.primaryText]}>
                            {activeDisplayModelName}
                        </Text>
                        <View
                            style={[
                                styles.modelLoadedStatusPill,
                                isModelActiveInMemory ? themeStyles.pillSolid : themeStyles.pillSubtle,
                            ]}>
                            <Text
                                numberOfLines={1}
                                style={[
                                    styles.modelLoadedStatusText,
                                    isModelActiveInMemory
                                        ? themeStyles.pillSolidText
                                        : themeStyles.secondaryText,
                                ]}>
                                {isModelActiveInMemory ? 'ACTIVE IN RAM' : 'STANDBY'}
                            </Text>
                        </View>
                    </View>

                    {/* Processor & Web Tools Status Row */}
                    <View style={styles.telemetrySubRow}>
                        <View style={styles.telemetrySubItem}>
                            <View
                                style={[
                                    styles.telemetryPulseDot,
                                    isModelActiveInMemory
                                        ? themeStyles.dotActive
                                        : themeStyles.dotStandby,
                                ]}
                            />
                            <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={[styles.telemetrySubLabel, themeStyles.secondaryText]}>
                                {realHardwareLabel}
                            </Text>
                        </View>
                        <Text
                            numberOfLines={1}
                            style={[styles.telemetryShieldText, themeStyles.secondaryText]}>
                            {webToolsEnabled ? 'Web tools on' : 'Web tools off'}
                        </Text>
                    </View>
                </View>

                {onOpenPersonalization ? (
                    <Pressable
                        testID="drawer-personalization-shortcut"
                        accessibilityRole="button"
                        accessibilityLabel="Open Personalization and Memory"
                        onPress={onOpenPersonalization}
                        style={[styles.personalizationBar, themeStyles.subSurface]}>
                        <View style={styles.personalizationBarLeft}>
                            <PersonalizeUserIcon color={primaryInk} size={14} />
                            <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={[styles.personalizationBarTitle, themeStyles.primaryText]}>
                                {personalizationLabel}
                            </Text>
                        </View>
                        <View style={[styles.navBadgePill, themeStyles.pillSubtle]}>
                            <Text numberOfLines={1} style={[styles.navBadgeText, themeStyles.secondaryText]}>
                                {personalizationBadge}
                            </Text>
                        </View>
                    </Pressable>
                ) : null}

                {/* Device Info & Theme / Settings Quick Controls */}
                <View style={styles.deviceRow}>
                    <View style={styles.deviceInfoGroup}>
                        <View style={[styles.deviceIconCircle, themeStyles.subSurface]}>
                            <DevicePhoneIcon color={primaryInk} size={14} />
                        </View>
                        <View style={styles.deviceTextCol}>
                            <Text numberOfLines={1} style={[styles.deviceNameText, themeStyles.primaryText]}>
                                {REAL_DEVICE_NAME}
                            </Text>
                            <Text numberOfLines={1} style={[styles.deviceEngineText, themeStyles.secondaryText]}>
                                {REAL_DEVICE_SUBTITLE}
                            </Text>
                        </View>
                    </View>

                    <View style={styles.controlButtonsGroup}>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Toggle Theme"
                            style={getCircleBtnStyle}
                            onPress={onToggleTheme}>
                            <ThemeSunMoonIcon color={primaryInk} isDark={isDark} size={16} />
                        </Pressable>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Open Settings"
                            style={getCircleBtnStyle}
                            onPress={onOpenSettings}>
                            <SettingsGearIcon color={mutedInk} size={16} />
                        </Pressable>
                    </View>
                </View>
            </View>
        );
    },
);

// ── Memoized Chat History Row ───────────────────────────────────────

interface DrawerChatItemProps {
    item: ChatItemData;
    primaryInk: string;
    mutedInk: string;
    themeStyles: DrawerThemeStyles;
    onPress: (id: string) => void;
    onOpenActions?: (item: ChatItemData) => void;
    onDelete?: (id: string, title: string) => void;
    selectionMode?: boolean;
    isSelected?: boolean;
    onToggleSelect?: (id: string) => void;
}

const DrawerChatItem = memo(
    ({
        item,
        primaryInk,
        mutedInk,
        themeStyles,
        onPress,
        onOpenActions,
        onDelete,
        selectionMode = false,
        isSelected = false,
        onToggleSelect,
    }: DrawerChatItemProps) => {
        const handlePress = useCallback(() => {
            if (selectionMode) {
                onToggleSelect?.(item.id);
                return;
            }
            onPress(item.id);
        }, [item.id, onPress, onToggleSelect, selectionMode]);

        const handleLongPress = useCallback(() => {
            onOpenActions?.(item);
        }, [item, onOpenActions]);

        const handleActionsPress = useCallback(
            (e: any) => {
                e?.stopPropagation?.();
                onOpenActions?.(item);
            },
            [item, onOpenActions],
        );

        const handleDelete = useCallback(
            (e: any) => {
                e?.stopPropagation?.();
                onDelete?.(item.id, item.title);
            },
            [item.id, item.title, onDelete],
        );

        const getRowStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.chatItem,
                item.isActive || isSelected ? themeStyles.chatActiveRow : styles.chatItemInactive,
                pressed ? styles.chatItemPressed : null,
            ],
            [isSelected, item.isActive, themeStyles.chatActiveRow],
        );

        return (
            <Pressable
                style={getRowStyle}
                onPress={handlePress}
                onLongPress={selectionMode ? undefined : handleLongPress}
                accessibilityState={selectionMode ? { selected: isSelected } : undefined}>
                {item.isActive && !selectionMode ? (
                    <View style={[styles.activeAccentBar, themeStyles.accentBar]} />
                ) : null}
                <View style={styles.chatIconWrapper}>
                    {selectionMode ? (
                        <View
                            style={[
                                styles.selectCheckbox,
                                { borderColor: isSelected ? primaryInk : mutedInk },
                                isSelected ? [styles.selectCheckboxChecked, { backgroundColor: primaryInk }] : null,
                            ]}>
                            {isSelected ? (
                                <Text style={[styles.selectCheckMark, themeStyles.pillSolidText]}>✓</Text>
                            ) : null}
                        </View>
                    ) : item.pinned ? (
                        <PinGlyphIcon color={primaryInk} size={14} />
                    ) : (
                        <ChatBubbleIcon color={item.isActive ? primaryInk : mutedInk} size={15} />
                    )}
                </View>
                <Text
                    style={[
                        styles.chatTitle,
                        item.isActive || isSelected ? themeStyles.primaryText : themeStyles.secondaryText,
                        item.isActive ? styles.chatTitleActive : null,
                    ]}
                    numberOfLines={1}
                    ellipsizeMode="tail">
                    {item.title}
                </Text>
                <Text style={[styles.chatTime, item.isActive ? themeStyles.primaryText : themeStyles.secondaryText]}>
                    {item.time}
                </Text>
                {!selectionMode && onOpenActions ? (
                    <Pressable
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Manage chat ${item.title}`}
                        onPress={handleActionsPress}
                        style={styles.chatDeleteBtn}>
                        <MoreHorizontalIcon size={13} color={mutedInk} />
                    </Pressable>
                ) : null}
                {!selectionMode && onDelete ? (
                    <Pressable
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={`Delete chat ${item.title}`}
                        onPress={handleDelete}
                        style={styles.chatDeleteBtn}>
                        <CloseIcon size={12} color={mutedInk} />
                    </Pressable>
                ) : null}
            </Pressable>
        );
    },
);

const SectionHeader = memo(
    ({ title, badge, colorStyle }: { title: string; badge: string; colorStyle: object }) => (
        <View style={styles.sectionHeaderRow}>
            <Text numberOfLines={1} style={[styles.sectionTitleText, colorStyle]}>
                {title}
            </Text>
            <Text numberOfLines={1} style={[styles.sectionBadgeText, colorStyle]}>
                {badge}
            </Text>
        </View>
    ),
);

// ── Main Monochrome Glass Drawer Component ──────────────────────────

/**
 * Pure Black & White frosted glassmorphic navigation drawer rendered as a
 * persistent GPU-composited Reanimated overlay to eliminate Modal Dialog
 * spawn lag and periodic telemetry re-render jitter.
 */
const DrawerMenu: React.FC<DrawerMenuProps> = ({
    isVisible,
    onClose,
    onOpenSettings,
    onOpenPersonalization,
    onNewChat,
    onNewIncognitoChat,
    onOpenModelSelector,
    activeSessionId,
    onSelectSession,
    onDeleteSession,
}) => {
    const { mode } = useTheme();
    const { t, plural } = useAppTranslation();
    const isDark = mode === 'dark';
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const isTablet = isTabletWidth(width);
    const dispatch = useDispatch();

    const drawerWidth = isTablet
        ? Math.min(390, Math.round(width * 0.44))
        : Math.min(Math.round(width * 0.84), 348);
    const tabletInsetLeft = Math.max(insets.left + 12, 16);
    const closedOffset = -(drawerWidth + (isTablet ? tabletInsetLeft : 0) + 36);

    const closedOffsetRef = useRef(closedOffset);
    closedOffsetRef.current = closedOffset;
    const drawerWidthRef = useRef(drawerWidth);
    drawerWidthRef.current = drawerWidth;

    const [sessions, setSessions] = useState<Array<ChatSessionSummary | ChatSession>>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [historyFilter, setHistoryFilter] = useState<HistoryFilter>('all');
    const [actionTarget, setActionTarget] = useState<ChatItemData | null>(null);
    const [isRenaming, setIsRenaming] = useState(false);
    const [renameDraft, setRenameDraft] = useState('');
    const [isSelectionMode, setIsSelectionMode] = useState(false);
    const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(() => new Set());
    const [isPointerActive, setIsPointerActive] = useState(isVisible);
    const [isOpenSettled, setIsOpenSettled] = useState(isVisible);
    const [isAppActive, setIsAppActive] = useState(
        () => AppState.currentState !== 'background' && AppState.currentState !== 'inactive',
    );
    const [remoteServersState, setRemoteServersState] = useState<RemoteServerConfigState>(
        DEFAULT_REMOTE_SERVERS_STATE,
    );
    const [webToolsEnabled, setWebToolsEnabled] = useState(false);

    useEffect(() => {
        let mounted = true;
        if (typeof loadRemoteServersState === 'function') {
            loadRemoteServersState()
                .then((st) => {
                    if (mounted && st) setRemoteServersState(st);
                })
                .catch(() => {});
        }
        if (typeof getToolsEnabled === 'function') {
            getToolsEnabled()
                .then((enabledVal) => {
                    if (mounted) setWebToolsEnabled(Boolean(enabledVal));
                })
                .catch(() => {});
        }
        const unsubRemote =
            typeof subscribeRemoteServersChanged === 'function'
                ? subscribeRemoteServersChanged((nextState) => {
                      if (mounted && nextState) setRemoteServersState(nextState);
                  })
                : undefined;
        const unsubTools =
            typeof subscribeToolsEnabled === 'function'
                ? subscribeToolsEnabled((nextVal) => {
                      if (mounted) setWebToolsEnabled(Boolean(nextVal));
                  })
                : undefined;
        return () => {
            mounted = false;
            unsubRemote?.();
            unsubTools?.();
        };
    }, []);

    const activeRemoteProfile = useMemo(() => {
        if (!remoteServersState.enabled || !remoteServersState.activeProfileId) return null;
        return (
            remoteServersState.profiles.find((p) => p.id === remoteServersState.activeProfileId) ||
            null
        );
    }, [remoteServersState]);
    const isRemoteActive = Boolean(activeRemoteProfile);

    useEffect(() => {
        const sub = AppState.addEventListener('change', (nextState) => {
            setIsAppActive(nextState === 'active');
        });
        return () => {
            sub.remove();
        };
    }, []);

    const historyReqSeqRef = useRef(0);
    const isClosingRef = useRef(false);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevVisibleRef = useRef(isVisible);

    const drawerXSV = useSharedValue(isVisible ? 0 : closedOffset);
    const drawerScaleSV = useSharedValue(isVisible ? 1 : 0.975);
    const backdropOpacitySV = useSharedValue(isVisible ? 1 : 0);
    const drawerVisibilitySV = useSharedValue(isVisible ? 1 : 0);

    const clearTimers = useCallback(() => {
        if (closeTimerRef.current) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        if (settleTimerRef.current) {
            clearTimeout(settleTimerRef.current);
            settleTimerRef.current = null;
        }
    }, []);

    useEffect(() => clearTimers, [clearTimers]);

    const refreshHistory = useCallback(
        (queryText: string = searchQuery, filterMode: HistoryFilter = historyFilter) => {
            const seq = ++historyReqSeqRef.current;
            const trimmed = queryText.trim();
            const loader =
                trimmed.length > 0 && typeof searchSessions === 'function'
                    ? searchSessions(trimmed, { includeArchived: filterMode === 'archived' })
                    : typeof loadSessionIndex === 'function'
                        ? loadSessionIndex()
                        : loadSessions();
            loader
                .then((list) => {
                    if (historyReqSeqRef.current === seq) {
                        setSessions(list);
                    }
                })
                .catch(() => {});
        },
        [historyFilter, searchQuery],
    );

    useEffect(() => {
        if (isVisible) {
            refreshHistory(searchQuery, historyFilter);
        }
    }, [historyFilter, isVisible, refreshHistory, searchQuery]);

    useEffect(() => {
        if (!isVisible || typeof subscribeSessionChanges !== 'function') return undefined;
        return subscribeSessionChanges(() => {
            refreshHistory(searchQuery, historyFilter);
        });
    }, [historyFilter, isVisible, refreshHistory, searchQuery]);

    const personalization =
        useSelector((state: RootState) => state.personalization) ?? DEFAULT_PERSONALIZATION_STATE;

    const selectedModelId = useSelector((state: RootState) => state.llm.selectedModelId);
    const loadedModelId = useSelector((state: RootState) => state.llm.loadedModelId);
    const activeBackend = useSelector((state: RootState) => state.llm.activeBackend);
    const preferredBackend = useSelector((state: RootState) => state.llm.preferredBackend);
    const customModels = useSelector((state: RootState) => state.llm.customModels);

    const currentModelStatus = useSelector((state: RootState) => {
        const loadedId = state.llm.loadedModelId;
        const selId = state.llm.selectedModelId;
        if (loadedId && state.llm.modelStatuses[loadedId]?.status === 'loaded') {
            return 'loaded';
        }
        return state.llm.modelStatuses[selId]?.status || 'not_downloaded';
    });

    const allModels = useMemo(() => [...AVAILABLE_MODELS, ...customModels], [customModels]);

    const loadedModel = useMemo(
        () => (loadedModelId ? allModels.find((m) => m.id === loadedModelId) : null),
        [loadedModelId, allModels],
    );

    const selectedModel = useMemo(
        () => allModels.find((m) => m.id === selectedModelId) || AVAILABLE_MODELS[0],
        [selectedModelId, allModels],
    );

    const activeDisplayModel = loadedModel || selectedModel;
    const isModelActiveInMemory = currentModelStatus === 'loaded';

    const openDrawer = useCallback(() => {
        clearTimers();
        isClosingRef.current = false;
        setIsOpenSettled(false);
        setIsPointerActive(true);

        try {
            ReactNativeHapticFeedback.trigger('impactLight', {
                enableVibrateFallback: true,
                ignoreAndroidSystemSettings: false,
            });
        } catch {
            // Haptics unavailable
        }

        drawerVisibilitySV.value = 1;
        drawerXSV.value = closedOffsetRef.current;
        drawerScaleSV.value = 0.975;
        backdropOpacitySV.value = withTiming(1, {
            duration: 240,
            easing: Easing.out(Easing.cubic),
        });
        drawerXSV.value = withSpring(0, {
            damping: 26,
            stiffness: 300,
            mass: 0.85,
        });
        drawerScaleSV.value = withSpring(1, {
            damping: 24,
            stiffness: 280,
            mass: 0.85,
        });

        settleTimerRef.current = setTimeout(() => {
            setIsOpenSettled(true);
        }, 230);
    }, [backdropOpacitySV, clearTimers, drawerScaleSV, drawerVisibilitySV, drawerXSV]);

    const closeDrawer = useCallback(
        (callback?: () => void) => {
            if (isClosingRef.current) return;
            isClosingRef.current = true;
            clearTimers();
            setIsOpenSettled(false);

            backdropOpacitySV.value = withTiming(0, {
                duration: 190,
                easing: Easing.out(Easing.quad),
            });
            drawerXSV.value = withTiming(closedOffsetRef.current, {
                duration: 210,
                easing: Easing.bezier(0.32, 0, 0.85, 0.5),
            });
            drawerScaleSV.value = withTiming(0.975, {
                duration: 200,
                easing: Easing.out(Easing.quad),
            });

            closeTimerRef.current = setTimeout(() => {
                drawerVisibilitySV.value = 0;
                setIsPointerActive(false);
                isClosingRef.current = false;
                onClose();
                callback?.();
            }, 215);
        },
        [backdropOpacitySV, clearTimers, drawerScaleSV, drawerVisibilitySV, drawerXSV, onClose],
    );

    const closeDrawerRef = useRef(closeDrawer);
    closeDrawerRef.current = closeDrawer;

    useEffect(() => {
        if (isVisible && !prevVisibleRef.current) {
            openDrawer();
        } else if (!isVisible && prevVisibleRef.current && !isClosingRef.current) {
            closeDrawer();
        }
        prevVisibleRef.current = isVisible;
    }, [closeDrawer, isVisible, openDrawer]);

    useEffect(() => {
        if (!isVisible) {
            setIsSelectionMode((prev) => (prev ? false : prev));
            setSelectedSessionIds((prev) => (prev.size === 0 ? prev : new Set()));
        }
    }, [isVisible]);

    useEffect(() => {
        if (!isVisible && !isClosingRef.current) {
            drawerXSV.value = closedOffset;
        }
    }, [closedOffset, drawerXSV, isVisible]);

    useEffect(() => {
        if (!isVisible) return;
        const sub = BackHandler.addEventListener('hardwareBackPress', () => {
            closeDrawerRef.current();
            return true;
        });
        return () => sub.remove();
    }, [isVisible]);

    const panResponder = useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => false,
            onMoveShouldSetPanResponder: (_, gestureState) =>
                gestureState.dx < -8 &&
                Math.abs(gestureState.dx) > Math.abs(gestureState.dy) * 1.5,
            onPanResponderMove: (_, gestureState) => {
                if (gestureState.dx < 0) {
                    const clampedX = Math.max(closedOffsetRef.current, gestureState.dx);
                    drawerXSV.value = clampedX;
                    const ratio = 1 + clampedX / Math.max(1, drawerWidthRef.current);
                    backdropOpacitySV.value = Math.max(0, Math.min(1, ratio));
                }
            },
            onPanResponderRelease: (_, gestureState) => {
                if (
                    gestureState.dx < -drawerWidthRef.current * 0.25 ||
                    gestureState.vx < -0.5
                ) {
                    closeDrawerRef.current();
                } else {
                    drawerXSV.value = withSpring(0, {
                        damping: 26,
                        stiffness: 300,
                        mass: 0.85,
                    });
                    backdropOpacitySV.value = withTiming(1, {
                        duration: 160,
                        easing: Easing.out(Easing.cubic),
                    });
                }
            },
        }),
    ).current;

    const handleClose = useCallback(() => {
        closeDrawer();
    }, [closeDrawer]);

    const handleNewChatPress = useCallback(() => {
        closeDrawer(() => {
            onNewChat?.();
        });
    }, [closeDrawer, onNewChat]);

    const handleNewIncognitoPress = useCallback(() => {
        closeDrawer(() => {
            onNewIncognitoChat?.();
        });
    }, [closeDrawer, onNewIncognitoChat]);

    const handleModelSelectorPress = useCallback(() => {
        closeDrawer(() => {
            onOpenModelSelector?.();
        });
    }, [closeDrawer, onOpenModelSelector]);

    const handleToggleTheme = useCallback(() => {
        try {
            ReactNativeHapticFeedback.trigger('impactLight', {
                enableVibrateFallback: true,
                ignoreAndroidSystemSettings: false,
            });
        } catch {
            // Haptics unavailable
        }
        dispatch(toggleTheme(isDark ? 'light' : 'dark'));
    }, [dispatch, isDark]);

    const handleSelectChat = useCallback(
        (id: string) => {
            closeDrawer(() => {
                onSelectSession?.(id);
            });
        },
        [closeDrawer, onSelectSession],
    );

    const handleDeleteChat = useCallback(
        (id: string, title: string) => {
            notifyAlert(
                'Delete Conversation',
                `Are you sure you want to delete "${title}"?`,
                [
                    { text: 'Cancel', style: 'cancel' },
                    {
                        text: 'Delete',
                        style: 'destructive',
                        onPress: async () => {
                            await deleteSession(id);
                            onDeleteSession?.(id);
                            refreshHistory(searchQuery, historyFilter);
                        },
                    },
                ],
            );
        },
        [historyFilter, onDeleteSession, refreshHistory, searchQuery],
    );

    const handleOpenSettings = useCallback(() => {
        closeDrawer(() => {
            onOpenSettings?.();
        });
    }, [closeDrawer, onOpenSettings]);

    const handleOpenPersonalization = useCallback(() => {
        if (!onOpenPersonalization) return;
        closeDrawer(() => {
            onOpenPersonalization();
        });
    }, [closeDrawer, onOpenPersonalization]);

    const handleOpenActions = useCallback((item: ChatItemData) => {
        setActionTarget(item);
        setRenameDraft(item.title);
        setIsRenaming(false);
    }, []);

    const handleCloseActions = useCallback(() => {
        setActionTarget(null);
        setIsRenaming(false);
    }, []);

    const handleTogglePinAction = useCallback(async () => {
        if (!actionTarget) return;
        const nextPinned = await togglePinSession(actionTarget.id);
        setActionTarget(null);
        refreshHistory(searchQuery, historyFilter);
        showAppToast({
            title: nextPinned ? 'Conversation pinned' : 'Conversation unpinned',
            message: actionTarget.title,
            tone: 'info',
            durationMs: 2000,
        });
    }, [actionTarget, historyFilter, refreshHistory, searchQuery]);

    const handleStartRenameAction = useCallback(() => {
        if (!actionTarget) return;
        setRenameDraft(actionTarget.title);
        setIsRenaming(true);
    }, [actionTarget]);

    const handleSaveRenameAction = useCallback(async () => {
        if (!actionTarget) return;
        const updated = await renameSession(actionTarget.id, renameDraft);
        setActionTarget(null);
        setIsRenaming(false);
        if (updated) {
            refreshHistory(searchQuery, historyFilter);
        }
    }, [actionTarget, historyFilter, refreshHistory, renameDraft, searchQuery]);

    const handleExportMarkdownAction = useCallback(async () => {
        if (!actionTarget) return;
        const target = actionTarget;
        setActionTarget(null);
        const full =
            typeof loadSessionById === 'function'
                ? await loadSessionById(target.id)
                : (await loadSessions()).find((s) => s.id === target.id) ?? null;
        if (!full) return;
        const markdown = formatSessionAsMarkdown(full);
        await Share.share({ message: markdown, title: full.title });
    }, [actionTarget]);

    const handleToggleArchiveAction = useCallback(async () => {
        if (!actionTarget) return;
        const nextArchived = await toggleArchiveSession(actionTarget.id);
        setActionTarget(null);
        refreshHistory(searchQuery, historyFilter);
        showAppToast({
            title: nextArchived ? 'Conversation archived' : 'Conversation restored',
            message: actionTarget.title,
            tone: 'info',
            durationMs: 2000,
        });
    }, [actionTarget, historyFilter, refreshHistory, searchQuery]);

    const handleDuplicateAction = useCallback(async () => {
        if (!actionTarget || typeof duplicateSession !== 'function') return;
        const target = actionTarget;
        setActionTarget(null);
        setIsRenaming(false);
        const cloned = await duplicateSession(target.id);
        if (cloned) {
            refreshHistory(searchQuery, historyFilter);
            showAppToast({
                title: 'Conversation duplicated',
                message: cloned.title,
                tone: 'info',
                durationMs: 2000,
            });
        }
    }, [actionTarget, historyFilter, refreshHistory, searchQuery]);

    const handleDeleteFromActions = useCallback(() => {
        if (!actionTarget) return;
        const target = actionTarget;
        setActionTarget(null);
        handleDeleteChat(target.id, target.title);
    }, [actionTarget, handleDeleteChat]);

    const handleToggleSelectionMode = useCallback(() => {
        setIsSelectionMode((prev) => {
            if (prev) {
                setSelectedSessionIds(new Set());
            }
            return !prev;
        });
    }, []);

    const handleToggleSelectSession = useCallback((id: string) => {
        setSelectedSessionIds((prev) => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    }, []);

    const visibleSessionIds = useMemo(
        () => sessions.map((s) => s.id),
        [sessions],
    );

    const handleToggleSelectAllVisible = useCallback(() => {
        setSelectedSessionIds((prev) => {
            if (visibleSessionIds.length > 0 && visibleSessionIds.every((id) => prev.has(id))) {
                return new Set();
            }
            return new Set(visibleSessionIds);
        });
    }, [visibleSessionIds]);

    const handleBulkExportJson = useCallback(async () => {
        const ids = Array.from(selectedSessionIds);
        if (ids.length === 0 || typeof exportSelectedSessionsArchiveJson !== 'function') return;
        try {
            const archiveJson = await exportSelectedSessionsArchiveJson(ids);
            await Share.share({
                title: `${ids.length} ${ids.length === 1 ? 'chat' : 'chats'}`,
                message: archiveJson,
            });
            setIsSelectionMode(false);
            setSelectedSessionIds(new Set());
        } catch {
            showAppToast({
                title: 'Export failed',
                message: 'Could not export selected conversations.',
                tone: 'error',
            });
        }
    }, [selectedSessionIds]);

    const handleBulkDelete = useCallback(() => {
        const ids = Array.from(selectedSessionIds);
        if (ids.length === 0) return;
        notifyAlert(
            `Delete ${ids.length} Conversation${ids.length === 1 ? '' : 's'}`,
            'This will permanently remove the selected chats from device storage.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Delete',
                    style: 'destructive',
                    onPress: async () => {
                        for (const id of ids) {
                            await deleteSession(id);
                            onDeleteSession?.(id);
                        }
                        setIsSelectionMode(false);
                        setSelectedSessionIds(new Set());
                        refreshHistory(searchQuery, historyFilter);
                        showAppToast({
                            title: `Deleted ${ids.length} conversation${ids.length === 1 ? '' : 's'}`,
                            tone: 'info',
                            durationMs: 2000,
                        });
                    },
                },
            ],
        );
    }, [historyFilter, onDeleteSession, refreshHistory, searchQuery, selectedSessionIds]);

    const handleSelectAllFilter = useCallback(() => setHistoryFilter('all'), []);
    const handleSelectPinnedFilter = useCallback(() => setHistoryFilter('pinned'), []);
    const handleSelectArchivedFilter = useCallback(() => setHistoryFilter('archived'), []);
    const handleClearSearch = useCallback(() => setSearchQuery(''), []);

    const showFilterStrip = useMemo(
        () =>
            sessions.length > 0 ||
            historyFilter !== 'all' ||
            sessions.some((s) => Boolean(s.pinned) || Boolean(s.archived)),
        [historyFilter, sessions],
    );

    const historyEntries = useMemo<DrawerHistoryEntry[]>(() => {
        const now = new Date();
        const startOfToday = new Date(
            now.getFullYear(),
            now.getMonth(),
            now.getDate(),
        ).getTime();
        const dayMs = 24 * 60 * 60 * 1000;
        const startOfYesterday = startOfToday - dayMs;
        const startOfSevenDaysAgo = startOfToday - 7 * dayMs;
        const startOfThirtyDaysAgo = startOfToday - 30 * dayMs;

        const formatTime = (timestamp: number): string => {
            const diffMs = Math.max(0, Date.now() - timestamp);
            const diffMins = Math.floor(diffMs / 60000);
            if (diffMins < 60) return `${Math.max(1, diffMins)}m`;
            const diffHours = Math.floor(diffMins / 60);
            if (diffHours < 24) return `${diffHours}h`;
            const diffDays = Math.floor(diffHours / 24);
            return `${diffDays}d`;
        };

        const trimmedQuery = searchQuery.trim().toLowerCase();
        const matchesQuery = (s: ChatSessionSummary | ChatSession): boolean => {
            if (!trimmedQuery || typeof searchSessions === 'function') return true;
            return (
                (s.title || '').toLowerCase().includes(trimmedQuery) ||
                (s.lastPreview || '').toLowerCase().includes(trimmedQuery)
            );
        };

        const toChatItem = (s: ChatSessionSummary | ChatSession): ChatItemData => ({
            id: s.id,
            title: isUntitledSession(s) ? t('newChatLabel') : s.title || t('newChatLabel'),
            time: formatTime(s.updatedAt || s.createdAt),
            pinned: Boolean(s.pinned),
            archived: Boolean(s.archived),
            isActive: s.id === activeSessionId,
        });

        const pushSection = (
            entries: DrawerHistoryEntry[],
            id: string,
            title: string,
            items: ChatItemData[],
        ) => {
            if (items.length === 0) return;
            entries.push({
                kind: 'header',
                id,
                title,
                badge: plural(items.length, {
                    one: '{count} SESSION',
                    other: '{count} SESSIONS',
                }).toUpperCase(),
            });
            items.forEach((chat) => entries.push({ kind: 'chat', id: chat.id, chat }));
        };

        if (historyFilter === 'archived') {
            const archived = sessions
                .filter((s) => Boolean(s.archived) && matchesQuery(s))
                .map(toChatItem);
            const entries: DrawerHistoryEntry[] = [];
            pushSection(entries, 'section-archived', t('bucketArchived'), archived);
            return entries;
        }

        if (historyFilter === 'pinned') {
            const pinned = sessions
                .filter((s) => !s.archived && Boolean(s.pinned) && matchesQuery(s))
                .map(toChatItem);
            const entries: DrawerHistoryEntry[] = [];
            pushSection(entries, 'section-pinned', t('bucketPinned'), pinned);
            return entries;
        }

        const pinned: ChatItemData[] = [];
        const today: ChatItemData[] = [];
        const yesterday: ChatItemData[] = [];
        const previous7: ChatItemData[] = [];
        const previous30: ChatItemData[] = [];
        const older: ChatItemData[] = [];

        sessions.forEach((s) => {
            if (s.archived || !matchesQuery(s)) return;
            const item = toChatItem(s);
            if (s.pinned) {
                pinned.push(item);
                return;
            }
            const ts = s.updatedAt || s.createdAt;
            if (ts >= startOfToday) {
                today.push(item);
            } else if (ts >= startOfYesterday) {
                yesterday.push(item);
            } else if (ts >= startOfSevenDaysAgo) {
                previous7.push(item);
            } else if (ts >= startOfThirtyDaysAgo) {
                previous30.push(item);
            } else {
                older.push(item);
            }
        });

        const entries: DrawerHistoryEntry[] = [];
        pushSection(entries, 'section-pinned', t('bucketPinned'), pinned);
        pushSection(entries, 'section-today', t('bucketToday'), today);
        pushSection(entries, 'section-yesterday', t('bucketYesterday'), yesterday);
        pushSection(entries, 'section-previous', t('bucketPrev7Days'), previous7);
        pushSection(entries, 'section-previous-30', t('bucketPrev30Days'), previous30);
        pushSection(entries, 'section-older', t('bucketOlder'), older);
        return entries;
    }, [activeSessionId, historyFilter, plural, searchQuery, sessions, t]);

    const backendLabel = useMemo(() => {
        if (isModelActiveInMemory) {
            return activeBackend || 'GPU';
        }
        return `Target: ${preferredBackend}`;
    }, [isModelActiveInMemory, activeBackend, preferredBackend]);

    const hasOnDeviceModelSelected = Boolean(
        isModelActiveInMemory ||
            currentModelStatus === 'loading' ||
            currentModelStatus === 'downloaded' ||
            Boolean(loadedModelId),
    );

    const routeStatusPrimary = useMemo(() => {
        if (isRemoteActive && activeRemoteProfile) {
            return `Model: ${
                remoteServersState.activeModelId ||
                activeRemoteProfile.defaultModelId ||
                activeRemoteProfile.name
            }`;
        }
        if (isModelActiveInMemory) {
            return activeBackend ? `${activeBackend} in use` : 'Model loaded';
        }
        if (currentModelStatus === 'loading') {
            return 'Loading model';
        }
        if (currentModelStatus === 'downloaded') {
            return 'Model ready';
        }
        return 'No model ready';
    }, [
        isRemoteActive,
        activeRemoteProfile,
        remoteServersState.activeModelId,
        isModelActiveInMemory,
        activeBackend,
        currentModelStatus,
    ]);

    const routeStatusBadge = useMemo(() => {
        if (isRemoteActive && activeRemoteProfile) {
            return t('serverStatusFormat', { name: activeRemoteProfile.name });
        }
        if (hasOnDeviceModelSelected) {
            return t('onDeviceModelLabel');
        }
        return t('chooseModelLabel');
    }, [isRemoteActive, activeRemoteProfile, hasOnDeviceModelSelected, t]);

    const realHardwareLabel = useMemo(() => {
        if (isRemoteActive && activeRemoteProfile) {
            return t('serverStatusFormat', { name: activeRemoteProfile.name });
        }
        if (!isModelActiveInMemory) {
            return `Standby · ${preferredBackend}`;
        }
        if (activeBackend) return t('processorInUseFormat', { processor: activeBackend });
        return t('modelLoadedLabel');
    }, [isRemoteActive, activeRemoteProfile, isModelActiveInMemory, activeBackend, preferredBackend, t]);

    const modelStatusBadge = useMemo(() => {
        if (isRemoteActive && activeRemoteProfile) {
            return 'Server in use';
        }
        if (currentModelStatus === 'loaded') {
            return activeBackend ? `${activeBackend} in use` : 'Model loaded';
        }
        if (currentModelStatus === 'loading') return 'Loading...';
        if (currentModelStatus === 'downloaded') return 'Ready';
        if (currentModelStatus === 'downloading') return 'Downloading';
        return activeDisplayModel?.size || 'Choose a model';
    }, [
        isRemoteActive,
        activeRemoteProfile,
        currentModelStatus,
        activeBackend,
        activeDisplayModel,
    ]);

    const primaryInk = isDark ? '#FFFFFF' : '#09090B';
    const mutedInk = isDark ? '#A1A1AA' : '#52525B';
    const invertedInk = isDark ? '#090A0D' : '#FFFFFF';

    const glassSheenColors = useMemo(
        () =>
            isDark
                ? ['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.0)']
                : ['rgba(255, 255, 255, 0.9)', 'rgba(255, 255, 255, 0.0)'],
        [isDark],
    );

    const themeStyles = useMemo<DrawerThemeStyles>(() => {
        const panelBg = isDark ? 'rgba(18, 19, 23, 0.95)' : 'rgba(246, 246, 248, 0.97)';
        const panelBorder = isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.12)';
        const subSurfaceBg = isDark ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)';
        const subtlePillBg = isDark ? 'rgba(255, 255, 255, 0.065)' : 'rgba(0, 0, 0, 0.055)';
        const subtleBorder = isDark ? 'rgba(255, 255, 255, 0.13)' : 'rgba(0, 0, 0, 0.11)';
        const solidBg = isDark ? '#FFFFFF' : '#111111';

        return StyleSheet.create({
            backdropBg: {
                backgroundColor: isDark ? 'rgba(0, 0, 0, 0.72)' : 'rgba(9, 10, 13, 0.4)',
            },
            drawerSurface: {
                backgroundColor: panelBg,
                borderColor: panelBorder,
            },
            subSurface: {
                backgroundColor: subSurfaceBg,
                borderColor: subtleBorder,
            },
            pillSubtle: {
                backgroundColor: subtlePillBg,
                borderColor: subtleBorder,
            },
            pillSolid: {
                backgroundColor: solidBg,
                borderColor: solidBg,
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
            chatActiveRow: {
                backgroundColor: isDark
                    ? 'rgba(255, 255, 255, 0.085)'
                    : 'rgba(255, 255, 255, 0.92)',
                borderColor: isDark
                    ? 'rgba(255, 255, 255, 0.34)'
                    : 'rgba(9, 10, 13, 0.28)',
                borderWidth: 1,
            },
            accentBar: {
                backgroundColor: primaryInk,
            },
            dotActive: {
                backgroundColor: primaryInk,
            },
            dotStandby: {
                backgroundColor: mutedInk,
            },
            footerDivider: {
                borderTopColor: isDark
                    ? 'rgba(255, 255, 255, 0.1)'
                    : 'rgba(0, 0, 0, 0.09)',
            },
        });
    }, [invertedInk, isDark, mutedInk, primaryInk]);

    const responsivePanelStyle = useMemo(
        () =>
            StyleSheet.create({
                geometry: isTablet
                    ? {
                          width: drawerWidth,
                          top: Math.max(insets.top + 10, 14),
                          bottom: Math.max(insets.bottom + 10, 14),
                          left: tabletInsetLeft,
                          borderRadius: 28,
                          borderWidth: 1,
                          paddingTop: 14,
                          paddingBottom: 14,
                      }
                    : {
                          width: drawerWidth,
                          top: 0,
                          bottom: 0,
                          left: 0,
                          borderTopRightRadius: 26,
                          borderBottomRightRadius: 26,
                          borderRightWidth: 1,
                          paddingTop: Math.max(insets.top + 10, 16),
                          paddingBottom: Math.max(insets.bottom + 8, 14),
                      },
            }),
        [drawerWidth, insets.bottom, insets.top, isTablet, tabletInsetLeft],
    );

    const backdropAnimStyle = useAnimatedStyle(
        () => ({
            opacity: backdropOpacitySV.value,
        }),
        [],
    );

    const drawerAnimStyle = useAnimatedStyle(
        () => ({
            opacity: drawerVisibilitySV.value,
            transform: [
                { translateX: drawerXSV.value },
                { scale: drawerScaleSV.value },
            ],
        }),
        [],
    );

    const getCloseButtonStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.closeButton,
            themeStyles.subSurface,
            pressed ? styles.iconButtonPressed : null,
        ],
        [themeStyles.subSurface],
    );

    const getNewChatButtonStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.newChatPillBtn,
            themeStyles.pillSolid,
            pressed ? styles.newChatPressed : null,
        ],
        [themeStyles.pillSolid],
    );

    const getNavLinkStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.navLinkItem,
            themeStyles.subSurface,
            pressed ? styles.navLinkPressed : null,
        ],
        [themeStyles.subSurface],
    );

    const keyExtractor = useCallback((entry: DrawerHistoryEntry) => entry.id, []);

    const renderHistoryItem = useCallback(
        ({ item }: { item: DrawerHistoryEntry }) => {
            if (item.kind === 'header') {
                return (
                    <SectionHeader
                        title={item.title}
                        badge={item.badge}
                        colorStyle={themeStyles.secondaryText}
                    />
                );
            }
            return (
                <DrawerChatItem
                    item={item.chat}
                    primaryInk={primaryInk}
                    mutedInk={mutedInk}
                    themeStyles={themeStyles}
                    onPress={handleSelectChat}
                    onOpenActions={handleOpenActions}
                    onDelete={handleDeleteChat}
                    selectionMode={isSelectionMode}
                    isSelected={selectedSessionIds.has(item.chat.id)}
                    onToggleSelect={handleToggleSelectSession}
                />
            );
        },
        [
            handleDeleteChat,
            handleOpenActions,
            handleSelectChat,
            handleToggleSelectSession,
            isSelectionMode,
            mutedInk,
            primaryInk,
            selectedSessionIds,
            themeStyles,
        ],
    );

    const emptyHistoryComponent = useMemo(
        () => (
            <View style={styles.emptyContainer}>
                <Text style={[styles.emptyHistoryText, themeStyles.secondaryText]}>
                    {searchQuery.trim()
                        ? t('noSearchMatches')
                        : historyFilter === 'archived'
                            ? t('noArchivedChats')
                            : historyFilter === 'pinned'
                                ? t('noPinnedChats')
                                : t('emptyHistoryLabel')}
                </Text>
            </View>
        ),
        [historyFilter, searchQuery, t, themeStyles.secondaryText],
    );

    return (
        <View
            testID="drawer-menu-root"
            pointerEvents={isPointerActive ? 'auto' : 'none'}
            accessibilityElementsHidden={!isVisible}
            importantForAccessibility={isVisible ? 'yes' : 'no-hide-descendants'}
            style={styles.rootOverlay}>
            {/* Dimmed Frosted Backdrop */}
            <Reanimated.View
                style={[styles.backdrop, themeStyles.backdropBg, backdropAnimStyle]}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close Navigation Drawer"
                    style={styles.backdropPressable}
                    onPress={handleClose}
                />
            </Reanimated.View>

            {/* Sliding Monochrome Frosted Glass Drawer */}
            <Reanimated.View
                testID="drawer-menu-panel"
                {...panResponder.panHandlers}
                style={[
                    styles.drawer,
                    themeStyles.drawerSurface,
                    responsivePanelStyle.geometry,
                    drawerAnimStyle,
                ]}>
                <LinearGradient
                    colors={glassSheenColors}
                    start={GLASS_SHEEN_START}
                    end={GLASS_SHEEN_END}
                    pointerEvents="none"
                    style={styles.glassTopSheen}
                />

                {/* Top Header & Navigation */}
                <View style={styles.headerContainer}>
                    <View style={styles.brandRow}>
                        <View style={[styles.neuralBadge, themeStyles.subSurface]}>
                            <BrandLogo
                                size={28}
                                style={styles.brandLogoImage}
                            />
                            <NeuralPulseDot
                                active={isOpenSettled && isVisible && isAppActive}
                                dotStyle={
                                    isModelActiveInMemory
                                        ? themeStyles.dotActive
                                        : themeStyles.dotStandby
                                }
                            />
                        </View>

                        <View style={styles.brandTextCol}>
                            <View style={styles.brandTitleRow}>
                                <Text numberOfLines={1} style={[styles.brandTitle, themeStyles.primaryText]}>
                                    {brand.name}
                                </Text>
                                <View style={[styles.backendBadge, themeStyles.pillSubtle]}>
                                    <Text numberOfLines={1} style={[styles.backendBadgeText, themeStyles.primaryText]}>
                                        {backendLabel}
                                    </Text>
                                </View>
                            </View>
                        </View>

                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel="Dismiss Drawer"
                            style={getCloseButtonStyle}
                            onPress={handleClose}>
                            <CloseIcon color={mutedInk} size={15} />
                        </Pressable>
                    </View>

                    {/* Active Route & Model Status Strip */}
                    <View style={[styles.statusBanner, themeStyles.subSurface]}>
                        <View style={styles.statusBannerLeft}>
                            <View
                                style={[
                                    styles.statusIndicatorDot,
                                    isModelActiveInMemory || isRemoteActive
                                        ? themeStyles.dotActive
                                        : themeStyles.dotStandby,
                                ]}
                            />
                            <Text
                                numberOfLines={1}
                                ellipsizeMode="tail"
                                style={[styles.statusTextPrimary, themeStyles.primaryText]}>
                                {routeStatusPrimary}
                            </Text>
                        </View>
                        <Text
                            numberOfLines={1}
                            ellipsizeMode="tail"
                            style={[styles.statusTextSecondary, themeStyles.secondaryText]}>
                            {routeStatusBadge}
                        </Text>
                    </View>

                    {/* Inverted Pure B&W New Chat Pill */}
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('newChatLabel')}
                        style={getNewChatButtonStyle}
                        onPress={handleNewChatPress}>
                        <PlusIcon color={invertedInk} />
                        <Text style={[styles.newChatButtonText, themeStyles.pillSolidText]}>
                            {t('newChatLabel')}
                        </Text>
                    </Pressable>

                    {/* Compact Navigation Links */}
                    <View style={styles.navLinksContainer}>
                        <Pressable style={getNavLinkStyle} onPress={handleModelSelectorPress}>
                            <View style={styles.navLinkLeft}>
                                <MemoryChipIcon color={primaryInk} size={18} />
                                <Text numberOfLines={1} style={[styles.navLinkLabel, themeStyles.primaryText]}>
                                    {t('modelsButton')}
                                </Text>
                            </View>
                            <View style={[styles.navBadgePill, themeStyles.pillSubtle]}>
                                <Text
                                    numberOfLines={1}
                                    style={[
                                        styles.navBadgeText,
                                        isModelActiveInMemory || isRemoteActive
                                            ? themeStyles.primaryText
                                            : themeStyles.secondaryText,
                                    ]}>
                                    {modelStatusBadge}
                                </Text>
                            </View>
                        </Pressable>

                        {onNewIncognitoChat ? (
                            <Pressable style={getNavLinkStyle} onPress={handleNewIncognitoPress}>
                                <View style={styles.navLinkLeft}>
                                    <Text numberOfLines={1} style={[styles.navLinkLabel, themeStyles.primaryText]}>
                                        {t('temporaryChatLabel')}
                                    </Text>
                                </View>
                                <View style={[styles.navBadgePill, themeStyles.pillSubtle]}>
                                    <Text numberOfLines={1} style={[styles.navBadgeText, themeStyles.secondaryText]}>
                                        {t('notInHistoryLabel')}
                                    </Text>
                                </View>
                            </Pressable>
                        ) : null}
                    </View>

                    {/* History Search & Filter Strip */}
                    <View style={[styles.searchBoxRow, themeStyles.subSurface]}>
                        <SearchLensIcon color={mutedInk} size={14} />
                        <TextInput
                            testID="drawer-history-search"
                            value={searchQuery}
                            onChangeText={setSearchQuery}
                            placeholder={t('searchChatsPlaceholder')}
                            placeholderTextColor={mutedInk}
                            style={[styles.searchInput, themeStyles.primaryText]}
                        />
                        {searchQuery.length > 0 ? (
                            <Pressable
                                hitSlop={8}
                                accessibilityRole="button"
                                accessibilityLabel="Clear history search"
                                onPress={handleClearSearch}
                                style={styles.searchClearBtn}>
                                <CloseIcon size={12} color={mutedInk} />
                            </Pressable>
                        ) : null}
                    </View>

                    {showFilterStrip ? (
                        <View style={styles.filterPillsRow}>
                            <Pressable
                                onPress={handleSelectAllFilter}
                                accessibilityRole="button"
                                style={[
                                    styles.filterChip,
                                    historyFilter === 'all' ? themeStyles.pillSolid : themeStyles.pillSubtle,
                                ]}>
                                <Text
                                    style={[
                                        styles.filterChipText,
                                        historyFilter === 'all' ? themeStyles.pillSolidText : themeStyles.secondaryText,
                                    ]}>
                                    All
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={handleSelectPinnedFilter}
                                accessibilityRole="button"
                                style={[
                                    styles.filterChip,
                                    historyFilter === 'pinned' ? themeStyles.pillSolid : themeStyles.pillSubtle,
                                ]}>
                                <Text
                                    style={[
                                        styles.filterChipText,
                                        historyFilter === 'pinned' ? themeStyles.pillSolidText : themeStyles.secondaryText,
                                    ]}>
                                    Pinned
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={handleSelectArchivedFilter}
                                accessibilityRole="button"
                                style={[
                                    styles.filterChip,
                                    historyFilter === 'archived' ? themeStyles.pillSolid : themeStyles.pillSubtle,
                                ]}>
                                <Text
                                    style={[
                                        styles.filterChipText,
                                        historyFilter === 'archived' ? themeStyles.pillSolidText : themeStyles.secondaryText,
                                    ]}>
                                    Archived
                                </Text>
                            </Pressable>
                            <Pressable
                                testID="drawer-select-mode-btn"
                                onPress={handleToggleSelectionMode}
                                accessibilityRole="button"
                                style={[
                                    styles.filterChip,
                                    styles.filterSelectChip,
                                    isSelectionMode ? themeStyles.pillSolid : themeStyles.pillSubtle,
                                ]}>
                                <Text
                                    style={[
                                        styles.filterChipText,
                                        isSelectionMode ? themeStyles.pillSolidText : themeStyles.secondaryText,
                                    ]}>
                                    {isSelectionMode ? 'Done' : 'Select'}
                                </Text>
                            </Pressable>
                        </View>
                    ) : null}
                </View>

                {/* Virtualized Grouped Session History */}
                <FlatList
                    testID="drawer-history-list"
                    style={styles.historyList}
                    contentContainerStyle={styles.historyContentContainer}
                    data={historyEntries}
                    extraData={isSelectionMode ? selectedSessionIds : undefined}
                    keyExtractor={keyExtractor}
                    renderItem={renderHistoryItem}
                    ListEmptyComponent={emptyHistoryComponent}
                    showsVerticalScrollIndicator={false}
                    initialNumToRender={10}
                    maxToRenderPerBatch={10}
                    windowSize={5}
                />

                {isSelectionMode ? (
                    <View
                        testID="drawer-bulk-action-bar"
                        style={[styles.bulkActionBar, themeStyles.subSurface]}>
                        <View style={styles.bulkActionHeader}>
                            <Text style={[styles.bulkActionCount, themeStyles.primaryText]}>
                                {selectedSessionIds.size} selected
                            </Text>
                            <Pressable onPress={handleToggleSelectAllVisible} accessibilityRole="button">
                                <Text style={[styles.bulkActionLink, themeStyles.secondaryText]}>
                                    {visibleSessionIds.length > 0 && visibleSessionIds.every((id) => selectedSessionIds.has(id))
                                        ? 'Clear All'
                                        : 'Select All'}
                                </Text>
                            </Pressable>
                        </View>
                        <View style={styles.bulkActionBtnsRow}>
                            <Pressable
                                testID="drawer-bulk-export-btn"
                                disabled={selectedSessionIds.size === 0}
                                onPress={handleBulkExportJson}
                                style={[
                                    styles.bulkActionBtn,
                                    themeStyles.pillSolid,
                                    selectedSessionIds.size === 0 ? styles.bulkActionDisabled : null,
                                ]}>
                                <Text style={[styles.bulkActionBtnText, themeStyles.pillSolidText]}>
                                    Export JSON
                                </Text>
                            </Pressable>
                            <Pressable
                                testID="drawer-bulk-delete-btn"
                                disabled={selectedSessionIds.size === 0}
                                onPress={handleBulkDelete}
                                style={[
                                    styles.bulkActionBtn,
                                    themeStyles.pillSubtle,
                                    styles.bulkActionDangerBtn,
                                    selectedSessionIds.size === 0 ? styles.bulkActionDisabled : null,
                                ]}>
                                <Text style={[styles.bulkActionBtnText, themeStyles.primaryText]}>
                                    Delete ({selectedSessionIds.size})
                                </Text>
                            </Pressable>
                        </View>
                    </View>
                ) : null}

                {/* Isolated Telemetry & Device Controls Footer */}
                <DrawerTelemetryFooter
                    isPollActive={isVisible && isOpenSettled && isAppActive}
                    isDark={isDark}
                    primaryInk={primaryInk}
                    mutedInk={mutedInk}
                    activeDisplayModelName={
                        isRemoteActive && activeRemoteProfile
                            ? remoteServersState.activeModelId ||
                              activeRemoteProfile.defaultModelId ||
                              activeRemoteProfile.name
                            : activeDisplayModel?.name || 'Local model'
                    }
                    activeDisplayModelSize={activeDisplayModel?.size}
                    isModelActiveInMemory={isModelActiveInMemory}
                    realHardwareLabel={realHardwareLabel}
                    webToolsEnabled={webToolsEnabled}
                    personalizationLabel={personalization.displayName || 'Personalization & Memory'}
                    personalizationBadge={
                        personalization.enabled
                            ? `${personalization.memories.length} Saved`
                            : 'Paused'
                    }
                    themeStyles={themeStyles}
                    onToggleTheme={handleToggleTheme}
                    onOpenSettings={handleOpenSettings}
                    onOpenPersonalization={onOpenPersonalization ? handleOpenPersonalization : undefined}
                />
            </Reanimated.View>

            {/* Frosted Conversation Actions / Rename Modal */}
            <Modal
                visible={actionTarget !== null}
                transparent
                animationType="fade"
                onRequestClose={handleCloseActions}>
                <View style={[styles.actionModalBackdrop, themeStyles.backdropBg]}>
                    <View
                        style={[
                            styles.actionModalCard,
                            isTablet ? styles.actionModalCardTablet : null,
                            themeStyles.drawerSurface,
                        ]}>
                        <View style={styles.actionModalHeader}>
                            <Text
                                numberOfLines={1}
                                style={[styles.actionModalTitle, themeStyles.primaryText]}>
                                {isRenaming ? 'Rename Conversation' : actionTarget?.title || ''}
                            </Text>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Close Conversation Actions"
                                onPress={handleCloseActions}
                                style={[styles.closeButton, themeStyles.subSurface]}>
                                <CloseIcon size={13} color={mutedInk} />
                            </Pressable>
                        </View>

                        {isRenaming ? (
                            <View style={styles.renameSection}>
                                <TextInput
                                    testID="drawer-rename-input"
                                    value={renameDraft}
                                    onChangeText={setRenameDraft}
                                    placeholder="Conversation title..."
                                    placeholderTextColor={mutedInk}
                                    maxLength={64}
                                    autoFocus
                                    style={[styles.renameInput, themeStyles.subSurface, themeStyles.primaryText]}
                                />
                                <View style={styles.renameButtonsRow}>
                                    <Pressable
                                        onPress={handleCloseActions}
                                        style={[styles.renameBtn, themeStyles.pillSubtle]}>
                                        <Text style={[styles.renameBtnText, themeStyles.primaryText]}>
                                            Cancel
                                        </Text>
                                    </Pressable>
                                    <Pressable
                                        testID="drawer-rename-save-btn"
                                        onPress={handleSaveRenameAction}
                                        style={[styles.renameBtn, themeStyles.pillSolid]}>
                                        <Text style={[styles.renameBtnText, themeStyles.pillSolidText]}>
                                            Save
                                        </Text>
                                    </Pressable>
                                </View>
                            </View>
                        ) : (
                            <View style={styles.actionSheetList}>
                                <Pressable
                                    onPress={handleTogglePinAction}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {actionTarget?.pinned ? t('actionUnpinChat') : t('actionPinChat')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={handleStartRenameAction}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {t('actionRenameChat')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={handleExportMarkdownAction}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {t('actionShareMarkdown')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={handleDuplicateAction}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {t('actionDuplicateChat')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={handleToggleArchiveAction}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {actionTarget?.archived ? t('actionRestoreChat') : t('actionArchiveChat')}
                                    </Text>
                                </Pressable>
                                <Pressable
                                    onPress={handleDeleteFromActions}
                                    style={[styles.actionSheetItem, themeStyles.subSurface]}>
                                    <Text style={[styles.actionSheetItemText, themeStyles.primaryText]}>
                                        {t('actionDeleteChat')}
                                    </Text>
                                </Pressable>
                            </View>
                        )}
                    </View>
                </View>
            </Modal>
        </View>
    );
};

// ── Styles ────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
    rootOverlay: {
        ...StyleSheet.absoluteFill,
        zIndex: 99999,
        elevation: 32,
        overflow: 'hidden',
    },
    backdrop: {
        ...StyleSheet.absoluteFill,
    },
    backdropPressable: {
        flex: 1,
    },
    drawer: {
        position: 'absolute',
        overflow: 'hidden',
        justifyContent: 'space-between',
        shadowColor: '#000',
        shadowOffset: { width: 8, height: 0 },
        shadowOpacity: 0.34,
        shadowRadius: 24,
        elevation: 24,
    },
    glassTopSheen: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 110,
    },
    headerContainer: {
        paddingHorizontal: 16,
        paddingBottom: 4,
    },
    brandRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
        marginBottom: 10,
    },
    neuralBadge: {
        width: 40,
        height: 40,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        position: 'relative',
        flexShrink: 0,
    },
    brandLogoImage: {
        width: 28,
        height: 28,
        borderRadius: 7,
    },
    neuralPulseDot: {
        position: 'absolute',
        top: 3,
        right: 3,
        width: 6,
        height: 6,
        borderRadius: 3,
    },
    brandTextCol: {
        flex: 1,
        minWidth: 0,
    },
    brandTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    brandTitle: {
        fontSize: 18,
        fontWeight: '800',
        letterSpacing: 0.2,
    },
    backendBadge: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 1,
    },
    backendBadgeText: {
        fontSize: 9,
        fontWeight: '700',
        letterSpacing: 0.3,
    },
    brandSubtitle: {
        fontSize: 9.5,
        fontWeight: '600',
        letterSpacing: 0.8,
        marginTop: 1,
    },
    closeButton: {
        width: 34,
        height: 34,
        borderRadius: 17,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    iconButtonPressed: {
        opacity: 0.72,
        transform: [{ scale: 0.95 }],
    },
    statusBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 12,
        borderWidth: 1,
        marginBottom: 10,
    },
    statusBannerLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flex: 1,
        minWidth: 0,
    },
    statusIndicatorDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        flexShrink: 0,
    },
    statusTextPrimary: {
        fontSize: 11,
        fontWeight: '700',
        flexShrink: 1,
    },
    statusTextSecondary: {
        fontSize: 9.5,
        fontWeight: '600',
        letterSpacing: 0.4,
        flexShrink: 1,
        maxWidth: '54%',
    },
    newChatPillBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        minHeight: 42,
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 16,
        marginBottom: 10,
    },
    newChatPressed: {
        opacity: 0.85,
        transform: [{ scale: 0.985 }],
    },
    newChatButtonText: {
        fontSize: 14.5,
        fontWeight: '700',
        letterSpacing: 0.1,
    },
    navLinksContainer: {
        gap: 6,
    },
    navLinkItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 11,
        paddingVertical: 10,
        borderRadius: 14,
        borderWidth: 1,
    },
    navLinkPressed: {
        opacity: 0.75,
    },
    navLinkLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        flex: 1,
        minWidth: 0,
    },
    navLinkLabel: {
        fontSize: 13,
        fontWeight: '600',
        flexShrink: 1,
    },
    navBadgePill: {
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 0,
    },
    navBadgeText: {
        fontSize: 9,
        fontWeight: '700',
        letterSpacing: 0.4,
    },
    historyList: {
        flex: 1,
        marginTop: 6,
    },
    historyContentContainer: {
        paddingHorizontal: 16,
        paddingBottom: 10,
    },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingTop: 10,
        paddingBottom: 5,
        paddingHorizontal: 2,
    },
    sectionTitleText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.8,
        flexShrink: 1,
    },
    sectionBadgeText: {
        fontSize: 9,
        fontWeight: '600',
        opacity: 0.75,
        letterSpacing: 0.4,
        flexShrink: 0,
    },
    chatItem: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 9,
        paddingHorizontal: 10,
        borderRadius: 12,
        marginBottom: 4,
        position: 'relative',
    },
    chatItemInactive: {
        borderWidth: 1,
        borderColor: 'transparent',
    },
    chatItemPressed: {
        opacity: 0.72,
    },
    activeAccentBar: {
        position: 'absolute',
        left: 0,
        top: 7,
        bottom: 7,
        width: 3,
        borderTopRightRadius: 2,
        borderBottomRightRadius: 2,
    },
    chatIconWrapper: {
        marginRight: 9,
        marginLeft: 2,
        flexShrink: 0,
    },
    chatTitle: {
        fontSize: 13,
        flex: 1,
        minWidth: 0,
        fontWeight: '500',
    },
    chatTitleActive: {
        fontWeight: '600',
    },
    chatTime: {
        fontSize: 11,
        fontWeight: '600',
        marginLeft: 8,
        flexShrink: 0,
    },
    chatDeleteBtn: {
        width: 24,
        height: 24,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        marginLeft: 4,
        flexShrink: 0,
    },
    emptyContainer: {
        paddingVertical: 32,
        paddingHorizontal: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    emptyHistoryText: {
        fontSize: 12.5,
        textAlign: 'center',
        lineHeight: 18,
    },
    footerContainer: {
        paddingHorizontal: 16,
        paddingTop: 10,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    telemetryCard: {
        padding: 11,
        borderRadius: 16,
        borderWidth: 1,
        marginBottom: 10,
        gap: 7,
    },
    telemetryHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    telemetryRamGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        flex: 1,
        minWidth: 0,
    },
    telemetryRamText: {
        fontSize: 11,
        fontWeight: '700',
        flexShrink: 1,
    },
    availBadgePill: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 0,
    },
    telemetryAvailText: {
        fontSize: 10,
        fontWeight: '700',
    },
    modelDetailRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    activeModelTitleText: {
        fontSize: 11.5,
        fontWeight: '600',
        flex: 1,
        minWidth: 0,
    },
    modelLoadedStatusPill: {
        paddingHorizontal: 7,
        paddingVertical: 2,
        borderRadius: 999,
        borderWidth: 1,
        flexShrink: 0,
    },
    modelLoadedStatusText: {
        fontSize: 8.5,
        fontWeight: '700',
        letterSpacing: 0.4,
    },
    telemetrySubRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    telemetrySubItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        flex: 1,
        minWidth: 0,
    },
    telemetryPulseDot: {
        width: 5,
        height: 5,
        borderRadius: 2.5,
        flexShrink: 0,
    },
    telemetrySubLabel: {
        fontSize: 10,
        fontWeight: '500',
        flexShrink: 1,
    },
    telemetryShieldWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        flexShrink: 0,
    },
    telemetryShieldText: {
        fontSize: 10,
        fontWeight: '700',
    },
    deviceRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    deviceInfoGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flex: 1,
        minWidth: 0,
    },
    deviceIconCircle: {
        width: 30,
        height: 30,
        borderRadius: 15,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    deviceTextCol: {
        flexDirection: 'column',
        flex: 1,
        minWidth: 0,
    },
    deviceNameText: {
        fontSize: 11,
        fontWeight: '700',
        lineHeight: 14,
    },
    deviceEngineText: {
        fontSize: 8.5,
        fontWeight: '600',
        letterSpacing: 0.5,
        lineHeight: 11,
    },
    controlButtonsGroup: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flexShrink: 0,
    },
    footerIconButton: {
        width: 34,
        height: 34,
        borderRadius: 17,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchBoxRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginTop: 8,
        paddingHorizontal: 11,
        borderRadius: 12,
        borderWidth: 1,
        minHeight: 36,
    },
    searchInput: {
        flex: 1,
        fontSize: 12.5,
        paddingVertical: 6,
    },
    searchClearBtn: {
        padding: 4,
    },
    filterPillsRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        marginTop: 7,
    },
    filterChip: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 10,
        paddingVertical: 4,
    },
    filterChipText: {
        fontSize: 10.5,
        fontWeight: '700',
    },
    personalizationBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        paddingHorizontal: 11,
        paddingVertical: 8,
        borderRadius: 12,
        borderWidth: 1,
        marginBottom: 9,
    },
    personalizationBarLeft: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        flex: 1,
        minWidth: 0,
    },
    personalizationBarTitle: {
        fontSize: 11.5,
        fontWeight: '600',
        flexShrink: 1,
    },
    actionModalBackdrop: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    actionModalCard: {
        width: '100%',
        maxWidth: 340,
        borderRadius: 22,
        borderWidth: 1,
        padding: 16,
        gap: 12,
    },
    actionModalCardTablet: {
        maxWidth: 380,
    },
    actionModalHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    actionModalTitle: {
        fontSize: 15,
        fontWeight: '700',
        flex: 1,
    },
    actionSheetList: {
        gap: 8,
    },
    actionSheetItem: {
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 11,
    },
    actionSheetItemText: {
        fontSize: 13.5,
        fontWeight: '600',
    },
    renameSection: {
        gap: 10,
    },
    renameInput: {
        borderRadius: 12,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 9,
        fontSize: 13.5,
    },
    renameButtonsRow: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 8,
    },
    renameBtn: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 16,
        paddingVertical: 8,
    },
    renameBtnText: {
        fontSize: 12.5,
        fontWeight: '700',
    },
    filterSelectChip: {
        marginLeft: 'auto',
    },
    selectCheckbox: {
        width: 17,
        height: 17,
        borderRadius: 5,
        borderWidth: 1.5,
        alignItems: 'center',
        justifyContent: 'center',
    },
    selectCheckboxChecked: {
        borderWidth: 0,
    },
    selectCheckMark: {
        fontSize: 10.5,
        fontWeight: '800',
        lineHeight: 13,
    },
    bulkActionBar: {
        marginHorizontal: 16,
        marginBottom: 8,
        borderRadius: 12,
        borderWidth: 1,
        padding: 10,
        gap: 8,
    },
    bulkActionHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
    },
    bulkActionCount: {
        fontSize: 12,
        fontWeight: '700',
    },
    bulkActionLink: {
        fontSize: 11.5,
        fontWeight: '700',
    },
    bulkActionBtnsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    bulkActionBtn: {
        flex: 1,
        borderRadius: 10,
        paddingVertical: 8,
        alignItems: 'center',
        justifyContent: 'center',
    },
    bulkActionDangerBtn: {
        borderWidth: 1,
        borderColor: 'rgba(161, 161, 170, 0.45)',
    },
    bulkActionBtnText: {
        fontSize: 12,
        fontWeight: '700',
    },
    bulkActionDisabled: {
        opacity: 0.45,
    },
});

export default memo(DrawerMenu);
