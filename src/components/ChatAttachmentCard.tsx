import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    Image,
    Pressable,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import Svg, { Path, Polygon } from 'react-native-svg';
import type { Attachment } from '../services/chatStorageService';
import { useTheme } from '../theme/ThemeProvider';
import { isTabletWidth } from '../theme/breakpoints';

interface ChatAttachmentCardProps {
    attachment: Attachment;
    onImagePress?: (uri: string) => void;
}

const IMAGE_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'image/jpg',
]);

const AUDIO_TYPES = new Set([
    'audio/mpeg',
    'audio/wav',
    'audio/mp3',
    'audio/ogg',
    'audio/aac',
    'audio/flac',
    'audio/x-wav',
    'audio/mp4',
]);

const VIDEO_TYPES = new Set([
    'video/mp4',
    'video/quicktime',
    'video/x-m4v',
]);

type AttachmentKind = 'image' | 'audio' | 'video' | 'document';

const getExtension = (name: string): string => {
    const clean = name.split('?')[0];
    const dotIdx = clean.lastIndexOf('.');
    return dotIdx >= 0 ? clean.slice(dotIdx + 1).toLowerCase() : '';
};

const detectAttachmentKind = (att: Attachment): AttachmentKind => {
    const mime = (att.type || '').toLowerCase();
    const ext = getExtension(att.name || att.uri || '');

    if (
        IMAGE_TYPES.has(mime) ||
        mime.startsWith('image/') ||
        att.mediaType === 'image' ||
        ['png', 'jpg', 'jpeg', 'webp', 'gif'].includes(ext)
    ) {
        return 'image';
    }

    if (
        VIDEO_TYPES.has(mime) ||
        mime.startsWith('video/') ||
        att.mediaType === 'video' ||
        att.mediaType === 'videoNote' ||
        ['mp4', 'mov', 'm4v', 'webm'].includes(ext)
    ) {
        return 'video';
    }

    if (
        AUDIO_TYPES.has(mime) ||
        mime.startsWith('audio/') ||
        ['mp3', 'wav', 'm4a', 'ogg', 'aac', 'flac'].includes(ext)
    ) {
        return 'audio';
    }

    return 'document';
};

