import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View,
    useWindowDimensions,
} from 'react-native';
import { notifyAlert } from '../services/appNotificationService';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
    useAnimatedStyle,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { BackendType, ModelInfo } from '../store/slices/llmSlice';
import BrainIcon from '../static/images/SVG/BrainIcon';
import ImageIcon from '../static/images/SVG/ImageIcon';
import AudioWaveformIcon from '../static/images/SVG/AudioWaveformIcon';
import { isTabletWidth } from '../theme/breakpoints';
import CpuIcon from '../static/images/SVG/CpuIcon';
import GpuIcon from '../static/images/SVG/GpuIcon';
import NpuIcon from '../static/images/SVG/NpuIcon';
import ModelFamilyIcon from './ModelFamilyIcon';
import { FrostedToastOverlay } from './FrostedNotificationHost';

interface CustomModelConfigModalProps {
    visible: boolean;
    model: ModelInfo | null;
    onClose: () => void;
    onSave: (updatedModel: ModelInfo) => void;
}

const CONTEXT_OPTIONS = [4096, 8192, 16384, 32768, 65536, 128000, 256000];
const BACKEND_OPTIONS: BackendType[] = ['NPU', 'GPU', 'CPU'];
const SHEEN_START = { x: 0.5, y: 0 };
const SHEEN_END = { x: 0.5, y: 1 };

interface BackendChoiceProps {
    backend: BackendType;
    active: boolean;
    onToggle: (backend: BackendType) => void;
    activeStyle: object;
    idleStyle: object;
    activeTextStyle: object;
    idleTextStyle: object;
    activeInk: string;
    idleInk: string;
}

const BackendChoice = memo(
    ({
        backend,
        active,
        onToggle,
        activeStyle,
        idleStyle,
        activeTextStyle,
        idleTextStyle,
        activeInk,
        idleInk,
    }: BackendChoiceProps) => {
        const handlePress = useCallback(() => {
            onToggle(backend);
        }, [backend, onToggle]);

        const getBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.backendOption,
                active ? activeStyle : idleStyle,
                pressed ? styles.pressedDim : null,
            ],
            [active, activeStyle, idleStyle],
        );

        const IconComponent =
            backend === 'NPU' ? NpuIcon : backend === 'GPU' ? GpuIcon : CpuIcon;

        return (
            <Pressable
                onPress={handlePress}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: active }}
                style={getBtnStyle}>
                <IconComponent color={active ? activeInk : idleInk} size={16} />
                <Text
                    style={[
                        styles.backendOptionText,
                        active ? activeTextStyle : idleTextStyle,
                    ]}>
                    {backend}
                </Text>
            </Pressable>
        );
    },
);

interface ContextChoiceProps {
    tokens: number;
    selected: boolean;
    onSelect: (tokens: number) => void;
    activeStyle: object;
    idleStyle: object;
    activeTextStyle: object;
    idleTextStyle: object;
}

const ContextChoice = memo(
    ({
        tokens,
        selected,
        onSelect,
        activeStyle,
        idleStyle,
        activeTextStyle,
        idleTextStyle,
    }: ContextChoiceProps) => {
        const handlePress = useCallback(() => {
            onSelect(tokens);
        }, [onSelect, tokens]);

        const getBtnStyle = useCallback(
            ({ pressed }: { pressed: boolean }) => [
                styles.contextOption,
                selected ? activeStyle : idleStyle,
                pressed ? styles.pressedDim : null,
            ],
            [activeStyle, idleStyle, selected],
        );

        const label =
            tokens >= 1000 ? `${Math.round(tokens / 1000)}K` : `${tokens}`;

        return (
            <Pressable
                onPress={handlePress}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                style={getBtnStyle}>
                <Text
                    style={[
                        styles.contextOptionText,
                        selected ? activeTextStyle : idleTextStyle,
                    ]}>
                    {label}
                </Text>
            </Pressable>
        );
    },
);

/**
 * Frosted Black & White modal for configuring imported .litertlm model capabilities,
 * supported execution backends, and max context window length.
 */
