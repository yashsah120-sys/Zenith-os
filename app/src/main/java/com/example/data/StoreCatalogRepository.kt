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
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.FirebaseFirestoreException
import com.google.firebase.firestore.snapshots
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.emitAll
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import org.json.JSONObject

class StoreCatalogRepository(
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
      throw IllegalStateException("User must be signed in with Google before accessing the Cloud App Store.")
    }
    return uid
  }

  fun observePublicApps(): Flow<List<StoreApp>> = flow {
    requireUserId()
    emitAll(
        db.collection(COLLECTION_STORE_APPS)
            .whereEqualTo("visibility", "public")
            .snapshots()
            .map { snapshot ->
              snapshot.documents
                  .mapNotNull { doc ->
                    doc.toObject(
                        StoreApp::class.java,
                        DocumentSnapshot.ServerTimestampBehavior.ESTIMATE,
                    )
                  }
                  .sortedByDescending { it.updatedAt?.toDate()?.time ?: 0L }
            }
            .catch { error ->
              val firestoreError =
                  generateSequence(error) { it.cause }
                      .filterIsInstance<FirebaseFirestoreException>()
                      .firstOrNull()
              if (firestoreError == null && error is CancellationException) throw error
              val exceptionToLog = firestoreError ?: (error as? Exception)
              if (exceptionToLog != null && auth.currentUser != null) {
                handleFirestoreError(exceptionToLog, OperationType.LIST, COLLECTION_STORE_APPS)
              }
              throw error
            }
    )
  }

  suspend fun publishApp(
      user: FirebaseUser,
      preferredDisplayName: String?,
      packageJson: String,
  ): Result<String> {
    var docPath = COLLECTION_STORE_APPS
    return try {
      val uid = requireUserId()
      check(uid == user.uid) { "Signed-in user mismatch during App Store publish." }
      val json = JSONObject(packageJson)
      val appId = StoreApp.sanitizeAppId(json.optString("id", json.optString("appId", "")))
      docPath = "$COLLECTION_STORE_APPS/$appId"
      val docRef = db.collection(COLLECTION_STORE_APPS).document(appId)
      val existing = docRef.get().awaitTask()

      val resolvedAuthorName =
          preferredDisplayName?.takeIf { it.isNotBlank() }
              ?: user.displayName?.takeIf { it.isNotBlank() }
              ?: "Zenith Creator"

      if (!existing.exists()) {
        val createMap = StoreApp.toCreateMap(uid, resolvedAuthorName, json)
        docRef.set(createMap).awaitTask()
      } else {
        val ownerUid = existing.getString("authorUid")
        if (ownerUid != uid) {
          return Result.failure(
              IllegalStateException(
                  "App ID \"$appId\" is already published by another creator. Rename App ID or fork it first."
              )
          )
        }
        val updateMap = StoreApp.toUpdateMap(uid, resolvedAuthorName, json)
        docRef.update(updateMap).awaitTask()
      }
      Result.success(appId)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.WRITE, docPath)
      Result.failure(e)
    }
  }

  suspend fun unpublishApp(appIdRaw: String): Result<Unit> {
    var docPath = COLLECTION_STORE_APPS
    return try {
      val uid = requireUserId()
      val appId = StoreApp.sanitizeAppId(appIdRaw)
      docPath = "$COLLECTION_STORE_APPS/$appId"
      val docRef = db.collection(COLLECTION_STORE_APPS).document(appId)
      val existing = docRef.get().awaitTask()
      if (!existing.exists()) {
        return Result.success(Unit)
      }
      val ownerUid = existing.getString("authorUid")
      if (ownerUid != uid) {
        return Result.failure(
            IllegalStateException("Only the original creator can unpublish \"$appId\".")
        )
      }
      docRef.delete().awaitTask()
      Result.success(Unit)
    } catch (e: CancellationException) {
      throw e
    } catch (e: Exception) {
      handleFirestoreError(e, OperationType.DELETE, docPath)
      Result.failure(e)
    }
  }

  companion object {
    const val COLLECTION_STORE_APPS = "store_apps"
  }
}

class StoreCatalogViewModel(
    private val repository: StoreCatalogRepository,
) : ViewModel() {

  val storeAppsState: StateFlow<UiState<List<StoreApp>>> =
      repository
          .observePublicApps()
          .map<List<StoreApp>, UiState<List<StoreApp>>> { UiState.Success(it) }
          .catch { error ->
            val firestoreError =
                generateSequence(error) { it.cause }
                    .filterIsInstance<FirebaseFirestoreException>()
                    .firstOrNull()
            if (firestoreError == null && error is CancellationException) throw error
            val rootError = firestoreError ?: error
            Log.w(TAG, "Error observing global App Store catalog", rootError)
            emit(UiState.Error(rootError.message ?: "Failed to load shared App Store catalog"))
          }
          .stateIn(
              scope = viewModelScope,
              started = SharingStarted.WhileSubscribed(STOP_TIMEOUT_MILLIS),
              initialValue = UiState.Loading,
          )

  suspend fun publishApp(
      user: FirebaseUser,
      preferredDisplayName: String?,
      packageJson: String,
  ): Result<String> = repository.publishApp(user, preferredDisplayName, packageJson)

  suspend fun unpublishApp(appId: String): Result<Unit> = repository.unpublishApp(appId)

  private companion object {
    const val TAG = "StoreCatalogVM"
    const val STOP_TIMEOUT_MILLIS = 5000L
  }
}
