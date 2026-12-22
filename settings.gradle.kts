pluginManagement {
    repositories {
        google()
        // Espejo de Maven Central (Google): Maven Central a veces responde 429 a GitHub
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        // Espejo de Maven Central (Google): Maven Central a veces responde 429 a GitHub
        maven("https://maven-central.storage-download.googleapis.com/maven2/")
        mavenCentral()
    }
}
rootProject.name = "ValidadorEtiquetas"
include(":app")
