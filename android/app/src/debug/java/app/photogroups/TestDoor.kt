package app.photogroups

import android.app.Activity
import android.app.Application
import android.content.ContentProvider
import android.content.ContentValues
import android.net.LocalServerSocket
import android.net.LocalSocket
import android.net.Uri
import android.os.Bundle
import org.json.JSONArray
import kotlin.concurrent.thread

/** Μόνο στη δοκιμαστική έκδοση: η οθόνη ανοίγει σε Chromium μέσω adb forward tcp:8131 localabstract:photogroups. */
class TestDoor : ContentProvider(), Application.ActivityLifecycleCallbacks {
    @Volatile private var act: MainActivity? = null
    private val out = ArrayList<String>()   // μένουν όλα, ώστε να ξαναζητηθεί ό,τι χαθεί στη μεταφορά

    override fun onCreate(): Boolean {
        (context!!.applicationContext as Application).registerActivityLifecycleCallbacks(this)
        thread(isDaemon = true) { val s = LocalServerSocket("photogroups"); while (true) { val c = s.accept(); thread(isDaemon = true) { c.use { runCatching { handle(it) } } } } }
        return true
    }
    override fun onActivityCreated(a: Activity, b: Bundle?) { if (a is MainActivity) { a.testSink = { synchronized(out) { out.add(it) } }; act = a } }

    private fun handle(c: LocalSocket) {
        val i = c.inputStream.buffered(); fun line() = buildString { while (true) { val b = i.read(); if (b < 0 || b == 10) break; if (b != 13) append(b.toChar()) } }
        val path = line().split(' ')[1]; var len = 0
        while (true) { val h = line(); if (h.isEmpty()) break; if (h.startsWith("content-length:", true)) len = h.substringAfter(':').trim().toInt() }
        val body = ByteArray(len); var n = 0; while (n < len) n += i.read(body, n, len - n)
        var code = 200; var type = "application/json"
        val data = if (path.startsWith("/__js?")) synchronized(out) { JSONArray(out.drop(path.substringAfter('?').toInt())).toString().toByteArray() } else when (path) {
            "/__size" -> synchronized(out) { "${out.size}".toByteArray() }
            "/__call" -> { val a = JSONArray(String(body)); act!!.Bridge().call(a.getInt(0), a.getString(1), a.getString(2)); "1".toByteArray() }
            else -> { val r = act!!.serve(Uri.parse("https://appassets.androidplatform.net" + if (path == "/") "/index.html" else path)); code = if (r.statusCode in 1..599) r.statusCode else 200; type = r.mimeType + (r.encoding?.let { "; charset=$it" } ?: ""); r.data.readBytes() }
        }
        c.outputStream.apply { write("HTTP/1.1 $code OK\r\nContent-Type: $type\r\nContent-Length: ${data.size}\r\nConnection: close\r\n\r\n".toByteArray()); write(data); flush() }
    }

    override fun onActivityStarted(a: Activity) {} ; override fun onActivityResumed(a: Activity) {} ; override fun onActivityPaused(a: Activity) {}
    override fun onActivityStopped(a: Activity) {} ; override fun onActivitySaveInstanceState(a: Activity, b: Bundle) {} ; override fun onActivityDestroyed(a: Activity) {}
    override fun query(u: Uri, p: Array<String>?, s: String?, a: Array<String>?, o: String?) = null
    override fun getType(u: Uri) = null
    override fun insert(u: Uri, v: ContentValues?) = null
    override fun delete(u: Uri, s: String?, a: Array<String>?) = 0
    override fun update(u: Uri, v: ContentValues?, s: String?, a: Array<String>?) = 0
}
