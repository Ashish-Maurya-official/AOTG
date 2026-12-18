import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';

jest.mock('react-native-reanimated', () => {
  const ReactLib = require('react');
  const { View: MockView } = require('react-native');
  return {
    __esModule: true,
    default: {
      View: (props: Record<string, unknown>) =>
        ReactLib.createElement(MockView, props, props.children),
    },
    Easing: {
      bezier: () => jest.fn(),
      linear: jest.fn(),
      ease: jest.fn(),
      cubic: jest.fn(),
      sin: jest.fn(),
      out: () => jest.fn(),
      inOut: () => jest.fn(),
    },
    useSharedValue: (init: number) => ({ value: init }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withSpring: (val: number) => val,
    withTiming: (val: number) => val,
    withRepeat: (val: number) => val,
    withSequence: (val: number) => val,
    interpolate: (val: number, _in: number[], out: number[]) => (val <= 0 ? out[0] : out[1]),
    cancelAnimation: jest.fn(),
  };
});

jest.mock('react-native-linear-gradient', () => {
  const ReactLib = require('react');
  const { View } = require('react-native');
  return ({ children, ...props }: any) => ReactLib.createElement(View, props, children);
});

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 12, bottom: 20, left: 0, right: 0 }),
}));

jest.mock('@react-native-clipboard/clipboard', () => ({
  setString: jest.fn(),
}));

jest.mock('../FrostedNotificationHost', () => ({
  FrostedToastOverlay: () => null,
}));

jest.mock('../../theme/ThemeProvider', () => ({
  useTheme: () => ({
    mode: 'dark',
    colors: {
      primary: '#10A37F',
      background: '#090A0D',
      card: 'rgba(255,255,255,0.045)',
      text: '#FFFFFF',
      secondaryText: '#A1A1AA',
      border: 'rgba(255,255,255,0.12)',
      error: '#FF453A',
      success: '#30D158',
    },
  }),
}));

import { Text } from 'react-native';
import AnimatedAccordion from '../common/AnimatedAccordion';
import CompactOptionRow from '../common/CompactOptionRow';
import EmptyStateView from '../common/EmptyStateView';
import FrostedDialogCard from '../common/FrostedDialogCard';
import FrostedModalSheet from '../common/FrostedModalSheet';
import ScalePressable from '../common/ScalePressable';
import SelectableChip from '../common/SelectableChip';
import LiquidGlassSlider from '../common/LiquidGlassSlider';
import FluidProgressBar from '../FluidProgressBar';
import OrbProgressBar from '../OrbProgressBar';
import WaveProgressBar from '../WaveProgressBar';
import MonochromeSegmentedPills from '../MonochromeSegmentedPills';

function collectText(node: TestRenderer.ReactTestInstance): string {
  return node
    .findAllByType(Text)
    .map((n) => n.props.children)
    .flat()
    .join(' ');
}

