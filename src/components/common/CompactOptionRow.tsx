import React, { memo, useMemo } from 'react';
import {
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import ScalePressable from './ScalePressable';
import { CheckIcon, ChevronIcon } from '../icons/AppIcons';
import { useAppTheme } from '../../theme/useAppTheme';

export interface CompactOptionRowProps {
  title: string;
  subtitle?: string;
  selected?: boolean;
  disabled?: boolean;
  leftSlot?: React.ReactNode;
  rightSlot?: React.ReactNode;
  indicator?: 'check-badge' | 'check-circle' | 'chevron' | 'none';
  badgeLabel?: string;
  onPress?: () => void;
  testID?: string;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/**
 * Frosted card option row used in pickers (models, voices, audio routes, servers).
 */
const CompactOptionRow = memo(
  ({
    title,
    subtitle,
    selected = false,
    disabled = false,
    leftSlot,
    rightSlot,
    indicator = 'check-badge',
    badgeLabel,
    onPress,
    testID,
    accessibilityLabel,
    style,
  }: CompactOptionRowProps) => {
    const theme = useAppTheme();

    const rowSurface = useMemo(
      () => ({
        backgroundColor: selected ? theme.colors.surfaceActive : theme.colors.surfaceSubtle,
        borderColor: selected ? theme.colors.borderActive : theme.colors.border,
      }),
      [selected, theme.colors.border, theme.colors.borderActive, theme.colors.surfaceActive, theme.colors.surfaceSubtle],
    );

    const renderIndicator = () => {
      if (rightSlot !== undefined) return rightSlot;
      if (indicator === 'none') return null;
      if (indicator === 'chevron') {
        return (
          <View
            style={[
              styles.iconWell,
              {
                backgroundColor: theme.colors.surfacePill,
                borderColor: theme.colors.border,
              },
            ]}>
            <ChevronIcon color={theme.colors.text} size={14} direction="right" strokeWidth={2.2} />
          </View>
        );
      }
      if (indicator === 'check-circle') {
        return selected ? (
          <View style={[styles.checkCircleFilled, { backgroundColor: theme.colors.solidBg }]}>
            <CheckIcon color={theme.colors.solidInk} size={12} strokeWidth={2.6} />
          </View>
        ) : (
          <View style={[styles.checkCircleIdle, { borderColor: theme.colors.borderStrong }]} />
        );
      }
      return selected ? (
        <View
          style={[
            styles.activeBadge,
            {
              backgroundColor: theme.colors.surfacePill,
              borderColor: theme.colors.borderStrong,
            },
          ]}>
          <CheckIcon color={theme.colors.text} size={12} strokeWidth={2.3} />
          {badgeLabel ? (
            <Text style={[styles.badgeText, { color: theme.colors.text }]}>{badgeLabel}</Text>
          ) : null}
        </View>
      ) : null;
    };

    return (
      <ScalePressable
        testID={testID}
        onPress={onPress}
        disabled={disabled}
        scaleTo={0.97}
        accessibilityRole="button"
        accessibilityState={{ selected, disabled }}
        accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
        style={[
          styles.row,
          rowSurface,
          disabled ? styles.disabled : null,
          style,
        ]}>
        <View style={styles.leftRow}>
          {leftSlot}
          <View style={styles.textCol}>
            <Text numberOfLines={1} style={[styles.title, { color: theme.colors.text }]}>
              {title}
            </Text>
            {subtitle ? (
              <Text numberOfLines={2} style={[styles.subtitle, { color: theme.colors.secondaryText }]}>
                {subtitle}
              </Text>
            ) : null}
          </View>
        </View>
        {renderIndicator()}
      </ScalePressable>
    );
  },
);

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  leftRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  textCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 19,
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '400',
    lineHeight: 17,
  },
  iconWell: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleFilled: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleIdle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
  },
  activeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  badgeText: {
    fontSize: 11,
    fontWeight: '700',
  },
  disabled: {
    opacity: 0.48,
  },
});

export default CompactOptionRow;
