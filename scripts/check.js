#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.join(__dirname, "..");
let failures = 0;

const fail = (message) => {
  failures += 1;
  console.error("ERREUR: " + message);
};
const ok = (message) => console.log("OK  " + message);

const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

function syntaxCheckJs(label, code) {
  const tmp = path.join(require("os").tmpdir(), "crof-ci-" + Math.random().toString(36).slice(2) + ".js");
  fs.writeFileSync(tmp, code);
  const res = spawnSync(process.execPath, ["--check", tmp], { encoding: "utf8" });
  if (res.status !== 0) fail("syntaxe " + label + " invalide\n" + (res.stderr || ""));
  else ok("syntaxe " + label);
}

function syntaxCheckFile(file) {
  const res = spawnSync(process.execPath, ["--check", path.join(root, file)], { encoding: "utf8" });
  if (res.status !== 0) fail("syntaxe " + file + " invalide\n" + (res.stderr || ""));
  else ok("syntaxe " + file);
}

const appChunks = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"];
for (const chunk of appChunks) {
  try {
    syntaxCheckFile(chunk);
  } catch (error) {
    fail(chunk + " illisible : " + error.message);
  }
}

try {
  const html = read("index.html");
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  scripts.forEach((m, i) => {
    if (m[1].trim()) syntaxCheckJs("script inline index.html #" + (i + 1), m[1]);
  });
  const login = read("login.html");
  const loginScripts = [...login.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  loginScripts.forEach((m, i) => {
    if (m[1].trim()) syntaxCheckJs("script inline login.html #" + (i + 1), m[1]);
  });

  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length) fail("IDs dupliques dans index.html : " + [...new Set(dupes)].join(", "));
  else ok("aucun ID duplique dans index.html");

  const missingCache = appChunks.filter((chunk) => !html.includes(chunk + "?v="));
  if (missingCache.length) fail("index.html ne reference pas avec ?v= : " + missingCache.join(", "));
  else ok("cache-busting present pour les " + appChunks.length + " modules app-*.js");
} catch (error) {
  fail("index.html/login.html illisible : " + error.message);
}

try {
  const css = read("styles.css");
  const open = (css.match(/\{/g) || []).length;
  const close = (css.match(/\}/g) || []).length;
  if (open !== close) fail("styles.css : accolades desequilibrees (" + open + " ouvrantes / " + close + " fermantes)");
  else ok("styles.css : accolades equilibrees (" + open + " blocs)");
} catch (error) {
  fail("styles.css illisible : " + error.message);
}

try {
  const scanFiles = [...appChunks, "index.html", "login.html", "styles.css"];
  const secretRes = [
    ["cle Google (AIza...)", /AIza[0-9A-Za-z_-]{35}/],
    ["cle Google (AQ.Ab...)", /AQ\.Ab[0-9A-Za-z_.-]{40,}/],
    ["cle Supabase service_role", /service_role/i],
    ["token GitHub", /ghp_[0-9A-Za-z]{36}/],
  ];
  for (const file of scanFiles) {
    const content = read(file);
    for (const [label, re] of secretRes) {
      if (re.test(content)) fail(file + " contient un secret potentiel (" + label + ")");
    }
  }
  ok("scan secrets : rien de suspect dans " + scanFiles.join(", "));
} catch (error) {
  fail("scan secrets interrompu : " + error.message);
}

if (failures) {
  console.error("\n" + failures + " verification(s) en echec");
  process.exit(1);
}
console.log("\nToutes les verifications passent.");
