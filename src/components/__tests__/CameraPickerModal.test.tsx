import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

const mockRequestPermissions = jest.fn();
jest.mock('../FrostedNotificationHost', () => ({ FrostedToastOverlay: () => null }));
const mockCheckPermissions = jest.fn();
const mockOpenAppSettings = jest.fn();

jest.mock('../../native/turbo_modules/CameraPicker/CameraPickerViewNativeComponent', () => {
    const ReactLib = require('react');
    return {
        __esModule: true,
        default: (props: Record<string, unknown>) => ReactLib.createElement('CameraPickerView', props),
    };
});

jest.mock('../../services/cameraPickerService', () => ({
    __esModule: true,
    default: {
        requestPermissions: (...args: any[]) => mockRequestPermissions(...args),
        checkPermissions: (...args: any[]) => mockCheckPermissions(...args),
        openAppSettings: (...args: any[]) => mockOpenAppSettings(...args),
        cleanupTempMedia: jest.fn().mockResolvedValue(true),
    },
}));

jest.mock('../../theme/ThemeProvider', () => ({
    useTheme: () => ({
        mode: 'dark',
        colors: {
            primary: '#10A37F',
            background: '#0F1117',
            card: '#1A1D27',
            text: '#FFFFFF',
            secondaryText: '#9E9EA8',
            border: '#2B2F3A',
        },
    }),
}));

jest.mock('../../static/images/SVG/CameraIcon', () => 'CameraIcon');

import CameraPickerModal from '../CameraPickerModal';

async function flushMicrotasks() {
    await Promise.resolve();
    await Promise.resolve();
}

describe('CameraPickerModal', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        mockOpenAppSettings.mockResolvedValue(true);
    });

    test('mounts Fabric CameraPickerView when permissions are granted and emits captured media', async () => {
        mockRequestPermissions.mockResolvedValue({
            camera: true,
            microphone: true,
            photoLibrary: 'granted',
        });

        const onClose = jest.fn();
        const onSelectMedia = jest.fn();
        const onOpenGallery = jest.fn();

        let tree!: ReactTestRenderer.ReactTestRenderer;
        await ReactTestRenderer.act(async () => {
            tree = ReactTestRenderer.create(
                <CameraPickerModal
                    visible
                    options={{ camera: true, video: true, videoNote: true }}
                    onClose={onClose}
                    onSelectMedia={onSelectMedia}
                    onOpenGallery={onOpenGallery}
                />
            );
            await flushMicrotasks();
        });

        expect(mockRequestPermissions).toHaveBeenCalledWith(false, false);
        const nativeView = tree.root.findByType('CameraPickerView' as any);
        expect(nativeView.props.enablePhoto).toBe(true);
        expect(nativeView.props.enableVideo).toBe(true);
        expect(nativeView.props.enableVideoNote).toBe(true);
        expect(nativeView.props.active).toBe(true);

        ReactTestRenderer.act(() => {
            nativeView.props.onMediaCaptured({
                nativeEvent: {
                    path: 'file:///tmp/video_1.mp4',
                    name: 'video_1.mp4',
                    type: 'video/mp4',
                    mediaType: 'videoNote',
                    duration: 4200,
                },
            });
            nativeView.props.onGalleryPickerRequested({});
            nativeView.props.onCloseRequested({});
        });

        expect(onSelectMedia).toHaveBeenCalledWith({
            path: 'file:///tmp/video_1.mp4',
            name: 'video_1.mp4',
            type: 'video/mp4',
            mediaType: 'videoNote',
            duration: 4200,
        });
        expect(onOpenGallery).toHaveBeenCalledTimes(1);
        expect(onClose).toHaveBeenCalledTimes(1);

        await ReactTestRenderer.act(async () => {
            tree.unmount();
        });
    });

    test('renders settings prompt when camera permission is denied', async () => {
        mockRequestPermissions.mockResolvedValue({
            camera: false,
            microphone: false,
            photoLibrary: 'denied',
        });

        const onClose = jest.fn();
        let tree!: ReactTestRenderer.ReactTestRenderer;
        await ReactTestRenderer.act(async () => {
            tree = ReactTestRenderer.create(
                <CameraPickerModal
                    visible
                    mode="photo"
                    onClose={onClose}
                    onSelectMedia={jest.fn()}
                    onOpenGallery={jest.fn()}
                />
            );
            await flushMicrotasks();
        });

        expect(mockRequestPermissions).toHaveBeenCalledWith(false, false);
        expect(tree.root.findAllByType('CameraPickerView' as any)).toHaveLength(0);

        const texts = tree.root.findAllByType('Text' as any).map((t) => t.props.children);
        expect(texts).toContain('Camera Permission Required');

        const openSettingsNode = tree.root.find(
            (n) => typeof n.props.onPress === 'function' && n.findAllByType('Text' as any).some((t) => t.props.children === 'Open Settings')
        );
        ReactTestRenderer.act(() => {
            openSettingsNode.props.onPress();
        });
        expect(mockOpenAppSettings).toHaveBeenCalledTimes(1);

        const cancelNode = tree.root.find(
            (n) => typeof n.props.onPress === 'function' && n.findAllByType('Text' as any).some((t) => t.props.children === 'Cancel')
        );
        ReactTestRenderer.act(() => {
            cancelNode.props.onPress();
        });
        expect(onClose).toHaveBeenCalledTimes(1);

        await ReactTestRenderer.act(async () => {
            tree.unmount();
        });
    });
});
