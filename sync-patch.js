/* Patch sync : file non-bloquante */
(function () {
  if (typeof cloudReconcilePosts !== "function") return;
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
        }, 15000);
      }
    }
  };
  console.info("[CROF] Patch sync non-bloquant activé");
})();
