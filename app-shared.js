/* Charge le module partagé depuis le commit stable, puis corrige la synchro. */
(function () {
  var CDN = "https://cdn.jsdelivr.net/gh/ClubRobotiqueFourcade/CROF@5204e83b738d4e9d1d74330483c430d67e00fa69/app-shared.js";
  var xhr = new XMLHttpRequest();
  xhr.open("GET", CDN, false); // synchrone : les scripts suivants ont besoin de ces symboles
  try {
    xhr.send(null);
  } catch (e) {
    console.error("Impossible de charger app-shared :", e);
    return;
  }
  if (xhr.status < 200 || xhr.status >= 300) {
    console.error("Chargement app-shared échoué :", xhr.status);
    return;
  }
  // Exécute le code partagé original
  (0, eval)(xhr.responseText);

  // === Correctif synchronisation serveur ===
  if (typeof cloudReconcilePosts !== "function") return;

  cloudReconcilePosts = async function cloudReconcilePostsFixed() {
    if (typeof CLOUD_POSTS_ENABLED !== "undefined" && !CLOUD_POSTS_ENABLED) return;
    if (typeof pendingSyncIds === "undefined" || !pendingSyncIds) return;
    var hadFailure = false;
    for (var postId of [...pendingSyncIds]) {
      if (typeof deletedPostIds !== "undefined" && deletedPostIds.has(postId)) {
        pendingSyncIds.delete(postId);
        if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
        continue;
      }
      var post = (typeof POSTS !== "undefined" ? POSTS : []).find(function (item) {
        return String(item.id) === postId;
      });
      if (!post) {
        pendingSyncIds.delete(postId);
        if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
        continue;
      }
      var result;
      try {
        var isMemberPost = typeof isAdminMembre === "function" && !isAdminMembre() && /^actu-[0-9a-f]{64}$/.test(postId);
        result = isMemberPost ? await cloudPublishPost(post) : await cloudUpsertPost(post);
      } catch (error) {
        console.warn("Sync annonce exception :", (error && error.message) || error);
        hadFailure = true;
        continue;
      }
      if (result && result.duplicate) {
        var upsertResult = await cloudUpsertPost(post);
        if (!upsertResult.ok) {
          console.warn("Sync annonce interrompue :", upsertResult.message);
          hadFailure = true;
          continue;
        }
        pendingSyncIds.delete(postId);
        if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
        if (typeof scheduleCloudPostsReload === "function") scheduleCloudPostsReload(0);
        continue;
      }
      if (!result || !result.ok) {
        console.warn("Sync annonce interrompue :", result && result.message);
        hadFailure = true;
        continue;
      }
      pendingSyncIds.delete(postId);
      if (typeof persistPendingSyncIds === "function") persistPendingSyncIds();
    }
    if (hadFailure && pendingSyncIds.size) {
      if (typeof cloudSyncTimer !== "undefined") clearTimeout(cloudSyncTimer);
      cloudSyncTimer = setTimeout(cloudReconcilePosts, 15000);
    }
  };
})();
