package app.photogroups

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import android.util.Log
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.FloatBuffer
import kotlin.math.max
import kotlin.math.roundToInt

/** Τα δύο μοντέλα. Η απόφαση για το άλμπουμ παίρνεται στο categories.js, ίδια με της ιστοσελίδας. */
class Vision(private val ctx: Context) {
    private val env = OrtEnvironment.getEnvironment()
    private val scene: OrtSession by lazy {
        val threads = (Runtime.getRuntime().availableProcessors() / 2).coerceIn(1, 4)
        env.createSession(ctx.assets.open("models/clip.onnx").use { it.readBytes() }, OrtSession.SessionOptions().apply { setIntraOpNumThreads(threads) })
    }
    private val detector: ObjectDetector by lazy {
        ObjectDetector.createFromOptions(ctx, ObjectDetector.ObjectDetectorOptions.builder()
            .setBaseOptions(BaseOptions.builder().setModelAssetPath("models/detector.tflite").build())
            .setRunningMode(RunningMode.IMAGE).setScoreThreshold(.4f).setMaxResults(12).build())
    }

    fun analyse(uri: Uri, thumb: File): JSONObject {
        val b = decode(ctx, uri, 512)
        val area = b.width.toFloat() * b.height
        val objects = JSONArray()
        // Ο ανιχνευτής είναι βοηθητικός: αν δεν τρέχει σε κάποια συσκευή, η σκηνή αρκεί.
        val found = runCatching { detector.detect(BitmapImageBuilder(b).build()).detections() }.onFailure { Log.w("Vision", "detector", it) }.getOrDefault(emptyList())
        for (d in found) {
            val c = d.categories()[0]; val r = d.boundingBox()
            objects.put(JSONObject().put("name", c.categoryName()).put("score", c.score().toDouble()).put("area", (r.width() * r.height() / area).coerceIn(0f, 1f).toDouble()))
        }
        val out = JSONObject().put("objects", objects).put("feature", feature(b)).put("hash", hash(b))
        saveThumb(b, thumb)
        return out
    }

    private fun feature(b: Bitmap): JSONArray {
        // Σε δύο βήματα, ώστε η σμίκρυνση να μην πετά λεπτομέρειες.
        val s = Bitmap.createScaledBitmap(Bitmap.createScaledBitmap(b, 448, 448, true), 224, 224, true)
        val n = 224 * 224; val px = IntArray(n); s.getPixels(px, 0, 224, 0, 0, 224, 224)
        val t = FloatArray(3 * n)
        for (i in 0 until n) { t[i] = (px[i] shr 16 and 255).toFloat(); t[n + i] = (px[i] shr 8 and 255).toFloat(); t[2 * n + i] = (px[i] and 255).toFloat() }
        OnnxTensor.createTensor(env, FloatBuffer.wrap(t), longArrayOf(1, 3, 224, 224)).use { x ->
            scene.run(mapOf("x" to x)).use { r ->
                @Suppress("UNCHECKED_CAST") val f = (r[0].value as Array<FloatArray>)[0]
                return JSONArray().apply { f.forEach { put((it * 1e5).roundToInt() / 1e5) } }
            }
        }
    }

    /** Αποτύπωμα 9x8 (dHash) και μέσο χρώμα, για τις παρόμοιες λήψεις. */
    private fun hash(b: Bitmap): JSONArray {
        val w = b.width; val h = b.height; val px = IntArray(w * h); b.getPixels(px, 0, w, 0, 0, w, h)
        val sum = Array(72) { DoubleArray(4) }
        for (y in 0 until h) for (x in 0 until w) {
            val c = sum[y * 8 / h * 9 + x * 9 / w]; val p = px[y * w + x]
            c[0] += (p shr 16 and 255).toDouble(); c[1] += (p shr 8 and 255).toDouble(); c[2] += (p and 255).toDouble(); c[3] += 1.0
        }
        val m = sum.map { c -> DoubleArray(3) { c[it] / max(1.0, c[3]) } }; val l = m.map { it[0] * .3 + it[1] * .59 + it[2] * .11 }
        val bits = IntArray(2)
        for (i in 0 until 64) { val o = i + i / 8; if (l[o] > l[o + 1]) bits[i / 32] = bits[i / 32] or (1 shl (i and 31)) }
        return JSONArray().put(bits[0]).put(bits[1]).apply { for (k in 0..2) put(m.sumOf { it[k] / 72 }.roundToInt()) }
    }

    companion object {
        /** Αποκωδικοποιεί απευθείας σε μικρό μέγεθος (και HEIC), με σωστό προσανατολισμό. */
        fun decode(ctx: Context, uri: Uri, side: Int): Bitmap = ImageDecoder.decodeBitmap(ImageDecoder.createSource(ctx.contentResolver, uri)) { d, info, _ ->
            val k = side.toFloat() / max(info.size.width, info.size.height)
            if (k < 1) d.setTargetSize(max(1, (info.size.width * k).roundToInt()), max(1, (info.size.height * k).roundToInt()))
            d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }.let { if (it.config == Bitmap.Config.ARGB_8888) it else it.copy(Bitmap.Config.ARGB_8888, false) }

        fun saveThumb(b: Bitmap, f: File) {
            val k = 320f / max(b.width, b.height)
            val s = if (k < 1) Bitmap.createScaledBitmap(b, max(1, (b.width * k).roundToInt()), max(1, (b.height * k).roundToInt()), true) else b
            val tmp = File(f.path + ".tmp"); tmp.outputStream().use { s.compress(Bitmap.CompressFormat.JPEG, 80, it) }; tmp.renameTo(f)
        }
    }
}
