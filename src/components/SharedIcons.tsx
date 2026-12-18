import React, { memo } from 'react';
import { Animated, StyleSheet, View } from 'react-native';
import { ChevronIcon, CloseIcon } from './icons/AppIcons';

export { CloseIcon };

export const MenuIcon = memo(({ color }: { color: string }) => (
  <View style={styles.menuIconContainer}>
    <View style={[styles.menuLine, { backgroundColor: color }]} />
    <View style={[styles.menuLine, { backgroundColor: color }]} />
    <View style={[styles.menuLine, { backgroundColor: color }]} />
  </View>
));

export const ChevronDownIcon = memo(({ color, size = 14 }: { color: string; size?: number }) => (
  <ChevronIcon color={color} size={size} direction="down" />
));

export const RobotIcon = memo(({ color, bgColor }: { color: string; bgColor: string }) => (
  <View style={styles.robotContainer}>
    <View style={styles.robotAntennaContainer}>
      <View style={[styles.robotAntennaKnob, { backgroundColor: color }]} />
      <View style={[styles.robotAntennaStem, { backgroundColor: color }]} />
    </View>
    <View style={styles.robotHeadRow}>
      <View style={[styles.robotEar, { backgroundColor: color }]} />
      <View style={[styles.robotFace, { backgroundColor: color }]}>
        <View style={styles.robotEyesRow}>
          <View style={[styles.robotEye, { backgroundColor: bgColor }]} />
          <View style={[styles.robotEye, { backgroundColor: bgColor }]} />
        </View>
        <View style={[styles.robotMouth, { backgroundColor: bgColor }]} />
      </View>
      <View style={[styles.robotEar, { backgroundColor: color }]} />
    </View>
  </View>
));

export const PlusIcon = memo(({ color }: { color: any }) => (
  <View style={styles.plusIconContainer}>
    <Animated.View style={[styles.plusLineH, { backgroundColor: color }]} />
    <Animated.View style={[styles.plusLineV, { backgroundColor: color }]} />
  </View>
));

export const StopIcon = memo(
  ({ color, size = 10, radius = 2 }: { color: string; size?: number; radius?: number }) => (
    <View style={styles.stopIconContainer}>
      <View style={{ width: size, height: size, borderRadius: radius, backgroundColor: color }} />
    </View>
  ),
);

export const FileIcon = memo(({ color }: { color: string }) => (
  <View style={styles.fileIconContainer}>
    <View style={[styles.fileBody, { borderColor: color }]} />
    <View style={[styles.fileFold, { borderColor: color, backgroundColor: `${color}20` }]} />
  </View>
));

export const BackArrowIcon = memo(({ color }: { color: string }) => (
  <View style={styles.backArrow}>
    <View style={[styles.backArrowLine1, { backgroundColor: color }]} />
    <View style={[styles.backArrowLine2, { backgroundColor: color }]} />
    <View style={[styles.backArrowShaft, { backgroundColor: color }]} />
  </View>
));

export const ThinkingIcon = memo(({ color, size = 24 }: { color: string; size?: number }) => (
  <View style={{ width: size, height: size, justifyContent: 'center', alignItems: 'center' }}>
    <View
      style={{
        width: size * 0.7,
        height: size * 0.7,
        borderRadius: size * 0.35,
        borderWidth: 2,
        borderColor: color,
        borderStyle: 'dashed',
      }}
    />
    <View
      style={{
        position: 'absolute',
        width: size * 0.3,
        height: size * 0.3,
        borderRadius: size * 0.15,
        backgroundColor: color,
      }}
    />
  </View>
));

const styles = StyleSheet.create({
  menuIconContainer: {
    width: 22,
    height: 16,
    justifyContent: 'space-between',
  },
  menuLine: {
    width: 22,
    height: 2.2,
    borderRadius: 1.5,
  },
  robotContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  robotAntennaContainer: {
    alignItems: 'center',
    marginBottom: 1,
  },
  robotAntennaKnob: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  robotAntennaStem: {
    width: 3,
    height: 5,
    borderRadius: 1,
  },
  robotHeadRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  robotEar: {
    width: 4,
    height: 10,
    borderRadius: 2,
  },
  robotFace: {
    width: 36,
    height: 28,
    borderRadius: 8,
    marginHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 4,
  },
  robotEyesRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 4,
  },
  robotEye: {
    width: 6,
    height: 6,
    borderRadius: 1.5,
  },
  robotMouth: {
    width: 14,
    height: 3,
    borderRadius: 1.5,
  },
  plusIconContainer: {
    width: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  plusLineH: {
    width: 14,
    height: 2.2,
    borderRadius: 1.1,
  },
  plusLineV: {
    width: 2.2,
    height: 14,
    borderRadius: 1.1,
    position: 'absolute',
  },
  stopIconContainer: {
    width: 18,
    height: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fileIconContainer: {
    width: 20,
    height: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  fileBody: {
    width: 16,
    height: 20,
    borderRadius: 2,
    borderWidth: 1.5,
  },
  fileFold: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 7,
    height: 7,
    borderBottomLeftRadius: 2,
    borderLeftWidth: 1.5,
    borderBottomWidth: 1.5,
  },
  backArrow: {
    width: 22,
    height: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
  backArrowLine1: {
    position: 'absolute',
    width: 10,
    height: 2,
    borderRadius: 1,
    transform: [{ rotate: '-45deg' }, { translateY: -3 }],
    left: 2,
  },
  backArrowLine2: {
    position: 'absolute',
    width: 10,
    height: 2,
    borderRadius: 1,
    transform: [{ rotate: '45deg' }, { translateY: 3 }],
    left: 2,
  },
  backArrowShaft: {
    position: 'absolute',
    width: 16,
    height: 2,
    borderRadius: 1,
    left: 2,
  },
});
