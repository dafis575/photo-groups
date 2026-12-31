import java.util.Properties

plugins { id("com.android.application"); id("org.jetbrains.kotlin.android") }

val keys = Properties().apply { rootProject.file("keystore.properties").takeIf { it.exists() }?.inputStream()?.use { load(it) } }

// Η οθόνη είναι η ίδια με της ιστοσελίδας: αντιγράφεται από το ../../site σε κάθε build.
val web = tasks.register<Sync>("web") {
    into(layout.buildDirectory.dir("web"))
    from("../../site") {
        include("index.html", "*.js", "concepts.json", "vendor/LICENSE-*"); into("site")
        eachFile { if (name == "index.html") filter { l: String -> if ("fonts.googleapis.com" in l) "<link rel=\"stylesheet\" href=\"/extra/droid.css\">" else l } }
    }
    from("../../site/vendor") { include("clip.onnx", "detector.tflite"); into("models") }
}

android {
    namespace = "app.photogroups"
    compileSdk = 35
    defaultConfig {
        applicationId = "app.photogroups"; minSdk = 28; targetSdk = 34; versionCode = 1; versionName = "1.0"
        ndk { abiFilters += (project.findProperty("abis") as String? ?: "arm64-v8a,armeabi-v7a").split(",") }
    }
    signingConfigs { if (keys.isNotEmpty()) create("own") {
        storeFile = rootProject.file(keys.getProperty("file")); storePassword = keys.getProperty("password"); keyAlias = keys.getProperty("alias"); keyPassword = keys.getProperty("password")
    } }
    buildTypes { release { signingConfig = signingConfigs.findByName("own") } }
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
    androidResources { noCompress += listOf("onnx", "tflite") }
    packaging { jniLibs.useLegacyPackaging = true }   // μικρότερο APK για κατέβασμα
    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("web"))
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.9.3")
    implementation("com.google.mediapipe:tasks-vision:0.10.29")
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.22.0")
}

tasks.named("preBuild") { dependsOn(web) }
