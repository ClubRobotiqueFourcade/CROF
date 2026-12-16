const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

function cut(startMark, endMark) {
  const a = src.indexOf(startMark);
  if (a === -1) throw new Error("start not found: " + startMark);
  const b = src.indexOf(endMark, a);
  if (b === -1) throw new Error("end not found: " + endMark);
  return src.slice(a, b);
}

const chunkDefs = cut("const normalizeSearch = ", "\n");
const chunkAi1 = cut("const AI_INSTRUCTION_RE = ", "function extractAiSubject");
const chunkAi2 = cut("function extractAiSubject", "const aiFixFrenchLine = ");
const chunkSan = cut("const aiFixFrenchLine = ", "const aiTextForPost");

const sandbox = {
  state: { customTagPool: new Set(["Club", "Robotique"]) },
  POSTS: [{ tags: ["Eurobot Junior", "robotique"] }],
};
const code = "const AI_IMAGE_STOPWORDS = new Set();\n" + chunkDefs + "\n" + chunkAi1 + "\n" + chunkAi2 + "\n" + chunkSan + "\n" +
  "globalThis.__test = { draftLocalAnnouncement, sanitizeAiDraft, AI_MAX_TEXT_CHARS };";
const vm = require("vm");
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const { draftLocalAnnouncement, sanitizeAiDraft, AI_MAX_TEXT_CHARS } = sandbox.__test;

const topics = [
  "Pr\u00e9sentation du robot JUNIOR 2027 : ch\u00e2ssis imprim\u00e9 en 3D, moteurs, capteurs et t\u00e9l\u00e9commande, premiers essais pr\u00e9vus samedi",
  "comment fonctionne le LiDAR du robot et comment on l'utilise pour la comp\u00e9tition Eurobot",
  "nouvelle imprimante 3D du club",
];
let ok = true;
for (const t of topics) {
  const d = sanitizeAiDraft(draftLocalAnnouncement(t), t);
  const len = d.texte.length;
  const paras = d.texte.split(/\n\s*\n/).length;
  console.log(`texte=${len} chars, ${paras} paragraphes, titre="${d.titre.slice(0, 50)}"`);
  if (len > AI_MAX_TEXT_CHARS) { ok = false; console.log("ERREUR: texte trop long"); }
  if (len < 200) { ok = false; console.log("ERREUR: texte trop court"); }
  if (!d.titre || !d.sujet) { ok = false; console.log("ERREUR: titre/sujet manquant"); }
}
// overflow cap test: force a huge texte through sanitizeAiDraft
const huge = { titre: "T", sujet: "S", texte: Array.from({ length: 40 }, (_, i) => `Paragraphe num\u00e9ro ${i} avec une phrase longue de test pour d\u00e9passer la limite fix\u00e9e par le site du club.`).join("\n\n"), tags: [] };
const capped = sanitizeAiDraft(huge, "test");
console.log(`cap: ${huge.texte.length} -> ${capped.texte.length} (limite ${AI_MAX_TEXT_CHARS})`);
if (capped.texte.length > AI_MAX_TEXT_CHARS) { ok = false; console.log("ERREUR: cap non respecte"); }
console.log(ok ? "PASS" : "FAIL");
process.exit(ok ? 0 : 1);
