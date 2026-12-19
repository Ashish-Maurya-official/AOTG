import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    Pressable,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    View,
} from 'react-native';
import { notifyAlert } from '../services/appNotificationService';
import { useAppTheme } from '../theme/useAppTheme';
import { BackendType, ModelInfo } from '../store/slices/llmSlice';
import BrainIcon from '../static/images/SVG/BrainIcon';
import ImageIcon from '../static/images/SVG/ImageIcon';
import AudioWaveformIcon from '../static/images/SVG/AudioWaveformIcon';
import CpuIcon from '../static/images/SVG/CpuIcon';
import GpuIcon from '../static/images/SVG/GpuIcon';
import NpuIcon from '../static/images/SVG/NpuIcon';
import ModelFamilyIcon from './ModelFamilyIcon';
import FrostedDialogCard from './common/FrostedDialogCard';
import SelectableChip from './common/SelectableChip';
import { scanLocalModelFile, type ModelCompatibilityReport } from '../services/compatibilityScanner';
import { inferQuantizationFromFilename } from '../utils/modelMatching';

interface CustomModelConfigModalProps {
    visible: boolean;
    model: ModelInfo | null;
    modelPath?: string;
    onClose: () => void;
    onSave: (updatedModel: ModelInfo) => void;
}

const CONTEXT_OPTIONS = [4096, 8192, 16384, 32768, 65536, 128000, 256000];
const BACKEND_OPTIONS: BackendType[] = ['NPU', 'GPU', 'CPU'];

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

/**
 * Frosted Black & White modal for configuring imported .litertlm model capabilities,
 * supported execution backends, and max context window length.
 */
