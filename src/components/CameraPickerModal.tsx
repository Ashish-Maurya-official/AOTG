import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    AppState,
    Dimensions,
    Modal,
    Pressable,
    StyleSheet,
    Text,
    useWindowDimensions,
    View,
} from 'react-native';
import CameraPickerView, {
    CameraErrorEvent,
    MediaCapturedEvent,
} from '../native/turbo_modules/CameraPicker/CameraPickerViewNativeComponent';
import cameraPickerService, {
    CameraMediaResult,
    CameraModeOptions,
    CameraPermissionsState,
    CameraPickerMode,
} from '../services/cameraPickerService';
import CameraIcon from '../static/images/SVG/CameraIcon';
import { useTheme } from '../theme/ThemeProvider';
import { FrostedToastOverlay } from './FrostedNotificationHost';

export interface CameraPickerModalProps {
    visible: boolean;
    mode?: CameraPickerMode;
    options?: CameraModeOptions;
    onClose: () => void;
    onSelectMedia: (media: CameraMediaResult) => void;
    onOpenGallery: () => void;
}

type PermissionCheckState = 'checking' | 'granted' | 'denied';

const DEFAULT_OPTIONS: CameraModeOptions = {
    camera: true,
    video: false,
    videoNote: false,
};

function normalizeMediaType(rawType: string): 'image' | 'video' | 'videoNote' {
    if (rawType === 'videoNote') return 'videoNote';
    if (rawType === 'video') return 'video';
    return 'image';
}

const CameraPickerModal: React.FC<CameraPickerModalProps> = ({
    visible,
    mode,
    options = DEFAULT_OPTIONS,
    onClose,
    onSelectMedia,
    onOpenGallery,
}) => {
    const { colors, mode: themeMode } = useTheme();
    const { width } = useWindowDimensions();
    const isTablet = (width || Dimensions.get('window').width) >= 768;
    const isDark = themeMode === 'dark';

    const [permissionState, setPermissionState] = useState<PermissionCheckState>('checking');
    const requestSeqRef = useRef(0);

    const enablePhoto = mode === 'photo' ? true : mode === 'video' ? false : options.camera !== false;
    const enableVideo = mode === 'photo' ? false : options.video !== false;
    const enableVideoNote = mode === 'photo' ? false : options.videoNote !== false;
    const includeAudio = mode !== 'photo' && (enableVideo || enableVideoNote);
    const includeGallery = enablePhoto || enableVideo;

    const applyPermissionResult = useCallback((status: CameraPermissionsState) => {
        setPermissionState(status.camera ? 'granted' : 'denied');
    }, []);

    useEffect(() => {
        if (!visible) {
            setPermissionState('checking');
            return undefined;
        }

        const seq = ++requestSeqRef.current;
        setPermissionState('checking');

        cameraPickerService
            .requestPermissions(includeAudio, includeGallery)
            .then((status) => {
                if (requestSeqRef.current === seq) {
                    applyPermissionResult(status);
                }
            })
            .catch(() => {
                if (requestSeqRef.current === seq) {
                    setPermissionState('denied');
                }
            });

        const appStateSub = AppState.addEventListener('change', (nextState) => {
            if (nextState === 'active') {
                cameraPickerService
                    .checkPermissions()
                    .then((status) => {
                        if (requestSeqRef.current === seq) {
                            applyPermissionResult(status);
                        }
                    })
                    .catch(() => { });
            }
        });

        return () => {
            requestSeqRef.current += 1;
            appStateSub.remove();
        };
    }, [visible, includeAudio, includeGallery, applyPermissionResult]);

    const handleMediaCaptured = useCallback(
        (event: { nativeEvent: MediaCapturedEvent }) => {
            const payload = event.nativeEvent;
            if (!payload?.path) return;
            onSelectMedia({
                path: payload.path,
                name: payload.name || 'capture',
                type: payload.type || 'image/jpeg',
                mediaType: normalizeMediaType(payload.mediaType),
                duration: payload.duration > 0 ? payload.duration : undefined,
            });
        },
        [onSelectMedia]
    );

    const handleGalleryPickerRequested = useCallback(() => {
        onOpenGallery();
    }, [onOpenGallery]);

    const handleCloseRequested = useCallback(() => {
        onClose();
    }, [onClose]);

    const handleCameraError = useCallback((event: { nativeEvent: CameraErrorEvent }) => {
        const { code, message } = event.nativeEvent || {};
        if (code === 'PERMISSION_DENIED') {
            setPermissionState('denied');
            return;
        }
        Alert.alert('Camera Error', message || 'Unable to access camera hardware.', [{ text: 'OK' }]);
    }, []);

    const handleOpenSettings = useCallback(() => {
        cameraPickerService.openAppSettings().catch(() => { });
    }, []);

    const dynamicStyles = useMemo(
        () =>
            StyleSheet.create({
                card: {
                    backgroundColor: isDark ? '#1A1D27' : colors.background,
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.14)' : colors.border,
                    maxWidth: isTablet ? 440 : 360,
                },
                iconHalo: {
                    backgroundColor: isDark ? 'rgba(16, 185, 129, 0.14)' : 'rgba(16, 163, 127, 0.12)',
                },
                title: {
                    color: colors.text,
                },
                description: {
                    color: colors.secondaryText,
                },
                primaryButton: {
                    backgroundColor: colors.primary,
                },
                primaryButtonText: {
                    color: colors.background,
                },
                secondaryButton: {
                    borderColor: colors.border,
                    backgroundColor: isDark ? '#12151E' : colors.card,
                },
                secondaryButtonText: {
                    color: colors.text,
                },
            }),
        [colors, isDark, isTablet]
    );

    return (
        <Modal
            visible={visible}
            animationType="slide"
            presentationStyle="fullScreen"
            statusBarTranslucent
            navigationBarTranslucent
            hardwareAccelerated
            onRequestClose={onClose}>
            <View style={styles.root}>
                {permissionState === 'granted' && (
                    <CameraPickerView
                        style={styles.cameraView}
                        lockedMode={mode}
                        enablePhoto={enablePhoto}
                        enableVideo={enableVideo}
                        enableVideoNote={enableVideoNote}
                        active={visible && permissionState === 'granted'}
                        onMediaCaptured={handleMediaCaptured}
                        onGalleryPickerRequested={handleGalleryPickerRequested}
                        onCloseRequested={handleCloseRequested}
                        onCameraError={handleCameraError}
                    />
                )}

                {permissionState === 'checking' && (
                    <View style={styles.centerOverlay}>
                        <ActivityIndicator size="large" color="#FFFFFF" />
                        <Pressable style={styles.fallbackCloseButton} onPress={onClose}>
                            <Text style={styles.fallbackCloseText}>Cancel</Text>
                        </Pressable>
                    </View>
                )}

                {permissionState === 'denied' && (
                    <View style={styles.centerOverlay}>
                        <View style={[styles.permissionCard, dynamicStyles.card]}>
                            <View style={[styles.iconCircle, dynamicStyles.iconHalo]}>
                                <CameraIcon size={28} color={colors.primary} />
                            </View>
                            <Text style={[styles.cardTitle, dynamicStyles.title]}>
                                Camera Permission Required
                            </Text>
                            <Text style={[styles.cardDescription, dynamicStyles.description]}>
                                Allow camera access in device settings to capture photos and record videos directly into chat.
                            </Text>
                            <View style={styles.buttonRow}>
                                <Pressable
                                    style={[styles.actionButton, dynamicStyles.secondaryButton]}
                                    onPress={onClose}>
                                    <Text style={[styles.actionButtonText, dynamicStyles.secondaryButtonText]}>
                                        Cancel
                                    </Text>
                                </Pressable>
                                <Pressable
                                    style={[styles.actionButton, dynamicStyles.primaryButton]}
                                    onPress={handleOpenSettings}>
                                    <Text style={[styles.actionButtonText, dynamicStyles.primaryButtonText]}>
                                        Open Settings
                                    </Text>
                                </Pressable>
                            </View>
                        </View>
                    </View>
                )}
            </View>
            <FrostedToastOverlay active={visible} />
        </Modal>
    );
};

