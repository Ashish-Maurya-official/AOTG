import React, { memo, useCallback, useMemo } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import CopyIcon from '../../static/images/SVG/CopyIcon';
import { CheckCircleIcon } from '../TaskIcons';

export interface HeaderToggleOption<T extends string> {
    key: T;
    label: string;
}

interface TogglePillItemProps<T extends string> {
    option: HeaderToggleOption<T>;
    active: boolean;
    onSelect: (key: T) => void;
    activeBg: string;
    activeTextColor: string;
    inactiveTextColor: string;
}

function TogglePillItemInner<T extends string>({
    option,
    active,
    onSelect,
    activeBg,
    activeTextColor,
    inactiveTextColor,
}: TogglePillItemProps<T>) {
    const handlePress = useCallback(() => {
        onSelect(option.key);
    }, [onSelect, option.key]);

    return (
        <Pressable
            onPress={handlePress}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            style={[
                styles.toggleItem,
                active ? { backgroundColor: activeBg } : null,
            ]}>
            <Text
                style={[
                    styles.toggleItemText,
                    { color: active ? activeTextColor : inactiveTextColor },
                ]}>
                {option.label}
            </Text>
        </Pressable>
    );
}

const TogglePillItem = memo(TogglePillItemInner) as typeof TogglePillItemInner;

export interface BlockHeaderProps {
    label: string;
    surface?: 'dark' | 'light';
    copied?: boolean;
    onCopy?: () => void;
    copyLabel?: string;
    showTrafficLights?: boolean;
    toggleOptions?: Array<HeaderToggleOption<string>>;
    selectedToggle?: string;
    onSelectToggle?: (key: string) => void;
}

const BlockHeader = memo(({
    label,
    surface = 'dark',
    copied = false,
    onCopy,
    copyLabel = 'Copy',
    showTrafficLights = false,
    toggleOptions,
    selectedToggle,
    onSelectToggle,
}: BlockHeaderProps) => {
    const isDarkSurface = surface === 'dark';

    const palette = useMemo(
        () => ({
            headerBg: isDarkSurface ? '#1E2028' : 'rgba(17, 24, 39, 0.04)',
            borderColor: isDarkSurface ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.08)',
            labelColor: isDarkSurface ? '#B0B3BE' : '#4B5563',
            pillBg: isDarkSurface ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)',
            pillBorder: isDarkSurface ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 24, 39, 0.10)',
            pillText: isDarkSurface ? '#E5E7EB' : '#1F2937',
            successColor: isDarkSurface ? '#30D158' : '#16A34A',
            toggleTrackBg: isDarkSurface ? 'rgba(255, 255, 255, 0.06)' : 'rgba(17, 24, 39, 0.06)',
            toggleActiveBg: isDarkSurface ? '#FFFFFF' : '#111827',
            toggleActiveText: isDarkSurface ? '#090A0D' : '#FFFFFF',
            toggleInactiveText: isDarkSurface ? '#9A9CA5' : '#6B7280',
        }),
        [isDarkSurface],
    );

    const handleToggleSelect = useCallback(
        (key: string) => {
            onSelectToggle?.(key);
        },
        [onSelectToggle],
    );

    const getCopyStyle = useCallback(
        ({ pressed }: { pressed: boolean }) => [
            styles.copyPill,
            {
                backgroundColor: palette.pillBg,
                borderColor: copied ? palette.successColor : palette.pillBorder,
            },
            pressed ? styles.copyPillPressed : null,
        ],
        [copied, palette.pillBg, palette.pillBorder, palette.successColor],
    );

    return (
        <View
            style={[
                styles.header,
                {
                    backgroundColor: palette.headerBg,
                    borderBottomColor: palette.borderColor,
                },
            ]}>
            <View style={styles.leftRow}>
                {showTrafficLights ? (
                    <View style={styles.dotsRow}>
                        <View style={[styles.dot, styles.dotRed]} />
                        <View style={[styles.dot, styles.dotAmber]} />
                        <View style={[styles.dot, styles.dotGreen]} />
                    </View>
                ) : null}
                <Text numberOfLines={1} style={[styles.labelText, { color: palette.labelColor }]}>
                    {label}
                </Text>
            </View>

            <View style={styles.rightRow}>
                {toggleOptions && toggleOptions.length > 0 && onSelectToggle ? (
                    <View
                        style={[
                            styles.toggleTrack,
                            {
                                backgroundColor: palette.toggleTrackBg,
                                borderColor: palette.pillBorder,
                            },
                        ]}>
                        {toggleOptions.map((option) => (
                            <TogglePillItem
                                key={option.key}
                                option={option}
                                active={option.key === selectedToggle}
                                onSelect={handleToggleSelect}
                                activeBg={palette.toggleActiveBg}
                                activeTextColor={palette.toggleActiveText}
                                inactiveTextColor={palette.toggleInactiveText}
                            />
                        ))}
                    </View>
                ) : null}

                {onCopy ? (
                    <Pressable onPress={onCopy} hitSlop={8} style={getCopyStyle}>
                        {copied ? (
                            <CheckCircleIcon color={palette.successColor} size={12} />
                        ) : (
                            <CopyIcon color={palette.pillText} size={12} />
                        )}
                        <Text
                            style={[
                                styles.copyText,
                                { color: copied ? palette.successColor : palette.pillText },
                            ]}>
                            {copied ? 'Copied' : copyLabel}
                        </Text>
                    </Pressable>
                ) : null}
            </View>
        </View>
    );
});

const styles = StyleSheet.create({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderBottomWidth: StyleSheet.hairlineWidth,
        gap: 10,
    },
    leftRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 1,
        minWidth: 0,
    },
    dotsRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
    },
    dotRed: {
        backgroundColor: '#FF5F56',
    },
    dotAmber: {
        backgroundColor: '#FFBD2E',
    },
    dotGreen: {
        backgroundColor: '#27C93F',
    },
    labelText: {
        fontSize: 12,
        fontWeight: '600',
        fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace',
        letterSpacing: 0.2,
        flexShrink: 1,
    },
    rightRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexShrink: 0,
    },
    toggleTrack: {
        flexDirection: 'row',
        alignItems: 'center',
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
        padding: 2,
    },
    toggleItem: {
        paddingHorizontal: 9,
        paddingVertical: 4,
        borderRadius: 999,
    },
    toggleItemText: {
        fontSize: 11,
        fontWeight: '600',
    },
    copyPill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        borderWidth: StyleSheet.hairlineWidth,
    },
    copyPillPressed: {
        opacity: 0.72,
    },
    copyText: {
        fontSize: 11,
        fontWeight: '600',
    },
});

export default BlockHeader;
