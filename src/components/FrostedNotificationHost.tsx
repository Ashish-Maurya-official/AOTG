import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactNativeHapticFeedback from 'react-native-haptic-feedback';
import {
    AlertButton,
    Modal,
    PanResponder,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import TopGlassSheen from './common/TopGlassSheen';
import { AlertTriangleIcon, CloseIcon, InfoCircleIcon } from './icons/AppIcons';
import { CheckCircleIcon } from './TaskIcons';
import {
    ActiveToastState,
    DialogNotificationPayload,
    NotificationEvent,
    NotificationTone,
    TOAST_DISMISS_ANIM_MS,
    activateToastOverlay,
    allocateToastOverlayId,
    dismissAppToast,
    subscribeNotifications,
    subscribeToastOverlay,
} from '../services/appNotificationService';

const TOAST_ENTER_SPRING = { damping: 20, stiffness: 260, mass: 0.85 };
const DIALOG_ENTER_SPRING = { damping: 21, stiffness: 280, mass: 0.88 };

const ToneGlyph = memo(({ tone, color, size = 16 }: { tone: NotificationTone; color: string; size?: number }) => {
    if (tone === 'success') {
        return <CheckCircleIcon color={color} size={size} />;
    }

    if (tone === 'error' || tone === 'warning') {
        return <AlertTriangleIcon color={color} size={size} strokeWidth={2} />;
    }

    return <InfoCircleIcon color={color} size={size} strokeWidth={2} />;
});

const isAlertTone = (tone: NotificationTone): boolean =>
    tone === 'warning' || tone === 'error';

const isSuccessTone = (tone: NotificationTone): boolean => tone === 'success';

interface ToastThemeStyleMap {
    toastCard: object;
    toastCardWarning: object;
    toastCardSuccess: object;
    toastIconWell: object;
    toastIconWellWarning: object;
    toastIconWellSuccess: object;
    toastTitle: object;
    toastTitleWarning: object;
    toastTitleSuccess: object;
    toastMessage: object;
    countdownTrack: object;
    countdownTrackWarning: object;
    countdownTrackSuccess: object;
    countdownFill: object;
    countdownFillWarning: object;
    countdownFillSuccess: object;
}

interface DialogThemeStyleMap {
    dialogScrim: object;
    dialogCard: object;
    dialogCardWarning: object;
    dialogCardSuccess: object;
    dialogIconHalo: object;
    dialogIconHaloWarning: object;
    dialogIconHaloSuccess: object;
    dialogIconCore: object;
    dialogIconCoreWarning: object;
    dialogIconCoreSuccess: object;
    dialogTitle: object;
    dialogMessage: object;
    pillSubtle: object;
    pillSubtleText: object;
    pillDestructive: object;
    pillDestructiveText: object;
    pillDestructiveSolid: object;
    pillDestructiveSolidText: object;
    pillSolid: object;
    pillSolidText: object;
}

interface DialogActionButtonProps {
    button: AlertButton;
    isPrimary: boolean;
    isFullWidth: boolean;
    themeStyles: DialogThemeStyleMap;
    onTrigger: (button: AlertButton) => void;
}

const DialogActionButton = memo(({
    button,
    isPrimary,
    isFullWidth,
    themeStyles,
    onTrigger,
}: DialogActionButtonProps) => {
    const handlePress = useCallback(() => {
        onTrigger(button);
    }, [button, onTrigger]);

    const buttonLabel = button.text || 'OK';
    const isDestructive = button.style === 'destructive';
    const isCancel = button.style === 'cancel';

    const surfaceStyle = isPrimary
        ? isDestructive
            ? themeStyles.pillDestructiveSolid
            : themeStyles.pillSolid
        : isDestructive
            ? themeStyles.pillDestructive
            : themeStyles.pillSubtle;
    const textStyle = isPrimary
        ? isDestructive
            ? themeStyles.pillDestructiveSolidText
            : themeStyles.pillSolidText
        : isDestructive
            ? themeStyles.pillDestructiveText
            : themeStyles.pillSubtleText;

    return (
        <Pressable
            testID={`frosted-dialog-btn-${buttonLabel}`}
            style={[
                styles.dialogBtn,
                isFullWidth ? styles.dialogBtnFull : styles.dialogBtnFlex,
                surfaceStyle,
                isCancel ? styles.dialogBtnCancel : null,
            ]}
            accessibilityRole="button"
            accessibilityLabel={buttonLabel}
            onPress={handlePress}>
            <Text
                style={[styles.dialogBtnText, isPrimary ? styles.dialogBtnPrimaryText : null, textStyle]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}>
                {buttonLabel}
            </Text>
        </Pressable>
    );
});

export interface FrostedToastOverlayProps {
    active?: boolean;
    isRoot?: boolean;
}

/**
 * Renders the active toast banner inside the topmost registered window layer
 * so alerts appear above open native Modal dialogs as well as screen headers.
 */
export const FrostedToastOverlay = memo(({
    active = true,
    isRoot = false,
}: FrostedToastOverlayProps) => {
    const theme = useAppTheme();
    const isDark = theme.mode === 'dark';
    const insets = useSafeAreaInsets();
    const { width: windowWidth, isTablet } = useResponsiveLayout();

    const [overlayId] = useState(allocateToastOverlayId);
    const [toastState, setToastState] = useState<ActiveToastState | null>(null);

    const wasTargetRef = useRef(false);
    const lastAnimatedToastIdRef = useRef<number | null>(null);
    const hasDismissAnimatedIdRef = useRef<number | null>(null);

    const toastTranslateY = useSharedValue(-96);
    const toastOpacity = useSharedValue(0);
    const toastScale = useSharedValue(0.95);
    const countdownProgress = useSharedValue(1);

    const primaryInk = theme.colors.text;
    const secondaryInk = theme.colors.secondaryText;
    const alertInk = theme.colors.error;
    const successInk = isDark ? theme.colors.success : '#16A34A';

    const cancelToastAnimations = useCallback(() => {
        cancelAnimation(toastTranslateY);
        cancelAnimation(toastOpacity);
        cancelAnimation(toastScale);
        cancelAnimation(countdownProgress);
    }, [countdownProgress, toastOpacity, toastScale, toastTranslateY]);

    useEffect(() => cancelToastAnimations, [cancelToastAnimations]);

    useEffect(() => {
        if (!active) {
            setToastState(null);
            return undefined;
        }
        const unsubscribe = subscribeToastOverlay(setToastState);
        const deactivate = activateToastOverlay(overlayId, isRoot);
        return () => {
            unsubscribe();
            deactivate();
        };
    }, [active, isRoot, overlayId]);

    const visibleToast =
        active && toastState !== null && toastState.targetOverlayId === overlayId
            ? toastState.payload
            : null;
    const isVisibleTarget = visibleToast !== null;

    useEffect(() => {
        if (!isVisibleTarget || !toastState) {
            if (wasTargetRef.current) {
                cancelToastAnimations();
                wasTargetRef.current = false;
                lastAnimatedToastIdRef.current = null;
                hasDismissAnimatedIdRef.current = null;
            }
            return;
        }

        if (toastState.isDismissing) {
            if (!wasTargetRef.current) {
                cancelToastAnimations();
                toastTranslateY.value = -96;
                toastOpacity.value = 0;
                toastScale.value = 0.95;
                countdownProgress.value = 0;
            } else if (hasDismissAnimatedIdRef.current !== toastState.payload.id) {
                hasDismissAnimatedIdRef.current = toastState.payload.id;
                cancelAnimation(countdownProgress);
                toastTranslateY.value = withTiming(-96, { duration: TOAST_DISMISS_ANIM_MS });
                toastOpacity.value = withTiming(0, { duration: TOAST_DISMISS_ANIM_MS });
                toastScale.value = withTiming(0.95, { duration: TOAST_DISMISS_ANIM_MS });
            }
            wasTargetRef.current = true;
            return;
        }

        const isSameActiveToast =
            wasTargetRef.current && lastAnimatedToastIdRef.current === toastState.payload.id;
        wasTargetRef.current = true;
        if (isSameActiveToast) {
            return;
        }

        lastAnimatedToastIdRef.current = toastState.payload.id;
        hasDismissAnimatedIdRef.current = null;

        const now = Date.now();
        const elapsedMs = Math.max(0, now - toastState.startedAt);
        const remainingMs = Math.max(0, toastState.expiresAt - now);
        const progressFraction =
            toastState.payload.durationMs > 0
                ? Math.min(1, Math.max(0, remainingMs / toastState.payload.durationMs))
                : 0;

        cancelToastAnimations();
        if (elapsedMs < 120) {
            toastTranslateY.value = -96;
            toastOpacity.value = 0;
            toastScale.value = 0.95;
            countdownProgress.value = 1;

            toastTranslateY.value = withSpring(0, TOAST_ENTER_SPRING);
            toastOpacity.value = withTiming(1, { duration: 180 });
            toastScale.value = withSpring(1, TOAST_ENTER_SPRING);
        } else {
            toastTranslateY.value = 0;
            toastOpacity.value = 1;
            toastScale.value = 1;
            countdownProgress.value = progressFraction;
        }

        if (remainingMs > 0) {
            countdownProgress.value = withTiming(0, {
                duration: remainingMs,
                easing: Easing.linear,
            });
        } else {
            countdownProgress.value = 0;
        }
    }, [
        cancelToastAnimations,
        countdownProgress,
        isVisibleTarget,
        toastOpacity,
        toastScale,
        toastState,
        toastTranslateY,
    ]);

    const panResponder = useMemo(
        () =>
            PanResponder.create({
                onMoveShouldSetPanResponder: (_, gesture) =>
                    Math.abs(gesture.dy) > 6 && Math.abs(gesture.dy) > Math.abs(gesture.dx),
                onPanResponderMove: (_, gesture) => {
                    if (gesture.dy < 0) {
                        toastTranslateY.value = gesture.dy;
                    }
                },
                onPanResponderRelease: (_, gesture) => {
                    if (gesture.dy < -24 || gesture.vy < -0.35) {
                        dismissAppToast();
                    } else {
                        toastTranslateY.value = withSpring(0, TOAST_ENTER_SPRING);
                    }
                },
                onPanResponderTerminate: () => {
                    toastTranslateY.value = withSpring(0, TOAST_ENTER_SPRING);
                },
            }),
        [toastTranslateY],
    );

    const toastAnimatedStyle = useAnimatedStyle(() => ({
        opacity: toastOpacity.value,
        transform: [{ translateY: toastTranslateY.value }, { scale: toastScale.value }],
    }));

    const countdownAnimatedStyle = useAnimatedStyle(() => ({
        transform: [{ scaleX: countdownProgress.value }],
    }));

    const toastContainerStyle = useMemo(
        () => ({
            top: Math.max(insets.top + 8, 16),
            paddingHorizontal: isTablet ? 24 : 14,
        }),
        [insets.top, isTablet],
    );

    const toastWidthStyle = useMemo(
        () => ({
            maxWidth: isTablet ? 460 : Math.max(240, windowWidth - 28),
        }),
        [isTablet, windowWidth],
    );

    const themeStyles = useMemo<ToastThemeStyleMap>(
        () => ({
            toastCard: {
                backgroundColor: theme.colors.dialog,
                borderColor: theme.colors.borderStrong,
            },
            toastCardWarning: {
                borderColor: theme.colors.errorBorder,
            },
            toastCardSuccess: {
                borderColor: isDark ? 'rgba(48, 209, 88, 0.42)' : 'rgba(22, 163, 74, 0.34)',
            },
            toastIconWell: {
                backgroundColor: theme.colors.surfacePill,
                borderColor: theme.colors.border,
            },
            toastIconWellWarning: {
                backgroundColor: theme.colors.errorSoft,
                borderColor: theme.colors.errorBorder,
            },
            toastIconWellSuccess: {
                backgroundColor: theme.colors.successSoft,
                borderColor: isDark ? 'rgba(48, 209, 88, 0.38)' : 'rgba(22, 163, 74, 0.32)',
            },
            toastTitle: {
                color: primaryInk,
            },
            toastTitleWarning: {
                color: isDark ? alertInk : '#DC2626',
            },
            toastTitleSuccess: {
                color: isDark ? successInk : '#15803D',
            },
            toastMessage: {
                color: secondaryInk,
            },
            countdownTrack: {
                backgroundColor: theme.colors.divider,
            },
            countdownTrackWarning: {
                backgroundColor: theme.colors.errorSoft,
            },
            countdownTrackSuccess: {
                backgroundColor: theme.colors.successSoft,
            },
            countdownFill: {
                backgroundColor: primaryInk,
            },
            countdownFillWarning: {
                backgroundColor: alertInk,
            },
            countdownFillSuccess: {
                backgroundColor: successInk,
            },
        }),
        [alertInk, isDark, primaryInk, secondaryInk, successInk, theme.colors],
    );

    if (!visibleToast) {
        return null;
    }

    const isAlertToast = isAlertTone(visibleToast.tone);
    const isSuccessToast = isSuccessTone(visibleToast.tone);
    const toastToneIconColor = isAlertToast
        ? alertInk
        : isSuccessToast
          ? successInk
          : primaryInk;

    return (
        <View pointerEvents="box-none" style={[styles.toastOuter, toastContainerStyle]}>
            <Reanimated.View
                testID="frosted-toast-card"
                {...panResponder.panHandlers}
                style={[
                    styles.toastCard,
                    themeStyles.toastCard,
                    isAlertToast
                        ? themeStyles.toastCardWarning
                        : isSuccessToast
                          ? themeStyles.toastCardSuccess
                          : null,
                    toastWidthStyle,
                    toastAnimatedStyle,
                ]}>
                <TopGlassSheen />
                <View style={styles.toastRow}>
                    <View
                        style={[
                            styles.toastIconWell,
                            themeStyles.toastIconWell,
                            isAlertToast
                                ? themeStyles.toastIconWellWarning
                                : isSuccessToast
                                  ? themeStyles.toastIconWellSuccess
                                  : null,
                        ]}>
                        <ToneGlyph
                            tone={visibleToast.tone}
                            color={toastToneIconColor}
                            size={16}
                        />
                    </View>
                    <View style={styles.toastTextCol}>
                        <Text
                            style={[
                                styles.toastTitle,
                                themeStyles.toastTitle,
                                isAlertToast
                                    ? themeStyles.toastTitleWarning
                                    : isSuccessToast
                                      ? themeStyles.toastTitleSuccess
                                      : null,
                            ]}
                            numberOfLines={1}
                            ellipsizeMode="tail">
                            {visibleToast.title}
                        </Text>
                        {visibleToast.message ? (
                            <Text
                                style={[styles.toastMessage, themeStyles.toastMessage]}
                                numberOfLines={2}
                                ellipsizeMode="tail">
                                {visibleToast.message}
                            </Text>
                        ) : null}
                    </View>
                    <Pressable
                        testID="frosted-toast-close"
                        style={styles.toastCloseBtn}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel="Dismiss notification"
                        onPress={dismissAppToast}>
                        <CloseIcon color={secondaryInk} size={14} strokeWidth={2.2} />
                    </Pressable>
                </View>
                <View
                    style={[
                        styles.countdownTrack,
                        themeStyles.countdownTrack,
                        isAlertToast
                            ? themeStyles.countdownTrackWarning
                            : isSuccessToast
                              ? themeStyles.countdownTrackSuccess
                              : null,
                    ]}>
                    <Reanimated.View
                        style={[
                            styles.countdownFill,
                            themeStyles.countdownFill,
                            isAlertToast
                                ? themeStyles.countdownFillWarning
                                : isSuccessToast
                                  ? themeStyles.countdownFillSuccess
                                  : null,
                            countdownAnimatedStyle,
                        ]}
                    />
                </View>
            </Reanimated.View>
        </View>
    );
});

const FrostedNotificationHost: React.FC = () => {
    const theme = useAppTheme();
    const isDark = theme.mode === 'dark';
    const { width: windowWidth, isTablet } = useResponsiveLayout();

    const [activeDialog, setActiveDialog] = useState<DialogNotificationPayload | null>(null);

    const dialogScale = useSharedValue(0.92);
    const dialogOpacity = useSharedValue(0);

    const primaryInk = theme.colors.text;
    const secondaryInk = theme.colors.secondaryText;
    const invertedInk = theme.colors.solidInk;
    const alertInk = theme.colors.error;
    const successInk = isDark ? theme.colors.success : '#16A34A';

    useEffect(() => {
        const unsubscribe = subscribeNotifications((event: NotificationEvent) => {
            if (event.kind === 'toast') {
                try {
                    ReactNativeHapticFeedback.trigger(
                        isAlertTone(event.payload.tone) ? 'notificationWarning' : 'impactLight',
                        { enableVibrateFallback: false, ignoreAndroidSystemSettings: false },
                    );
                } catch {
                    // Haptics are optional on headless or unsupported test targets
                }
            } else {
                setActiveDialog(event.payload);
                try {
                    ReactNativeHapticFeedback.trigger(
                        isAlertTone(event.payload.tone) ? 'notificationWarning' : 'impactLight',
                        { enableVibrateFallback: false, ignoreAndroidSystemSettings: false },
                    );
                } catch {
                    // Haptics are optional on headless or unsupported test targets
                }
            }
        });

        return () => {
            unsubscribe();
            cancelAnimation(dialogScale);
            cancelAnimation(dialogOpacity);
        };
    }, [dialogOpacity, dialogScale]);

    useEffect(() => {
        if (!activeDialog) {
            return;
        }
        dialogScale.value = 0.92;
        dialogOpacity.value = 0;
        dialogScale.value = withSpring(1, DIALOG_ENTER_SPRING);
        dialogOpacity.value = withTiming(1, { duration: 180 });
    }, [activeDialog, dialogOpacity, dialogScale]);

    const dialogAnimatedStyle = useAnimatedStyle(() => ({
        opacity: dialogOpacity.value,
        transform: [{ scale: dialogScale.value }],
    }));

    const dialogWidthStyle = useMemo(
        () => ({
            width: isTablet ? 440 : Math.min(372, Math.max(260, windowWidth - 36)),
        }),
        [isTablet, windowWidth],
    );

    const dialogMessageScrollStyle = useMemo(
        () => ({
            maxHeight: isTablet ? 280 : 210,
        }),
        [isTablet],
    );

    const themeStyles = useMemo<DialogThemeStyleMap>(
        () => ({
            dialogScrim: {
                backgroundColor: theme.colors.scrim,
            },
            dialogCard: {
                backgroundColor: theme.colors.dialog,
                borderColor: theme.colors.borderStrong,
            },
            dialogCardWarning: {
                borderColor: theme.colors.errorBorder,
            },
            dialogCardSuccess: {
                borderColor: isDark ? 'rgba(48, 209, 88, 0.38)' : 'rgba(22, 163, 74, 0.30)',
            },
            dialogIconHalo: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
            },
            dialogIconHaloWarning: {
                backgroundColor: theme.colors.errorSoft,
                borderColor: theme.colors.errorBorder,
            },
            dialogIconHaloSuccess: {
                backgroundColor: theme.colors.successSoft,
                borderColor: isDark ? 'rgba(48, 209, 88, 0.30)' : 'rgba(22, 163, 74, 0.24)',
            },
            dialogIconCore: {
                backgroundColor: theme.colors.surfaceSolid,
                borderColor: theme.colors.borderStrong,
            },
            dialogIconCoreWarning: {
                backgroundColor: isDark ? '#1A0D0E' : '#FFF5F5',
                borderColor: theme.colors.errorBorder,
            },
            dialogIconCoreSuccess: {
                backgroundColor: isDark ? '#0C1A12' : '#F2FDF5',
                borderColor: isDark ? 'rgba(48, 209, 88, 0.54)' : 'rgba(22, 163, 74, 0.42)',
            },
            dialogTitle: {
                color: primaryInk,
            },
            dialogMessage: {
                color: secondaryInk,
            },
            pillSubtle: {
                backgroundColor: theme.colors.surfacePill,
                borderColor: theme.colors.border,
            },
            pillSubtleText: {
                color: primaryInk,
            },
            pillDestructive: {
                backgroundColor: theme.colors.errorSoft,
                borderColor: theme.colors.errorBorder,
            },
            pillDestructiveText: {
                color: isDark ? alertInk : '#DC2626',
            },
            pillDestructiveSolid: {
                backgroundColor: '#DC2626',
                borderColor: isDark ? '#EF4444' : '#B91C1C',
            },
            pillDestructiveSolidText: {
                color: '#FFFFFF',
            },
            pillSolid: {
                backgroundColor: primaryInk,
                borderColor: primaryInk,
            },
            pillSolidText: {
                color: invertedInk,
            },
        }),
        [alertInk, invertedInk, isDark, primaryInk, secondaryInk, theme.colors],
    );

    const handleDialogButtonPress = useCallback(
        (button: AlertButton) => {
            setActiveDialog(null);
            if (button.onPress) {
                button.onPress();
            }
        },
        [],
    );

    const handleDialogRequestClose = useCallback(() => {
        if (!activeDialog || !activeDialog.cancelable) {
            return;
        }
        const cancelBtn = activeDialog.buttons.find((btn) => btn.style === 'cancel');
        const dismissHandler = activeDialog.onDismiss;
        setActiveDialog(null);
        if (cancelBtn?.onPress) {
            cancelBtn.onPress();
        } else if (dismissHandler) {
            dismissHandler();
        }
    }, [activeDialog]);

    const dialogButtons = useMemo(
        () => activeDialog?.buttons ?? [],
        [activeDialog],
    );
    const primaryButtonIndex = useMemo(() => {
        if (dialogButtons.length === 0) {
            return -1;
        }
        const destructiveIdx = dialogButtons.findIndex((b) => b.style === 'destructive');
        if (destructiveIdx >= 0) {
            return destructiveIdx;
        }
        for (let i = dialogButtons.length - 1; i >= 0; i -= 1) {
            if (dialogButtons[i]?.style !== 'cancel') {
                return i;
            }
        }
        return 0;
    }, [dialogButtons]);

    const useStackedButtons = dialogButtons.length >= 3;
    const isAlertDialog = activeDialog ? isAlertTone(activeDialog.tone) : false;
    const isSuccessDialog = activeDialog ? isSuccessTone(activeDialog.tone) : false;
    const dialogToneIconColor = isAlertDialog
        ? alertInk
        : isSuccessDialog
          ? successInk
          : primaryInk;

    return (
        <>
            <FrostedToastOverlay isRoot />

            <Modal
                visible={activeDialog !== null}
                transparent
                animationType="fade"
                onRequestClose={handleDialogRequestClose}>
                <View style={styles.dialogOverlay}>
                    <Pressable
                        testID="frosted-dialog-backdrop"
                        style={[StyleSheet.absoluteFill, themeStyles.dialogScrim]}
                        accessibilityRole="button"
                        accessibilityLabel="Dismiss dialog"
                        onPress={handleDialogRequestClose}
                    />
                    {activeDialog ? (
                        <Reanimated.View
                            testID="frosted-dialog-card"
                            style={[
                                styles.dialogCard,
                                themeStyles.dialogCard,
                                isAlertDialog
                                    ? themeStyles.dialogCardWarning
                                    : isSuccessDialog
                                      ? themeStyles.dialogCardSuccess
                                      : null,
                                dialogWidthStyle,
                                dialogAnimatedStyle,
                            ]}>
                            <TopGlassSheen />
                            <View style={styles.dialogHeaderWrap}>
                                <View
                                    style={[
                                        styles.dialogIconHalo,
                                        themeStyles.dialogIconHalo,
                                        isAlertDialog
                                            ? themeStyles.dialogIconHaloWarning
                                            : isSuccessDialog
                                              ? themeStyles.dialogIconHaloSuccess
                                              : null,
                                    ]}>
                                    <View
                                        style={[
                                            styles.dialogIconCore,
                                            themeStyles.dialogIconCore,
                                            isAlertDialog
                                                ? themeStyles.dialogIconCoreWarning
                                                : isSuccessDialog
                                                  ? themeStyles.dialogIconCoreSuccess
                                                  : null,
                                        ]}>
                                        <ToneGlyph
                                            tone={activeDialog.tone}
                                            color={dialogToneIconColor}
                                            size={22}
                                        />
                                    </View>
                                </View>
                            </View>
                            <Text style={[styles.dialogTitle, themeStyles.dialogTitle]}>
                                {activeDialog.title}
                            </Text>
                            {activeDialog.message ? (
                                <ScrollView
                                    style={[styles.dialogMessageScroll, dialogMessageScrollStyle]}
                                    showsVerticalScrollIndicator={false}>
                                    <Text style={[styles.dialogMessage, themeStyles.dialogMessage]}>
                                        {activeDialog.message}
                                    </Text>
                                </ScrollView>
                            ) : null}
                            <View
                                style={
                                    useStackedButtons ? styles.dialogButtonsCol : styles.dialogButtonsRow
                                }>
                                {dialogButtons.map((btn, index) => (
                                    <DialogActionButton
                                        key={`${btn.text || 'btn'}-${index}`}
                                        button={btn}
                                        isPrimary={index === primaryButtonIndex}
                                        isFullWidth={useStackedButtons}
                                        themeStyles={themeStyles}
                                        onTrigger={handleDialogButtonPress}
                                    />
                                ))}
                            </View>
                        </Reanimated.View>
                    ) : null}
                </View>
                <FrostedToastOverlay active={activeDialog !== null} />
            </Modal>
        </>
    );
};

