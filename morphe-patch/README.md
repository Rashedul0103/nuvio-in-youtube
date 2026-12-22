# TubeStream — Stremio inside YouTube (Morphe Patch)

Custom Morphe patch source built for `MorpheApp/morphe-patches-template` (Gradle Plugin Portal + Maven Central `io.github.morpheapp`).

## Configuration
- **Entry Placement:** Top Action Bar Icon (Lowest conflict with official Morphe patches)
- **Target YouTube Version:** `20.14.43`
- **Manifest Encryption:** `Enabled (Android Keystore AES-256-GCM)`
- **Cleartext HTTP:** `Disabled (HTTPS only)`
- **Network Timeout:** `12s`

## Build & Add to Morphe Manager
1. Push this repository to GitHub at `https://github.com/your-username/tubestream-morphe-patches`.
2. Open the **Actions** tab and wait for **Build and Publish Morphe Patch Bundle** to publish a `.mpp` release (plus `patches-bundle.json` and `SHA256SUMS.txt`).
3. On your Vivo Android 12 phone, open **Morphe Manager → Settings → Patch Sources → Add Source** and enter:
   `your-username/tubestream-morphe-patches`
4. Keep official `MorpheApp/morphe-patches` enabled alongside it.
5. Select YouTube `20.14.43` (full APK, not split APKM/XAPK), keep your official patches checked, enable **Stremio inside YouTube**, and tap **Patch**.

## Vivo Android 12 (Funtouch OS, Non-Rooted) Checklist
- Keep **GmsCore (MicroG)** excluded from Funtouch OS background power restrictions.
- Set patched YouTube battery usage to **Unrestricted**.
- Verify **Install unknown apps** is enabled for Morphe Manager.
- Never share screenshots with unmasked addon URLs — the UI redacts private key segments automatically.
