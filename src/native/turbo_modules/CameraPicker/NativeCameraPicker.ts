import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface CameraPermissionsStatus {
  camera: boolean;
  microphone: boolean;
  photoLibrary: string;
}

export interface SnapshotFrameResult {
  path: string;
  width: number;
  height: number;
}

export interface Spec extends TurboModule {
  checkPermissions(): Promise<CameraPermissionsStatus>;
  requestPermissions(
    includeAudio: boolean,
    includeGallery: boolean,
  ): Promise<CameraPermissionsStatus>;
  cleanupTempMedia(): Promise<boolean>;
  openAppSettings(): Promise<boolean>;
  captureSnapshotFrame(maxDimPx: number): Promise<SnapshotFrameResult | null>;
  flipPreviewCamera(): Promise<boolean>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('CameraPicker');
