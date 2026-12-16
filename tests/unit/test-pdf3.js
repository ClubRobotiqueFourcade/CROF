const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

let fails = 0;
const check = (label, cond) => {
  console.log((cond ? "OK  " : "FAIL") + " " + label);
  if (!cond) fails++;
};

const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; }
};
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

let canvasCount = 0;
globalThis.document = {
  createElement: () => {
    canvasCount += 1;
    return {
      width: 0, height: 0,
      getContext: () => ({ drawImage: () => {} }),
      toDataURL: (type, quality) => `data:image/jpeg;base64,${JPEG_B64}`
    };
  }
};
globalThis.File = class {
  constructor(chunks, name, opts) { this.chunks = chunks; this.name = name; this.type = opts?.type; }
};

const start = src.indexOf("      const AI_PDF_PAGE_W");
const end = src.indexOf("      function makeAiCoverFile");
const chunk = src.slice(start, end);
eval(chunk + "\n;globalThis.buildAiPdfFile = buildAiPdfFile;");

(async () => {
  const bodyText = [
    "Paragraphe d'ouverture avec quelques mots pour demarrer l'article proprement.",
    "",
    "## Premiere section",
    "",
    "Contenu de la premiere section, avec du **gras** et suffisamment de texte pour remplir une ligne du PDF sans probleme.",
    "",
    "## Deuxieme section",
    "",
    "Contenu de la deuxieme section. Une photo doit etre intercalee juste avant ce sous-titre (2e h2)."
  ].join("\n");

  const file = await buildAiPdfFile(
    "Test article IA",
    "Un sujet de test",
    bodyText,
    "Membre Test",
    { width: 1200, height: 630 },
    ["data:image/jpeg;base64," + JPEG_B64, "data:image/jpeg;base64," + JPEG_B64]
  );

  check("buildAiPdfFile async -> File PDF", !!file && file.type === "application/pdf" && file.name === "article-ia.pdf");
  const bytes = Buffer.concat(file.chunks.map((c) => (typeof c === "string" ? Buffer.from(c, "latin1") : Buffer.from(c))));
  const pdf = bytes.toString("latin1");
  check("entete %PDF-1.4", pdf.startsWith("%PDF-1.4"));
  check("fin %%EOF", pdf.trimEnd().endsWith("%%EOF"));

  const imageCount = (pdf.match(/\/Subtype \/Image/g) || []).length;
  check("2 images embarquees (cover + 1 interne, max 3)", imageCount === 2);
  check("xobject /Im0 et /Im1 declares", pdf.includes("/Im0 6 0 R") && pdf.includes("/Im1 7 0 R"));
  check("DCTDecode", pdf.includes("/Filter /DCTDecode"));
  check("xref + trailer", pdf.includes("xref") && pdf.includes("/Root 1 0 R"));
  const firstPage = (pdf.match(/firstPageObjNum/) ? null : pdf.match(/\/Type \/Catalog/));
  check("catalog present", !!firstPage);
  const kids = pdf.match(/\/Kids \[([^\]]+)\]/);
  check("pages listees", !!kids);
  const pageCount = kids ? (kids[1].match(/0 R/g) || []).length : 0;
  check("au moins 2 pages (contenu long)", pageCount >= 2);
  console.log("   pages:", pageCount, "| images:", imageCount, "| octets:", bytes.length);

  const doCalls = (pdf.match(/\/Im\d+ Do/g) || []).length;
  check("images dessinees dans les pages (Do)", doCalls >= 2);
  console.log("   Do:", doCalls);

  console.log(fails === 0 ? "\nTOUS LES TESTS PASSENT" : `\n${fails} ECHEC(S)`);
  process.exit(fails === 0 ? 0 : 1);
})();
