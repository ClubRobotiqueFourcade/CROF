const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.aiProvider = () => "gemini";
globalThis.normalizeSearch = (value) => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const s1 = src.indexOf("const AI_PHOTO_EN_WORDS");
const e1 = src.indexOf("\n\n", src.indexOf("const translateAiQuery"));
eval(src.slice(s1, e1) + ";\nglobalThis.AI_PHOTO_EN_WORDS = AI_PHOTO_EN_WORDS;\nglobalThis.translateAiQuery = translateAiQuery;");

let fails = 0;
const check = (label, cond) => { console.log((cond ? "OK  " : "FAIL") + "  " + label); if (!cond) fails++; };

check("translateAiQuery capteurs", translateAiQuery("capteurs et moteurs") === "sensors et engine");
check("translateAiQuery gyroscope", translateAiQuery("gyroscope") === "gyroscope");
check("translateAiQuery encodeur", translateAiQuery("encodeur roue") === "rotary encoder wheel");
check("translateAiQuery multitre", translateAiQuery("multimetre resistance") === "multimeter resistor");
check("translateAiQuery inconnu garde", translateAiQuery("xylophone") === "xylophone");

process.exit(fails ? 1 : 0);
