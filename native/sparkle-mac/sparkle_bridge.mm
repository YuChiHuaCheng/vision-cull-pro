#include <node_api.h>
#import <Cocoa/Cocoa.h>
#import <Sparkle/Sparkle.h>
#include <string>

struct SparkleEventPayload {
    std::string type;
    std::string version;
    std::string message;
};

static napi_threadsafe_function g_tsfn = nullptr;

static void call_js_event(napi_env env, napi_value js_cb, void* /*context*/, void* data) {
    SparkleEventPayload* payload = static_cast<SparkleEventPayload*>(data);
    if (!payload) return;
    if (env != nullptr && js_cb != nullptr) {
        napi_value obj = nullptr;
        napi_create_object(env, &obj);

        napi_value v_type = nullptr;
        napi_create_string_utf8(env, payload->type.c_str(), payload->type.size(), &v_type);
        napi_set_named_property(env, obj, "type", v_type);

        if (!payload->version.empty()) {
            napi_value v_ver = nullptr;
            napi_create_string_utf8(env, payload->version.c_str(), payload->version.size(), &v_ver);
            napi_set_named_property(env, obj, "version", v_ver);
        }
        if (!payload->message.empty()) {
            napi_value v_msg = nullptr;
            napi_create_string_utf8(env, payload->message.c_str(), payload->message.size(), &v_msg);
            napi_set_named_property(env, obj, "message", v_msg);
        }

        napi_value global = nullptr;
        napi_get_global(env, &global);
        napi_call_function(env, global, js_cb, 1, &obj, nullptr);
    }
    delete payload;
}

static void emit_js_event(const char* type, NSString* version, NSString* message) {
    if (!g_tsfn) return;
    auto* payload = new SparkleEventPayload();
    payload->type = type ? type : "unknown";
    if (version && version.length > 0) payload->version = [version UTF8String];
    if (message && message.length > 0) payload->message = [message UTF8String];
    napi_status st = napi_call_threadsafe_function(g_tsfn, payload, napi_tsfn_nonblocking);
    if (st != napi_ok) {
        delete payload;
    }
}

@interface LumiSparkleDelegate : NSObject <SPUUpdaterDelegate>
@property (nonatomic, copy, nullable) NSString* customFeedURL;
@end

@implementation LumiSparkleDelegate

- (nullable NSString*)feedURLStringForUpdater:(SPUUpdater*)updater {
    (void)updater;
    if (self.customFeedURL && self.customFeedURL.length > 0) {
        return self.customFeedURL;
    }
    return nil;
}

- (void)updater:(SPUUpdater*)updater didFindValidUpdate:(SUAppcastItem*)item {
    (void)updater;
    NSString* ver = item.displayVersionString ?: item.versionString ?: @"";
    emit_js_event("available", ver, nil);
}

- (void)updaterDidNotFindUpdate:(SPUUpdater*)updater error:(NSError*)error {
    (void)updater;
    (void)error;
    emit_js_event("up-to-date", nil, nil);
}

- (void)updater:(SPUUpdater*)updater
    didFinishUpdateCycleForUpdateCheck:(SPUUpdateCheck)updateCheck
                                 error:(nullable NSError*)error {
    (void)updater;
    (void)updateCheck;
    if (error != nil) {
        // Ignore expected non-error terminations (no update available / user canceled).
        if ([error.domain isEqualToString:SUSparkleErrorDomain] &&
            (error.code == SUNoUpdateError || error.code == SUInstallationCanceledError)) {
            emit_js_event("cycle-finished", nil, nil);
            return;
        }
        emit_js_event("error", nil, error.localizedDescription ?: @"Sparkle 更新检查失败");
        return;
    }
    emit_js_event("cycle-finished", nil, nil);
}

@end

static SPUStandardUpdaterController* g_controller = nil;
static LumiSparkleDelegate* g_delegate = nil;

