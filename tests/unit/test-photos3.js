const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.aiProvider = () => "gemini";
const n3196 = src.indexOf("const normalizeSearch = (value)");
const e3196 = n3196 + src.slice(n3196).indexOf("\n\n");
eval(src.slice(n3196, e3196) + ";\nglobalThis.normalizeSearch = normalizeSearch;");

const pages = (defs) => Object.fromEntries(defs.map((d, i) => [`p${i}`, d]));
const info = (title, desc, mime = "image/jpeg", width = 1200) => ({
  mime, width, thumburl: `https://exemp.le/${encodeURIComponent(title)}.jpg`,
  extmetadata: { ImageDescription: { value: desc }, ObjectName: { value: "" } }
});

let searched = [];
globalThis.fetch = async (url) => {
  const q = decodeURIComponent(url.match(/gsrsearch=([^&]+)/)[1]).replace(" filetype:bitmap", "");
  searched.push(q);
  const has = (w) => q.includes(w);
  const defs = [];
  if (has("robot") && has("arm")) {
    if (has("servo")) defs.push(["File:Robot arm servo.jpg", "an industrial robot arm with servo motors"]);
    defs.push(["File:Robot arm closeup.jpg", "a robot arm gripping a ball"]);
    defs.push(["File:Robot arm diagram.png", "diagram of an arm", "image/png", 900]);
    defs.push(["File:Robot arm logo.svg", "logo", "image/png", 900]);
  }
  if (has("servo") && !has("arm")) defs.push(["File:Servo motor photo.jpg", "a small servo motor"]);
  if (q === "robot") { defs.push(["File:Robot toy.jpg", "a toy robot"]); }
  return { ok: true, status: 200, json: async () => ({ query: { pages: pages(defs.map(([t, d, m, w]) => ({ title: t, imageinfo: [info(t, d, m, w)] }))) } }) };
};

const twIdx = src.indexOf("const AI_PHOTO_EN_WORDS");
const twEnd = src.indexOf("\n\n", src.indexOf("const translateAiQuery"));
const relIdx = src.indexOf("const AI_PHOTO_RELEVANCE_MIN");
const relEnd = relIdx + src.slice(relIdx).indexOf("\n\n");
const scIdx = src.indexOf("async function searchCommonsPhotos");
const scEnd = src.indexOf("\n\n", scIdx);
const saIdx = src.indexOf("async function searchAiPhotos");
const saEnd = src.indexOf("\n\n", saIdx);
eval(src.slice(twIdx, twEnd) + "\n" + src.slice(relIdx, relEnd) + "\n" + src.slice(scIdx, scEnd) + "\n" + src.slice(saIdx, saEnd) + ";\nglobalThis.searchAiPhotos = searchAiPhotos;");

(async () => {
  console.log("SC1:", JSON.stringify(await searchCommonsPhotos("robot arm servo motor robot")));
  console.log("SC2:", JSON.stringify(await searchCommonsPhotos("bras servo robot")));
  let fails = 0;
  const check = (label, cond) => { console.log((cond ? "OK  " : "FAIL") + "  " + label); if (!cond) fails++; };
  const urls = await searchAiPhotos("bras servo robot");
  check("recherches lancees en parallele", searched.length >= 3);
  check("resultat non vide", urls.length >= 3);
  check("la photo tous-mots est en tete", urls[0].includes("servo"));
  check("le diagramme est dans les 2 derniers", urls.length - urls.findIndex((u) => u.includes("diagram")) <= 2);
  check("le logo est dans les 2 derniers", urls.length - urls.findIndex((u) => u.includes("logo")) <= 2);
  check("aucun logo en tete", !urls[0].toLowerCase().includes("logo"));
  check("photo servo present", urls.some((u) => u.toLowerCase().includes("servo")));
  console.log("   urls:", urls.join(" | "));
  process.exit(fails ? 1 : 0);
})();
