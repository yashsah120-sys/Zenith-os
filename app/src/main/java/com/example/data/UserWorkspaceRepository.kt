package com.example.data

import android.content.Context
import android.util.Log
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.example.R
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.auth
import com.google.firebase.firestore.DocumentSnapshot
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn

sealed interface UiState<out T> {
  data object Loading : UiState<Nothing>
  data class Success<T>(val data: T) : UiState<T>
  data class Error(val message: String) : UiState<Nothing>
}

class UserWorkspaceRepository(
    private val db: FirebaseFirestore,
    private val auth: FirebaseAuth = Firebase.auth,
) {
  constructor(context: Context) : this(
      FirebaseFirestore.getInstance(
          context.applicationContext.getString(R.string.firestore_database_id)
      )
  )

  private fun requireUserId(): String {
    val uid = auth.currentUser?.uid
    if (uid.isNullOrBlank()) {
      throw IllegalStateException("User must be signed in with Google before accessing Firestore.")
    }
    return uid
  }

  fun observeWorkspace(userId: String): Flow<UserWorkspace?> = flow {
    val activeUid = requireUserId()
    check(activeUid == userId) { "Signed-in user changed; refusing cross-user listener." }
    val path = "users/$userId"
    emitAll(
        db.collection("users")
            .document(userId)
            .snapshots()
            .map { snapshot ->
              if (snapshot.exists()) {
                snapshot.toObject(
                    UserWorkspace::class.java,
                    DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                )
              } else {
                null
              }
            }
            .catch { error ->
              val firestoreError =
                  generateSequence(error) { it.cause }
                      .filterIsInstance<FirebaseFirestoreException>()
                      .firstOrNull()
              if (firestoreError == null && error is CancellationException) throw error
              val exceptionToLog = firestoreError ?: (error as? Exception)
              if (exceptionToLog != null && auth.currentUser?.uid == userId) {
                handleFirestoreError(exceptionToLog, OperationType.GET, path)
              }
              throw error
            }
    )
  }

  suspend fun ensureWorkspaceForUser(
      user: FirebaseUser,
      theme: String = "dark",
      accentColor: String = "#0a84ff",
      wallpaperId: String = "alpine-aurora",
  ): Result<Unit> {
    val docPath = "users/${user.uid}"
    return try {
      val uid = requireUserId()
      check(uid == user.uid) { "Signed-in user mismatch during workspace initialization." }
      val docRef = db.collection("users").document(uid)
      val existing = docRef.get().awaitTask()
      if (!existing.exists()) {
        val payload =
            UserWorkspace.toCreateMap(
                userId = uid,
                displayName = user.displayName ?: "",
                email = user.email ?: "",
                photoUrl = user.photoUrl?.toString(),
                theme = theme,
                accentColor = accentColor,
                wallpaperId = wallpaperId,
            )
        docRef.set(payload).awaitTask()
      } else {
        val updates = buildMap<String, Any> {
          put("displayName", UserWorkspace.sanitizeDisplayName(user.displayName, user.email))
          put("email", (user.email ?: "").trim().take(254))
          val cleanPhoto = user.photoUrl?.toString()?.trim()?.takeIf { it.isNotEmpty() }?.take(1024)
          if (cleanPhoto != null) put("photoUrl", cleanPhoto)
          put("updatedAt", FieldValue.serverTimestamp())
        }
        docRef.update(updates).awaitTask()
      }
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, docPath)
      Result.failure(e)
    }
  }

  suspend fun updatePreferences(
      userId: String,
      theme: String? = null,
      accentColor: String? = null,
      wallpaperId: String? = null,
  ): Result<Unit> {
    val docPath = "users/$userId"
    return try {
      val uid = requireUserId()
      check(uid == userId) { "Signed-in user changed; refusing cross-user write." }
      val updates = buildMap<String, Any> {
        if (theme != null) put("theme", UserWorkspace.sanitizeTheme(theme))
        if (accentColor != null) put("accentColor", UserWorkspace.sanitizeAccent(accentColor))
        if (wallpaperId != null) put("wallpaperId", UserWorkspace.sanitizeWallpaperId(wallpaperId))
        put("updatedAt", FieldValue.serverTimestamp())
      }
      db.collection("users").document(uid).update(updates).awaitTask()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.UPDATE, docPath)
      Result.failure(e)
    }
  }
}

class UserWorkspaceViewModel(
    private val repository: UserWorkspaceRepository,
    private val currentUserId: String,
) : ViewModel() {

  val workspaceState: StateFlow<UiState<UserWorkspace?>> =
      repository
          .observeWorkspace(currentUserId)
          .map<UserWorkspace?, UiState<UserWorkspace?>> { UiState.Success(it) }
          .catch { error ->
            val firestoreError =
                generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val rootError = firestoreError ?: error
            Log.w(TAG, "Error observing user workspace", rootError)
            emit(UiState.Error(rootError.message ?: "Failed to load cloud profile"))
          }
          .stateIn(
              scope = viewModelScope,
              started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
              initialValue = UiState.Loading,
          )

  suspend fun ensureProfile(user: FirebaseUser): Result<Unit> =
      repository.ensureWorkspaceForUser(user)

  suspend fun syncPreferences(theme: String?, accentColor: String?, wallpaperId: String?): Result<Unit> =
      repository.updatePreferences(currentUserId, theme, accentColor, wallpaperId)

  private companion object {
    const val TAG = "UserWorkspaceVM"
    const val STOP_TIMEOUT_MILLIS = 5000L
  }
}
