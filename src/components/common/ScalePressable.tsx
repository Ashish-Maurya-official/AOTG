import React, { memo, useCallback } from 'react';
import {
  Insets,
  Pressable,
  StyleProp,
  ViewStyle,
  type AccessibilityRole,
  type AccessibilityState,
} from 'react-native';
import Reanimated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

export const PRESS_SPRING = { damping: 16, stiffness: 320, mass: 0.7 } as const;

export interface ScalePressableProps {
  onPress?: () => void;
  onLongPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  pressableStyle?: StyleProp<ViewStyle>;
  scaleTo?: number;
  hitSlop?: number | Insets;
  testID?: string;
  accessibilityRole?: AccessibilityRole;
  accessibilityState?: AccessibilityState;
  accessibilityLabel?: string;
  children: React.ReactNode;
}

/**
 * Spring-animated pressable wrapper matching LiveTalk / liquid-glass physics.
 * Safely degrades to timing/instant transitions in partial Reanimated test mocks.
 */
const ScalePressable = memo(
  ({
    onPress,
    onLongPress,
    disabled,
    style,
    pressableStyle,
    scaleTo = 0.965,
    hitSlop,
    testID,
    accessibilityRole,
    accessibilityState,
    accessibilityLabel,
    children,
  }: ScalePressableProps) => {
    const scaleSV = useSharedValue(1);

    const handlePressIn = useCallback(() => {
      if (disabled) return;
      if (typeof withSpring === 'function') {
        scaleSV.value = withSpring(scaleTo, PRESS_SPRING);
      } else if (typeof withTiming === 'function') {
        scaleSV.value = withTiming(scaleTo, { duration: 100 });
      } else {
        scaleSV.value = scaleTo;
      }
    }, [disabled, scaleSV, scaleTo]);

    const handlePressOut = useCallback(() => {
      if (typeof withSpring === 'function') {
        scaleSV.value = withSpring(1, PRESS_SPRING);
      } else if (typeof withTiming === 'function') {
        scaleSV.value = withTiming(1, { duration: 100 });
      } else {
        scaleSV.value = 1;
      }
    }, [scaleSV]);

    const scaleAnimStyle = useAnimatedStyle(
      () => ({
        transform: [{ scale: scaleSV.value }],
      }),
      [],
    );

    return (
      <Pressable
        testID={testID}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        disabled={disabled}
        hitSlop={hitSlop}
        accessibilityRole={accessibilityRole}
        accessibilityState={accessibilityState}
        accessibilityLabel={accessibilityLabel}
        style={pressableStyle}>
        <Reanimated.View style={[style, scaleAnimStyle]}>{children}</Reanimated.View>
      </Pressable>
    );
  },
);

export default ScalePressable;
