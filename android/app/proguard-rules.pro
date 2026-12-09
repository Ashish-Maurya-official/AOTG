# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified
# in /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by changing the proguardFiles
# directive in build.gradle.
#
# For more details, see
#   http://developer.android.com/guide/developing/tools/proguard.html

# Add any project specific keep options here:

# LiteRT-LM Offline AI (JNI bridges, callbacks, Tool/ToolParam annotations)
-keep class com.google.ai.edge.litertlm.** { *; }

# ONNX Runtime & Sherpa-ONNX (JNI bridges and native audio callback receiver)
-keep class ai.onnxruntime.** { *; }
-keep class com.k2fsa.sherpa.onnx.** { *; }
-keep class com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAudioNativeBridge { *; }
-keep class com.ashish.technologies.aotg.turbo_modules.liveaudio.LiveAudioNativeBridge$CallbackReceiver { *; }

# AOTG React Native TurboModules, specs, ViewManagers, and KeyEvent
-keep class com.ashish.technologies.aotg.Native*Spec { *; }
-keep class com.ashish.technologies.aotg.MemoryModule { *; }
-keep class com.ashish.technologies.aotg.turbo_modules.** { *; }
-keep class com.facebook.react.viewmanagers.** { *; }
-keep class com.github.kevinejohn.keyevent.** { *; }

# Document Processing (Apache POI, XmlBeans, PDFBox, Commons Compress)
-keep class org.apache.poi.** { *; }
-keep class org.apache.xmlbeans.** { *; }
-keep class org.openxmlformats.schemas.** { *; }
-keep class com.microsoft.schemas.** { *; }
-keep class schemaorg_apache_xmlbeans.** { *; }
-keep class org.apache.commons.compress.archivers.** { *; }
-keep interface org.apache.poi.extractor.ExtractorProvider { *; }
-keep class * implements org.apache.poi.extractor.ExtractorProvider { *; }
-keep class * implements org.apache.poi.ss.usermodel.WorkbookProvider { *; }
-keep class * implements org.apache.poi.sl.usermodel.SlideShowProvider { *; }

-dontwarn org.apache.poi.**
-dontwarn org.apache.xmlbeans.**
-dontwarn org.openxmlformats.schemas.**
-dontwarn com.microsoft.schemas.**
-dontwarn org.etsi.**
-dontwarn org.w3.**
-dontwarn org.graphbuilder.**
-dontwarn com.graphbuilder.**
-dontwarn org.apache.logging.log4j.**
-dontwarn org.apache.batik.**
-dontwarn net.sf.saxon.**
-dontwarn java.awt.**
-dontwarn javax.naming.**
-dontwarn java.lang.management.**
-dontwarn org.slf4j.**
-dontwarn com.gemalto.jp2.JP2Decoder
-dontwarn org.tukaani.xz.**