const CustomModelConfigModal: React.FC<CustomModelConfigModalProps> = ({
    visible,
    model,
    onClose,
    onSave,
}) => {
    const { mode } = useTheme();
    const isDark = mode === 'dark';
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();
    const isTablet = isTabletWidth(width);

    const [displayName, setDisplayName] = useState('');
    const [supportsVision, setSupportsVision] = useState(false);
    const [supportsAudio, setSupportsAudio] = useState(false);
    const [supportsThinking, setSupportsThinking] = useState(false);
    const [supportsFunctionCalling, setSupportsFunctionCalling] = useState(false);
    const [maxContextLength, setMaxContextLength] = useState(4096);
    const [supportedBackends, setSupportedBackends] = useState<BackendType[]>([
        'GPU',
        'CPU',
    ]);

    const dialogDropSV = useSharedValue(visible ? 1 : 0);

    useEffect(() => {
        if (visible) {
            dialogDropSV.value = 0;
            dialogDropSV.value = withSpring(1, {
                damping: 20,
                stiffness: 260,
                mass: 0.85,
            });
        } else {
            dialogDropSV.value = 0;
        }
    }, [dialogDropSV, visible]);

    const dialogDropAnimStyle = useAnimatedStyle(
        () => ({
            opacity: dialogDropSV.value,
            transform: [
                { translateY: (1 - dialogDropSV.value) * -12 },
                { scale: 0.96 + dialogDropSV.value * 0.04 },
            ],
        }),
        [],
    );

    useEffect(() => {
        if (model) {
            setDisplayName(model.name);
            setSupportsVision(!!model.supportsVision);
            setSupportsAudio(!!model.supportsAudio);
            setSupportsThinking(!!model.supportsThinking);
            setSupportsFunctionCalling(!!model.supportsFunctionCalling);
            setMaxContextLength(model.maxContextLength || 4096);
            setSupportedBackends(
                model.supportedBackends?.length
                    ? [...model.supportedBackends]
                    : ['GPU', 'CPU'],
            );
        }
    }, [model]);

    const toggleBackend = useCallback((backend: BackendType) => {
        setSupportedBackends((prev) => {
            if (prev.includes(backend)) {
                if (prev.length === 1) {
                    notifyAlert(
                        'Backend Required',
                        'At least one execution backend must be enabled.',
                    );
                    return prev;
                }
                return prev.filter((b) => b !== backend);
            }
            return [...prev, backend];
        });
    }, []);

    const handleSave = useCallback(() => {
        if (!model) return;
        const trimmedName = displayName.trim() || model.name;

        let badge: string | undefined;
        if (supportsVision && supportsAudio) {
            badge = 'Multimodal';
        } else if (supportsVision) {
            badge = 'Vision';
        } else if (supportsAudio) {
            badge = 'Audio';
        } else if (supportsThinking) {
            badge = 'Reasoning';
        } else if (model.isCoder) {
            badge = 'Coder';
        } else {
            badge = 'Custom';
        }

        const updated: ModelInfo = {
            ...model,
            name: trimmedName,
            supportsVision,
            supportsAudio,
            supportsThinking,
            supportsFunctionCalling,
            maxContextLength,
            supportedBackends,
            badge,
        };

        onSave(updated);
        onClose();
    }, [
        model,
        displayName,
        supportsVision,
        supportsAudio,
        supportsThinking,
        supportsFunctionCalling,
        maxContextLength,
        supportedBackends,
        onSave,
        onClose,
    ]);

    const primaryInk = isDark ? '#FFFFFF' : '#09090B';
    const mutedInk = isDark ? '#A1A1AA' : '#52525B';
    const invertedInk = isDark ? '#090A0D' : '#FFFFFF';

    const switchTrackColor = useMemo(
        () => ({
            false: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(0, 0, 0, 0.15)',
            true: primaryInk,
        }),
        [isDark, primaryInk],
    );

    const glassSheenColors = useMemo(
        () =>
            isDark
                ? ['rgba(255, 255, 255, 0.08)', 'rgba(255, 255, 255, 0.0)']
                : ['rgba(255, 255, 255, 0.9)', 'rgba(255, 255, 255, 0.0)'],
        [isDark],
    );

    const themeStyles = useMemo(() => {
        const dialogBg = isDark
            ? 'rgba(18, 19, 23, 0.97)'
            : 'rgba(248, 248, 250, 0.98)';
        const borderSubtle = isDark
            ? 'rgba(255, 255, 255, 0.14)'
            : 'rgba(0, 0, 0, 0.11)';
        const borderStrong = isDark
            ? 'rgba(255, 255, 255, 0.22)'
            : 'rgba(0, 0, 0, 0.16)';
        const subSurface = isDark
            ? 'rgba(255, 255, 255, 0.05)'
            : 'rgba(0, 0, 0, 0.04)';
        const solidBg = isDark ? '#FFFFFF' : '#090A0D';

        return StyleSheet.create({
            overlayBox: {
                backgroundColor: isDark
                    ? 'rgba(0, 0, 0, 0.78)'
                    : 'rgba(9, 10, 13, 0.45)',
                paddingHorizontal: isTablet ? 40 : 16,
                paddingTop: Math.max(insets.top + 12, 20),
                paddingBottom: Math.max(insets.bottom + 12, 20),
            },
            dialogCard: {
                backgroundColor: dialogBg,
                borderColor: borderStrong,
                maxWidth: isTablet ? 600 : 440,
                maxHeight: height * 0.88,
            },
            iconWell: {
                backgroundColor: subSurface,
                borderColor: borderSubtle,
            },
            inputBox: {
                backgroundColor: subSurface,
                borderColor: borderSubtle,
                color: primaryInk,
            },
            rowSurface: {
                backgroundColor: subSurface,
                borderColor: borderSubtle,
            },
            pillActive: {
                backgroundColor: solidBg,
                borderColor: solidBg,
            },
            pillIdle: {
                backgroundColor: subSurface,
                borderColor: borderSubtle,
            },
            primaryText: {
                color: primaryInk,
            },
            secondaryText: {
                color: mutedInk,
            },
            invertedText: {
                color: invertedInk,
            },
            footerDivider: {
                borderTopColor: borderSubtle,
            },
            cancelBtn: {
                backgroundColor: subSurface,
                borderColor: borderStrong,
            },
            saveBtn: {
                backgroundColor: solidBg,
                borderColor: solidBg,
            },
        });
    }, [height, insets.bottom, insets.top, invertedInk, isDark, isTablet, mutedInk, primaryInk]);

    const getCancelBtnStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.footerButton,
            styles.cancelButton,
            themeStyles.cancelBtn,
            pressed ? styles.pressedDim : null,
        ],
        [themeStyles.cancelBtn],
    );

    const getSaveBtnStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.footerButton,
            themeStyles.saveBtn,
            pressed ? styles.pressedDim : null,
        ],
        [themeStyles.saveBtn],
    );

    if (!model) return null;

    return (
        <Modal
            visible={visible}
            transparent
            statusBarTranslucent
            animationType="fade"
            onRequestClose={onClose}>
            <View style={[styles.overlay, themeStyles.overlayBox]}>
                <Reanimated.View
                    testID="custom-model-config-dialog"
                    style={[styles.dialog, themeStyles.dialogCard, dialogDropAnimStyle]}>
                    <LinearGradient
                        colors={glassSheenColors}
                        start={SHEEN_START}
                        end={SHEEN_END}
                        pointerEvents="none"
                        style={styles.topSheen}
                    />

                    <View style={styles.header}>
                        <View style={styles.headerTopRow}>
                            <View style={[styles.headerIconWell, themeStyles.iconWell]}>
                                <ModelFamilyIcon model={model} color={primaryInk} size={20} />
                            </View>
                            <View style={styles.headerTextCol}>
                                <Text style={[styles.headerTitle, themeStyles.primaryText]}>
                                    Model Settings
                                </Text>
                                <Text
                                    numberOfLines={2}
                                    style={[styles.headerSubtitle, themeStyles.secondaryText]}>
                                    Configure capabilities & hardware acceleration for{' '}
                                    {model.fileName}
                                </Text>
                            </View>
                        </View>
                    </View>

                    <ScrollView
                        showsVerticalScrollIndicator={false}
                        contentContainerStyle={styles.scrollContent}>
                        {/* Display Name */}
                        <View style={styles.section}>
                            <Text style={[styles.label, themeStyles.primaryText]}>
                                Display Name
                            </Text>
                            <TextInput
                                value={displayName}
                                onChangeText={setDisplayName}
                                placeholder="Enter model name"
                                placeholderTextColor={mutedInk}
                                style={[styles.input, themeStyles.inputBox]}
                            />
                        </View>

                        {/* Capabilities Section */}
                        <View style={styles.section}>
                            <Text style={[styles.label, themeStyles.primaryText]}>
                                Capabilities
                            </Text>

                            <View style={[styles.toggleRow, themeStyles.rowSurface]}>
                                <View style={styles.toggleInfo}>
                                    <View style={styles.toggleTitleRow}>
                                        <ImageIcon color={primaryInk} size={18} />
                                        <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                            Image / Vision Support
                                        </Text>
                                    </View>
                                    <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                        Enables photo attachments and multimodal image
                                        understanding.
                                    </Text>
                                </View>
                                <Switch
                                    value={supportsVision}
                                    onValueChange={setSupportsVision}
                                    trackColor={switchTrackColor}
                                    thumbColor={invertedInk}
                                />
                            </View>

                            <View style={[styles.toggleRow, themeStyles.rowSurface]}>
                                <View style={styles.toggleInfo}>
                                    <View style={styles.toggleTitleRow}>
                                        <AudioWaveformIcon color={primaryInk} size={18} />
                                        <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                            Audio Support
                                        </Text>
                                    </View>
                                    <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                        Enables audio/voice attachments and transcription.
                                    </Text>
                                </View>
                                <Switch
                                    value={supportsAudio}
                                    onValueChange={setSupportsAudio}
                                    trackColor={switchTrackColor}
                                    thumbColor={invertedInk}
                                />
                            </View>

                            <View style={[styles.toggleRow, themeStyles.rowSurface]}>
                                <View style={styles.toggleInfo}>
                                    <View style={styles.toggleTitleRow}>
                                        <BrainIcon color={primaryInk} size={18} />
                                        <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                            Reasoning / Thinking
                                        </Text>
                                    </View>
                                    <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                        Enables chain-of-thought reasoning tokens and thinking tags.
                                    </Text>
                                </View>
                                <Switch
                                    value={supportsThinking}
                                    onValueChange={setSupportsThinking}
                                    trackColor={switchTrackColor}
                                    thumbColor={invertedInk}
                                />
                            </View>

                            <View style={[styles.toggleRow, themeStyles.rowSurface]}>
                                <View style={styles.toggleInfo}>
                                    <View style={styles.toggleTitleRow}>
                                        <CpuIcon color={primaryInk} size={18} />
                                        <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                            Function Calling / Tools
                                        </Text>
                                    </View>
                                    <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                        Allows model to trigger tools, agents, and structured
                                        functions.
                                    </Text>
                                </View>
                                <Switch
                                    value={supportsFunctionCalling}
                                    onValueChange={setSupportsFunctionCalling}
                                    trackColor={switchTrackColor}
                                    thumbColor={invertedInk}
                                />
                            </View>
                        </View>

                        {/* Backends Selection */}
                        <View style={styles.section}>
                            <Text style={[styles.label, themeStyles.primaryText]}>
                                Supported Acceleration Backends
                            </Text>
                            <View style={styles.backendsGrid}>
                                {BACKEND_OPTIONS.map((b) => (
                                    <BackendChoice
                                        key={b}
                                        backend={b}
                                        active={supportedBackends.includes(b)}
                                        onToggle={toggleBackend}
                                        activeStyle={themeStyles.pillActive}
                                        idleStyle={themeStyles.pillIdle}
                                        activeTextStyle={themeStyles.invertedText}
                                        idleTextStyle={themeStyles.primaryText}
                                        activeInk={invertedInk}
                                        idleInk={primaryInk}
                                    />
                                ))}
                            </View>
                        </View>

                        {/* Max Context Length */}
                        <View style={styles.section}>
                            <Text style={[styles.label, themeStyles.primaryText]}>
                                Max Context Length: {maxContextLength.toLocaleString()} tokens
                            </Text>
                            <View style={styles.contextGrid}>
                                {CONTEXT_OPTIONS.map((tokens) => (
                                    <ContextChoice
                                        key={tokens}
                                        tokens={tokens}
                                        selected={maxContextLength === tokens}
                                        onSelect={setMaxContextLength}
                                        activeStyle={themeStyles.pillActive}
                                        idleStyle={themeStyles.pillIdle}
                                        activeTextStyle={themeStyles.invertedText}
                                        idleTextStyle={themeStyles.primaryText}
                                    />
                                ))}
                            </View>
                        </View>
                    </ScrollView>

                    {/* Footer Actions */}
                    <View style={[styles.footer, themeStyles.footerDivider]}>
                        <Pressable onPress={onClose} style={getCancelBtnStyle}>
                            <Text style={[styles.footerButtonText, themeStyles.primaryText]}>
                                Cancel
                            </Text>
                        </Pressable>
                        <Pressable onPress={handleSave} style={getSaveBtnStyle}>
                            <Text style={[styles.footerButtonText, themeStyles.invertedText]}>
                                Save Changes
                            </Text>
                        </Pressable>
                    </View>
                </Reanimated.View>
            </View>
            <FrostedToastOverlay active={visible} />
        </Modal>
    );
};

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    dialog: {
        width: '100%',
        borderRadius: 26,
        padding: 20,
        borderWidth: 1,
        overflow: 'hidden',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.35,
        shadowRadius: 24,
        elevation: 16,
    },
    topSheen: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 90,
    },
    header: {
        marginBottom: 14,
    },
    headerTopRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
    },
    headerIconWell: {
        width: 40,
        height: 40,
        borderRadius: 12,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    headerTextCol: {
        flex: 1,
        minWidth: 0,
    },
    headerTitle: {
        fontSize: 19,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    headerSubtitle: {
        fontSize: 12.5,
        marginTop: 3,
        lineHeight: 17,
    },
    scrollContent: {
        gap: 14,
        paddingBottom: 10,
    },
    section: {
        gap: 8,
    },
    label: {
        fontSize: 13,
        fontWeight: '600',
    },
    input: {
        borderWidth: 1,
        borderRadius: 14,
        paddingHorizontal: 14,
        paddingVertical: 11,
        fontSize: 14,
    },
    toggleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 14,
        borderWidth: 1,
    },
    toggleInfo: {
        flex: 1,
        paddingRight: 12,
    },
    toggleTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginBottom: 2,
    },
    toggleTitle: {
        fontSize: 13.5,
        fontWeight: '600',
    },
    toggleDesc: {
        fontSize: 11,
        lineHeight: 15,
    },
    backendsGrid: {
        flexDirection: 'row',
        gap: 10,
    },
    backendOption: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        paddingVertical: 10,
        borderRadius: 12,
        borderWidth: 1,
    },
    backendOptionText: {
        fontSize: 13,
        fontWeight: '700',
    },
    contextGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
    },
    contextOption: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: 1,
    },
    contextOptionText: {
        fontSize: 12,
        fontWeight: '600',
    },
    footer: {
        flexDirection: 'row',
        gap: 12,
        marginTop: 14,
        paddingTop: 14,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    footerButton: {
        flex: 1,
        minHeight: 44,
        borderRadius: 999,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 14,
    },
    cancelButton: {},
    footerButtonText: {
        fontSize: 14,
        fontWeight: '700',
    },
    pressedDim: {
        opacity: 0.72,
    },
});

export default memo(CustomModelConfigModal);
