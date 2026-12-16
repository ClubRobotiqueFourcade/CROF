document.addEventListener("DOMContentLoaded", () => {
  subscribeToPostChanges();
  void cloudLoadPosts(false);
  const refreshVisiblePosts = () => {
    if (document.visibilityState === "visible") scheduleCloudPostsReload(0, true);
  };
  window.addEventListener("focus", refreshVisiblePosts);
  document.addEventListener("visibilitychange", refreshVisiblePosts);
  window.setInterval(refreshVisiblePosts, 10000);
});
// ===== Fin synchronisation Supabase =====

