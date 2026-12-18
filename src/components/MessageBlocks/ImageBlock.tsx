import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import ImageIcon from '../../static/images/SVG/ImageIcon';
import { useAppTheme } from '../../theme/useAppTheme';
import { useResponsiveLayout } from '../../hooks/useResponsiveLayout';

interface ImageBlockProps {
    uri: string;
    alt?: string;
    onPress?: (uri: string) => void;
}

const ImageBlock: React.FC<ImageBlockProps> = memo(({ uri, alt, onPress }) => {
    const theme = useAppTheme();
    const { colors } = theme;
    const { isTablet } = useResponsiveLayout();

    const [aspectRatio, setAspectRatio] = useState(16 / 10);
    const [loading, setLoading] = useState(true);
    const [hasError, setHasError] = useState(false);
    const [allowedUri, setAllowedUri] = useState<string | null>(null);
    const allowImage = useCallback(() => setAllowedUri(uri), [uri]);
    const localImage = /^data:image\//i.test(uri);
    const remoteHost = /^https:\/\/([^/?#@\s]+)(?:[/?#]|$)/i.exec(uri)?.[1];
    const canLoad = localImage || (!!remoteHost && allowedUri === uri);

    useEffect(() => {
        if (!canLoad) return;
        let active = true;
        setLoading(true);
        setHasError(false);

        Image.getSize(
            uri,
            (w, h) => {
                if (active && w > 0 && h > 0) {
                    const clamped = Math.max(0.65, Math.min(w / h, 2.2));
                    setAspectRatio(clamped);
                }
            },
            () => {
                // Keep default ratio; Image onError handles actual failure cleanly
            },
        );

        return () => {
            active = false;
        };
    }, [uri, canLoad]);

    const handleLoadEnd = useCallback(() => {
        setLoading(false);
    }, []);

    const handleError = useCallback(() => {
        setLoading(false);
        setHasError(true);
    }, []);

    const handlePress = useCallback(() => {
        if (!hasError) {
            onPress?.(uri);
        }
    }, [hasError, onPress, uri]);

    const palette = useMemo(
        () => ({
            cardBg: theme.isDark ? colors.surface : colors.surfaceSolid,
            borderColor: colors.border,
            mediaBg: theme.isDark ? colors.surfaceSolid : '#EEF0F4',
            captionBg: colors.surfaceSubtle,
        }),
        [colors.border, colors.surface, colors.surfaceSolid, colors.surfaceSubtle, theme.isDark],
    );

    if (!canLoad && remoteHost) {
        return (
            <Pressable accessibilityRole="button" onPress={allowImage} style={styles.errorState}>
                <Text style={styles.remotePrompt}>Load image from {remoteHost}?</Text>
            </Pressable>
        );
    }
    if (!canLoad) {
        return null;
    }

    return (
        <View
            style={[
                styles.container,
                isTablet ? styles.tabletCap : null,
                {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.borderColor,
                },
            ]}>
            {hasError ? (
                <View style={styles.errorState}>
                    <ImageIcon size={20} color={colors.secondaryText} />
                    <View style={styles.errorTextCol}>
                        <Text numberOfLines={1} style={[styles.errorTitle, { color: colors.text }]}>
                            {alt?.trim() || 'Image unavailable'}
                        </Text>
                        <Text numberOfLines={1} style={[styles.errorSub, { color: colors.secondaryText }]}>
                            {uri}
                        </Text>
                    </View>
                </View>
            ) : (
                <Pressable
                    onPress={handlePress}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={alt || 'View image fullscreen'}>
                    <View style={[styles.mediaFrame, { backgroundColor: palette.mediaBg }]}>
                        <Image
                            source={{ uri }}
                            style={[styles.image, { aspectRatio }]}
                            resizeMode="cover"
                            onLoadEnd={handleLoadEnd}
                            onError={handleError}
                        />
                        {loading ? (
                            <View style={styles.loadingOverlay}>
                                <ActivityIndicator size="small" color={colors.secondaryText} />
                            </View>
                        ) : null}
                    </View>
                </Pressable>
            )}

            {alt && alt.trim().length > 0 && !hasError ? (
                <View
                    style={[
                        styles.captionBar,
                        {
                            backgroundColor: palette.captionBg,
                            borderTopColor: palette.borderColor,
                        },
                    ]}>
                    <Text numberOfLines={2} style={[styles.captionText, { color: colors.secondaryText }]}>
                        {alt.trim()}
                    </Text>
                </View>
            ) : null}
        </View>
    );
});

const styles = StyleSheet.create({
    remotePrompt: { color: '#4787CB', fontWeight: '600', flexShrink: 1 },
    container: {
        marginVertical: 8,
        borderRadius: 20,
        borderWidth: 1,
        overflow: 'hidden',
        width: '100%',
    },
    tabletCap: {
        maxWidth: 460,
        alignSelf: 'flex-start',
    },
    mediaFrame: {
        width: '100%',
        position: 'relative',
    },
    image: {
        width: '100%',
    },
    loadingOverlay: {
        ...StyleSheet.absoluteFill,
        alignItems: 'center',
        justifyContent: 'center',
    },
    captionBar: {
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderTopWidth: StyleSheet.hairlineWidth,
    },
    captionText: {
        fontSize: 12.5,
        lineHeight: 17,
    },
    errorState: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 14,
    },
    errorTextCol: {
        flex: 1,
        gap: 2,
    },
    errorTitle: {
        fontSize: 13.5,
        fontWeight: '600',
    },
    errorSub: {
        fontSize: 11.5,
    },
});

export default ImageBlock;
