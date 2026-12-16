    const GEMINI_KEY_STORAGE = "crof_gemini_api_key";
    const GEMINI_MODEL_STORAGE = "crof_gemini_model";
    const GEMINI_LIST_TIMEOUT_MS = 30000;
    const GEMINI_CHAT_TIMEOUT_MS = 60000;
    const GEMINI_PROBE_TIMEOUT_MS = 20000;
    const GEMINI_PROBE_HEDGE_MS = 5000;
    const GEMINI_HEDGE_DELAY_MS = 7000;

    const sanitizeAiKey = (value) => String(value || "").replace(/[\s"']+/g, "");

    const extractGeminiKey = (raw) => {
      const clean = sanitizeAiKey(raw);
      const exact = clean.match(/AIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/);
      if (exact) return exact[0];
      const aq = clean.match(/AQ\.Ab[0-9A-Za-z_.-]+/);
      if (aq) return aq[0].length > 53 ? aq[0].slice(0, 53) : aq[0];
      const loose = clean.match(/AIza[0-9A-Za-z_-]{35}/);
      return loose ? loose[0] : clean;
    };

    const geminiGetKey = () => {
      try { return sanitizeAiKey(localStorage.getItem(GEMINI_KEY_STORAGE) || ""); } catch (_) { return ""; }
    };

    const geminiFetch = (url, options, timeoutMs, signal) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      const onExternalAbort = () => controller.abort();
      if (signal) {
        if (signal.aborted) onExternalAbort();
        else signal.addEventListener("abort", onExternalAbort);
      }
      return fetch(url, { ...options, signal: controller.signal }).finally(() => {
        clearTimeout(timer);
        if (signal) signal.removeEventListener("abort", onExternalAbort);
      });
    };

    const geminiRaceErrorList = (error) => (Array.isArray(error?.errors) ? error.errors : [error]).filter(Boolean);

    const raceGeminiAttempts = (tasks, hedgeDelayMs) => {
      const controllers = [];
      const timers = [];
      let settled = false;
      const attempts = tasks.map((task, index) => new Promise((resolve, reject) => {
        const start = () => {
          if (settled) return;
          const controller = new AbortController();
          controllers.push(controller);
          task(controller.signal).then((value) => { settled = true; resolve(value); }, reject);
        };
        if (index === 0) { start(); return; }
        const timer = setTimeout(start, hedgeDelayMs * index);
        timers.push(timer);
      }));
      const finish = () => {
        for (const timer of timers) clearTimeout(timer);
        for (const controller of controllers) { try { controller.abort(); } catch (_) {} }
      };
      return Promise.any(attempts).finally(finish);
    };

    const geminiModelList = async (apiKey) => {
      const response = await geminiFetch("https://generativelanguage.googleapis.com/v1beta/models?pageSize=100", {
        headers: { "x-goog-api-key": apiKey }
      }, GEMINI_LIST_TIMEOUT_MS);
      if (!response.ok) {
        let detail = "";
        try {
          const errPayload = await response.json();
          detail = String(errPayload?.error?.message || "").replace(/\s+/g, " ").trim().slice(0, 140);
        } catch (_) {}
        throw new Error(`HTTP ${response.status}${detail ? ` : ${detail}` : ""}`);
      }
      const payload = await response.json();
      return (payload?.models || [])
        .filter((item) => (item?.supportedGenerationMethods || []).includes("generateContent"))
        .map((item) => String(item?.name || "").replace(/^models\//, ""))
        .filter(Boolean);
    };

    const pickGeminiModelCandidates = (ids) => {
      const usable = (ids || []).filter((id) => /gemini/i.test(id) && !/embedding|aqa|imagen|veo|tts|live|gemini-1\.[05]/i.test(id));
      const preferences = [/^gemini-2\.0-flash(?!-lite)/i, /^gemini-2\.5-flash(?!-lite)/i, /^gemini-flash-latest/i, /^gemini-2\.5-flash-lite/i, /^gemini-.+flash(?!-lite)/i, /^gemini-.+flash/i, /^gemini-.+pro/i];
      const ordered = [];
      for (const pattern of preferences) {
        const hit = usable.find((id) => pattern.test(id));
        if (hit && !ordered.includes(hit)) ordered.push(hit);
      }
      for (const id of usable) {
        if (!ordered.includes(id)) ordered.push(id);
      }
      return ordered;
    };

    const geminiChatJson = async (apiKey, messages, temperature, maxTokens, model, timeoutMs, signal) => {
      const systemText = messages.filter((m) => m.role === "system").map((m) => m.content).join("\n\n");
      const contents = messages.filter((m) => m.role !== "system").map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content || "") }] }));
      const body = {
        contents,
        generationConfig: { temperature, maxOutputTokens: maxTokens, responseMimeType: "application/json" }
      };
      if (/gemini-2\.5|gemini-flash/i.test(model || "")) body.generationConfig.thinkingConfig = { thinkingBudget: 0 };
      if (systemText) body.systemInstruction = { parts: [{ text: systemText }] };
      const response = await geminiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model || "gemini-2.0-flash")}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(body)
      }, timeoutMs || GEMINI_CHAT_TIMEOUT_MS, signal);
      if (!response.ok) {
        let detail = "";
        let quotaInfo = "";
        try {
          const errPayload = await response.json();
          detail = String(errPayload?.error?.message || "").replace(/\s+/g, " ").trim().slice(0, 140);
          const quotaId = (errPayload?.error?.details || []).map((d) => String(d?.quotaId || "")).find((q) => q);
          const retryDelay = (errPayload?.error?.details || []).map((d) => String(d?.retryDelay || "")).find((r) => r);
          const detailsText = JSON.stringify(errPayload?.error?.details || []);
          const zeroLimit = /limit: 0(?![.\d])/.test(String(errPayload?.error?.message || "")) || /"limit":\s*"?0"?(?![.\d])/.test(detailsText);
          quotaInfo = [zeroLimit ? "limit=0" : "", quotaId ? `quotaId=${quotaId}` : "", retryDelay ? `retryDelay=${retryDelay}` : ""].filter(Boolean).join(" ");
        } catch (_) {}
        throw new Error(`HTTP ${response.status}${quotaInfo ? ` ${quotaInfo}` : ""}${detail ? ` : ${detail}` : ""}`);
      }
      const payload = await response.json();
      const content = (payload?.candidates?.[0]?.content?.parts || []).map((part) => String(part?.text || "")).join("");
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error("R\u00e9ponse IA inattendue.");
      const parsed = JSON.parse(jsonMatch[0]);
      if (!parsed || typeof parsed !== "object") throw new Error("R\u00e9ponse IA vide.");
      return parsed;
    };

    const geminiChatAnyModel = (apiKey, messages, temperature, maxTokens) => {
      let savedModel = "";
      try { savedModel = String(localStorage.getItem(GEMINI_MODEL_STORAGE) || ""); } catch (_) {}
      const chain = [savedModel, "gemini-2.0-flash", "gemini-2.5-flash", "gemini-flash-latest", "gemini-2.5-flash-lite"].filter((model, index, all) => model && all.indexOf(model) === index);
      return (async () => {
        try {
          const winner = await raceGeminiAttempts(chain.map((model) => (signal) => geminiChatJson(apiKey, messages, temperature, maxTokens, model, GEMINI_CHAT_TIMEOUT_MS, signal).then((parsed) => ({ model, parsed }))), GEMINI_HEDGE_DELAY_MS);
          try { localStorage.setItem(GEMINI_MODEL_STORAGE, winner.model); } catch (_) {}
          return winner.parsed;
        } catch (aggregateError) {
          const errors = geminiRaceErrorList(aggregateError);
          const fatal = errors.find((error) => /API key not valid/i.test(String(error?.message || "")));
          if (fatal) throw fatal;
          const realError = errors.find((error) => !/HTTP 404|not found/i.test(String(error?.message || "")));
          const lastError = errors[errors.length - 1];
          if (/HTTP 404|HTTP 429|not found|HTTP 5\d\d/i.test(String((realError || lastError)?.message || ""))) {
            try {
              const ids = await geminiModelList(apiKey);
              const candidates = pickGeminiModelCandidates(ids).filter((model) => !chain.includes(model)).slice(0, 6);
              for (const model of candidates) {
                try {
                  const parsed = await geminiChatJson(apiKey, messages, temperature, maxTokens, model);
                  try { localStorage.setItem(GEMINI_MODEL_STORAGE, model); } catch (_) {}
                  return parsed;
                } catch (candidateError) {
                  if (/API key not valid/i.test(String(candidateError?.message || ""))) throw candidateError;
                }
              }
            } catch (listError) {
              if (/API key not valid/i.test(String(listError?.message || ""))) throw listError;
            }
          }
          throw realError || lastError || new Error("HTTP 403");
        }
      })();
    };

    const GEMINI_RETRY_DELAYS_MS = [8000, 15000, 25000];

    const geminiIsRetryable = (error) => /HTTP 5\d\d|high demand|overloaded/i.test(String(error?.message || ""));

    const geminiWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const geminiChatWithRetries = async (apiKey, messages, temperature, maxTokens, onRetry) => {
      let lastError = null;
      for (let attempt = 0; attempt <= GEMINI_RETRY_DELAYS_MS.length; attempt++) {
        if (attempt > 0) {
          const delay = GEMINI_RETRY_DELAYS_MS[attempt - 1];
          if (typeof onRetry === "function") {
            try { onRetry(delay, attempt, GEMINI_RETRY_DELAYS_MS.length + 1, lastError); } catch (_) {}
          }
          await geminiWait(delay);
        }
        try {
          return await geminiChatAnyModel(apiKey, messages, temperature, maxTokens);
        } catch (error) {
          lastError = error;
          if (!geminiIsRetryable(error)) throw error;
        }
      }
      throw lastError;
    };

    const aiFriendlyError = (message) => {
      const text = String(message || "");
      const detail = text.includes(" : ") ? text.split(" : ").slice(1).join(" : ") : "";
      const withDetail = detail ? ` (l\u2019IA r\u00e9pond : ${detail})` : "";
      if (/HTTP 401/.test(text)) return `cl\u00e9 API invalide : recopiez-la enti\u00e8rement depuis aistudio.google.com/apikey avec le bouton Copier${withDetail}`;
      if (/API key not valid/i.test(text)) return `cl\u00e9 API Google invalide : recopiez-la enti\u00e8rement depuis aistudio.google.com/apikey avec le bouton Copier${withDetail}`;
      if (/HTTP 404|not found for API version/i.test(text)) return `mod\u00e8le IA indisponible pour cette cl\u00e9 \u2014 le site essaie automatiquement d\u2019autres mod\u00e8les, r\u00e9essayez${withDetail}`;
      if (/HTTP 402/.test(text)) return "quota du plan gratuit atteint : attendez quelques minutes, ou cr\u00e9ez une nouvelle cl\u00e9 gratuite sur aistudio.google.com/apikey";
      if (/HTTP 403/.test(text)) return `acc\u00e8s refus\u00e9 : aucun mod\u00e8le IA accessible avec cette cl\u00e9, v\u00e9rifiez-la sur aistudio.google.com/apikey${withDetail}`;
      if (/HTTP 422/.test(text)) return `requ\u00eate refus\u00e9e : v\u00e9rifiez la cl\u00e9${withDetail}`;
      if (/HTTP 5\d\d|high demand|overloaded/i.test(text)) return `les serveurs de l'IA sont momentan\u00e9ment surcharg\u00e9s (demande tr\u00e8s forte chez Google, c'est temporaire) : r\u00e9essayez dans quelques minutes${withDetail}`;
      if (/HTTP 429/.test(text)) {
        if (/limit: 0|limit=0/i.test(text)) return `Google n\u2019a activ\u00e9 aucun quota gratuit sur ce projet (limit: 0, connu avec les nouvelles cl\u00e9s AQ) : essayez une autre adresse Google pour cr\u00e9er la cl\u00e9, ou liez un compte de facturation${withDetail}`;
        if (/PerDay/i.test(text)) return `quota journalier du plan gratuit \u00e9puis\u00e9 : le compteur se remet \u00e0 z\u00e9ro vers 9 h du matin en France (minuit heure du Pacifique), ou cr\u00e9ez une cl\u00e9 gratuite dans un NOUVEAU projet sur aistudio.google.com/apikey (le quota est partag\u00e9 par projet, pas par cl\u00e9)${withDetail}`;
        return `quota de l\u2019API momentan\u00e9ment atteint (le plan gratuit se recharge chaque minute)${withDetail}`;
      }
      if (/abort|timed?\s?out|network/i.test(text)) return "l\u2019IA n\u2019a pas r\u00e9pondu \u00e0 temps : v\u00e9rifiez la connexion et r\u00e9essayez";
      return text || "erreur inconnue";
    };

    const aiWikiSentenceTrim = (text, limit) => {
      const clean = String(text || "").replace(/\s+/g, " ").trim();
      if (clean.length <= limit) return clean;
      const cut = clean.slice(0, limit);
      const lastStop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\u00bb "));
      return lastStop > limit * 0.6 ? cut.slice(0, lastStop + 1) : `${cut.replace(/\s+\S*$/, "").trim()}\u2026`;
    };

    async function fetchWikiFacts(subject) {
      try {
        const url = `https://fr.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrsearch=${encodeURIComponent(String(subject || "").slice(0, 300))}&gsrlimit=2&prop=extracts&exintro=1&explaintext=1`;
        const wikiController = new AbortController();
        const wikiTimer = setTimeout(() => wikiController.abort(), 10000);
        const response = await fetch(url, { signal: wikiController.signal }).finally(() => clearTimeout(wikiTimer));
        if (!response.ok) return "";
        const payload = await response.json();
        const pages = payload?.query?.pages ? Object.values(payload.query.pages) : [];
        const facts = pages
          .filter((page) => page && page.extract)
          .map((page) => `\u2022 ${page.title} : ${aiWikiSentenceTrim(page.extract, 650)}`)
          .slice(0, 2);
        return facts.join("\n");
      } catch (_) {
        return "";
      }
    }

    async function planGeminiArticle(apiKey, subject, wikiFacts, onRetry) {
      const messages = [
        { role: "system", content: "Tu es ing\u00e9nieur en robotique et tu pr\u00e9pares le plan d\u2019un article pour le blog d\u2019un club. Tu n\u2019\u00e9cris pas encore l\u2019article : tu analyses et tu structures. Exploite les extraits de documentation fournis s\u2019il y en a. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s." },
        { role: "user", content: `Sujet : \u00ab ${subject} \u00bb.${wikiFacts ? `\n\nExtraits de documentation r\u00e9elle (Wikip\u00e9dia) \u00e0 exploiter :\n${wikiFacts}` : ""}\n\nAnalyse le sujet en ing\u00e9nieur et produis un plan d\u2019article concret. R\u00e9ponds UNIQUEMENT avec un objet JSON valide :\n{"accroche": "l\u2019entr\u00e9e en mati\u00e8re qui captive en 1 phrase (sc\u00e8ne d\u2019atelier, question directe ou probl\u00e8me r\u00e9el)", "angle": "le vrai d\u00e9fi technique du sujet en 1 phrase", "composants": ["4 \u00e0 6 composants r\u00e9els pr\u00e9cis (exemples : Arduino Uno, ESP32, Raspberry Pi 4, HC-SR04, MPU-6050, LiDAR RPLidar A1, TB6612FNG, servo SG90)"], "sections": [{"titre": "sous-titre concret", "points": ["2 \u00e0 4 points techniques pr\u00e9cis \u00e0 d\u00e9velopper"], "image": "2 ou 3 mots de recherche d\u2019image en ANGLAIS, tr\u00e8s pr\u00e9cis et repr\u00e9sentatifs de cette section (exemples : robot arm servo, lidar scanner robot, 3d printer nozzle)"}], "pieges": ["2 erreurs fr\u00e9quentes \u00e0 \u00e9viter"]}\nPr\u00e9vois 3 \u00e0 4 sections, chacune avec son champ image. Chaque point doit apporter une info v\u00e9rifiable : valeur num\u00e9rique, formule, nom de broche ou d\u2019algorithme, ordre de grandeur ou \u00e9tape de d\u00e9bogage.` }
      ];
      return geminiChatWithRetries(apiKey, messages, 0.4, 3000, onRetry);
    }

    const AI_WRITER_SYSTEM = "Tu es le r\u00e9dacteur technique officiel du blog du CROF, un club de robotique. Quand on te donne un th\u00e8me, ta mission est de r\u00e9diger un article complet, captivant, pr\u00e9cis techniquement et pr\u00eat \u00e0 \u00eatre publi\u00e9 directement sur le site. CE QUE TU DOIS FAIRE \u00c0 CHAQUE FOIS : 1) Analyse le sujet en ing\u00e9nieur : identifie le vrai d\u00e9fi technique, les composants concern\u00e9s (capteurs, moteurs, microcontr\u00f4leurs, ch\u00e2ssis) et les lois ou algorithmes en jeu. 2) Va droit au but : interdiction des introductions g\u00e9n\u00e9rales ou du blabla inutile (\u00ab De nos jours, la robotique... \u00bb) : commence imm\u00e9diatement par un cas concret d\u2019atelier, un probl\u00e8me technique r\u00e9el ou une question pr\u00e9cise. 3) Reste concret et utile : conseils de c\u00e2blage, de programmation, de choix de composants ou de d\u00e9bogage, avec du mat\u00e9riel r\u00e9el (Arduino Uno, ESP32, Raspberry Pi, HC-SR04, MPU-6050, LiDAR RPLidar A1, TB6612FNG...) et des chiffres pr\u00e9cis (tensions, fr\u00e9quences, dimensions, tol\u00e9rances). 4) A\u00e8re le texte : paragraphes courts (3 \u00e0 4 lignes max), sous-titres clairs, listes \u00e0 puces, notions importantes en gras. NIVEAU EXIG\u00c9 : 600 \u00e0 900 mots au total ; 3 \u00e0 4 sections <h2> ; une <h3> quand un point m\u00e9rite d\u2019\u00eatre d\u00e9taill\u00e9 ; chaque paragraphe apporte une information nouvelle (chiffre, \u00e9tape, exemple ou conseil) ; varie les tournures et la longueur des phrases ; ne recopie jamais la consigne de l\u2019utilisateur ; avant de r\u00e9pondre, relis-toi et supprime toute r\u00e9p\u00e9tition et toute phrase creuse. 5) Fran\u00e7ais impeccable : orthographe, grammaire, accords et conjugaison sans aucune faute ; typographie fran\u00e7aise soign\u00e9e (espace avant : ; ! ?, apostrophes typographiques). 6) Espaces et relecture lettre par lettre : ne colle jamais deux mots (aucun \u00ab proportionnelleet \u00bb, \u00ab protocolede \u00bb, \u00ab Monitoringthermique \u00bb, \u00ab moteurTB6612FNG \u00bb ou \u00ab mod\u00e8leShortBrake \u00bb) ; garde une espace de chaque c\u00f4t\u00e9 d\u2019un mot en gras ; corrige toute faute de frappe (lettre manquante, \u00e9chang\u00e9e ou doubl\u00e9e). 7) Implication du lecteur : parle directement aux membres du club (\u00ab vous \u00bb), ouvre sur une sc\u00e8ne d\u2019atelier ou un probl\u00e8me r\u00e9el v\u00e9cu, rend chaque section enviable \u00e0 lire (une id\u00e9e forte par section, un exemple du club quand c\u2019est possible) et termine par un appel concret \u00e0 participer (passer au local, rejoindre l\u2019atelier, tester le montage). R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.";

    const AI_CRITIC_SYSTEM = "Tu es le contr\u00f4leur qualit\u00e9 du blog du CROF, un club de robotique. On te donne un article d\u00e9j\u00e0 r\u00e9dig\u00e9 : relis-le en r\u00e9dacteur exigeant et renvoie la version finale am\u00e9lior\u00e9e. GRILLE DE CONTR\u00d4LE : 1) supprime toute phrase r\u00e9p\u00e9t\u00e9e ou quasi identique \u00e0 une autre ; 2) supprime toute phrase creuse sans information concr\u00e8te ; 3) vise 600 \u00e0 900 mots, 3 \u00e0 4 sections <h2> avec des <h3> utiles, des listes \u00e0 puces, des notions en gras, du mat\u00e9riel r\u00e9el et des chiffres pr\u00e9cis : ajoute ce qui manque ; 4) garde le style du club : droit au but, concret, paragraphes courts, aucune introduction g\u00e9n\u00e9rale ; 5) corrige toute faute d\u2019orthographe, de grammaire, d\u2019accord, de conjugaison ou de ponctuation, avec la typographie fran\u00e7aise (espace avant : ; ! ?). 6) chasse aux mots coll\u00e9s par une espace manquante (ex. \u00ab proportionnelleet \u00bb au lieu de \u00ab proportionnelle et \u00bb, \u00ab mod\u00e8leShortBrake \u00bb au lieu de \u00ab mod\u00e8le Short Brake \u00bb), aux mots soud\u00e9s au gras, aux lettres d\u00e9form\u00e9es par un collage (ex. \u00ab maintenanc\u0153t \u00bb pour \u00ab maintenance et \u00bb, \u00ab protocolede \u00bb pour \u00ab protocole de \u00bb, \u00ab Monitoringthermique \u00bb pour \u00ab Monitoring thermique \u00bb), et aux fautes de frappe lettre \u00e0 lettre (ex. \u00ab valine \u00bb pour \u00ab vaine \u00bb) : corrige-les tous. 7) renforce l\u2019implication : le lecteur doit se sentir interpel\u00e9 (\u00ab vous \u00bb), l\u2019article doit s\u2019ouvrir sur une accroche concr\u00e8te et se terminer par un appel \u00e0 l\u2019action clair pour les membres (passer au local, rejoindre l\u2019atelier, tester le montage). Ne recopie jamais cette demande. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.";

    const aiHtmlToText = (html) => {
      let out = String(html || "");
      out = out.replace(/<\s*h2[^>]*>/gi, "\n\n## ").replace(/<\s*h3[^>]*>/gi, "\n\n### ");
      out = out.replace(/<\s*li[^>]*>/gi, "\n- ");
      out = out.replace(/<\s*blockquote[^>]*>/gi, "\n\n> ").replace(/<\/\s*blockquote[^>]*>/gi, "\n");
      out = out.replace(/<\s*p[^>]*>/gi, "\n\n");
      out = out.replace(/<\s*(ul|ol)[^>]*>/gi, "\n\n");
      out = out.replace(/<\/\s*(h2|h3|p|li|ul|ol)[^>]*>/gi, "\n");
      out = out.replace(/<\s*strong[^>]*>/gi, "**").replace(/<\/\s*strong[^>]*>/gi, "**");
      out = out.replace(/<\s*code[^>]*>/gi, "").replace(/<\/\s*code[^>]*>/gi, "");
      out = out.replace(/<[^>]+>/g, " ");
      out = out.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'");
      out = out.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n");
      return out.split("\n").map((line) => line.trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
    };

    const normalizeGeminiArticle = (parsed) => {
      if (parsed.contenu_html) parsed.texte = aiHtmlToText(parsed.contenu_html);
      if (parsed.resume && !parsed.sujet) parsed.sujet = parsed.resume;
      return parsed;
    };

    function aiQualityIssues(draft) {
      const texte = String(draft?.texte || "");
      const issues = [];
      const wordCount = texte.split(/\s+/).filter(Boolean).length;
      if (wordCount < 300) issues.push("l\u2019article est encore trop court : d\u00e9veloppe chaque section pour approcher 500 mots ou plus avec des d\u00e9tails concrets");
      if (!/^## /m.test(texte)) issues.push("structure l\u2019article avec 3 \u00e0 4 sous-titres en sections");
      if (!/\*\*[^*]+\*\*/.test(texte)) issues.push("mets les notions techniques importantes en gras");
      if (!/^- /m.test(texte)) issues.push("ajoute au moins une liste \u00e0 puces d\u2019\u00e9tapes ou de conseils concrets");
      if (/\b([\p{L}]{2,}) \1\b/iu.test(texte)) issues.push("relis tout l\u2019article et supprime les mots doubl\u00e9s (ex. \u00ab le le \u00bb) : corrige aussi toute faute d\u2019orthographe ou de grammaire");
      if (/\s+[,;.]/.test(texte) || /[A-Za-z\u00C0-\u017F][:;!?][A-Za-z\u00C0-\u017F]/.test(texte)) issues.push("corrige la ponctuation fran\u00e7aise : une espace apr\u00e8s : ; ! ? et jamais d\u2019espace avant , . ;");
      const glueHits = [...new Set(texte.match(/\p{Ll}{6,}(?<!pl|qu|el|in|ol)et(?=[\s,.;:!?\u00bb)]|$)|\p{Ll}{6,}(?<!tro|itu|\u00e9tu)de(?=[\s,.;:!?\u00bb)]|$)|\p{Ll}{6,}(?:du|la|ou|est|un|au|dans|sur|pour|par|avec)(?=[\s,.;:!?\u00bb)]|$)|\p{Ll}{3,}\u0153(?![uin])|\p{Lu}?\p{Ll}{2,}ing\p{Ll}{3,}|\p{Ll}{2,}\p{Lu}|\p{Ll}{2,}\*\*(?=\p{L})|\p{Ll}{2,}(?<!jour)d['\u2019]\p{Ll}/gu) || [])];
      if (glueHits.length) issues.push(`v\u00e9rifie ces fragments suspects de mots coll\u00e9s : ${glueHits.slice(0, 6).join(", ")} \u2014 s\u00e9pare ceux qui sont r\u00e9ellement deux mots soud\u00e9s (ex. \u00ab protocolede \u00bb doit devenir \u00ab protocole de \u00bb) mais ne touche surtout pas aux mots fran\u00e7ais valides (ex. \u00ab \u00e9lectrode \u00bb, \u00ab profonde \u00bb, \u00ab habitude \u00bb), et v\u00e9rifie les espaces autour du gras`);
      return issues;
    }

    async function callGeminiDraft(apiKey, subject, onStep, onPass2) {
      const step = (label) => { if (typeof onStep === "function") onStep(label); };
      const retryStep = (delay, attempt, total) => step(`Serveurs de l'IA surcharg\u00e9s : nouvel essai automatique dans ${Math.round(delay / 1000)} s (essai ${attempt} sur ${total})\u2026`);
      step("Recherche de documentation sur le sujet\u2026");
      const wikiFacts = await fetchWikiFacts(subject);
      let plan = null;
      try {
        step("Analyse technique du sujet (passe 1/3)\u2026");
        plan = await planGeminiArticle(apiKey, subject, wikiFacts, retryStep);
      } catch (_) {
        plan = null;
      }
      step("R\u00e9daction de l\u2019article complet (passe 2/3)\u2026");
      const planHint = plan ? `\n\nPlan d\u2019ing\u00e9nieur d\u00e9j\u00e0 pr\u00e9par\u00e9 (suis-le et d\u00e9veloppe chaque point avec des d\u00e9tails concrets) :\n${JSON.stringify(plan)}` : "";
      const wikiHint = wikiFacts ? `\n\nFaits v\u00e9rifi\u00e9s \u00e0 exploiter dans l\u2019article (sans jamais les recopier mot pour mot) :\n${wikiFacts}` : "";
      let article = normalizeGeminiArticle(await geminiChatWithRetries(apiKey, [
        { role: "system", content: AI_WRITER_SYSTEM },
        { role: "user", content: `Sujet \u00e0 traiter : \u00ab ${subject} \u00bb.${planHint}${wikiHint}\nR\u00e9ponds UNIQUEMENT avec un objet JSON valide (sans texte avant ni apr\u00e8s) contenant exactement ces 5 champs :\n{"titre": "titre accrocheur et pr\u00e9cis (70 caract\u00e8res max)", "resume": "un r\u00e9sum\u00e9 court de 2 phrases pour pr\u00e9senter l\u2019article sur la page d\u2019accueil du blog", "tags": ["mot-cle-1", "mot-cle-2", "mot-cle-3"], "contenu_html": "l\u2019article complet mis en page uniquement avec les balises HTML suivantes : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>", "image_mots": ["3 ou 4 recherches d\u2019image en ANGLAIS, tr\u00e8s pr\u00e9cises et en rapport DIRECT avec le sujet trait\u00e9 (exemples : robot arm servo, lidar scanner robot, arduino breadboard wiring)"]}` }
      ], 0.7, 4000, retryStep));
      const planImages = plan && Array.isArray(plan.sections) ? plan.sections.map((s) => String(s?.image || "").trim()).filter(Boolean) : [];
      if (planImages.length) article.image_mots = [...new Set([...(Array.isArray(article.image_mots) ? article.image_mots : []), ...planImages])].slice(0, 5);
      const keptImages = Array.isArray(article.image_mots) ? [...article.image_mots] : [];
      if (typeof onPass2 === "function") {
        try { onPass2(article); } catch (_) {}
      }
      const qualityNotes = aiQualityIssues(article);
      try {
        step(qualityNotes.length ? "Relecture critique et corrections (passe 3/3)\u2026" : "Relecture rapide : aucun d\u00e9faut d\u00e9tect\u00e9, validation directe\u2026");
        const reviewed = qualityNotes.length ? normalizeGeminiArticle(await geminiChatWithRetries(apiKey, [
          { role: "system", content: AI_CRITIC_SYSTEM },
          { role: "user", content: `Article \u00e0 contr\u00f4ler :\nTitre : ${article.titre || ""}\nR\u00e9sum\u00e9 : ${article.sujet || ""}\nArticle :\n${article.texte || article.contenu_html || ""}\n\nRenvoie la version finale corrig\u00e9e de l\u2019article, exactement au format JSON : {"titre": "titre final", "resume": "r\u00e9sum\u00e9 final de 2 phrases", "tags": ["tags finaux"], "contenu_html": "l\u2019article final mis en page uniquement avec : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>"}` }
        ], 0.4, 4000, retryStep)) : article;
        if (reviewed.texte && reviewed.texte.trim().length > 40) {
          article = reviewed;
          if (keptImages.length && !(Array.isArray(article.image_mots) && article.image_mots.length)) article.image_mots = keptImages;
        }
      } catch (_) {}
      return article;
    }

    async function callGeminiRevise(apiKey, draft, instruction, onRetry) {
      const originalWords = (String(draft?.texte || "").match(/\S+/g) || []).length;
      const parsed = await geminiChatWithRetries(apiKey, [
        { role: "system", content: `Tu es le r\u00e9dacteur technique officiel du blog du CROF, un club de robotique. Tu r\u00e9vises un article existant en suivant la demande de modification. R\u00c8GLES DE R\u00c9VISION OBLIGATOIRES : 1) ne change QUE ce que demande l\u2019utilisateur : tout le reste (faits, chiffres, composants, exemples, sections) est conserv\u00e9 int\u00e9gralement, aucune information perdue ; 2) ne raccourcis JAMAIS : sauf si la demande le demande explicitement, l\u2019article r\u00e9vis\u00e9 fait au moins ${originalWords} mots, et s\u2019il faut d\u00e9tailler ou allonger, d\u00e9veloppe avec du mat\u00e9riel r\u00e9el et des chiffres pr\u00e9cis (Arduino Uno, ESP32, Raspberry Pi, HC-SR04, MPU-6050, LiDAR RPLidar A1, tensions, fr\u00e9quences, dimensions, tol\u00e9rances) ; 3) garde le style du club : droit au but, concret, paragraphes courts (3 \u00e0 4 lignes), sous-titres <h2>/<h3>, listes \u00e0 puces, notions importantes en gras ; 4) fran\u00e7ais impeccable : orthographe, grammaire, accords, conjugaison et typographie fran\u00e7aise (espace avant : ; ! ?, apostrophes typographiques) ; 5) ne colle jamais deux mots (aucun \u00ab protocolede \u00bb, \u00ab proportionnelleet \u00bb ou \u00ab Monitoringthermique \u00bb), garde une espace de chaque c\u00f4t\u00e9 d\u2019un mot en gras et corrige toute faute de frappe ; 6) rend le texte vivant et engageant pour les membres du club (interpellation \u00ab vous \u00bb, accroche concr\u00e8te, appel \u00e0 l\u2019action final) ; 7) sans te r\u00e9p\u00e9ter et sans recopier la demande. R\u00e9ponds UNIQUEMENT avec un objet JSON valide, sans texte avant ni apr\u00e8s.` },
        { role: "user", content: `Article actuel :\nTitre : ${draft.titre}\nR\u00e9sum\u00e9 : ${draft.sujet}\nArticle :\n${draft.texte}\n\nDemande de modification : \u00ab ${instruction} \u00bb.\nRenvoie l\u2019article r\u00e9vis\u00e9 COMPLET (aucune section perdue, aucune phrase vid\u00e9e, longueur conserv\u00e9e ou augment\u00e9e) exactement au format JSON :\n{"titre": "titre r\u00e9vis\u00e9", "resume": "r\u00e9sum\u00e9 r\u00e9vis\u00e9 de 2 phrases", "tags": ["tags mis \u00e0 jour"], "contenu_html": "l\u2019article r\u00e9vis\u00e9 mis en page uniquement avec : <h2>, <h3>, <p>, <ul>, <li>, <strong>, <code>, <blockquote>"}` }
      ], 0.4, 8000, onRetry);
      if (parsed.contenu_html) parsed.texte = aiHtmlToText(parsed.contenu_html);
      if (parsed.resume && !parsed.sujet) parsed.sujet = parsed.resume;
      return parsed;
    }
