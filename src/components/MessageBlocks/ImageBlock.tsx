import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    ActivityIndicator,
    Image,
    Pressable,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { useTheme } from '../../theme/ThemeProvider';
import { isTabletWidth } from '../../theme/breakpoints';

interface ImageBlockProps {
    uri: string;
    alt?: string;
    onPress?: (uri: string) => void;
}

const ImageBlock: React.FC<ImageBlockProps> = memo(({ uri, alt, onPress }) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { width: windowWidth } = useWindowDimensions();
    const isTablet = isTabletWidth(windowWidth);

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
            cardBg: isDark ? 'rgba(255, 255, 255, 0.045)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.11)' : 'rgba(17, 24, 39, 0.10)',
            mediaBg: isDark ? '#14161D' : '#EEF0F4',
            captionBg: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(17, 24, 39, 0.025)',
        }),
        [isDark],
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
                    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none">
                        <Rect
                            x={3}
                            y={4}
                            width={18}
                            height={16}
                            rx={3}
                            stroke={colors.secondaryText}
                            strokeWidth={1.8}
                        />
                        <Path
                            d="m7 15 3.2-3.2 2.5 2.5 2.3-2.3 2 3"
                            stroke={colors.secondaryText}
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                        />
                    </Svg>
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
