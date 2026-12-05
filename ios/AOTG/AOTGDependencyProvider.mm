#import "AOTGDependencyProvider.h"
#import <ReactAppDependencyProvider/RCTAppDependencyProvider.h>
#import "CameraPicker/AOTGCameraPickerComponentView.h"
#import "CameraPicker/AOTGCameraPickerTurboModule.h"

@implementation AOTGDependencyProvider {
  RCTAppDependencyProvider *_generated;
}

- (instancetype)init {
  if (self = [super init]) {
    _generated = [[RCTAppDependencyProvider alloc] init];
  }
  return self;
}

- (NSArray<NSString *> *)URLRequestHandlerClassNames {
  return [_generated URLRequestHandlerClassNames];
}

- (NSArray<NSString *> *)imageDataDecoderClassNames {
  return [_generated imageDataDecoderClassNames];
}

- (NSArray<NSString *> *)imageURLLoaderClassNames {
  return [_generated imageURLLoaderClassNames];
}

- (NSArray<NSString *> *)unstableModulesRequiringMainQueueSetup {
  return [_generated unstableModulesRequiringMainQueueSetup];
}

- (NSDictionary<NSString *, id<RCTModuleProvider>> *)moduleProviders {
  NSMutableDictionary *providers = [[_generated moduleProviders] mutableCopy];
  if (!providers) {
    providers = [NSMutableDictionary dictionary];
  }
  providers[@"CameraPicker"] = (id<RCTModuleProvider>)[[AOTGCameraPickerTurboModule alloc] init];
  return [providers copy];
}

- (NSDictionary<NSString *, Class<RCTComponentViewProtocol>> *)thirdPartyFabricComponents {
  NSMutableDictionary *components = [[_generated thirdPartyFabricComponents] mutableCopy];
  if (!components) {
    components = [NSMutableDictionary dictionary];
  }
  components[@"CameraPickerView"] = [AOTGCameraPickerComponentView class];
  return [components copy];
}

@end
