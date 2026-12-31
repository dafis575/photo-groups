package app.photogroups

import android.Manifest.permission.*
import android.app.Activity
import android.content.ContentUris
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager.PERMISSION_GRANTED
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.MediaStore
import android.provider.MediaStore.Images.Media
import android.provider.Settings
import android.view.WindowManager
import android.webkit.*
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts.*
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

private const val HOST = "appassets.androidplatform.net"   // δεσμευμένο για τοπικά αρχεία, δεν υπάρχει στο διαδίκτυο

class MainActivity : ComponentActivity() {
    private lateinit var web: WebView
    private val vision by lazy { Vision(this) }
    private val work = Executors.newSingleThreadExecutor()      // ανάλυση, μία φωτογραφία κάθε φορά
    private val thumbs by lazy { File(filesDir, "thumbs").apply { mkdirs() } }

    // Ό,τι περιμένει απάντηση από παράθυρο του Android.
    private var onPermission: (() -> Unit)? = null
    private var onConsent: ((Boolean) -> Unit)? = null
    private var onTarget: ((Uri?) -> Unit)? = null
    private val askPermission = registerForActivityResult(RequestMultiplePermissions()) { onPermission.also { onPermission = null }?.invoke() }
    private val askConsent = registerForActivityResult(StartIntentSenderForResult()) { r -> onConsent.also { onConsent = null }?.invoke(r.resultCode == Activity.RESULT_OK) }
    private val askTarget = registerForActivityResult(CreateDocument("application/zip")) { u -> onTarget.also { onTarget = null }?.invoke(u) }

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        if (applicationInfo.flags and ApplicationInfo.FLAG_DEBUGGABLE != 0) WebView.setWebContentsDebuggingEnabled(true)
        web = WebView(this)
        web.settings.apply { @Suppress("SetJavaScriptEnabled") javaScriptEnabled = true; domStorageEnabled = true; allowFileAccess = false; allowContentAccess = false }
        web.addJavascriptInterface(Bridge(), "Droid")
        web.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(v: WebView, r: WebResourceRequest): Boolean {
                if (r.url.host == HOST) return false
                runCatching { startActivity(Intent(Intent.ACTION_VIEW, r.url)) }; return true
            }
            override fun shouldInterceptRequest(v: WebView, r: WebResourceRequest) = serve(r.url)
            override fun onRenderProcessGone(v: WebView, d: RenderProcessGoneDetail): Boolean {
                // Λίγη μνήμη ή σφάλμα του WebView: ξανανοίγει η οθόνη, τα αποτελέσματα είναι ήδη αποθηκευμένα.
                if (testSink == null) recreate(); return true
            }
        }
        setContentView(web)
        if (testSink == null) web.loadUrl("https://$HOST/index.html")
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() = web.evaluateJavascript("window.droidBack?.() ?? false") { if (it != "true") moveTaskToBack(true) }
        })
    }

    override fun onDestroy() { work.shutdown(); web.destroy(); super.onDestroy() }

    /* ---------- Αρχεία για την οθόνη ---------- */
    private fun uri(id: Long): Uri = ContentUris.withAppendedId(Media.EXTERNAL_CONTENT_URI, id)
    private fun thumb(id: Long) = File(thumbs, "$id.jpg")

    internal fun serve(u: Uri): WebResourceResponse {
        fun ok(type: String, s: InputStream) = WebResourceResponse(type, if (type.startsWith("text") || type.endsWith("json")) "utf-8" else null, s)
        val none = WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
        if (u.host != HOST) return none
        return try {
            val p = u.pathSegments; val id = p.getOrNull(1)?.toLongOrNull()
            when {
                p.firstOrNull() == "thumb" && id != null -> thumb(id).let { f -> if (!f.exists()) Vision.saveThumb(Vision.decode(this, uri(id), 512), f); ok("image/jpeg", f.inputStream()) }
                p.firstOrNull() == "full" && id != null -> ByteArrayOutputStream().let { o -> Vision.decode(this, uri(id), 2048).compress(Bitmap.CompressFormat.JPEG, 90, o); ok("image/jpeg", ByteArrayInputStream(o.toByteArray())) }
                else -> {
                    val path = p.joinToString("/")
                    val type = when (path.substringAfterLast('.')) { "html" -> "text/html"; "js" -> "text/javascript"; "css" -> "text/css"; "json" -> "application/json"; "ttf" -> "font/ttf"; else -> "text/plain" }
                    ok(type, assets.open(if (path.startsWith("extra/")) path else "site/$path"))
                }
            }
        } catch (e: Exception) { none }
    }

    /* ---------- Εντολές από την οθόνη ---------- */
    internal var testSink: ((String) -> Unit)? = null   // μόνο για το src/debug
    private fun js(code: String) = testSink?.invoke(code) ?: runOnUiThread { if (!isDestroyed) web.evaluateJavascript(code, null) }

    inner class Bridge {
        @JavascriptInterface fun call(n: Int, what: String, arg: String) {
            val done = { v: Any? -> js("droidDone($n,true,${v ?: "null"})") }
            val fail = { e: Throwable -> js("droidDone($n,false,${JSONObject.quote(e.toString())})") }
            fun bg(f: () -> Any?) = work.execute { try { done(f()) } catch (e: Throwable) { fail(e) } }
            val a = JSONObject(arg)
            runOnUiThread {
                try {
                    when (what) {
                        "list" -> if (a.optBoolean("ask") && access() != "full") { onPermission = { bg { list() } }; askPermission.launch(needed()) } else bg { list() }
                        "analyse" -> bg { a.getLong("id").let { vision.analyse(uri(it), thumb(it)) } }
                        "sha" -> bg { JSONObject.quote(sha(uri(a.getLong("id")))) }
                        "delete" -> delete(a.getJSONArray("ids").longs(), a.getBoolean("trash"), ::bg, done, fail)
                        "zip" -> { onTarget = { u -> if (u == null) done(false) else bg { zip(u, a.getJSONArray("items")) } }; askTarget.launch(a.getString("name")) }
                        "prune" -> bg { val keep = a.getJSONArray("ids").longs().toSet(); thumbs.listFiles()?.forEach { if (it.name.substringBefore('.').toLongOrNull() !in keep) it.delete() }; true }
                        "awake" -> { if (a.getBoolean("on")) window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); done(true) }
                        "settings" -> { startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null))); done(true) }
                        else -> fail(IllegalArgumentException(what))
                    }
                } catch (e: Exception) { fail(e) }
            }
        }
    }

    private fun JSONArray.longs() = List(length()) { getLong(it) }
    private fun has(p: String) = checkSelfPermission(p) == PERMISSION_GRANTED
    private fun needed() = when {
        Build.VERSION.SDK_INT >= 34 -> arrayOf(READ_MEDIA_IMAGES, READ_MEDIA_VISUAL_USER_SELECTED)
        Build.VERSION.SDK_INT >= 33 -> arrayOf(READ_MEDIA_IMAGES)
        Build.VERSION.SDK_INT >= 30 -> arrayOf(READ_EXTERNAL_STORAGE)
        else -> arrayOf(READ_EXTERNAL_STORAGE, WRITE_EXTERNAL_STORAGE)
    }
    private fun access() = when {
        needed().filter { it != READ_MEDIA_VISUAL_USER_SELECTED }.all(::has) -> "full"
        Build.VERSION.SDK_INT >= 34 && has(READ_MEDIA_VISUAL_USER_SELECTED) -> "partial"
        else -> "none"
    }

    private fun list(): JSONObject {
        val items = JSONArray(); val state = access()
        if (state != "none") contentResolver.query(Media.EXTERNAL_CONTENT_URI,
            arrayOf(Media._ID, Media.DISPLAY_NAME, Media.SIZE, Media.DATE_MODIFIED, Media.DATE_TAKEN, Media.BUCKET_DISPLAY_NAME), "${Media.SIZE} > 0", null, "${Media.DATE_MODIFIED} DESC")!!.use { c ->
            while (c.moveToNext()) items.put(JSONArray().put(c.getLong(0)).put(c.getString(1) ?: "").put(c.getLong(2)).put(c.getLong(3) * 1000)
                .put(if (c.getLong(4) > 0) c.getLong(4) else c.getLong(3) * 1000).put(c.getString(5) ?: ""))
        }
        return JSONObject().put("access", state).put("canTrash", Build.VERSION.SDK_INT >= 30).put("items", items)
    }

    private fun sha(u: Uri): String {
        val d = MessageDigest.getInstance("SHA-256"); val buf = ByteArray(1 shl 16)
        contentResolver.openInputStream(u)!!.use { s -> while (true) { val n = s.read(buf); if (n < 0) break; d.update(buf, 0, n) } }
        return d.digest().joinToString("") { "%02x".format(it) }
    }

    /** Στο Android 11+ το ίδιο το σύστημα ζητά επιβεβαίωση. Επιστρέφει μόνο όσες έφυγαν πραγματικά. */
    private fun delete(ids: List<Long>, trash: Boolean, bg: (() -> Any?) -> Unit, done: (Any?) -> Unit, fail: (Throwable) -> Unit) {
        if (Build.VERSION.SDK_INT < 30) return bg { JSONArray(ids.filter { runCatching { contentResolver.delete(uri(it), null, null) > 0 }.getOrDefault(false) }) }
        val gone = JSONArray(); val parts = ids.chunked(500).iterator()
        fun next() {
            if (!parts.hasNext()) return done(gone)
            val part = parts.next(); val uris = part.map(::uri)
            val ask = if (trash) MediaStore.createTrashRequest(contentResolver, uris, true) else MediaStore.createDeleteRequest(contentResolver, uris)
            onConsent = { yes -> if (yes) { part.forEach { gone.put(it) }; try { next() } catch (e: Exception) { if (gone.length() > 0) done(gone) else fail(e) } } else done(gone) }
            askConsent.launch(IntentSenderRequest.Builder(ask.intentSender).build())
        }
        next()
    }

    /** Επιστρέφει πόσες φωτογραφίες δεν υπήρχαν πια. */
    private fun zip(target: Uri, items: JSONArray): Int {
        var missing = 0
        try {
            ZipOutputStream(contentResolver.openOutputStream(target, "w")!!.buffered()).use { z ->
                z.setLevel(Deflater.NO_COMPRESSION)   // οι φωτογραφίες είναι ήδη συμπιεσμένες
                for (i in 0 until items.length()) {
                    val it = items.getJSONObject(i)
                    val source = runCatching { contentResolver.openInputStream(uri(it.getLong("id"))) }.getOrNull()
                    if (source == null) missing++ else source.use { s -> z.putNextEntry(ZipEntry(it.getString("path")).apply { time = it.getLong("date") }); s.copyTo(z); z.closeEntry() }
                    if (i % 10 == 9) js("droidStep(${i + 1},${items.length()})")
                }
            }
        } catch (e: Exception) { runCatching { android.provider.DocumentsContract.deleteDocument(contentResolver, target) }; throw e }
        return missing
    }
}
