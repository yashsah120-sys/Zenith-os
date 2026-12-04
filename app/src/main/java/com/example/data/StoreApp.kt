package com.example.data

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp
import org.json.JSONArray
import org.json.JSONObject

@Keep
@IgnoreExtraProperties
data class StoreApp(
    @DocumentId val id: String = "",
    val appId: String = "",
    val authorUid: String = "",
    val authorName: String = "",
    val visibility: String = "public",
    val name: String = "",
    val version: String = "1.0.0",
    val category: String = "Utilities",
    val iconKey: String = "creatorhub",
    val description: String = "",
    val developer: String = "Zenith Creator",
    val developerBio: String? = null,
    val changelog: String? = null,
    val publishMethod: String = "creator_studio",
    val sourceUrl: String? = null,
    val entryHtml: String = "",
    val filesHtml: String? = null,
    val filesCss: String? = null,
    val filesJs: String? = null,
    val permissions: List<String> = emptyList(),
    val requiredServices: List<String>? = null,
    val supportedFileTypes: List<String>? = null,
    val minAetherOS: String? = null,
    val defaultWidth: Int = 640,
    val defaultHeight: Int = 480,
    val multiWindow: Boolean = false,
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null,
) {
  fun toWebJsonObject(): JSONObject {
    val resolvedId = appId.ifBlank { id }
    val updatedMs = updatedAt?.toDate()?.time ?: System.currentTimeMillis()
    val createdMs = createdAt?.toDate()?.time ?: updatedMs
    return JSONObject().apply {
      put("id", resolvedId)
      put("appId", resolvedId)
      put("authorUid", authorUid)
      put("authorName", authorName.ifBlank { developer })
      put("visibility", visibility)
      put("name", name)
      put("version", version)
      put("category", category)
      put("iconKey", iconKey)
      put("description", description)
      put("developer", developer)
      put("developerBio", developerBio ?: "")
      put("changelog", changelog ?: "Published to Zenith App Store.")
      put("publishMethod", publishMethod)
      put("sourceUrl", sourceUrl ?: "")
      put("entry", JSONObject().apply { put("html", entryHtml) })
      put(
          "files",
          JSONObject().apply {
            put("index.html", filesHtml ?: entryHtml)
            put("styles.css", filesCss ?: "")
            put("app.js", filesJs ?: "")
          },
      )
      put("permissions", JSONArray(permissions))
      put("requiredServices", JSONArray(requiredServices ?: listOf("storage", "events", "wm")))
      put("supportedFileTypes", JSONArray(supportedFileTypes ?: emptyList<String>()))
      put(
          "compatibility",
          JSONObject().apply {
            put("minAetherOS", minAetherOS ?: "27.0")
            put("platforms", JSONArray(listOf("Desktop", "Android")))
          },
      )
      put(
          "windowConfig",
          JSONObject().apply {
            put("defaultWidth", defaultWidth.coerceIn(240, 2000))
            put("defaultHeight", defaultHeight.coerceIn(200, 1600))
            put("multiWindow", multiWindow)
          },
      )
      put("publishedToStore", true)
      put("isCloudCommunity", true)
      put("createdAt", createdMs)
      put("updatedAt", updatedMs)
    }
  }

  companion object {
    private val APP_ID_REGEX = Regex("^[a-zA-Z0-9_\\-]{3,41}$")
    private val VERSION_REGEX = Regex("^\\d+\\.\\d+(\\.\\d+)?$")
    private val VALID_CATEGORIES =
        setOf("Productivity", "Utilities", "Creativity", "Education", "Entertainment")
    private val VALID_PUBLISH_METHODS =
        setOf(
            "creator_studio",
            "html_upload",
            "paste_html",
            "zip_archive",
            "vfs_file",
            "url_wrapper",
            "aetherapp_json",
        )
    private val URL_REGEX = Regex("^https?://.+", RegexOption.IGNORE_CASE)

    fun sanitizeAppId(raw: String?): String {
      val cleaned = (raw ?: "").trim().replace(Regex("[^a-zA-Z0-9_\\-]"), "_").take(41)
      require(APP_ID_REGEX.matches(cleaned)) {
        "Invalid appId. Use 3 to 41 alphanumeric, hyphen, or underscore characters."
      }
      return cleaned
    }

    fun sanitizeName(raw: String?): String {
      val clean = (raw ?: "").trim().take(80)
      require(clean.length >= 2) { "App name must be at least 2 characters." }
      return clean
    }

    fun sanitizeVersion(raw: String?): String {
      val clean = (raw ?: "1.0.0").trim().take(24)
      return if (VERSION_REGEX.matches(clean)) clean else "1.0.0"
    }

    fun sanitizeCategory(raw: String?): String {
      val clean = (raw ?: "").trim()
      return if (clean in VALID_CATEGORIES) clean else "Utilities"
    }

    fun sanitizePublishMethod(raw: String?): String {
      val clean = (raw ?: "").trim()
      return if (clean in VALID_PUBLISH_METHODS) clean else "creator_studio"
    }

    fun sanitizeAuthorName(raw: String?, fallback: String?): String {
      val clean = raw?.trim()?.takeIf { it.isNotEmpty() }?.take(120)
      if (clean != null) return clean
      val fb = fallback?.trim()?.takeIf { it.isNotEmpty() }?.take(120)
      return fb ?: "Zenith Creator"
    }

    fun sanitizeSourceUrl(raw: String?): String? {
      val clean = raw?.trim()?.takeIf { it.isNotEmpty() }?.take(1024) ?: return null
      return if (URL_REGEX.matches(clean)) clean else null
    }

    private fun jsonStringList(arr: JSONArray?, maxItems: Int, maxLen: Int): List<String> {
      if (arr == null) return emptyList()
      val out = mutableListOf<String>()
      for (i in 0 until minOf(arr.length(), maxItems)) {
        val item = arr.optString(i, "").trim().take(maxLen)
        if (item.isNotEmpty()) out.add(item)
      }
      return out
    }

    fun buildValidatedFields(
        uid: String,
        authorNameRaw: String?,
        json: JSONObject,
    ): Map<String, Any> {
      val appId = sanitizeAppId(json.optString("id", json.optString("appId", "")))
      val name = sanitizeName(json.optString("name", ""))
      val version = sanitizeVersion(json.optString("version", "1.0.0"))
      val category = sanitizeCategory(json.optString("category", "Utilities"))
      val iconKey = json.optString("iconKey", "creatorhub").trim().ifEmpty { "creatorhub" }.take(40)
      val description =
          json.optString("description", "Published HTML web application.")
              .trim()
              .ifEmpty { "Published HTML web application." }
              .take(500)
      val authorName = sanitizeAuthorName(authorNameRaw, "Zenith Creator")
      val developer =
          json.optString("developer", authorName).trim().ifEmpty { authorName }.take(120)
      val developerBio =
          json.optString("developerBio", "").trim().takeIf { it.isNotEmpty() }?.take(300)
      val changelog =
          json.optString("changelog", "").trim().takeIf { it.isNotEmpty() }?.take(400)
      val publishMethod = sanitizePublishMethod(json.optString("publishMethod", "creator_studio"))
      val sourceUrl = sanitizeSourceUrl(json.optString("sourceUrl", ""))

      val filesObj = json.optJSONObject("files")
      val entryObj = json.optJSONObject("entry")
      val rawEntryHtml =
          entryObj?.optString("html", "")?.takeIf { it.isNotBlank() }
              ?: json.optString("entryHtml", "").takeIf { it.isNotBlank() }
              ?: filesObj?.optString("index.html", "")
              ?: ""
      val entryHtml = rawEntryHtml.trim()
      require(entryHtml.length >= 10) { "App HTML payload must be at least 10 characters." }
      require(entryHtml.length <= 450000) {
        "App HTML bundle exceeds the 450 KB cloud catalog limit."
      }

      val filesHtml = filesObj?.optString("index.html", "")?.takeIf { it.isNotEmpty() }?.take(200000)
      val filesCss = filesObj?.optString("styles.css", "")?.takeIf { it.isNotEmpty() }?.take(100000)
      val filesJs = filesObj?.optString("app.js", "")?.takeIf { it.isNotEmpty() }?.take(150000)

      val permissions = jsonStringList(json.optJSONArray("permissions"), maxItems = 10, maxLen = 64)
      val requiredServices =
          jsonStringList(json.optJSONArray("requiredServices"), maxItems = 10, maxLen = 40)
              .takeIf { it.isNotEmpty() }
      val supportedFileTypes =
          jsonStringList(json.optJSONArray("supportedFileTypes"), maxItems = 20, maxLen = 24)
              .takeIf { it.isNotEmpty() }

      val compatObj = json.optJSONObject("compatibility")
      val minAetherOS =
          compatObj?.optString("minAetherOS", "")?.trim()?.takeIf { it.isNotEmpty() }?.take(20)
              ?: json.optString("minAetherOS", "").trim().takeIf { it.isNotEmpty() }?.take(20)

      val winObj = json.optJSONObject("windowConfig")
      val defaultWidth = (winObj?.optInt("defaultWidth", 640) ?: 640).coerceIn(240, 2000)
      val defaultHeight = (winObj?.optInt("defaultHeight", 480) ?: 480).coerceIn(200, 1600)
      val multiWindow = winObj?.optBoolean("multiWindow", false) ?: false

      return mapOf<String, Any?>(
              "appId" to appId,
              "authorUid" to uid,
              "authorName" to authorName,
              "visibility" to "public",
              "name" to name,
              "version" to version,
              "category" to category,
              "iconKey" to iconKey,
              "description" to description,
              "developer" to developer,
              "developerBio" to developerBio,
              "changelog" to changelog,
              "publishMethod" to publishMethod,
              "sourceUrl" to sourceUrl,
              "entryHtml" to entryHtml,
              "filesHtml" to filesHtml,
              "filesCss" to filesCss,
              "filesJs" to filesJs,
              "permissions" to permissions,
              "requiredServices" to requiredServices,
              "supportedFileTypes" to supportedFileTypes,
              "minAetherOS" to minAetherOS,
              "defaultWidth" to defaultWidth,
              "defaultHeight" to defaultHeight,
              "multiWindow" to multiWindow,
          )
          .filterValues { it != null }
          .mapValues { it.value!! }
    }

    fun toCreateMap(uid: String, authorNameRaw: String?, json: JSONObject): Map<String, Any> {
      val base = buildValidatedFields(uid, authorNameRaw, json).toMutableMap()
      base["createdAt"] = FieldValue.serverTimestamp()
      base["updatedAt"] = FieldValue.serverTimestamp()
      return base
    }

    fun toUpdateMap(uid: String, authorNameRaw: String?, json: JSONObject): Map<String, Any> {
      val base = buildValidatedFields(uid, authorNameRaw, json).toMutableMap()
      base.remove("appId")
      base.remove("authorUid")
      base["updatedAt"] = FieldValue.serverTimestamp()
      return base
    }

    fun toWebJsonArray(apps: List<StoreApp>): String {
      val arr = JSONArray()
      for (app in apps) {
        arr.put(app.toWebJsonObject())
      }
      return arr.toString()
    }
  }
}