const CustomModelConfigModal: React.FC<CustomModelConfigModalProps> = ({
    visible,
    model,
    modelPath,
    onClose,
    onSave,
}) => {
    const theme = useAppTheme();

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
    const [isScanning, setIsScanning] = useState(false);
    const [scanReport, setScanReport] = useState<ModelCompatibilityReport | null>(null);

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
            setScanReport(null);
        }
    }, [model]);

    const handleScanModel = useCallback(async () => {
        if (!model || isScanning) return;
        const targetPath = modelPath || model.fileName;
        setIsScanning(true);
        try {
            const report = await scanLocalModelFile(targetPath, {
                fileName: model.fileName,
                requestedContextCap: maxContextLength,
                bypassCache: true,
            });
            setScanReport(report);
            if (!report) {
                notifyAlert('Scan Unavailable', 'Could not inspect this model file on the current platform.');
                return;
            }
            if (report.metadataAvailable) {
                setSupportsVision(report.supportsVision);
                setSupportsAudio(report.supportsAudio);
                setSupportsThinking(report.supportsThinking);
                setSupportsFunctionCalling(report.supportsFunctionCalling);
                if (report.compiledMaxContextTokens > 0) {
                    setMaxContextLength(report.compiledMaxContextTokens);
                }
                const nextBackends = (report.effectiveTextBackends.length > 0
                    ? report.effectiveTextBackends
                    : report.reportedTextBackends
                ).filter((b): b is BackendType => b === 'NPU' || b === 'GPU' || b === 'CPU');
                if (nextBackends.length > 0) {
                    setSupportedBackends(nextBackends);
                }
            }
        } finally {
            setIsScanning(false);
        }
    }, [isScanning, maxContextLength, model, modelPath]);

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
            quantization: scanReport?.quantization || inferQuantizationFromFilename(model.fileName) || model.quantization,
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
        scanReport?.quantization,
        onSave,
        onClose,
    ]);

    const primaryInk = theme.colors.text;
    const mutedInk = theme.colors.secondaryText;
    const invertedInk = theme.colors.solidInk;

    const switchTrackColor = useMemo(
        () => ({
            false: theme.colors.switchTrackOff,
            true: primaryInk,
        }),
        [primaryInk, theme.colors.switchTrackOff],
    );

    const themeStyles = useMemo(
        () => ({
            iconWell: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
            },
            inputBox: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
                color: primaryInk,
            },
            rowSurface: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
            },
            pillActive: {
                backgroundColor: theme.colors.solidBg,
                borderColor: theme.colors.solidBg,
            },
            pillIdle: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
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
                borderTopColor: theme.colors.divider,
            },
            cancelBtn: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.borderStrong,
            },
            saveBtn: {
                backgroundColor: theme.colors.solidBg,
                borderColor: theme.colors.solidBg,
            },
        }),
        [invertedInk, mutedInk, primaryInk, theme.colors],
    );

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

    const capabilityItems = useMemo(
        () => [
            {
                key: 'vision',
                title: 'Image / Vision Support',
                desc: 'Enables photo attachments and multimodal image understanding.',
                icon: <ImageIcon color={primaryInk} size={18} />,
                value: supportsVision,
                onChange: setSupportsVision,
            },
            {
                key: 'audio',
                title: 'Audio Support',
                desc: 'Enables audio/voice attachments and transcription.',
                icon: <AudioWaveformIcon color={primaryInk} size={18} />,
                value: supportsAudio,
                onChange: setSupportsAudio,
            },
            {
                key: 'thinking',
                title: 'Reasoning / Thinking',
                desc: 'Enables chain-of-thought reasoning tokens and thinking tags.',
                icon: <BrainIcon color={primaryInk} size={18} />,
                value: supportsThinking,
                onChange: setSupportsThinking,
            },
            {
                key: 'tools',
                title: 'Function Calling / Tools',
                desc: 'Allows model to trigger tools, agents, and structured functions.',
                icon: <CpuIcon color={primaryInk} size={18} />,
                value: supportsFunctionCalling,
                onChange: setSupportsFunctionCalling,
            },
        ],
        [
            primaryInk,
            supportsAudio,
            supportsFunctionCalling,
            supportsThinking,
            supportsVision,
        ],
    );

    if (!model) return null;

    return (
        <FrostedDialogCard
            visible={visible}
            onDismiss={onClose}
            title="Model Settings"
            subtitle={`Configure capabilities & hardware acceleration for ${model.fileName}`}
            showCloseButton={false}
            backdropDismissible={false}
            cardTestID="custom-model-config-dialog"
            tabletMaxWidth={600}
            phoneMaxWidth={440}
            maxHeightRatio={0.88}
            headerLeftSlot={
                <View style={[styles.headerIconWell, themeStyles.iconWell]}>
                    <ModelFamilyIcon model={model} color={primaryInk} size={20} />
                </View>
            }
            cardStyle={styles.dialogOverride}>
            <ScrollView
                showsVerticalScrollIndicator={false}
                contentContainerStyle={styles.scrollContent}>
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

                <View style={styles.section}>
                    <View style={styles.scanHeaderRow}>
                        <Text style={[styles.label, themeStyles.primaryText]}>
                            Compatibility Scan
                        </Text>
                        <Pressable
                            onPress={handleScanModel}
                            disabled={isScanning}
                            accessibilityRole="button"
                            accessibilityLabel="Scan model file"
                            style={[styles.scanButton, themeStyles.pillIdle]}>
                            <Text style={[styles.scanButtonText, themeStyles.primaryText]}>
                                {isScanning ? 'Scanning...' : 'Scan Model File'}
                            </Text>
                        </Pressable>
                    </View>
                    {scanReport ? (
                        <View style={[styles.scanSummaryCard, themeStyles.rowSurface]}>
                            <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                {scanReport.verdict} · {scanReport.format.toUpperCase()}
                                {scanReport.quantization ? ` · ${scanReport.quantization.toUpperCase()}` : ''}
                            </Text>
                            <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                Type: {scanReport.modelType} · Backends: {scanReport.effectiveTextBackends.join(', ') || 'None'}
                                {scanReport.compiledMaxContextTokens > 0 ? ` · Ctx: ${scanReport.compiledMaxContextTokens}` : ''}
                                {scanReport.socName ? ` · SoC: ${scanReport.socName}` : ''}
                            </Text>
                            {scanReport.blockers.map((issue) => (
                                <Text key={`b-${issue.code}`} style={[styles.toggleDesc, themeStyles.primaryText]}>
                                    Blocker: {issue.message}
                                </Text>
                            ))}
                            {scanReport.warnings.map((issue) => (
                                <Text key={`w-${issue.code}`} style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                    Warning: {issue.message}
                                </Text>
                            ))}
                        </View>
                    ) : null}
                </View>

                <View style={styles.section}>
                    <Text style={[styles.label, themeStyles.primaryText]}>
                        Capabilities
                    </Text>
                    {capabilityItems.map((cap) => (
                        <View key={cap.key} style={[styles.toggleRow, themeStyles.rowSurface]}>
                            <View style={styles.toggleInfo}>
                                <View style={styles.toggleTitleRow}>
                                    {cap.icon}
                                    <Text style={[styles.toggleTitle, themeStyles.primaryText]}>
                                        {cap.title}
                                    </Text>
                                </View>
                                <Text style={[styles.toggleDesc, themeStyles.secondaryText]}>
                                    {cap.desc}
                                </Text>
                            </View>
                            <Switch
                                value={cap.value}
                                onValueChange={cap.onChange}
                                trackColor={switchTrackColor}
                                thumbColor={invertedInk}
                            />
                        </View>
                    ))}
                </View>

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

                <View style={styles.section}>
                    <Text style={[styles.label, themeStyles.primaryText]}>
                        Max Context Length: {maxContextLength.toLocaleString()} tokens
                    </Text>
                    <View style={styles.contextGrid}>
                        {CONTEXT_OPTIONS.map((tokens) => (
                            <SelectableChip
                                key={tokens}
                                label={tokens >= 1000 ? `${Math.round(tokens / 1000)}K` : `${tokens}`}
                                selected={maxContextLength === tokens}
                                onPress={() => setMaxContextLength(tokens)}
                                accessibilityRole="radio"
                            />
                        ))}
                    </View>
                </View>
            </ScrollView>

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
        </FrostedDialogCard>
    );
};

const styles = StyleSheet.create({
    dialogOverride: {
        padding: 20,
        gap: 14,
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
    scrollContent: {
        gap: 14,
        paddingBottom: 10,
    },
    section: {
        gap: 8,
    },
    scanHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
    },
    scanButton: {
        borderWidth: 1,
        borderRadius: 10,
        paddingHorizontal: 10,
        paddingVertical: 6,
    },
    scanButtonText: {
        fontSize: 12,
        fontWeight: '600',
    },
    scanSummaryCard: {
        borderWidth: 1,
        borderRadius: 14,
        paddingHorizontal: 12,
        paddingVertical: 10,
        gap: 4,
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
        fontSize: 14,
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
    footer: {
        flexDirection: 'row',
        gap: 12,
        marginTop: 4,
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
