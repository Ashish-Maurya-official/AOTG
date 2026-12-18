import React from 'react';
import TestRenderer, { act } from 'react-test-renderer';
import { Alert, Dimensions, StyleSheet, Text } from 'react-native';
import FrostedNotificationHost from '../FrostedNotificationHost';
import PermissionModal from '../PermissionModal';
import {
    hasNotificationHostListener,
    notifyAlert,
    showAppToast,
} from '../../services/appNotificationService';

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let mockThemeMode: 'dark' | 'light' = 'dark';

jest.mock('react-native-haptic-feedback', () => ({
    __esModule: true,
    default: {
        trigger: jest.fn(),
    },
}));

jest.mock('react-native-safe-area-context', () => ({
    useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));

jest.mock('react-native-linear-gradient', () => {
    const ReactLib = require('react');
    const { View } = require('react-native');
    return function MockLinearGradient(props: Record<string, unknown>) {
        return ReactLib.createElement(View, props);
    };
});

jest.mock('react-native-svg', () => {
    const ReactLib = require('react');
    class MockSvgElement extends ReactLib.Component<Record<string, unknown>> {
        render() {
            return ReactLib.createElement('SvgMock', this.props, this.props.children);
        }
    }
    return {
        __esModule: true,
        default: MockSvgElement,
        Path: MockSvgElement,
        Circle: MockSvgElement,
        Rect: MockSvgElement,
        G: MockSvgElement,
    };
});

jest.mock('react-native-reanimated', () => {
    const { View } = require('react-native');
    return {
        __esModule: true,
        default: {
            View,
        },
        Easing: {
            linear: jest.fn(),
            ease: jest.fn(),
            inOut: () => jest.fn(),
        },
        useSharedValue: (initial: number) => ({ value: initial }),
        useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
        withTiming: (val: number) => val,
        withSpring: (val: number) => val,
        withRepeat: (val: number) => val,
        withSequence: (val: number) => val,
        cancelAnimation: jest.fn(),
    };
});

jest.mock('../../theme/ThemeProvider', () => ({
    useTheme: () => ({
        mode: mockThemeMode,
        colors:
            mockThemeMode === 'dark'
                ? {
                      primary: '#10A37F',
                      background: '#16171B',
                      card: '#22242B',
                      text: '#FFFFFF',
                      secondaryText: '#9A9CA5',
                      border: '#2C2E36',
                      error: '#FF453A',
                      success: '#30D158',
                  }
                : {
                      primary: '#10A37F',
                      background: '#F8F9FA',
                      card: '#E9EBEF',
                      text: '#111827',
                      secondaryText: '#6B7280',
                      border: '#E2E4E9',
                      error: '#FF3B30',
                      success: '#34C759',
                  },
    }),
}));

function collectAllText(node: TestRenderer.ReactTestInstance): string {
    return node
        .findAllByType(Text)
        .map((t) => {
            const children = t.props.children;
            if (Array.isArray(children)) return children.join('');
            return children != null ? String(children) : '';
        })
        .join('\n');
}

describe('Monochrome Frosted Notifications & PermissionModal', () => {
    const originalWindow = Dimensions.get('window');

    beforeEach(() => {
        mockThemeMode = 'dark';
        jest.useFakeTimers();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
        Dimensions.set({ window: originalWindow });
    });

    it('falls back to Alert.alert when FrostedNotificationHost is unmounted', () => {
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        expect(hasNotificationHostListener()).toBe(false);

        notifyAlert('Standalone Warning', 'Direct native fallback', [{ text: 'OK' }]);
        expect(alertSpy).toHaveBeenCalledWith(
            'Standalone Warning',
            'Direct native fallback',
            [{ text: 'OK' }],
        );
    });

    it('shows animated B&W frosted toast for simple notifications and auto-dismisses', async () => {
        const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(<FrostedNotificationHost />);
        });

        expect(hasNotificationHostListener()).toBe(true);

        await act(async () => {
            notifyAlert('Model Exported', 'Gemma 4 has been saved.');
        });

        expect(alertSpy).not.toHaveBeenCalled();
        const toastCard = tree.root.findByProps({ testID: 'frosted-toast-card' });
        const flattenedStyle = JSON.stringify(StyleSheet.flatten(toastCard.props.style));
        expect(flattenedStyle).not.toContain('#10B981');
        expect(flattenedStyle).not.toContain('#F59E0B');
        expect(collectAllText(toastCard)).toContain('Model Exported');
        expect(collectAllText(toastCard)).toContain('Gemma 4 has been saved.');

        await act(async () => {
            jest.advanceTimersByTime(3500);
        });

        expect(tree.root.findAllByProps({ testID: 'frosted-toast-card' })).toHaveLength(0);

    // Explicit tone & presentation override 140-char heuristic and English text inference
    const dialogEvents: Array<{ tone: string; title: string }> = [];
    const { subscribeNotifications } = require('../../services/appNotificationService');
    const unsub = subscribeNotifications((ev: any) => {
      if (ev.kind === 'dialog') {
        dialogEvents.push({ tone: ev.payload.tone, title: ev.payload.title });
      }
    });
    await act(async () => {
      notifyAlert('चेतावनी', 'अस्थायी संदेश', undefined, {
        tone: 'warning',
        presentation: 'dialog',
      });
    });
    unsub();
    expect(dialogEvents).toContainEqual({ tone: 'warning', title: 'चेतावनी' });

        await act(async () => {
            tree.unmount();
        });
    });

    it('dismisses toast on manual close press and replaces older toasts cleanly', async () => {
        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(<FrostedNotificationHost />);
        });

        await act(async () => {
            showAppToast({ title: 'First Toast', message: 'Old notice', durationMs: 1000 });
        });
        await act(async () => {
            showAppToast({ title: 'Second Toast', message: 'Fresh notice', durationMs: 4000 });
        });

        const card = tree.root.findByProps({ testID: 'frosted-toast-card' });
        expect(collectAllText(card)).toContain('Second Toast');

        const closeBtn = tree.root.findByProps({ testID: 'frosted-toast-close' });
        await act(async () => {
            closeBtn.props.onPress();
            jest.advanceTimersByTime(220);
        });

        expect(tree.root.findAllByProps({ testID: 'frosted-toast-card' })).toHaveLength(0);

    // Explicit tone & presentation override 140-char heuristic and English text inference
    const dialogEvents: Array<{ tone: string; title: string }> = [];
    const { subscribeNotifications } = require('../../services/appNotificationService');
    const unsub = subscribeNotifications((ev: any) => {
      if (ev.kind === 'dialog') {
        dialogEvents.push({ tone: ev.payload.tone, title: ev.payload.title });
      }
    });
    await act(async () => {
      notifyAlert('चेतावनी', 'अस्थायी संदेश', undefined, {
        tone: 'warning',
        presentation: 'dialog',
      });
    });
    unsub();
    expect(dialogEvents).toContainEqual({ tone: 'warning', title: 'चेतावनी' });

        await act(async () => {
            tree.unmount();
        });
    });

    it('renders frosted monochrome confirmation dialogs and executes action handlers', async () => {
        const onCancel = jest.fn();
        const onDelete = jest.fn();
        let tree!: TestRenderer.ReactTestRenderer;

        await act(async () => {
            tree = TestRenderer.create(<FrostedNotificationHost />);
        });

        await act(async () => {
            notifyAlert('Delete Model File', 'Remove local weights from device?', [
                { text: 'Cancel', style: 'cancel', onPress: onCancel },
                { text: 'Delete', style: 'destructive', onPress: onDelete },
            ]);
        });

        const dialog = tree.root.findByProps({ testID: 'frosted-dialog-card' });
        expect(collectAllText(dialog)).toContain('Delete Model File');
        expect(collectAllText(dialog)).toContain('Remove local weights from device?');

        const deleteBtn = tree.root.findByProps({ testID: 'frosted-dialog-btn-Delete' });
        await act(async () => {
            deleteBtn.props.onPress();
        });

        expect(onDelete).toHaveBeenCalledTimes(1);
        expect(onCancel).not.toHaveBeenCalled();
        expect(tree.root.findAllByProps({ testID: 'frosted-dialog-card' })).toHaveLength(0);

        // Non-cancelable dialog ignores backdrop dismiss while cancelable honors cancel callback
        const onDismissCb = jest.fn();
        await act(async () => {
            notifyAlert(
                'Confirm Action',
                'Select one of three paths.',
                [
                    { text: 'Dismiss', style: 'cancel', onPress: onCancel },
                    { text: 'Secondary', onPress: jest.fn() },
                    { text: 'Continue', onPress: jest.fn() },
                ],
                { cancelable: true, onDismiss: onDismissCb },
            );
        });

        const backdrop = tree.root.findByProps({ testID: 'frosted-dialog-backdrop' });
        await act(async () => {
            backdrop.props.onPress();
        });
        expect(onCancel).toHaveBeenCalledTimes(1);

        await act(async () => {
            tree.unmount();
        });
    });

    it('renders PermissionModal in pure monochrome Light and Dark modes across phone and tablet widths', async () => {
        const onGrant = jest.fn();
        const onCancel = jest.fn();

        mockThemeMode = 'dark';
        await act(async () => {
            Dimensions.set({ window: { width: 390, height: 844, scale: 3, fontScale: 1 } });
        });

        let tree!: TestRenderer.ReactTestRenderer;
        await act(async () => {
            tree = TestRenderer.create(
                <PermissionModal visible={true} onGrant={onGrant} onCancel={onCancel} />,
            );
        });

        const phoneCard = tree.root.findByProps({ testID: 'permission-modal-card' });
        const darkStyleJson = JSON.stringify(StyleSheet.flatten(phoneCard.props.style));
        expect(darkStyleJson).not.toContain('#10B981');
        expect(darkStyleJson).not.toContain('#4EDEA3');
        expect(darkStyleJson).not.toContain('60, 221, 199');
        expect(StyleSheet.flatten(phoneCard.props.style).maxWidth).toBe(372);

        const grantBtn = tree.root.findByProps({ testID: 'permission-grant-btn' });
        expect(StyleSheet.flatten(grantBtn.props.style).backgroundColor).toBe('#FFFFFF');

        await act(async () => {
            grantBtn.props.onPress();
        });
        expect(onGrant).toHaveBeenCalledTimes(1);

        mockThemeMode = 'light';
        await act(async () => {
            Dimensions.set({ window: { width: 1024, height: 768, scale: 2, fontScale: 1 } });
            tree.update(
                <PermissionModal
                    visible={true}
                    isPermanentlyDenied={true}
                    onGrant={onGrant}
                    onCancel={onCancel}
                />,
            );
        });

        const tabletCard = tree.root.findByProps({ testID: 'permission-modal-card' });
        expect(StyleSheet.flatten(tabletCard.props.style).maxWidth).toBe(440);
        expect(collectAllText(tabletCard)).toContain('Open Settings');
        const tabletGrantBtn = tree.root.findByProps({ testID: 'permission-grant-btn' });
        expect(StyleSheet.flatten(tabletGrantBtn.props.style).backgroundColor).toBe('#09090B');

        await act(async () => {
            tree.unmount();
        });
    });
});
