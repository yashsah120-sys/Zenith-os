const {
  initializeTestEnvironment,
  assertFails,
  assertSucceeds,
} = require("@firebase/rules-unit-testing");
const { test, before, after, beforeEach } = require("node:test");
const fs = require("node:fs");

let testEnv;
const PROJECT_ID = process.env.GCP_PROJECT || "demo-no-project";
const ALICE_UID = "alice_uid_123";
const BOB_UID = "bob_uid_456";

const [emulatorHost, emulatorPortStr] = (
  process.env.FIRESTORE_EMULATOR_HOST || "127.0.0.1:8085"
).split(":");
const emulatorPort = parseInt(emulatorPortStr, 10);

before(async () => {
  const rules = fs.readFileSync("./firestore.rules", "utf8");
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      rules,
      host: emulatorHost,
      port: emulatorPort,
    },
  });
});

after(async () => {
  if (testEnv) {
    await testEnv.cleanup();
  }
});

beforeEach(async () => {
  if (testEnv) {
    await testEnv.clearFirestore();
  }
});

test("Unauthenticated user: cannot read, list, or write user workspaces", async () => {
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  await assertFails(unauthDb.collection("users").doc(ALICE_UID).get());
  await assertFails(unauthDb.collection("users").get());
  await assertFails(
    unauthDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Unauthorized",
      email: "unauth@example.com",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

test("Authenticated owner: valid Kotlin create & partial update payloads succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const created = new Date(Date.now() - 10000);

  // Create without optional photoUrl (matching .filterValues { it != null }) and without @DocumentId `id`
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Alice Zenith",
      email: "alice@example.com",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: created,
      updatedAt: created,
    })
  );

  // Partial update preserving createdAt and userId
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).update({
      theme: "light",
      accentColor: "#5e5ce6",
      wallpaperId: "liquid-glass",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reading own workspace document succeeds
  await assertSucceeds(aliceDb.collection("users").doc(ALICE_UID).get());
});

test("Security invariants: reject @DocumentId id key, ghost fields, future timestamps, and immutable field mutation", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const past = new Date(Date.now() - 10000);

  // Reject `@DocumentId` `id` field inside payload
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).set({
      id: ALICE_UID,
      userId: ALICE_UID,
      displayName: "Alice",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Reject ghost / RBAC field injection
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Alice",
      role: "admin",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Reject future timestamp
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Alice",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: new Date(Date.now() + 60000),
      updatedAt: past,
    })
  );

  // Seed valid workspace first, then attempt immutable createdAt/userId tamper on update
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).set({
      userId: ALICE_UID,
      displayName: "Alice",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: past,
      updatedAt: past,
    })
  );

  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      createdAt: new Date(Date.now() - 500),
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).update({
      userId: BOB_UID,
      updatedAt: new Date(Date.now() - 500),
    })
  );
});

