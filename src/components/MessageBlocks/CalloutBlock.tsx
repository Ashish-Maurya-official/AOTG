import React, { memo, useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { EvidenceSource } from '../../agentCore/types';
import type { CalloutKind } from '../../utils/MessageParser';
import { useAppTheme } from '../../theme/useAppTheme';
import { AlertTriangleIcon, InfoCircleIcon, TipBulbIcon } from '../icons/AppIcons';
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
        return <AlertTriangleIcon color={color} size={16} strokeWidth={2} />;
    }

    if (kind === 'tip') {
        return <TipBulbIcon color={color} size={16} strokeWidth={1.9} />;
    }

    return <InfoCircleIcon color={color} size={16} strokeWidth={1.9} />;
});

const CalloutBlock: React.FC<CalloutBlockProps> = memo(({
    content,
    kind = 'note',
    sources,
    onPressCitation,
    onPressImage,
}) => {
    const theme = useAppTheme();

    const themeTokens = useMemo(() => {
        if (kind === 'warning' || kind === 'caution') {
            return {
                cardBg: theme.colors.errorSoft,
                borderColor: theme.colors.errorBorder,
                wellBg: theme.isDark ? 'rgba(255, 69, 58, 0.16)' : 'rgba(255, 59, 48, 0.14)',
                accent: theme.colors.error,
            };
        }
        if (kind === 'tip') {
            return {
                cardBg: theme.colors.successSoft,
                borderColor: theme.isDark ? 'rgba(48, 209, 88, 0.24)' : 'rgba(52, 199, 89, 0.22)',
                wellBg: theme.isDark ? 'rgba(48, 209, 88, 0.16)' : 'rgba(52, 199, 89, 0.14)',
                accent: theme.colors.success,
            };
        }
        return {
            cardBg: theme.isDark ? theme.colors.surface : theme.colors.surfaceSolid,
            borderColor: theme.colors.border,
            wellBg: theme.colors.surfacePill,
            accent: theme.colors.codePillText,
        };
    }, [theme.colors, theme.isDark, kind]);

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
