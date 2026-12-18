import React, { memo } from 'react';
import { Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import { useAppTheme } from '../../theme/useAppTheme';

export interface EmptyStateViewProps {
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * Shared empty-state card/container for lists (history, models, repos, memories, benchmarks).
 */
const EmptyStateView = memo(
  ({
    title,
    subtitle,
    icon,
    actionLabel,
    onAction,
    style,
    testID,
  }: EmptyStateViewProps) => {
    const theme = useAppTheme();

    return (
      <View
        testID={testID}
        style={[
          styles.container,
          {
            backgroundColor: theme.colors.surfaceSubtle,
            borderColor: theme.colors.border,
          },
          style,
        ]}>
        {icon ? <View style={styles.iconWrap}>{icon}</View> : null}
        <Text style={[styles.title, { color: theme.colors.text }]}>{title}</Text>
        {subtitle ? (
          <Text style={[styles.subtitle, { color: theme.colors.secondaryText }]}>{subtitle}</Text>
        ) : null}
        {actionLabel && onAction ? (
          <Pressable
            onPress={onAction}
            accessibilityRole="button"
            accessibilityLabel={actionLabel}
            style={({ pressed }) => [
              styles.actionBtn,
              { backgroundColor: theme.colors.solidBg },
              pressed ? styles.actionBtnPressed : null,
            ]}>
            <Text style={[styles.actionBtnText, { color: theme.colors.solidInk }]}>
              {actionLabel}
            </Text>
          </Pressable>
        ) : null}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  container: {
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingVertical: 20,
    alignItems: 'center',
    gap: 6,
  },
  iconWrap: {
    marginBottom: 4,
  },
  title: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 12,
    fontWeight: '400',
    lineHeight: 17,
    textAlign: 'center',
  },
  actionBtn: {
    marginTop: 8,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  actionBtnPressed: {
    opacity: 0.82,
  },
  actionBtnText: {
    fontSize: 12,
    fontWeight: '700',
  },
});

export default EmptyStateView;
