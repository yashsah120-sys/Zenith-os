package com.example.data

import com.google.firebase.Timestamp
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject

class ZenithMailRepository(
    private val db: FirebaseFirestore,
    private val auth: FirebaseAuth,
) {
  companion object {
    val HANDLE_REGEX = Regex("^[a-z0-9][a-z0-9_\\-]{2,31}$")

    fun normalizeHandleLookup(raw: String?): String {
      var s = (raw ?: "").trim().lowercase()
      if (s.startsWith("@")) s = s.drop(1)
      if (s.contains("<") && s.contains(">")) {
        val inner = s.substringAfter("<").substringBefore(">").trim()
        if (inner.isNotEmpty()) s = inner
      }
      if (s.contains("@")) {
        s = s.substringBefore("@")
      }
      return s.trim()
    }

    fun sanitizeCandidate(raw: String?): String {
      val base = normalizeHandleLookup(raw)
          .replace(Regex("[.\\s]+"), "_")
          .replace(Regex("[^a-z0-9_\\-]"), "")
          .trim('_', '-')
      return base.take(32)
    }
  }

  private fun requireUser() =
      auth.currentUser
          ?: throw IllegalStateException("Sign in with Google first to use Zenith Mail.")

  private fun cleanId(raw: String?, fallback: String): String {
    val cleaned = (raw ?: "").trim().replace(Regex("[^a-zA-Z0-9_\\-]"), "_")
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
    if (obj.has("zenithId") && !obj.has("address")) {
      obj.put("address", "${obj.optString("zenithId")}@zenithos")
    }
    return obj
  }

  private fun displayNameForCurrentUser(): String {
    val user = requireUser()
    return user.displayName?.trim()?.takeIf { it.isNotEmpty() }?.take(120)
        ?: user.email?.substringBefore('@')?.trim()?.takeIf { it.isNotEmpty() }?.take(120)
        ?: "Zenith User"
  }

  private fun candidateHandlesForCurrentUser(preferredRaw: String): List<String> {
    val user = requireUser()
    val uidSuffix = user.uid.lowercase().replace(Regex("[^a-z0-9]"), "").take(6).ifEmpty { "user" }
    val out = linkedSetOf<String>()

    val pref = sanitizeCandidate(preferredRaw)
    if (HANDLE_REGEX.matches(pref)) out.add(pref)

    val emailBase = sanitizeCandidate(user.email?.substringBefore('@'))
    if (HANDLE_REGEX.matches(emailBase)) {
      out.add(emailBase)
      val withUid = "${emailBase.take(24)}_$uidSuffix"
      if (HANDLE_REGEX.matches(withUid)) out.add(withUid)
    }

    val nameBase = sanitizeCandidate(user.displayName)
    if (HANDLE_REGEX.matches(nameBase)) {
      out.add(nameBase)
      val withUid = "${nameBase.take(24)}_$uidSuffix"
      if (HANDLE_REGEX.matches(withUid)) out.add(withUid)
    }

    val fallback = "zenith_$uidSuffix"
    if (HANDLE_REGEX.matches(fallback)) out.add(fallback)
    out.add("u_${uidSuffix}_${System.currentTimeMillis().toString(36).takeLast(4)}")
    return out.toList()
  }

  suspend fun ensureAccount(preferredHandleRaw: String = ""): Result<JSONObject> {
    var path = "zenith_accounts"
    return try {
      val user = requireUser()
      val uid = user.uid
      path = "zenith_accounts/$uid"
      val accRef = db.collection("zenith_accounts").document(uid)
      val accSnap = accRef.get().awaitTask()

      val displayName = displayNameForCurrentUser()
      val photoUrl = user.photoUrl?.toString()?.take(1024) ?: ""

      if (accSnap.exists()) {
        val currentHandle = accSnap.getString("zenithId") ?: ""
        if (HANDLE_REGEX.matches(currentHandle)) {
          val idRef = db.collection("zenith_ids").document(currentHandle)
          val idSnap = idRef.get().awaitTask()
          if (!idSnap.exists()) {
            val handleMap = buildMap<String, Any> {
              put("zenithId", currentHandle)
              put("ownerUid", uid)
              put("displayName", displayName)
              if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
              put("visibility", "public")
              put("createdAt", FieldValue.serverTimestamp())
              put("updatedAt", FieldValue.serverTimestamp())
            }
            idRef.set(handleMap).awaitTask()
          }
          val out = docToJson(accSnap)
          out.put("address", "$currentHandle@zenithos")
          return Result.success(out)
        }
      }

      var chosenHandle: String? = null
      for (candidate in candidateHandlesForCurrentUser(preferredHandleRaw)) {
        val snap = db.collection("zenith_ids").document(candidate).get().awaitTask()
        if (!snap.exists() || snap.getString("ownerUid") == uid) {
          chosenHandle = candidate
          break
        }
      }
      if (chosenHandle == null) {
        val rnd = "zen_${user.uid.lowercase().replace(Regex("[^a-z0-9]"), "").take(5)}_${System.currentTimeMillis().toString(36).takeLast(5)}"
        chosenHandle = rnd.take(32)
      }

      val idRef = db.collection("zenith_ids").document(chosenHandle)
      val existingIdSnap = idRef.get().awaitTask()
      if (!existingIdSnap.exists()) {
        val idMap = buildMap<String, Any> {
          put("zenithId", chosenHandle)
          put("ownerUid", uid)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("visibility", "public")
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        idRef.set(idMap).awaitTask()
      } else {
        val patch = buildMap<String, Any> {
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("visibility", "public")
          put("updatedAt", FieldValue.serverTimestamp())
        }
        idRef.update(patch).awaitTask()
      }

      if (!accSnap.exists()) {
        val accMap = buildMap<String, Any> {
          put("uid", uid)
          put("zenithId", chosenHandle)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        accRef.set(accMap).awaitTask()
      } else {
        val patch = buildMap<String, Any> {
          put("zenithId", chosenHandle)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        accRef.update(patch).awaitTask()
      }

      Result.success(docToJson(accRef.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun claimUserId(newHandleRaw: String): Result<JSONObject> {
    var path = "zenith_ids"
    return try {
      val user = requireUser()
      val uid = user.uid
      val handle = normalizeHandleLookup(newHandleRaw)
      require(HANDLE_REGEX.matches(handle)) {
        "Zenith User ID must be 3–32 characters using lowercase letters, digits, '-' or '_'."
      }
      path = "zenith_ids/$handle"

      val displayName = displayNameForCurrentUser()
      val photoUrl = user.photoUrl?.toString()?.take(1024) ?: ""

      val idRef = db.collection("zenith_ids").document(handle)
      val existingId = idRef.get().awaitTask()
      if (existingId.exists() && existingId.getString("ownerUid") != uid) {
        throw IllegalStateException("Zenith User ID \"$handle@zenithos\" is already claimed by someone else.")
      }

      val accRef = db.collection("zenith_accounts").document(uid)
      val existingAcc = accRef.get().awaitTask()
      val oldHandle = existingAcc.getString("zenithId")?.takeIf { it.isNotBlank() && it != handle }

      if (!existingId.exists()) {
        val idMap = buildMap<String, Any> {
          put("zenithId", handle)
          put("ownerUid", uid)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("visibility", "public")
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        idRef.set(idMap).awaitTask()
      } else {
        val patch = buildMap<String, Any> {
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("visibility", "public")
          put("updatedAt", FieldValue.serverTimestamp())
        }
        idRef.update(patch).awaitTask()
      }

      if (!existingAcc.exists()) {
        val accMap = buildMap<String, Any> {
          put("uid", uid)
          put("zenithId", handle)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("createdAt", FieldValue.serverTimestamp())
          put("updatedAt", FieldValue.serverTimestamp())
        }
        accRef.set(accMap).awaitTask()
      } else {
        val patch = buildMap<String, Any> {
          put("zenithId", handle)
          put("displayName", displayName)
          if (photoUrl.isNotEmpty()) put("photoUrl", photoUrl)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        accRef.update(patch).awaitTask()
      }

      if (oldHandle != null) {
        runCatching {
          val oldRef = db.collection("zenith_ids").document(oldHandle)
          val oldSnap = oldRef.get().awaitTask()
          if (oldSnap.exists() && oldSnap.getString("ownerUid") == uid) {
            oldRef.delete().awaitTask()
          }
        }
      }

      Result.success(docToJson(accRef.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, path)
      Result.failure(e)
    }
  }

  suspend fun lookupUser(queryRaw: String): Result<JSONObject?> {
    var path = "zenith_ids"
    return try {
      requireUser()
      val handle = normalizeHandleLookup(queryRaw)
      if (!HANDLE_REGEX.matches(handle)) return Result.success(null)
      path = "zenith_ids/$handle"
      val snap = db.collection("zenith_ids").document(handle).get().awaitTask()
      Result.success(if (snap.exists()) docToJson(snap) else null)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.GET, path)
      Result.failure(e)
    }
  }

  suspend fun listDirectory(): Result<JSONArray> {
    val path = "zenith_ids"
    return try {
      requireUser()
      val snap = db.collection("zenith_ids").whereEqualTo("visibility", "public").get().awaitTask()
      val items = snap.documents.map { docToJson(it) }.sortedBy { it.optString("zenithId") }
      val arr = JSONArray()
      items.forEach { arr.put(it) }
      Result.success(arr)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.LIST, path)
      Result.failure(e)
    }
  }

  suspend fun sendMessage(payloadJson: String): Result<JSONObject> {
    var path = "mail_inbox"
    return try {
      val user = requireUser()
      val senderUid = user.uid
      val senderAcc = ensureAccount().getOrThrow()
      val senderHandle = senderAcc.optString("zenithId")
      val senderName = senderAcc.optString("displayName").ifEmpty { displayNameForCurrentUser() }

      val input = JSONObject(payloadJson)
      val rawRecipient = input.optString("to").ifEmpty { input.optString("recipientZenithId") }
      val rcptHandle = normalizeHandleLookup(rawRecipient)
      require(HANDLE_REGEX.matches(rcptHandle)) {
        "Enter a valid recipient Zenith User ID (e.g. username or username@zenithos)."
      }

      val rcptSnap = db.collection("zenith_ids").document(rcptHandle).get().awaitTask()
      if (!rcptSnap.exists()) {
        throw IllegalStateException("No Zenith OS user found for \"$rcptHandle@zenithos\".")
      }
      val recipientUid = rcptSnap.getString("ownerUid")
          ?.takeIf { it.isNotBlank() }
          ?: throw IllegalStateException("Recipient account has no active owner.")
      val recipientName = rcptSnap.getString("displayName")?.take(120) ?: rcptHandle

      val subject = input.optString("subject", "(No Subject)").trim().ifEmpty { "(No Subject)" }.take(300)
      val body = input.optString("body", "").take(120000)
      val attachmentName = input.optString("attachmentName", "").take(160)
      val attachmentJson = input.optString("attachmentJson", "").take(250000)
      val msgId = cleanId(
          input.optString("messageId"),
          "mail_${System.currentTimeMillis().toString(36)}_${senderUid.take(4)}",
      )
      path = "mail_inbox/$msgId"

      val inboxMap = buildMap<String, Any> {
        put("messageId", msgId)
        put("senderUid", senderUid)
        put("senderZenithId", senderHandle)
        put("senderName", senderName)
        put("recipientUid", recipientUid)
        put("recipientZenithId", rcptHandle)
        put("recipientName", recipientName)
        put("subject", subject)
        put("body", body)
        put("folder", "inbox")
        put("read", false)
        put("starred", false)
        if (attachmentName.isNotEmpty()) put("attachmentName", attachmentName)
        if (attachmentJson.isNotEmpty()) put("attachmentJson", attachmentJson)
        put("createdAt", FieldValue.serverTimestamp())
        put("updatedAt", FieldValue.serverTimestamp())
      }
      db.collection("mail_inbox").document(msgId).set(inboxMap).awaitTask()

      val sentRef = db.collection("users").document(senderUid).collection("sent_mail").document(msgId)
      val sentMap = buildMap<String, Any> {
        put("messageId", msgId)
        put("senderUid", senderUid)
        put("senderZenithId", senderHandle)
        put("senderName", senderName)
        put("recipientUid", recipientUid)
        put("recipientZenithId", rcptHandle)
        put("recipientName", recipientName)
        put("subject", subject)
        put("body", body)
        put("folder", "sent")
        put("read", true)
        put("starred", false)
        if (attachmentName.isNotEmpty()) put("attachmentName", attachmentName)
        if (attachmentJson.isNotEmpty()) put("attachmentJson", attachmentJson)
        put("createdAt", FieldValue.serverTimestamp())
        put("updatedAt", FieldValue.serverTimestamp())
      }
      sentRef.set(sentMap).awaitTask()

      Result.success(docToJson(sentRef.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.CREATE, path)
      Result.failure(e)
    }
  }

  suspend fun fetchMailboxes(): Result<JSONObject> {
    var path = "mail_inbox"
    return try {
      val uid = requireUser().uid
      val inboxSnap = db.collection("mail_inbox").whereEqualTo("recipientUid", uid).get().awaitTask()
      path = "users/$uid/sent_mail"
      val sentSnap = db.collection("users").document(uid).collection("sent_mail").get().awaitTask()

      val inboxArr = JSONArray()
      inboxSnap.documents.forEach { inboxArr.put(docToJson(it)) }
      val sentArr = JSONArray()
      sentSnap.documents.forEach { sentArr.put(docToJson(it)) }

      Result.success(
          JSONObject().apply {
            put("inbox", inboxArr)
            put("sent", sentArr)
          }
      )
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.LIST, path)
      Result.failure(e)
    }
  }

  suspend fun updateInboxMessage(messageIdRaw: String, patchJson: String): Result<JSONObject> {
    var path = "mail_inbox"
    return try {
      requireUser()
      val msgId = cleanId(messageIdRaw, "")
      require(msgId.isNotEmpty()) { "Invalid messageId" }
      path = "mail_inbox/$msgId"
      val input = JSONObject(patchJson)
      val ref = db.collection("mail_inbox").document(msgId)
      val patch = buildMap<String, Any> {
        if (input.has("folder")) put("folder", input.optString("folder", "inbox"))
        if (input.has("read")) put("read", input.optBoolean("read", true))
        if (input.has("starred")) put("starred", input.optBoolean("starred", false))
        put("updatedAt", FieldValue.serverTimestamp())
      }
      ref.update(patch).awaitTask()
      Result.success(docToJson(ref.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, path)
      Result.failure(e)
    }
  }

  suspend fun deleteInboxMessage(messageIdRaw: String): Result<Unit> {
    var path = "mail_inbox"
    return try {
      requireUser()
      val msgId = cleanId(messageIdRaw, "")
      require(msgId.isNotEmpty()) { "Invalid messageId" }
      path = "mail_inbox/$msgId"
      db.collection("mail_inbox").document(msgId).delete().awaitTask()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, path)
      Result.failure(e)
    }
  }

  suspend fun updateSentMessage(messageIdRaw: String, patchJson: String): Result<JSONObject> {
    var path = "users"
    return try {
      val uid = requireUser().uid
      val msgId = cleanId(messageIdRaw, "")
      require(msgId.isNotEmpty()) { "Invalid messageId" }
      path = "users/$uid/sent_mail/$msgId"
      val input = JSONObject(patchJson)
      val ref = db.collection("users").document(uid).collection("sent_mail").document(msgId)
      val patch = buildMap<String, Any> {
        if (input.has("folder")) put("folder", input.optString("folder", "sent"))
        if (input.has("read")) put("read", input.optBoolean("read", true))
        if (input.has("starred")) put("starred", input.optBoolean("starred", false))
        put("updatedAt", FieldValue.serverTimestamp())
      }
      ref.update(patch).awaitTask()
      Result.success(docToJson(ref.get().awaitTask()))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, path)
      Result.failure(e)
    }
  }

  suspend fun deleteSentMessage(messageIdRaw: String): Result<Unit> {
    var path = "users"
    return try {
      val uid = requireUser().uid
      val msgId = cleanId(messageIdRaw, "")
      require(msgId.isNotEmpty()) { "Invalid messageId" }
      path = "users/$uid/sent_mail/$msgId"
      db.collection("users").document(uid).collection("sent_mail").document(msgId).delete().awaitTask()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, path)
      Result.failure(e)
    }
  }

  fun observeInbox(
      onUpdate: (JSONArray) -> Unit,
      onError: (String) -> Unit,
  ): ListenerRegistration? {
    val uid = auth.currentUser?.uid ?: return null
    return db.collection("mail_inbox")
        .whereEqualTo("recipientUid", uid)
        .addSnapshotListener { snap, err ->
          if (err != null) {
            onError(err.message ?: "Mail inbox listener error")
            return@addSnapshotListener
          }
          val arr = JSONArray()
          snap?.documents?.forEach { arr.put(docToJson(it)) }
          onUpdate(arr)
        }
  }
}
