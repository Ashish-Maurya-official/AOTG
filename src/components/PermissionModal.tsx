import React, { memo, useEffect, useMemo } from 'react';
import {
    Dimensions,
    Modal,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import LinearGradient from 'react-native-linear-gradient';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withSpring,
    withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../theme/ThemeProvider';
import { isTabletWidth } from '../theme/breakpoints';
import DriveIcon from '../static/images/SVG/DriveIcon';
import { FrostedToastOverlay } from './FrostedNotificationHost';

const GLASS_SHEEN_START = { x: 0.5, y: 0 };
const GLASS_SHEEN_END = { x: 0.5, y: 1 };
const CARD_SPRING = { damping: 20, stiffness: 270, mass: 0.85 };

interface PermissionModalProps {
    visible: boolean;
    title?: string;
    description?: string;
    deniedDescription?: string;
    badgeLabel?: string;
    isPermanentlyDenied?: boolean;
    icon?: React.ReactNode;
    onGrant: () => void;
    onCancel: () => void;
}

const PermissionModal: React.FC<PermissionModalProps> = ({
    visible,
    title = 'Storage access needed',
    description = 'Allow access to device storage to import models or save downloaded files.',
    deniedDescription,
    badgeLabel = '',
    isPermanentlyDenied = false,
    icon,
    onGrant,
    onCancel,
}) => {
    const { mode } = useTheme();
    const insets = useSafeAreaInsets();
    const { width } = useWindowDimensions();
    const isTablet = isTabletWidth(width || Dimensions.get('window').width);
    const isDark = mode === 'dark';

    const cardOpacity = useSharedValue(0);
    const cardScale = useSharedValue(0.92);
    const cardTranslateY = useSharedValue(16);
    const haloScale = useSharedValue(1);
    const haloOpacity = useSharedValue(0.85);

    useEffect(() => {
        if (!visible) {
            cancelAnimation(cardOpacity);
            cancelAnimation(cardScale);
            cancelAnimation(cardTranslateY);
            cancelAnimation(haloScale);
            cancelAnimation(haloOpacity);
            return;
        }

        cardOpacity.value = 0;
        cardScale.value = 0.92;
        cardTranslateY.value = 16;
        haloScale.value = 1;
        haloOpacity.value = 0.85;

        cardOpacity.value = withTiming(1, { duration: 190 });
        cardScale.value = withSpring(1, CARD_SPRING);
        cardTranslateY.value = withSpring(0, CARD_SPRING);

        haloScale.value = withRepeat(
            withSequence(
                withTiming(1.13, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
                withTiming(1.0, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
            ),
            -1,
            true,
        );
        haloOpacity.value = withRepeat(
            withSequence(
                withTiming(0.38, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
                withTiming(0.85, { duration: 1500, easing: Easing.inOut(Easing.ease) }),
            ),
            -1,
            true,
        );

        return () => {
            cancelAnimation(cardOpacity);
            cancelAnimation(cardScale);
            cancelAnimation(cardTranslateY);
            cancelAnimation(haloScale);
            cancelAnimation(haloOpacity);
        };
    }, [cardOpacity, cardScale, cardTranslateY, haloOpacity, haloScale, visible]);

    const cardAnimatedStyle = useAnimatedStyle(() => ({
        opacity: cardOpacity.value,
        transform: [{ translateY: cardTranslateY.value }, { scale: cardScale.value }],
    }));

    const haloAnimatedStyle = useAnimatedStyle(() => ({
        opacity: haloOpacity.value,
        transform: [{ scale: haloScale.value }],
    }));

    const primaryInk = isDark ? '#FFFFFF' : '#09090B';

    const glassSheenColors = useMemo(
        () =>
            isDark
                ? ['rgba(255, 255, 255, 0.10)', 'rgba(255, 255, 255, 0.0)']
                : ['rgba(255, 255, 255, 0.94)', 'rgba(255, 255, 255, 0.0)'],
        [isDark],
    );

    const dynamicStyles = useMemo(
        () =>
            StyleSheet.create({
                overlayInsets: {
                    paddingTop: Math.max(insets.top + 12, 20),
                    paddingBottom: Math.max(insets.bottom + 12, 20),
                },
                scrim: {
                    backgroundColor: isDark ? 'rgba(0, 0, 0, 0.78)' : 'rgba(9, 10, 13, 0.44)',
                },
                card: {
                    backgroundColor: isDark ? 'rgba(18, 19, 23, 0.96)' : 'rgba(250, 250, 252, 0.98)',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.20)' : 'rgba(9, 10, 13, 0.14)',
                    maxWidth: isTablet ? 440 : 372,
                },
                medallionHalo: {
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(9, 10, 13, 0.05)',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(9, 10, 13, 0.12)',
                },
                medallionCore: {
                    backgroundColor: isDark ? '#0B0C10' : '#FFFFFF',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.30)' : 'rgba(9, 10, 13, 0.22)',
                },
                badgePill: {
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(9, 10, 13, 0.05)',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.18)' : 'rgba(9, 10, 13, 0.14)',
                },
                badgeDot: {
                    backgroundColor: primaryInk,
                },
                badgeText: {
                    color: isDark ? '#E4E4E7' : '#3F3F46',
                },
                titleText: {
                    color: primaryInk,
                },
                descriptionScroll: {
                    maxHeight: isTablet ? 260 : 190,
                },
                descriptionText: {
                    color: isDark ? '#A1A1AA' : '#52525B',
                },
                cancelButton: {
                    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.07)' : 'rgba(9, 10, 13, 0.05)',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.16)' : 'rgba(9, 10, 13, 0.14)',
                },
                cancelText: {
                    color: primaryInk,
                },
                grantButton: {
                    backgroundColor: primaryInk,
                    borderColor: primaryInk,
                },
                grantText: {
                    color: isDark ? '#090A0D' : '#FFFFFF',
                },
            }),
        [insets.bottom, insets.top, isDark, isTablet, primaryInk],
    );

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
            <View style={[styles.overlay, dynamicStyles.overlayInsets, dynamicStyles.scrim]}>
                <Reanimated.View
                    testID="permission-modal-card"
                    style={[styles.dialog, dynamicStyles.card, cardAnimatedStyle]}>
                    <LinearGradient
                        pointerEvents="none"
                        colors={glassSheenColors}
                        start={GLASS_SHEEN_START}
                        end={GLASS_SHEEN_END}
                        style={StyleSheet.absoluteFill}
                    />
                    <View style={styles.medallionWrap}>
                        <Reanimated.View
                            style={[styles.medallionHalo, dynamicStyles.medallionHalo, haloAnimatedStyle]}
                        />
                        <View style={[styles.medallionCore, dynamicStyles.medallionCore]}>
                            {icon ?? <DriveIcon color={primaryInk} size={32} />}
                        </View>
                    </View>

                    {badgeLabel ? (
                        <View style={[styles.badgePill, dynamicStyles.badgePill]}>
                            <View style={[styles.badgeDot, dynamicStyles.badgeDot]} />
                            <Text
                                style={[styles.badgeText, dynamicStyles.badgeText]}
                                numberOfLines={1}
                                ellipsizeMode="tail">
                                {badgeLabel}
                            </Text>
                        </View>
                    ) : null}

                    <Text style={[styles.title, dynamicStyles.titleText]}>{title}</Text>
                    <ScrollView
                        style={[styles.descriptionScroll, dynamicStyles.descriptionScroll]}
                        showsVerticalScrollIndicator={false}>
                        <Text style={[styles.description, dynamicStyles.descriptionText]}>
                            {isPermanentlyDenied
                                ? deniedDescription ||
                                  'Permission was permanently denied. Open Settings to allow access.'
                                : description}
                        </Text>
                    </ScrollView>

                    <View style={styles.buttonRow}>
                        <Pressable
                            testID="permission-cancel-btn"
                            style={[styles.button, styles.cancelButton, dynamicStyles.cancelButton]}
                            accessibilityRole="button"
                            accessibilityLabel="Dismiss permission request"
                            onPress={onCancel}>
                            <Text
                                style={[styles.buttonText, dynamicStyles.cancelText]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.82}>
                                Not Now
                            </Text>
                        </Pressable>
                        <Pressable
                            testID="permission-grant-btn"
                            style={[styles.button, styles.grantButton, dynamicStyles.grantButton]}
                            accessibilityRole="button"
                            accessibilityLabel={isPermanentlyDenied ? 'Open Settings' : 'Allow Access'}
                            onPress={onGrant}>
                            <Text
                                style={[styles.buttonText, styles.grantButtonText, dynamicStyles.grantText]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.82}>
                                {isPermanentlyDenied ? 'Open Settings' : 'Allow Access'}
                            </Text>
                        </Pressable>
                    </View>
                </Reanimated.View>
            </View>
            <FrostedToastOverlay active={visible} />
        </Modal>
    );
};

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 20,
    },
    dialog: {
        width: '100%',
        borderRadius: 26,
        paddingHorizontal: 24,
        paddingVertical: 26,
        borderWidth: 1,
        alignItems: 'center',
        overflow: 'hidden',
        elevation: 20,
        shadowColor: '#000000',
        shadowOffset: { width: 0, height: 14 },
        shadowOpacity: 0.34,
        shadowRadius: 22,
    },
    medallionWrap: {
        width: 96,
        height: 96,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 14,
    },
    medallionHalo: {
        position: 'absolute',
        width: 96,
        height: 96,
        borderRadius: 48,
        borderWidth: 1,
    },
    medallionCore: {
        width: 74,
        height: 74,
        borderRadius: 37,
        borderWidth: 1.5,
        justifyContent: 'center',
        alignItems: 'center',
    },
    badgePill: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 7,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        marginBottom: 14,
        maxWidth: '100%',
    },
    badgeDot: {
        width: 6,
        height: 6,
        borderRadius: 3,
        flexShrink: 0,
    },
    badgeText: {
        fontSize: 10,
        fontWeight: '700',
        letterSpacing: 0.9,
        flexShrink: 1,
    },
    title: {
        fontSize: 19,
        fontWeight: '700',
        marginBottom: 10,
        textAlign: 'center',
        letterSpacing: -0.2,
    },
    descriptionScroll: {
        width: '100%',
        marginBottom: 22,
    },
    description: {
        fontSize: 14,
        lineHeight: 20,
        textAlign: 'center',
        paddingHorizontal: 4,
    },
    buttonRow: {
        flexDirection: 'row',
        gap: 12,
        width: '100%',
    },
    button: {
        flex: 1,
        minWidth: 0,
        minHeight: 46,
        paddingVertical: 12,
        paddingHorizontal: 12,
        borderRadius: 999,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
    },
    cancelButton: {
        borderWidth: 1,
    },
    grantButton: {
        elevation: 4,
    },
    buttonText: {
        fontSize: 14,
        fontWeight: '600',
        textAlign: 'center',
    },
    grantButtonText: {
        fontWeight: '700',
    },
});

export default memo(PermissionModal);
