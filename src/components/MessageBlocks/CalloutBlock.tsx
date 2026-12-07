import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import type { EvidenceSource } from '../../agentCore/types';
import type { CalloutKind } from '../../utils/MessageParser';
import { useTheme } from '../../theme/ThemeProvider';
import TextBlock from './TextBlock';

interface CalloutBlockProps {
    content: string;
    kind?: CalloutKind;
    sources?: EvidenceSource[];
    onPressCitation?: (citationNumber: number, source: EvidenceSource) => void;
    onPressImage?: (uri: string) => void;
}

const CALLOUT_LABELS: Record<CalloutKind, string> = {
    note: 'NOTE',
    tip: 'TIP',
    important: 'IMPORTANT',
    warning: 'WARNING',
    caution: 'CAUTION',
};

const CalloutIcon = memo(({ kind, color }: { kind: CalloutKind; color: string }) => {
    if (kind === 'warning' || kind === 'caution') {
        return (
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                <Path
                    d="M12 4 3 20h18L12 4Z"
                    stroke={color}
                    strokeWidth={2}
                    strokeLinejoin="round"
                />
                <Path d="M12 10v4.5M12 17.5h.01" stroke={color} strokeWidth={2} strokeLinecap="round" />
            </Svg>
        );
    }

    if (kind === 'tip') {
        return (
            <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
                <Path
                    d="M9.5 18h5M10 21h4M12 3a6 6 0 0 0-3.8 10.64c.62.52 1.05 1.24 1.21 2.04l.09.32h5l.09-.32c.16-.8.59-1.52 1.21-2.04A6 6 0 0 0 12 3Z"
                    stroke={color}
                    strokeWidth={1.9}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                />
            </Svg>
        );
    }

    return (
        <Svg width={16} height={16} viewBox="0 0 24 24" fill="none">
            <Circle cx={12} cy={12} r={9} stroke={color} strokeWidth={1.9} />
            <Path d="M12 11v5M12 8h.01" stroke={color} strokeWidth={2} strokeLinecap="round" />
        </Svg>
    );
});

const CalloutBlock: React.FC<CalloutBlockProps> = memo(({
    content,
    kind = 'note',
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';

    const themeTokens = useMemo(() => {
        if (kind === 'warning' || kind === 'caution') {
            return {
                cardBg: isDark ? 'rgba(255, 69, 58, 0.08)' : 'rgba(255, 59, 48, 0.06)',
                borderColor: isDark ? 'rgba(255, 69, 58, 0.24)' : 'rgba(255, 59, 48, 0.22)',
                wellBg: isDark ? 'rgba(255, 69, 58, 0.16)' : 'rgba(255, 59, 48, 0.14)',
                accent: colors.error,
            };
        }
        if (kind === 'tip') {
            return {
                cardBg: isDark ? 'rgba(48, 209, 88, 0.08)' : 'rgba(52, 199, 89, 0.06)',
                borderColor: isDark ? 'rgba(48, 209, 88, 0.24)' : 'rgba(52, 199, 89, 0.22)',
                wellBg: isDark ? 'rgba(48, 209, 88, 0.16)' : 'rgba(52, 199, 89, 0.14)',
                accent: colors.success,
            };
        }
        return {
            cardBg: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(17, 24, 39, 0.10)',
            wellBg: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(17, 24, 39, 0.06)',
            accent: isDark ? '#E5E7EB' : '#1F2937',
        };
    }, [colors.error, colors.success, isDark, kind]);

    const bodyText = content.trim() || CALLOUT_LABELS[kind];

    return (
        <View
            style={[
                styles.container,
                {
                    backgroundColor: themeTokens.cardBg,
                    borderColor: themeTokens.borderColor,
                },
            ]}>
            <View
                style={[
                    styles.iconWell,
                    {
                        backgroundColor: themeTokens.wellBg,
                        borderColor: themeTokens.borderColor,
                    },
                ]}>
                <CalloutIcon kind={kind} color={themeTokens.accent} />
            </View>

            <View style={styles.contentCol}>
                <Text style={[styles.kindLabel, { color: themeTokens.accent }]}>
                    {CALLOUT_LABELS[kind]}
                </Text>
                <TextBlock
                    content={bodyText}
                    sources={sources}
                    onPressCitation={onPressCitation}
                    onPressImage={onPressImage}
                />
            </View>
        </View>
    );
});

const styles = StyleSheet.create({
    container: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
        padding: 14,
        borderRadius: 20,
        borderWidth: 1,
        marginVertical: 8,
    },
    iconWell: {
        width: 34,
        height: 34,
        borderRadius: 17,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 1,
        flexShrink: 0,
    },
    contentCol: {
        flex: 1,
        gap: 4,
    },
    kindLabel: {
        fontSize: 10.5,
        fontWeight: '700',
        letterSpacing: 0.7,
    },
});

export default CalloutBlock;
