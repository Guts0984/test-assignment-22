package dev.kitty.upload

import android.content.Context
import android.net.Uri
import androidx.work.Worker
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.util.UUID

/** Sends one file as a signed multipart POST. Survives the app process being killed. */
class UploadWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  override fun doWork(): Result {
    val url = inputData.getString("url") ?: return Result.failure()
    val fields = JSONObject(inputData.getString("fields") ?: return Result.failure())
    val path = inputData.getString("path") ?: return Result.failure()
    val file = File(Uri.parse(path).path ?: return Result.failure())
    if (!file.exists()) return Result.failure()

    return try {
      val status = post(URL(url), fields, file)
      when {
        status in 200..299 -> Result.success()
        // A refused signature will not get better by retrying: the app signs a new one.
        status in 400..499 -> Result.failure()
        else -> retryOrFail()
      }
    } catch (error: IOException) {
      retryOrFail()
    }
  }

  private fun retryOrFail(): Result = if (runAttemptCount < 5) Result.retry() else Result.failure()

  private fun post(url: URL, fields: JSONObject, file: File): Int {
    val boundary = "kitty-" + UUID.randomUUID()
    val connection = url.openConnection() as HttpURLConnection
    try {
      connection.requestMethod = "POST"
      connection.doOutput = true
      connection.connectTimeout = 15000
      connection.readTimeout = 30000
      connection.setRequestProperty("Content-Type", "multipart/form-data; boundary=$boundary")
      connection.outputStream.use { out ->
        for (name in fields.keys()) {
          out.write(
            ("--$boundary\r\nContent-Disposition: form-data; name=\"$name\"\r\n\r\n" +
              "${fields.getString(name)}\r\n").toByteArray()
          )
        }
        out.write(
          ("--$boundary\r\nContent-Disposition: form-data; name=\"file\"; filename=\"receipt.jpg\"\r\n" +
            "Content-Type: image/jpeg\r\n\r\n").toByteArray()
        )
        file.inputStream().use { it.copyTo(out) }
        out.write("\r\n--$boundary--\r\n".toByteArray())
      }
      return connection.responseCode
    } finally {
      connection.disconnect()
    }
  }
}
