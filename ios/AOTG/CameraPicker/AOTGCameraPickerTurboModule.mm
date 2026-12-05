#import "AOTGCameraPickerTurboModule.h"
#import "AOTG-Swift.h"

#import <NativeModulesSpec/NativeModulesSpec.h>

@interface AOTGCameraPickerTurboModule () <NativeCameraPickerSpec>
@end

@implementation AOTGCameraPickerTurboModule

RCT_EXPORT_MODULE(CameraPicker)

+ (BOOL)requiresMainQueueSetup {
  return YES;
}

RCT_EXPORT_METHOD(
    checkPermissions:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject) {
  resolve([AOTGCameraPickerPermissions checkPermissions]);
}

RCT_EXPORT_METHOD(
    requestPermissions:(BOOL)includeAudio
        includeGallery:(BOOL)includeGallery
               resolve:(RCTPromiseResolveBlock)resolve
                reject:(RCTPromiseRejectBlock)reject) {
  [AOTGCameraPickerPermissions requestPermissionsWithIncludeAudio:includeAudio
                                                   includeGallery:includeGallery
                                                       completion:^(NSDictionary<NSString *, id> *status) {
    resolve(status);
  }];
}

RCT_EXPORT_METHOD(
    cleanupTempMedia:(RCTPromiseResolveBlock)resolve
              reject:(RCTPromiseRejectBlock)reject) {
  dispatch_async(dispatch_get_global_queue(DISPATCH_QUEUE_PRIORITY_DEFAULT, 0), ^{
    BOOL ok = [AOTGCameraPickerPermissions cleanupTempMedia];
    resolve(@(ok));
  });
}

RCT_EXPORT_METHOD(
    openAppSettings:(RCTPromiseResolveBlock)resolve
             reject:(RCTPromiseRejectBlock)reject) {
  [AOTGCameraPickerPermissions openAppSettingsWithCompletion:^(BOOL success) {
    resolve(@(success));
  }];
}

- (std::shared_ptr<facebook::react::TurboModule>)getTurboModule:
    (const facebook::react::ObjCTurboModule::InitParams &)params {
  return std::make_shared<facebook::react::NativeCameraPickerSpecJSI>(params);
}

@end
