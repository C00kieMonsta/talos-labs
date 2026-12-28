#import <Foundation/Foundation.h>
#import <ServiceManagement/ServiceManagement.h>

int talos_legacy_login_permission(const char *path) {
    @autoreleasepool {
        NSURL *url = [NSURL fileURLWithFileSystemRepresentation:path
                                                    isDirectory:NO
                                                  relativeToURL:nil];
        switch ([SMAppService statusForLegacyURL:url]) {
            case SMAppServiceStatusEnabled:
                return 1;
            case SMAppServiceStatusRequiresApproval:
                return 2;
            case SMAppServiceStatusNotRegistered:
                return 3;
            case SMAppServiceStatusNotFound:
                return 0;
        }
        return 0;
    }
}
