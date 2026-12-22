rootProject.name = "tubestream-morphe-patches"

pluginManagement {
    repositories {
        gradlePluginPortal()
        google()
        mavenCentral()
    }
}

plugins {
    id("software.morphe.patches") version "1.0.0"
}

include(":patches", ":extensions:stremio")

configure<app.morphe.patches.gradle.SettingsExtension> {
    extensions {
        proguardRules(rootProject.projectDir.resolve("extensions/proguard-rules.pro").toString())
    }
}
