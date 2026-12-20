plugins {
    id("com.android.application")
}

android {
    namespace = "com.moyiluo.camp"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.moyiluo.camp"
        minSdk = 24
        targetSdk = 35
        versionCode = 20
        versionName = "1.19"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    // 离线数据与网页都放在 assets/www 下，由 scripts/build-offline.mjs 生成
    androidResources {
        noCompress += "js"
    }
}
