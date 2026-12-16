/* Service worker minimal : aucune mise en cache, simple passe-plat reseau.
   Il rend l'application installable sans risque de contenu perime. */
self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", () => {});
