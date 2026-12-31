# Ομάδες φωτογραφιών

Εφαρμογή browser που ομαδοποιεί φωτογραφίες ανά περιεχόμενο. Η αναγνώριση τρέχει τοπικά, χωρίς server και χωρίς build.

Εκτέλεση: `cd site && python3 -m http.server 8000` και άνοιγμα του `http://localhost:8000`.

- `tools/concepts.txt`: οι λεπτομέρειες κάθε ομάδας. Μετά από αλλαγή: `python3 tools/concepts.py` (θέλει torch, open_clip και τα βάρη TinyCLIP-ViT-8M-16 στον φάκελο `TINYCLIP_DIR`)
- `site/categories.js`: ομάδες και κανόνες κατάταξης
- `site/app.js`: ανάλυση, άλμπουμ, αποθήκευση στον browser
- `site/zip.js`: δημιουργία ZIP
- `site/vendor/`: TinyCLIP (σκηνές) με ONNX Runtime, EfficientDet-Lite0 (αντικείμενα) με MediaPipe

## Android

**[Λήψη APK 1.0](apk/photo-groups.apk)** (Android 9+). Η διαγραφή σβήνει πραγματικά φωτογραφίες από το κινητό: προτίμησε το «Στον κάδο».

`android/`: εφαρμογή Android 9+. Η οθόνη αντιγράφεται από το `site/`, ενώ συλλογή, αναγνώριση, διαγραφή και ZIP γίνονται σε Kotlin. Δεν έχει άδεια διαδικτύου.

`cd android && ./gradlew assembleRelease` (θέλει `sdk.dir` στο `local.properties`). Η υπογραφή διαβάζεται από `keystore.properties` και `own.jks`: κράτα τα, γιατί χωρίς αυτά δεν εγκαθίστανται ενημερώσεις πάνω από την υπάρχουσα εφαρμογή.
