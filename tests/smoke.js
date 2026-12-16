"use strict";
const fs = require("fs");
const path = require("path");
const { JSDOM, VirtualConsole } = require("jsdom");

const REPO = path.join(__dirname, "..");
const files = process.argv.slice(2);
if (!files.length) { console.error("usage: node smoke.js app-shared.js app-1.js ..."); process.exit(2); }

let html = fs.readFileSync(path.join(REPO, "index.html"), "utf8");
html = html.replace(/<script src="https:\/\/cdn\.jsdelivr\.net[^"]*"><\/script>/g, "");
html = html.replace(/<link rel="stylesheet"[^>]*>/g, "");
html = html.replace(/<script src="app[^"]*"><\/script>/g, "");

const vc = new VirtualConsole();
const errors = [];
const consoleErrors = [];
vc.on("jsdomError", (e) => errors.push(String(e && e.message || e)));
vc.on("error", (...a) => consoleErrors.push(a.map(String).join(" ")));

const dom = new JSDOM(html, { runScripts: "dangerously", url: "https://clubrobotiquefourcade.github.io/CROF/", virtualConsole: vc, pretendToBeVisual: true });
const { window } = dom;
const { document } = window;

window.fetch = () => Promise.resolve({ ok: false, status: 0, json: async () => ({}) });
if (!window.CSS) window.CSS = { escape: (s) => String(s).replace(/[^a-zA-Z0-9_\u00A0-\uFFFF-]/g, (c) => "\\" + c) };
window.matchMedia = window.matchMedia || (() => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} }));
window.scrollTo = window.scrollTo || (() => {});
window.HTMLCanvasElement.prototype.getContext = window.HTMLCanvasElement.prototype.getContext || (() => null);
window.URL.createObjectURL = window.URL.createObjectURL || (() => "blob:fake");
window.URL.revokeObjectURL = window.URL.revokeObjectURL || (() => {});

for (const f of files) {
  const code = fs.readFileSync(path.join(REPO, f), "utf8");
  const s = document.createElement("script");
  s.textContent = code + "\n//# sourceURL=" + f;
  try {
    document.body.appendChild(s);
  } catch (e) {
    errors.push("SCRIPT " + f + " : " + (e && e.message));
  }
}

setTimeout(() => {
  const fatal = errors.filter((e) => !/Could not load img|canvas|not implemented/i.test(e));
  console.log("ERREURS EVAL/JS (" + fatal.length + "):");
  fatal.forEach((e) => console.log("  - " + e.slice(0, 220)));
  console.log("CONSOLE.ERROR (" + consoleErrors.length + "):");
  consoleErrors.slice(0, 12).forEach((e) => console.log("  - " + e.slice(0, 220)));
  const feed = document.querySelectorAll("article.post").length;
  const sideCards = document.querySelectorAll(".side-blog-card").length;
  console.log("cartes annonce rendues:", feed, "| cartes laterales:", sideCards);

  const featureFailures = [];
  const badge = document.getElementById("side-new-posts-badge");
  if (!badge) featureFailures.push("badge #side-new-posts-badge absent");
  else if (!badge.hidden) featureFailures.push("badge visible au demarrage (attendu: cache)");
  for (const id of ["btn-export-posts", "btn-import-posts", "save-status", "btn-install-app"]) {
    if (!document.getElementById(id)) featureFailures.push("#" + id + " absent");
  }
  try {
    const blogsToggle = document.querySelector('[data-acc-target="acc-blogs"]');
    if (blogsToggle) blogsToggle.click();
    if (!window.localStorage.getItem("crf_last_seen_posts_v1")) featureFailures.push("clic Annonces ne marque pas vu (crf_last_seen_posts_v1 absent)");
    if (!badge || !badge.hidden) featureFailures.push("badge non masque apres clic Annonces");
  } catch (e) {
    featureFailures.push("clic accordeon Annonces: " + (e && e.message));
  }
  try {
    const exportBtn = document.getElementById("btn-export-posts");
    if (exportBtn) exportBtn.click();
    const status = document.getElementById("save-status");
    if (!status || !/Sauvegarde t\u00e9l\u00e9charg\u00e9e|Sauvegarde téléchargée/.test(status.textContent)) {
      featureFailures.push("export sans message de confirmation: " + (status ? status.textContent : "null"));
    }
  } catch (e) {
    featureFailures.push("clic export: " + (e && e.message));
  }
  console.log("FONCTIONNALITES (" + featureFailures.length + " problemes):");
  featureFailures.forEach((e) => console.log("  - " + e));

  console.log("SMOKE " + (fatal.length === 0 && featureFailures.length === 0 ? "OK" : "ERREURS"));
  process.exit(fatal.length === 0 && featureFailures.length === 0 ? 0 : 1);
}, 1500);
