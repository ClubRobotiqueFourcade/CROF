/* Patch CROF : sync non-bloquante + Realtime idempotent + perf */
(function () {
  // --- Realtime membres : une seule souscription ---
  if (typeof subscribeToMemberChanges === "function") {
    let membersSubscribed = false;
    subscribeToMemberChanges = function safeSubscribeToMemberChanges() {
      if (membersSubscribed) return;
      if (typeof CLOUD_POSTS_ENABLED !== "undefined" && !CLOUD_POSTS_ENABLED) return;
      if (typeof supabaseClient === "undefined" || !supabaseClient) return;
      membersSubscribed = true;
      try {
        supabaseClient
          .channel("members-sidebar-live")
          .on("postgres_changes", { event: "*", schema: "public", table: "members" }, loadMemberDirectory)
          .on("postgres_changes", { event: "*", schema: "public", table: "deleted_members" }, loadMemberDirectory)
          .subscribe();
      } catch (e) {
        membersSubscribed = false;
        console.warn("Abonnement membres impossible :", e);
      }
    };
  }

  // --- Realtime posts : une seule souscription ---
  if (typeof subscribeToPostChanges === "function") {
    let postsSubscribed = false;
    const originalPosts = subscribeToPostChanges;
    subscribeToPostChanges = function safeSubscribeToPostChanges() {
      if (postsSubscribed) return;
      if (typeof CLOUD_POSTS_ENABLED !== "undefined" && !CLOUD_POSTS_ENABLED) return;
      if (typeof supabaseClient === "undefined" || !supabaseClient) return;
      postsSubscribed = true;
      try {
        originalPosts();
      } catch (e) {
        postsSubscribed = false;
        console.warn("Abonnement posts impossible :", e);
      }
    };
  }

  // --- Prefetch pièces jointes : différé (ne bloque plus le premier rendu) ---
  if (typeof prefetchPostAttachments === "function") {
    const originalPrefetch = prefetchPostAttachments;
    let prefetchScheduled = false;
    prefetchPostAttachments = function deferredPrefetchPostAttachments() {
      if (prefetchScheduled) return;
      prefetchScheduled = true;
      const run = function () {
        try { originalPrefetch(); } catch (e) { console.warn("Prefetch PJ :", e); }
      };
      if (typeof requestIdleCallback === "function") {
        requestIdleCallback(run, { timeout: 4000 });
      } else {
        setTimeout(run, 2500);
      }
    };
  }

  // --- File d'attente sync non-bloquante ---
  if (typeof cloudReconcilePosts !== "function") {
    console.info("[CROF] Patch Realtime + perf activé (sans reconcile)");
    return;
  }
  let cloudReconcileInFlight = false;
  let cloudReconcileRetryTimer = null;
  cloudReconcilePosts = async function patchedCloudReconcilePosts() {
    if (typeof CLOUD_POSTS_ENABLED !== "undefined" && !CLOUD_POSTS_ENABLED) return;
    if (cloudReconcileInFlight) return;
    cloudReconcileInFlight = true;
    let hadFailure = false;
    try {
      if (typeof pendingSyncIds === "undefined" || !pendingSyncIds) return;
      const deleted = typeof deletedPostIds !== "undefined" ? deletedPostIds : new Set();
      for (const postId of [...pendingSyncIds]) {
        if (deleted.has(postId)) {
          pendingSyncIds.delete(postId);
          continue;
        }
        const post = (typeof POSTS !== "undefined" ? POSTS : []).find((item) => String(item.id) === postId);
        if (!post) {
          pendingSyncIds.delete(postId);
          console.warn("Sync : retrait d'un id orphelin de la file", postId);
        }
      }
      if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();

      for (const postId of [...pendingSyncIds]) {
        if (deleted.has(postId)) {
          pendingSyncIds.delete(postId);
          if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
          continue;
        }
        const post = (typeof POSTS !== "undefined" ? POSTS : []).find((item) => String(item.id) === postId);
        if (!post) {
          pendingSyncIds.delete(postId);
          if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
          continue;
        }
        let result;
        try {
          const isMemberHash = !(typeof isAdminMembre === "function" && isAdminMembre()) && /^actu-[0-9a-f]{64}$/.test(postId);
          result = isMemberHash && typeof cloudPublishPost === "function"
            ? await cloudPublishPost(post)
            : await cloudUpsertPost(post);
        } catch (err) {
          console.warn("Sync annonce exception :", postId, err && err.message ? err.message : err);
          hadFailure = true;
          continue;
        }
        if (result && result.duplicate) {
          const upsertResult = await cloudUpsertPost(post);
          if (!upsertResult.ok) {
            console.warn("Sync annonce (duplicate→upsert) échouée, on continue :", upsertResult.message);
            hadFailure = true;
            continue;
          }
          pendingSyncIds.delete(postId);
          if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
          if (typeof scheduleCloudPostsReload === "function") scheduleCloudPostsReload(0);
          continue;
        }
        if (!result || !result.ok) {
          console.warn("Sync annonce échouée, on continue la file :", (result && result.message) || "erreur inconnue");
          hadFailure = true;
          continue;
        }
        pendingSyncIds.delete(postId);
        if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
      }
    } finally {
      cloudReconcileInFlight = false;
      if (hadFailure && pendingSyncIds && pendingSyncIds.size) {
        clearTimeout(cloudReconcileRetryTimer);
        cloudReconcileRetryTimer = setTimeout(function () {
          void cloudReconcilePosts();
        }, 30000);
      }
    }
  };
  console.info("[CROF] Patch sync + Realtime + perf activé");
})();
