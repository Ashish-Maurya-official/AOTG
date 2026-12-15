#include <dlfcn.h>
#include <jni.h>

#ifndef M_PURGE
#define M_PURGE -101
#endif

#ifndef M_PURGE_ALL
#define M_PURGE_ALL -104
#endif

extern "C" JNIEXPORT jboolean JNICALL
Java_com_ashish_technologies_aotg_MemoryModule_nativePurgeAll(
    JNIEnv* /* env */,
    jclass /* clazz */
) {
    using MalloptFn = int (*)(int, int);
    static auto malloptFn = reinterpret_cast<MalloptFn>(dlsym(RTLD_DEFAULT, "mallopt"));
    if (!malloptFn) {
        return JNI_FALSE;
    }

    int rc = malloptFn(M_PURGE_ALL, 0);
    if (rc == 0) {
        rc = malloptFn(M_PURGE, 0);
    }
    return rc != 0 ? JNI_TRUE : JNI_FALSE;
}