const styles = StyleSheet.create({
    toastOuter: {
        position: 'absolute',
        left: 0,
        right: 0,
        alignItems: 'center',
        zIndex: 200000,
        elevation: 48,
    },
    toastCard: {
        width: '100%',
        borderRadius: 18,
        borderWidth: 1,
        overflow: 'hidden',
        elevation: 18,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 10 },
        shadowOpacity: 0.28,
        shadowRadius: 18,
    },
    toastRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 14,
        paddingTop: 12,
        paddingBottom: 11,
        gap: 11,
    },
    toastIconWell: {
        width: 30,
        height: 30,
        borderRadius: 15,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    toastTextCol: {
        flex: 1,
        minWidth: 0,
    },
    toastTitle: {
        fontSize: 13.5,
        fontWeight: '700',
        letterSpacing: -0.1,
    },
    toastMessage: {
        fontSize: 12,
        lineHeight: 16,
        marginTop: 2,
    },
    toastCloseBtn: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    countdownTrack: {
        width: '100%',
        height: 2,
        overflow: 'hidden',
    },
    countdownFill: {
        width: '100%',
        height: '100%',
    },
    dialogOverlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 18,
    },
    dialogCard: {
        borderRadius: 24,
        borderWidth: 1,
        paddingHorizontal: 22,
        paddingTop: 22,
        paddingBottom: 20,
        overflow: 'hidden',
        elevation: 20,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 14 },
        shadowOpacity: 0.34,
        shadowRadius: 22,
    },
    dialogHeaderWrap: {
        alignItems: 'center',
        marginBottom: 12,
    },
    dialogIconHalo: {
        width: 60,
        height: 60,
        borderRadius: 30,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dialogIconCore: {
        width: 44,
        height: 44,
        borderRadius: 22,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dialogTitle: {
        fontSize: 17.5,
        fontWeight: '700',
        letterSpacing: -0.2,
        textAlign: 'center',
        marginBottom: 8,
    },
    dialogMessageScroll: {
        marginBottom: 20,
    },
    dialogMessage: {
        fontSize: 13.5,
        lineHeight: 19.5,
        textAlign: 'center',
    },
    dialogButtonsRow: {
        flexDirection: 'row',
        gap: 10,
        width: '100%',
        marginTop: 4,
    },
    dialogButtonsCol: {
        flexDirection: 'column',
        gap: 10,
        width: '100%',
        marginTop: 4,
    },
    dialogBtn: {
        minHeight: 44,
        paddingVertical: 11,
        paddingHorizontal: 14,
        borderRadius: 999,
        borderWidth: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    dialogBtnFlex: {
        flex: 1,
        minWidth: 0,
    },
    dialogBtnFull: {
        width: '100%',
    },
    dialogBtnCancel: {
        borderWidth: 1,
    },
    dialogBtnText: {
        fontSize: 13.5,
        fontWeight: '600',
        textAlign: 'center',
    },
    dialogBtnPrimaryText: {
        fontWeight: '700',
    },
});

export default memo(FrostedNotificationHost);
