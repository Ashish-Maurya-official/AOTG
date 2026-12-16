import React, { memo, useCallback } from 'react';
import {
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { useTheme } from '../theme/ThemeProvider';
import { RootState } from '../store/store';
import { getAllPals, resolveActivePal, selectPal } from '../store/slices/palSlice';
import {
    setContextCap,
    setResponseTone,
    setTemperature,
    setThinkingEnabled,
    setTopK,
    setTopP,
    type ContextCap,
    type ResponseTone,
} from '../store/slices/llmSlice';
import { CloseIcon } from './SharedIcons';
import MonochromeSegmentedPills from './MonochromeSegmentedPills';

export interface QuickGenerationSheetProps {
    visible: boolean;
    onClose: () => void;
    supportsThinking?: boolean;
    onResetContext?: () => void;
    onOpenFullPersonalization?: () => void;
}

const TEMP_PRESETS = [0.2, 0.5, 0.7, 0.9];
const TOP_K_PRESETS: Array<{ label: string; value: number | null }> = [
    { label: 'Auto', value: null },
    { label: '20', value: 20 },
    { label: '40', value: 40 },
    { label: '64', value: 64 },
];
const TOP_P_PRESETS: Array<{ label: string; value: number | null }> = [
    { label: 'Auto', value: null },
    { label: '0.80', value: 0.8 },
    { label: '0.90', value: 0.9 },
    { label: '0.95', value: 0.95 },
];
const CAP_OPTIONS: Array<{ key: ContextCap; label: string }> = [
    { key: 2048, label: '2K' },
    { key: 4096, label: '4K' },
    { key: 8192, label: '8K' },
];
const TONE_OPTIONS: Array<{ key: ResponseTone; label: string }> = [
    { key: 'concise', label: 'Concise' },
    { key: 'balanced', label: 'Balanced' },
    { key: 'detailed', label: 'Detailed' },
];

const QuickGenerationSheet: React.FC<QuickGenerationSheetProps> = memo(({
    visible,
    onClose,
    supportsThinking = false,
    onResetContext,
    onOpenFullPersonalization,
}) => {
    const { mode } = useTheme();
    const isDark = mode === 'dark';
    const dispatch = useDispatch();

    const inferencePrefs = useSelector((state: RootState) => state.llm.inferencePrefs);
    const palState = useSelector((state: RootState) => state.pal);
    const allPals = getAllPals(palState?.customPals || []);
    const activePal = resolveActivePal(palState?.activePalId || 'pal_default', palState?.customPals || []);

    const bg = isDark ? '#14161D' : '#FFFFFF';
    const subBg = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(17,24,39,0.05)';
    const borderColor = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(17,24,39,0.12)';
    const primaryText = isDark ? '#FFFFFF' : '#111827';
    const secondaryText = isDark ? '#9A9CA5' : '#6B7280';
    const activeBg = isDark ? '#FFFFFF' : '#111827';
    const activeText = isDark ? '#111827' : '#FFFFFF';

    const handleSelectPal = useCallback((palId: string) => {
        dispatch(selectPal(palId));
    }, [dispatch]);

    const handleStepTemp = useCallback((delta: number) => {
        dispatch(setTemperature(Math.round((inferencePrefs.temperature + delta) * 100) / 100));
    }, [dispatch, inferencePrefs.temperature]);

    return (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
            <View style={styles.backdrop}>
                <View style={[styles.sheet, { backgroundColor: bg, borderColor }]}>
                    <View style={styles.header}>
                        <View style={styles.headerTextCol}>
                            <Text style={[styles.title, { color: primaryText }]}>Persona &amp; Inference</Text>
                            <Text style={[styles.subtitle, { color: secondaryText }]}>
                                Tune LiteRT-LM samplers and active Pal without leaving chat
                            </Text>
                        </View>
                        <Pressable
                            onPress={onClose}
                            accessibilityRole="button"
                            accessibilityLabel="Close Quick Settings"
                            style={[styles.closeBtn, { backgroundColor: subBg, borderColor }]}>
                            <CloseIcon size={15} color={primaryText} />
                        </Pressable>
                    </View>

                    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scrollBody}>
                        <View style={styles.sectionHeaderRow}>
                            <Text style={[styles.sectionLabel, { color: primaryText }]}>Active Persona</Text>
                            {onOpenFullPersonalization ? (
                                <Pressable
                                    onPress={() => {
                                        onClose();
                                        onOpenFullPersonalization();
                                    }}>
                                    <Text style={[styles.linkText, { color: primaryText }]}>Manage Pals</Text>
                                </Pressable>
                            ) : null}
                        </View>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.hRow}>
                            {allPals.map((pal) => {
                                const selected = pal.id === activePal.id;
                                return (
                                    <Pressable
                                        key={pal.id}
                                        onPress={() => handleSelectPal(pal.id)}
                                        style={[
                                            styles.chip,
                                            {
                                                backgroundColor: selected ? activeBg : subBg,
                                                borderColor: selected ? activeBg : borderColor,
                                            },
                                        ]}>
                                        {pal.accentColor ? (
                                            <View style={[styles.colorDot, { backgroundColor: pal.accentColor }]} />
                                        ) : null}
                                        <Text style={[styles.chipText, { color: selected ? activeText : primaryText }]}>
                                            {pal.name}
                                        </Text>
                                    </Pressable>
                                );
                            })}
                        </ScrollView>

                        <View style={styles.sectionHeaderRow}>
                            <Text style={[styles.sectionLabel, { color: primaryText }]}>
                                Temperature ({(activePal.temperature ?? inferencePrefs.temperature).toFixed(2)})
                            </Text>
                            {activePal.temperature !== undefined ? (
                                <Text style={[styles.hintInline, { color: secondaryText }]}>Pal override</Text>
                            ) : null}
                        </View>
                        <View style={styles.wrapRow}>
                            {TEMP_PRESETS.map((val) => {
                                const selected = Math.abs(inferencePrefs.temperature - val) < 0.03;
                                return (
                                    <Pressable
                                        key={val}
                                        onPress={() => dispatch(setTemperature(val))}
                                        style={[styles.chip, { backgroundColor: selected ? activeBg : subBg, borderColor: selected ? activeBg : borderColor }]}>
                                        <Text style={[styles.chipText, { color: selected ? activeText : primaryText }]}>{val}</Text>
                                    </Pressable>
                                );
                            })}
                            <Pressable onPress={() => handleStepTemp(-0.05)} style={[styles.chip, { backgroundColor: subBg, borderColor }]}>
                                <Text style={[styles.chipText, { color: primaryText }]}>-0.05</Text>
                            </Pressable>
                            <Pressable onPress={() => handleStepTemp(0.05)} style={[styles.chip, { backgroundColor: subBg, borderColor }]}>
                                <Text style={[styles.chipText, { color: primaryText }]}>+0.05</Text>
                            </Pressable>
                        </View>

                        <Text style={[styles.sectionLabel, { color: primaryText }]}>Top-K &amp; Top-P</Text>
                        <View style={styles.wrapRow}>
                            {TOP_K_PRESETS.map((opt) => {
                                const selected = (inferencePrefs.topK ?? null) === opt.value;
                                return (
                                    <Pressable
                                        key={`k-${opt.label}`}
                                        onPress={() => dispatch(setTopK(opt.value))}
                                        style={[styles.chip, { backgroundColor: selected ? activeBg : subBg, borderColor: selected ? activeBg : borderColor }]}>
                                        <Text style={[styles.chipText, { color: selected ? activeText : primaryText }]}>K:{opt.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>
                        <View style={styles.wrapRow}>
                            {TOP_P_PRESETS.map((opt) => {
                                const current = inferencePrefs.topP ?? null;
                                const selected = opt.value === null ? current === null : current !== null && Math.abs(current - opt.value) < 0.01;
                                return (
                                    <Pressable
                                        key={`p-${opt.label}`}
                                        onPress={() => dispatch(setTopP(opt.value))}
                                        style={[styles.chip, { backgroundColor: selected ? activeBg : subBg, borderColor: selected ? activeBg : borderColor }]}>
                                        <Text style={[styles.chipText, { color: selected ? activeText : primaryText }]}>P:{opt.label}</Text>
                                    </Pressable>
                                );
                            })}
                        </View>

                        <Text style={[styles.sectionLabel, { color: primaryText }]}>Context Cap</Text>
                        <MonochromeSegmentedPills
                            options={CAP_OPTIONS}
                            selectedKey={inferencePrefs.contextCap}
                            onSelect={(cap) => dispatch(setContextCap(cap))}
                            isDark={isDark}
                            accessibilityLabel="Quick Context Cap"
                        />

                        <Text style={[styles.sectionLabel, { color: primaryText }]}>Response Tone</Text>
                        <MonochromeSegmentedPills
                            options={TONE_OPTIONS}
                            selectedKey={inferencePrefs.responseTone}
                            onSelect={(tone) => dispatch(setResponseTone(tone))}
                            isDark={isDark}
                            accessibilityLabel="Quick Response Tone"
                        />

                        {supportsThinking ? (
                            <View style={styles.footerActions}>
                                <Pressable
                                    onPress={() => dispatch(setThinkingEnabled(!inferencePrefs.thinkingEnabled))}
                                    style={[
                                        styles.actionBtn,
                                        {
                                            backgroundColor: inferencePrefs.thinkingEnabled ? activeBg : subBg,
                                            borderColor,
                                        },
                                    ]}>
                                    <Text style={[styles.actionBtnText, { color: inferencePrefs.thinkingEnabled ? activeText : primaryText }]}>
                                        Thinking: {inferencePrefs.thinkingEnabled ? 'On' : 'Off'}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : null}

                        {onResetContext ? (
                            <Pressable
                                onPress={() => {
                                    onResetContext();
                                    onClose();
                                }}
                                style={[styles.actionBtn, { backgroundColor: subBg, borderColor }]}>
                                <Text style={[styles.actionBtnText, { color: primaryText }]}>
                                    Reset Live Context Window
                                </Text>
                            </Pressable>
                        ) : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
});

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.55)',
        justifyContent: 'flex-end',
    },
    sheet: {
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        borderWidth: 1,
        maxHeight: '82%',
        paddingHorizontal: 18,
        paddingTop: 16,
        paddingBottom: 24,
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        marginBottom: 14,
    },
    headerTextCol: { flex: 1, minWidth: 0 },
    title: { fontSize: 17, fontWeight: '700' },
    subtitle: { fontSize: 12, marginTop: 2 },
    closeBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    scrollBody: { gap: 10, paddingBottom: 8 },
    sectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginTop: 4,
    },
    sectionLabel: { fontSize: 13, fontWeight: '600', marginTop: 4 },
    linkText: { fontSize: 12, fontWeight: '700', textDecorationLine: 'underline' },
    hintInline: { fontSize: 11, fontWeight: '500' },
    hRow: { gap: 8, paddingVertical: 2 },
    wrapRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 12,
        paddingVertical: 7,
    },
    chipText: { fontSize: 12, fontWeight: '600' },
    colorDot: { width: 8, height: 8, borderRadius: 4 },
    footerActions: { flexDirection: 'row', gap: 10, marginTop: 6 },
    actionBtn: {
        borderRadius: 999,
        borderWidth: 1,
        paddingHorizontal: 14,
        paddingVertical: 10,
        alignItems: 'center',
        marginTop: 4,
    },
    actionBtnText: { fontSize: 12.5, fontWeight: '700' },
});

export default QuickGenerationSheet;
