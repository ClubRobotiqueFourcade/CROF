document.addEventListener("DOMContentLoaded", () => {
  // posts realtime : une seule fois ici
  if (typeof subscribeToPostChanges === "function") {
    try { subscribeToPostChanges(); } catch (e) { console.warn("Abonnement posts :", e); }
  }
  // membres : déjà abonné dans app-ui.js — ne PAS rappeler ici
  // (évite l'erreur : cannot add postgres_changes after subscribe)

  void (async () => {
    try {
      await cloudLoadPosts(false);
    } catch (e) {
      console.warn("Premier chargement serveur :", e);
    }
    try {
      if (typeof scheduleCloudPostsSync === "function") scheduleCloudPostsSync();
      if (typeof cloudReconcilePosts === "function") void cloudReconcilePosts();
    } catch (e) {
      console.warn("Reprise de synchro :", e);
    }
  })();

  const refreshVisiblePosts = () => {
    if (document.visibilityState === "visible") {
      if (typeof scheduleCloudPostsReload === "function") scheduleCloudPostsReload(0, true);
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
  window.setInterval(refreshVisiblePosts, 8000);
  window.setInterval(() => {
    try {
      if (typeof pendingSyncIds !== "undefined" && pendingSyncIds && pendingSyncIds.size) {
        void cloudReconcilePosts();
      }
    } catch (_) {}
  }, 15000);
});
// ===== Fin synchronisation Supabase =====
