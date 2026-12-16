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
  console.log("SMOKE " + (fatal.length === 0 ? "OK" : "ERREURS"));
  process.exit(fatal.length === 0 ? 0 : 1);
}, 1500);
