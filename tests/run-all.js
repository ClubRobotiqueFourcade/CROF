"use strict";

const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const repoRoot = path.join(__dirname, "..");

const suite = [
  { label: "verifications statiques (scripts/check.js)", file: "scripts/check.js" },
  {
    label: "smoke test rendu (tests/smoke.js)",
    file: "tests/smoke.js",
    args: [
      "app-shared.js",
      "app-boot.js",
      "app-core.js",
      "app-admin.js",
      "app-cards.js",
      "app-sidebar.js",
      "app-feed.js",
      "app-gemini.js",
      "app-ai.js",
      "app-ui.js",
    ],
  },
].concat(
  fs
    .readdirSync(path.join(__dirname, "unit"))
    .filter((f) => f.endsWith(".js"))
    .sort()
    .map((f) => ({ label: "test unitaire " + f, file: "tests/unit/" + f }))
);

let failures = 0;
for (const step of suite) {
  const args = [path.join(repoRoot, step.file)].concat(step.args || []);
  const res = spawnSync(process.execPath, args, { encoding: "utf8", cwd: repoRoot });
  const passed = res.status === 0;
  if (!passed) failures += 1;
  console.log((passed ? "PASS  " : "FAIL  ") + step.label);
  const out = (res.stdout || "").trim();
  if (out) console.log(out.split("\n").map((l) => "      " + l).join("\n"));
  const err = (res.stderr || "").trim();
  if (err) console.log(err.split("\n").map((l) => "      [err] " + l).join("\n"));
}

console.log("\n" + (suite.length - failures) + "/" + suite.length + " suites OK");
if (failures) {
  console.error(failures + " suite(s) en echec");
  process.exit(1);
}
console.log("Tous les tests passent.");