const styles = StyleSheet.create({
    root: {
        flex: 1,
        backgroundColor: '#000000',
    },
    cameraView: {
        flex: 1,
        width: '100%',
        height: '100%',
    },
    centerOverlay: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 24,
        backgroundColor: '#000000',
    },
    fallbackCloseButton: {
        marginTop: 24,
        paddingHorizontal: 20,
        paddingVertical: 10,
        borderRadius: 20,
        backgroundColor: 'rgba(255, 255, 255, 0.16)',
    },
    fallbackCloseText: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '600',
    },
    permissionCard: {
        width: '100%',
        borderRadius: 18,
        borderWidth: 1,
        padding: 24,
        alignItems: 'center',
    },
    iconCircle: {
        width: 56,
        height: 56,
        borderRadius: 28,
        justifyContent: 'center',
        alignItems: 'center',
        marginBottom: 16,
    },
    cardTitle: {
        fontSize: 18,
        fontWeight: '700',
        textAlign: 'center',
        marginBottom: 8,
    },
    cardDescription: {
        fontSize: 14,
        lineHeight: 20,
        textAlign: 'center',
        marginBottom: 20,
    },
    buttonRow: {
        flexDirection: 'row',
        gap: 12,
        width: '100%',
    },
    actionButton: {
        flex: 1,
        height: 44,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'transparent',
        justifyContent: 'center',
        alignItems: 'center',
    },
    actionButtonText: {
        fontSize: 14,
        fontWeight: '600',
    },
});

export default memo(CameraPickerModal);
