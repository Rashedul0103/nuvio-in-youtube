import JSZip from 'jszip';
import type { PatchConfig } from '../types/stremio';
import { buildAndroidExtensionSources } from './androidExtensionSources';

export interface GeneratedRepoFile {
  path: string;
  language: string;
  summary: string;
  content: string;
}

function toPackagePath(group: string): string {
  const sanitized = group
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
  return (sanitized || 'app.tubestream').replace(/\./g, '/');
}

function sanitizeGroup(group: string): string {
  const sanitized = group
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.]/g, '')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
  return sanitized || 'app.tubestream';
}

export function generateMorpheRepoFiles(config: PatchConfig): GeneratedRepoFile[] {
  const pkg = sanitizeGroup(config.patchGroup);
  const pkgPath = toPackagePath(pkg);
  const owner = config.repoOwner.trim() || 'your-username';
  const repo = config.repoName.trim() || 'tubestream-morphe-patches';
  const author = config.authorName.trim() || 'TubeStream';
  const timeoutMs = Math.max(4, Math.min(30, config.requestTimeoutSec)) * 1000;
  const ytVersion = config.youtubeTargetVersion.trim() || '20.14.43';

  const placementLabel =
    config.placement === 'top-bar'
      ? 'Top Action Bar Icon (Lowest conflict with official Morphe patches)'
      : config.placement === 'you-menu'
      ? 'You Tab / Settings Entry (Zero navigation bar modification)'
      : 'Optional Bottom Navigation Slot (Appended after official Hide/Reorder patches)';

  const placementKotlinHook =
    config.placement === 'top-bar'
      ? `// Strategy: TOP-BAR (Lowest clash with official Morphe NavigationBar patches)
        // Appends a single menu item beside Search in YouTube's top toolbar without touching bottom tab indices.
        TopBarMenuFingerprint.method.addInstruction(
            0,
            "invoke-static {p0}, L${pkgPath}/extension/stremio/StremioExtension;->attachTopBarEntry(Ljava/lang/Object;)V"
        )`
      : config.placement === 'you-menu'
      ? `// Strategy: YOU-MENU (Safest fallback — zero modification to top or bottom bars)
        YouMenuEntryFingerprint.method.addInstruction(
            0,
            "invoke-static {p0}, L${pkgPath}/extension/stremio/StremioExtension;->attachYouMenuEntry(Landroid/content/Context;)V"
        )`
      : `// Strategy: BOTTOM-SLOT (Higher clash risk — verify after updating official Hide/Reorder nav bar patches)
        PivotBarAttachFingerprint.method.addInstruction(
            0,
            "invoke-static {p0}, L${pkgPath}/extension/stremio/StremioExtension;->attachPivotTabSafely(Landroid/view/ViewGroup;)V"
        )`;

  const fingerprintBlock =
    config.placement === 'top-bar'
      ? `internal val TopBarMenuFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/Menu;")
    strings("menu_search", "menu_cast")
}`
      : config.placement === 'you-menu'
      ? `internal val YouMenuEntryFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/content/Context;")
    strings("library_tab", "history_setting")
}`
      : `internal val PivotBarAttachFingerprint = fingerprint {
    returns("V")
    parameters("Landroid/view/ViewGroup;")
    strings("pivot_bar", "tab_home")
}`;

  const manifestSnippet = `        document("AndroidManifest.xml").use { document ->
            val appNode = document.getElementsByTagName("application").item(0)
                ?: return@use
            val doc = appNode.ownerDocument

            // Optional cleartext HTTP toggle for local/debrid HTTP relays
            if (${config.allowCleartextHttp ? 'true' : 'false'}) {
                val attr = doc.createAttribute("android:usesCleartextTraffic")
                attr.value = "true"
                appNode.attributes.setNamedItem(attr)
            }

            fun addActivity(className: String, configChanges: String, theme: String) {
                val exists = (0 until appNode.childNodes.length).any { idx ->
                    val node = appNode.childNodes.item(idx)
                    node.attributes?.getNamedItem("android:name")?.nodeValue == className
                }
                if (exists) return

                val activity = doc.createElement("activity")
                activity.setAttribute("android:name", className)
                activity.setAttribute("android:exported", "false")
                activity.setAttribute("android:configChanges", configChanges)
                activity.setAttribute("android:theme", theme)
                appNode.appendChild(activity)
            }

            addActivity(
                "${pkg}.extension.stremio.StremioActivity",
                "orientation|screenSize|keyboardHidden|uiMode",
                "@android:style/Theme.DeviceDefault.NoActionBar"
            )
            addActivity(
                "${pkg}.extension.stremio.YouTubeStyledPlayerActivity",
                "orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden",
                "@android:style/Theme.Black.NoTitleBar.Fullscreen"
            )
        }`;

  const extensionFiles: GeneratedRepoFile[] = buildAndroidExtensionSources(
    pkg,
    pkgPath,
    config,
    timeoutMs
  ).map((f) => ({
    path: f.relativePath,
    language: f.language,
    summary: f.summary,
    content: f.content,
  }));

  return [
    {
      path: 'settings.gradle.kts',
      language: 'kotlin',
      summary: 'Gradle root settings using software.morphe.patches directly from the Gradle Plugin Portal (no token required).',
      content: `rootProject.name = "${repo}"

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
`,
    },
    {
      path: 'gradle/libs.versions.toml',
      language: 'toml',
      summary: 'Maven Central version catalog matching MorpheApp/morphe-patches-template.',
      content: `[versions]
morphe-patcher = "1.3.2"
morphe-patches-library = "2.4.0"
kotlin = "2.1.20"
gson = "2.11.0"
media3 = "1.5.1"
animalsniffer = "1.7.1"

[libraries]
morphe-patcher = { module = "io.github.morpheapp:morphe-patcher", version.ref = "morphe-patcher" }
morphe-patches-library = { module = "io.github.morpheapp:morphe-patches-library", version.ref = "morphe-patches-library" }
morphe-extensions-library = { module = "io.github.morpheapp:morphe-extensions-library", version.ref = "morphe-patches-library" }
gson = { module = "com.google.code.gson:gson", version.ref = "gson" }
media3-exoplayer = { module = "androidx.media3:media3-exoplayer", version.ref = "media3" }
media3-exoplayer-hls = { module = "androidx.media3:media3-exoplayer-hls", version.ref = "media3" }
media3-ui = { module = "androidx.media3:media3-ui", version.ref = "media3" }
media3-common = { module = "androidx.media3:media3-common", version.ref = "media3" }
android-api-signature = { module = "com.toasttab.android:gummy-bears-api-26", version = "0.8.0" }

[plugins]
animalsniffer = { id = "ru.vyarus.animalsniffer", version.ref = "animalsniffer" }
`,
    },
    {
      path: 'build.gradle.kts',
      language: 'kotlin',
      summary: 'Root Gradle repositories configuration.',
      content: `allprojects {
    repositories {
        google()
        mavenCentral()
    }
}
`,
    },
    {
      path: 'gradle.properties',
      language: 'properties',
      summary: 'Gradle JVM and AndroidX flags.',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`,
    },
    {
      path: 'patches/build.gradle.kts',
      language: 'kotlin',
      summary: 'Morphe patch bundle metadata and Android API 26 compatibility check.',
      content: `plugins {
    alias(libs.plugins.animalsniffer)
}

group = "${pkg}"

patches {
    about {
        name = "TubeStream Stremio Patch"
        description = "Adds an isolated Stremio addon browser, library, and YouTube-styled HTTP player inside YouTube."
        source = "https://github.com/${owner}/${repo}.git"
        author = "${author}"
        contact = "https://github.com/${owner}/${repo}/issues"
        website = "https://github.com/${owner}/${repo}"
        license = "GPLv3"
    }
}

dependencies {
    compileOnly(libs.morphe.patcher)
    compileOnly(libs.morphe.patches.library)
    compileOnly(libs.gson)
    signature(libs.android.api.signature) {
        artifact { type = "signature" }
    }
}

animalsniffer {
    sourceSets = emptyList()
}
`,
    },
    {
      path: `patches/src/main/kotlin/${pkgPath}/youtube/stremio/Fingerprints.kt`,
      language: 'kotlin',
      summary: 'Isolated bytecode fingerprints avoiding official Morphe patch targets.',
      content: `package ${pkg}.youtube.stremio

import app.morphe.patcher.fingerprint

/**
 * Fingerprints intentionally avoid classes heavily rewritten by official
 * MorpheApp/morphe-patches (SponsorBlock, Return YouTube Dislike, Shorts/Player overrides).
 *
 * Placement strategy: ${placementLabel}
 */
${fingerprintBlock}

internal val YouTubeThemeCheckFingerprint = fingerprint {
    returns("Z")
    parameters("Landroid/content/Context;")
    strings("app_theme_appearance_dark", "dark_theme_enabled")
}
`,
    },
    {
      path: `patches/src/main/kotlin/${pkgPath}/youtube/stremio/StremioPatch.kt`,
      language: 'kotlin',
      summary: 'Main Morphe bytecodePatch and resourcePatch entry point for YouTube.',
      content: `package ${pkg}.youtube.stremio

import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility
import app.morphe.patcher.patch.bytecodePatch
import app.morphe.patcher.patch.resourcePatch
import app.morphe.patcher.util.Document

internal val stremioResourcePatch = resourcePatch(
    description = "Registers isolated Stremio activities and YouTube-matched theme resources without overwriting official IDs."
) {
    execute {
${manifestSnippet}

        document("res/values/strings.xml").use { doc: Document ->
            val resources = doc.getElementsByTagName("resources").item(0) ?: return@use
            fun addString(name: String, value: String) {
                val exists = (0 until resources.childNodes.length).any { idx ->
                    resources.childNodes.item(idx).attributes?.getNamedItem("name")?.nodeValue == name
                }
                if (exists) return
                val el = doc.createElement("string")
                el.setAttribute("name", name)
                el.textContent = value
                resources.appendChild(el)
            }
            addString("tubestream_tab_label", "Stremio")
            addString("tubestream_addon_error", "Addon unavailable. YouTube playback is unaffected.")
        }
    }
}

@Suppress("unused")
val stremioIntegrationPatch = bytecodePatch(
    name = "Stremio inside YouTube",
    description = "Adds an isolated Stremio addon section (catalogs, search, library, HTTP/debrid streams, and YouTube-styled Media3 ExoPlayer v1) alongside official Morphe patches.",
    default = true
) {
    compatibleWith(
        Compatibility(
            name = "YouTube",
            packageName = "com.google.android.youtube",
            apkFileType = ApkFileType.APK,
            appIconColor = 0xFF0033,
            targets = listOf(
                AppTarget(version = "${ytVersion}")
            )
        )
    )

    dependsOn(stremioResourcePatch)
    extendWith("extensions/stremio.mpe")

    execute {
        ${placementKotlinHook}

        if (${config.syncYouTubeTheme ? 'true' : 'false'}) {
            YouTubeThemeCheckFingerprint.method.addInstruction(
                0,
                "invoke-static {p0}, L${pkgPath}/extension/stremio/StremioExtension;->syncHostTheme(Landroid/content/Context;)V"
            )
        }
    }
}
`,
    },
    {
      path: 'extensions/stremio/build.gradle.kts',
      language: 'kotlin',
      summary: 'Android extension library compiled into extensions/stremio.mpe.',
      content: `plugins {
    id("com.android.library")
}

android {
    namespace = "${pkg}.extension.stremio"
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
    implementation(libs.gson)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.exoplayer.hls)
    implementation(libs.media3.ui)
    implementation(libs.media3.common)
}
`,
    },
    {
      path: 'extensions/proguard-rules.pro',
      language: 'text',
      summary: 'ProGuard keep rules protecting Stremio entry points from R8 stripping.',
      content: `-keep class ${pkg}.extension.stremio.StremioExtension { *; }
-keep class ${pkg}.extension.stremio.StremioActivity { *; }
-keep class ${pkg}.extension.stremio.YouTubeStyledPlayerActivity { *; }
-keep class ${pkg}.extension.stremio.LibraryStore$* { <fields>; }
-keepattributes Signature, *Annotation*
-dontwarn androidx.media3.**
`,
    },
    ...extensionFiles,
    {
      path: 'extensions/stremio/src/main/res/values/colors.xml',
      language: 'xml',
      summary: 'YouTube Light theme color tokens.',
      content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="tubestream_bg">#FFFFFF</color>
    <color name="tubestream_surface">#F2F2F2</color>
    <color name="tubestream_text_primary">#0F0F0F</color>
    <color name="tubestream_text_secondary">#606060</color>
    <color name="tubestream_divider">#E5E5E5</color>
    <color name="tubestream_accent">#FF0033</color>
</resources>
`,
    },
    {
      path: 'extensions/stremio/src/main/res/values-night/colors.xml',
      language: 'xml',
      summary: 'YouTube Dark theme color tokens.',
      content: `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="tubestream_bg">#0F0F0F</color>
    <color name="tubestream_surface">#212121</color>
    <color name="tubestream_text_primary">#F1F1F1</color>
    <color name="tubestream_text_secondary">#AAAAAA</color>
    <color name="tubestream_divider">#2C2C2C</color>
    <color name="tubestream_accent">#FF0033</color>
</resources>
`,
    },
    {
      path: 'extensions/stremio/src/main/res/drawable/ic_stremio_tab.xml',
      language: 'xml',
      summary: 'Vector icon matching YouTube stroke weight.',
      content: `<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp"
    android:height="24dp"
    android:viewportWidth="24"
    android:viewportHeight="24">
    <path
        android:fillColor="#00000000"
        android:strokeColor="?android:attr/textColorPrimary"
        android:strokeWidth="1.8"
        android:strokeLineJoin="round"
        android:pathData="M12,3 L21,12 L12,21 L3,12 Z" />
    <path
        android:fillColor="?android:attr/textColorPrimary"
        android:pathData="M10,8.8 L15.5,12 L10,15.2 Z" />
</vector>
`,
    },
    {
      path: '.gitignore',
      language: 'text',
      summary: 'Git ignore rules for Gradle caches, build outputs, and local Android SDK paths.',
      content: `.gradle/
build/
**/build/
release-artifacts/
local.properties
*.iml
.idea/
.DS_Store
`,
    },
    {
      path: '.github/workflows/build.yml',
      language: 'yaml',
      summary: 'Turnkey GitHub Actions workflow: builds .mpp with JDK 17 + Android SDK + Gradle 8.12, generates checksums & metadata, and publishes a Latest Release on every push to main.',
      content: `name: Build and Publish Morphe Patch Bundle

on:
  push:
    branches: [ main ]
  workflow_dispatch:

concurrency:
  group: morphe-patch-\${{ github.ref }}
  cancel-in-progress: true

permissions:
  contents: write

jobs:
  build-and-publish:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Set up JDK 17
        uses: actions/setup-java@v4
        with:
          java-version: '17'
          distribution: 'temurin'

      - name: Set up Android SDK (API 34)
        uses: android-actions/setup-android@v3

      - name: Install Android platform 34 and build-tools
        run: sdkmanager "platforms;android-34" "build-tools;34.0.0"

      - name: Set up Gradle 8.12
        uses: gradle/actions/setup-gradle@v4
        with:
          gradle-version: '8.12'

      - name: Build Android Patch Bundle (.mpp)
        run: gradle buildAndroid --no-daemon --stacktrace

      - name: Prepare release artifacts and checksums
        id: meta
        run: |
          VERSION="v1.0.\${{ github.run_number }}"
          echo "version=\${VERSION}" >> "\$GITHUB_OUTPUT"
          mkdir -p release-artifacts
          cp patches/build/libs/*.mpp release-artifacts/
          if [ -f patches-list.json ]; then
            cp patches-list.json release-artifacts/
          elif [ -f patches/build/patches-list.json ]; then
            cp patches/build/patches-list.json release-artifacts/
          fi
          MPP_PATH="\$(find release-artifacts -maxdepth 1 -name '*.mpp' | sort | head -n 1)"
          if [ -z "\${MPP_PATH}" ]; then
            echo "No .mpp bundle found in patches/build/libs/" >&2
            exit 1
          fi
          MPP_FILE="\$(basename "\${MPP_PATH}")"
          sha256sum "release-artifacts/\${MPP_FILE}" > release-artifacts/SHA256SUMS.txt
          cat > release-artifacts/patches-bundle.json <<EOF
          {
            "version": "\${VERSION}",
            "created_at": "\$(date -u +%Y-%m-%dT%H:%M:%SZ)",
            "download_url": "https://github.com/\${{ github.repository }}/releases/download/\${VERSION}/\${MPP_FILE}",
            "description": "TubeStream Stremio inside YouTube patch bundle (build \${{ github.run_number }})"
          }
          EOF

      - name: Publish GitHub Release
        uses: softprops/action-gh-release@v2
        with:
          tag_name: \${{ steps.meta.outputs.version }}
          name: "TubeStream Patch \${{ steps.meta.outputs.version }}"
          make_latest: 'true'
          generate_release_notes: true
          files: release-artifacts/*
`,
    },
    {
      path: 'docs/V2_NATIVE_PLAYER_ROADMAP.md',
      language: 'markdown',
      summary: 'Plan for trying YouTube’s native player after validating v1 standalone ExoPlayer.',
      content: `# Player v2 Roadmap: Native YouTube Player Hook

Version 1 ships with \`YouTubeStyledPlayerActivity\` (AndroidX Media3 ExoPlayer) because:
- It runs safely alongside official Morphe playback patches (SponsorBlock, Video Quality, Playback Speed, Swipe Controls).
- It supports multi-audio track switching and external \`.srt\` / \`.vtt\` addon subtitles out of the box without colliding with YouTube's DASH/SABR pipeline.
- Any dead addon or broken HTTP link shows a clear message and never crashes YouTube.

## Moving to v2 (Native YouTube Player)
1. Validate addon installation, Keystore encryption, stream playback, and resume history on your Vivo Android 12 device using v1.
2. Inspect YouTube \`${ytVersion}\` for its internal ExoPlayer \`MediaSource\` factory instead of overriding playback controller hooks.
3. Add a user toggle: "Use experimental native YouTube player" (default OFF).
4. Skip SponsorBlock / RYD API requests when playing Stremio direct HTTP URLs.
`,
    },
    {
      path: 'README.md',
      language: 'markdown',
      summary: 'Setup guide for GitHub Actions, Morphe Manager custom patch source, and Vivo Android 12.',
      content: `# TubeStream — Stremio inside YouTube (Morphe Patch)

Custom Morphe patch source built for \`MorpheApp/morphe-patches-template\` (Gradle Plugin Portal + Maven Central \`io.github.morpheapp\`).

## Configuration
- **Entry Placement:** ${placementLabel}
- **Target YouTube Version:** \`${ytVersion}\`
- **Manifest Encryption:** \`${config.encryptManifestUrls ? 'Enabled (Android Keystore AES-256-GCM)' : 'Disabled (MODE_PRIVATE only)'}\`
- **Cleartext HTTP:** \`${config.allowCleartextHttp ? 'Enabled' : 'Disabled (HTTPS only)'}\`
- **Network Timeout:** \`${Math.round(timeoutMs / 1000)}s\`

## Build & Add to Morphe Manager
1. Push this repository to GitHub at \`https://github.com/${owner}/${repo}\`.
2. Open the **Actions** tab and wait for **Build and Publish Morphe Patch Bundle** to publish a \`.mpp\` release (plus \`patches-bundle.json\` and \`SHA256SUMS.txt\`).
3. On your Vivo Android 12 phone, open **Morphe Manager → Settings → Patch Sources → Add Source** and enter:
   \`${owner}/${repo}\`
4. Keep official \`MorpheApp/morphe-patches\` enabled alongside it.
5. Select YouTube \`${ytVersion}\` (full APK, not split APKM/XAPK), keep your official patches checked, enable **Stremio inside YouTube**, and tap **Patch**.

## Vivo Android 12 (Funtouch OS, Non-Rooted) Checklist
- Keep **GmsCore (MicroG)** excluded from Funtouch OS background power restrictions.
- Set patched YouTube battery usage to **Unrestricted**.
- Verify **Install unknown apps** is enabled for Morphe Manager.
- Never share screenshots with unmasked addon URLs — the UI redacts private key segments automatically.
`,
    },
  ];
}

export async function downloadMorpheRepoZip(config: PatchConfig): Promise<void> {
  const files = generateMorpheRepoFiles(config);
  const zip = new JSZip();
  const rootName = config.repoName.trim() || 'tubestream-morphe-patches';
  const folder = zip.folder(rootName);
  if (!folder) return;

  for (const file of files) {
    folder.file(file.path, file.content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `${rootName}.zip`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
