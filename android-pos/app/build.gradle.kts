import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
}

fun resolveMongoUriForBuild(): String {
    val directEnv = System.getenv("MONGODB_URI")?.trim().orEmpty()
    if (directEnv.startsWith("mongodb")) return directEnv

    fun extractFromEnvText(text: String): String {
        for (rawLine in text.lineSequence()) {
            val line = rawLine.trim()
            if (line.isEmpty() || line.startsWith("#")) continue
            if (line.startsWith("MONGODB_URI=")) {
                val value = line.substringAfter("MONGODB_URI=").trim().trim('"', '\'')
                if (value.startsWith("mongodb")) return value
            }
        }
        return ""
    }

    val ciEnvLocal = System.getenv("ENV_LOCAL")?.trim().orEmpty()
    if (ciEnvLocal.isNotEmpty()) {
        val fromCi = extractFromEnvText(ciEnvLocal)
        if (fromCi.isNotEmpty()) return fromCi
    }

    val localEnvFile = rootProject.file("../.env.local")
    if (localEnvFile.exists()) {
        val fromFile = extractFromEnvText(localEnvFile.readText(Charsets.UTF_8))
        if (fromFile.isNotEmpty()) return fromFile
    }

    return ""
}

val defaultMongoUriB64 = Base64.getEncoder().encodeToString(
    resolveMongoUriForBuild().toByteArray(Charsets.UTF_8)
)

android {
    namespace = "com.gpower.pos"
    compileSdk = 37

    defaultConfig {
        applicationId = "com.gpower.pos"
        minSdk = 28
        targetSdk = 35
        versionCode = 5
        versionName = "1.2.0"

        buildConfigField("String", "GITHUB_REPO", "\"mynameisishmeal/Gpower-new\"")
        buildConfigField("String", "DEFAULT_PRINTER_MAC", "\"66:11:22:33:44:55\"")
        buildConfigField("String", "DEFAULT_PRINTER_NAME", "\"BluetoothPrint\"")
        buildConfigField("String", "DEFAULT_MONGO_URI_B64", "\"$defaultMongoUriB64\"")

        ndk {
            // Target real ARM Android POS & phone hardware (excludes x86/x86_64 emulator binaries)
            abiFilters += listOf("arm64-v8a", "armeabi-v7a")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            // Use debug signing fallback locally if release keystore env vars are not set
            signingConfig = signingConfigs.getByName("debug")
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
