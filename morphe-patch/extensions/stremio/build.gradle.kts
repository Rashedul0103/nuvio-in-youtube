plugins {
    id("com.android.library")
}

android {
    namespace = "app.tubestream.extension.stremio"
    compileSdk = 34

    defaultConfig {
        minSdk = 26 // Android 8.0+ (covers Vivo Android 12 / API 31)
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    compileOnly(libs.morphe.extensions.library)
    // Lightweight host-reuse mode:
    // - Uses Android built-in org.json (no Gson bundled)
    // - Reuses YouTube's own player, CC/Gear overlay buttons, icons & theme colors (no Media3 AARs bundled)
}
