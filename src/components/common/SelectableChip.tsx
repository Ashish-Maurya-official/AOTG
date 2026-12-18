import React, { memo, useMemo } from 'react';
import {
  AccessibilityRole,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  TextStyle,
  View,
  ViewStyle,
} from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';

export interface SelectableChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
  disabled?: boolean;
  dotColor?: string;
  leftSlot?: React.ReactNode;
  variant?: 'solid' | 'outline';
  compact?: boolean;
  testID?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
}

/**
 * Text-driven pill chip with padding (never fixed height on text parent).
 */
const SelectableChip = memo(
  ({
    label,
    selected = false,
    onPress,
    disabled = false,
    dotColor,
    leftSlot,
    variant = 'solid',
    compact = false,
    testID,
    accessibilityRole = 'button',
    accessibilityLabel,
    style,
    textStyle,
  }: SelectableChipProps) => {
    const theme = useAppTheme();

    const surfaceStyles = useMemo(() => {
      if (variant === 'outline') {
        return {
          container: {
            backgroundColor: selected ? theme.colors.surfaceActive : theme.colors.surfaceSubtle,
            borderColor: selected ? theme.colors.borderActive : theme.colors.border,
          },
          text: {
            color: selected ? theme.colors.text : theme.colors.secondaryText,
            fontWeight: selected
              ? theme.typography.weights.bold
              : theme.typography.weights.semibold,
          },
        };
      }

      return {
        container: {
          backgroundColor: selected ? theme.colors.solidBg : theme.colors.surfaceSubtle,
          borderColor: selected ? theme.colors.solidBg : theme.colors.border,
        },
        text: {
          color: selected ? theme.colors.solidInk : theme.colors.secondaryText,
          fontWeight: selected
            ? theme.typography.weights.bold
            : theme.typography.weights.semibold,
        },
      };
    }, [selected, theme, variant]);

    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole={accessibilityRole}
        accessibilityState={{ selected, disabled }}
        accessibilityLabel={accessibilityLabel ?? label}
        style={({ pressed }) => [
          styles.chip,
          compact ? styles.chipCompact : styles.chipDefault,
          surfaceStyles.container,
          pressed ? styles.pressed : null,
          disabled ? styles.disabled : null,
          style,
        ]}>
        {dotColor ? <View style={[styles.dot, { backgroundColor: dotColor }]} /> : null}
        {leftSlot}
        <Text
          numberOfLines={1}
          style={[
            compact ? styles.labelCompact : styles.labelDefault,
            surfaceStyles.text,
            textStyle,
          ]}>
          {label}
        </Text>
      </Pressable>
    );
  },
);

const styles = StyleSheet.create({
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    gap: 6,
    flexShrink: 0,
  },
  chipDefault: {
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  chipCompact: {
    paddingHorizontal: 11,
    paddingVertical: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  labelDefault: {
    fontSize: 12,
    lineHeight: 16,
  },
  labelCompact: {
    fontSize: 11,
    lineHeight: 15,
  },
  pressed: {
    opacity: 0.8,
    transform: [{ scale: 0.97 }],
  },
  disabled: {
    opacity: 0.48,
  },
});

export default SelectableChip;
