package com.example.data

import androidx.annotation.Keep
import com.google.firebase.Timestamp
import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.IgnoreExtraProperties
import com.google.firebase.firestore.ServerTimestamp

@Keep
@IgnoreExtraProperties
data class UserWorkspace(
    @DocumentId val id: String = "",
    val userId: String = "",
    val displayName: String = "",
    val email: String = "",
    val photoUrl: String? = null,
    val theme: String = "dark",
    val accentColor: String = "#0a84ff",
    val wallpaperId: String = "alpine-aurora",
    @ServerTimestamp val createdAt: Timestamp? = null,
    @ServerTimestamp val updatedAt: Timestamp? = null,
) {
  companion object {
    private val HEX_COLOR_REGEX = Regex("^#[0-9a-fA-F]{6}$")

    fun sanitizeTheme(raw: String?): String = if (raw == "light") "light" else "dark"

    fun sanitizeAccent(raw: String?): String =
        if (raw != null && HEX_COLOR_REGEX.matches(raw)) raw else "#0a84ff"

    fun sanitizeWallpaperId(raw: String?): String =
        raw?.trim()?.takeIf { it.isNotEmpty() }?.take(80) ?: "alpine-aurora"

    fun sanitizeDisplayName(raw: String?, fallbackEmail: String?): String {
      val clean = raw?.trim()?.take(120)
      if (!clean.isNullOrEmpty()) return clean
      val emailPrefix = fallbackEmail?.substringBefore('@')?.trim()?.take(120)
      return if (!emailPrefix.isNullOrEmpty()) emailPrefix else "Zenith User"
    }

    fun toCreateMap(
        userId: String,
        displayName: String,
        email: String,
        photoUrl: String?,
        theme: String,
        accentColor: String,
        wallpaperId: String,
    ): Map<String, Any> {
      val cleanPhoto = photoUrl?.trim()?.takeIf { it.isNotEmpty() }?.take(1024)
      val cleanEmail = email.trim().take(254)
      return mapOf(
              "userId" to userId,
              "displayName" to sanitizeDisplayName(displayName, cleanEmail),
              "email" to cleanEmail,
              "photoUrl" to cleanPhoto,
              "theme" to sanitizeTheme(theme),
              "accentColor" to sanitizeAccent(accentColor),
              "wallpaperId" to sanitizeWallpaperId(wallpaperId),
              "createdAt" to FieldValue.serverTimestamp(),
              "updatedAt" to FieldValue.serverTimestamp(),
          )
          .filterValues { it != null }
          .mapValues { it.value!! }
    }
  }
}
