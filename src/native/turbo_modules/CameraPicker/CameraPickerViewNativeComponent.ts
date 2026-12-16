import type {CodegenTypes, ViewProps} from 'react-native';
import {codegenNativeComponent} from 'react-native';

export type MediaCapturedEvent = Readonly<{
  path: string;
  name: string;
  type: string;
  mediaType: string;
  duration: CodegenTypes.Double;
}>;

export type CameraErrorEvent = Readonly<{
  code: string;
  message: string;
}>;

export interface NativeProps extends ViewProps {
  lockedMode?: string;
  enablePhoto?: CodegenTypes.WithDefault<boolean, true>;
  enableVideo?: CodegenTypes.WithDefault<boolean, true>;
  enableVideoNote?: CodegenTypes.WithDefault<boolean, true>;
  previewOnly?: CodegenTypes.WithDefault<boolean, false>;
  active?: CodegenTypes.WithDefault<boolean, true>;
  onMediaCaptured?: CodegenTypes.DirectEventHandler<MediaCapturedEvent>;
  onGalleryPickerRequested?: CodegenTypes.DirectEventHandler<Readonly<{}>>;
  onCloseRequested?: CodegenTypes.DirectEventHandler<Readonly<{}>>;
  onCameraError?: CodegenTypes.DirectEventHandler<CameraErrorEvent>;
}

export default codegenNativeComponent<NativeProps>('CameraPickerView');
