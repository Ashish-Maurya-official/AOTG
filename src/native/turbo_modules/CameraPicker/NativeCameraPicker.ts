import type {TurboModule} from 'react-native';
import {TurboModuleRegistry} from 'react-native';

export interface CameraPermissionsStatus {
  camera: boolean;
  microphone: boolean;
  photoLibrary: string;
}

export interface Spec extends TurboModule {
  checkPermissions(): Promise<CameraPermissionsStatus>;
  requestPermissions(
    includeAudio: boolean,
    includeGallery: boolean,
  ): Promise<CameraPermissionsStatus>;
  cleanupTempMedia(): Promise<boolean>;
  openAppSettings(): Promise<boolean>;
}

export default TurboModuleRegistry.getEnforcing<Spec>('CameraPicker');
