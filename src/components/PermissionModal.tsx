import React, { memo, useEffect, useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Reanimated, {
    Easing,
    cancelAnimation,
    useAnimatedStyle,
    useSharedValue,
    withRepeat,
    withSequence,
    withTiming,
} from 'react-native-reanimated';
import { useAppTheme } from '../theme/useAppTheme';
import { useResponsiveLayout } from '../hooks/useResponsiveLayout';
import DriveIcon from '../static/images/SVG/DriveIcon';
import FrostedDialogCard from './common/FrostedDialogCard';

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
    const theme = useAppTheme();
    const { isTablet } = useResponsiveLayout();

    const haloScale = useSharedValue(1);
    const haloOpacity = useSharedValue(0.85);

    useEffect(() => {
        if (!visible) {
            cancelAnimation(haloScale);
            cancelAnimation(haloOpacity);
            return;
        }

        haloScale.value = 1;
        haloOpacity.value = 0.85;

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
            cancelAnimation(haloScale);
            cancelAnimation(haloOpacity);
        };
    }, [haloOpacity, haloScale, visible]);

    const haloAnimatedStyle = useAnimatedStyle(() => ({
        opacity: haloOpacity.value,
        transform: [{ scale: haloScale.value }],
    }));

    const primaryInk = theme.colors.headphoneBg;

    const dynamicStyles = useMemo(
        () => ({
            card: {
                maxWidth: isTablet ? 440 : 372,
            },
            medallionHalo: {
                backgroundColor: theme.colors.surfaceSubtle,
                borderColor: theme.colors.border,
            },
            medallionCore: {
                backgroundColor: theme.colors.surfaceSolid,
                borderColor: theme.colors.borderStrong,
            },
            badgePill: {
                backgroundColor: theme.colors.surfacePill,
                borderColor: theme.colors.border,
            },
            badgeDot: {
                backgroundColor: primaryInk,
            },
            badgeText: {
                color: theme.colors.secondaryText,
            },
            titleText: {
                color: primaryInk,
            },
            descriptionScroll: {
                maxHeight: isTablet ? 260 : 190,
            },
            descriptionText: {
                color: theme.colors.secondaryText,
            },
            cancelButton: {
                backgroundColor: theme.colors.surfacePill,
                borderColor: theme.colors.border,
            },
            cancelText: {
                color: primaryInk,
            },
            grantButton: {
                backgroundColor: primaryInk,
                borderColor: primaryInk,
            },
            grantText: {
                color: theme.colors.solidInk,
            },
        }),
        [isTablet, primaryInk, theme.colors],
    );

    return (
        <FrostedDialogCard
            visible={visible}
            onDismiss={onCancel}
            showCloseButton={false}
            backdropDismissible={false}
            cardTestID="permission-modal-card"
            phoneMaxWidth={372}
            tabletMaxWidth={440}
            cardStyle={[styles.dialogOverride, dynamicStyles.card]}>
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
        </FrostedDialogCard>
    );
};

const styles = StyleSheet.create({
    dialogOverride: {
        paddingHorizontal: 24,
        paddingVertical: 26,
        alignItems: 'center',
        gap: 0,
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
