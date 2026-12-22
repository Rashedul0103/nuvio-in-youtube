plugins {
    alias(libs.plugins.animalsniffer)
}

group = "app.tubestream"

patches {
    about {
        name = "TubeStream Stremio Patch"
        description = "Adds an isolated Stremio addon browser, library, and YouTube-styled HTTP player inside YouTube."
        source = "https://github.com/your-username/tubestream-morphe-patches.git"
        author = "TubeStream"
        contact = "https://github.com/your-username/tubestream-morphe-patches/issues"
        website = "https://github.com/your-username/tubestream-morphe-patches"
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
