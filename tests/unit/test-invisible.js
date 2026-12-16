const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.aiProvider = () => "gemini";
globalThis.getLocalToday = () => "2025-12-15";
globalThis.atob = (s) => Buffer.from(s, "base64").toString("binary");

const JPEG_B64 =
  "/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPDIzNP/AABEIAAEAAQMBIgACEQEDEQH/xAAfAAABBQEBAQEBAQAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/aAAwDAQACEQMRAD8A/v4ooooA/9k=";

globalThis.Image = class {
  constructor() { this.width = 0; this.height = 0; }
  set src(v) {
    if (!v) { setTimeout(() => this.onerror && this.onerror(), 0); return; }
    this.width = 800; this.height = 400;
    setTimeout(() => this.onload && this.onload(), 0);
  }
};
globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({ drawImage: () => {} }),
    toDataURL: () => `data:image/jpeg;base64,${JPEG_B64}`
  })
};
globalThis.File = class {
  constructor(chunks, name, opts) { this.chunks = chunks; this.name = name; this.type = opts?.type; }
};

const start = src.indexOf("      const AI_PDF_PAGE_W");
const end = src.indexOf("      function makeAiCoverFile");
const chunk = src.slice(start, end);
eval(chunk + "\n;globalThis.buildAiPdfFile = buildAiPdfFile;");

const s2 = src.indexOf("const aiPdfSanitize");
const e2 = s2 + src.slice(s2).indexOf("\n\n");
eval(src.slice(s2, e2 + 3) + ";\nglobalThis.aiPdfSanitize = aiPdfSanitize;");

(async () => {
  const body = [
    "Paragraphe d'ouverture du test avec assez de texte pour tenir sur une ligne complete du PDF sans probleme.",
    "",
    "## Architecture\u2060\u00c9lectronique",
    "",
    "Les capteurs et Temps\u00a0R\u00e9el commo\uFEFFGND et mot\u00ADcompos\u00e9 pour verifier le rendu final.",
    "",
    "## Deuxieme section",
    "",
    "Deuxieme contenu, toujours assez long pour remplir les lignes correctement dans le PDF genere."
  ].join("\n");
  const file = await buildAiPdfFile("Test invisible", "sujet", body, "Membre", null, []);
  const buf = Buffer.concat(file.chunks.map((c) => (typeof c === "string" ? Buffer.from(c, "latin1") : Buffer.from(c))));
  const zlib = require("zlib");
  const s = buf.toString("latin1");
  const streams = [];
  let i = 0;
  while ((i = s.indexOf("stream", i)) !== -1) {
    const from = s.indexOf("\n", i) + 1;
    const to = s.indexOf("endstream", from);
    streams.push(s.slice(from, to));
    i = to + 9;
  }
  const rendered = streams.map(st => {
    try { return zlib.inflateSync(Buffer.from(st, "latin1")).toString("latin1"); } catch { return st; }
  }).join("\n");
  const runs = rendered.match(/\((?:[^()\\]|\\.)*\) Tj/g) || [];
  const text = runs.map(r => r.slice(1, r.lastIndexOf(")")).replace(/\\([()\\])/g, "$1")).join(" ").replace(/[ ]{2,}/g, " ");

  console.log("TEXT===" + text + "===");
  let ok = true;
  const check = (label, cond) => { console.log((cond ? "OK  " : "FAIL") + "  " + label); if (!cond) ok = false; };
  check("Architecture \u00c9lectronique (word joiner \u2192 espace)", text.includes("Architecture \u00c9lectronique"));
  check("Temps R\u00e9el (espace ins\u00e9cable \u2192 espace)", text.includes("Temps R\u00e9el"));
  check("commo GND (BOM \u2192 espace)", text.includes("commo GND"));
  check("motcompos\u00e9 (tiret conditionnel supprim\u00e9 net)", text.includes("motcompos\u00e9"));
  check("sanitize direct", aiPdfSanitize("Architecture\u2060\u00c9lectronique mot\uFEFFcoll\u00e9 mot\u00ADcompos\u00e9") === "Architecture \u00c9lectronique mot coll\u00e9 motcompos\u00e9");
  process.exit(ok ? 0 : 1);
})();
