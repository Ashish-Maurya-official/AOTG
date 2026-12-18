import React, { memo, useEffect, useMemo, useRef } from 'react';
import {
  Modal,
  PanResponder,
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

export const SHEET_SPRING = { damping: 22, stiffness: 250, mass: 0.85 } as const;

export interface FrostedModalSheetProps {
  visible: boolean;
  onDismiss: () => void;
  title?: string;
  subtitle?: string;
  sheetTestID?: string;
  dismissLabel?: string;
  closeButtonTestID?: string;
  closeAccessibilityLabel?: string;
  tabletMaxWidth?: number;
  maxHeightRatio?: number;
  fillHeight?: boolean;
  minHeight?: number;
  showHandle?: boolean;
  dragToDismiss?: boolean;
  statusBarTranslucent?: boolean;
  unmountWhenHidden?: boolean;
  enableToastOverlay?: boolean;
  headerRightSlot?: React.ReactNode;
  subHeaderSlot?: React.ReactNode;
  headerContent?: React.ReactNode;
  sheetStyle?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Unified UI-thread Reanimated bottom sheet with swipe-to-dismiss PanResponder,
 * tablet centered dialog adaptation, top liquid-glass sheen, and toast overlay.
 */
const FrostedModalSheet = memo(
  ({
    visible,
    onDismiss,
    title,
    subtitle,
    sheetTestID,
    dismissLabel = 'Dismiss modal',
    closeButtonTestID,
    closeAccessibilityLabel = 'Close',
    tabletMaxWidth = 640,
    maxHeightRatio = 0.88,
    fillHeight = false,
    minHeight,
    showHandle = true,
    dragToDismiss = true,
    statusBarTranslucent = true,
    unmountWhenHidden = false,
    enableToastOverlay = true,
    headerRightSlot,
    subHeaderSlot,
    headerContent,
    sheetStyle,
    contentStyle,
    children,
  }: FrostedModalSheetProps) => {
    const theme = useAppTheme();
    const insets = useSafeAreaInsets();
    const { width, height, isTablet } = useResponsiveLayout();

    const progressSV = useSharedValue(0);
    const dragYSV = useSharedValue(0);
    const onDismissRef = useRef(onDismiss);
    onDismissRef.current = onDismiss;

    useEffect(() => {
      if (visible) {
        dragYSV.value = 0;
        progressSV.value = 0;
        if (typeof withSpring === 'function') {
          progressSV.value = withSpring(1, SHEET_SPRING);
        } else if (typeof withTiming === 'function') {
          progressSV.value = withTiming(1, { duration: 220 });
        } else {
          progressSV.value = 1;
        }
      } else {
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(progressSV);
          cancelAnimation(dragYSV);
        }
        progressSV.value = 0;
        dragYSV.value = 0;
      }
    }, [dragYSV, progressSV, visible]);

    const panResponder = useMemo(
      () =>
        PanResponder.create({
          onMoveShouldSetPanResponder: (_, gesture) =>
            dragToDismiss && gesture.dy > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
          onPanResponderMove: (_, gesture) => {
            if (dragToDismiss && gesture.dy > 0) {
              dragYSV.value = gesture.dy;
            }
          },
          onPanResponderRelease: (_, gesture) => {
            if (dragToDismiss && (gesture.dy > 90 || gesture.vy > 0.45)) {
              onDismissRef.current();
            } else if (typeof withSpring === 'function') {
              dragYSV.value = withSpring(0, SHEET_SPRING);
            } else {
              dragYSV.value = 0;
            }
          },
          onPanResponderTerminate: () => {
            if (typeof withSpring === 'function') {
              dragYSV.value = withSpring(0, SHEET_SPRING);
            } else {
              dragYSV.value = 0;
            }
          },
        }),
      [dragToDismiss, dragYSV],
    );

    const backdropAnimStyle = useAnimatedStyle(
      () => ({
        opacity: progressSV.value,
      }),
      [],
    );

    const sheetAnimStyle = useAnimatedStyle(
      () => ({
        opacity: 0.25 + progressSV.value * 0.75,
        transform: [
          {
            translateY: (1 - progressSV.value) * 48 + dragYSV.value,
          },
          { scale: isTablet ? 0.96 + progressSV.value * 0.04 : 1 },
        ],
      }),
      [isTablet],
    );

    const dynamicContainerStyle = useMemo(
      () => {
        const tabletHeight = Math.round(height * Math.min(0.92, maxHeightRatio + 0.02));
        const phoneHeight = Math.round(height * maxHeightRatio);
        return {
          backgroundColor: theme.colors.sheet,
          borderColor: theme.colors.borderStrong,
          ...(isTablet
            ? {
                width: Math.min(tabletMaxWidth, Math.max(320, width - 48)),
                maxWidth: tabletMaxWidth,
                maxHeight: tabletHeight,
                ...(fillHeight ? { height: tabletHeight } : null),
                borderRadius: theme.radii.sheet,
                borderWidth: 1,
                paddingBottom: 20,
              }
            : {
                width: '100%' as const,
                maxHeight: phoneHeight,
                ...(fillHeight ? { height: phoneHeight } : null),
                borderTopLeftRadius: theme.radii.sheet,
                borderTopRightRadius: theme.radii.sheet,
                borderTopWidth: 1,
                borderLeftWidth: 1,
                borderRightWidth: 1,
                paddingBottom: Math.max(insets.bottom + 12, 20),
              }),
          ...(minHeight !== undefined ? { minHeight } : null),
        };
      },
      [
        fillHeight,
        height,
        insets.bottom,
        isTablet,
        maxHeightRatio,
        minHeight,
        tabletMaxWidth,
        theme.colors.borderStrong,
        theme.colors.sheet,
        theme.radii.sheet,
        width,
      ],
    );

    if (unmountWhenHidden && !visible) {
      return null;
    }

    return (
      <Modal
        visible={visible}
        animationType="none"
        transparent
        statusBarTranslucent={statusBarTranslucent}
        onRequestClose={onDismiss}>
        <View style={[styles.overlay, isTablet ? styles.overlayTablet : null]}>
          <Reanimated.View
            style={[
              styles.backdrop,
              { backgroundColor: theme.colors.scrimSheet },
              backdropAnimStyle,
            ]}>
            <Pressable
              style={styles.backdropHit}
              onPress={onDismiss}
              accessibilityRole="button"
              accessibilityLabel={dismissLabel}
            />
          </Reanimated.View>

          <Reanimated.View
            testID={sheetTestID}
            style={[
              styles.sheetBase,
              theme.shadows.sheet,
              dynamicContainerStyle,
              sheetStyle,
              sheetAnimStyle,
            ]}>
            <TopGlassSheen height={130} />
            <View {...panResponder.panHandlers}>
              {showHandle && !isTablet ? (
                <View style={styles.handleWrap}>
                  <View style={[styles.handleBar, { backgroundColor: theme.colors.handleBar }]} />
                </View>
              ) : isTablet ? (
                <View style={styles.tabletTopSpacer} />
              ) : null}

              {headerContent ??
                (title || headerRightSlot ? (
                  <View style={styles.headerRow}>
                    <View style={styles.headerCol}>
                      {title ? (
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.headerTitle,
                            theme.typography.variants.sheetTitle,
                            { color: theme.colors.text },
                          ]}>
                          {title}
                        </Text>
                      ) : null}
                      {subtitle ? (
                        <Text
                          numberOfLines={2}
                          style={[
                            styles.headerSubtitle,
                            theme.typography.variants.controlHint,
                            { color: theme.colors.secondaryText },
                          ]}>
                          {subtitle}
                        </Text>
                      ) : null}
                    </View>
                    <View style={styles.headerRightRow}>
                      {headerRightSlot}
                      <Pressable
                        testID={closeButtonTestID}
                        hitSlop={8}
                        onPress={onDismiss}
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
                        <CloseIcon color={theme.colors.text} size={15} />
                      </Pressable>
                    </View>
                  </View>
                ) : null)}
            </View>

            {subHeaderSlot}

            <View style={[fillHeight ? styles.bodyFill : styles.bodyWrap, contentStyle]}>{children}</View>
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
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
  overlayTablet: {
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  backdropHit: {
    flex: 1,
  },
  sheetBase: {
    overflow: 'hidden',
  },
  handleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  handleBar: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
  tabletTopSpacer: {
    height: 16,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 18,
    paddingTop: 4,
    paddingBottom: 10,
  },
  headerCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  headerTitle: {
    flexShrink: 1,
  },
  headerSubtitle: {
    flexShrink: 1,
  },
  headerRightRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnPressed: {
    opacity: 0.72,
    transform: [{ scale: 0.94 }],
  },
  bodyWrap: {
    flexShrink: 1,
  },
  bodyFill: {
    flex: 1,
    minHeight: 0,
  },
});

export default FrostedModalSheet;
