pluginManagement { repositories {
    google(); maven("https://maven-central.storage-download.googleapis.com/maven2/"); mavenCentral(); gradlePluginPortal()
} }
dependencyResolutionManagement { repositories {
    google(); maven("https://maven-central.storage-download.googleapis.com/maven2/"); mavenCentral()   // το πρώτο είναι το αντίγραφο του Maven Central στη Google
} }
rootProject.name = "photo-groups"
include(":app")
