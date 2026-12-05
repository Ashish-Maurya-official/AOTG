const mockCheckPermissions = jest.fn();
const mockRequestPermissions = jest.fn();
const mockCleanupTempMedia = jest.fn();
const mockOpenAppSettings = jest.fn();

jest.mock('../../native/turbo_modules/CameraPicker/NativeCameraPicker', () => ({
    __esModule: true,
    default: {
        checkPermissions: (...args: any[]) => mockCheckPermissions(...args),
        requestPermissions: (...args: any[]) => mockRequestPermissions(...args),
        cleanupTempMedia: (...args: any[]) => mockCleanupTempMedia(...args),
        openAppSettings: (...args: any[]) => mockOpenAppSettings(...args),
    },
}));

import cameraPickerService from '../cameraPickerService';

describe('cameraPickerService', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    test('forwards checkPermissions and requestPermissions to NativeCameraPicker', async () => {
        mockCheckPermissions.mockResolvedValue({
            camera: true,
            microphone: false,
            photoLibrary: 'limited',
        });
        mockRequestPermissions.mockResolvedValue({
            camera: true,
            microphone: true,
            photoLibrary: 'granted',
        });

        await expect(cameraPickerService.checkPermissions()).resolves.toEqual({
            camera: true,
            microphone: false,
            photoLibrary: 'limited',
        });

        await expect(cameraPickerService.requestPermissions(true, false)).resolves.toEqual({
            camera: true,
            microphone: true,
            photoLibrary: 'granted',
        });
        expect(mockRequestPermissions).toHaveBeenCalledWith(true, false);
    });

    test('forwards cleanupTempMedia and openAppSettings and returns booleans', async () => {
        mockCleanupTempMedia.mockResolvedValue(true);
        mockOpenAppSettings.mockResolvedValue(true);

        await expect(cameraPickerService.cleanupTempMedia()).resolves.toBe(true);
        await expect(cameraPickerService.openAppSettings()).resolves.toBe(true);
    });

    test('returns safe denied/false defaults when native calls reject', async () => {
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
        mockCheckPermissions.mockRejectedValue(new Error('bridge unavailable'));
        mockRequestPermissions.mockRejectedValue(new Error('denied'));
        mockCleanupTempMedia.mockRejectedValue(new Error('io error'));
        mockOpenAppSettings.mockRejectedValue(new Error('settings unavailable'));

        await expect(cameraPickerService.checkPermissions()).resolves.toEqual({
            camera: false,
            microphone: false,
            photoLibrary: 'denied',
        });
        await expect(cameraPickerService.requestPermissions()).resolves.toEqual({
            camera: false,
            microphone: false,
            photoLibrary: 'denied',
        });
        await expect(cameraPickerService.cleanupTempMedia()).resolves.toBe(false);
        await expect(cameraPickerService.openAppSettings()).resolves.toBe(false);

        warnSpy.mockRestore();
    });
});
