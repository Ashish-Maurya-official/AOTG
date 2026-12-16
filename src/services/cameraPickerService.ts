import NativeCameraPicker, {
  CameraPermissionsStatus,
  SnapshotFrameResult,
} from '../native/turbo_modules/CameraPicker/NativeCameraPicker';

export type CameraPickerMode = 'photo' | 'video';

export interface CameraModeOptions {
  camera?: boolean;
  video?: boolean;
  videoNote?: boolean;
}

export interface CameraMediaResult {
  path: string;
  name: string;
  type: string;
  mediaType: 'image' | 'video' | 'videoNote';
  duration?: number;
}

export type CameraPermissionsState = CameraPermissionsStatus;
export type { SnapshotFrameResult };

const DEFAULT_DENIED_PERMISSIONS: CameraPermissionsStatus = {
  camera: false,
  microphone: false,
  photoLibrary: 'denied',
};

class CameraPickerServiceImpl {
  public async checkPermissions(): Promise<CameraPermissionsStatus> {
    if (typeof NativeCameraPicker?.checkPermissions !== 'function') {
      return DEFAULT_DENIED_PERMISSIONS;
    }
    try {
      return await NativeCameraPicker.checkPermissions();
    } catch (err) {
      console.warn('[CameraPickerService] checkPermissions failed:', err);
      return DEFAULT_DENIED_PERMISSIONS;
    }
  }

  public async requestPermissions(
    includeAudio = true,
    includeGallery = true,
  ): Promise<CameraPermissionsStatus> {
    if (typeof NativeCameraPicker?.requestPermissions !== 'function') {
      return DEFAULT_DENIED_PERMISSIONS;
    }
    try {
      return await NativeCameraPicker.requestPermissions(
        includeAudio,
        includeGallery,
      );
    } catch (err) {
      console.warn('[CameraPickerService] requestPermissions failed:', err);
      return DEFAULT_DENIED_PERMISSIONS;
    }
  }

  public async cleanupTempMedia(): Promise<boolean> {
    if (typeof NativeCameraPicker?.cleanupTempMedia !== 'function') {
      return false;
    }
    try {
      return await NativeCameraPicker.cleanupTempMedia();
    } catch (err) {
      console.warn('[CameraPickerService] cleanupTempMedia failed:', err);
      return false;
    }
  }

  public async openAppSettings(): Promise<boolean> {
    if (typeof NativeCameraPicker?.openAppSettings !== 'function') {
      return false;
    }
    try {
      return await NativeCameraPicker.openAppSettings();
    } catch (err) {
      console.warn('[CameraPickerService] openAppSettings failed:', err);
      return false;
    }
  }

  public async captureSnapshotFrame(maxDimPx = 640): Promise<SnapshotFrameResult | null> {
    if (typeof NativeCameraPicker?.captureSnapshotFrame !== 'function') {
      return null;
    }
    try {
      return await NativeCameraPicker.captureSnapshotFrame(maxDimPx);
    } catch (err) {
      console.warn('[CameraPickerService] captureSnapshotFrame failed:', err);
      return null;
    }
  }

  public async flipPreviewCamera(): Promise<boolean> {
    if (typeof NativeCameraPicker?.flipPreviewCamera !== 'function') {
      return false;
    }
    try {
      return await NativeCameraPicker.flipPreviewCamera();
    } catch (err) {
      console.warn('[CameraPickerService] flipPreviewCamera failed:', err);
      return false;
    }
  }
}

export default new CameraPickerServiceImpl();
