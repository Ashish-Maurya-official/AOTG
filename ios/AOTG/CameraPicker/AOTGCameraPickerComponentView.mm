#import "AOTGCameraPickerComponentView.h"
#import "AOTG-Swift.h"

#import <react/renderer/components/NativeModulesSpec/ComponentDescriptors.h>
#import <react/renderer/components/NativeModulesSpec/EventEmitters.h>
#import <react/renderer/components/NativeModulesSpec/Props.h>
#import <react/renderer/components/NativeModulesSpec/RCTComponentViewHelpers.h>

using namespace facebook::react;

@interface AOTGCameraPickerComponentView () <
    RCTCameraPickerViewViewProtocol,
    AOTGCameraPickerHostViewDelegate>
@end

@implementation AOTGCameraPickerComponentView {
  AOTGCameraPickerHostView *_hostView;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
  return concreteComponentDescriptorProvider<CameraPickerViewComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
  if (self = [super initWithFrame:frame]) {
    static const auto defaultProps = std::make_shared<const CameraPickerViewProps>();
    _props = defaultProps;
    self.backgroundColor = [UIColor blackColor];

    _hostView = [[AOTGCameraPickerHostView alloc] initWithFrame:self.bounds];
    _hostView.delegate = self;
    self.contentView = _hostView;
  }
  return self;
}

- (void)updateProps:(Props::Shared const &)props oldProps:(Props::Shared const &)oldProps {
  const auto &newViewProps = *std::static_pointer_cast<CameraPickerViewProps const>(props);

  NSString *lockedMode = nil;
  if (!newViewProps.lockedMode.empty()) {
    lockedMode = [NSString stringWithUTF8String:newViewProps.lockedMode.c_str()];
  }

  [_hostView applyPropsUpdateWithLockedMode:lockedMode
                                enablePhoto:newViewProps.enablePhoto
                                enableVideo:newViewProps.enableVideo
                            enableVideoNote:newViewProps.enableVideoNote
                                     active:newViewProps.active];

  [super updateProps:props oldProps:oldProps];
}

- (void)prepareForRecycle {
  [super prepareForRecycle];
  [_hostView prepareForRecycle];
}

#pragma mark - AOTGCameraPickerHostViewDelegate

- (void)cameraPickerDidCaptureMediaWithPath:(NSString *)path
                                       name:(NSString *)name
                                       type:(NSString *)type
                                  mediaType:(NSString *)mediaType
                                   duration:(double)duration {
  if (!_eventEmitter) {
    return;
  }
  auto emitter = std::static_pointer_cast<CameraPickerViewEventEmitter const>(_eventEmitter);
  CameraPickerViewEventEmitter::OnMediaCaptured event = {
    .path = std::string([path UTF8String] ?: ""),
    .name = std::string([name UTF8String] ?: ""),
    .type = std::string([type UTF8String] ?: ""),
    .mediaType = std::string([mediaType UTF8String] ?: ""),
    .duration = duration,
  };
  emitter->onMediaCaptured(event);
}

- (void)cameraPickerDidRequestGalleryPicker {
  if (!_eventEmitter) {
    return;
  }
  auto emitter = std::static_pointer_cast<CameraPickerViewEventEmitter const>(_eventEmitter);
  CameraPickerViewEventEmitter::OnGalleryPickerRequested event = {};
  emitter->onGalleryPickerRequested(event);
}

- (void)cameraPickerDidRequestClose {
  if (!_eventEmitter) {
    return;
  }
  auto emitter = std::static_pointer_cast<CameraPickerViewEventEmitter const>(_eventEmitter);
  CameraPickerViewEventEmitter::OnCloseRequested event = {};
  emitter->onCloseRequested(event);
}

- (void)cameraPickerDidFailWithCode:(NSString *)code message:(NSString *)message {
  if (!_eventEmitter) {
    return;
  }
  auto emitter = std::static_pointer_cast<CameraPickerViewEventEmitter const>(_eventEmitter);
  CameraPickerViewEventEmitter::OnCameraError event = {
    .code = std::string([code UTF8String] ?: ""),
    .message = std::string([message UTF8String] ?: ""),
  };
  emitter->onCameraError(event);
}

@end

Class<RCTComponentViewProtocol> AOTGCameraPickerComponentViewCls(void) {
  return AOTGCameraPickerComponentView.class;
}
