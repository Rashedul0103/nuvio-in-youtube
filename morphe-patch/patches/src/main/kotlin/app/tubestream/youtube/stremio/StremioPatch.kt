package app.tubestream.youtube.stremio

import app.morphe.patcher.extensions.InstructionExtensions.addInstruction
import app.morphe.patcher.extensions.InstructionExtensions.addInstructions
import app.morphe.patcher.patch.ApkFileType
import app.morphe.patcher.patch.AppTarget
import app.morphe.patcher.patch.Compatibility
import app.morphe.patcher.patch.bytecodePatch
import app.morphe.patcher.patch.resourcePatch
import app.morphe.patcher.util.Document

internal val stremioResourcePatch = resourcePatch(
    description = "Registers Stremio activities while reusing YouTube's existing drawables and theme tokens."
) {
    execute {
        document("AndroidManifest.xml").use { document ->
            val appNode = document.getElementsByTagName("application").item(0)
                ?: return@use
            val doc = appNode.ownerDocument

            // Optional cleartext HTTP toggle for local/debrid HTTP relays
            if (false) {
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
                "app.tubestream.extension.stremio.StremioActivity",
                "orientation|screenSize|keyboardHidden|uiMode",
                "@android:style/Theme.DeviceDefault.NoActionBar"
            )
            addActivity(
                "app.tubestream.extension.stremio.YouTubeStyledPlayerActivity",
                "orientation|screenSize|smallestScreenSize|screenLayout|keyboardHidden",
                "@android:style/Theme.Black.NoTitleBar.Fullscreen"
            )
        }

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
    description = "Update-safe (~4.9 MB) Stremio addon browser with Nuvio UI, Media3 ExoPlayer, caching, and backup/restore.",
    default = true
) {
    compatibleWith(
        Compatibility(
            name = "YouTube",
            packageName = "com.google.android.youtube",
            apkFileType = ApkFileType.APK,
            appIconColor = 0xFF0033,
            targets = listOf(
                AppTarget(version = "21.35.448")
            )
        )
    )

    dependsOn(stremioResourcePatch)
    extendWith("extensions/stremio.mpe")

    execute {
        // Strategy: LOGO-SLOT (Recommended — brand-agnostic top-left toolbar slot hook; survives Morphe Custom Branding)
        TopBarLogoFingerprint.methodOrNull?.addInstruction(
            0,
            "invoke-static {p0}, Lapp/tubestream/extension/stremio/StremioExtension;->attachLogoEntry(Landroid/view/ViewGroup;)V"
        )

        // Optional host overlay hooks use methodOrNull so a YouTube update never breaks patching
        PlayerCaptionButtonFingerprint.methodOrNull?.addInstructions(
            0,
            """
                invoke-static {p0}, Lapp/tubestream/extension/stremio/StremioExtension;->onHostCaptionButtonClicked(Landroid/view/View;)Z
                move-result v0
                if-eqz v0, :continue_yt_cc
                return-void
                :continue_yt_cc
            """
        )

        PlayerSettingsMenuFingerprint.methodOrNull?.addInstructions(
            0,
            """
                invoke-static {p0}, Lapp/tubestream/extension/stremio/StremioExtension;->onHostSettingsButtonClicked(Landroid/view/View;)Z
                move-result v0
                if-eqz v0, :continue_yt_settings
                return-void
                :continue_yt_settings
            """
        )

        if (true) {
            YouTubeThemeCheckFingerprint.methodOrNull?.addInstruction(
                0,
                "invoke-static {p0}, Lapp/tubestream/extension/stremio/StremioExtension;->syncHostTheme(Landroid/content/Context;)V"
            )
        }
    }
}