static napi_value InitSparkle(napi_env env, napi_callback_info info) {
    size_t argc = 2;
    napi_value args[2] = { nullptr, nullptr };
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    NSString* feedURL = nil;
    if (argc >= 1 && args[0] != nullptr) {
        napi_valuetype t = napi_undefined;
        napi_typeof(env, args[0], &t);
        if (t == napi_string) {
            size_t len = 0;
            napi_get_value_string_utf8(env, args[0], nullptr, 0, &len);
            if (len > 0) {
                std::string buf(len + 1, '\0');
                napi_get_value_string_utf8(env, args[0], &buf[0], len + 1, &len);
                feedURL = [NSString stringWithUTF8String:buf.c_str()];
            }
        }
    }

    if (argc >= 2 && args[1] != nullptr) {
        napi_valuetype cbType = napi_undefined;
        napi_typeof(env, args[1], &cbType);
        if (cbType == napi_function) {
            if (g_tsfn) {
                napi_release_threadsafe_function(g_tsfn, napi_tsfn_abort);
                g_tsfn = nullptr;
            }
            napi_value name = nullptr;
            napi_create_string_utf8(env, "sparkle_event", NAPI_AUTO_LENGTH, &name);
            napi_create_threadsafe_function(
                env,
                args[1],
                nullptr,
                name,
                0,
                1,
                nullptr,
                nullptr,
                nullptr,
                call_js_event,
                &g_tsfn
            );
            // Unref so the TSFN never keeps the Electron main process alive during Sparkle restart.
            napi_unref_threadsafe_function(env, g_tsfn);
        }
    }

    napi_value result = nullptr;
    napi_create_object(env, &result);

    @autoreleasepool {
        if (!g_delegate) {
            g_delegate = [[LumiSparkleDelegate alloc] init];
        }
        if (feedURL && feedURL.length > 0) {
            g_delegate.customFeedURL = feedURL;
        }
        if (!g_controller) {
            g_controller = [[SPUStandardUpdaterController alloc]
                initWithStartingUpdater:NO
                        updaterDelegate:g_delegate
                     userDriverDelegate:nil];
        }

        NSError* startError = nil;
        BOOL started = [g_controller.updater startUpdater:&startError];

        napi_value v_ok = nullptr;
        napi_get_boolean(env, started ? true : false, &v_ok);
        napi_set_named_property(env, result, "ok", v_ok);

        if (!started && startError) {
            const char* errStr = [startError.localizedDescription UTF8String] ?: "Sparkle failed to start";
            napi_value v_err = nullptr;
            napi_create_string_utf8(env, errStr, NAPI_AUTO_LENGTH, &v_err);
            napi_set_named_property(env, result, "error", v_err);
        }
    }

    return result;
}

static napi_value CheckForUpdates(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1] = { nullptr };
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    bool manual = true;
    if (argc >= 1 && args[0] != nullptr) {
        napi_valuetype t = napi_undefined;
        napi_typeof(env, args[0], &t);
        if (t == napi_boolean) {
            napi_get_value_bool(env, args[0], &manual);
        }
    }

    bool triggered = false;
    @autoreleasepool {
        if (g_controller && g_controller.updater) {
            if (manual) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [NSApp activateIgnoringOtherApps:YES];
                    [g_controller checkForUpdates:nil];
                });
                triggered = true;
            } else if (g_controller.updater.canCheckForUpdates) {
                dispatch_async(dispatch_get_main_queue(), ^{
                    [g_controller.updater checkForUpdatesInBackground];
                });
                triggered = true;
            }
        }
    }

    napi_value ret = nullptr;
    napi_get_boolean(env, triggered, &ret);
    return ret;
}

static napi_value SetAutomaticChecks(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value args[1] = { nullptr };
    napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

    bool enabled = true;
    if (argc >= 1 && args[0] != nullptr) {
        napi_get_value_bool(env, args[0], &enabled);
    }

    @autoreleasepool {
        if (g_controller && g_controller.updater) {
            g_controller.updater.automaticallyChecksForUpdates = enabled ? YES : NO;
        }
    }

    napi_value ret = nullptr;
    napi_get_boolean(env, true, &ret);
    return ret;
}

static napi_value GetInfo(napi_env env, napi_callback_info /*info*/) {
    napi_value obj = nullptr;
    napi_create_object(env, &obj);

    @autoreleasepool {
        NSBundle* mainBundle = [NSBundle mainBundle];
        NSString* feed = g_delegate.customFeedURL
            ?: [mainBundle objectForInfoDictionaryKey:@"SUFeedURL"]
            ?: @"";
        NSString* pubKey = [mainBundle objectForInfoDictionaryKey:@"SUPublicEDKey"] ?: @"";
        bool ready = (g_controller != nil && g_controller.updater != nil);
        bool canCheck = ready && g_controller.updater.canCheckForUpdates;

        napi_value v_ready = nullptr, v_can = nullptr, v_feed = nullptr, v_pub = nullptr;
        napi_get_boolean(env, ready, &v_ready);
        napi_get_boolean(env, canCheck, &v_can);
        napi_create_string_utf8(env, [feed UTF8String] ?: "", NAPI_AUTO_LENGTH, &v_feed);
        napi_create_string_utf8(env, [pubKey UTF8String] ?: "", NAPI_AUTO_LENGTH, &v_pub);

        napi_set_named_property(env, obj, "ready", v_ready);
        napi_set_named_property(env, obj, "canCheckForUpdates", v_can);
        napi_set_named_property(env, obj, "feedURL", v_feed);
        napi_set_named_property(env, obj, "hasPublicKey", v_pub);
    }

    return obj;
}

static napi_value InitModule(napi_env env, napi_value exports) {
    napi_property_descriptor props[] = {
        { "init", nullptr, InitSparkle, nullptr, nullptr, nullptr, napi_default, nullptr },
        { "checkForUpdates", nullptr, CheckForUpdates, nullptr, nullptr, nullptr, napi_default, nullptr },
        { "setAutomaticChecks", nullptr, SetAutomaticChecks, nullptr, nullptr, nullptr, napi_default, nullptr },
        { "getInfo", nullptr, GetInfo, nullptr, nullptr, nullptr, napi_default, nullptr },
    };
    napi_define_properties(env, exports, sizeof(props) / sizeof(props[0]), props);
    return exports;
}

NAPI_MODULE(NODE_GYP_MODULE_NAME, InitModule)
