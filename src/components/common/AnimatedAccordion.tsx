import React, { memo, useCallback, useEffect, useRef, useState } from 'react';
import {
  LayoutChangeEvent,
  Pressable,
  StyleProp,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';
import Reanimated, {
  Easing,
  SharedValue,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

export const ACCORDION_DURATION_MS = 240;

const getAccordionEasing = () =>
  typeof Easing?.bezier === 'function' ? Easing.bezier(0.22, 1, 0.36, 1) : Easing?.ease;

export interface AccordionHeaderRenderState {
  expanded: boolean;
  chevronAnimStyle: ReturnType<typeof useAnimatedStyle>;
  badgeFadeStyle: ReturnType<typeof useAnimatedStyle>;
  progressSV: SharedValue<number>;
  toggle: () => void;
}

export interface AnimatedAccordionProps {
  defaultExpanded?: boolean;
  expanded?: boolean;
  onExpandedChange?: (nextExpanded: boolean) => void;
  containerStyle?: StyleProp<ViewStyle>;
  expandedContainerStyle?: StyleProp<ViewStyle>;
  triggerStyle?: StyleProp<ViewStyle>;
  triggerPressedStyle?: StyleProp<ViewStyle>;
  dividerColor?: string;
  dividerStyle?: StyleProp<ViewStyle>;
  bodyStyle?: StyleProp<ViewStyle>;
  testID?: string;
  bodyTestID?: string;
  accessibilityLabel?: string;
  renderHeader: (state: AccordionHeaderRenderState) => React.ReactNode;
  children: React.ReactNode;
}

/**
 * Shared Reanimated height-measuring accordion (`240ms` ease-out cubic curve)
 * backing Settings category panels, ThinkBlock, and DetailsBlock.
 */
const AnimatedAccordion = memo(
  ({
    defaultExpanded = false,
    expanded: controlledExpanded,
    onExpandedChange,
    containerStyle,
    expandedContainerStyle,
    triggerStyle,
    triggerPressedStyle,
    dividerColor,
    dividerStyle,
    bodyStyle,
    testID,
    bodyTestID,
    accessibilityLabel,
    renderHeader,
    children,
  }: AnimatedAccordionProps) => {
    const [uncontrolledExpanded, setUncontrolledExpanded] = useState(defaultExpanded);
    const expanded = controlledExpanded !== undefined ? controlledExpanded : uncontrolledExpanded;
    const expandedRef = useRef(expanded);
    expandedRef.current = expanded;

    const progressSV = useSharedValue(expanded ? 1 : 0);
    const contentHeightSV = useSharedValue(0);
    const contentHeightRef = useRef(0);

    useEffect(() => {
      if (controlledExpanded === undefined) return;
      const easing = getAccordionEasing();
      if (typeof withTiming === 'function') {
        progressSV.value = withTiming(controlledExpanded ? 1 : 0, {
          duration: ACCORDION_DURATION_MS,
          ...(easing ? { easing } : {}),
        });
      } else {
        progressSV.value = controlledExpanded ? 1 : 0;
      }
    }, [controlledExpanded, progressSV]);

    useEffect(() => {
      return () => {
        if (typeof cancelAnimation === 'function') {
          cancelAnimation(progressSV);
        }
      };
    }, [progressSV]);

    const handleBodyLayout = useCallback(
      (event: LayoutChangeEvent) => {
        const nextHeight = event.nativeEvent.layout.height;
        if (nextHeight > 0 && Math.abs(contentHeightRef.current - nextHeight) > 0.5) {
          contentHeightRef.current = nextHeight;
          contentHeightSV.value = nextHeight;
        }
      },
      [contentHeightSV],
    );

    const chevronAnimStyle = useAnimatedStyle(
      () => ({
        transform: [{ rotate: `${Math.round(progressSV.value * 180)}deg` }],
      }),
      [progressSV],
    );

    const badgeFadeStyle = useAnimatedStyle(
      () => ({
        opacity: Math.min(1, Math.max(0, 1 - progressSV.value / 0.45)),
      }),
      [progressSV],
    );

    const clipAnimStyle = useAnimatedStyle(() => {
      const h = contentHeightSV.value;
      if (h <= 0) {
        return { height: 0 };
      }
      return {
        height: Math.max(0, progressSV.value * h),
      };
    }, [contentHeightSV, progressSV]);

    const toggle = useCallback(() => {
      const next = !expandedRef.current;
      expandedRef.current = next;
      const easing = getAccordionEasing();
      if (typeof withTiming === 'function') {
        progressSV.value = withTiming(next ? 1 : 0, {
          duration: ACCORDION_DURATION_MS,
          ...(easing ? { easing } : {}),
        });
      } else {
        progressSV.value = next ? 1 : 0;
      }
      if (controlledExpanded === undefined) {
        setUncontrolledExpanded(next);
      }
      onExpandedChange?.(next);
    }, [controlledExpanded, onExpandedChange, progressSV]);

    const getTriggerStyle = useCallback(
      ({ pressed }: { pressed: boolean }) => [
        triggerStyle,
        pressed ? triggerPressedStyle ?? styles.defaultTriggerPressed : null,
      ],
      [triggerPressedStyle, triggerStyle],
    );

    return (
      <View
        testID={testID}
        style={[containerStyle, expanded ? expandedContainerStyle : null]}>
        <Pressable
          onPress={toggle}
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          accessibilityLabel={accessibilityLabel}
          style={getTriggerStyle}>
          {renderHeader({ expanded, chevronAnimStyle, badgeFadeStyle, progressSV, toggle })}
        </Pressable>

        <Reanimated.View
          testID={bodyTestID}
          pointerEvents={expanded ? 'auto' : 'none'}
          accessibilityElementsHidden={!expanded}
          importantForAccessibility={expanded ? 'auto' : 'no-hide-descendants'}
          style={[styles.clip, clipAnimStyle]}>
          <View onLayout={handleBodyLayout} style={[styles.bodyMeasure, bodyStyle]}>
            {dividerColor ? (
              <View style={[styles.divider, { backgroundColor: dividerColor }, dividerStyle]} />
            ) : null}
            {children}
          </View>
        </Reanimated.View>
      </View>
    );
  },
);

const styles = StyleSheet.create({
  defaultTriggerPressed: {
    opacity: 0.78,
  },
  clip: {
    overflow: 'hidden',
  },
  bodyMeasure: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
});

export default AnimatedAccordion;
