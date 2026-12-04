package com.example

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.Uri
import android.os.BatteryManager
import android.os.Bundle
import android.provider.Settings
import android.util.Base64
import android.view.ViewGroup
import android.widget.Toast
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.compose.ui.viewinterop.AndroidView
import androidx.credentials.CredentialManager
import androidx.lifecycle.ViewModelProvider.AndroidViewModelFactory.Companion.APPLICATION_KEY
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.viewmodel.initializer
import androidx.lifecycle.viewmodel.viewModelFactory
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewFeature
import com.example.ai.SiriAiManager
import com.example.ai.configureAppCheck
import com.example.data.StoreApp
import com.example.data.StoreCatalogRepository
import com.example.data.StoreCatalogViewModel
import com.example.data.SyncShareRepository
import com.example.data.UiState
import com.example.data.UserWorkspace
import com.example.data.UserWorkspaceRepository
import com.example.data.UserWorkspaceViewModel
import com.example.data.ZenithMailRepository
import com.example.ui.auth.GoogleAuthScreen
import com.example.ui.auth.authStateFlow
import com.example.ui.auth.onGoogleSignInClicked
import com.example.ui.auth.signOutWithCleanup
import com.google.firebase.Firebase
import com.google.firebase.auth.FirebaseUser
import com.google.firebase.auth.auth
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.firestore.ListenerRegistration
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import org.json.JSONObject

class MainActivity : ComponentActivity() {

  private val siriAiManager by lazy { SiriAiManager() }
  private var filePathCallback: ValueCallback<Array<Uri>>? = null
  private var pendingSaveBytes: ByteArray? = null
  private var pendingWebPermissionRequest: PermissionRequest? = null

  private val mediaPermissionLauncher =
      registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { results ->
        val req = pendingWebPermissionRequest
        pendingWebPermissionRequest = null
        if (req != null) {
          val granted = results.values.all { it }
          if (granted) req.grant(req.resources) else req.deny()
        }
      }