const formatFileSize = (bytes?: number): string => {
    if (bytes == null || bytes < 0) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

const formatDuration = (durationMs?: number): string => {
    if (!durationMs || durationMs <= 0) return '';
    const totalSeconds = Math.max(0, Math.round(durationMs / 1000));
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${secs < 10 ? '0' : ''}${secs}`;
};

const getFormatBadge = (att: Attachment, kind: AttachmentKind): string => {
    const ext = getExtension(att.name || '');
    if (ext) return ext.toUpperCase();
    if (kind === 'audio') return 'AUDIO';
    if (kind === 'video') return att.mediaType === 'videoNote' ? 'NOTE' : 'VIDEO';
    const mime = (att.type || '').toLowerCase();
    if (mime.includes('pdf')) return 'PDF';
    if (mime.includes('word') || mime.includes('document')) return 'DOCX';
    if (mime.includes('sheet') || mime.includes('excel')) return 'XLSX';
    if (mime.includes('csv')) return 'CSV';
    return 'FILE';
};

const DocGlyph = memo(({ color }: { color: string }) => (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
        <Path
            d="M14 2H7a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7l-5-5Z"
            stroke={color}
            strokeWidth={1.8}
            strokeLinejoin="round"
        />
        <Path d="M14 2v5h5M9 13h6M9 17h4" stroke={color} strokeWidth={1.8} strokeLinecap="round" />
    </Svg>
));

const AudioGlyph = memo(({ color }: { color: string }) => (
    <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
        <Path
            d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
        />
    </Svg>
));

const PlayGlyph = memo(({ color }: { color: string }) => (
    <Svg width={14} height={14} viewBox="0 0 24 24" fill="none">
        <Polygon points="7,5 19,12 7,19" fill={color} />
    </Svg>
));

const MINI_WAVEFORM_HEIGHTS = [6, 11, 15, 8, 13, 17, 10, 14, 7, 11, 14, 8];

const ChatAttachmentCard: React.FC<ChatAttachmentCardProps> = memo(({
    attachment,
    onImagePress,
}) => {
    const { colors, mode } = useTheme();
    const isDark = mode === 'dark';
    const { width: windowWidth } = useWindowDimensions();
    const isTablet = isTabletWidth(windowWidth);

    const kind = useMemo(() => detectAttachmentKind(attachment), [attachment]);
    const [aspectRatio, setAspectRatio] = useState(1.25);

    useEffect(() => {
        if (kind !== 'image' || !attachment.uri) return;
        let active = true;
        Image.getSize(
            attachment.uri,
            (w, h) => {
                if (active && w > 0 && h > 0) {
                    setAspectRatio(Math.max(0.75, Math.min(w / h, 1.85)));
                }
            },
            () => {},
        );
        return () => {
            active = false;
        };
    }, [attachment.uri, kind]);

    const handlePressImage = useCallback(() => {
        if (attachment.uri) {
            onImagePress?.(attachment.uri);
        }
    }, [attachment.uri, onImagePress]);

    const palette = useMemo(
        () => ({
            cardBg: isDark ? 'rgba(255, 255, 255, 0.06)' : '#FFFFFF',
            borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(17, 24, 39, 0.10)',
            wellBg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)',
            playWellBg: isDark ? '#FFFFFF' : '#111827',
            playGlyphColor: isDark ? '#090A0D' : '#FFFFFF',
            badgeBg: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(17, 24, 39, 0.06)',
            waveInactive: isDark ? 'rgba(255, 255, 255, 0.35)' : 'rgba(17, 24, 39, 0.30)',
        }),
        [isDark],
    );

    const badge = useMemo(() => getFormatBadge(attachment, kind), [attachment, kind]);
    const sizeText = useMemo(() => formatFileSize(attachment.size), [attachment.size]);
    const durationText = useMemo(() => formatDuration(attachment.duration), [attachment.duration]);

    if (kind === 'image') {
        const heroWidth = isTablet ? Math.min(310, windowWidth * 0.42) : Math.min(272, windowWidth * 0.68);
        return (
            <Pressable
                onPress={handlePressImage}
                accessibilityRole="imagebutton"
                accessibilityLabel={attachment.name || 'Attached image'}
                style={[
                    styles.imageCard,
                    {
                        width: heroWidth,
                        borderColor: palette.borderColor,
                        backgroundColor: palette.cardBg,
                    },
                ]}>
                <Image
                    source={{ uri: attachment.uri }}
                    style={[styles.heroImage, { aspectRatio }]}
                    resizeMode="cover"
                />
                {attachment.name ? (
                    <View style={styles.imagePillOverlay}>
                        <Text numberOfLines={1} style={styles.imagePillText}>
                            {attachment.name}
                        </Text>
                    </View>
                ) : null}
            </Pressable>
        );
    }

    if (kind === 'video') {
        const videoPrefix = attachment.mediaType === 'videoNote' ? 'Video note' : 'Video';
        const titleLabel = attachment.name ? `${videoPrefix} · ${attachment.name}` : videoPrefix;
        const metaLabel = durationText || sizeText || badge;

        return (
            <View
                style={[
                    styles.mediaCard,
                    {
                        backgroundColor: palette.cardBg,
                        borderColor: palette.borderColor,
                    },
                ]}>
                <View style={[styles.playWell, { backgroundColor: palette.playWellBg }]}>
                    <PlayGlyph color={palette.playGlyphColor} />
                </View>
                <View style={styles.infoCol}>
                    <Text numberOfLines={1} style={[styles.fileName, { color: colors.text }]}>
                        {titleLabel}
                    </Text>
                    <View style={styles.metaRow}>
                        <View style={[styles.metaPill, { backgroundColor: palette.badgeBg }]}>
                            <Text style={[styles.metaPillText, { color: colors.secondaryText }]}>
                                {metaLabel}
                            </Text>
                        </View>
                    </View>
                </View>
            </View>
        );
    }

    if (kind === 'audio') {
        const audioMeta = durationText || sizeText || badge;
        return (
            <View
                style={[
                    styles.mediaCard,
                    {
                        backgroundColor: palette.cardBg,
                        borderColor: palette.borderColor,
                    },
                ]}>
                <View style={[styles.iconWell, { backgroundColor: palette.wellBg }]}>
                    <AudioGlyph color={colors.text} />
                </View>
                <View style={styles.infoCol}>
                    <Text numberOfLines={1} style={[styles.fileName, { color: colors.text }]}>
                        {attachment.name || 'Audio attachment'}
                    </Text>
                    <View style={styles.waveRow}>
                        <View style={styles.waveBars}>
                            {MINI_WAVEFORM_HEIGHTS.map((barH, idx) => (
                                <View
                                    key={`wave-${idx}`}
                                    style={[
                                        styles.waveBar,
                                        {
                                            height: barH,
                                            backgroundColor: idx % 3 === 0 ? colors.text : palette.waveInactive,
                                        },
                                    ]}
                                />
                            ))}
                        </View>
                        <Text style={[styles.audioDurationText, { color: colors.secondaryText }]}>
                            {audioMeta}
                        </Text>
                    </View>
                </View>
            </View>
        );
    }

    // Document card (PDF, DOCX, XLSX, CSV, TXT)
    const docMeta = sizeText ? `${badge} · ${sizeText}` : badge;

    return (
        <View
            style={[
                styles.mediaCard,
                {
                    backgroundColor: palette.cardBg,
                    borderColor: palette.borderColor,
                },
            ]}>
            <View style={[styles.iconWell, { backgroundColor: palette.wellBg }]}>
                <DocGlyph color={colors.text} />
            </View>
            <View style={styles.infoCol}>
                <Text numberOfLines={1} style={[styles.fileName, { color: colors.text }]}>
                    {attachment.name || 'Document'}
                </Text>
                <View style={styles.metaRow}>
                    <View style={[styles.metaPill, { backgroundColor: palette.badgeBg }]}>
                        <Text style={[styles.metaPillText, { color: colors.secondaryText }]}>
                            {docMeta}
                        </Text>
                    </View>
                </View>
            </View>
        </View>
    );
});

const styles = StyleSheet.create({
    imageCard: {
        borderRadius: 20,
        borderWidth: 1,
        overflow: 'hidden',
        alignSelf: 'flex-end',
        position: 'relative',
    },
    heroImage: {
        width: '100%',
    },
    imagePillOverlay: {
        position: 'absolute',
        left: 10,
        bottom: 10,
        maxWidth: '85%',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 999,
        backgroundColor: 'rgba(15, 17, 22, 0.76)',
    },
    imagePillText: {
        color: '#F3F4F6',
        fontSize: 11,
        fontWeight: '600',
    },
    mediaCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 11,
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 20,
        borderWidth: 1,
        alignSelf: 'flex-end',
        maxWidth: '92%',
        minWidth: 205,
    },
    iconWell: {
        width: 38,
        height: 38,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    playWell: {
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    infoCol: {
        flex: 1,
        minWidth: 0,
        gap: 4,
    },
    fileName: {
        fontSize: 13.5,
        fontWeight: '600',
    },
    metaRow: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    metaPill: {
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 999,
    },
    metaPillText: {
        fontSize: 11,
        fontWeight: '600',
        letterSpacing: 0.2,
    },
    waveRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    waveBars: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2.5,
        height: 18,
    },
    waveBar: {
        width: 2.2,
        borderRadius: 2,
    },
    audioDurationText: {
        fontSize: 11.5,
        fontWeight: '600',
    },
});

export default ChatAttachmentCard;
