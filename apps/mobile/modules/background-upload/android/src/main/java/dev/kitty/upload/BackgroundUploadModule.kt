package dev.kitty.upload

import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.workDataOf
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class BackgroundUploadModule : Module() {
  private val manager: WorkManager
    get() = WorkManager.getInstance(appContext.reactContext ?: throw Exceptions.ReactContextLost())

  override fun definition() = ModuleDefinition {
    Name("BackgroundUpload")

    AsyncFunction("enqueue") { id: String, url: String, fields: Map<String, String>, path: String ->
      val request = OneTimeWorkRequestBuilder<UploadWorker>()
        .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
        .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
        .setInputData(workDataOf("url" to url, "fields" to JSONObject(fields).toString(), "path" to path))
        .build()
      manager.enqueueUniqueWork("receipt-$id", ExistingWorkPolicy.REPLACE, request).result.get()
      // The lambda's last value is the JS result, and WorkManager's state cannot cross.
      Unit
    }

    AsyncFunction("status") { id: String ->
      val info = manager.getWorkInfosForUniqueWork("receipt-$id").get().firstOrNull()
      when (info?.state) {
        null -> "unknown"
        WorkInfo.State.SUCCEEDED -> "succeeded"
        WorkInfo.State.FAILED, WorkInfo.State.CANCELLED -> "failed"
        else -> "pending"
      }
    }

    AsyncFunction("cancel") { id: String ->
      manager.cancelUniqueWork("receipt-$id").result.get()
      Unit
    }
  }
}
