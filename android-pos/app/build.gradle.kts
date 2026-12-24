import java.io.File
import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun extractEnvKey(text: String, key: String): String {
    val prefix = "$key="
    for (rawLine in text.lineSequence()) {
        val line = rawLine.trim()
        if (line.isEmpty() || line.startsWith("#")) continue
        if (line.startsWith(prefix)) {
            return line.substringAfter(prefix).trim().trim('"', '\'')
        }
    }
    return ""
}

fun resolveConfigSecret(key: String): String {
    val directEnv = System.getenv(key)?.trim().orEmpty()
    if (directEnv.isNotEmpty()) return directEnv

    val ciEnvLocal = System.getenv("ENV_LOCAL")?.trim().orEmpty()
    if (ciEnvLocal.isNotEmpty()) {
        val fromCi = extractEnvKey(ciEnvLocal, key)
        if (fromCi.isNotEmpty()) return fromCi
    }

    val localEnvFile = rootProject.file("../.env.local")
    if (localEnvFile.exists()) {
        val fromFile = extractEnvKey(localEnvFile.readText(Charsets.UTF_8), key)
        if (fromFile.isNotEmpty()) return fromFile
    }
    return ""
}

val mongoUriRaw = resolveConfigSecret("MONGODB_URI").takeIf { it.startsWith("mongodb") }.orEmpty()
val defaultMongoUriB64 = Base64.getEncoder().encodeToString(mongoUriRaw.toByteArray(Charsets.UTF_8))

// Persistent Release Signing Keystore (keeps OTA updates working seamlessly across local + GitHub CI builds)
val keystoreB64 = resolveConfigSecret("ANDROID_KEYSTORE_B64")
val keystorePasswordVal = resolveConfigSecret("ANDROID_KEYSTORE_PASSWORD").ifBlank { "android" }
val keyAliasVal = resolveConfigSecret("ANDROID_KEY_ALIAS").ifBlank { "androiddebugkey" }
val keyPasswordVal = resolveConfigSecret("ANDROID_KEY_PASSWORD").ifBlank { keystorePasswordVal }

val decodedReleaseKeystore: File? = if (keystoreB64.isNotBlank()) {
    val outFile = layout.buildDirectory.file("signing/release-keystore.jks").get().asFile
    outFile.parentFile.mkdirs()
    outFile.writeBytes(Base64.getMimeDecoder().decode(keystoreB64))
    outFile
} else {
    null
}

android {
    namespace = "com.gpower.pos"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.gpower.pos"
        minSdk = 28
        targetSdk = 35
        versionCode = 19
        versionName = "1.11.0"

        buildConfigField("String", "GITHUB_REPO", "\"mynameisishmeal/Gpower-new\"")
        buildConfigField("String", "DEFAULT_PRINTER_MAC", "\"66:11:22:33:44:55\"")
        buildConfigField("String", "DEFAULT_PRINTER_NAME", "\"BluetoothPrint\"")
        buildConfigField("String", "DEFAULT_MONGO_URI_B64", "\"$defaultMongoUriB64\"")

        ndk {
            // Target real ARM Android POS & phone hardware (excludes x86/x86_64 emulator binaries)
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    signingConfigs {
        if (decodedReleaseKeystore != null) {
            create("release") {
                storeFile = decodedReleaseKeystore
                storePassword = keystorePasswordVal
                keyAlias = keyAliasVal
                keyPassword = keyPasswordVal
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            signingConfig = if (decodedReleaseKeystore != null) {
                signingConfigs.getByName("release")
            } else {
                signingConfigs.getByName("debug")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

dependencies {
    val composeBom = platform("androidx.compose:compose-bom:2026.12.00")
    implementation(composeBom)
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.8.7")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.10.2")

    // HTTP client for LAN / Cloudflare / VPS / Vercel failover & DoH SRV lookup
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // Direct standalone MongoDB Wire Protocol (pure-Java BSON — zero javax.naming/JMX Android crashes)
    implementation("org.mongodb:bson:5.2.1")

    // Pure-Java bcrypt supporting $2a$/$2b$/$2y$ hashes (identical to Node bcryptjs for direct & offline login)
    implementation("at.favre.lib:bcrypt:0.10.2")

    // CameraX + On-device ML Kit Barcode Scanning (100% offline)
    implementation("androidx.camera:camera-core:1.6.2")
    implementation("androidx.camera:camera-camera2:1.6.2")
    implementation("androidx.camera:camera-lifecycle:1.6.2")
    implementation("androidx.camera:camera-view:1.6.2")
    implementation("com.google.mlkit:barcode-scanning:17.3.0")

    // ZXing core for EAN-13 / CODE-128 barcode image generation
    implementation("com.google.zxing:core:3.5.4")

    // JVM unit & live MongoDB wire-protocol tests
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303")
}
