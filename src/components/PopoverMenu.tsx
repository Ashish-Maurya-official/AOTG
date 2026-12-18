import React, { memo, useCallback } from 'react';
import { Animated, Pressable, StyleProp, StyleSheet, Text, View, ViewStyle } from 'react-native';
import Reanimated, { FadeIn, FadeOut, ZoomIn, ZoomOut } from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';

export interface PopoverMenuItem {
  key: string;
  icon: React.ReactNode;
  label: string;
  onPress: () => void;
  color?: string;
  testID?: string;
}

interface PopoverMenuProps {
  visible: boolean;
  onClose: () => void;
  items: PopoverMenuItem[];
  anchorStyle: Animated.WithAnimatedValue<StyleProp<ViewStyle>>;
  colors?: any;
  isDark?: boolean;
}

const PopoverMenu: React.FC<PopoverMenuProps> = ({
  visible,
  onClose,
  items,
  anchorStyle,
}) => {
  const theme = useAppTheme();

  const handleClose = useCallback(() => {
    onClose();
  }, [onClose]);

  if (!visible) return null;

  const itemBaseBg = theme.isDark ? theme.colors.surfaceSubtle : theme.colors.surfaceSolid;

  return (
    <Reanimated.View
      entering={typeof FadeIn?.duration === 'function' ? FadeIn.duration(220) : undefined}
      exiting={typeof FadeOut?.duration === 'function' ? FadeOut.duration(150) : undefined}
      style={[StyleSheet.absoluteFill, styles.wrapper]}>
      <Pressable
        style={[
          styles.backdrop,
          { backgroundColor: theme.isDark ? 'rgba(0,0,0,0.2)' : 'rgba(0,0,0,0.05)' },
        ]}
        onPress={handleClose}
      />
      <Animated.View
        style={[
          styles.container,
          {
            backgroundColor: theme.colors.dialog,
            borderColor: theme.colors.borderStrong,
          },
          anchorStyle,
        ]}>
        {items.map((item, index) => (
          <React.Fragment key={item.key}>
            {index > 0 ? (
              <View style={[styles.separator, { backgroundColor: theme.colors.divider }]} />
            ) : null}
            <Reanimated.View
              entering={
                typeof ZoomIn?.delay === 'function'
                  ? ZoomIn.delay(index * 45).duration(180)
                  : undefined
              }
              exiting={
                typeof ZoomOut?.duration === 'function' ? ZoomOut.duration(140) : undefined
              }>
              <Pressable
                testID={item.testID}
                style={({ pressed }) => [
                  styles.menuItem,
                  {
                    backgroundColor: pressed ? theme.colors.surfacePill : itemBaseBg,
                    transform: [{ scale: pressed ? 0.96 : 1 }],
                  },
                ]}
                onPress={item.onPress}>
                {item.icon}
                <Text style={[styles.menuItemText, { color: item.color || theme.colors.text }]}>
                  {item.label}
                </Text>
              </Pressable>
            </Reanimated.View>
          </React.Fragment>
        ))}
      </Animated.View>
    </Reanimated.View>
  );
};

const styles = StyleSheet.create({
  wrapper: {
    zIndex: 1000,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
  },
  container: {
    position: 'absolute',
    borderRadius: 16,
    borderWidth: 1,
    padding: 8,
    minWidth: 184,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.18,
    shadowRadius: 14,
    elevation: 8,
  },
  separator: {
    height: 1,
    marginVertical: 4,
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 10,
  },
  menuItemText: {
    fontSize: 15,
    fontWeight: '500',
  },
});

export default memo(PopoverMenu);
