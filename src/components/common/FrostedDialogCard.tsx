import React, { memo, useEffect, useMemo } from 'react';
import {
  Modal,
  Pressable,
  StyleProp,
  StyleSheet,
  Text,
  View,
  ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';
import { useAppTheme } from '../../theme/useAppTheme';
import { CloseIcon } from '../icons/AppIcons';
import { FrostedToastOverlay } from '../FrostedNotificationHost';
import TopGlassSheen from './TopGlassSheen';

export const DIALOG_CARD_SPRING = { damping: 20, stiffness: 270, mass: 0.85 } as const;

export interface FrostedDialogCardProps {
  visible: boolean;
  onDismiss?: () => void;
  title?: string;
  subtitle?: string;
  cardTestID?: string;
  closeButtonTestID?: string;
  closeAccessibilityLabel?: string;
  headerLeftSlot?: React.ReactNode;
  showCloseButton?: boolean;
  backdropDismissible?: boolean;
  statusBarTranslucent?: boolean;
  unmountWhenHidden?: boolean;
  enableToastOverlay?: boolean;
  tabletMaxWidth?: number;
  phoneMaxWidth?: number;
  maxHeightRatio?: number;
  cardStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Unified centered liquid-glass dialog / picker card with spring entrance,
 * top specular sheen, optional close button, and local toast overlay.
 */
const FrostedDialogCard = memo(
  ({
    visible,
    onDismiss,
    title,
    subtitle,
    cardTestID,
    closeButtonTestID,
    closeAccessibilityLabel = 'Close',
    headerLeftSlot,
    showCloseButton = true,
    backdropDismissible = true,
    statusBarTranslucent = true,
    unmountWhenHidden = true,
    enableToastOverlay = true,
    tabletMaxWidth = 500,
    phoneMaxWidth = 400,
    maxHeightRatio = 0.85,
    cardStyle,
    children,
  }: FrostedDialogCardProps) => {
    const theme = useAppTheme();
    const insets = useSafeAreaInsets();
    const { width, height, isTablet } = useResponsiveLayout();

    const opacitySV = useSharedValue(0);
    const scaleSV = useSharedValue(0.92);
    const translateYSV = useSharedValue(16);

    useEffect(() => {
      if (!visible) {
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(opacitySV);
          cancelAnimation(scaleSV);
          cancelAnimation(translateYSV);
        }
        return;
      }

      opacitySV.value = 0;
      scaleSV.value = 0.92;
      translateYSV.value = 16;

      if (typeof withTiming === 'function') {
        opacitySV.value = withTiming(1, { duration: 190 });
      } else {
        opacitySV.value = 1;
      }
      if (typeof withSpring === 'function') {
        scaleSV.value = withSpring(1, DIALOG_CARD_SPRING);
        translateYSV.value = withSpring(0, DIALOG_CARD_SPRING);
      } else {
        scaleSV.value = 1;
        translateYSV.value = 0;
      }

      return () => {
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(opacitySV);
          cancelAnimation(scaleSV);
          cancelAnimation(translateYSV);
        }
      };
    }, [opacitySV, scaleSV, translateYSV, visible]);

    const cardAnimStyle = useAnimatedStyle(
      () => ({
        opacity: opacitySV.value,
        transform: [{ translateY: translateYSV.value }, { scale: scaleSV.value }],
      }),
      [],
    );

    const dynamicCardStyle = useMemo(
      () => ({
        backgroundColor: theme.colors.dialog,
        borderColor: theme.colors.borderStrong,
        maxWidth: isTablet
          ? tabletMaxWidth
          : Math.min(phoneMaxWidth, Math.max(260, width - 32)),
        maxHeight: Math.round(height * maxHeightRatio),
        borderRadius: theme.radii.dialog,
      }),
      [
        height,
        isTablet,
        maxHeightRatio,
        phoneMaxWidth,
        tabletMaxWidth,
        theme.colors.borderStrong,
        theme.colors.dialog,
        theme.radii.dialog,
        width,
      ],
    );

    const overlayPadding = useMemo(
      () => ({
        backgroundColor: theme.colors.scrim,
        paddingTop: Math.max(insets.top + 12, 20),
        paddingBottom: Math.max(insets.bottom + 12, 20),
        paddingHorizontal: isTablet ? 40 : 16,
      }),
      [insets.bottom, insets.top, isTablet, theme.colors.scrim],
    );

    if (unmountWhenHidden && !visible) {
      return null;
    }

    return (
      <Modal
        visible={visible}
        transparent
        animationType="none"
        statusBarTranslucent={statusBarTranslucent}
        onRequestClose={onDismiss}>
        <View style={[styles.overlay, overlayPadding]}>
          {backdropDismissible && onDismiss ? (
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel="Dismiss dialog"
            />
          ) : null}

          <Reanimated.View
            testID={cardTestID}
            style={[
              styles.card,
              theme.shadows.dialog,
              dynamicCardStyle,
              cardStyle,
              cardAnimStyle,
            ]}>
            <TopGlassSheen height={110} />

            {title || subtitle || headerLeftSlot || (showCloseButton && onDismiss) ? (
              <View style={styles.headerRow}>
                {headerLeftSlot}
                <View style={styles.headerCol}>
                  {title ? (
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.title,
                        theme.typography.variants.cardHeading,
                        { color: theme.colors.text },
                      ]}>
                      {title}
                    </Text>
                  ) : null}
                  {subtitle ? (
                    <Text
                      numberOfLines={2}
                      style={[
                        styles.subtitle,
                        theme.typography.variants.controlHint,
                        { color: theme.colors.secondaryText },
                      ]}>
                      {subtitle}
                    </Text>
                  ) : null}
                </View>
                {showCloseButton && onDismiss ? (
                  <Pressable
                    testID={closeButtonTestID}
                    onPress={onDismiss}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={closeAccessibilityLabel}
                    style={({ pressed }) => [
                      styles.closeBtn,
                      {
                        backgroundColor: theme.colors.surfacePill,
                        borderColor: theme.colors.border,
                      },
                      pressed ? styles.closeBtnPressed : null,
                    ]}>
                    <CloseIcon color={theme.colors.text} size={14} />
                  </Pressable>
                ) : null}
              </View>
            ) : null}

            {children}
          </Reanimated.View>
        </View>

        {enableToastOverlay && typeof FrostedToastOverlay === 'function' ? (
          <FrostedToastOverlay active={visible} />
        ) : null}
      </Modal>
    );
  },
);

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  card: {
    width: '100%',
    borderWidth: 1,
    padding: 18,
    gap: 12,
    overflow: 'hidden',
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  headerCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  title: {
    flexShrink: 1,
  },
  subtitle: {
    flexShrink: 1,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.94 }],
  },
});

export default FrostedDialogCard;
