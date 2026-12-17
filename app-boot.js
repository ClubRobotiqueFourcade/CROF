document.addEventListener("DOMContentLoaded", () => {
  subscribeToPostChanges();
  if (typeof subscribeToMemberChanges === "function") {
    try { subscribeToMemberChanges(); } catch (e) { console.warn("Abonnement membres :", e); }
  }
  void (async () => {
    try {
      await cloudLoadPosts(false);
    } catch (e) {
      console.warn("Premier chargement serveur :", e);
    }
    // Pousse immédiatement les annonces locales encore en attente
    try {
      if (typeof scheduleCloudPostsSync === "function") scheduleCloudPostsSync();
      if (typeof cloudReconcilePosts === "function") void cloudReconcilePosts();
    } catch (e) {
      console.warn("Reprise de synchro :", e);
    }
  })();
  const refreshVisiblePosts = () => {
    if (document.visibilityState === "visible") {
      scheduleCloudPostsReload(0, true);
      try {
        if (typeof scheduleCloudPostsSync === "function") scheduleCloudPostsSync();
        if (typeof pendingSyncIds !== "undefined" && pendingSyncIds && pendingSyncIds.size && typeof cloudReconcilePosts === "function") {
          void cloudReconcilePosts();
        }
      } catch (_) {}
    }
  };
  window.addEventListener("focus", refreshVisiblePosts);
  document.addEventListener("visibilitychange", refreshVisiblePosts);
  // Polling plus robuste : 8s
  window.setInterval(refreshVisiblePosts, 8000);
  // Reprise périodique de la file d'attente de sync (réseau coupé puis rétabli)
  window.setInterval(() => {
    try {
      if (typeof pendingSyncIds !== "undefined" && pendingSyncIds && pendingSyncIds.size) {
        void cloudReconcilePosts();
      }
    } catch (_) {}
  }, 15000);
});
// ===== Fin synchronisation Supabase =====
