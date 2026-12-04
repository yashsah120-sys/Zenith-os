package com.example.data

import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import java.util.Date
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

class SyncShareRepository(
    private val db: FirebaseFirestore,
    private val auth: FirebaseAuth,
) {
  private fun requireUserId(): String {
    val uid = auth.currentUser?.uid
    if (uid.isNullOrBlank()) {
      throw IllegalStateException("Google Sign-In is required for Cloud Sync and Beam Share.")
    }
    return uid
  }

  private fun cleanId(raw: String, fallback: String): String {
    val cleaned = raw.trim().replace(Regex("[^a-zA-Z0-9_\\-]"), "_")
    return cleaned.takeIf { it.isNotEmpty() }?.take(120) ?: fallback
  }

  private fun docToJson(doc: DocumentSnapshot): JSONObject {
    val obj = JSONObject()
    val data = doc.data ?: return obj
    for ((k, v) in data) {
      when (v) {
        is Timestamp -> obj.put(k, v.toDate().time)
        is List<*> -> obj.put(k, JSONArray(v))
        is Map<*, *> -> obj.put(k, JSONObject(v))
        else -> if (v != null) obj.put(k, v)
      }
    }
    if (!obj.has("id")) obj.put("id", doc.id)
    return obj
  }

  suspend fun registerDevice(deviceJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val input = JSONObject(deviceJson)
      val deviceId = cleanId(input.optString("deviceId"), "dev_${System.currentTimeMillis()}")
      path = "users/$uid/devices/$deviceId"
      val ref = db.collection("users").document(uid).collection("devices").document(deviceId)
      val existing = ref.get().awaitTask()

      val name = input.optString("name", "Android Device").trim().ifEmpty { "Android Device" }.take(80)
      val platform = input.optString("platform", "Android").trim().ifEmpty { "Android" }.take(40)
      val pairingVerified = input.optBoolean("pairingVerified", true)
      val syncEpoch = input.optLong("syncEpoch", 1L).coerceAtLeast(0L)

      if (!existing.exists()) {
        val createMap = buildMap<String, Any> {
          put("deviceId", deviceId)
          put("userId", uid)
          put("name", name)
          put("platform", platform)
          put("revoked", false)
          put("pairingVerified", pairingVerified)
          put("syncEpoch", syncEpoch)
          put("lastSeenAt", FieldValue.serverTimestamp())
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.set(createMap).awaitTask()
      } else {
        val revoked = existing.getBoolean("revoked") ?: false
        val updateMap = buildMap<String, Any> {
          put("name", name)
          put("platform", platform)
          put("revoked", revoked)
          put("pairingVerified", pairingVerified)
          put("syncEpoch", syncEpoch)
          put("lastSeenAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.update(updateMap).awaitTask()
      }
      val fresh = ref.get().awaitTask()
      Result.success(docToJson(fresh))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun listDevices(): Result<JSONArray> {
    var path = "users"
    return try {
      val uid = requireUserId()
      path = "users/$uid/devices"
      val snap = db.collection("users").document(uid).collection("devices").get().awaitTask()
      val arr = JSONArray()
      snap.documents.forEach { arr.put(docToJson(it)) }
      Result.success(arr)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.LIST, path)
      Result.failure(e)
    }
  }

  suspend fun setDeviceRevoked(deviceIdRaw: String, revoked: Boolean): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val deviceId = cleanId(deviceIdRaw, "")
      require(deviceId.isNotEmpty()) { "Invalid deviceId" }
      path = "users/$uid/devices/$deviceId"
      val ref = db.collection("users").document(uid).collection("devices").document(deviceId)
      ref.update(
          mapOf(
              "revoked" to revoked,
              "lastSeenAt" to FieldValue.serverTimestamp(),
              "updatedAt" to FieldValue.serverTimestamp(),
          )
      ).awaitTask()
      Result.success(JSONObject().apply {
        put("deviceId", deviceId)
        put("revoked", revoked)
      })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, path)
      Result.failure(e)
    }
  }

  suspend fun saveSyncState(stateJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val docId = "default"
      path = "users/$uid/sync_state/$docId"
      val input = JSONObject(stateJson)
      val ref = db.collection("users").document(uid).collection("sync_state").document(docId)
      val existing = ref.get().awaitTask()
      val syncEpoch = input.optLong("syncEpoch", 1L).coerceAtLeast(0L)
      val paused = input.optBoolean("paused", false)
      val selectiveSyncJson = input.optString("selectiveSyncJson", "{}").take(4096)
      val lastSyncDeviceId = input.optString("lastSyncDeviceId", "").take(128)

      if (!existing.exists()) {
        val createMap = buildMap<String, Any> {
          put("docId", docId)
          put("userId", uid)
          put("syncEpoch", syncEpoch)
          put("paused", paused)
          put("selectiveSyncJson", selectiveSyncJson)
          if (lastSyncDeviceId.isNotEmpty()) put("lastSyncDeviceId", lastSyncDeviceId)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.set(createMap).awaitTask()
      } else {
        val existingEpoch = existing.getLong("syncEpoch") ?: 0L
        val updateMap = buildMap<String, Any> {
          put("syncEpoch", maxOf(existingEpoch, syncEpoch))
          put("paused", paused)
          put("selectiveSyncJson", selectiveSyncJson)
          if (lastSyncDeviceId.isNotEmpty()) put("lastSyncDeviceId", lastSyncDeviceId)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.update(updateMap).awaitTask()
      }
      Result.success(docToJson(ref.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun pullAllSyncData(): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      path = "users/$uid"
      val userDoc = db.collection("users").document(uid)
      val stateSnap = userDoc.collection("sync_state").document("default").get().awaitTask()
      val devicesSnap = userDoc.collection("devices").get().awaitTask()
      val itemsSnap = userDoc.collection("sync_items").get().awaitTask()
      val historySnap = userDoc.collection("sync_history").get().awaitTask()
      val vaultMetaSnap = userDoc.collection("vault_meta").document("default").get().awaitTask()
      val vaultSnap = userDoc.collection("vault").get().awaitTask()

      val out = JSONObject().apply {
        put("syncState", if (stateSnap.exists()) docToJson(stateSnap) else JSONObject.NULL)
        put("devices", JSONArray().apply { devicesSnap.documents.forEach { put(docToJson(it)) } })
        put("items", JSONArray().apply { itemsSnap.documents.forEach { put(docToJson(it)) } })
        put("history", JSONArray().apply { historySnap.documents.forEach { put(docToJson(it)) } })
        put("vaultMeta", if (vaultMetaSnap.exists()) docToJson(vaultMetaSnap) else JSONObject.NULL)
        put("vaultEntries", JSONArray().apply { vaultSnap.documents.forEach { put(docToJson(it)) } })
      }
      Result.success(out)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.GET, path)
      Result.failure(e)
    }
  }

  suspend fun pushSyncItem(itemJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val input = JSONObject(itemJson)
      val itemId = cleanId(input.optString("itemId"), "item_${System.currentTimeMillis()}")
      path = "users/$uid/sync_items/$itemId"
      val ref = db.collection("users").document(uid).collection("sync_items").document(itemId)
      val existing = ref.get().awaitTask()

      val category = input.optString("category", "settings")
      val scopeKey = input.optString("scopeKey", itemId).take(160)
      val revision = input.optLong("revision", 1L).coerceAtLeast(1L)
      val hash = input.optString("hash", "none").take(128)
      val payloadJson = input.optString("payloadJson", "{}").take(420000)
      val previousJson = input.optString("previousJson", "").take(200000)
      val deviceId = cleanId(input.optString("deviceId"), "dev")
      val deleted = input.optBoolean("deleted", false)
      val clientUpdatedAt = input.optLong("clientUpdatedAt", System.currentTimeMillis()).coerceAtLeast(0L)

      if (!existing.exists()) {
        val createMap = buildMap<String, Any> {
          put("itemId", itemId)
          put("category", category)
          put("scopeKey", scopeKey)
          put("revision", revision)
          put("hash", hash)
          put("payloadJson", payloadJson)
          if (previousJson.isNotEmpty()) put("previousJson", previousJson)
          put("deviceId", deviceId)
          put("deleted", deleted)
          put("clientUpdatedAt", clientUpdatedAt)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.set(createMap).awaitTask()
      } else {
        val updateMap = buildMap<String, Any> {
          put("revision", revision)
          put("hash", hash)
          put("payloadJson", payloadJson)
          if (previousJson.isNotEmpty()) put("previousJson", previousJson)
          put("deviceId", deviceId)
          put("deleted", deleted)
          put("clientUpdatedAt", clientUpdatedAt)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.update(updateMap).awaitTask()
      }
      Result.success(JSONObject().apply { put("itemId", itemId); put("ok", true) })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun logSyncHistory(entryJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val input = JSONObject(entryJson)
      val entryId = cleanId(input.optString("entryId"), "hist_${System.currentTimeMillis()}")
      path = "users/$uid/sync_history/$entryId"
      val ref = db.collection("users").document(uid).collection("sync_history").document(entryId)
      val createMap = buildMap<String, Any> {
        put("entryId", entryId)
        put("deviceId", cleanId(input.optString("deviceId"), "dev"))
        put("deviceName", input.optString("deviceName", "Android Device").take(80).ifEmpty { "Android Device" })
        put("status", input.optString("status", "success"))
        put("summary", input.optString("summary", "").take(500))
        put("itemsPushed", input.optLong("itemsPushed", 0L).coerceAtLeast(0L))
        put("itemsPulled", input.optLong("itemsPulled", 0L).coerceAtLeast(0L))
        put("conflictsCount", input.optLong("conflictsCount", 0L).coerceAtLeast(0L))
        put("createdAt", FieldValue.serverTimestamp())
      }
      ref.set(createMap).awaitTask()
      Result.success(JSONObject().apply { put("entryId", entryId); put("ok", true) })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, path)
      Result.failure(e)
    }
  }

  suspend fun saveVaultMeta(metaJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val metaId = "default"
      path = "users/$uid/vault_meta/$metaId"
      val input = JSONObject(metaJson)
      val ref = db.collection("users").document(uid).collection("vault_meta").document(metaId)
      val existing = ref.get().awaitTask()

      val keyVersion = input.optLong("keyVersion", 2L).coerceAtLeast(1L)
      val primaryVerifier = input.optString("primaryVerifier", "").take(2048)
      val recoveryVerifier = input.optString("recoveryVerifier", "").take(2048)
      val wrappedDekPrimary = input.optString("wrappedDekPrimary", "").take(4096)
      val wrappedDekRecovery = input.optString("wrappedDekRecovery", "").take(4096)
      val deviceId = cleanId(input.optString("deviceId"), "dev")

      if (!existing.exists()) {
        val createMap = buildMap<String, Any> {
          put("metaId", metaId)
          put("keyVersion", keyVersion)
          put("primaryVerifier", primaryVerifier)
          put("recoveryVerifier", recoveryVerifier)
          put("wrappedDekPrimary", wrappedDekPrimary)
          put("wrappedDekRecovery", wrappedDekRecovery)
          put("deviceId", deviceId)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.set(createMap).awaitTask()
      } else {
        val updateMap = buildMap<String, Any> {
          put("keyVersion", keyVersion)
          put("primaryVerifier", primaryVerifier)
          put("recoveryVerifier", recoveryVerifier)
          put("wrappedDekPrimary", wrappedDekPrimary)
          put("wrappedDekRecovery", wrappedDekRecovery)
          put("deviceId", deviceId)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.update(updateMap).awaitTask()
      }
      Result.success(JSONObject().apply { put("metaId", metaId); put("ok", true) })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun saveVaultEntry(entryJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUserId()
      val input = JSONObject(entryJson)
      val entryId = cleanId(input.optString("entryId"), "vault_${System.currentTimeMillis()}")
      path = "users/$uid/vault/$entryId"
      val ref = db.collection("users").document(uid).collection("vault").document(entryId)
      val existing = ref.get().awaitTask()

      val keyVersion = input.optLong("keyVersion", 2L).coerceAtLeast(1L)
      val salt = input.optString("salt", "").take(512)
      val iv = input.optString("iv", "").take(512)
      val cipher = input.optString("cipher", "").take(65536)
      val deviceId = cleanId(input.optString("deviceId"), "dev")
      val deleted = input.optBoolean("deleted", false)
      val clientUpdatedAt = input.optLong("clientUpdatedAt", System.currentTimeMillis()).coerceAtLeast(0L)

      if (!existing.exists()) {
        val createMap = buildMap<String, Any> {
          put("entryId", entryId)
          put("keyVersion", keyVersion)
          put("salt", salt)
          put("iv", iv)
          put("cipher", cipher)
          put("deviceId", deviceId)
          put("deleted", deleted)
          put("clientUpdatedAt", clientUpdatedAt)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.set(createMap).awaitTask()
      } else {
        val updateMap = buildMap<String, Any> {
          put("keyVersion", keyVersion)
          put("salt", salt)
          put("iv", iv)
          put("cipher", cipher)
          put("deviceId", deviceId)
          put("deleted", deleted)
          put("clientUpdatedAt", clientUpdatedAt)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        ref.update(updateMap).awaitTask()
      }
      Result.success(JSONObject().apply { put("entryId", entryId); put("ok", true) })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun createShareSession(sessionJson: String): Result<JSONObject> {
    var path = "share_sessions"
    return try {
      val uid = requireUserId()
      val input = JSONObject(sessionJson)
      val sessionId = cleanId(input.optString("sessionId"), "shr_${System.currentTimeMillis()}")
      require(sessionId.length >= 8) { "sessionId must be at least 8 characters." }
      path = "share_sessions/$sessionId"
      val ttlMs = input.optLong("ttlMs", 600_000L).coerceIn(30_000L, 3_600_000L)
      val expiresAt = Timestamp(Date(System.currentTimeMillis() + ttlMs))

      val createMap = buildMap<String, Any> {
        put("sessionId", sessionId)
        val pch = input.optString("pairingCodeHash", "").take(128)
        if (pch.isNotEmpty()) put("pairingCodeHash", pch)
        put("senderUid", uid)
        put("senderName", input.optString("senderName", "Zenith Device").take(120).ifEmpty { "Zenith Device" })
        put("senderDeviceId", cleanId(input.optString("senderDeviceId"), "dev"))
        put("participantUids", listOf(uid))
        put("transportMode", input.optString("transportMode", "pending"))
        put("status", input.optString("status", "waiting"))
        put("manifestJson", input.optString("manifestJson", "[]").take(120000))
        val offerSdp = input.optString("offerSdp", "").take(65536)
        if (offerSdp.isNotEmpty()) put("offerSdp", offerSdp)
        val senderIce = input.optString("senderIceJson", "").take(65536)
        if (senderIce.isNotEmpty()) put("senderIceJson", senderIce)
        put("expiresAt", expiresAt)
        put("createdAt", FieldValue.serverTimestamp())
        put("updatedAt", FieldValue.serverTimestamp())
      }
      val ref = db.collection("share_sessions").document(sessionId)
      ref.set(createMap).awaitTask()
      Result.success(docToJson(ref.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, path)
      Result.failure(e)
    }
  }

  suspend fun getShareSession(sessionIdRaw: String): Result<JSONObject?> {
    var path = "share_sessions"
    return try {
      requireUserId()
      val sessionId = cleanId(sessionIdRaw, "")
      require(sessionId.length >= 8) { "Invalid sessionId" }
      path = "share_sessions/$sessionId"
      val snap = db.collection("share_sessions").document(sessionId).get().awaitTask()
      Result.success(if (snap.exists()) docToJson(snap) else null)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.GET, path)
      Result.failure(e)
    }
  }

  suspend fun updateShareSession(sessionIdRaw: String, patchJson: String): Result<JSONObject> {
    var path = "share_sessions"
    return try {
      val uid = requireUserId()
      val sessionId = cleanId(sessionIdRaw, "")
      require(sessionId.length >= 8) { "Invalid sessionId" }
      path = "share_sessions/$sessionId"
      val input = JSONObject(patchJson)
      val ref = db.collection("share_sessions").document(sessionId)

      val updates = buildMap<String, Any> {
        if (input.has("receiverUid")) {
          val rawReceiverUid = input.optString("receiverUid", "").trim()
          val resolvedUid = if (rawReceiverUid.isEmpty() || rawReceiverUid == "null") uid else rawReceiverUid
          put("receiverUid", resolvedUid)
        }
        if (input.has("receiverName")) {
          val rawName = input.optString("receiverName", "").trim().ifEmpty { "Zenith Peer" }.take(120)
          put("receiverName", rawName)
        }
        if (input.has("receiverDeviceId")) put("receiverDeviceId", cleanId(input.optString("receiverDeviceId"), "dev"))
        if (input.has("participantUids")) {
          val arr = input.optJSONArray("participantUids")
          if (arr != null) {
            val deduped = linkedSetOf<String>()
            for (i in 0 until arr.length()) {
              val item = arr.optString(i, "").trim()
              if (item.isNotEmpty() && item != "null") deduped.add(item)
            }
            if (input.has("receiverUid")) deduped.add(uid)
            put("participantUids", deduped.take(2))
          }
        }
        if (input.has("transportMode")) put("transportMode", input.optString("transportMode", "pending"))
        if (input.has("status")) put("status", input.optString("status", "waiting"))
        if (input.has("manifestJson")) put("manifestJson", input.optString("manifestJson", "[]").take(120000))
        if (input.has("offerSdp")) put("offerSdp", input.optString("offerSdp", "").take(65536))
        if (input.has("answerSdp")) put("answerSdp", input.optString("answerSdp", "").take(65536))
        if (input.has("senderIceJson")) put("senderIceJson", input.optString("senderIceJson", "").take(65536))
        if (input.has("receiverIceJson")) put("receiverIceJson", input.optString("receiverIceJson", "").take(65536))
        put("updatedAt", FieldValue.serverTimestamp())
      }
      ref.update(updates).awaitTask()
      Result.success(docToJson(ref.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, path)
      Result.failure(e)
    }
  }

  fun observeShareSession(
      sessionIdRaw: String,
      onUpdate: (JSONObject?) -> Unit,
      onError: (String) -> Unit,
  ): ListenerRegistration? {
    val sessionId = cleanId(sessionIdRaw, "")
    if (sessionId.length < 8 || auth.currentUser == null) return null
    return db.collection("share_sessions").document(sessionId).addSnapshotListener { snap, err ->
      if (err != null) {
        onError(err.message ?: "Session listener failed")
        return@addSnapshotListener
      }
      onUpdate(if (snap != null && snap.exists()) docToJson(snap) else null)
    }
  }

  suspend fun writeRelayChunk(sessionIdRaw: String, chunkJson: String): Result<JSONObject> {
    var path = "share_sessions"
    return try {
      val uid = requireUserId()
      val sessionId = cleanId(sessionIdRaw, "")
      val input = JSONObject(chunkJson)
      val chunkId = cleanId(input.optString("chunkId"), "c_${System.currentTimeMillis()}")
      path = "share_sessions/$sessionId/relay_chunks/$chunkId"

      val partArr = input.optJSONArray("participantUids")
      val participants = linkedSetOf<String>().apply {
        if (partArr != null) {
          for (i in 0 until minOf(partArr.length(), 4)) {
            val s = partArr.optString(i, "").trim()
            if (s.isNotEmpty() && s != "null") add(s)
          }
        }
        add(uid)
      }.take(2)

      val map = buildMap<String, Any> {
        put("chunkId", chunkId)
        put("fileId", input.optString("fileId", "f1").take(128))
        put("chunkIndex", input.optLong("chunkIndex", 0L).coerceAtLeast(0L))
        put("senderUid", uid)
        put("participantUids", participants)
        put("iv", input.optString("iv", "").take(512))
        put("cipher", input.optString("cipher", "").take(300000))
        put("sha256", input.optString("sha256", "").take(128))
        put("createdAt", FieldValue.serverTimestamp())
      }
      db.collection("share_sessions").document(sessionId)
          .collection("relay_chunks").document(chunkId)
          .set(map)
          .awaitTask()
      Result.success(JSONObject().apply { put("chunkId", chunkId); put("ok", true) })
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, path)
      Result.failure(e)
    }
  }

  suspend fun listRelayChunks(sessionIdRaw: String): Result<JSONArray> {
    var path = "share_sessions"
    return try {
      val uid = requireUserId()
      val sessionId = cleanId(sessionIdRaw, "")
      path = "share_sessions/$sessionId/relay_chunks"
      val snap = db.collection("share_sessions").document(sessionId)
          .collection("relay_chunks")
          .whereArrayContains("participantUids", uid)
          .get()
          .awaitTask()
      val arr = JSONArray()
      snap.documents.forEach { arr.put(docToJson(it)) }
      Result.success(arr)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.LIST, path)
      Result.failure(e)
    }
  }

  suspend fun deleteRelayChunk(sessionIdRaw: String, chunkIdRaw: String): Result<Unit> {
    var path = "share_sessions"
    return try {
      requireUserId()
      val sessionId = cleanId(sessionIdRaw, "")
      val chunkId = cleanId(chunkIdRaw, "")
      path = "share_sessions/$sessionId/relay_chunks/$chunkId"
      db.collection("share_sessions").document(sessionId)
          .collection("relay_chunks").document(chunkId)
          .delete()
          .awaitTask()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, path)
      Result.failure(e)
    }
  }
}