  private val openDocumentsLauncher =
      registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        filePathCallback?.onReceiveValue(if (uris.isNotEmpty()) uris.toTypedArray() else null)
        filePathCallback = null
      }

  private val createDocumentLauncher =
      registerForActivityResult(ActivityResultContracts.CreateDocument("*/*")) { uri ->
        val bytes = pendingSaveBytes
        pendingSaveBytes = null
        if (uri != null && bytes != null) {
          runCatching {
            contentResolver.openOutputStream(uri)?.use { stream ->
              stream.write(bytes)
              stream.flush()
            }
          }
        }
      }

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    configureAppCheck(this, intent)
    enableEdgeToEdge(
        statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
    )

    val assetLoader =
        WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", MimeAwareAssetsPathHandler(this))
            .build()

    setContent {
      MaterialTheme {
        val currentUser by
            Firebase.auth.authStateFlow().collectAsStateWithLifecycle(
                initialValue = Firebase.auth.currentUser
            )
        val user = currentUser
        if (user == null) {
          GoogleAuthScreen(onAuthSuccess = {})
        } else {
          key(user.uid) {
            ZenithOsAuthenticatedScreen(
                currentUser = user,
                assetLoader = assetLoader,
                onMoveTaskToBack = { moveTaskToBack(true) },
                onFallbackFinish = { finish() },
            )
          }
        }
      }
    }
  }

  @Composable
  private fun ZenithOsAuthenticatedScreen(
      currentUser: FirebaseUser,
      assetLoader: WebViewAssetLoader,
      onMoveTaskToBack: () -> Unit,
      onFallbackFinish: () -> Unit,
  ) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val credentialManager = remember(context) { CredentialManager.create(context) }

    val workspaceViewModel: UserWorkspaceViewModel =
        viewModel(
            key = currentUser.uid,
            factory = viewModelFactory {
              initializer {
                val app =
                    checkNotNull(this[APPLICATION_KEY]) {
                      "APPLICATION_KEY missing from CreationExtras"
                    }
                val databaseId = app.getString(R.string.firestore_database_id)
                val db = FirebaseFirestore.getInstance(databaseId)
                UserWorkspaceViewModel(UserWorkspaceRepository(db), currentUser.uid)
              }
            },
        )

    val workspaceState by workspaceViewModel.workspaceState.collectAsStateWithLifecycle()

    val storeCatalogViewModel: StoreCatalogViewModel =
        viewModel(
            key = "store_${currentUser.uid}",
            factory = viewModelFactory {
              initializer {
                val app =
                    checkNotNull(this[APPLICATION_KEY]) {
                      "APPLICATION_KEY missing from CreationExtras"
                    }
                val databaseId = app.getString(R.string.firestore_database_id)
                val db = FirebaseFirestore.getInstance(databaseId)
                StoreCatalogViewModel(StoreCatalogRepository(db))
              }
            },
        )

    val storeAppsState by storeCatalogViewModel.storeAppsState.collectAsStateWithLifecycle()

    val syncShareRepo = remember(currentUser.uid) {
      val databaseId = context.applicationContext.getString(R.string.firestore_database_id)
      SyncShareRepository(FirebaseFirestore.getInstance(databaseId), Firebase.auth)
    }
    val zenithMailRepo = remember(currentUser.uid) {
      val databaseId = context.applicationContext.getString(R.string.firestore_database_id)
      ZenithMailRepository(FirebaseFirestore.getInstance(databaseId), Firebase.auth)
    }
    val shareListeners = remember(currentUser.uid) { ConcurrentHashMap<String, ListenerRegistration>() }
    val mailInboxListenerRef = remember(currentUser.uid) { mutableStateOf<ListenerRegistration?>(null) }

    androidx.compose.runtime.DisposableEffect(currentUser.uid) {
      onDispose {
        shareListeners.values.forEach { it.remove() }
        shareListeners.clear()
        mailInboxListenerRef.value?.remove()
        mailInboxListenerRef.value = null
      }
    }

    LaunchedEffect(currentUser.uid) { workspaceViewModel.ensureProfile(currentUser) }

    val view = LocalView.current
    var webViewRef by remember { mutableStateOf<WebView?>(null) }
    var pageReady by remember { mutableStateOf(false) }
    var isLightTheme by remember(currentUser.uid) { mutableStateOf(false) }

    val syncedWorkspaceTheme = (workspaceState as? UiState.Success<UserWorkspace?>)?.data?.theme
    LaunchedEffect(syncedWorkspaceTheme) {
      if (syncedWorkspaceTheme == "light") {
        isLightTheme = true
      } else if (syncedWorkspaceTheme == "dark") {
        isLightTheme = false
      }
    }

    LaunchedEffect(isLightTheme) {
      val bgInt =
          if (isLightTheme) android.graphics.Color.parseColor("#EFF3FA")
          else android.graphics.Color.parseColor("#0B162C")
      webViewRef?.setBackgroundColor(bgInt)
      val window = this@MainActivity.window
      WindowCompat.getInsetsController(window, view).apply {
        isAppearanceLightStatusBars = isLightTheme
        isAppearanceLightNavigationBars = isLightTheme
      }
    }

    val buildAuthJson =
        remember(currentUser.uid, currentUser.displayName, currentUser.email, workspaceState) {
          buildGoogleAuthJson(
              user = currentUser,
              workspace = (workspaceState as? UiState.Success<UserWorkspace?>)?.data,
          )
        }

    val cloudStoreJson =
        remember(storeAppsState) {
          val list = (storeAppsState as? UiState.Success<List<StoreApp>>)?.data ?: emptyList()
          StoreApp.toWebJsonArray(list)
        }

    LaunchedEffect(pageReady) {
      if (pageReady) {
        val js = "window.__setAetherSafeInsets && window.__setAetherSafeInsets(0, 0, 0, 0);"
        webViewRef?.evaluateJavascript(js, null)
      }
    }

    LaunchedEffect(pageReady, buildAuthJson) {
      if (pageReady) {
        val quoted = JSONObject.quote(buildAuthJson)
        val js = "window.__setZenithGoogleAuth && window.__setZenithGoogleAuth($quoted);"
        webViewRef?.evaluateJavascript(js, null)
      }
    }

    LaunchedEffect(pageReady, cloudStoreJson) {
      if (pageReady) {
        val quoted = JSONObject.quote(cloudStoreJson)
        val js = "window.__setZenithCloudStoreApps && window.__setZenithCloudStoreApps($quoted);"
        webViewRef?.evaluateJavascript(js, null)
      }
    }

    BackHandler(enabled = true) {
      val wv = webViewRef
      if (wv == null) {
        onFallbackFinish()
        return@BackHandler
      }
      wv.evaluateJavascript(
          "(function(){ return window.__aetherHandleAndroidBack ? window.__aetherHandleAndroidBack() : false; })()"
      ) { result ->
        if (result != "true") {
          onMoveTaskToBack()
        }
      }
    }

    val containerBg = if (isLightTheme) Color(0xFFEFF3FA) else Color(0xFF0B162C)
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(containerBg)
            .windowInsetsPadding(WindowInsets.safeDrawing)
    ) {
      AndroidView(
          modifier = Modifier.fillMaxSize(),
          factory = { viewContext ->
            createAetherWebView(
                context = viewContext,
                assetLoader = assetLoader,
                authJsonProvider = { buildGoogleAuthJson(currentUser, (workspaceState as? UiState.Success)?.data) },
                onSyncPrefs = { prefsJson ->
                  scope.launch {
                    runCatching {
                      val obj = JSONObject(prefsJson)
                      workspaceViewModel.syncPreferences(
                          theme = obj.optString("theme", "").takeIf { it.isNotEmpty() },
                          accentColor = obj.optString("accentColor", "").takeIf { it.isNotEmpty() },
                          wallpaperId = obj.optString("wallpaperId", "").takeIf { it.isNotEmpty() },
                      )
                    }
                  }
                },
                onSignOutRequested = {
                  signOutWithCleanup(credentialManager = credentialManager, scope = scope)
                },
                onSwitchAccountRequested = {
                  onGoogleSignInClicked(
                      context = context,
                      credentialManager = credentialManager,
                      onAuthSuccess = {
                        Toast.makeText(context, "Google account updated", Toast.LENGTH_SHORT).show()
                      },
                      onAuthError = { msg ->
                        Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                      },
                      scope = scope,
                      onAuthCancelled = {},
                  )
                },
                cloudStoreJsonProvider = {
                  val list = (storeAppsState as? UiState.Success<List<StoreApp>>)?.data ?: emptyList()
                  StoreApp.toWebJsonArray(list)
                },
                onPublishStoreApp = { packageJson, requestId ->
                  scope.launch {
                    val ws = (workspaceState as? UiState.Success<UserWorkspace?>)?.data
                    val res =
                        storeCatalogViewModel.publishApp(
                            user = currentUser,
                            preferredDisplayName = ws?.displayName,
                            packageJson = packageJson,
                        )
                    val out =
                        JSONObject().apply {
                          put("requestId", requestId)
                          put("action", "publish")
                          put("ok", res.isSuccess)
                          res.getOrNull()?.let { put("appId", it) }
                          res.exceptionOrNull()?.let { put("error", it.message ?: "Publish failed") }
                        }
                    val quoted = JSONObject.quote(out.toString())
                    webViewRef?.post {
                      webViewRef?.evaluateJavascript(
                          "window.__onZenithStorePublishResult && window.__onZenithStorePublishResult($quoted);",
                          null,
                      )
                    }
                  }
                },
                onUnpublishStoreApp = { appId, requestId ->
                  scope.launch {
                    val res = storeCatalogViewModel.unpublishApp(appId)
                    val out =
                        JSONObject().apply {
                          put("requestId", requestId)
                          put("action", "unpublish")
                          put("appId", appId)
                          put("ok", res.isSuccess)
                          res.exceptionOrNull()?.let { put("error", it.message ?: "Unpublish failed") }
                        }
                    val quoted = JSONObject.quote(out.toString())
                    webViewRef?.post {
                      webViewRef?.evaluateJavascript(
                          "window.__onZenithStorePublishResult && window.__onZenithStorePublishResult($quoted);",
                          null,
                      )
                    }
                  }
                },
                syncShareRepo = syncShareRepo,
                zenithMailRepo = zenithMailRepo,
                shareListeners = shareListeners,
                mailInboxListenerRef = mailInboxListenerRef,
                webViewProvider = { webViewRef },
                scope = scope,
                onThemeModeChanged = { themeMode ->
                  runOnUiThread {
                    isLightTheme = themeMode.equals("light", ignoreCase = true)
                  }
                },
                onPageLoaded = {
                  pageReady = true
                  val insetsJs = "window.__setAetherSafeInsets && window.__setAetherSafeInsets(0, 0, 0, 0);"
                  webViewRef?.evaluateJavascript(insetsJs, null)
                  val quoted = JSONObject.quote(buildAuthJson)
                  val authJs = "window.__setZenithGoogleAuth && window.__setZenithGoogleAuth($quoted);"
                  webViewRef?.evaluateJavascript(authJs, null)
                  val quotedStore = JSONObject.quote(cloudStoreJson)
                  val storeJs =
                      "window.__setZenithCloudStoreApps && window.__setZenithCloudStoreApps($quotedStore);"
                  webViewRef?.evaluateJavascript(storeJs, null)
                },
            ).also { webViewRef = it }
          },
      )
    }
  }

  private fun buildGoogleAuthJson(user: FirebaseUser, workspace: UserWorkspace?): String {
    val name =
        workspace?.displayName?.takeIf { it.isNotBlank() }
            ?: user.displayName?.takeIf { it.isNotBlank() }
            ?: user.email?.substringBefore('@')
            ?: "Zenith User"
    return JSONObject()
        .apply {
          put("signedIn", true)
          put("uid", user.uid)
          put("displayName", name)
          put("email", user.email ?: "")
          put("photoUrl", user.photoUrl?.toString() ?: "")
          put("cloudSynced", workspace != null)
          if (workspace != null) {
            put("theme", workspace.theme)
            put("accentColor", workspace.accentColor)
            put("wallpaperId", workspace.wallpaperId)
          }
        }
        .toString()
  }

  @SuppressLint("SetJavaScriptEnabled")
  private fun createAetherWebView(
      context: android.content.Context,
      assetLoader: WebViewAssetLoader,
      authJsonProvider: () -> String,
      onSyncPrefs: (String) -> Unit,
      onSignOutRequested: () -> Unit,
      onSwitchAccountRequested: () -> Unit,
      cloudStoreJsonProvider: () -> String,
      onPublishStoreApp: (String, String) -> Unit,
      onUnpublishStoreApp: (String, String) -> Unit,
      syncShareRepo: SyncShareRepository,
      zenithMailRepo: ZenithMailRepository,
      shareListeners: ConcurrentHashMap<String, ListenerRegistration>,
      mailInboxListenerRef: androidx.compose.runtime.MutableState<ListenerRegistration?>,
      webViewProvider: () -> WebView?,
      scope: CoroutineScope,
      onThemeModeChanged: (String) -> Unit,
      onPageLoaded: () -> Unit,
  ): WebView {
    fun emitNativeResponse(requestId: String, result: Result<Any?>) {
      val out = JSONObject().apply {
        put("requestId", requestId)
        put("ok", result.isSuccess)
        if (result.isSuccess) {
          val v = result.getOrNull()
          put("data", v ?: JSONObject.NULL)
        } else {
          put("error", result.exceptionOrNull()?.message ?: "Operation failed")
        }
      }
      val quoted = JSONObject.quote(out.toString())
      val wv = webViewProvider()
      wv?.post {
        wv.evaluateJavascript(
            "window.__onZenithNativeResponse && window.__onZenithNativeResponse($quoted);",
            null,
        )
      }
    }

    fun emitShareEvent(sessionId: String, data: JSONObject?, error: String? = null) {
      val out = JSONObject().apply {
        put("type", "share_session")
        put("sessionId", sessionId)
        if (data != null) put("data", data) else put("data", JSONObject.NULL)
        if (error != null) put("error", error)
      }
      val quoted = JSONObject.quote(out.toString())
      val wv = webViewProvider()
      wv?.post {
        wv.evaluateJavascript(
            "window.__onZenithNativeEvent && window.__onZenithNativeEvent($quoted);",
            null,
        )
      }
    }

    fun emitMailInboxEvent(items: org.json.JSONArray?, error: String? = null) {
      val out = JSONObject().apply {
        put("type", "mail_inbox")
        if (items != null) put("data", items) else put("data", org.json.JSONArray())
        if (error != null) put("error", error)
      }
      val quoted = JSONObject.quote(out.toString())
      val wv = webViewProvider()
      wv?.post {
        wv.evaluateJavascript(
            "window.__onZenithNativeEvent && window.__onZenithNativeEvent($quoted);",
            null,
        )
      }
    }

    return WebView(context).apply {
      layoutParams =
          ViewGroup.LayoutParams(
              ViewGroup.LayoutParams.MATCH_PARENT,
              ViewGroup.LayoutParams.MATCH_PARENT,
          )
      setBackgroundColor(android.graphics.Color.parseColor("#0B162C"))
      isHorizontalScrollBarEnabled = false
      isVerticalScrollBarEnabled = false
      overScrollMode = WebView.OVER_SCROLL_NEVER

      settings.apply {
        javaScriptEnabled = true
        domStorageEnabled = true
        databaseEnabled = true
        allowFileAccess = false
        allowContentAccess = true
        mediaPlaybackRequiresUserGesture = false
        useWideViewPort = true
        loadWithOverviewMode = true
        setSupportZoom(false)
        builtInZoomControls = false
        displayZoomControls = false
        mixedContentMode = WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE
      }
      if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
        WebSettingsCompat.setAlgorithmicDarkeningAllowed(settings, false)
      }

      addJavascriptInterface(
          object {
            @JavascriptInterface
            fun saveFile(fileName: String, base64Content: String) {
              runOnUiThread {
                runCatching {
                  pendingSaveBytes = Base64.decode(base64Content, Base64.DEFAULT)
                  createDocumentLauncher.launch(fileName)
                }
              }
            }

            @JavascriptInterface
            fun getGoogleAuthState(): String = authJsonProvider()

            @JavascriptInterface
            fun syncCloudPrefs(prefsJson: String) {
              scope.launch { onSyncPrefs(prefsJson) }
            }

            @JavascriptInterface
            fun setSystemThemeMode(themeMode: String) {
              onThemeModeChanged(themeMode)
            }

            @JavascriptInterface
            fun signOutGoogle() {
              runOnUiThread { onSignOutRequested() }
            }

            @JavascriptInterface
            fun switchGoogleAccount() {
              runOnUiThread { onSwitchAccountRequested() }
            }

            @JavascriptInterface
            fun getCloudStoreApps(): String = cloudStoreJsonProvider()

            @JavascriptInterface
            fun publishStoreApp(packageJson: String, requestId: String) {
              scope.launch { onPublishStoreApp(packageJson, requestId) }
            }

            @JavascriptInterface
            fun unpublishStoreApp(appId: String, requestId: String) {
              scope.launch { onUnpublishStoreApp(appId, requestId) }
            }

            @JavascriptInterface
            fun syncRegisterDevice(deviceJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.registerDevice(deviceJson)) }
            }

            @JavascriptInterface
            fun syncListDevices(requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.listDevices()) }
            }

            @JavascriptInterface
            fun syncSetDeviceRevoked(deviceId: String, revoked: Boolean, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.setDeviceRevoked(deviceId, revoked)) }
            }

            @JavascriptInterface
            fun syncSaveState(stateJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.saveSyncState(stateJson)) }
            }

            @JavascriptInterface
            fun syncPullAll(requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.pullAllSyncData()) }
            }

            @JavascriptInterface
            fun syncPushItem(itemJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.pushSyncItem(itemJson)) }
            }

            @JavascriptInterface
            fun syncLogHistory(entryJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.logSyncHistory(entryJson)) }
            }

            @JavascriptInterface
            fun vaultSaveMeta(metaJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.saveVaultMeta(metaJson)) }
            }

            @JavascriptInterface
            fun vaultSaveEntry(entryJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.saveVaultEntry(entryJson)) }
            }

            @JavascriptInterface
            fun shareCreateSession(sessionJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.createShareSession(sessionJson)) }
            }

            @JavascriptInterface
            fun shareGetSession(sessionId: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.getShareSession(sessionId)) }
            }

            @JavascriptInterface
            fun shareUpdateSession(sessionId: String, patchJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.updateShareSession(sessionId, patchJson)) }
            }

            @JavascriptInterface
            fun shareSubscribeSession(sessionId: String) {
              runOnUiThread {
                shareListeners.remove(sessionId)?.remove()
                val reg = syncShareRepo.observeShareSession(
                    sessionId,
                    onUpdate = { data -> emitShareEvent(sessionId, data) },
                    onError = { err -> emitShareEvent(sessionId, null, err) },
                )
                if (reg != null) shareListeners[sessionId] = reg
              }
            }

            @JavascriptInterface
            fun shareUnsubscribeSession(sessionId: String) {
              runOnUiThread { shareListeners.remove(sessionId)?.remove() }
            }

            @JavascriptInterface
            fun shareWriteRelayChunk(sessionId: String, chunkJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.writeRelayChunk(sessionId, chunkJson)) }
            }

            @JavascriptInterface
            fun shareListRelayChunks(sessionId: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.listRelayChunks(sessionId)) }
            }

            @JavascriptInterface
            fun shareDeleteRelayChunk(sessionId: String, chunkId: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, syncShareRepo.deleteRelayChunk(sessionId, chunkId)) }
            }

            @JavascriptInterface
            fun mailEnsureAccount(preferredHandle: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.ensureAccount(preferredHandle)) }
            }

            @JavascriptInterface
            fun mailClaimUserId(newHandle: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.claimUserId(newHandle)) }
            }

            @JavascriptInterface
            fun mailLookupUser(query: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.lookupUser(query)) }
            }

            @JavascriptInterface
            fun mailListDirectory(requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.listDirectory()) }
            }

            @JavascriptInterface
            fun mailSendMessage(payloadJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.sendMessage(payloadJson)) }
            }

            @JavascriptInterface
            fun mailFetchMailboxes(requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.fetchMailboxes()) }
            }

            @JavascriptInterface
            fun mailUpdateInboxMessage(messageId: String, patchJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.updateInboxMessage(messageId, patchJson)) }
            }

            @JavascriptInterface
            fun mailDeleteInboxMessage(messageId: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.deleteInboxMessage(messageId)) }
            }

            @JavascriptInterface
            fun mailUpdateSentMessage(messageId: String, patchJson: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.updateSentMessage(messageId, patchJson)) }
            }

            @JavascriptInterface
            fun mailDeleteSentMessage(messageId: String, requestId: String) {
              scope.launch { emitNativeResponse(requestId, zenithMailRepo.deleteSentMessage(messageId)) }
            }

            @JavascriptInterface
            fun mailSubscribeInbox() {
              runOnUiThread {
                mailInboxListenerRef.value?.remove()
                mailInboxListenerRef.value = zenithMailRepo.observeInbox(
                    onUpdate = { items -> emitMailInboxEvent(items) },
                    onError = { err -> emitMailInboxEvent(null, err) },
                )
              }
            }

            @JavascriptInterface
            fun mailUnsubscribeInbox() {
              runOnUiThread {
                mailInboxListenerRef.value?.remove()
                mailInboxListenerRef.value = null
              }
            }

            @JavascriptInterface
            fun openWifiSettings() {
              runOnUiThread {
                runCatching {
                  startActivity(Intent(Settings.ACTION_WIFI_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.recoverCatching {
                  startActivity(Intent(Settings.ACTION_WIRELESS_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.onFailure {
                  Toast.makeText(this@MainActivity, "Unable to open Android Wi-Fi Settings", Toast.LENGTH_SHORT).show()
                }
              }
            }

            @JavascriptInterface
            fun openBluetoothSettings() {
              runOnUiThread {
                runCatching {
                  startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.recoverCatching {
                  startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.onFailure {
                  Toast.makeText(this@MainActivity, "Unable to open Android Bluetooth Settings", Toast.LENGTH_SHORT).show()
                }
              }
            }

            @JavascriptInterface
            fun openDeviceSettings() {
              runOnUiThread {
                runCatching {
                  startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                }.onFailure {
                  Toast.makeText(this@MainActivity, "Unable to open Android Settings", Toast.LENGTH_SHORT).show()
                }
              }
            }

            @JavascriptInterface
            fun getSystemHardwareStatus(): String {
              return runCatching {
                val cm = getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
                val activeNet = cm?.activeNetwork
                val caps = activeNet?.let { cm.getNetworkCapabilities(it) }
                val hasInternet = caps?.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) == true
                val transport = when {
                  caps == null -> "none"
                  caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> "wifi"
                  caps.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> "cellular"
                  caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> "ethernet"
                  caps.hasTransport(NetworkCapabilities.TRANSPORT_BLUETOOTH) -> "bluetooth"
                  else -> "other"
                }
                val bm = getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
                val rawLevel = bm?.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY) ?: -1
                val level = if (rawLevel in 0..100) rawLevel else null
                val charging = bm?.isCharging ?: false
                JSONObject().apply {
                  put("platform", "android")
                  put("online", hasInternet)
                  put("transport", transport)
                  if (level != null) put("batteryLevel", level) else put("batteryLevel", JSONObject.NULL)
                  put("batteryCharging", charging)
                }.toString()
              }.getOrElse {
                """{"platform":"android","online":false,"transport":"unknown","batteryLevel":null,"batteryCharging":false}"""
              }
            }

            @JavascriptInterface
            fun askGemini(payloadJson: String, requestId: String) {
              scope.launch {
                val res =
                    try {
                      siriAiManager.generateReply(payloadJson).mapCatching { JSONObject(it) }
                    } catch (e: kotlinx.coroutines.CancellationException) {
                      throw e
                    } catch (t: Throwable) {
                      Result.failure(Exception(t.message ?: "Native Gemini bridge error"))
                    }
                emitNativeResponse(requestId, res)
              }
            }

            @JavascriptInterface
            fun openExternalUrl(rawUrl: String): Boolean {
              return runCatching {
                val uri = Uri.parse(rawUrl.trim())
                val scheme = uri.scheme?.lowercase() ?: return false
                if (scheme != "http" && scheme != "https" && scheme != "mailto" && scheme != "sms") {
                  return false
                }
                val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                  addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                startActivity(intent)
                true
              }.getOrDefault(false)
            }
          },
          "AetherNative",
      )

      webViewClient =
          object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest,
            ): WebResourceResponse? {
              return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?,
            ): Boolean {
              val uri = request?.url ?: return false
              val host = uri.host?.lowercase() ?: ""
              if (host == "appassets.androidplatform.net") return false
              val scheme = uri.scheme?.lowercase() ?: ""
              if (request.isForMainFrame && (scheme == "http" || scheme == "https" || scheme == "mailto" || scheme == "sms")) {
                return runCatching {
                  startActivity(Intent(Intent.ACTION_VIEW, uri).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                  })
                  true
                }.getOrDefault(true)
              }
              return false
            }

            override fun onPageFinished(view: WebView?, url: String?) {
              super.onPageFinished(view, url)
              onPageLoaded()
            }
          }

      webChromeClient =
          object : WebChromeClient() {
            override fun onPermissionRequest(request: PermissionRequest?) {
              if (request == null) return
              runOnUiThread {
                val needed = mutableListOf<String>()
                if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE) &&
                    ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.CAMERA,
                    ) != PackageManager.PERMISSION_GRANTED) {
                  needed.add(Manifest.permission.CAMERA)
                }
                if (request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE) &&
                    ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO,
                    ) != PackageManager.PERMISSION_GRANTED) {
                  needed.add(Manifest.permission.RECORD_AUDIO)
                }
                if (needed.isEmpty()) {
                  request.grant(request.resources)
                } else {
                  pendingWebPermissionRequest?.deny()
                  pendingWebPermissionRequest = request
                  mediaPermissionLauncher.launch(needed.toTypedArray())
                }
              }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?,
            ): Boolean {
              this@MainActivity.filePathCallback?.onReceiveValue(null)
              this@MainActivity.filePathCallback = filePathCallback
              val rawAccepts =
                  fileChooserParams?.acceptTypes
                      ?.flatMap { it.split(',') }
                      ?.map { it.trim().lowercase() }
                      ?.filter { it.isNotEmpty() }
                      ?: emptyList()
              val mappedMimeTypes = linkedSetOf<String>()
              var hasCustomExtension = false
              for (token in rawAccepts) {
                when {
                  token.contains('/') -> mappedMimeTypes.add(token)
                  token == ".html" || token == ".htm" -> mappedMimeTypes.add("text/html")
                  token == ".zip" -> {
                    mappedMimeTypes.add("application/zip")
                    mappedMimeTypes.add("application/x-zip-compressed")
                  }
                  token == ".json" -> mappedMimeTypes.add("application/json")
                  token == ".aetherapp.json" -> hasCustomExtension = true
                  token == ".txt" || token == ".md" -> mappedMimeTypes.add("text/plain")
                  token == ".css" -> mappedMimeTypes.add("text/css")
                  token == ".js" -> mappedMimeTypes.add("application/javascript")
                  token.startsWith(".") -> hasCustomExtension = true
                }
              }
              val launchMimeTypes =
                  if (hasCustomExtension || mappedMimeTypes.isEmpty()) {
                    arrayOf("*/*")
                  } else {
                    mappedMimeTypes.toTypedArray()
                  }
              return try {
                openDocumentsLauncher.launch(launchMimeTypes)
                true
              } catch (_: Exception) {
                this@MainActivity.filePathCallback = null
                false
              }
            }
          }

      loadUrl("https://appassets.androidplatform.net/assets/index.html")
    }
  }

  private class MimeAwareAssetsPathHandler(context: android.content.Context) :
      WebViewAssetLoader.PathHandler {
    private val delegate = WebViewAssetLoader.AssetsPathHandler(context)

    override fun handle(path: String): WebResourceResponse? {
      val response = delegate.handle(path) ?: return null
      val lower = path.lowercase()
      val mime =
          when {
            lower.endsWith(".html") -> "text/html"
            lower.endsWith(".js") || lower.endsWith(".mjs") -> "application/javascript"
            lower.endsWith(".css") -> "text/css"
            lower.endsWith(".json") || lower.endsWith(".webmanifest") -> "application/json"
            lower.endsWith(".svg") -> "image/svg+xml"
            lower.endsWith(".jpg") || lower.endsWith(".jpeg") -> "image/jpeg"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".webp") -> "image/webp"
            else -> response.mimeType ?: "application/octet-stream"
          }
      response.mimeType = mime
      if (mime.startsWith("text/") || mime == "application/javascript" || mime == "application/json") {
        response.encoding = "utf-8"
      }
      return response
    }
  }
}