describe('Shared UI Primitives & Theme Backfill', () => {
  it('renders ScalePressable, SelectableChip, CompactOptionRow & EmptyStateView interactively', () => {
    const onPressChip = jest.fn();
    const onPressRow = jest.fn();
    const onPressAction = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <ScalePressable testID="scale-wrap" onPress={onPressRow}>
          <SelectableChip
            testID="chip-btn"
            label="Vision"
            selected
            dotColor="#10A37F"
            onPress={onPressChip}
          />
          <CompactOptionRow
            testID="opt-row"
            title="Gemma 4"
            subtitle="2.4 GB · GPU"
            selected
            badgeLabel="Active"
            onPress={onPressRow}
          />
          <EmptyStateView
            testID="empty-box"
            title="No models downloaded"
            subtitle="Download a model to get started."
            actionLabel="Browse"
            onAction={onPressAction}
          />
        </ScalePressable>,
      );
    });

    const text = collectText(tree.root);
    expect(text).toContain('Vision');
    expect(text).toContain('Gemma 4');
    expect(text).toContain('Active');
    expect(text).toContain('No models downloaded');

    act(() => {
      tree.root.findByProps({ testID: 'chip-btn' }).props.onPress();
      tree.root.findByProps({ testID: 'opt-row' }).props.onPress();
    });
    expect(onPressChip).toHaveBeenCalledTimes(1);
    expect(onPressRow).toHaveBeenCalledTimes(1);
  });

  it('toggles AnimatedAccordion accessibility state cleanly', () => {
    let tree!: TestRenderer.ReactTestRenderer;
    act(() => {
      tree = TestRenderer.create(
        <AnimatedAccordion
          testID="acc-card"
          bodyTestID="acc-body"
          accessibilityLabel="Appearance section"
          renderHeader={({ expanded }) => (
            <Text>{expanded ? 'Expanded Header' : 'Collapsed Header'}</Text>
          )}>
          <Text>Accordion Body Content</Text>
        </AnimatedAccordion>,
      );
    });

    expect(collectText(tree.root)).toContain('Collapsed Header');
    const bodyBefore = tree.root.findByProps({ testID: 'acc-body' });
    expect(bodyBefore.props.pointerEvents).toBe('none');

    const trigger = tree.root.findByProps({ accessibilityRole: 'button' });
    act(() => {
      trigger.props.onPress();
    });
    expect(collectText(tree.root)).toContain('Expanded Header');
    expect(tree.root.findByProps({ testID: 'acc-body' }).props.pointerEvents).toBe('auto');
  });

  it('renders FrostedModalSheet, FrostedDialogCard, progress bars & segmented pills', () => {
    const onDismissSheet = jest.fn();
    const onDismissDialog = jest.fn();
    const onSelectPill = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <>
          <FrostedModalSheet
            visible
            onDismiss={onDismissSheet}
            title="Models"
            subtitle="Choose an on-device model"
            sheetTestID="sheet-card">
            <Text>Sheet Inner Body</Text>
          </FrostedModalSheet>

          <FrostedDialogCard
            visible
            onDismiss={onDismissDialog}
            title="Confirm"
            cardTestID="dialog-card">
            <Text>Dialog Inner Body</Text>
          </FrostedDialogCard>

          <FluidProgressBar progress={48} active testID="fluid-bar" />
          <WaveProgressBar progress={64} active testID="wave-bar" />
          <OrbProgressBar active cardVariant="loaded" testID="orb-bar" />
          <MonochromeSegmentedPills
            options={[
              { key: 'a', label: 'Alpha' },
              { key: 'b', label: 'Beta' },
            ]}
            selectedKey="a"
            onSelect={onSelectPill}
          />
        </>,
      );
    });

    const text = collectText(tree.root);
    expect(text).toContain('Models');
    expect(text).toContain('Sheet Inner Body');
    expect(text).toContain('Confirm');
    expect(text).toContain('Dialog Inner Body');
    expect(text).toContain('Alpha');
    expect(text).toContain('Beta');
    expect(tree.root.findByProps({ testID: 'fluid-bar' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'wave-bar' })).toBeTruthy();
    expect(tree.root.findByProps({ testID: 'orb-bar' })).toBeTruthy();
  });

  it('supports LiquidGlassSlider dragging, accessibility increments, and formatted readout', () => {
    const onValueChange = jest.fn();
    const onSlidingComplete = jest.fn();
    let tree!: TestRenderer.ReactTestRenderer;

    act(() => {
      tree = TestRenderer.create(
        <LiquidGlassSlider
          label="Frosted effect"
          hint="Adjust glass haze"
          value={1}
          min={0}
          max={2}
          step={0.02}
          sliderTestID="test-slider"
          valueTestID="test-slider-val"
          leftCaption="Flat"
          rightCaption="Ultra"
          onValueChange={onValueChange}
          onSlidingComplete={onSlidingComplete}
        />,
      );
    });

    expect(tree.root.findByProps({ testID: 'test-slider-val' }).props.children).toBe('50%');
    const slider = tree.root.findByProps({ testID: 'test-slider' });

    act(() => {
      slider.props.onLayout({ nativeEvent: { layout: { width: 222 } } });
    });

    act(() => {
      slider.props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } });
    });
    expect(onSlidingComplete).toHaveBeenLastCalledWith(1.1);
    expect(tree.root.findByProps({ testID: 'test-slider-val' }).props.children).toBe('55%');

    const grantEvent = {
      nativeEvent: { locationX: 211, locationY: 16, pageX: 211, pageY: 16, touches: [], timestamp: 10 },
      touchHistory: {
        touchBank: [
          {
            touchActive: true,
            startPageX: 211,
            startPageY: 16,
            currentPageX: 211,
            currentPageY: 16,
            startTimeStamp: 10,
            currentTimeStamp: 10,
          },
        ],
        numberActiveTouches: 1,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: 10,
      },
    };
    const releaseEvent = {
      nativeEvent: { locationX: 211, locationY: 16, pageX: 211, pageY: 16, touches: [], timestamp: 20 },
      touchHistory: {
        touchBank: [
          {
            touchActive: false,
            startPageX: 211,
            startPageY: 16,
            currentPageX: 211,
            currentPageY: 16,
            startTimeStamp: 10,
            currentTimeStamp: 20,
          },
        ],
        numberActiveTouches: 0,
        indexOfSingleActiveTouch: 0,
        mostRecentTimeStamp: 20,
      },
    };

    act(() => {
      slider.props.onResponderGrant(grantEvent);
      slider.props.onResponderRelease(releaseEvent);
    });
    expect(onSlidingComplete).toHaveBeenLastCalledWith(2);
    expect(tree.root.findByProps({ testID: 'test-slider-val' }).props.children).toBe('100%');
  });
});
