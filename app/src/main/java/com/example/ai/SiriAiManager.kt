package com.example.ai

import android.content.Context
import android.content.Intent
import android.util.Log
import com.example.BuildConfig
import com.google.firebase.Firebase
import com.google.firebase.FirebaseApp
import com.google.firebase.ai.ai
import com.google.firebase.ai.type.Content
import com.google.firebase.ai.type.content
import com.google.firebase.appcheck.FirebaseAppCheck
import com.google.firebase.appcheck.debug.DebugAppCheckProviderFactory
import com.google.firebase.appcheck.recaptcha.RecaptchaAppCheckProviderFactory
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.TimeoutCancellationException
import kotlinx.coroutines.withTimeout
import org.json.JSONArray
import org.json.JSONObject

private const val TAG = "SiriAiManager"
private const val DEBUG_TOKEN_EXTRA = "FIREBASE_APPCHECK_DEBUG_TOKEN"
private const val DEBUG_STORE_PREFIX = "com.google.firebase.appcheck.debug.store."
private const val DEBUG_SECRET_KEY = "com.google.firebase.appcheck.debug.DEBUG_SECRET"
private const val RECAPTCHA_SITE_KEY_RES = "recaptcha_site_key"

fun configureAppCheck(context: Context, intent: Intent?) {
  try {
    if (FirebaseApp.getApps(context).isEmpty()) {
      FirebaseApp.initializeApp(context)
    }

    if (BuildConfig.DEBUG) {
      val debugToken = intent?.getStringExtra(DEBUG_TOKEN_EXTRA)
      if (!debugToken.isNullOrEmpty()) {
        val persistenceKey = FirebaseApp.getInstance().persistenceKey
        val prefs =
            context.getSharedPreferences(
                "$DEBUG_STORE_PREFIX$persistenceKey",
                Context.MODE_PRIVATE,
            )
        prefs.edit().putString(DEBUG_SECRET_KEY, debugToken).commit()
        Log.d(TAG, "App Check debug secret configured successfully.")
      } else {
        Log.w(TAG, "No debug token found in Intent extra.")
      }
      FirebaseAppCheck.getInstance()
          .installAppCheckProviderFactory(DebugAppCheckProviderFactory.getInstance())
    } else {
      val resId =
          context.resources.getIdentifier(RECAPTCHA_SITE_KEY_RES, "string", context.packageName)
      if (resId != 0) {
        val siteKey = context.getString(resId)
        if (siteKey.isNotBlank()) {
          FirebaseAppCheck.getInstance()
              .installAppCheckProviderFactory(RecaptchaAppCheckProviderFactory.getInstance(siteKey))
        } else {
          Log.e(TAG, "recaptcha_site_key resource string is blank.")
        }
      } else {
        Log.e(TAG, "recaptcha_site_key string resource not found in package.")
      }
    }
  } catch (e: Exception) {
    Log.e(TAG, "Failed to initialize Firebase App Check", e)
  }
}

class SiriAiManager {
  private val flashModel by lazy {
    Firebase.ai.generativeModel(
        modelName = "gemini-3.8-flash",
        systemInstruction =
            content {
              text(
                  "You are Siri inside Zenith OS, a concise, accurate, helpful desktop AI assistant. Format responses cleanly in Markdown."
              )
            },
    )
  }

  private val liteModel by lazy {
    Firebase.ai.generativeModel(
        modelName = "gemini-3.5-flash-lite",
        systemInstruction =
            content {
              text(
                  "You are Siri inside Zenith OS, a concise, fast desktop AI assistant. Format responses cleanly in Markdown."
              )
            },
    )
  }

  private val argonModel by lazy {
    Firebase.ai.generativeModel(
        modelName = "gemini-4-argon",
        systemInstruction =
            content {
              text(
                  "You are Siri inside Zenith OS, a deep-reasoning desktop AI assistant. Format responses cleanly in Markdown."
              )
            },
    )
  }

  suspend fun generateReply(payloadJson: String): Result<String> {
    return try {
      val req = JSONObject(payloadJson)
      val prompt = req.optString("prompt", "").trim()
      if (prompt.isEmpty()) {
        return Result.failure(IllegalArgumentException("Prompt cannot be empty."))
      }
      val requestedModel = req.optString("model", "gemini-3.8-flash").trim()
      val selectedModelName =
          when (requestedModel) {
            "gemini-3.5-flash-lite" -> "gemini-3.5-flash-lite"
            "gemini-4-argon" -> "gemini-4-argon"
            else -> "gemini-3.8-flash"
          }
      val model =
          when (selectedModelName) {
            "gemini-3.5-flash-lite" -> liteModel
            "gemini-4-argon" -> argonModel
            else -> flashModel
          }

      val historyArr = req.optJSONArray("history") ?: JSONArray()
      val normalizedRoles = mutableListOf<Pair<String, String>>()
      for (i in 0 until historyArr.length()) {
        val item = historyArr.optJSONObject(i) ?: continue
        val text = item.optString("text", "").trim()
        if (text.isEmpty()) continue
        val role = if (item.optString("role") == "user") "user" else "model"
        if (normalizedRoles.isEmpty() && role != "user") continue
        if (normalizedRoles.isNotEmpty() && normalizedRoles.last().first == role) {
          val prev = normalizedRoles.removeAt(normalizedRoles.lastIndex)
          normalizedRoles.add(role to "${prev.second}\n\n$text")
        } else {
          normalizedRoles.add(role to text)
        }
      }
      while (normalizedRoles.isNotEmpty() && normalizedRoles.last().first != "model") {
        normalizedRoles.removeAt(normalizedRoles.lastIndex)
      }
      val historyContents =
          normalizedRoles.map { (role, text) -> content(role = role) { text(text) } }

      val responseText =
          withTimeout(60_000L) {
            val response =
                if (historyContents.isNotEmpty()) {
                  model.startChat(history = historyContents).sendMessage(prompt)
                } else {
                  model.generateContent(prompt)
                }
            response.text
          }

      if (responseText.isNullOrBlank()) {
        Result.failure(IllegalStateException("Gemini returned an empty response."))
      } else {
        Result.success(
            JSONObject()
                .apply {
                  put("text", responseText)
                  put("model", selectedModelName)
                  put("provider", "firebase_ai_logic")
                }
                .toString()
        )
      }
    } catch (e: TimeoutCancellationException) {
      Log.e(TAG, "Gemini request timed out after 60s", e)
      Result.failure(Exception("Gemini request timed out after 60 seconds. Please try again."))
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      Log.e(TAG, "Firebase AI generation failed", e)
      val errText = e.message?.takeIf { it.isNotBlank() } ?: e.localizedMessage ?: "Gemini generation failed."
      Result.failure(Exception(errText))
    }
  }
}