test("Cross-user isolation: user cannot read, list, create, or update another user's workspace", async () => {
  await testEnv.withSecurityRulesDisabled(async (ctx) => {
    await ctx.firestore().collection("users").doc(BOB_UID).set({
      userId: BOB_UID,
      displayName: "Bob",
      email: "bob@example.com",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: new Date(Date.now() - 10000),
      updatedAt: new Date(Date.now() - 10000),
    });
  });

  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  await assertFails(aliceDb.collection("users").doc(BOB_UID).get());
  await assertFails(aliceDb.collection("users").get());
  await assertFails(
    aliceDb.collection("users").doc(BOB_UID).update({
      displayName: "Hijacked",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(BOB_UID).set({
      userId: ALICE_UID,
      displayName: "Spoofed",
      theme: "dark",
      accentColor: "#0a84ff",
      wallpaperId: "alpine-aurora",
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );
});

function validStoreAppPayload(uid, appId = "custom_html_demo") {
  const past = new Date(Date.now() - 5000);
  return {
    appId,
    authorUid: uid,
    authorName: "Alice Creator",
    visibility: "public",
    name: "HTML Demo Widget",
    version: "1.0.0",
    category: "Utilities",
    iconKey: "converter",
    description: "Published HTML mini app shared across Zenith OS users.",
    developer: "Alice Studio",
    developerBio: "Building local web tools",
    changelog: "Initial HTML publish",
    publishMethod: "html_upload",
    entryHtml: "<!DOCTYPE html><html><body><h1>Hello Zenith OS</h1></body></html>",
    filesHtml: "<h1>Hello Zenith OS</h1>",
    filesCss: "body{font-family:sans-serif;}",
    filesJs: "console.log('ready');",
    permissions: ["storage.app"],
    requiredServices: ["storage", "events", "wm"],
    supportedFileTypes: [],
    minAetherOS: "27.0",
    defaultWidth: 640,
    defaultHeight: 480,
    multiWindow: false,
    createdAt: past,
    updatedAt: past,
  };
}

test("Global App Store: signed-in users publish HTML apps visible to all signed-in users, while unauthenticated access is denied", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const appId = "alice_weather_widget";

  // Unauthenticated cannot read or publish
  await assertFails(unauthDb.collection("store_apps").doc(appId).get());
  await assertFails(unauthDb.collection("store_apps").where("visibility", "==", "public").get());
  await assertFails(unauthDb.collection("store_apps").doc(appId).set(validStoreAppPayload(ALICE_UID, appId)));

  // Preflight get() on a non-existent appId before create MUST succeed (exists == false)
  const preSnap = await assertSucceeds(aliceDb.collection("store_apps").doc(appId).get());
  if (preSnap.exists) {
    throw new Error("Expected preflight store_apps snapshot not to exist yet");
  }

  // Alice publishes minimal Kotlin StoreApp.toCreateMap payload (omits optional nullable fields)
  const kotlinMinimalAppId = "kotlin_studio_app";
  const kotlinCreated = new Date(Date.now() - 4000);
  await assertSucceeds(aliceDb.collection("store_apps").doc(kotlinMinimalAppId).get());
  await assertSucceeds(
    aliceDb.collection("store_apps").doc(kotlinMinimalAppId).set({
      appId: kotlinMinimalAppId,
      authorUid: ALICE_UID,
      authorName: "Alice Creator",
      visibility: "public",
      name: "Studio App",
      version: "1.0.0",
      category: "Utilities",
      iconKey: "creatorhub",
      description: "Published HTML web application.",
      developer: "Alice Creator",
      publishMethod: "creator_studio",
      entryHtml: "<!DOCTYPE html><html><body>Hi</body></html>",
      permissions: [],
      defaultWidth: 640,
      defaultHeight: 480,
      multiWindow: false,
      createdAt: kotlinCreated,
      updatedAt: kotlinCreated,
    })
  );

  // Alice publishes HTML app with full optional fields
  await assertSucceeds(aliceDb.collection("store_apps").doc(appId).set(validStoreAppPayload(ALICE_UID, appId)));

  // Bob can get & list public store apps when querying visibility == 'public'
  await assertSucceeds(bobDb.collection("store_apps").doc(appId).get());
  await assertSucceeds(bobDb.collection("store_apps").where("visibility", "==", "public").get());

  // Unfiltered list without visibility constraint fails because rule evaluates existing().visibility
  await assertFails(bobDb.collection("store_apps").get());
});

test("Global App Store: only author can update/delete, and invalid payloads, PII, or ID spoofing are rejected", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const appId = "bob_canvas_tool";

  await assertSucceeds(aliceDb.collection("store_apps").doc(appId).set(validStoreAppPayload(ALICE_UID, appId)));

  // Bob cannot modify or unpublish Alice's app
  await assertFails(
    bobDb.collection("store_apps").doc(appId).update({
      name: "Hijacked App",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(bobDb.collection("store_apps").doc(appId).delete());

  // Alice can update her own app preserving authorUid & createdAt
  await assertSucceeds(
    aliceDb.collection("store_apps").doc(appId).update({
      version: "1.1.0",
      changelog: "Updated layout",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Reject immutable authorUid or createdAt tamper
  await assertFails(
    aliceDb.collection("store_apps").doc(appId).update({
      authorUid: BOB_UID,
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Reject PII (email), @DocumentId `id`, or author spoofing on create
  const piiPayload = { ...validStoreAppPayload(BOB_UID, "bob_pii_app"), email: "bob@example.com" };
  await assertFails(bobDb.collection("store_apps").doc("bob_pii_app").set(piiPayload));

  const idInjectPayload = { ...validStoreAppPayload(BOB_UID, "bob_id_app"), id: "bob_id_app" };
  await assertFails(bobDb.collection("store_apps").doc("bob_id_app").set(idInjectPayload));

  await assertFails(bobDb.collection("store_apps").doc("spoof_author").set(validStoreAppPayload(ALICE_UID, "spoof_author")));

  // Author Alice can unpublish/delete her own app
  await assertSucceeds(aliceDb.collection("store_apps").doc(appId).delete());
});

test("Zenith Sync: device registration, sync_items/sync_history, cross-user isolation, and device revocation enforcement", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const past = new Date(Date.now() - 5000);
  const devA = "dev_alice_pixel";
  const devB = "dev_alice_tablet";

  // Register device A
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("devices").doc(devA).set({
      deviceId: devA,
      userId: ALICE_UID,
      name: "Pixel Browser",
      platform: "Android WebView",
      revoked: false,
      pairingVerified: true,
      syncEpoch: 1,
      lastSeenAt: past,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Active device can write sync_items and sync_history
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("sync_items").doc("item_personalization").set({
      itemId: "item_personalization",
      category: "personalization",
      scopeKey: "personalization:main",
      revision: 1,
      hash: "sha256_abc123",
      payloadJson: JSON.stringify({ theme: "dark", lockWallpaperId: "solar-bloom" }),
      deviceId: devA,
      deleted: false,
      clientUpdatedAt: Date.now() - 5000,
      createdAt: past,
      updatedAt: past,
    })
  );

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("sync_history").doc("hist_1").set({
      entryId: "hist_1",
      deviceId: devA,
      deviceName: "Pixel Browser",
      status: "success",
      summary: "Pushed 1 item",
      itemsPushed: 1,
      itemsPulled: 0,
      conflictsCount: 0,
      createdAt: past,
    })
  );

  // Bob cannot read or write Alice's devices or sync_items
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("devices").doc(devA).get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("sync_items").get());

  // Unregistered device cannot push sync_items
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("sync_items").doc("item_fake").set({
      itemId: "item_fake",
      category: "settings",
      scopeKey: "settings:main",
      revision: 1,
      hash: "sha256_xyz",
      payloadJson: "{}",
      deviceId: devB,
      deleted: false,
      clientUpdatedAt: Date.now() - 5000,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Revoking devA blocks subsequent sync_items & sync_history writes from devA
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("devices").doc(devA).update({
      revoked: true,
      lastSeenAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("sync_items").doc("item_personalization").update({
      revision: 2,
      hash: "sha256_revoked",
      payloadJson: JSON.stringify({ theme: "light" }),
      deviceId: devA,
      deleted: false,
      clientUpdatedAt: Date.now() - 500,
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("sync_history").doc("hist_2").set({
      entryId: "hist_2",
      deviceId: devA,
      deviceName: "Pixel Browser",
      status: "success",
      summary: "Should fail when revoked",
      itemsPushed: 1,
      itemsPulled: 0,
      conflictsCount: 0,
      createdAt: new Date(Date.now() - 500),
    })
  );
});

test("Encrypted Password Vault: allows ciphertext-only DEK metadata & entries, strictly rejects plaintext secret fields", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const past = new Date(Date.now() - 5000);
  const devId = "dev_alice_vault";

  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("devices").doc(devId).set({
      deviceId: devId,
      userId: ALICE_UID,
      name: "Vault Desktop",
      platform: "Web",
      revoked: false,
      lastSeenAt: past,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Valid wrapped DEK metadata succeeds
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("vault_meta").doc("default").set({
      metaId: "default",
      keyVersion: 2,
      primaryVerifier: "salt1:iv1:cipher_verifier_hex",
      recoveryVerifier: "salt2:iv2:recovery_verifier_hex",
      wrappedDekPrimary: "salt3:iv3:wrapped_dek_primary_base64",
      wrappedDekRecovery: "salt4:iv4:wrapped_dek_recovery_base64",
      deviceId: devId,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Valid ciphertext-only vault entry succeeds
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("vault").doc("vault_1").set({
      entryId: "vault_1",
      keyVersion: 2,
      salt: "00112233445566778899aabbccddeeff",
      iv: "0102030405060708090a0b0c",
      cipher: "base64ciphertextpayload==",
      deviceId: devId,
      deleted: false,
      clientUpdatedAt: Date.now() - 5000,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Plaintext password/username/site/recoveryKey injection MUST FAIL
  await assertFails(
    aliceDb.collection("users").doc(ALICE_UID).collection("vault").doc("vault_bad").set({
      entryId: "vault_bad",
      keyVersion: 2,
      salt: "00112233445566778899aabbccddeeff",
      iv: "0102030405060708090a0b0c",
      cipher: "base64ciphertextpayload==",
      password: "SuperSecretPlaintextPassword",
      deviceId: devId,
      deleted: false,
      clientUpdatedAt: Date.now() - 5000,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Cross-user read denied
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("vault").get());
  await assertFails(bobDb.collection("users").doc(ALICE_UID).collection("vault_meta").doc("default").get());
});

test("Zenith Share: blocks unauthenticated access and public listing, permits authorized peer pairing and encrypted relay", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const charlieDb = testEnv.authenticatedContext("charlie_uid_789").firestore();
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const sessionId = "shr_9a8b7c6d5e";
  const past = new Date(Date.now() - 3000);
  const future = new Date(Date.now() + 600000);

  // Unauthenticated denied
  await assertFails(unauthDb.collection("share_sessions").doc(sessionId).get());

  // Preflight get() on non-existent session & relay chunk MUST succeed cleanly
  const missingSess = await assertSucceeds(bobDb.collection("share_sessions").doc(sessionId).get());
  if (missingSess.exists) {
    throw new Error("Expected missing session not to exist");
  }
  const missingChunk = await assertSucceeds(
    bobDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").get()
  );
  if (missingChunk.exists) {
    throw new Error("Expected missing chunk not to exist");
  }

  // Sender Alice creates waiting session
  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).set({
      sessionId,
      pairingCodeHash: "hash_pair_1234",
      senderUid: ALICE_UID,
      senderName: "Alice Desktop",
      senderDeviceId: "dev_alice_1",
      participantUids: [ALICE_UID],
      transportMode: "pending",
      status: "waiting",
      manifestJson: JSON.stringify([{ fileId: "f1", name: "photo.png", size: 2048 }]),
      expiresAt: future,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Public un-scoped listing by Charlie fails!
  await assertFails(charlieDb.collection("share_sessions").get());
  await assertFails(bobDb.collection("share_sessions").get());

  // Bob (knowing exact unguessable sessionId from QR/pairing code) can get & join session
  await assertSucceeds(bobDb.collection("share_sessions").doc(sessionId).get());
  await assertSucceeds(
    bobDb.collection("share_sessions").doc(sessionId).update({
      receiverUid: BOB_UID,
      receiverName: "Bob Phone",
      receiverDeviceId: "dev_bob_1",
      participantUids: [ALICE_UID, BOB_UID],
      transportMode: "relay",
      status: "accepted",
      answerSdp: "",
      receiverIceJson: "",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  // Sender Alice uploads encrypted relay chunk scoped to participants (order-independent set equality)
  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").set({
      chunkId: "chunk_0",
      fileId: "f1",
      chunkIndex: 0,
      senderUid: ALICE_UID,
      participantUids: [BOB_UID, ALICE_UID],
      iv: "iv_base64_01234567",
      cipher: "encrypted_chunk_ciphertext_base64",
      sha256: "0123456789abcdef0123456789abcdef",
      createdAt: new Date(Date.now() - 500),
    })
  );

  // Authorized recipient Bob can get & list relay chunks; unrelated Charlie CANNOT read or list relay chunks
  await assertSucceeds(bobDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").get());
  await assertSucceeds(
    bobDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").where("participantUids", "array-contains", BOB_UID).get()
  );
  await assertFails(charlieDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").get());
  await assertFails(charlieDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").get());

  // Bob marks session completed and cleans up received relay chunk
  await assertSucceeds(
    bobDb.collection("share_sessions").doc(sessionId).update({
      status: "completed",
      transportMode: "relay",
      updatedAt: new Date(Date.now() - 200),
    })
  );
  await assertSucceeds(bobDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").delete());
});

test("Zenith Share: same-account cross-device pairing and encrypted relay succeed", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const sessionId = "shr_sameuser01";
  const past = new Date(Date.now() - 3000);
  const future = new Date(Date.now() + 600000);

  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).set({
      sessionId,
      pairingCodeHash: "hash_pair_same",
      senderUid: ALICE_UID,
      senderName: "Alice Phone",
      senderDeviceId: "dev_alice_phone",
      participantUids: [ALICE_UID],
      transportMode: "pending",
      status: "waiting",
      manifestJson: JSON.stringify([{ fileId: "f1", name: "doc.txt", size: 64 }]),
      expiresAt: future,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Second device signed into the same Google account joins with deduplicated participantUids
  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).update({
      receiverUid: ALICE_UID,
      receiverName: "Alice Laptop",
      receiverDeviceId: "dev_alice_laptop",
      participantUids: [ALICE_UID],
      transportMode: "relay",
      status: "accepted",
      answerSdp: "",
      receiverIceJson: "",
      updatedAt: new Date(Date.now() - 1000),
    })
  );

  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").set({
      chunkId: "chunk_0",
      fileId: "f1",
      chunkIndex: 0,
      senderUid: ALICE_UID,
      participantUids: [ALICE_UID],
      iv: "iv_base64_01234567",
      cipher: "encrypted_chunk_ciphertext_base64",
      sha256: "0123456789abcdef0123456789abcdef",
      createdAt: new Date(Date.now() - 500),
    })
  );

  await assertSucceeds(
    aliceDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").where("participantUids", "array-contains", ALICE_UID).get()
  );
  await assertSucceeds(aliceDb.collection("share_sessions").doc(sessionId).collection("relay_chunks").doc("chunk_0").delete());
});

test("Zenith User IDs: claim unique handle, lookup, directory list, switch handle, block hijacking/PII", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const unauthDb = testEnv.unauthenticatedContext().firestore();
  const past = new Date(Date.now() - 4000);

  // Unauthenticated access denied
  await assertFails(unauthDb.collection("zenith_ids").doc("alice").get());
  await assertFails(unauthDb.collection("zenith_accounts").doc(ALICE_UID).get());

  // Preflight check on non-existent handle succeeds cleanly
  const pre = await assertSucceeds(aliceDb.collection("zenith_ids").doc("alice_dev").get());
  if (pre.exists) throw new Error("Expected handle not to exist");

  // Alice reserves zenith_ids/alice_dev and binds zenith_accounts/ALICE_UID
  await assertSucceeds(
    aliceDb.collection("zenith_ids").doc("alice_dev").set({
      zenithId: "alice_dev",
      ownerUid: ALICE_UID,
      displayName: "Alice Zenith",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertSucceeds(
    aliceDb.collection("zenith_accounts").doc(ALICE_UID).set({
      uid: ALICE_UID,
      zenithId: "alice_dev",
      displayName: "Alice Zenith",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Reject PII (email) on zenith_ids or zenith_accounts
  await assertFails(
    bobDb.collection("zenith_ids").doc("bob_pii").set({
      zenithId: "bob_pii",
      ownerUid: BOB_UID,
      displayName: "Bob",
      email: "bob@example.com",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Reject invalid handle characters
  await assertFails(
    bobDb.collection("zenith_ids").doc("Alice.Caps!").set({
      zenithId: "Alice.Caps!",
      ownerUid: BOB_UID,
      displayName: "Bob",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Bob cannot hijack or overwrite Alice's handle or account
  await assertFails(
    bobDb.collection("zenith_ids").doc("alice_dev").set({
      zenithId: "alice_dev",
      ownerUid: BOB_UID,
      displayName: "Hijacker",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertFails(bobDb.collection("zenith_ids").doc("alice_dev").delete());
  await assertFails(
    bobDb.collection("zenith_accounts").doc(BOB_UID).set({
      uid: BOB_UID,
      zenithId: "alice_dev",
      displayName: "Bob",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Bob can query public directory & register his own handle
  await assertSucceeds(
    bobDb.collection("zenith_ids").where("visibility", "==", "public").get()
  );
  await assertFails(bobDb.collection("zenith_ids").get());
  await assertFails(bobDb.collection("zenith_accounts").get());

  // Alice switches handle cleanly to alice_os and deletes old handle
  await assertSucceeds(
    aliceDb.collection("zenith_ids").doc("alice_os").set({
      zenithId: "alice_os",
      ownerUid: ALICE_UID,
      displayName: "Alice Zenith",
      visibility: "public",
      createdAt: past,
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertSucceeds(
    aliceDb.collection("zenith_accounts").doc(ALICE_UID).update({
      zenithId: "alice_os",
      updatedAt: new Date(Date.now() - 500),
    })
  );
  await assertSucceeds(aliceDb.collection("zenith_ids").doc("alice_dev").delete());
});

test("Zenith Mail: verified cross-user delivery, recipient-only inbox access, sender sent_mail sync, and anti-spoofing", async () => {
  const aliceDb = testEnv.authenticatedContext(ALICE_UID).firestore();
  const bobDb = testEnv.authenticatedContext(BOB_UID).firestore();
  const charlieDb = testEnv.authenticatedContext("charlie_uid_789").firestore();
  const past = new Date(Date.now() - 5000);

  // Register Alice & Bob Zenith IDs
  await assertSucceeds(
    aliceDb.collection("zenith_ids").doc("alice").set({
      zenithId: "alice",
      ownerUid: ALICE_UID,
      displayName: "Alice",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertSucceeds(
    bobDb.collection("zenith_ids").doc("bob").set({
      zenithId: "bob",
      ownerUid: BOB_UID,
      displayName: "Bob",
      visibility: "public",
      createdAt: past,
      updatedAt: past,
    })
  );

  // Reject spoofing senderZenithId or mismatched recipientUid
  await assertFails(
    aliceDb.collection("mail_inbox").doc("msg_spoof").set({
      messageId: "msg_spoof",
      senderUid: ALICE_UID,
      senderZenithId: "bob",
      senderName: "Spoof",
      recipientUid: BOB_UID,
      recipientZenithId: "bob",
      subject: "Fake",
      body: "Spoofed sender handle",
      folder: "inbox",
      read: false,
      starred: false,
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertFails(
    aliceDb.collection("mail_inbox").doc("msg_bad_rcpt").set({
      messageId: "msg_bad_rcpt",
      senderUid: ALICE_UID,
      senderZenithId: "alice",
      senderName: "Alice",
      recipientUid: "charlie_uid_789",
      recipientZenithId: "bob",
      subject: "Mismatch",
      body: "Recipient UID does not own bob",
      folder: "inbox",
      read: false,
      starred: false,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Valid cross-user send Alice -> Bob + Alice sent_mail copy
  const msgId = "mail_msg_001";
  await assertSucceeds(
    aliceDb.collection("mail_inbox").doc(msgId).set({
      messageId: msgId,
      senderUid: ALICE_UID,
      senderZenithId: "alice",
      senderName: "Alice",
      recipientUid: BOB_UID,
      recipientZenithId: "bob",
      recipientName: "Bob",
      subject: "Hello from Zenith OS",
      body: "Testing real cross-user mail delivery!",
      folder: "inbox",
      read: false,
      starred: false,
      createdAt: past,
      updatedAt: past,
    })
  );
  await assertSucceeds(
    aliceDb.collection("users").doc(ALICE_UID).collection("sent_mail").doc(msgId).set({
      messageId: msgId,
      senderUid: ALICE_UID,
      senderZenithId: "alice",
      senderName: "Alice",
      recipientUid: BOB_UID,
      recipientZenithId: "bob",
      recipientName: "Bob",
      subject: "Hello from Zenith OS",
      body: "Testing real cross-user mail delivery!",
      folder: "sent",
      read: true,
      starred: false,
      createdAt: past,
      updatedAt: past,
    })
  );

  // Bob lists & reads his inbox; Charlie cannot read Bob's inbox or Alice's sent_mail
  await assertSucceeds(
    bobDb.collection("mail_inbox").where("recipientUid", "==", BOB_UID).get()
  );
  await assertFails(charlieDb.collection("mail_inbox").doc(msgId).get());
  await assertFails(charlieDb.collection("mail_inbox").get());
  await assertFails(
    charlieDb.collection("users").doc(ALICE_UID).collection("sent_mail").get()
  );

  // Bob can mark read / star / trash, but cannot mutate subject or sender
  await assertSucceeds(
    bobDb.collection("mail_inbox").doc(msgId).update({
      read: true,
      starred: true,
      folder: "trash",
      updatedAt: new Date(Date.now() - 1000),
    })
  );
  await assertFails(
    bobDb.collection("mail_inbox").doc(msgId).update({
      subject: "Tampered Subject",
      updatedAt: new Date(Date.now() - 500),
    })
  );

  // Bob can delete his received mail; Alice cannot delete from Bob's inbox
  await assertFails(aliceDb.collection("mail_inbox").doc(msgId).delete());
  await assertSucceeds(bobDb.collection("mail_inbox").doc(msgId).delete());
});




