const fs = require("fs");
const path = require("path");
const repoRoot = path.join(__dirname, "..", "..");
const src = ["app-shared.js", "app-boot.js", "app-core.js", "app-admin.js", "app-cards.js", "app-sidebar.js", "app-feed.js", "app-gemini.js", "app-ai.js", "app-ui.js"]
  .map((f) => fs.readFileSync(path.join(repoRoot, f), "utf8")).join("\n");

globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.aiProvider = () => "gemini";
globalThis.getLocalToday = () => "2025-12-15";

const s1 = src.indexOf("const aiFixFrenchLine");
const e1 = s1 + src.slice(s1).indexOf("\n\n");
eval(src.slice(s1, e1) + ";\nglobalThis.aiFixFrenchLine = aiFixFrenchLine;");

let fails = 0;
const check = (label, input, expected) => {
  const got = aiFixFrenchLine(input);
  const pass = got === expected;
  console.log((pass ? "OK  " : "FAIL") + "  " + label + (pass ? "" : `  -> obtenu : "${got}"`));
  if (!pass) fails++;
};

check("motriceet", "R\u00e9ponse motriceet asservissementd\u2019urgence", "R\u00e9ponse motrice et asservissement d\u2019urgence");
check("proportionnelleet", "D\u00e9c\u00e9l\u00e9ration proportionnelleet s\u00e9curit\u00e9", "D\u00e9c\u00e9l\u00e9ration proportionnelle et s\u00e9curit\u00e9");
check("camelCase", "mod\u00e8leShortBrake et moteurTB6612FNG", "mod\u00e8le Short Brake et moteur TB6612FNG");
check("acronyme+mot", "la sortie UNOet la masse", "la sortie UNO et la masse");
check("XBee protege 2", "un module XBee et un mBot", "un module XBee et un mBot");
check("gras colle", "un freinage **\u00e9lectromagn\u00e9tique**imm\u00e9diat", "un freinage **\u00e9lectromagn\u00e9tique **imm\u00e9diat");
check("gras colle 2", "le **hacheur**TB6612FNG pilote", "le **hacheur **TB6612FNG pilote");
check("mBot protege", "le mBot avance", "le mBot avance");
check("XBee protege", "le module XBee communique", "le module XBee communique");
check("mot en -et intact", "le projet est complet et propre", "le projet est complet et propre");
check("bracelet intact", "le bracelet rouge du robot", "le bracelet rouge du robot");
check("cabinet intact", "le cabinet de mesure", "le cabinet de mesure");
check("cabriolet intact", "un cabriolet t\u00e9l\u00e9guid\u00e9", "un cabriolet t\u00e9l\u00e9guid\u00e9");
check("complet intact", "un kit complet \u00e0 monter", "un kit complet \u00e0 monter");
check("aujourd'hui intact", "aujourd\u2019hui l\u2019atelier ouvre", "aujourd\u2019hui l\u2019atelier ouvre");
check("et normal intact", "des capteurs et des moteurs", "des capteurs et des moteurs");
check("gras normal intact", "les **capteurs** et **moteurs**", "les **capteurs** et **moteurs**");
check("tITre h2 intact", "## Architecture \u00c9lectronique", "## Architecture \u00c9lectronique");
check("espaces doubles", "capteur   capteur", "capteur");
check("iode", "la sortie IOet la masse", "la sortie IO et la masse");
check("electrode protege", "une électrode de mesure", "une électrode de mesure");
check("profonde protege", "une charge profonde de 80%", "une charge profonde de 80%");
check("habitude protege", "comme d’habitude l’atelier", "comme d’habitude l’atelier");
check("methode protege", "la méthode de câblage", "la méthode de câblage");
check("periode protege", "sur une période de 2 s", "sur une période de 2 s");
check("attitude protege", "avec une attitude sûre", "avec une attitude sûre");
check("oe anomal", "Stratégie de maintenancœt validation", "Stratégie de maintenance et validation");
check("coeur intact", "au cœur du capteur", "au cœur du capteur");
check("oeuvre intact", "une œuvre collective", "une œuvre collective");
check("ing colle", "le Monitoringthermique des batteries", "le Monitoring thermique des batteries");
check("thermiqueet", "la dissipation thermiqueet le refroidissement", "la dissipation thermique et le refroidissement");
check("complet de protege", "un kit complet de capteurs", "un kit complet de capteurs");
check("pyramide protege", "la pyramide de tension", "la pyramide de tension");
check("escapade protege", "une escapade de fin", "une escapade de fin");

process.exit(fails ? 1 : 0);
