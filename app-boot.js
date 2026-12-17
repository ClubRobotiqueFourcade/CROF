document.addEventListener("DOMContentLoaded", () => {
  // Realtime posts (une seule fois)
  if (typeof subscribeToPostChanges === "function") {
    try { subscribeToPostChanges(); } catch (e) { console.warn("Abonnement posts :", e); }
  }
  // membres : abonné dans app-ui.js uniquement

  // Premier chargement serveur (une fois)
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

  // --- Performance : moins de polling ---
  // Realtime gère les mises à jour ; le polling n'est qu'un filet de sécurité.
  let lastVisibilityRefresh = 0;
  const MIN_FOCUS_REFRESH_MS = 45000;   // pas de reload à chaque focus
  const POLL_INTERVAL_MS = 60000;       // 60s au lieu de 8s
  const SYNC_RETRY_MS = 30000;          // 30s au lieu de 15s

  const softRefresh = (force = false) => {
    if (document.visibilityState !== "visible") return;
    const now = Date.now();
    if (!force && now - lastVisibilityRefresh < MIN_FOCUS_REFRESH_MS) return;
    lastVisibilityRefresh = now;
    try {
      // latestOnly = true → léger, pas un full reload
      if (typeof scheduleCloudPostsReload === "function") scheduleCloudPostsReload(0, true);
      if (typeof scheduleCloudPostsSync === "function") scheduleCloudPostsSync();
      if (typeof pendingSyncIds !== "undefined" && pendingSyncIds && pendingSyncIds.size && typeof cloudReconcilePosts === "function") {
        void cloudReconcilePosts();
      }
    } catch (_) {}
  };

  window.addEventListener("focus", () => softRefresh(false));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") softRefresh(false);
  });
  window.setInterval(() => softRefresh(true), POLL_INTERVAL_MS);
  window.setInterval(() => {
    try {
      if (typeof pendingSyncIds !== "undefined" && pendingSyncIds && pendingSyncIds.size) {
        void cloudReconcilePosts();
      }
    } catch (_) {}
  }, SYNC_RETRY_MS);
});
// ===== Fin synchronisation Supabase =====
